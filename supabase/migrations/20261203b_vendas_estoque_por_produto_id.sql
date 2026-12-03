-- ============================================================================
-- BAIXA DE ESTOQUE PELA PEÇA ESCOLHIDA, NÃO PELO CÓDIGO
-- ============================================================================
-- 20261121b fez o banco casar venda com produto pelo código. A premissa era
-- que o código identificasse a peça — e não identifica: 2.493 das 2.909 peças
-- ativas (86%) dividem o código com outra. O código 1104 sozinho responde por
-- dez peças diferentes: Regata, Pijama, Blusinha, Manta, Camiseta, Vestido.
--
-- O efeito não era "o estoque não baixa". Era pior, porque silencioso: a baixa
-- acontecia sempre (40 de 40 vendas do dia tinham estoque_produto_id), só que
-- na peça que o desempate escolhesse — publicada na loja primeiro, depois a de
-- maior estoque, depois a mais recente. Vendia-se o Vestido e baixava de uma
-- Regata. Ao excluir a linha, a devolução voltava certinho para a Regata, e
-- quem olhava o Vestido via o estoque intacto e concluía que não voltava.
--
-- Quando a linha vem da busca de produtos, a tela sabe exatamente qual peça é.
-- Essa informação existia em memória (`_produtoId`) e nunca chegava ao banco.
-- Agora chega, em `vendas.produto_id`, e é ela que manda.
--
-- O casamento por código continua, como segunda opção, para a peça digitada à
-- mão — que não tem outra pista. Com 86% de códigos repetidos ele continua
-- sendo um palpite, e a saída de verdade para esse caso é cadastrar a peça com
-- código próprio.
--
-- Idempotente.
-- ============================================================================

ALTER TABLE vendas
  ADD COLUMN IF NOT EXISTS produto_id uuid;

COMMENT ON COLUMN vendas.produto_id IS
  'Peça do cadastro que originou esta linha, quando ela veio da busca de produtos. Tem prioridade sobre o casamento por código na baixa de estoque.';

CREATE INDEX IF NOT EXISTS idx_vendas_produto_id
  ON vendas (produto_id)
  WHERE produto_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- Trigger — parte de 20261122_fix_estoque_upsert, com uma linha diferente:
-- a origem do produto passa a ser produto_id, caindo no código só sem ele.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION vendas_sincroniza_estoque()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tinha boolean;
  v_tem   boolean;
  v_prod  uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Linha apagada com baixa no lombo: devolve a peça ao estoque
    IF OLD.estoque_produto_id IS NOT NULL THEN
      UPDATE produtos
         SET quantidade = quantidade + 1
       WHERE id = OLD.estoque_produto_id;
    END IF;
    RETURN OLD;
  END IF;

  -- Upsert de linha que já existe: o BEFORE INSERT roda primeiro, mas quem
  -- manda é o BEFORE UPDATE logo em seguida. Sem esta saída, todo salvamento
  -- automático da tela de Vendas baixaria o estoque de novo.
  IF TG_OP = 'INSERT' AND NEW.id IS NOT NULL
     AND EXISTS (SELECT 1 FROM vendas v WHERE v.id = NEW.id) THEN
    RETURN NEW;
  END IF;

  v_tem   := btrim(coalesce(NEW.cliente_nome, '')) <> '';
  v_tinha := TG_OP = 'UPDATE' AND btrim(coalesce(OLD.cliente_nome, '')) <> '';

  -- Ganhou cliente agora: baixa uma peça
  IF v_tem AND NOT v_tinha AND NEW.estoque_produto_id IS NULL THEN
    -- A peça escolhida na busca manda. O código é o palpite de quem digitou
    -- à mão, e com código repetido ele acerta a peça errada.
    v_prod := coalesce(
      NEW.produto_id,
      vendas_produto_do_codigo(NEW.tenant_id, NEW.codigo)
    );
    IF v_prod IS NOT NULL THEN
      -- Baixa mesmo que o saldo fique negativo: a tela já trata quantidade
      -- negativa como "saiu além do estoque", e o que não pode acontecer é a
      -- peça vendida continuar disponível na loja.
      UPDATE produtos
         SET quantidade = quantidade - 1
       WHERE id = v_prod;
      NEW.estoque_produto_id := v_prod;
    END IF;
    RETURN NEW;
  END IF;

  -- Perdeu o cliente (linha limpa na digitação): devolve.
  -- O TG_OP tem de vir antes: em INSERT o registro OLD não existe, e ler
  -- OLD.alguma_coisa ali derruba o insert inteiro.
  IF TG_OP = 'UPDATE' AND NOT v_tem AND OLD.estoque_produto_id IS NOT NULL THEN
    UPDATE produtos
       SET quantidade = quantidade + 1
     WHERE id = OLD.estoque_produto_id;
    NEW.estoque_produto_id := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- O trigger escuta produto_id também: linha que já tem cliente e recebe a peça
-- depois precisa reavaliar a baixa.
DROP TRIGGER IF EXISTS trg_vendas_estoque ON vendas;

CREATE TRIGGER trg_vendas_estoque
  BEFORE INSERT OR UPDATE OF cliente_nome, codigo, produto_id ON vendas
  FOR EACH ROW EXECUTE FUNCTION vendas_sincroniza_estoque();
