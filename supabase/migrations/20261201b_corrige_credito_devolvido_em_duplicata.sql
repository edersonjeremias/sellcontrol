-- ============================================================================
-- Correção: devolução de crédito repetida em lilian.y.saito (01/12/2026 13:12)
--
-- O botão "Sim" do modal de confirmação de Cobranças não travava durante a
-- exclusão. Ao excluir a cobrança, cada clique rodou a devolução inteira: o
-- mesmo crédito de R$ 39,10 voltou três vezes e o saldo virou R$ 117,30 em vez
-- de R$ 39,10. Duas das três linhas leram saldo anterior R$ 0,00 — prova de que
-- rodaram ao mesmo tempo, antes de qualquer uma gravar.
--
-- Este script apaga as devoluções repetidas daquele minuto e tira do saldo o
-- valor que elas somaram a mais.
--
-- É idempotente: rodando de novo não encontra duplicata nenhuma e não faz nada.
--
-- Rode as três partes na ordem. A PARTE 1 é só conferência — olhe o resultado
-- antes de rodar a PARTE 2.
-- ============================================================================


-- ─────────────────────────────────────────────────────────────────────────────
-- PARTE 1 — CONFERIR (não altera nada)
-- ─────────────────────────────────────────────────────────────────────────────

-- 1a) As devoluções daquele minuto. Esperado: 3 linhas de R$ 39,10.
--     A mais antiga fica; as outras serão apagadas.
SELECT
  h.id,
  h.created_at AT TIME ZONE 'America/Sao_Paulo' AS quando,
  t.nome                                        AS empresa,
  h.cliente,
  h.tipo,
  h.valor,
  h.saldo_anterior,
  h.saldo_posterior,
  h.motivo,
  CASE WHEN h.id = (
    SELECT h2.id FROM creditos_historico h2
     WHERE h2.tenant_id = h.tenant_id
       AND lower(h2.cliente) = lower(h.cliente)
       AND h2.tipo  = 'CREDITO'
       AND h2.valor = h.valor
       AND (h2.created_at AT TIME ZONE 'America/Sao_Paulo')
             >= TIMESTAMP '2026-12-01 13:12:00'
       AND (h2.created_at AT TIME ZONE 'America/Sao_Paulo')
             <  TIMESTAMP '2026-12-01 13:13:00'
     ORDER BY h2.created_at, h2.id
     LIMIT 1
  ) THEN 'MANTÉM' ELSE 'APAGA' END AS acao
FROM creditos_historico h
JOIN tenants t ON t.id = h.tenant_id
WHERE lower(h.cliente) = 'lilian.y.saito'
  AND h.tipo = 'CREDITO'
  AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
        >= TIMESTAMP '2026-12-01 13:12:00'
  AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
        <  TIMESTAMP '2026-12-01 13:13:00'
ORDER BY h.created_at;

-- 1b) Saldo atual. Esperado: R$ 117,30 (o errado).
SELECT
  t.nome        AS empresa,
  c.cliente,
  SUM(c.saldo_restante) AS saldo_atual
FROM creditos c
JOIN tenants t ON t.id = c.tenant_id
WHERE lower(replace(replace(replace(c.cliente, '.', ''), '_', ''), '-', ''))
      = 'lilianysaito'
GROUP BY t.nome, c.cliente;


-- ─────────────────────────────────────────────────────────────────────────────
-- PARTE 2 — CORRIGIR
-- ─────────────────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_tenant        UUID;
  v_qtd_tenants   INT;
  v_cliente  TEXT := 'lilian.y.saito';
  v_manter   UUID;
  v_excesso  NUMERIC(10,2);
  v_falta    NUMERIC(10,2);
  v_usar     NUMERIC(10,2);
  r          RECORD;
BEGIN
  -- Em qual empresa está a conta. Se o mesmo @ existir em duas, o script para:
  -- melhor não mexer do que mexer na empresa errada.
  SELECT COUNT(*) INTO v_qtd_tenants
    FROM (SELECT DISTINCT h.tenant_id
            FROM creditos_historico h
           WHERE lower(h.cliente) = lower(v_cliente)) x;

  IF v_qtd_tenants = 0 THEN
    RAISE NOTICE 'Nada a fazer: cliente % não tem histórico de crédito.', v_cliente;
    RETURN;
  END IF;

  IF v_qtd_tenants > 1 THEN
    RAISE EXCEPTION
      'O @ % existe em % empresas. Informe o tenant_id à mão antes de rodar.',
      v_cliente, v_qtd_tenants;
  END IF;

  SELECT DISTINCT h.tenant_id INTO v_tenant
    FROM creditos_historico h
   WHERE lower(h.cliente) = lower(v_cliente);

  -- A devolução legítima: a primeira daquele minuto.
  SELECT h.id INTO v_manter
    FROM creditos_historico h
   WHERE h.tenant_id = v_tenant
     AND lower(h.cliente) = lower(v_cliente)
     AND h.tipo = 'CREDITO'
     AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
           >= TIMESTAMP '2026-12-01 13:12:00'
     AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
           <  TIMESTAMP '2026-12-01 13:13:00'
   ORDER BY h.created_at, h.id
   LIMIT 1;

  IF v_manter IS NULL THEN
    RAISE NOTICE 'Nada a fazer: nenhuma devolução encontrada em 01/12/2026 13:12.';
    RETURN;
  END IF;

  -- Quanto as repetidas somaram a mais.
  SELECT COALESCE(SUM(h.valor), 0) INTO v_excesso
    FROM creditos_historico h
   WHERE h.tenant_id = v_tenant
     AND lower(h.cliente) = lower(v_cliente)
     AND h.tipo = 'CREDITO'
     AND h.id <> v_manter
     AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
           >= TIMESTAMP '2026-12-01 13:12:00'
     AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
           <  TIMESTAMP '2026-12-01 13:13:00';

  IF v_excesso <= 0 THEN
    RAISE NOTICE 'Nada a fazer: já corrigido (nenhuma devolução repetida).';
    RETURN;
  END IF;

  -- Tira o excesso do saldo, da linha de crédito mais antiga para a mais nova,
  -- que é a mesma ordem em que o sistema abate.
  v_falta := v_excesso;
  FOR r IN
    SELECT c.id, c.saldo_restante, c.valor_utilizado
      FROM creditos c
     WHERE c.tenant_id = v_tenant
       AND lower(replace(replace(replace(c.cliente, '.', ''), '_', ''), '-', ''))
           = lower(replace(replace(replace(v_cliente, '.', ''), '_', ''), '-', ''))
       AND c.saldo_restante > 0
     ORDER BY c.created_at
  LOOP
    EXIT WHEN v_falta <= 0;
    v_usar := LEAST(v_falta, r.saldo_restante);
    UPDATE creditos
       SET saldo_restante  = r.saldo_restante  - v_usar,
           valor_utilizado = r.valor_utilizado + v_usar
     WHERE id = r.id;
    v_falta := v_falta - v_usar;
  END LOOP;

  IF v_falta > 0 THEN
    RAISE EXCEPTION
      'Saldo insuficiente para estornar: faltaram R$ % de R$ %. Nada foi gravado.',
      v_falta, v_excesso;
  END IF;

  -- Só agora apaga as linhas repetidas do histórico.
  DELETE FROM creditos_historico h
   WHERE h.tenant_id = v_tenant
     AND lower(h.cliente) = lower(v_cliente)
     AND h.tipo = 'CREDITO'
     AND h.id <> v_manter
     AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
           >= TIMESTAMP '2026-12-01 13:12:00'
     AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')
           <  TIMESTAMP '2026-12-01 13:13:00';

  RAISE NOTICE 'Corrigido: R$ % de devolução repetida retirados do saldo de %.',
    v_excesso, v_cliente;
END $$;


-- ─────────────────────────────────────────────────────────────────────────────
-- PARTE 3 — CONFERIR DEPOIS. Esperado: R$ 39,10.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  t.nome        AS empresa,
  c.cliente,
  SUM(c.saldo_restante) AS saldo_corrigido
FROM creditos c
JOIN tenants t ON t.id = c.tenant_id
WHERE lower(replace(replace(replace(c.cliente, '.', ''), '_', ''), '-', ''))
      = 'lilianysaito'
GROUP BY t.nome, c.cliente;
