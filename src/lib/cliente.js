// Identidade do cliente — fonte única
//
// O cliente é identificado pelo @ do Instagram, digitado à mão em `vendas`,
// `cobrancas` e `creditos`. A mesma pessoa aparece como 'bruh.correia',
// 'bruhcorreia' e 'Bruh_Correia', então comparar texto cru divide o histórico
// dela em três.
//
// Esta regra é a mesma da função `cliente_notas` no banco (migration
// 20261203_nota_cliente.sql). Se mudar aqui, muda lá: a nota é casada com a
// lista do autocomplete por esta chave.
export function chaveCliente(nome) {
  return String(nome || '').toLowerCase().trim().replace(/[._-]/g, '')
}
