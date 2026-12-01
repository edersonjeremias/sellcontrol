-- ================================================================
-- CNPJ DA EMPRESA NO RECIBO E NO ESPELHO
--
-- O recibo de pagamento saia com o CPF do dono no lugar do CNPJ da
-- empresa. A origem e configuracoes.cpf_cnpj, que e o documento do
-- REMETENTE das encomendas - serve para o frete, nao para dizer quem
-- e o empregador num documento que o funcionario assina.
--
-- O CNPJ da empresa vive em tenants.cnpj, e a RLS de tenants so deixa
-- o master ler. Esta funcao devolve apenas nome e CNPJ da propria
-- empresa de quem chamou, que e dado de cabecalho de documento, nao
-- informacao sensivel - e nao abre a tabela inteira para ninguem.
--
-- O UPDATE copia para configuracoes.cnpj quando estiver vazio, para
-- quem ja cadastrou o CNPJ no castro da empresa nao precisar digitar
-- de novo.
--
-- Rodar inteiro no SQL Editor do Supabase.
-- ================================================================

CREATE OR REPLACE FUNCTION meu_tenant_empresa()
RETURNS TABLE (nome TEXT, cnpj TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT t.nome, t.cnpj
    FROM tenants t
   WHERE t.id = (SELECT up.tenant_id FROM users_perfil up WHERE up.id = auth.uid());
$fn$;

REVOKE ALL ON FUNCTION meu_tenant_empresa() FROM public, anon;
GRANT EXECUTE ON FUNCTION meu_tenant_empresa() TO authenticated;

-- Quem ja tem o CNPJ no cadastro da empresa nao precisa digitar de novo
UPDATE configuracoes c
   SET cnpj = t.cnpj
  FROM tenants t
 WHERE t.id = c.tenant_id
   AND COALESCE(c.cnpj, '') = ''
   AND COALESCE(t.cnpj, '') <> '';
