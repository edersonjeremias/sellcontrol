/**
 * Campo de dinheiro — o padrão único do sistema.
 *
 * Quem digita só aperta números e o valor se monta da direita para a esquerda,
 * em centavos: `7` vira `0,07`, `79` vira `0,79`, `7990` vira `79,90`. Sem
 * vírgula para digitar e sem o cursor pular. É assim na tela de Vendas, e é
 * assim em todo campo que recebe dinheiro — preço, promoção, custo, frete,
 * crédito, vale, salário, conta a pagar, valor de cobrança, desconto.
 *
 * Este arquivo é a fonte única. Já houve quatro cópias da mesma máscara
 * espalhadas (`rhService`, `freteUi`, `ContasPagarPage` e esta), e os campos
 * se comportavam diferente dependendo da tela.
 *
 * O input nunca tem estado próprio: o valor vem do estado do pai e volta por
 * `onChange`, sempre passando por `formatarAoDigitar`.
 */

/** Campo de preço de peça: no máximo 9.999,99. É o que as colunas comportam. */
export const DIGITOS_PRECO = 6

/**
 * Campo de dinheiro que não é preço de peça: no máximo 9.999.999,99.
 * Salário, conta a pagar e vale passam de R$ 10 mil sem susto — limitar esses
 * campos a 9.999,99 impediria de digitar valores legítimos.
 */
export const DIGITOS_VALOR = 9

/**
 * Formata o que foi digitado, montando o valor em centavos da direita para a
 * esquerda. É o que vai no `onChange` do campo.
 *
 * @param {string|number} valor      - o que está no campo
 * @param {number} [maxDigitos]      - teto de dígitos (ver as constantes acima)
 * @returns {string} - "1.234,56", ou '' quando não há dígito nenhum
 */
export function formatarAoDigitar(valor, maxDigitos = DIGITOS_PRECO) {
  const apenasNumeros = String(valor ?? '').replace(/\D/g, '')
  const limitado = apenasNumeros.slice(0, maxDigitos)
  if (!limitado) return ''

  const numero = parseInt(limitado, 10) / 100
  return numero
    .toFixed(2)
    .replace('.', ',')
    .replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1.')
}

/**
 * Número vindo do banco → texto do campo. Use ao abrir um formulário de
 * edição; sem isso o campo mostra `169` onde devia mostrar `169,00`, e o
 * primeiro toque na tecla reinterpreta tudo como centavos.
 *
 * Zero e vazio voltam '' de propósito: campo em branco é "não informado", e
 * `0,00` já escrito atrapalha quem vai digitar por cima.
 */
export function valorParaInput(numero, maxDigitos = DIGITOS_PRECO) {
  const v = Number(numero) || 0
  if (!v) return ''
  return formatarAoDigitar(String(Math.round(v * 100)), maxDigitos)
}

/**
 * Texto do campo → número, na hora de gravar. Tira o separador de milhar e
 * troca a vírgula pelo ponto.
 *
 * @returns {number} - 0 quando não há número
 */
export function parseMoney(texto) {
  if (texto === null || texto === undefined || texto === '') return 0
  const limpo = String(texto).replace(/R\$/g, '').replace(/\./g, '').replace(',', '.').trim()
  const num = parseFloat(limpo)
  return isNaN(num) ? 0 : num
}

/**
 * Igual ao `parseMoney`, mas campo vazio volta `null` em vez de `0`.
 * Serve onde "não informado" precisa ser diferente de "zero" — preço
 * promocional em branco não é uma peça de graça.
 */
export function parseMoneyOuNulo(texto) {
  if (texto === null || texto === undefined || String(texto).trim() === '') return null
  const limpo = String(texto).replace(/R\$/g, '').replace(/\./g, '').replace(',', '.').trim()
  const num = parseFloat(limpo)
  return isNaN(num) ? null : num
}

// ── Compatibilidade ────────────────────────────────────────────────────────
// Nomes antigos, mantidos porque ainda há chamadas por aí. Fazem o mesmo que
// os de cima; em código novo use `formatarAoDigitar` e `parseMoney`.

/** @deprecated use `formatarAoDigitar` */
export const formatarMoedaInput = (valor) => formatarAoDigitar(valor)

/** @deprecated devolve os centavos crus; use `parseMoney` */
export function parsearMoedaInput(valor) {
  if (!valor) return ''
  return String(valor).replace(/\D/g, '').slice(0, DIGITOS_PRECO)
}
