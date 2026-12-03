import { supabase } from '../lib/supabase'
import { exigirTenant } from '../lib/tenant'

export async function getClientes(tenantId) {
  let todos = []
  let pag = 0
  const LOTE = 1000

  while (true) {
    const { data, error } = await supabase
      .from('clientes')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('instagram')
      .range(pag * LOTE, (pag + 1) * LOTE - 1)

    if (error) return { data: [], error }
    if (!data || data.length === 0) break

    todos = todos.concat(data)
    if (data.length < LOTE) break // Última página
    pag++
  }

  return { data: todos, error: null }
}

// Busca clientes por termo (busca sob demanda para autocomplete)
export async function searchClientes(tenantId, searchTerm, limit = 20) {
  if (!searchTerm || searchTerm.length < 2) {
    return { data: [], error: null }
  }

  const { data, error } = await supabase
    .from('clientes')
    .select('*')
    .eq('tenant_id', tenantId)
    .ilike('instagram', `%${searchTerm}%`)
    .order('instagram')
    .limit(limit)

  return { data: data || [], error }
}

// Buscar última compra de cada cliente
export async function getUltimasCompras(tenantId, instagrams) {
  if (!instagrams || instagrams.length === 0) return {}

  const { data, error } = await supabase
    .from('vendas')
    .select('cliente_nome, data_live')
    .eq('tenant_id', tenantId)
    .eq('etapa', 'fechada')
    .in('cliente_nome', instagrams)
    .not('data_live', 'is', null)
    .order('data_live', { ascending: false })

  if (error) return {}

  // Agrupar por cliente e pegar apenas a última data
  const ultimas = {}
  data?.forEach(v => {
    const cliente = v.cliente_nome
    if (!cliente) return
    if (!ultimas[cliente] || v.data_live > ultimas[cliente]) {
      ultimas[cliente] = v.data_live
    }
  })

  return ultimas
}

// Contar total de clientes (sem limite)
export async function countClientesAvancada(tenantId, filtros) {
  // Mesma lógica de filtros, mas apenas COUNT
  const temFiltroEndereco = filtros.cep?.trim() || filtros.cidade?.trim() || filtros.estado?.trim()

  let query = supabase
    .from('clientes')
    .select('*', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)

  // Aplicar os mesmos filtros da busca
  if (filtros.instagram?.trim()) {
    query = query.ilike('instagram', `%${filtros.instagram.trim()}%`)
  }
  if (filtros.nome?.trim()) {
    query = query.ilike('nome_completo', `%${filtros.nome.trim()}%`)
  }
  if (filtros.whatsapp?.trim()) {
    const digitos = filtros.whatsapp.replace(/\D/g, '')
    if (digitos) {
      query = query.ilike('whatsapp', `%${digitos}%`)
    }
  }
  if (filtros.cpf?.trim()) {
    const digitos = filtros.cpf.replace(/\D/g, '')
    if (digitos) {
      query = query.ilike('cpf_cnpj', `%${digitos}%`)
    }
  }
  if (filtros.email?.trim()) {
    query = query.ilike('email', `%${filtros.email.trim()}%`)
  }
  if (filtros.bloqueado === 'sim') {
    query = query.eq('bloqueado', true)
  } else if (filtros.bloqueado === 'nao') {
    query = query.eq('bloqueado', false)
  }
  if (filtros.temWhatsapp === 'sim') {
    query = query.not('whatsapp', 'is', null).neq('whatsapp', '')
  } else if (filtros.temWhatsapp === 'nao') {
    query = query.or('whatsapp.is.null,whatsapp.eq.')
  }

  const { count, error } = await query
  return { count, error }
}

// Busca avançada com múltiplos filtros
export async function searchClientesAvancada(tenantId, filtros, limit = 200) {
  // Se houver filtros de endereço (CEP, Cidade, UF), buscar com JOIN
  const temFiltroEndereco = filtros.cep?.trim() || filtros.cidade?.trim() || filtros.estado?.trim()

  if (temFiltroEndereco) {
    // Busca com JOIN na tabela de endereços (apenas endereço padrão)
    let query = supabase
      .from('clientes')
      .select(`
        *,
        endereco:enderecos_clientes!inner(cep, rua, numero, bairro, cidade, estado)
      `)
      .eq('tenant_id', tenantId)
      .eq('enderecos_clientes.padrao', true)

    // Aplicar filtros de cliente
    if (filtros.instagram?.trim()) {
      query = query.ilike('instagram', `%${filtros.instagram.trim()}%`)
    }
    if (filtros.nome?.trim()) {
      query = query.ilike('nome_completo', `%${filtros.nome.trim()}%`)
    }
    if (filtros.whatsapp?.trim()) {
      const digitos = filtros.whatsapp.replace(/\D/g, '')
      if (digitos) {
        query = query.ilike('whatsapp', `%${digitos}%`)
      }
    }
    if (filtros.cpf?.trim()) {
      const digitos = filtros.cpf.replace(/\D/g, '')
      if (digitos) {
        query = query.ilike('cpf_cnpj', `%${digitos}%`)
      }
    }
    if (filtros.email?.trim()) {
      query = query.ilike('email', `%${filtros.email.trim()}%`)
    }

    // Aplicar filtros de endereço
    if (filtros.cep?.trim()) {
      const digitos = filtros.cep.replace(/\D/g, '')
      if (digitos) {
        query = query.ilike('enderecos_clientes.cep', `%${digitos}%`)
      }
    }
    if (filtros.cidade?.trim()) {
      query = query.ilike('enderecos_clientes.cidade', `%${filtros.cidade.trim()}%`)
    }
    if (filtros.estado?.trim()) {
      query = query.ilike('enderecos_clientes.estado', `%${filtros.estado.trim()}%`)
    }

    // Filtro de bloqueado
    if (filtros.bloqueado === 'sim') {
      query = query.eq('bloqueado', true)
    } else if (filtros.bloqueado === 'nao') {
      query = query.eq('bloqueado', false)
    }

    const { data, error } = await query
      .order('instagram')
      .limit(limit)

    if (error || !data || data.length === 0) {
      return { data: data || [], error }
    }

    // Buscar últimas compras dos clientes retornados
    const instagrams = data.map(c => c.instagram).filter(Boolean)
    const ultimasCompras = await getUltimasCompras(tenantId, instagrams)

    // Achatar os dados do endereço para o formato esperado
    const flatData = (data || []).map(c => ({
      ...c,
      cep: c.endereco?.[0]?.cep || '',
      cidade: c.endereco?.[0]?.cidade || '',
      uf: c.endereco?.[0]?.estado || '',
      endereco: undefined, // Remove o objeto aninhado
      ultima_compra: ultimasCompras[c.instagram] || null
    }))

    return { data: flatData, error }
  }

  // Busca simples SEM JOIN (quando não há filtro de endereço)
  let query = supabase
    .from('clientes')
    .select('*')
    .eq('tenant_id', tenantId)

  // Aplicar filtros apenas se preenchidos
  if (filtros.instagram?.trim()) {
    query = query.ilike('instagram', `%${filtros.instagram.trim()}%`)
  }
  if (filtros.nome?.trim()) {
    query = query.ilike('nome_completo', `%${filtros.nome.trim()}%`)
  }
  if (filtros.whatsapp?.trim()) {
    const digitos = filtros.whatsapp.replace(/\D/g, '')
    if (digitos) {
      query = query.ilike('whatsapp', `%${digitos}%`)
    }
  }
  if (filtros.cpf?.trim()) {
    const digitos = filtros.cpf.replace(/\D/g, '')
    if (digitos) {
      query = query.ilike('cpf_cnpj', `%${digitos}%`)
    }
  }
  if (filtros.email?.trim()) {
    query = query.ilike('email', `%${filtros.email.trim()}%`)
  }
  if (filtros.bloqueado === 'sim') {
    query = query.eq('bloqueado', true)
  } else if (filtros.bloqueado === 'nao') {
    query = query.eq('bloqueado', false)
  }

  // Filtro: Tem WhatsApp?
  if (filtros.temWhatsapp === 'sim') {
    query = query.not('whatsapp', 'is', null).neq('whatsapp', '')
  } else if (filtros.temWhatsapp === 'nao') {
    query = query.or('whatsapp.is.null,whatsapp.eq.')
  }

  const { data, error } = await query
    .order('instagram')
    .limit(limit)

  if (error || !data || data.length === 0) {
    return { data: data || [], error }
  }

  // Buscar últimas compras dos clientes retornados
  const instagrams = data.map(c => c.instagram).filter(Boolean)
  const ultimasCompras = await getUltimasCompras(tenantId, instagrams)

  // Adicionar última_compra em cada cliente
  const dataComCompras = data.map(c => ({
    ...c,
    ultima_compra: ultimasCompras[c.instagram] || null
  }))

  return { data: dataComCompras, error }
}

function isSchemaError(error) {
  return error?.message?.includes('schema cache') ||
    error?.message?.includes('column') ||
    error?.code === 'PGRST204'
}

export async function saveCliente(tenantId, { instagram, whatsapp, msg_bloqueio, senha, oldInstagram }) {
  const ig = instagram.trim()
  const full = { tenant_id: tenantId, instagram: ig, whatsapp, msg_bloqueio, senha }
  const base = { tenant_id: tenantId, instagram: ig, whatsapp, msg_bloqueio }

  if (oldInstagram && oldInstagram !== ig) {
    let r = await supabase.from('clientes')
      .update({ instagram: ig, whatsapp, msg_bloqueio, senha })
      .eq('tenant_id', tenantId).eq('instagram', oldInstagram)
      .select().single()
    if (r.error && isSchemaError(r.error)) {
      r = await supabase.from('clientes')
        .update({ instagram: ig, whatsapp, msg_bloqueio })
        .eq('tenant_id', tenantId).eq('instagram', oldInstagram)
        .select().single()
    }
    return r
  }

  let r = await supabase.from('clientes')
    .upsert(full, { onConflict: 'tenant_id,instagram' })
    .select().single()
  if (r.error && isSchemaError(r.error)) {
    r = await supabase.from('clientes')
      .upsert(base, { onConflict: 'tenant_id,instagram' })
      .select().single()
  }
  return r
}

export async function toggleBloqueio(tenantId, instagram, bloqueado) {
  const { data, error } = await supabase
    .from('clientes')
    .update({ bloqueado })
    .eq('tenant_id', tenantId)
    .eq('instagram', instagram)
    .select().single()
  return { data, error }
}

// O bloqueio do portal mora em portal_clientes, tabela que o login consulta.
// É separado de clientes.bloqueado, que vale só para as vendas.
const slugPortal = (instagram) => String(instagram || '').replace('@', '').toLowerCase()

// null = cliente ainda não tem acesso ao portal criado
//
// O tenant entra na busca porque a conta do portal é por empresa: a mesma @
// pode ser cliente de duas lojas, e cada uma tem o seu acesso.
export async function getPortalBloqueado(tenantId, instagram) {
  const { data } = await supabase
    .from('portal_clientes')
    .select('bloqueado')
    .eq('tenant_id', exigirTenant(tenantId, 'getPortalBloqueado'))
    .ilike('instagram', slugPortal(instagram))
    .maybeSingle()
  return data ? !!data.bloqueado : null
}

export async function togglePortalBloqueado(tenantId, instagram, bloqueado) {
  const { error } = await supabase
    .from('portal_clientes')
    .update({ bloqueado })
    .eq('tenant_id', exigirTenant(tenantId, 'togglePortalBloqueado'))
    .ilike('instagram', slugPortal(instagram))
  return { error }
}

export async function deleteCliente(tenantId, instagram) {
  const { error } = await supabase
    .from('clientes')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('instagram', instagram)
  return { error }
}

// Salva os campos de detalhes como colunas individuais
export async function saveDetalhes(tenantId, instagram, d) {
  const payload = {
    nome_completo:   d.nomeCompleto   || '',
    cpf:             d.cpf            || '',
    data_nascimento: d.nasc           || null,
    cep:             d.cep            || '',
    rua:             d.rua            || '',
    numero:          d.num            || '',
    complemento:     d.comp           || '',
    bairro:          d.bairro         || '',
    cidade:          d.cidade         || '',
    uf:              d.estado         || '',
    email:           d.email          || '',
  }
  const { data, error } = await supabase
    .from('clientes')
    .update(payload)
    .eq('tenant_id', tenantId)
    .eq('instagram', instagram)
    .select().single()
  return { data, error }
}

// ── Nota do cliente ─────────────────────────────────────────────────────────
// Reputação de pagamento, mostrada ao lado do @ na tela de Vendas. A conta é
// feita no banco (função `cliente_notas`), não aqui: são duas varreduras de
// `cobrancas` e `vendas` na janela de 12 meses, e trazer essas linhas para o
// navegador só para somá-las custaria mais que a tela inteira.
//
// Devolve um mapa { chaveCliente(@) -> nota }, pronto para o autocomplete
// consultar a cada tecla sem nenhuma ida ao banco.
export async function getNotasClientes(tenantId) {
  const tid = exigirTenant(tenantId, 'clientesService.getNotasClientes')

  const { data, error } = await supabase.rpc('cliente_notas', { p_tenant_id: tid })

  // Nota é informação de apoio: sem a migration aplicada, ou com erro de rede,
  // a tela de Vendas tem de continuar funcionando sem o chip. Travar a
  // digitação da live por causa de um enfeite seria o pior dos dois mundos.
  if (error) {
    console.warn('⚠️ Nota do cliente indisponível:', error.message)
    return {}
  }

  const mapa = {}
  ;(data || []).forEach(r => {
    if (!r?.cliente_key) return
    mapa[r.cliente_key] = {
      nota:          Number(r.nota) || 0,
      atrasos:       Number(r.atrasos) || 0,
      diasAtraso:    Number(r.dias_atraso) || 0,
      piorAtraso:    Number(r.pior_atraso) || 0,
      pendentes:     Number(r.pendentes) || 0,
      cancelamentos: Number(r.cancelamentos) || 0,
      emDia:         Number(r.em_dia) || 0,
      eventos:       Number(r.eventos) || 0,
    }
  })
  return mapa
}
