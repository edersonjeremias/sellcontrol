-- ============================================================================
-- NOTA DO CLIENTE — reputação de pagamento, ao lado do nome na tela de Vendas
-- ============================================================================
-- Quem digita a live precisa saber, no instante em que escolhe o @, se aquela
-- cliente paga no dia ou arrasta. O bloqueio por cobrança pendente, que já
-- existe, responde só "tem dívida agora" — não diz nada de quem pagou com
-- 15 dias de atraso três vezes e hoje está quitada.
--
-- A nota nasce em `nota_base` (100) e é descontada pelo histórico da janela
-- (`nota_janela_meses`, 12 meses):
--
--   atraso          1 ponto por dia de atraso, com TETO POR COBRANÇA
--                   (`nota_teto_atraso`, 5). Sem o teto, uma cobrança de R$ 30
--                   parada há 8 meses valeria -240 e a nota deixaria de
--                   comparar clientes: viraria só "quem tem dívida velha".
--   cancelamento    `nota_peso_cancelamento` (3) por peça com status
--                   'Cancelado' na Expedição.
--   pago no dia     SOMA `nota_bonus_em_dia` (1), limitado a `nota_base`.
--                   Só punição não distingue cliente boa de cliente nova: as
--                   duas ficariam em 100. Com o bônus, quem paga em dia há
--                   dois anos tem folga para um tropeço e continua em 100,
--                   enquanto a cliente nova cai no primeiro atraso.
--
-- O VENCIMENTO NÃO É O DIA DA LIVE, é `GREATEST(data, created_at)`. A cobrança
-- é gravada quando a loja roda "gerar cobranças do dia": gerar no dia seguinte
-- faria todo mundo nascer com um dia de atraso — atraso da loja descontado da
-- cliente. O dia da live só vale como vencimento quando a cobrança saiu nele.
--
-- CANCELAMENTO HOJE NÃO TEM MOTIVO GRAVADO: peça cancelada por falta de
-- estoque, defeito ou erro de preço desconta da cliente igual a desistência
-- dela. Foi decisão consciente (sai hoje, e o detalhe aparece no hover para a
-- pessoa julgar). Quando `vendas` ganhar motivo de cancelamento, filtrar aqui.
-- ============================================================================

-- ── 1. Pesos, por empresa ───────────────────────────────────────────────────
-- Convenção de cobrança é coisa de cada loja: quem vende para público que paga
-- no boleto do mês não pode usar o mesmo peso de quem cobra no PIX da live.
ALTER TABLE configuracoes
  ADD COLUMN IF NOT EXISTS nota_base              INTEGER      DEFAULT 100,
  ADD COLUMN IF NOT EXISTS nota_peso_atraso_dia   NUMERIC(5,2) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS nota_teto_atraso       NUMERIC(5,2) DEFAULT 5,
  ADD COLUMN IF NOT EXISTS nota_peso_cancelamento NUMERIC(5,2) DEFAULT 3,
  ADD COLUMN IF NOT EXISTS nota_bonus_em_dia      NUMERIC(5,2) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS nota_janela_meses      INTEGER      DEFAULT 12;

COMMENT ON COLUMN configuracoes.nota_base IS
  'Nota do cliente sem histórico nenhum. Também é o teto: bônus não passa daqui.';
COMMENT ON COLUMN configuracoes.nota_peso_atraso_dia IS
  'Pontos perdidos por dia de atraso no pagamento da cobrança.';
COMMENT ON COLUMN configuracoes.nota_teto_atraso IS
  'Máximo de pontos que UMA cobrança atrasada pode custar.';
COMMENT ON COLUMN configuracoes.nota_peso_cancelamento IS
  'Pontos perdidos por peça cancelada na Expedição.';
COMMENT ON COLUMN configuracoes.nota_bonus_em_dia IS
  'Pontos ganhos por cobrança paga no dia do vencimento.';
COMMENT ON COLUMN configuracoes.nota_janela_meses IS
  'Quantos meses de histórico entram na nota. Fora da janela, não conta.';

-- ── 2. Índice do cancelamento ───────────────────────────────────────────────
-- Parcial: cancelamento é fração mínima de `vendas`, e o predicado aqui é
-- idêntico ao da função — se divergir, o índice não é usado.
CREATE INDEX IF NOT EXISTS idx_vendas_cancelado_cliente
  ON vendas (tenant_id, cliente_nome)
  WHERE upper(btrim(status)) = 'CANCELADO';

CREATE INDEX IF NOT EXISTS idx_cobrancas_tenant_cliente
  ON cobrancas (tenant_id, cliente);

-- ── 3. A nota ───────────────────────────────────────────────────────────────
-- Agrupa por @ NORMALIZADO (minúsculas, sem ponto/traço/underline), a mesma
-- regra de src/lib/cliente.js e do crédito: 'bruh.correia' e 'bruhcorreia' são
-- a mesma pessoa, e sem isso a nota se dividiria em duas metades.
DROP FUNCTION IF EXISTS cliente_notas(uuid);

CREATE OR REPLACE FUNCTION cliente_notas(p_tenant_id uuid)
RETURNS TABLE (
  cliente_key   text,
  cliente       text,
  nota          integer,
  atrasos       integer,
  dias_atraso   integer,
  pior_atraso   integer,
  pendentes     integer,
  cancelamentos integer,
  em_dia        integer,
  eventos       integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_base   numeric;
  v_dia    numeric;
  v_teto   numeric;
  v_cancel numeric;
  v_bonus  numeric;
  v_meses  integer;
  v_hoje   date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_corte  date;
BEGIN
  -- SECURITY DEFINER ignora RLS, e a policy de `vendas` é USING (true): sem a
  -- checagem aqui dentro bastaria o tenant_id de outra empresa para ler a
  -- reputação da carteira de clientes dela.
  IF NOT EXISTS (
    SELECT 1 FROM users_perfil u
     WHERE u.id = auth.uid()
       AND (u.tenant_id = p_tenant_id OR u.role = 'master')
  ) THEN
    RAISE EXCEPTION 'Sem acesso as notas desta empresa';
  END IF;

  SELECT c.nota_base, c.nota_peso_atraso_dia, c.nota_teto_atraso,
         c.nota_peso_cancelamento, c.nota_bonus_em_dia, c.nota_janela_meses
    INTO v_base, v_dia, v_teto, v_cancel, v_bonus, v_meses
    FROM configuracoes c
   WHERE c.tenant_id = p_tenant_id;

  -- Empresa sem linha em `configuracoes` (ou coluna em branco) vale o padrão.
  v_base   := coalesce(v_base,   100);
  v_dia    := coalesce(v_dia,    1);
  v_teto   := coalesce(v_teto,   5);
  v_cancel := coalesce(v_cancel, 3);
  v_bonus  := coalesce(v_bonus,  1);
  v_meses  := coalesce(v_meses,  12);

  v_corte := (v_hoje - (v_meses || ' months')::interval)::date;

  RETURN QUERY
  WITH cob AS (
    SELECT
      regexp_replace(lower(btrim(k.cliente)), '[._-]', '', 'g') AS q_key,
      btrim(k.cliente)                                          AS q_nome,
      upper(btrim(k.status)) IN ('PAGO', 'BAIXADO')             AS q_paga,
      GREATEST(
        k.data,
        (k.created_at AT TIME ZONE 'America/Sao_Paulo')::date
      )                                                         AS q_venc,
      (k.data_pagamento AT TIME ZONE 'America/Sao_Paulo')::date  AS q_pago_em
      FROM cobrancas k
     WHERE k.tenant_id = p_tenant_id
       AND btrim(coalesce(k.cliente, '')) <> ''
       AND upper(btrim(coalesce(k.status, ''))) <> 'CANCELADO'
       AND k.data >= v_corte
  ),
  cob_calc AS (
    SELECT
      x.q_key,
      x.q_nome,
      x.q_paga,
      -- Cobrança paga sem `data_pagamento` (baixa manual antiga) conta como
      -- zero dia: não dá para saber quando entrou, e supor atraso até hoje
      -- cobraria de quem já pagou. Também não ganha bônus, por isso q_tem_data.
      (x.q_pago_em IS NOT NULL) AS q_tem_data,
      CASE
        WHEN x.q_paga THEN GREATEST(0, coalesce(x.q_pago_em - x.q_venc, 0))
        ELSE GREATEST(0, v_hoje - x.q_venc)
      END AS q_dias
      FROM cob x
  ),
  agg_cob AS (
    SELECT
      y.q_key,
      max(y.q_nome)                                                      AS q_nome,
      count(*) FILTER (WHERE y.q_dias > 0)::int                          AS q_atrasos,
      coalesce(sum(y.q_dias) FILTER (WHERE y.q_dias > 0), 0)::int        AS q_soma_dias,
      coalesce(max(y.q_dias), 0)::int                                    AS q_pior,
      count(*) FILTER (WHERE NOT y.q_paga)::int                          AS q_pend,
      count(*) FILTER (WHERE y.q_paga AND y.q_tem_data
                         AND y.q_dias = 0)::int                          AS q_emdia,
      coalesce(sum(LEAST(v_teto, y.q_dias))
                 FILTER (WHERE y.q_dias > 0), 0)                         AS q_penal,
      count(*)::int                                                      AS q_total
      FROM cob_calc y
     GROUP BY y.q_key
  ),
  canc AS (
    SELECT
      regexp_replace(lower(btrim(v.cliente_nome)), '[._-]', '', 'g') AS q_key,
      max(btrim(v.cliente_nome))                                     AS q_nome,
      count(*)::int                                                  AS q_qtd
      FROM vendas v
     WHERE v.tenant_id = p_tenant_id
       AND upper(btrim(v.status)) = 'CANCELADO'
       AND btrim(coalesce(v.cliente_nome, '')) <> ''
       AND coalesce(
             v.data_live,
             (v.created_at AT TIME ZONE 'America/Sao_Paulo')::date
           ) >= v_corte
       AND coalesce(v.etapa, '') <> 'rascunho'
     GROUP BY 1
  )
  SELECT
    coalesce(a.q_key,  c.q_key),
    coalesce(a.q_nome, c.q_nome),
    GREATEST(0, LEAST(v_base,
      v_base
        - (coalesce(a.q_penal,  0) * v_dia)
        - (coalesce(c.q_qtd,    0) * v_cancel)
        + (coalesce(a.q_emdia,  0) * v_bonus)
    ))::int,
    coalesce(a.q_atrasos,   0),
    coalesce(a.q_soma_dias, 0),
    coalesce(a.q_pior,      0),
    coalesce(a.q_pend,      0),
    coalesce(c.q_qtd,       0),
    coalesce(a.q_emdia,     0),
    coalesce(a.q_total, 0) + coalesce(c.q_qtd, 0)
    FROM agg_cob a
    FULL OUTER JOIN canc c ON c.q_key = a.q_key;
END;
$$;

COMMENT ON FUNCTION cliente_notas(uuid) IS
  'Reputação de pagamento por cliente (@ normalizado) na janela de nota_janela_meses. eventos = 0 significa cliente sem histórico: a tela mostra "novo", não nota.';

GRANT EXECUTE ON FUNCTION cliente_notas(uuid) TO authenticated;
