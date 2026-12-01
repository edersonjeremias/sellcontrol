-- ================================================================
-- DESCONTO DA FALTA LIGADO AO ACERTO
--
-- A falta era lancada em Faltas e Atrasos com o valor digitado a mao,
-- e o valor so aparecia no resumo daquela aba: nao chegava em Vales e
-- Pagamentos, que e onde o acerto da funcionaria acontece. Quem
-- lancava tinha que calcular o valor do dia de cabeca e lembrar de
-- repetir o desconto do outro lado.
--
-- A ocorrencia passa a gerar um lancamento de DESCONTO amarrado a ela
-- por ocorrencia_id, com indice unico: regravar a ocorrencia atualiza
-- o mesmo desconto em vez de criar outro.
--
-- Rodar inteiro no SQL Editor do Supabase.
-- ================================================================

ALTER TABLE rh_lancamentos
  ADD COLUMN IF NOT EXISTS ocorrencia_id UUID REFERENCES rh_ocorrencias(id) ON DELETE CASCADE;

COMMENT ON COLUMN rh_lancamentos.ocorrencia_id IS
  'Falta ou atraso que gerou este desconto; apagar a ocorrencia apaga o lancamento';

CREATE UNIQUE INDEX IF NOT EXISTS uq_rh_lanc_ocorrencia
  ON rh_lancamentos (ocorrencia_id)
  WHERE ocorrencia_id IS NOT NULL;
