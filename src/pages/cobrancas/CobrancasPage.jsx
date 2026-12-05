import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useApp } from '../../context/AppContext'
import { siteUrl } from '../../lib/siteUrl'
import AppShell from '../../components/ui/AppShell'
import {
  formatMoeda, parseMoeda,
  getCobrancas, criarCobranca, atualizarCobranca, excluirCobranca,
  getLivesParaCobranca, getClientesParaCobranca,
  getSaldoCliente, abaterCredito, getMapaCreditosClientes,
  buscarVendasParaCobranca, datasComVendasNaoCobradas, gerarPreferenciaMp,
  sincronizarCobrancaComVendas, dividirPagamento,
  marcarVendasComoPagas, pecasEmRomaneio,
} from '../../services/cobrancasService'
import { getConfig } from '../../services/configService'
import { formatarAoDigitar, DIGITOS_VALOR } from '../../utils/moeda'

// ── Constantes ─────────────────────────────────────────────────
// Usa data LOCAL (não UTC) para evitar diferença de timezone
const hoje = new Date()
const HOJE = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`

const COR_STATUS = {
  PENDENTE:  'var(--muted)',
  ENVIADO:   '#0dcaf0',
  REENVIADO: 'var(--purple)',
  LEMBRETE:  'var(--yellow)',
  PAGO:      'var(--green)',
  BAIXADO:   'var(--green)',
  CANCELADO: 'var(--red)',
}

const LABEL_STATUS = {
  PENDENTE: 'Pendente', ENVIADO: 'Enviado', REENVIADO: 'Reenviado',
  LEMBRETE: 'Lembrete', PAGO: 'Pago', BAIXADO: 'Baixado', CANCELADO: 'Cancelado',
}

// Status do romaneio em palavras, para o aviso de peça já enviada
const LABEL_STATUS_ROMANEIO = {
  preparando: 'preparação', pronto: 'pronto', frete_cotado: 'frete cotado',
  frete_pago: 'frete pago', etiqueta_gerada: 'etiqueta gerada',
  despachado: 'despachado', em_transito: 'trânsito', entregue: 'entregue',
  retirado: 'retirado na loja',
}

function fmtData(iso) {
  if (!iso) return ''
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

function fmtDataHora(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function vlrStr(val) {
  return formatMoeda(val).replace('R$ ', '')
}

// ── Card de cobrança ───────────────────────────────────────────
function CardCobranca({ c, onClick, saldoCredito = 0 }) {
  const cor = COR_STATUS[c.status] || 'var(--muted)'
  return (
    <div
      className="cobranca-card"
      onClick={onClick}
      style={{ borderLeft: `4px solid ${cor}` }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-header)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.cliente}</span>
          {saldoCredito > 0 && (
            <span style={{
              fontSize: 10, fontWeight: 700, color: '#0f0f0f',
              background: '#fbbc04', borderRadius: 4,
              padding: '1px 6px', whiteSpace: 'nowrap', flexShrink: 0,
            }}>
              🪙 R$ {saldoCredito.toFixed(2).replace('.', ',')}
            </span>
          )}
          {c.live && <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 12 }}>· {c.live}</span>}
        </div>
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>
          {fmtData(c.data)}
          {c.observacao && <span style={{ marginLeft: 8, color: 'var(--yellow)', fontStyle: 'italic' }}>{c.observacao}</span>}
        </div>
        {c.qt_envios > 0 && (
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 1 }}>✉ {c.qt_envios}x enviado</div>
        )}
        {(c.status === 'PAGO' || c.status === 'BAIXADO') && c.data_pagamento && (
          <div style={{ fontSize: 11, color: 'var(--green)', marginTop: 2 }}>
            ✅ {fmtDataHora(c.data_pagamento)}
            {c.valor_liquido > 0 && (
              <span style={{ color: 'var(--muted)', marginLeft: 6 }}>
                · líq. R$ {vlrStr(c.valor_liquido)}
              </span>
            )}
          </div>
        )}
      </div>
      <div style={{ textAlign: 'right', flexShrink: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--green)' }}>R$ {vlrStr(c.total)}</div>
        <div style={{ fontSize: 11, fontWeight: 700, color: cor, marginTop: 2 }}>{LABEL_STATUS[c.status] || c.status}</div>
      </div>
    </div>
  )
}

// ── Input estilizado ───────────────────────────────────────────
const SI = { background: 'var(--input-bg)', border: '1px solid var(--border-light)', color: 'var(--text-body)', borderRadius: 6, padding: '6px 9px', fontSize: 13, width: '100%', colorScheme: 'dark' }
const SL = { ...SI, height: 31, padding: '0 8px', fontSize: 13 }

// ── Página principal ───────────────────────────────────────────
export default function CobrancasPage() {
  const { profile }   = useAuth()
  const { showToast } = useApp()
  const tenantId      = profile?.tenant_id

  // Dados
  const [cobrancas,     setCobrancas]     = useState([])
  const [resumo,        setResumo]        = useState({ geral: 0, recebido: 0, pendente: 0 })
  const [listaLives,    setListaLives]    = useState([])
  const [listaClientes, setListaClientes] = useState([])
  const [carregando,    setCarregando]    = useState(false)
  const [creditosMap,   setCreditosMap]   = useState({})
  const [config,        setConfig]        = useState(null)

  // Filtros barra superior (período para o resumo)
  const [dataInicio, setDataInicio] = useState('')
  const [dataFim,    setDataFim]    = useState('')

  // Filtros da barra de pesquisa
  const [filtroData,     setFiltroData]     = useState('')
  const [filtroDataPag,  setFiltroDataPag]  = useState('')
  const [filtroStatus,   setFiltroStatus]   = useState('PENDENTE')
  const [filtroCliente,  setFiltroCliente]  = useState('')
  const [filtroLive,     setFiltroLive]     = useState('')
  const [dropClientes,   setDropClientes]   = useState([])

  // Modal de ação (detalhe da cobrança)
  const [sel,           setSel]           = useState(null)   // cobrança selecionada
  const [obsTexto,      setObsTexto]      = useState('')
  const [salvandoObs,   setSalvandoObs]   = useState(false)
  const [sincronizando, setSincronizando] = useState(false)

  // Modal novo manual
  const [showManual,    setShowManual]    = useState(false)
  const [mNome,         setMNome]         = useState('')
  const [mWhats,        setMWhats]        = useState('')
  const [mDesc,         setMDesc]         = useState('')
  const [mValor,        setMValor]        = useState('')
  const [mData,         setMData]         = useState(HOJE)
  const [dropManual,    setDropManual]    = useState([])
  const [criandoManual, setCriandoManual] = useState(false)

  // Modal importar vendas
  const [showImportar,   setShowImportar]   = useState(false)
  const [impData,        setImpData]        = useState(HOJE)
  const [impLive,        setImpLive]        = useState('')
  const [impResultado,   setImpResultado]   = useState([])
  const [impDica,        setImpDica]        = useState([])
  const [impSelecionados, setImpSelecionados] = useState([]) // índices dos clientes selecionados
  const [importando,     setImportando]     = useState(false)
  const [gerando,        setGerando]        = useState(false)

  // Modal desconto
  const [showDesc,      setShowDesc]      = useState(false)
  const [saldoCli,      setSaldoCli]      = useState({ saldo: 0, motivo: '' })
  const [dMotivo,       setDMotivo]       = useState('')
  const [dValor,        setDValor]        = useState('')
  const [dAbater,       setDAbater]       = useState(false)
  const [aplicandoDesc, setAplicandoDesc] = useState(false)

  // Modal confirmação
  const [confirm, setConfirm] = useState(null)  // { msg, onSim }
  const [confirmando, setConfirmando] = useState(false)
  const [refazendoLink, setRefazendoLink] = useState(false)
  const [bloqueio, setBloqueio] = useState(null) // peças já em romaneio

  // Modal dividir pagamento
  const [showDividir,    setShowDividir]    = useState(false)
  const [divValorP1,     setDivValorP1]     = useState('')
  const [dividindo,      setDividindo]      = useState(false)
  const [erroDivisao,    setErroDivisao]    = useState('')

  // Modal mensagem personalizada
  const [showMsgModal,     setShowMsgModal]     = useState(false)
  const [mensagemCustom,   setMensagemCustom]   = useState('')
  const [msgTemporaria,    setMsgTemporaria]    = useState('')
  const [mensagemAtiva,    setMensagemAtiva]    = useState(true)
  const [ativaTemporaria,  setAtivaTemporaria]  = useState(true)

  // ── Carga de dados ─────────────────────────────────────────
  const carregar = useCallback(async () => {
    if (!tenantId) return
    setCarregando(true)
    try {
      const { lista, resumo: r } = await getCobrancas(tenantId, {
        dataInicio, dataFim, filtroData, filtroDataPag,
        filtroStatus, filtroCliente, filtroLive,
      })
      setCobrancas(lista)
      setResumo(r)
    } catch (e) {
      showToast('Erro ao carregar cobranças', 'error')
    } finally {
      setCarregando(false)
    }
  }, [tenantId, dataInicio, dataFim, filtroData, filtroDataPag, filtroStatus, filtroCliente, filtroLive])

  useEffect(() => {
    if (!tenantId) return
    getLivesParaCobranca(tenantId).then(setListaLives)
    getConfig(tenantId).then(cfg => {
      setConfig(cfg)
      // Carrega mensagem personalizada do banco
      if (cfg?.mensagem_cobranca_custom) setMensagemCustom(cfg.mensagem_cobranca_custom)
      if (cfg?.mensagem_cobranca_ativa !== undefined) setMensagemAtiva(cfg.mensagem_cobranca_ativa)
    }).catch(() => {})
    getClientesParaCobranca(tenantId).then(setListaClientes)
    getMapaCreditosClientes(tenantId).then(setCreditosMap).catch(() => {})

    carregar()
  }, [tenantId, carregar])

  // ── Autocomplete ──────────────────────────────────────────
  function filtrarAuto(texto, setter) {
    if (!texto || texto.length < 2) { setter([]); return }
    setter(
      listaClientes
        .filter(c => String(c.instagram).toLowerCase().includes(texto.toLowerCase()))
        .slice(0, 8)
    )
  }

  // ── Mensagem Personalizada ──────────────────────────────────
  function abrirModalMensagem() {
    setMsgTemporaria(mensagemCustom)
    setAtivaTemporaria(mensagemAtiva)
    setShowMsgModal(true)
  }

  async function salvarMensagem() {
    if (!tenantId) return

    try {
      // Importar supabase dinamicamente
      const { supabase } = await import('../../lib/supabase')

      // Salvar no banco
      const { error } = await supabase
        .from('configuracoes')
        .update({
          mensagem_cobranca_custom: msgTemporaria.trim() || null,
          mensagem_cobranca_ativa: ativaTemporaria
        })
        .eq('tenant_id', tenantId)

      if (error) throw error

      // Atualizar estado local
      setMensagemCustom(msgTemporaria)
      setMensagemAtiva(ativaTemporaria)
      setShowMsgModal(false)

      if (!msgTemporaria.trim()) {
        showToast('Mensagem removida')
      } else if (ativaTemporaria) {
        showToast('✅ Mensagem salva e ativada!')
      } else {
        showToast('💾 Mensagem salva (inativa)')
      }
    } catch (err) {
      console.error('Erro ao salvar mensagem:', err)
      showToast('Erro ao salvar mensagem', 'error')
    }
  }

  // ── Ação modal ─────────────────────────────────────────────
  function abrirAcao(c) {
    setSel(c)
    setObsTexto(c.observacao || '')
  }

  async function salvarObs() {
    if (!sel) return
    setSalvandoObs(true)
    try {
      await atualizarCobranca(sel.id, { observacao: obsTexto })
      const atualizado = { ...sel, observacao: obsTexto }
      setSel(atualizado)
      setCobrancas(prev => prev.map(c => c.id === sel.id ? atualizado : c))
      showToast('Anotação salva')
      setSel(null)
    } catch { showToast('Erro ao salvar', 'error') }
    finally { setSalvandoObs(false) }
  }

  function enviarWhatsApp(cobranca, tipo) {
    const zap = String(cobranca.whatsapp || '').replace(/\D/g, '')
    if (!zap) { showToast('Cliente sem WhatsApp', 'error'); return }

    // Nome da loja (fallback para SellControl se não tiver configurado)
    const nomeEmpresa = config?.nome_loja || 'SellControl'

    // Monta URL antes de qualquer async para abrir WhatsApp imediatamente
    // Link curto: a URL com UUID chega quebrada no WhatsApp e perde o clique
    const reciboUrl = cobranca.link_codigo
      ? `https://sellcontrol.app/r/${cobranca.link_codigo}`
      : `https://sellcontrol.app/recibo/${cobranca.id}`
    let url = `https://wa.me/55${zap}`
    if (tipo === 'lembrete') {
      let msg = `${nomeEmpresa}\n\nOlá ${cobranca.cliente}! Tudo bem?\n\nLembrando que sua compra do dia *${fmtData(cobranca.data)}* ainda está aguardando o pagamento.`

      // Adiciona mensagem personalizada se houver E estiver ativa
      if (mensagemCustom.trim() && mensagemAtiva) {
        msg += `\n\n${mensagemCustom.trim()}`
      }

      msg += `\n\nVocê pode conferir o seu recibo clicando no link abaixo:\n${reciboUrl}`
      url += `?text=${encodeURIComponent(msg)}`
    } else if (tipo === 'enviar') {
      let msg = `${nomeEmpresa}\n\nOlá ${cobranca.cliente}! Tudo bem?\n\nSegue sua compra do dia *${fmtData(cobranca.data)}*.`

      // Adiciona mensagem personalizada se houver E estiver ativa
      if (mensagemCustom.trim() && mensagemAtiva) {
        msg += `\n\n${mensagemCustom.trim()}`
      }

      msg += `\n\nVocê pode conferir o seu recibo clicando no link abaixo:\n${reciboUrl}`
      url += `?text=${encodeURIComponent(msg)}`
    }
    // tipo === 'chat': abre só o WhatsApp sem mensagem pré-definida

    // Abre WhatsApp/app ANTES de qualquer await (evita bloqueio de popup no browser e mobile)
    window.open(url, '_blank', 'noopener')

    // Atualiza status em background sem bloquear a abertura
    if (tipo !== 'chat') {
      const novoStatus = cobranca.qt_envios > 0
        ? (tipo === 'lembrete' ? 'LEMBRETE' : 'REENVIADO')
        : 'ENVIADO'
      atualizarCobranca(cobranca.id, {
        status: novoStatus,
        qt_envios: cobranca.qt_envios + 1,
      }).then(() => {
        const at = { ...cobranca, status: novoStatus, qt_envios: cobranca.qt_envios + 1 }
        setCobrancas(prev => prev.map(c => c.id === cobranca.id ? at : c))
      }).catch(() => showToast('Erro ao atualizar status', 'error'))
    }

    setSel(null)
  }

  function baixar(cobranca) {
    setConfirm({
      msg: `Baixar cobrança de ${cobranca.cliente} (R$ ${vlrStr(cobranca.total)})?`,
      onSim: async () => {
        try {
          const campos = { status: 'BAIXADO', data_pagamento: new Date().toISOString() }
          await atualizarCobranca(cobranca.id, campos)

          // 💰 Marca todas as vendas como PAGAS
          const qtVendas = await marcarVendasComoPagas(tenantId, cobranca, 'PAGO')

          const at = { ...cobranca, ...campos }
          setSel(at)
          setCobrancas(prev => prev.map(c => c.id === cobranca.id ? at : c))
          showToast(`Baixado! ${qtVendas} ${qtVendas === 1 ? 'item marcado' : 'itens marcados'} como PAGO`)
        } catch (e) {
          showToast('Erro ao baixar: ' + e.message, 'error')
        }
      },
    })
  }

  async function excluir(cobranca) {
    // Peça já dentro de romaneio não pode sumir da cobrança: o envio já foi
    // montado e pode até estar pago ou despachado
    try {
      const presas = await pecasEmRomaneio(tenantId, cobranca)
      if (presas.length) {
        setBloqueio({
          cliente: cobranca.cliente,
          pecas: presas,
        })
        return
      }
    } catch (e) {
      showToast('Não foi possível conferir os romaneios: ' + e.message, 'error')
      return
    }

    setConfirm({
      msg: `Excluir cobrança de ${cobranca.cliente}? Se houver crédito aplicado, ele será devolvido.`,
      onSim: async () => {
        try {
          await excluirCobranca(tenantId, cobranca)
          setCobrancas(prev => prev.filter(c => c.id !== cobranca.id))
          setSel(null)
          showToast('Excluído e créditos devolvidos (se houver)')
        } catch { showToast('Erro ao excluir', 'error') }
      },
    })
  }

  // Gera de novo o link do Mercado Pago pelo total que está gravado agora.
  // Serve para as cobranças cujo link ficou com o valor antigo depois de um
  // desconto — o link não se atualiza sozinho, cada um é uma preferência nova
  // lá no Mercado Pago.
  async function refazerLink(cobranca) {
    setRefazendoLink(true)
    try {
      const mp = await gerarPreferenciaMp({
        cliente: cobranca.cliente, total: Number(cobranca.total),
        whatsapp: cobranca.whatsapp, data: fmtData(cobranca.data),
        live: cobranca.live, idCobranca: cobranca.id, tenantId,
      })
      await atualizarCobranca(cobranca.id, { link_mp: mp.link, id_mp: mp.id_mp })
      const at = { ...cobranca, link_mp: mp.link, id_mp: mp.id_mp }
      setSel(at)
      setCobrancas(prev => prev.map(c => c.id === cobranca.id ? at : c))
      showToast(`Link refeito por ${formatMoeda(cobranca.total)}`)
    } catch (e) {
      showToast('Erro ao refazer o link: ' + e.message, 'error')
    } finally { setRefazendoLink(false) }
  }

  async function sincronizar(cobranca) {
    setSincronizando(true)
    try {
      const at = await sincronizarCobrancaComVendas(tenantId, cobranca)
      setSel(at)
      setCobrancas(prev => prev.map(c => c.id === cobranca.id ? at : c))
      showToast('Sincronizado com as vendas!')
    } catch (e) {
      showToast('Erro ao sincronizar: ' + e.message, 'error')
    } finally {
      setSincronizando(false)
    }
  }

  function copiarLink(cobranca) {
    const url = cobranca.link_codigo
      ? siteUrl(`/r/${cobranca.link_codigo}`)
      : siteUrl(`/recibo/${cobranca.id}`)
    navigator.clipboard?.writeText(url)
      .then(() => { showToast('Link copiado!'); setSel(null) })
      .catch(() => showToast('Não foi possível copiar', 'error'))
  }

  // ── Desconto ───────────────────────────────────────────────
  async function abrirDesconto() {
    if (!sel) return
    setDMotivo(''); setDValor(''); setDAbater(false)
    setShowDesc(true)
    const s = await getSaldoCliente(tenantId, sel.cliente)
    setSaldoCli(s)
    if (s.saldo > 0) {
      setDAbater(true)
      setDMotivo(s.motivo || 'Crédito da Loja')
      const sugerido = Math.min(s.saldo, Number(sel.total))
      setDValor(sugerido.toFixed(2).replace('.', ','))
    }
  }

  async function aplicarDesconto() {
    if (!dMotivo || !dValor || !sel) { showToast('Preencha todos os campos', 'error'); return }

    let vDesc = 0
    const sv = String(dValor).trim()
    if (sv.endsWith('%')) {
      vDesc = (Number(sel.total) * parseFloat(sv)) / 100
    } else {
      vDesc = parseMoeda(sv)
    }

    if (vDesc <= 0 || vDesc > Number(sel.total)) {
      showToast('Valor inválido ou maior que o total', 'error'); return
    }

    setAplicandoDesc(true)
    try {
      const novoTotal = Number(sel.total) - vDesc
      const itens     = [...(sel.itens || []), { descricao: `🎁 ${dMotivo}`, valor: -vDesc, cancelado: false }]

      let novoLink = sel.link_mp
      let novoIdMp = sel.id_mp
      let novoStatus = sel.status
      let novaDataPagamento = sel.data_pagamento

      // O total com desconto vai para o banco ANTES de pedir o link novo: quem
      // decide quanto o link cobra é `api/criar-preferencia-mp`, lendo o total
      // da cobrança. Pedindo o link primeiro, ele voltava com o valor cheio —
      // a tela mostrava R$ 59,90 e o Mercado Pago cobrava R$ 99,00.
      await atualizarCobranca(sel.id, { itens, total: novoTotal })

      if (novoTotal > 0) {
        try {
          const mp = await gerarPreferenciaMp({ cliente: sel.cliente, total: novoTotal, whatsapp: sel.whatsapp, data: fmtData(sel.data), live: sel.live, idCobranca: sel.id, tenantId })
          novoLink = mp.link; novoIdMp = mp.id_mp
        } catch (e) {
          console.warn('MP indisponível:', e.message)
          showToast('Desconto salvo, mas o link ainda cobra o valor antigo: ' + e.message, 'error')
        }
      } else {
        // 💰 Total R$ 0,00 = Quitado com crédito → Marcar como PAGO automaticamente
        novoLink = 'Pago com Crédito'
        novoStatus = 'PAGO'
        novaDataPagamento = new Date().toISOString()

        // Marca vendas como pagas
        await marcarVendasComoPagas(tenantId, sel, 'PAGO')
      }

      await atualizarCobranca(sel.id, {
        link_mp: novoLink,
        id_mp: novoIdMp,
        status: novoStatus,
        data_pagamento: novaDataPagamento
      })

      if (dAbater) await abaterCredito(tenantId, sel.cliente, vDesc, sel.id, dMotivo)

      const at = { ...sel, itens, total: novoTotal, link_mp: novoLink, id_mp: novoIdMp, status: novoStatus, data_pagamento: novaDataPagamento }
      setSel(at)
      setCobrancas(prev => prev.map(c => c.id === sel.id ? at : c))
      setShowDesc(false)
      showToast(novoTotal === 0 ? '✅ Quitado com crédito!' : 'Desconto aplicado!')
    } catch (e) { showToast('Erro: ' + e.message, 'error') }
    finally { setAplicandoDesc(false) }
  }

  // ── Cobrança manual ────────────────────────────────────────
  async function criarManual() {
    if (!mNome || !mValor) { showToast('Nome e valor são obrigatórios', 'error'); return }
    const valor = parseMoeda(mValor)
    if (!valor || valor <= 0) { showToast('Valor inválido', 'error'); return }

    setCriandoManual(true)
    try {
      const idCobranca = crypto.randomUUID()
      let link = '', idMp = ''
      try {
        const mp = await gerarPreferenciaMp({ cliente: mNome, total: valor, whatsapp: mWhats, data: mData, live: '', idCobranca, tenantId })
        link = mp.link; idMp = mp.id_mp
      } catch (e) { 
        console.warn('MP indisponível:', e.message)
        showToast('Link MP não gerado: ' + e.message, 'warning')
      }

      const nova = await criarCobranca(tenantId, {
        id: idCobranca, data: mData,
        cliente: mNome.trim(), whatsapp: mWhats,
        itens: [{ descricao: mDesc || 'Cobrança Manual', valor, cancelado: false }],
        total: valor, link_mp: link, status: 'PENDENTE', id_mp: idMp, ext_ref: idCobranca, live: '',
      })

      setCobrancas(prev => [...prev, nova].sort((a, b) => {
        if (a.data < b.data) return -1; if (a.data > b.data) return 1
        return a.cliente.localeCompare(b.cliente)
      }))
      setShowManual(false)
      setMNome(''); setMWhats(''); setMDesc(''); setMValor(''); setMData(HOJE)
      showToast('Cobrança criada!')
    } catch (e) { showToast('Erro: ' + e.message, 'error') }
    finally { setCriandoManual(false) }
  }

  // ── Importar vendas ────────────────────────────────────────
  async function buscarVendas() {
    if (!impData) { showToast('Selecione a data', 'error'); return }
    if (!impLive?.trim()) { showToast('Selecione a live', 'error'); return }
    setImportando(true)
    setImpDica([])
    try {
      const res = await buscarVendasParaCobranca(tenantId, impData, impLive || null)
      setImpResultado(res)
      setImpSelecionados(res.map((_, i) => i)) // Seleciona todos por padrão
      if (!res.length) {
        showToast('Nenhuma venda nova encontrada', 'info')
        // Errar a data da live é o engano comum, e "não encontrada" não dizia
        // se o errado era a data, a live ou o status. Procura onde elas estão.
        setImpDica(await datasComVendasNaoCobradas(tenantId))
      }
    } catch (e) { showToast('Erro: ' + e.message, 'error') }
    finally { setImportando(false) }
  }

  async function gerarLinks() {
    if (impSelecionados.length === 0) {
      showToast('Selecione pelo menos um cliente', 'error')
      return
    }
    setGerando(true)
    let ok = 0, err = 0
    const selecionados = impResultado.filter((_, i) => impSelecionados.includes(i))
    for (const g of selecionados) {
      try {
        const id = crypto.randomUUID()
        let link = '', idMp = ''
        if (g.total > 0) {
          try {
            const mp = await gerarPreferenciaMp({ cliente: g.cliente, total: g.total, whatsapp: g.whatsapp, data: fmtData(g.data) || g.data, live: g.live, idCobranca: id, tenantId })
            link = mp.link; idMp = mp.id_mp
          } catch (e) {
            console.warn('MP erro para cliente:', g.cliente, e.message)
            err++
          }
        }
        await criarCobranca(tenantId, {
          id, data: g.data, cliente: g.cliente, whatsapp: g.whatsapp || '',
          itens: g.itens, total: g.total, link_mp: link,
          status: 'PENDENTE', id_mp: idMp, ext_ref: id, live: g.live || '',
        })
        ok++
      } catch { err++ }
    }
    setGerando(false)
    setShowImportar(false)
    setImpResultado([])
    setImpSelecionados([])
    showToast(`${ok} cobranças geradas${err ? ` (${err} erro(s))` : ''}`)
    carregar()
  }

  // ── Dividir pagamento ──────────────────────────────────────
  async function executarDivisao() {
    if (!sel || !divValorP1) { setErroDivisao('Informe o valor da Parte 1.'); return }
    const v1 = parseMoeda(divValorP1)
    if (isNaN(v1) || v1 <= 0 || v1 >= Number(sel.total)) {
      setErroDivisao('Valor inválido. Deve ser maior que zero e menor que o total.')
      return
    }
    setErroDivisao('')
    setDividindo(true)
    try {
      const { dados_divisao } = await dividirPagamento(sel, v1, tenantId)
      const at = { ...sel, dados_divisao }
      setSel(at)
      setCobrancas(prev => prev.map(c => c.id === sel.id ? at : c))
      setShowDividir(false)
      setDivValorP1('')
      setErroDivisao('')
      showToast('Pagamento dividido! Dois links gerados.')
    } catch (e) {
      setErroDivisao('Erro: ' + (e.message || 'Falha ao gerar links. Tente novamente.'))
    } finally {
      setDividindo(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────
  const itens = sel ? (Array.isArray(sel.itens) ? sel.itens : []) : []

  return (
    <AppShell title="" flush hideTitle>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>

        {/* ── Navbar: período + botão Manual ── */}
        <div style={{ background: '#1a1a1a', borderBottom: '1px solid var(--border-header)', padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--muted)', fontSize: 12 }}>De:</span>
            <input type="date" value={dataInicio} onChange={e => setDataInicio(e.target.value)} onBlur={carregar} style={{ ...SI, width: 130 }} />
            <span style={{ color: 'var(--muted)', fontSize: 12 }}>Até:</span>
            <input type="date" value={dataFim} onChange={e => setDataFim(e.target.value)} onBlur={carregar} style={{ ...SI, width: 130 }} />
          </div>
          
          <button className="btn-acao btn-ghost" style={{ flex: 'none', width: 140, height: 32, minHeight: 32, padding: '0 12px', fontSize: 13, border: '1px solid var(--border-light)', borderRadius: 6, color: 'var(--blue)', fontWeight: 600 }} onClick={() => { setShowManual(true); setMData(HOJE) }}>
            + Manual
          </button>
        </div>

        {/* ── Stats bar ── */}
        <div style={{ background: '#252525', borderBottom: '1px solid var(--border-header)', padding: '5px 12px', display: 'flex', justifyContent: 'space-around', alignItems: 'center', flexShrink: 0 }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>Geral: <span style={{ color: 'var(--blue)' }}>{formatMoeda(resumo.geral)}</span></span>
          <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--green)' }}>Rec: {formatMoeda(resumo.recebido)}</span>
          <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--yellow)' }}>Pend: {formatMoeda(resumo.pendente)}</span>
        </div>

        {/* ── Filtros ── */}
        <div style={{ background: 'var(--header-bg)', borderBottom: '1px solid var(--border-header)', padding: '8px 12px', flexShrink: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Data Venda</span>
              <input type="date" value={filtroData} onChange={e => setFiltroData(e.target.value)} style={{ ...SI, width: 130 }} />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 10, color: 'var(--green)', textTransform: 'uppercase' }}>Data Pagamento</span>
              <input type="date" value={filtroDataPag} onChange={e => setFiltroDataPag(e.target.value)} style={{ ...SI, width: 130, borderColor: 'rgba(129,201,149,0.4)' }} />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Status</span>
              <select value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)} style={{ ...SL, width: 110 }}>
                <option value="PENDENTE">Pendentes</option>
                <option value="PAGO">Pagos</option>
                <option value="Todos">Todos</option>
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 120, position: 'relative' }}>
              <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Cliente</span>
              <input
                type="text"
                placeholder="Buscar cliente..."
                value={filtroCliente}
                onChange={e => { setFiltroCliente(e.target.value); filtrarAuto(e.target.value, setDropClientes) }}
                onKeyDown={e => e.key === 'Enter' && carregar()}
                style={SI}
              />
              {dropClientes.length > 0 && (
                <ul className="autocomplete-list" style={{ zIndex: 200 }}>
                  {dropClientes.map(c => (
                    <li key={c.instagram} onClick={() => { setFiltroCliente(c.instagram); setDropClientes([]) }}>{c.instagram}</li>
                  ))}
                </ul>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Live</span>
              <select value={filtroLive} onChange={e => setFiltroLive(e.target.value)} style={{ ...SL, width: 150 }}>
                <option value="">Todas</option>
                {listaLives.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>

            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
              <button className="btn-acao btn-green" onClick={carregar} style={{ minWidth: 44, padding: '0 10px' }} title="Buscar">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
              </button>
              <button className="btn-acao btn-ghost" onClick={() => { setShowImportar(true); setImpResultado([]); setImpSelecionados([]) }} style={{ minWidth: 44, padding: '0 10px' }} title="Importar vendas">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
                </svg>
              </button>
              <button
                className="btn-acao btn-ghost"
                onClick={abrirModalMensagem}
                style={{
                  minWidth: 44,
                  padding: '0 10px',
                  position: 'relative',
                  border: mensagemCustom.trim() && mensagemAtiva ? '1px solid var(--green)' : '1px solid var(--border-light)'
                }}
                title={
                  mensagemCustom.trim()
                    ? (mensagemAtiva ? `✅ ATIVA: "${mensagemCustom.substring(0, 30)}..."` : `⏸️ INATIVA: "${mensagemCustom.substring(0, 30)}..."`)
                    : 'Configurar mensagem personalizada'
                }
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                </svg>
                {mensagemCustom.trim() && (
                  <span style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    width: 8,
                    height: 8,
                    background: mensagemAtiva ? 'var(--green)' : 'var(--muted)',
                    borderRadius: '50%'
                  }}/>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* ── Lista de cards ── */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '4px 6px', scrollbarWidth: 'none' }}>
          {carregando && <div style={{ padding: 30, textAlign: 'center', color: 'var(--muted)' }}>Carregando...</div>}
          {!carregando && cobrancas.length === 0 && (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--muted)' }}>Nenhuma cobrança encontrada</div>
          )}
          {cobrancas.map(c => (
            <CardCobranca
              key={c.id}
              c={c}
              onClick={() => abrirAcao(c)}
              saldoCredito={creditosMap[(c.cliente || '').toLowerCase().trim()] || 0}
            />
          ))}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════
          MODAL: AÇÃO / DETALHE
      ══════════════════════════════════════════════════════ */}
      {sel && (
        <div className="modal-overlay" onClick={() => setSel(null)}>
          <div className="modal-card" style={{ maxWidth: 440, width: '95vw', maxHeight: '92vh', overflowY: 'auto', scrollbarWidth: 'none' }} onClick={e => e.stopPropagation()}>

            {/* Header */}
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 14px' }}>
              <h3 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '85%', margin: 0, fontSize: 14 }}>{sel.cliente}</h3>
              <button style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 20, lineHeight: 1, padding: 0 }} onClick={() => setSel(null)}>✕</button>
            </div>

            <div className="modal-body" style={{ padding: '10px 14px 14px' }}>

              {/* Valor compacto */}
              <div style={{ textAlign: 'center', marginBottom: 8 }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--green)', lineHeight: 1.2 }}>{formatMoeda(sel.total)}</div>
                <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 2 }}>
                  {fmtData(sel.data)}{sel.live && ` · ${sel.live}`}
                </div>
                <div style={{ color: COR_STATUS[sel.status] || 'var(--muted)', fontWeight: 700, fontSize: 12 }}>
                  {LABEL_STATUS[sel.status] || sel.status}
                  {sel.qt_envios > 0 && <span style={{ color: 'var(--muted)', fontWeight: 400, marginLeft: 6 }}>· ✉ {sel.qt_envios}x</span>}
                </div>
                {(sel.status === 'PAGO' || sel.status === 'BAIXADO') && sel.data_pagamento && (
                  <div style={{ marginTop: 6, display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, color: 'var(--green)' }}>
                      ✅ Pago em: <b>{fmtDataHora(sel.data_pagamento)}</b>
                    </span>
                    {sel.valor_liquido > 0 && (
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                        · Líquido MP: <b style={{ color: 'var(--blue)' }}>R$ {vlrStr(sel.valor_liquido)}</b>
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Itens */}
              {itens.length > 0 && (
                <div style={{ background: '#1a1a1a', borderRadius: 6, padding: '6px 10px', marginBottom: 10, maxHeight: 110, overflowY: 'auto', scrollbarWidth: 'none' }}>
                  {itens.map((item, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, padding: '2px 0', borderBottom: i < itens.length - 1 ? '1px solid var(--border-light)' : 'none', color: item.cancelado ? 'var(--muted)' : 'var(--text-body)', textDecoration: item.cancelado ? 'line-through' : 'none' }}>
                      <span style={{ flex: 1 }}>{item.descricao}</span>
                      <span style={{ fontWeight: 700, whiteSpace: 'nowrap', color: item.valor < 0 ? 'var(--green)' : 'inherit' }}>
                        {item.valor < 0 ? '-' : ''}R$ {Math.abs(item.valor).toFixed(2).replace('.', ',')}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Anotação + botões utilitários na mesma linha */}
              <div style={{ display: 'flex', gap: 5, marginBottom: 10, alignItems: 'center' }}>
                <input
                  type="text"
                  value={obsTexto}
                  onChange={e => setObsTexto(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && salvarObs()}
                  placeholder="📝 Anotação (aparece na lista)..."
                  style={{ ...SI, flex: 1, fontSize: 12 }}
                />
                {/* Salvar */}
                <button onClick={salvarObs} disabled={salvandoObs} title="Salvar anotação"
                  style={{ flexShrink: 0, width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(138,180,248,0.12)', border: '1px solid rgba(138,180,248,0.3)', color: 'var(--blue)', borderRadius: 6, cursor: 'pointer', fontSize: 14 }}>
                  {salvandoObs ? '…' : '💾'}
                </button>
                {/* Sincronizar */}
                <button onClick={() => sincronizar(sel)} disabled={sincronizando} title="Sincronizar com vendas"
                  style={{ flexShrink: 0, width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(138,180,248,0.12)', border: '1px solid rgba(138,180,248,0.3)', color: 'var(--blue)', borderRadius: 6, cursor: 'pointer' }}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
                    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
                  </svg>
                </button>
                {/* Desconto */}
                <button onClick={abrirDesconto} title="Aplicar desconto"
                  style={{ flexShrink: 0, width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(251,188,4,0.12)', border: '1px solid rgba(251,188,4,0.3)', color: 'var(--yellow)', borderRadius: 6, cursor: 'pointer', fontWeight: 800, fontSize: 15 }}>
                  %
                </button>
              </div>

              {/* Botões de comunicação — mesma linha */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5, marginBottom: sel.qt_envios > 0 ? 5 : 8 }}>
                <button onClick={() => enviarWhatsApp(sel, 'chat')}
                  style={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, background: 'rgba(129,201,149,0.1)', color: 'var(--green)', border: '1px solid rgba(129,201,149,0.3)', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 11 }}>
                  Conversar
                </button>
                <button onClick={() => enviarWhatsApp(sel, 'enviar')}
                  style={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, background: 'rgba(129,201,149,0.6)', color: '#171717', border: '1px solid var(--green)', borderRadius: 6, cursor: 'pointer', fontWeight: 700, fontSize: 11 }}>
                  {sel.qt_envios > 0 ? 'Reenviar' : 'Enviar'}
                </button>
                <button onClick={() => copiarLink(sel)}
                  style={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, background: 'rgba(138,180,248,0.1)', color: 'var(--blue)', border: '1px solid rgba(138,180,248,0.3)', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 11 }}>
                  Copiar
                </button>
              </div>

              {/* Lembrete */}
              {sel.qt_envios > 0 && (
                <button onClick={() => enviarWhatsApp(sel, 'lembrete')}
                  style={{ width: '100%', height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(251,188,4,0.1)', color: 'var(--yellow)', border: '1px solid rgba(251,188,4,0.3)', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 12, marginBottom: 8 }}>
                  Lembrete
                </button>
              )}

              {/* Refazer o link — para cobrança cujo link ficou com o valor velho */}
              {sel.status !== 'PAGO' && sel.status !== 'BAIXADO' && sel.status !== 'CANCELADO' && Number(sel.total) > 0 && (
                <button
                  onClick={() => refazerLink(sel)}
                  disabled={refazendoLink}
                  style={{ width: '100%', height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, background: 'rgba(138,180,248,0.12)', color: 'var(--blue)', border: '1px solid rgba(138,180,248,0.35)', borderRadius: 6, cursor: refazendoLink ? 'wait' : 'pointer', fontWeight: 600, fontSize: 12, marginBottom: 8, opacity: refazendoLink ? 0.6 : 1 }}>
                  {refazendoLink ? 'Refazendo…' : `Refazer link de pagamento (${formatMoeda(sel.total)})`}
                </button>
              )}

              {/* Dividir pagamento — só para pendentes */}
              {sel.status !== 'PAGO' && sel.status !== 'BAIXADO' && sel.status !== 'CANCELADO' && (
                <button
                  onClick={() => { setDivValorP1(''); setShowDividir(true) }}
                  style={{ width: '100%', height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, background: 'rgba(110,63,217,0.12)', color: '#a78bfa', border: '1px solid rgba(110,63,217,0.35)', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 12, marginBottom: 8 }}>
                  Dividir Pagamento em 2 Partes
                </button>
              )}

              {/* Baixar / Excluir */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button className="btn-acao btn-blue" style={{ minHeight: 38, fontSize: 13, color: '#171717' }} onClick={() => baixar(sel)}>
                  Baixar
                </button>
                <button className="btn-acao btn-danger" style={{ minHeight: 38, fontSize: 13 }} onClick={() => excluir(sel)}>
                  Excluir
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: NOVA COBRANÇA MANUAL
      ══════════════════════════════════════════════════════ */}
      {showManual && (
        <div className="modal-overlay" onClick={() => setShowManual(false)}>
          <div className="modal-card" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>Nova Cobrança Manual</h3>
              <button style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1 }} onClick={() => setShowManual(false)}>✕</button>
            </div>
            <div className="modal-body" style={{ paddingBottom: 20 }}>

              <div style={{ position: 'relative', marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Nome do Cliente *</label>
                <input
                  type="text"
                  value={mNome}
                  onChange={e => { setMNome(e.target.value); filtrarAuto(e.target.value, setDropManual) }}
                  placeholder="Ex: Maria da Silva"
                  style={SI}
                />
                {dropManual.length > 0 && (
                  <ul className="autocomplete-list">
                    {dropManual.map(c => (
                      <li key={c.instagram} onClick={() => { setMNome(c.instagram); setMWhats(c.whatsapp || ''); setDropManual([]) }}>
                        {c.instagram}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>WhatsApp *</label>
                <input type="tel" value={mWhats} onChange={e => setMWhats(e.target.value)} placeholder="11999999999" style={SI} />
              </div>

              <div style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Descrição</label>
                <input type="text" value={mDesc} onChange={e => setMDesc(e.target.value)} placeholder="Ex: 2 Vestidos e 1 Laço" style={SI} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
                <div>
                  <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Valor Total *</label>
                  <input value={mValor} onChange={e => setMValor(formatarAoDigitar(e.target.value, DIGITOS_VALOR))} placeholder="0,00" inputMode="numeric" style={SI} />
                </div>
                <div>
                  <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Data</label>
                  <input type="date" value={mData} onChange={e => setMData(e.target.value)} style={SI} />
                </div>
              </div>

              <button className="btn-acao btn-green" style={{ width: '100%', minHeight: 48, fontSize: 15, color: '#171717' }} onClick={criarManual} disabled={criandoManual}>
                {criandoManual ? 'Gerando…' : 'Gerar Link de Pagamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: IMPORTAR VENDAS
      ══════════════════════════════════════════════════════ */}
      {showImportar && (
        <div className="modal-overlay" onClick={() => setShowImportar(false)}>
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>Importar Vendas</h3>
              <button style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1 }} onClick={() => setShowImportar(false)}>✕</button>
            </div>
            <div className="modal-body" style={{ paddingBottom: 20 }}>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, marginBottom: 12, alignItems: 'flex-end' }}>
                <div>
                  <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 2 }}>Data</label>
                  <input type="date" value={impData} onChange={e => { setImpData(e.target.value); setImpDica([]) }} style={SI} />
                </div>
                <div>
                  <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 2 }}>Live *</label>
                  <select value={impLive} onChange={e => setImpLive(e.target.value)} style={{ ...SL, width: '100%' }}>
                    <option value="">Selecione a Live...</option>
                    {listaLives.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <button className="btn-acao btn-ghost" style={{ minHeight: 33, padding: '0 14px', fontSize: 13 }} onClick={buscarVendas} disabled={importando}>
                  {importando ? '…' : 'Buscar'}
                </button>
              </div>

              {impResultado.length === 0 && impDica.length > 0 && (
                <div style={{
                  marginBottom: 12,
                  padding: '10px 12px',
                  background: 'rgba(251,188,4,0.1)',
                  border: '1px solid rgba(251,188,4,0.3)',
                  borderRadius: 8,
                  fontSize: 13,
                  color: 'var(--text-body)',
                }}>
                  <div style={{ color: '#fbbc04', fontWeight: 600, marginBottom: 6 }}>
                    Nada em {fmtData(impData)}, mas há venda a cobrar em:
                  </div>
                  {impDica.map(d => (
                    <div key={d.data} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '3px 0' }}>
                      <span>
                        <b>{fmtData(d.data)}</b>
                        {d.lives.length > 0 && <span style={{ color: 'var(--muted)' }}> · live {d.lives.join(', ')}</span>}
                        <span style={{ color: 'var(--muted)' }}> · {d.pecas} peça(s), {d.clientes} cliente(s)</span>
                      </span>
                      <button
                        className="btn-acao btn-ghost"
                        style={{ minHeight: 26, padding: '0 10px', fontSize: 12, flex: 'none', width: 'auto', whiteSpace: 'nowrap' }}
                        onClick={() => {
                          setImpData(d.data)
                          // Uma live só: já aplica. Várias, a escolha é da pessoa.
                          if (d.lives.length === 1) setImpLive(d.lives[0])
                          setImpDica([])
                        }}
                      >
                        Usar esta data
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {impResultado.length > 0 ? (
                <>
                  <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>
                    {impResultado.length} cliente(s) encontrado(s)
                    {impResultado.filter(r => !r.whatsapp).length > 0 && (
                      <span style={{ color: 'var(--red)', marginLeft: 6 }}>
                        · {impResultado.filter(r => !r.whatsapp).length} sem WhatsApp ⚠️
                      </span>
                    )}
                  </div>

                  {/* Botão selecionar/desmarcar todos */}
                  <div style={{ marginBottom: 8 }}>
                    <button
                      onClick={() => {
                        if (impSelecionados.length === impResultado.length) {
                          setImpSelecionados([]) // Desmarcar todos
                        } else {
                          setImpSelecionados(impResultado.map((_, i) => i)) // Selecionar todos
                        }
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--blue)',
                        fontSize: 12,
                        cursor: 'pointer',
                        padding: '4px 0',
                        textDecoration: 'underline'
                      }}
                    >
                      {impSelecionados.length === impResultado.length ? 'Desmarcar Todos' : 'Selecionar Todos'}
                    </button>
                  </div>

                  <div style={{ maxHeight: 220, overflowY: 'auto', scrollbarWidth: 'none', background: '#1a1a1a', borderRadius: 6, padding: 6, marginBottom: 12 }}>
                    {impResultado.map((r, i) => (
                      <div
                        key={i}
                        onClick={() => {
                          if (impSelecionados.includes(i)) {
                            setImpSelecionados(prev => prev.filter(idx => idx !== i))
                          } else {
                            setImpSelecionados(prev => [...prev, i])
                          }
                        }}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '5px 8px',
                          borderBottom: '1px solid var(--border-light)',
                          fontSize: 13,
                          cursor: 'pointer',
                          background: impSelecionados.includes(i) ? 'rgba(129,201,149,0.08)' : 'transparent',
                          borderLeft: impSelecionados.includes(i) ? '3px solid var(--green)' : '3px solid transparent'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <input
                            type="checkbox" className="check-selecao"
                            checked={impSelecionados.includes(i)}
                            onChange={() => {}} // onChange tratado no onClick do div
                            style={{ cursor: 'pointer', accentColor: 'var(--green)' }}
                          />
                          <span style={{ color: r.whatsapp ? 'var(--text-body)' : 'var(--red)' }}>
                            {r.cliente}{!r.whatsapp && ' ⚠️'}
                          </span>
                        </div>
                        <span style={{ color: 'var(--green)', fontWeight: 700 }}>{formatMoeda(r.total)}</span>
                      </div>
                    ))}
                  </div>
                  <button className="btn-acao btn-green" style={{ width: '100%', minHeight: 46, fontSize: 14, color: '#171717' }} onClick={gerarLinks} disabled={gerando || impSelecionados.length === 0}>
                    {gerando ? 'Gerando…' : `Gerar ${impSelecionados.length} Link(s) de Pagamento`}
                  </button>
                </>
              ) : (
                <div style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 13, padding: 20 }}>
                  Selecione a data e a live, depois clique em Buscar para ver as vendas ainda não cobradas
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: DESCONTO / CRÉDITO
      ══════════════════════════════════════════════════════ */}
      {showDesc && sel && (
        <div className="modal-overlay" onClick={() => setShowDesc(false)}>
          <div className="modal-card" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ background: 'rgba(129,201,149,0.08)', borderBottom: '1px solid var(--green)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, color: 'var(--green)' }}>🏷️ Aplicar Desconto</h3>
              <button style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1 }} onClick={() => setShowDesc(false)}>✕</button>
            </div>
            <div className="modal-body" style={{ paddingBottom: 20 }}>
              <div style={{ textAlign: 'center', padding: '10px 12px', background: '#1a1a1a', borderRadius: 6, marginBottom: 12 }}>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>Saldo disponível ({sel.cliente})</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--blue)' }}>{formatMoeda(saldoCli.saldo)}</div>
                {saldoCli.motivo && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{saldoCli.motivo}</div>}
              </div>

              <div style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Motivo (aparece no recibo)</label>
                <input type="text" value={dMotivo} onChange={e => setDMotivo(e.target.value)} placeholder="Ex: Crédito Devolução / Cupom10" style={SI} />
              </div>
              <div style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Valor ou % a descontar</label>
                <input type="text" value={dValor} onChange={e => setDValor(e.target.value)} placeholder="Ex: 50.00 ou 10%" style={SI} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <input type="checkbox" id="abater" checked={dAbater} onChange={e => setDAbater(e.target.checked)} style={{ cursor: 'pointer' }} />
                <label htmlFor="abater" style={{ fontSize: 13, color: dAbater ? 'var(--green)' : 'var(--text-body)', cursor: 'pointer', fontWeight: dAbater ? 600 : 400 }}>
                  Abater do saldo de crédito{saldoCli.saldo > 0 ? ` (disponível: ${formatMoeda(saldoCli.saldo)})` : ''}
                </label>
              </div>
              <button className="btn-acao btn-green" style={{ width: '100%', minHeight: 46, fontSize: 14, color: '#171717' }} onClick={aplicarDesconto} disabled={aplicandoDesc}>
                {aplicandoDesc ? 'Aplicando…' : 'Aplicar e Recalcular'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: MENSAGEM PERSONALIZADA
      ══════════════════════════════════════════════════════ */}
      {showMsgModal && (
        <div className="modal-overlay" onClick={() => setShowMsgModal(false)}>
          <div className="modal-card" style={{ maxWidth: 500 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>💬 Mensagem Personalizada</h3>
              <button style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1 }} onClick={() => setShowMsgModal(false)}>✕</button>
            </div>
            <div className="modal-body" style={{ paddingBottom: 20 }}>
              <div style={{ marginBottom: 12, padding: 10, background: 'rgba(138,180,248,0.1)', borderRadius: 6, border: '1px solid rgba(138,180,248,0.3)' }}>
                <div style={{ fontSize: 12, color: 'var(--blue)', fontWeight: 600, marginBottom: 4 }}>
                  📌 Como funciona
                </div>
                <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
                  Esta mensagem será incluída entre a saudação e o link de pagamento ao enviar cobranças via WhatsApp.
                  <br/><br/>
                  <strong>Exemplo:</strong> "Aproveite nosso desconto especial!"
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 6 }}>
                  Mensagem (opcional)
                </label>
                <textarea
                  value={msgTemporaria}
                  onChange={e => setMsgTemporaria(e.target.value)}
                  placeholder="Digite aqui a mensagem que será incluída nos envios..."
                  rows={4}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    background: 'var(--input-bg)',
                    border: '1px solid var(--border-light)',
                    borderRadius: 6,
                    color: 'var(--text-body)',
                    fontSize: 13,
                    fontFamily: 'inherit',
                    resize: 'vertical',
                    minHeight: 80
                  }}
                />
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                  {msgTemporaria.length}/500 caracteres
                </div>
              </div>

              {/* Checkbox Ativar/Desativar */}
              {msgTemporaria.trim() && (
                <div style={{
                  marginBottom: 16,
                  padding: '12px 14px',
                  background: ativaTemporaria ? 'rgba(129,201,149,0.1)' : 'rgba(154,160,166,0.1)',
                  border: `1px solid ${ativaTemporaria ? 'rgba(129,201,149,0.3)' : 'rgba(154,160,166,0.3)'}`,
                  borderRadius: 8,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10
                }}>
                  <input
                    type="checkbox"
                    id="ativarMsg"
                    checked={ativaTemporaria}
                    onChange={e => setAtivaTemporaria(e.target.checked)}
                    style={{ cursor: 'pointer' }}
                  />
                  <label
                    htmlFor="ativarMsg"
                    style={{
                      fontSize: 13,
                      color: ativaTemporaria ? 'var(--green)' : 'var(--muted)',
                      cursor: 'pointer',
                      fontWeight: ativaTemporaria ? 700 : 600,
                      flex: 1
                    }}
                  >
                    {ativaTemporaria ? '✅ Mensagem ativa (será enviada junto com as cobranças)' : '⏸️ Mensagem inativa (salva, mas não será enviada)'}
                  </label>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={async () => {
                    try {
                      const { supabase } = await import('../../lib/supabase')
                      await supabase
                        .from('configuracoes')
                        .update({
                          mensagem_cobranca_custom: null,
                          mensagem_cobranca_ativa: false
                        })
                        .eq('tenant_id', tenantId)

                      setMsgTemporaria('')
                      setMensagemCustom('')
                      setMensagemAtiva(false)
                      setAtivaTemporaria(false)
                      setShowMsgModal(false)
                      showToast('Mensagem removida')
                    } catch (err) {
                      console.error('Erro ao limpar mensagem:', err)
                      showToast('Erro ao limpar', 'error')
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: '12px',
                    background: 'rgba(242,139,130,0.1)',
                    color: '#f28b82',
                    border: '1px solid rgba(242,139,130,0.3)',
                    borderRadius: 8,
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 13
                  }}
                >
                  Limpar
                </button>
                <button
                  onClick={salvarMensagem}
                  style={{
                    flex: 2,
                    padding: '12px',
                    background: 'var(--blue)',
                    color: '#171717',
                    border: 'none',
                    borderRadius: 8,
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: 14
                  }}
                >
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: DIVIDIR PAGAMENTO
      ══════════════════════════════════════════════════════ */}
      {showDividir && sel && (
        <div className="modal-overlay" style={{ zIndex: 11000 }} onClick={() => { if (!dividindo) { setShowDividir(false); setErroDivisao('') } }}>
          <div className="modal-card" style={{ maxWidth: 360 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ background: 'rgba(110,63,217,0.1)', borderBottom: '1px solid rgba(110,63,217,0.4)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, color: '#a78bfa', fontSize: 15 }}>Dividir Pagamento</h3>
              <button style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1 }} onClick={() => { setShowDividir(false); setErroDivisao('') }}>✕</button>
            </div>
            <div className="modal-body" style={{ paddingBottom: 20 }}>
              <div style={{ textAlign: 'center', padding: '10px 12px', background: '#1a1a1a', borderRadius: 6, marginBottom: 14 }}>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>Total da cobrança</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--green)' }}>{formatMoeda(sel.total)}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{sel.cliente}</div>
              </div>

              <div style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Valor da Parte 1 (R$)</label>
                <input
                  value={divValorP1}
                  onChange={e => { setDivValorP1(formatarAoDigitar(e.target.value, DIGITOS_VALOR)); setErroDivisao('') }}
                  onKeyDown={e => e.key === 'Enter' && executarDivisao()}
                  placeholder="0,00"
                  inputMode="numeric"
                  style={SI}
                  autoFocus
                  disabled={dividindo}
                />
              </div>

              {divValorP1 && !isNaN(parseMoeda(divValorP1)) && parseMoeda(divValorP1) > 0 && parseMoeda(divValorP1) < Number(sel.total) && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 14, padding: '8px 10px', background: '#1a1a1a', borderRadius: 6 }}>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: 11, color: '#a78bfa' }}>Parte 1</div>
                    <div style={{ fontWeight: 700, color: 'var(--text-body)' }}>{formatMoeda(parseMoeda(divValorP1))}</div>
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: 11, color: '#a78bfa' }}>Parte 2</div>
                    <div style={{ fontWeight: 700, color: 'var(--text-body)' }}>{formatMoeda(parseFloat((Number(sel.total) - parseMoeda(divValorP1)).toFixed(2)))}</div>
                  </div>
                </div>
              )}

              {/* Mensagem de erro persistente dentro do modal */}
              {erroDivisao && (
                <div style={{ padding: '10px 12px', background: 'rgba(242,139,130,0.12)', border: '1px solid rgba(242,139,130,0.4)', borderRadius: 6, color: '#f28b82', fontSize: 13, marginBottom: 12, lineHeight: 1.4 }}>
                  {erroDivisao}
                </div>
              )}

              <button
                className="btn-acao"
                style={{ width: '100%', minHeight: 46, fontSize: 14, background: dividindo ? '#4a2fa0' : '#6e3fd9', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: dividindo ? 'not-allowed' : 'pointer', opacity: dividindo ? 0.8 : 1 }}
                onClick={executarDivisao}
                disabled={dividindo}
              >
                {dividindo ? 'Gerando links… (pode levar até 30s)' : 'Gerar 2 Links de Pagamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: PEÇA JÁ EM ROMANEIO
      ══════════════════════════════════════════════════════ */}
      {bloqueio && (
        <div className="modal-overlay" style={{ zIndex: 11000 }}>
          <div className="modal-card mini" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ background: 'rgba(242,139,130,0.08)', borderBottom: '1px solid rgba(242,139,130,0.4)' }}>
              <h3 style={{ margin: 0, color: 'var(--red)' }}>Não dá para excluir</h3>
            </div>

            <div className="modal-body" style={{ padding: 20, textAlign: 'left' }}>
              <p style={{ margin: '0 0 14px', lineHeight: 1.5 }}>
                {bloqueio.pecas.length === 1
                  ? 'Uma peça desta cobrança já está em um romaneio:'
                  : `${bloqueio.pecas.length} peças desta cobrança já estão em romaneio:`}
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                {bloqueio.pecas.map(p => (
                  <div key={`${p.codigo}-${p.romaneio}`} style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border-light)',
                    fontSize: 13,
                  }}>
                    <b>{p.romaneio}</b> · {p.codigo} {p.descricao}
                    <span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 2 }}>
                      romaneio em {LABEL_STATUS_ROMANEIO[p.status] || p.status}
                    </span>
                  </div>
                ))}
              </div>

              <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12, lineHeight: 1.6 }}>
                Tire a peça do romaneio na Expedição antes de excluir a cobrança.
                Assim o envio não fica com peça que a cliente não vai pagar.
              </p>
            </div>

            <div className="modal-footer">
              <button className="btn-cancel" style={{ flex: 1 }} onClick={() => setBloqueio(null)}>
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          MODAL: CONFIRMAÇÃO
      ══════════════════════════════════════════════════════ */}
      {confirm && (
        <div className="modal-overlay" style={{ zIndex: 11000 }} onClick={() => { if (!confirmando) setConfirm(null) }}>
          <div className="modal-card mini" style={{ maxWidth: 360, textAlign: 'center' }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ background: 'rgba(251,188,4,0.08)', borderBottom: '1px solid rgba(251,188,4,0.4)' }}>
              <h3 style={{ margin: 0, color: 'var(--yellow)' }}>Confirmação</h3>
            </div>
            <div className="modal-body" style={{ padding: '20px' }}>
              <p style={{ margin: '0 0 20px', lineHeight: 1.5 }}>{confirm.msg}</p>
            </div>
            <div className="modal-footer">
              <button className="btn-cancel" onClick={() => setConfirm(null)} disabled={confirmando}>Cancelar</button>
              <button
                style={{ flex: 1, minHeight: 50, borderRadius: 8, fontWeight: 700, fontSize: 15, cursor: confirmando ? 'wait' : 'pointer', border: 'none', background: 'var(--yellow)', color: '#171717', opacity: confirmando ? 0.6 : 1 }}
                disabled={confirmando}
                onClick={async () => {
                  // Enquanto a ação roda o modal continua na tela: sem esta
                  // trava, o segundo clique executava tudo de novo — foi assim
                  // que uma exclusão devolveu o mesmo crédito três vezes.
                  if (confirmando) return
                  setConfirmando(true)
                  try { await confirm.onSim() }
                  finally { setConfirmando(false); setConfirm(null) }
                }}
              >
                {confirmando ? 'Aguarde…' : 'Sim'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  )
}
