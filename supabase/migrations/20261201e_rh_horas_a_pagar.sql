-- ================================================================
-- HORAS EXTRAS E ADICIONAL NOTURNO NO ACERTO
--
-- O espelho ja apurava as horas, mas elas morriam ali: na hora de
-- fazer a folha era preciso calcular tudo a mao. Agora o fechamento
-- do mes gera os lancamentos em Vales e Pagamentos, uma verba por
-- linha, como a folha precisa:
--
--   - hora extra diurna         (adicional de 50%)
--   - hora extra noturna        (50% e 20%, um sobre o outro)
--   - adicional noturno         (20% sobre a hora ja paga no salario)
--
-- Sao verbas distintas de proposito: somar as tres numa linha so
-- esconde a base de calculo de cada uma, que e o que o contador e a
-- fiscalizacao pedem.
--
-- O vinculo e com o fechamento do mes (rh_ponto_fechamentos), com
-- indice unico por verba: refazer o fechamento atualiza as mesmas
-- linhas em vez de empilhar outras.
--
-- Rodar inteiro no SQL Editor do Supabase.
-- ================================================================

-- ── 1. Percentuais da empresa ──────────────────────────────────
-- Convencao coletiva pode exigir mais que o minimo legal.
ALTER TABLE configuracoes
  ADD COLUMN IF NOT EXISTS rh_adicional_extra   NUMERIC(5,2) DEFAULT 50,
  ADD COLUMN IF NOT EXISTS rh_adicional_noturno NUMERIC(5,2) DEFAULT 20;

COMMENT ON COLUMN configuracoes.rh_adicional_extra   IS
  'Percentual da hora extra; minimo legal 50 (CF art. 7, XVI)';
COMMENT ON COLUMN configuracoes.rh_adicional_noturno IS
  'Percentual do adicional noturno; minimo legal 20 (CLT art. 73)';

-- ── 2. Ligacao do lancamento com o fechamento ──────────────────
ALTER TABLE rh_lancamentos
  ADD COLUMN IF NOT EXISTS ponto_fechamento_id UUID REFERENCES rh_ponto_fechamentos(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS verba TEXT;

COMMENT ON COLUMN rh_lancamentos.ponto_fechamento_id IS
  'Fechamento de ponto que gerou este lancamento';
COMMENT ON COLUMN rh_lancamentos.verba IS
  'EXTRA_DIURNA, EXTRA_NOTURNA ou ADICIONAL_NOTURNO';

CREATE UNIQUE INDEX IF NOT EXISTS uq_rh_lanc_verba
  ON rh_lancamentos (ponto_fechamento_id, verba)
  WHERE ponto_fechamento_id IS NOT NULL;

-- ── 3. O que ficou apurado, guardado no fechamento ─────────────
ALTER TABLE rh_ponto_fechamentos
  ADD COLUMN IF NOT EXISTS extras_diurnas       NUMERIC(8,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extras_noturnas      NUMERIC(8,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS noturnas_na_jornada  NUMERIC(8,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS valor_horas          NUMERIC(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS modo_horas           TEXT,
  ADD COLUMN IF NOT EXISTS competencia_pagamento DATE;

COMMENT ON COLUMN rh_ponto_fechamentos.modo_horas IS
  'extras = paga hora extra dia a dia; saldo = banco de horas, paga o liquido';
COMMENT ON COLUMN rh_ponto_fechamentos.competencia_pagamento IS
  'Acerto em que as horas do mes foram lancadas';
