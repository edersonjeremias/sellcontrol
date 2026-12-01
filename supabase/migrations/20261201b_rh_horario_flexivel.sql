-- ================================================================
-- HORARIO FLEXIVEL
--
-- A jornada cadastrada e uma so por funcionario, e todo dia era
-- medido contra ela. Quem entra as 13h num dia e as 8h no outro
-- aparecia com "Atraso 332min" num dia de trabalho normal - numero
-- falso num documento que a funcionaria assina.
--
-- Sem dia fixo para o turno da tarde, escala por dia da semana nao
-- resolve. O que vale para essa pessoa e cumprir a carga do dia e o
-- intervalo de almoco, nao bater em um horario determinado.
--
-- Marcada como flexivel, a pessoa deixa de ter atraso apontado. As
-- horas por dia continuam vindo da jornada (e o que define o saldo)
-- e o intervalo minimo de almoco continua valendo.
--
-- Rodar inteiro no SQL Editor do Supabase.
-- ================================================================

ALTER TABLE funcionarios
  ADD COLUMN IF NOT EXISTS horario_flexivel BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN funcionarios.horario_flexivel IS
  'Sem horario fixo de entrada: nao aponta atraso, cobra a carga diaria e o intervalo';
