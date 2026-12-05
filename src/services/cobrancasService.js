import { supabase, supabasePublic } from '../lib/supabase'
import { toDateOnly } from '../lib/datas'
import { COBRANCA_ENVIADA } from '../lib/statusVenda'
import { siteUrl } from '../lib/siteUrl'
import { DOMINIO_EMAIL_INTERNO } from '../lib/emailInterno'
import { exigirTenant } from '../lib/tenant'
import { chaveCliente } from '../lib/cliente'
import { parseMoney } from '../utils/moeda'

const tid = (tenantId) => exigirTenant(tenantId, 'cobrancasService')

const WEBHOOK_URL = 'https://gtsdgkalolqzjmmwtvdv.supabase.co/functions/v1/mercadopago-webhook'

// ── Formatação ─────────────────────────────────────────────────
export function formatMoeda(val) {
  if (!val && val !== 0) return 'R$ 0,00'
  const num = typeof val === 'string'
    ? parseFloat(String(val).replace(/\./g, '').replace(',', '.'))
    : Number(val)
  if (isNaN(num)) return 'R$ 0,00'
  return 'R$ ' + num.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

// Texto do campo → número, igual ao resto do sistema (src/utils/moeda.js).
export const parseMoeda = parseMoney

// ── Cobrancas ──────────────────────────────────────────────────

export async function getCobrancas(tenantId, filtros = {}) {
  const {
    dataInicio, dataFim,
    filtroData, filtroDataPag,
    filtroStatus, filtroCliente, filtroLive,
  } = filtros

  let q = supabase
    .from('cobrancas')
    .select('*')
    .eq('tenant_id', tid(tenantId))
    .order('data', { ascending: true })
    .order('cliente', { ascending: true })

  if (dataInicio) q = q.gte('data', dataInicio)
  if (dataFim)    q = q.lte('data', dataFim)
  if (filtroData) q = q.eq('data', filtroData)

  if (filtroDataPag) {
    q = q.gte('data_pagamento', filtroDataPag + 'T00:00:00').lte('data_pagamento', filtroDataPag + 'T23:59:59')
  }

  if (filtroStatus && filtroStatus !== 'Todos') {
    if (filtroStatus === 'PAGO') q = q.in('status', ['PAGO', 'BAIXADO'])
    else if (filtroStatus === 'PENDENTE') q = q.in('status', ['PENDENTE', 'ENVIADO', 'REENVIADO', 'LEMBRETE'])
    else q = q.eq('status', filtroStatus)
  }

  if (filtroCliente) q = q.ilike('cliente', `%${filtroCliente}%`)
  if (filtroLive)    q = q.eq('live', filtroLive)

  const { data: lista, error } = await q
  if (error) throw error

  let qRes = supabase.from('cobrancas').select('total, status').eq('tenant_id', tid(tenantId))
  if (dataInicio || dataFim) {
    if (dataInicio) qRes = qRes.gte('data', dataInicio)
    if (dataFim)    qRes = qRes.lte('data', dataFim)
  } else if (filtroData) {
    qRes = qRes.eq('data', filtroData)
  } else {
    const hoje = new Date()
    const inicioMes = toDateOnly(new Date(hoje.getFullYear(), hoje.getMonth(), 1))
    qRes = qRes.gte('data', inicioMes)
  }

  const { data: resData } = await qRes
  let geral = 0, recebido = 0, pendente = 0
  ;(resData || []).forEach(c => {
    if (c.status === 'CANCELADO') return
    const v = Number(c.total) || 0
    geral += v
    if (c.status === 'PAGO' || c.status === 'BAIXADO') recebido += v
    else pendente += v
  })

  return { lista: lista || [], resumo: { geral, recebido, pendente } }
}

export async function getCobrancaById(id) {
  const { data, error } = await supabasePublic.from('cobrancas').select('*').eq('id', id).single()
  if (error) throw error
  return data
}

export async function criarCobranca(tenantId, dados) {
  const { data, error } = await supabase.from('cobrancas').insert([{ tenant_id: tid(tenantId), ...dados }]).select('*').single()
  if (error) throw error
  return data
}

export async function atualizarCobranca(id, campos) {
  const { error } = await supabase.from('cobrancas').update(campos).eq('id', id)
  if (error) throw error
}

// ── Marcar vendas como pagas ──────────────────────────────────
export async function marcarVendasComoPagas(tenantId, cobranca, statusPagamento = 'PAGO') {
  console.log('💰 Marcando vendas como:', statusPagamento, {
    cliente: cobranca.cliente,
    data: cobranca.data,
    live: cobranca.live || '(vazia)'
  });

  // Busca as vendas relacionadas a esta cobrança
  const { data: vendas, error: eV } = await supabase
    .from('vendas')
    .select('id')
    .eq('tenant_id', tid(tenantId))
    .neq('etapa', 'rascunho')
    .eq('data_live', cobranca.data)
    .ilike('cliente_nome', cobranca.cliente.trim())
    .eq('live_nome', cobranca.live || '')

  if (eV) {
    console.error('❌ Erro ao buscar vendas:', eV);
    throw eV;
  }

  if (!vendas || vendas.length === 0) {
    console.warn('⚠️ Nenhuma venda encontrada para marcar como paga');
    return 0;
  }

  console.log('📦 Vendas encontradas:', vendas.length);

  // Atualiza todas as vendas para PAGO ou NULL (se for despagar)
  const { error: eU } = await supabase
    .from('vendas')
    .update({ status_pagamento: statusPagamento === 'PAGO' ? 'PAGO' : null })
    .in('id', vendas.map(v => v.id))

  if (eU) {
    console.error('❌ Erro ao atualizar vendas:', eU);
    throw eU;
  }

  console.log('✅ Vendas marcadas como:', statusPagamento);
  return vendas.length;
}

export async function excluirCobranca(tenantId, cobranca) {
  try {
    await devolverCreditoDaCobranca(tenantId, cobranca)
  } catch (e) { console.warn('Erro créditos:', e.message) }

  const { error } = await supabase.from('cobrancas').delete().eq('id', cobranca.id).eq('tenant_id', tid(tenantId))
  if (error) throw error
}

// ── Sincronização ─────────────────────────────────────────────

export async function sincronizarCobrancaComVendas(tenantId, cobranca) {
  console.log('🔄 Sincronizando cobrança:', {
    cliente: cobranca.cliente,
    data: cobranca.data,
    live: cobranca.live || '(vazia)'
  });

  const { data: vendas, error: eV } = await supabase
    .from('vendas')
    .select('id, produto, modelo, cor, marca, tamanho, preco, preco_promocional, codigo, live_nome, status, data_live, cliente_nome')
    .eq('tenant_id', tid(tenantId))
    .neq('etapa', 'rascunho')
    .eq('data_live', cobranca.data)
    .ilike('cliente_nome', cobranca.cliente.trim())
    .eq('live_nome', cobranca.live || '')

  console.log('📦 Vendas encontradas:', vendas?.length || 0);
  if (vendas && vendas.length > 0) {
    console.log('🔍 Primeira venda:', {
      produto: vendas[0].produto,
      preco: vendas[0].preco,
      preco_promocional: vendas[0].preco_promocional,
      data_live: vendas[0].data_live,
      cliente_nome: vendas[0].cliente_nome,
      live_nome: vendas[0].live_nome
    });
  }

  if (eV) throw eV

  const { data: outras } = await supabase.from('cobrancas').select('id, itens').eq('tenant_id', tid(tenantId)).eq('data', cobranca.data).ilike('cliente', cobranca.cliente.trim()).eq('live', cobranca.live || '').neq('id', cobranca.id).neq('status', 'CANCELADO')

  const jaCobrados = new Set()
  ;(outras || []).forEach(o => {
    if (Array.isArray(o.itens)) o.itens.forEach(i => { if (i.descricao && !i.descricao.includes('🎁')) jaCobrados.add(i.descricao.toLowerCase().trim()) })
  })

  const novosItens = []
  let novoTotal = 0
  vendas.forEach(v => {
    const desc = [v.codigo, v.produto, v.modelo, v.cor, v.marca, v.tamanho ? `(${v.tamanho})` : ''].filter(Boolean).join(' ')
    if (jaCobrados.has(desc.toLowerCase().trim())) return
    const cancelado = String(v.status || '').toLowerCase().includes('cancelado')
    // Usa preço promocional se existir, senão usa preço normal
    const valor = Number(v.preco_promocional || v.preco) || 0
    novosItens.push({ descricao: desc, valor, cancelado, venda_id: v.id })
    if (!cancelado) novoTotal += valor
  })

  if (Array.isArray(cobranca.itens)) {
    cobranca.itens.forEach(i => { if (i.valor < 0 && i.descricao.includes('🎁')) { novosItens.push(i); novoTotal += Number(i.valor) } })
  }
  if (novoTotal < 0) novoTotal = 0

  let link_mp = cobranca.link_mp, id_mp = cobranca.id_mp
  const mudou = Math.abs(novoTotal - Number(cobranca.total)) > 0.01
  const semLink = !link_mp || link_mp === ''

  // O total vai para o banco ANTES do link: quem decide o valor do link é
  // `api/criar-preferencia-mp`, lendo a cobrança. Pedindo o link primeiro, ele
  // voltava com o total antigo.
  await atualizarCobranca(cobranca.id, { itens: novosItens, total: novoTotal })

  if (novoTotal > 0 && (mudou || semLink)) {
    try {
      const mp = await gerarPreferenciaMp({ cliente: cobranca.cliente, total: novoTotal, whatsapp: cobranca.whatsapp, data: cobranca.data, live: cobranca.live, idCobranca: cobranca.id, tenantId })
      link_mp = mp.link; id_mp = mp.id_mp
    } catch (err) {
      console.error('Erro ao gerar link:', err.message);
      if (semLink) throw new Error('Falha no Mercado Pago: ' + err.message);
    }
  } else if (novoTotal <= 0 && Number(cobranca.total) > 0) {
    link_mp = 'Pago com Crédito'
  }

  const campos = { itens: novosItens, total: novoTotal, link_mp, id_mp }
  await atualizarCobranca(cobranca.id, { link_mp, id_mp })
  return { ...cobranca, ...campos }
}

// ── Mercado Pago ───────────────────────────────────────────────
// Chama o endpoint Vercel que lê o token do banco server-side
// (evita 403 por header stripping no rewrite do Vercel)

async function chamarMpApi(tenant_id, payload, signal) {
  const resp = await fetch('/api/criar-preferencia-mp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenant_id, payload }),
    ...(signal ? { signal } : {}),
  })
  const json = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    if (resp.status === 422) throw new Error(json.error || 'Token do Mercado Pago não configurado. Acesse Configurações.')
    if (resp.status === 403) throw new Error('Acesso Negado (403). Token inválido — verifique em Configurações.')
    throw new Error(json.message || json.error || `Erro ${resp.status} no Mercado Pago`)
  }
  if (!json.init_point) throw new Error('Link não retornado pelo Mercado Pago.')

  // `api/criar-preferencia-mp` reescreve o valor do item com o que a cobrança
  // deve no banco — é a trava contra link de R$ 1 numa dívida de R$ 300. O
  // efeito colateral é que pedir o link ANTES de gravar o total novo devolve um
  // link com o valor velho, e a cliente paga errado sem ninguém ver. Conferir
  // aqui transforma isso em erro na tela em vez de cobrança errada.
  const pedido = Number(payload?.items?.[0]?.unit_price || 0)
  const gerado = Number(json?.items?.[0]?.unit_price ?? pedido)
  if (pedido > 0 && Math.abs(gerado - pedido) > 0.01) {
    throw new Error(
      `O link saiu com ${formatMoeda(gerado)} para uma cobrança de ${formatMoeda(pedido)}. ` +
      'O valor gravado na cobrança está diferente — link descartado.'
    )
  }

  return { link: json.init_point, id_mp: String(json.id) }
}

export async function gerarPreferenciaMp({ cliente, total, whatsapp, data, live, idCobranca, tenantId }) {
  const tenant_id = exigirTenant(tenantId, 'gerarPreferenciaMp')
  const titulo = `Pedido-${String(cliente).split(' ')[0]}-${String(data).replace(/\//g, '-')}`
  const emailSlug = String(cliente).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '') || 'cliente'

  const payload = {
    items: [{ title: titulo, quantity: 1, currency_id: 'BRL', unit_price: parseFloat(Number(total).toFixed(2)) }],
    payer: { name: cliente, email: `${emailSlug}@${DOMINIO_EMAIL_INTERNO}` },
    external_reference: String(idCobranca),
    notification_url: WEBHOOK_URL,
    back_urls: {
      success: siteUrl('/cobrancas'),
      failure: siteUrl('/cobrancas'),
      pending: siteUrl('/cobrancas'),
    },
    auto_return: 'approved',
  }

  return chamarMpApi(tenant_id, payload)
}

// ── PIX no próprio recibo ──────────────────────────────────────
// Manda só o id: o valor vem do banco dentro da Edge Function, nunca do cliente.
export async function gerarPixCobranca(cobrancaId) {
  const resp = await fetch(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/criar-pix-cobranca`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ cobranca_id: cobrancaId }),
    }
  )

  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(data.error || 'Não foi possível gerar o PIX')
  return data
}

// ── Cancelar cobrança ──────────────────────────────────────────
// Server-side de propósito: além do status, precisa derrubar o link do
// Checkout Pro e o PIX pendente no Mercado Pago, que exigem o access token.
export async function cancelarCobranca(cobrancaId) {
  const resp = await fetch(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/cancelar-cobranca`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ cobranca_id: cobrancaId }),
    }
  )

  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(data.error || 'Não foi possível cancelar a cobrança')
  return data
}

// ── Dividir Pagamento ──────────────────────────────────────────

export async function dividirPagamento(cobranca, valorParte1, tenantId) {
  const tenant_id = exigirTenant(tenantId, 'gerarPreferenciaMp')
  const total = Number(cobranca.total)
  const v1 = parseFloat(parseFloat(String(valorParte1).replace(',', '.')).toFixed(2))
  const v2 = parseFloat((total - v1).toFixed(2))

  if (v1 <= 0 || v2 <= 0 || v1 >= total) {
    throw new Error('Valor inválido para divisão')
  }

  const emailSlug = String(cobranca.cliente).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '') || 'cliente'

  async function criarPref(valor, parte) {
    const payload = {
      items: [{
        title: `Pedido-${String(cobranca.cliente).split(' ')[0]}-P${parte}`,
        quantity: 1, currency_id: 'BRL',
        unit_price: parseFloat(Number(valor).toFixed(2)),
      }],
      payer: { name: cobranca.cliente, email: `${emailSlug}@${DOMINIO_EMAIL_INTERNO}` },
      external_reference: `${cobranca.id}-P${parte}`,
      notification_url: WEBHOOK_URL,
      back_urls: {
        success: siteUrl(`/recibo/${cobranca.id}`),
        failure: siteUrl(`/recibo/${cobranca.id}`),
        pending: siteUrl(`/recibo/${cobranca.id}`),
      },
      auto_return: 'approved',
    }

    // Timeout de 25s para não travar o modal indefinidamente
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 25000)
    try {
      return await chamarMpApi(tenant_id, payload, ctrl.signal)
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('Tempo limite atingido (25s). Verifique sua conexão e tente novamente.')
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  async function salvarDivisao(dados) {
    const resp = await fetch('/api/dividir-pagamento', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idCobranca: cobranca.id, dados_divisao: dados }),
    })
    const result = await resp.json().catch(() => ({}))
    if (!resp.ok) throw new Error(result.error || 'Erro ao salvar divisão no banco')
    return result
  }

  // Redividir em valores diferentes: os novos valores vão para o banco antes
  // dos links, porque `api/criar-preferencia-mp` fixa cada parte pelo
  // `valor_pN` gravado. Sem isso, os links saíam com os valores da divisão
  // anterior. Na primeira divisão não há nada gravado e este passo é pulado.
  const antes = cobranca.dados_divisao || {}
  const redividindo =
    Number(antes.valor_p1 || 0) > 0 &&
    (Math.abs(Number(antes.valor_p1) - v1) > 0.01 || Math.abs(Number(antes.valor_p2 || 0) - v2) > 0.01)

  if (redividindo) {
    await salvarDivisao({ valor_p1: v1, valor_p2: v2, link_p1: '', link_p2: '', id_mp_pref_p1: '', id_mp_pref_p2: '' })
  }

  const [pref1, pref2] = await Promise.all([criarPref(v1, 1), criarPref(v2, 2)])

  const dados_divisao = {
    link_p1: pref1.link, valor_p1: v1, status_p1: 'PENDENTE', id_mp_pref_p1: pref1.id_mp,
    link_p2: pref2.link, valor_p2: v2, status_p2: 'PENDENTE', id_mp_pref_p2: pref2.id_mp,
  }

  await salvarDivisao(dados_divisao)
  return { dados_divisao }
}

// ── Lives e Clientes ───────────────────────────────────────────
export async function getLivesParaCobranca(tenantId) {
  const t = tid(tenantId)

  // 🚀 OTIMIZADO: Busca SOMENTE da tabela lives (auto-populada ao salvar vendas)
  // Antes: varria TODAS as vendas (1000+ queries para bases grandes)
  // Agora: 1 query simples na tabela lives (~10-50 registros)
  const { data: livesData } = await supabase
    .from('lives')
    .select('nome')
    .eq('tenant_id', t)
    .order('nome')

  return (livesData?.map(l => l.nome).filter(Boolean) || [])
    .map(n => n.trim())
    .filter(n => n !== "")
    .sort()
}

export async function getClientesParaCobranca(tenantId) {
  let todos = []
  let pag = 0
  const LOTE = 1000

  while (true) {
    const { data, error } = await supabase
      .from('clientes')
      .select('instagram, whatsapp')
      .eq('tenant_id', tid(tenantId))
      .order('instagram')
      .range(pag * LOTE, (pag + 1) * LOTE - 1)

    if (error) throw error
    if (!data || data.length === 0) break

    todos = todos.concat(data)
    if (data.length < LOTE) break // Última página
    pag++
  }

  return todos
}

// ── Créditos ───────────────────────────────────────────────────

// Nome de cliente casa ignorando ponto, traço e underline (bruhcorreia =
// bruh.correia), mas sempre por igualdade: o `ilike('%ana%')` que havia aqui
// pegava o crédito da mariana e devolvia dinheiro na conta errada.
// Delega para a fonte única (src/lib/cliente.js): a nota do cliente usa a
// mesma chave, e duas cópias desta regra divergiriam na primeira mudança.
const nomeNorm = chaveCliente
const cent = (v) => Math.round((Number(v) || 0) * 100) / 100

// Retorna Map { 'nomeCliente' -> saldo } para todos com saldo > 0
export async function getMapaCreditosClientes(tenantId) {
  const { data } = await supabase
    .from('creditos')
    .select('cliente, saldo_restante')
    .eq('tenant_id', tid(tenantId))
    .gt('saldo_restante', 0)
  const mapa = {}
  ;(data || []).forEach(c => {
    const key = (c.cliente || '').toLowerCase().trim()
    if (!key) return
    mapa[key] = (mapa[key] || 0) + (Number(c.saldo_restante) || 0)
  })
  return mapa
}

export async function getSaldoCliente(tenantId, cliente) {
  // Normaliza nome removendo pontos/underscores para match flexível (bruhcorreia = bruh.correia)
  const clienteNorm = nomeNorm(cliente)

  const { data } = await supabase
    .from('creditos')
    .select('*')
    .eq('tenant_id', tid(tenantId))

  if (!data?.length) return { saldo: 0, motivo: '' }

  // Filtra client-side com normalização
  const creditos = data.filter(c => {
    const cNorm = nomeNorm(c.cliente)
    return cNorm === clienteNorm
  })

  if (!creditos.length) return { saldo: 0, motivo: '' }

  let saldo = 0, motivo = ''
  creditos.forEach(c => {
    const s = Number(c.saldo_restante) || 0
    if (s > 0) {
      saldo += s
      motivo = c.motivo || 'Crédito da Loja'
    }
  })
  return { saldo, motivo }
}

export async function abaterCredito(tenantId, cliente, valor, cobrancaId = null, motivo = null) {
  // Busca saldo anterior
  const { saldo: saldoAnterior } = await getSaldoCliente(tenantId, cliente)

  // Busca todos os créditos e filtra com normalização
  const clienteNorm = nomeNorm(cliente)
  const { data: todosCreditos } = await supabase
    .from('creditos')
    .select('*')
    .eq('tenant_id', tid(tenantId))
    .gt('saldo_restante', 0)
    .order('created_at')

  if (!todosCreditos?.length) return

  const data = todosCreditos.filter(c => {
    const cNorm = nomeNorm(c.cliente)
    return cNorm === clienteNorm
  })

  if (!data.length) return

  let f = valor
  for (const c of data) {
    if (f <= 0) break
    const s = Number(c.saldo_restante) || 0
    const u = Number(c.valor_utilizado) || 0
    if (f >= s) { f -= s; await supabase.from('creditos').update({ saldo_restante: 0, valor_utilizado: u + s }).eq('id', c.id) }
    else { await supabase.from('creditos').update({ saldo_restante: s - f, valor_utilizado: u + f }).eq('id', c.id); f = 0 }
  }

  // O histórico guarda o que realmente saiu das linhas de crédito, não o que
  // foi pedido: saldo menor que o desconto abatia menos e registrava mais, e a
  // devolução depois pagava a diferença de graça.
  const abatido = cent(valor - f)
  if (abatido <= 0) return

  const saldoPosterior = cent(saldoAnterior - abatido)
  const { error } = await supabase.from('creditos_historico').insert([{
    tenant_id: tid(tenantId),
    cliente: cliente.trim(),
    tipo: 'DEBITO',
    valor: abatido,
    saldo_anterior: saldoAnterior,
    saldo_posterior: saldoPosterior,
    motivo: motivo,
    cobranca_id: cobrancaId
  }])

  if (error) throw error

  console.log(`💳 Crédito usado: ${cliente} | R$ ${abatido} | Saldo: ${saldoAnterior} → ${saldoPosterior}`)
}

// Devolve o crédito que ESTA cobrança consumiu — uma vez só.
//
// A fonte é o `creditos_historico`, não os itens 🎁 da cobrança. Dois motivos:
// desconto 🎁 pode ter sido dado sem marcar "abater crédito", e aí devolver
// pelo item criava crédito do nada; e, com o movimento gravado por cobrança,
// o segundo clique no "Sim" encontra a devolução já feita e não repete.
export async function devolverCreditoDaCobranca(tenantId, cobranca) {
  if (!cobranca?.id) return 0

  const { data: movs, error } = await supabase
    .from('creditos_historico')
    .select('tipo, valor')
    .eq('tenant_id', tid(tenantId))
    .eq('cobranca_id', cobranca.id)
  if (error) throw error
  if (!movs?.length) return 0

  const soma = (t) => movs
    .filter(m => m.tipo === t)
    .reduce((s, m) => s + (Number(m.valor) || 0), 0)

  const falta = cent(soma('DEBITO') - soma('CREDITO'))
  if (falta <= 0) return 0

  await devolverCredito(tenantId, cobranca.cliente, falta, 'Cobrança excluída', cobranca.id)
  return falta
}

export async function devolverCredito(tenantId, cliente, valor, motivo = null, cobrancaId = null) {
  // Busca saldo anterior
  const { saldo: saldoAnterior } = await getSaldoCliente(tenantId, cliente)

  const { data: usados } = await supabase
    .from('creditos')
    .select('*')
    .eq('tenant_id', tid(tenantId))
    .gt('valor_utilizado', 0)
    .order('created_at', { ascending: false })
  if (!usados?.length) return 0

  const alvo = nomeNorm(cliente)
  const data = usados.filter(c => nomeNorm(c.cliente) === alvo)
  if (!data.length) return 0

  let f = valor
  for (const c of data) {
    if (f <= 0) break
    const s = Number(c.saldo_restante) || 0, u = Number(c.valor_utilizado) || 0, o = Number(c.valor_original) || 0
    const usado = o - s
    if (usado <= 0) continue
    if (f <= usado) { await supabase.from('creditos').update({ saldo_restante: s + f, valor_utilizado: Math.max(0, u - f) }).eq('id', c.id); f = 0 }
    else { await supabase.from('creditos').update({ saldo_restante: o, valor_utilizado: 0 }).eq('id', c.id); f -= usado }
  }

  const restaurado = cent(valor - f)
  if (restaurado <= 0) return 0

  // Registra no histórico. O `cobranca_id` é o que permite saber, depois, que
  // esta devolução já foi feita.
  const saldoPosterior = cent(saldoAnterior + restaurado)
  await supabase.from('creditos_historico').insert([{
    tenant_id: tid(tenantId),
    cliente: cliente.trim(),
    tipo: 'CREDITO',
    valor: restaurado,
    saldo_anterior: saldoAnterior,
    saldo_posterior: saldoPosterior,
    motivo: motivo,
    cobranca_id: cobrancaId
  }])

  console.log(`➕ Crédito devolvido: ${cliente} | R$ ${restaurado} | Saldo: ${saldoAnterior} → ${saldoPosterior}`)
  return restaurado
}

// ── Histórico de créditos ────────────────────────────────────
export async function getHistoricoCreditos(tenantId, cliente = null) {
  let query = supabase
    .from('creditos_historico')
    .select('*, cobrancas(id, cliente, data)')
    .eq('tenant_id', tid(tenantId))
    .order('created_at', { ascending: false })

  if (cliente) {
    query = query.ilike('cliente', `%${cliente.trim()}%`)
  }

  const { data, error } = await query
  if (error) throw error
  return data || []
}


/**
 * Onde estão as vendas que ainda dá para cobrar.
 * Serve de dica quando a busca do importador volta vazia: o engano quase
 * sempre é a data (ou a live), e a tela só dizia "nenhuma venda encontrada",
 * deixando a pessoa adivinhar qual dos dois estava errado.
 *
 * Reusa buscarVendasParaCobranca em vez de recontar por fora, senão a dica
 * acabaria divergindo do que o Buscar realmente traz. Varre poucas datas
 * porque roda em cima de um clique, não em segundo plano.
 */
export async function datasComVendasNaoCobradas(tenantId, limite = 3) {
  const MAX_DATAS = 12
  const desde = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

  // Ordena por quando a venda foi lançada, não pela data da live: quem digita
  // uma live de semanas atrás (ou erra a data) precisa justamente dessa, e por
  // data_live ela ficaria atrás de todas as mais novas, fora do alcance.
  const { data: linhas, error } = await supabase
    .from('vendas')
    .select('data_live')
    .eq('tenant_id', tid(tenantId))
    .neq('etapa', 'rascunho')
    .in('status', [COBRANCA_ENVIADA, 'ENVIADO', 'Vendido', 'VENDIDO'])
    .is('origem', null)
    .gte('data_live', desde)
    .order('created_at', { ascending: false })
    .limit(600)

  if (error) {
    console.error('Erro ao procurar datas com venda pendente:', error.message)
    return []
  }

  const datas = [...new Set((linhas || []).map(l => l.data_live).filter(Boolean))].slice(0, MAX_DATAS)

  const achados = []
  for (const data of datas) {
    if (achados.length >= limite) break
    // Sem filtrar a live: errar a live é tão comum quanto errar a data
    const grupos = await buscarVendasParaCobranca(tenantId, data, null)
    if (!grupos.length) continue
    achados.push({
      data,
      clientes: grupos.length,
      pecas: grupos.reduce((n, g) => n + (g.itens?.length || 0), 0),
      lives: [...new Set(grupos.map(g => g.live).filter(Boolean))],
    })
  }
  return achados
}

// ── Importação ───────────────────────────────────────────────
export async function buscarVendasParaCobranca(tenantId, dataISO, live) {
  console.log('🔍 Buscando vendas para cobrança:', { dataISO, live, tenantId: tid(tenantId) })
  // A peça comprada na loja pública já foi paga no próprio pedido (peças, ou
  // peças e frete). Ela entra na sacolinha e no romaneio como qualquer outra,
  // mas cobrá-la de novo aqui seria cobrar duas vezes pela mesma peça.
  let qV = supabase.from('vendas').select('id, cliente_nome, produto, modelo, cor, marca, tamanho, preco, preco_promocional, codigo, live_nome, status, data_live').eq('tenant_id', tid(tenantId)).neq('etapa', 'rascunho').eq('data_live', dataISO).in('status', [COBRANCA_ENVIADA, 'ENVIADO', 'Vendido', 'VENDIDO']).is('origem', null)
  if (live) qV = qV.eq('live_nome', live)
  const { data: vendas } = await qV
  console.log('📦 Vendas encontradas:', vendas?.length || 0, vendas)
  if (!vendas?.length) return []
  const { data: cobs } = await supabase.from('cobrancas').select('cliente, itens').eq('tenant_id', tid(tenantId)).eq('data', dataISO).neq('status', 'CANCELADO')
  const ja = new Set()
  ;(cobs || []).forEach(c => { if (Array.isArray(c.itens)) c.itens.forEach(i => { if (i.descricao && !i.descricao.includes('🎁')) ja.add(`${String(c.cliente).toLowerCase().trim()}|${i.descricao.toLowerCase().trim()}`) }) })
  const nomes = [...new Set(vendas.map(v => v.cliente_nome).filter(Boolean))]
  const { data: clis } = await supabase.from('clientes').select('instagram, whatsapp').eq('tenant_id', tid(tenantId)).in('instagram', nomes)
  // Normaliza: remove espaços extras, converte para lowercase
  const normalizar = str => String(str || '').toLowerCase().trim().replace(/\s+/g, ' ')
  const mapZ = {}
  ;(clis || []).forEach(c => {
    const key = normalizar(c.instagram)
    mapZ[key] = c.whatsapp || ''
  })
  const agrup = {}
  vendas.forEach(v => {
    const n = normalizar(v.cliente_nome)
    if (!n || n.includes('cancelado')) {
      console.log('❌ Venda ignorada (sem cliente ou cancelado):', v)
      return
    }
    const d = [v.codigo, v.produto, v.modelo, v.cor, v.marca, v.tamanho ? `(${v.tamanho})` : ''].filter(Boolean).join(' ')
    if (ja.has(`${n}|${d.toLowerCase().trim()}`)) {
      console.log('⚠️ Venda ignorada (já cobrada):', v)
      return
    }
    if (!agrup[n]) agrup[n] = { cliente: v.cliente_nome.trim(), whatsapp: mapZ[n] || '', total: 0, data: dataISO, live: v.live_nome || live || '', itens: [] }
    const canc = String(v.status || '').toUpperCase().includes('CANCELADO')
    // Usa preço promocional se existir, senão usa preço normal
    const valorItem = Number(v.preco_promocional || v.preco) || 0
    agrup[n].itens.push({ descricao: d, valor: valorItem, cancelado: canc, venda_id: v.id })
    if (!canc) agrup[n].total += valorItem
  })
  const resultado = Object.values(agrup)
  console.log('✅ Resultado final:', resultado.length, 'clientes', resultado)
  return resultado
}

/**
 * Peças da cobrança que já entraram em um romaneio.
 *
 * Excluir a cobrança apaga a venda da conta da cliente, mas a peça continua
 * dentro do romaneio — e o romaneio pode já estar pago ou despachado. Esta
 * consulta devolve essas peças para a tela avisar antes.
 */
export async function pecasEmRomaneio(tenantId, cobranca) {
  const vendaIds = (Array.isArray(cobranca?.itens) ? cobranca.itens : [])
    .map(i => i.venda_id)
    .filter(Boolean)

  if (!vendaIds.length) return []

  const { data: vendas, error } = await supabase
    .from('vendas')
    .select('id, codigo, produto, modelo, cor, tamanho, numero_pedido')
    .eq('tenant_id', tid(tenantId))
    .in('id', vendaIds)
    .not('numero_pedido', 'is', null)

  if (error) throw error
  if (!vendas?.length) return []

  // Romaneio cancelado não trava nada: a peça voltou a ficar livre
  const numeros = [...new Set(vendas.map(v => v.numero_pedido))]
  const { data: romaneios } = await supabase
    .from('romaneios')
    .select('numero, status')
    .eq('tenant_id', tid(tenantId))
    .neq('status', 'cancelado')

  const ativos = new Map()
  for (const rom of romaneios || []) {
    const n = parseInt(String(rom.numero).replace(/\D/g, ''), 10)
    if (numeros.includes(n)) ativos.set(n, rom)
  }

  return vendas
    .filter(v => ativos.has(v.numero_pedido))
    .map(v => ({
      codigo: v.codigo,
      descricao: [v.produto, v.modelo, v.cor, v.tamanho].filter(Boolean).join(' '),
      romaneio: ativos.get(v.numero_pedido).numero,
      status: ativos.get(v.numero_pedido).status,
    }))
}
