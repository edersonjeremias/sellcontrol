-- ================================================================
-- EM QUE ACERTO O DESCONTO DA FALTA ENTRA
--
-- O desconto da falta nascia no acerto do mes da propria falta,
-- enquanto comissao e horas extras do mesmo mes caem no acerto
-- seguinte, que e quando a folha sai. Resultado: a falta de 10/11
-- ficou parada no acerto de novembro, ja fechado, e nao foi
-- descontada do pagamento.
--
-- A ocorrencia passa a dizer em que acerto o desconto entra. O
-- padrao de quem lanca agora e o mes seguinte, mas o campo fica a
-- vista porque nem sempre e assim: falta no comeco do mes pode
-- entrar no acerto do proprio mes, se a folha ainda nao saiu.
--
-- O preenchimento das que ja existem usa o mes da ocorrencia - o
-- comportamento de hoje - para nenhum desconto mudar de acerto
-- sozinho. Quem precisar mover, edita a ocorrencia.
--
-- Rodar inteiro no SQL Editor do Supabase.
-- ================================================================

ALTER TABLE rh_ocorrencias
  ADD COLUMN IF NOT EXISTS competencia_pagamento DATE;

COMMENT ON COLUMN rh_ocorrencias.competencia_pagamento IS
  'Acerto em que o desconto entra; vazio usa o mes da ocorrencia';

UPDATE rh_ocorrencias
   SET competencia_pagamento = date_trunc('month', data)::date
 WHERE competencia_pagamento IS NULL;
