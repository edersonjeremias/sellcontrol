-- ================================================================
-- INTERVALO MINIMO DE ALMOCO
--
-- A funcionaria voltou do almoco em 21 minutos e o ponto aceitou.
-- A CLT (art. 71) exige no minimo uma hora de intervalo em jornada
-- acima de seis horas, e intervalo nao cumprido vira hora extra com
-- adicional: o sistema estava deixando passar um passivo.
--
-- A volta do almoco antes do tempo passa a ser recusada, dizendo
-- quantos minutos faltam. A trava fica no banco porque a hora de
-- referencia e a do servidor: conferir so na tela deixaria a regra
-- na mao do relogio do aparelho.
--
-- O minimo vem do proprio cadastro: a diferenca entre a saida e a
-- volta do almoco da jornada. Quem precisa de outro valor usa
-- intervalo_minimo_minutos. Zero desliga a trava para a pessoa.
--
-- Rodar inteiro no SQL Editor do Supabase.
-- ================================================================

-- ── 1. Minimo por funcionario ──────────────────────────────────
ALTER TABLE funcionarios
  ADD COLUMN IF NOT EXISTS intervalo_minimo_minutos INT;

COMMENT ON COLUMN funcionarios.intervalo_minimo_minutos IS
  'Minutos minimos de almoco; vazio usa a jornada cadastrada, 0 desliga a trava';

-- ── 2. Quanto a pessoa precisa descansar ───────────────────────
CREATE OR REPLACE FUNCTION rh_intervalo_minimo(p_funcionario UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT COALESCE(
    f.intervalo_minimo_minutos,
    CASE
      WHEN f.hora_saida_almoco IS NOT NULL AND f.hora_volta_almoco IS NOT NULL
      THEN GREATEST(0, (EXTRACT(EPOCH FROM (f.hora_volta_almoco - f.hora_saida_almoco)) / 60)::INT)
    END,
    60
  )
  FROM funcionarios f
  WHERE f.id = p_funcionario;
$fn$;

-- ── 3. A lista do quiosque leva o minimo junto ─────────────────
-- Com o minimo em maos, a tela mostra o contador e evita a viagem
-- perdida de tirar a selfie para ser recusada no fim.
DROP FUNCTION IF EXISTS rh_funcionarios_ponto();

CREATE FUNCTION rh_funcionarios_ponto()
RETURNS TABLE (id UUID, nome TEXT, apelido TEXT, tem_pin BOOLEAN, intervalo_min INT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT f.id, f.nome, f.apelido, (f.pin_ponto_hash IS NOT NULL),
         COALESCE(
           f.intervalo_minimo_minutos,
           CASE
             WHEN f.hora_saida_almoco IS NOT NULL AND f.hora_volta_almoco IS NOT NULL
             THEN GREATEST(0, (EXTRACT(EPOCH FROM (f.hora_volta_almoco - f.hora_saida_almoco)) / 60)::INT)
           END,
           60
         )
    FROM funcionarios f
   WHERE f.ativo IS TRUE
     AND f.bate_ponto IS TRUE
     AND f.tenant_id = (SELECT up.tenant_id FROM users_perfil up WHERE up.id = auth.uid())
   ORDER BY COALESCE(f.apelido, f.nome);
$fn$;

-- ── 4. Registro da batida, agora com a trava do intervalo ──────
CREATE OR REPLACE FUNCTION rh_registrar_ponto(
  p_funcionario UUID,
  p_pin         TEXT,
  p_tipo        TEXT,
  p_foto        TEXT DEFAULT NULL,
  p_origem      TEXT DEFAULT 'QUIOSQUE',
  p_lat         DOUBLE PRECISION DEFAULT NULL,
  p_lng         DOUBLE PRECISION DEFAULT NULL,
  p_precisao    DOUBLE PRECISION DEFAULT NULL
)
RETURNS TABLE (id UUID, registrado_em TIMESTAMPTZ, comprovante TEXT, distancia INT, fora BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_tenant       UUID;
  v_role         TEXT;
  v_func         funcionarios%ROWTYPE;
  v_comprovante  TEXT;
  v_lat_loja     DOUBLE PRECISION;
  v_lng_loja     DOUBLE PRECISION;
  v_raio         INT;
  v_exigir       BOOLEAN;
  v_dist         INT;
  v_fora         BOOLEAN;
  v_limite       INT;
  v_ip           TEXT;
  v_dia          DATE;
  v_feitas       TEXT[];
  v_exige        TEXT;
  v_saida_almoco TIMESTAMPTZ;
  v_min_interv   INT;
  v_falta_min    INT;
BEGIN
  SELECT up.tenant_id, up.role INTO v_tenant, v_role
    FROM users_perfil up
   WHERE up.id = auth.uid();

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Sem permissao';
  END IF;

  IF p_tipo NOT IN ('ENTRADA', 'SAIDA_ALMOCO', 'VOLTA_ALMOCO', 'SAIDA') THEN
    RAISE EXCEPTION 'Tipo de marcacao invalido';
  END IF;

  SELECT f.* INTO v_func
    FROM funcionarios f
   WHERE f.id = p_funcionario
     AND (f.tenant_id = v_tenant OR v_role = 'master');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Funcionario nao encontrado';
  END IF;

  IF v_func.ativo IS FALSE THEN
    RAISE EXCEPTION 'Funcionario inativo';
  END IF;

  IF v_func.bate_ponto IS FALSE THEN
    RAISE EXCEPTION 'Este funcionario nao bate ponto';
  END IF;

  IF v_func.pin_ponto_hash IS NULL THEN
    RAISE EXCEPTION 'PIN ainda nao cadastrado';
  END IF;

  IF v_func.pin_ponto_hash <> md5(COALESCE(p_pin, '') || v_func.id::text) THEN
    RAISE EXCEPTION 'PIN incorreto';
  END IF;

  -- ── Ordem das batidas no dia ────────────────────────────────
  v_dia := (NOW() AT TIME ZONE 'America/Sao_Paulo')::date;

  SELECT COALESCE(array_agg(m.tipo), ARRAY[]::TEXT[])
    INTO v_feitas
    FROM rh_ponto_marcacoes m
   WHERE m.funcionario_id = v_func.id
     AND m.dia = v_dia;

  IF p_tipo = ANY(v_feitas) THEN
    RAISE EXCEPTION 'Essa batida ja foi registrada hoje';
  END IF;

  v_exige := CASE p_tipo
    WHEN 'SAIDA_ALMOCO' THEN 'ENTRADA'
    WHEN 'VOLTA_ALMOCO' THEN 'SAIDA_ALMOCO'
    WHEN 'SAIDA'        THEN 'ENTRADA'
    ELSE NULL
  END;

  IF v_exige IS NOT NULL AND NOT (v_exige = ANY(v_feitas)) THEN
    RAISE EXCEPTION 'Fora de ordem: registre % antes',
      CASE v_exige
        WHEN 'ENTRADA'      THEN 'a entrada'
        WHEN 'SAIDA_ALMOCO' THEN 'a saida para o almoco'
      END;
  END IF;

  -- ── Intervalo minimo de almoco ──────────────────────────────
  IF p_tipo = 'VOLTA_ALMOCO' THEN
    v_min_interv := rh_intervalo_minimo(v_func.id);

    IF COALESCE(v_min_interv, 0) > 0 THEN
      SELECT m.registrado_em INTO v_saida_almoco
        FROM rh_ponto_marcacoes m
       WHERE m.funcionario_id = v_func.id
         AND m.dia  = v_dia
         AND m.tipo = 'SAIDA_ALMOCO'
       ORDER BY m.registrado_em DESC
       LIMIT 1;

      IF v_saida_almoco IS NOT NULL THEN
        v_falta_min := v_min_interv - FLOOR(EXTRACT(EPOCH FROM (NOW() - v_saida_almoco)) / 60)::INT;

        IF v_falta_min > 0 THEN
          RAISE EXCEPTION 'Intervalo incompleto: faltam % minuto(s) para completar % minutos de almoco',
            v_falta_min, v_min_interv;
        END IF;
      END IF;
    END IF;
  END IF;

  -- ── Cerca: so vale se a loja tiver posicao cadastrada ───────
  SELECT c.ponto_latitude, c.ponto_longitude,
         COALESCE(c.ponto_raio_metros, 150), COALESCE(c.ponto_exigir_local, TRUE)
    INTO v_lat_loja, v_lng_loja, v_raio, v_exigir
    FROM configuracoes c
   WHERE c.tenant_id = v_func.tenant_id;

  IF v_lat_loja IS NOT NULL AND v_lng_loja IS NOT NULL THEN
    IF p_lat IS NULL OR p_lng IS NULL THEN
      IF v_exigir THEN
        RAISE EXCEPTION 'Localizacao nao autorizada no aparelho. Libere o acesso a localizacao para bater o ponto';
      END IF;
    ELSE
      v_dist   := rh_distancia_metros(v_lat_loja, v_lng_loja, p_lat, p_lng);
      v_limite := v_raio + LEAST(COALESCE(p_precisao, 0)::INT, 100);
      v_fora   := v_dist > v_limite;

      IF v_fora AND v_exigir THEN
        RAISE EXCEPTION 'Fora da loja: % m de distancia (limite de % m)', v_dist, v_limite;
      END IF;
    END IF;
  END IF;

  v_comprovante := upper(substr(md5(gen_random_uuid()::text), 1, 6));

  BEGIN
    v_ip := split_part(current_setting('request.headers', TRUE)::json ->> 'x-forwarded-for', ',', 1);
  EXCEPTION WHEN OTHERS THEN
    v_ip := NULL;
  END;

  RETURN QUERY
  INSERT INTO rh_ponto_marcacoes AS m (
    tenant_id, funcionario_id, tipo, origem, foto_path, comprovante, registrado_por,
    latitude, longitude, precisao_metros, distancia_metros, fora_da_cerca, ip
  ) VALUES (
    v_func.tenant_id, v_func.id, p_tipo, p_origem, p_foto, v_comprovante, auth.uid(),
    p_lat, p_lng, ROUND(p_precisao)::INT, v_dist, v_fora, v_ip
  )
  RETURNING m.id, m.registrado_em, m.comprovante, m.distancia_metros, m.fora_da_cerca;
END;
$fn$;

REVOKE ALL ON FUNCTION rh_intervalo_minimo(UUID) FROM public, anon;
REVOKE ALL ON FUNCTION rh_funcionarios_ponto()   FROM public, anon;
REVOKE ALL ON FUNCTION rh_registrar_ponto(UUID, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM public, anon;
GRANT EXECUTE ON FUNCTION rh_intervalo_minimo(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION rh_funcionarios_ponto()   TO authenticated;
GRANT EXECUTE ON FUNCTION rh_registrar_ponto(UUID, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
