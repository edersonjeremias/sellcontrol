import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  getDadosIniciais, getListas, salvarNovoCadastro, atualizarCadastro, excluirCadastro, salvarNovaLive,
  salvarVendas, estornarVenda,
  finalizarLive, formatMoney, parseMoney,
  getVendasEnviadas, updateVendaEnviada,
  enviarVenda, fecharLive,
  getLiveParaRestaurar, listarLivesSalvas,
} from '../../services/vendasService'
import { getConfig, saveConfig, getVendasPermissoes } from '../../services/configService'
import { getNotasClientes } from '../../services/clientesService'
import { getProdutos } from '../../services/produtosService'
import { criarCobranca, gerarPreferenciaMp, cancelarCobranca } from '../../services/cobrancasService'
import { salvarBackupRemoto, getBackupRemoto, limparBackupRemoto, listarBackupsDoTenant, getBackupDeUsuario } from '../../services/backupService'
import { supabase } from '../../lib/supabase'
import { useApp } from '../../context/AppContext'
import { useAuth } from '../../context/AuthContext'
import { COBRANCA_ENVIADA, cobrancaFoiEnviada, linhaJaEnviada } from '../../lib/statusVenda'
import AppShell from '../../components/ui/AppShell'
import TabelaRow      from '../../components/vendas/TabelaRow'
import { formatarAoDigitar } from '../../utils/moeda'
import ModalEdicao    from '../../components/vendas/ModalEdicao'
import ModalFila      from '../../components/vendas/ModalFila'
import ModalCadastro  from '../../components/vendas/ModalCadastro'
import ModalBuscarProduto from '../../components/vendas/ModalBuscarProduto'
import AutocompleteInput  from '../../components/ui/AutocompleteInput'
import ModalAlerta        from '../../components/ui/ModalAlerta'
import ModalConfirmacao   from '../../components/ui/ModalConfirmacao'

// ─── HELPERS PUROS ────────────────────────────────────────
// UUID para keys estáveis (performance crítica)
function gerarId() {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
}

// Formata data ISO (YYYY-MM-DD) para DD/MM/YYYY
function formatarData(dataISO) {
  if (!dataISO) return ''
  const [ano, mes, dia] = dataISO.split('-')
  return `${dia}/${mes}/${ano}`
}

function novaLinha(codigo = '') {
  return {
    _key: gerarId(), // KEY ÚNICA E ESTÁVEL
    id: null, produto: '', modelo: '', cor: '', marca: '',
    tamanho: '', preco: '', preco_promocional: '', codigo, cliente_nome: '',
    data_live: '', live_nome: '', sacolinha: null,
    status: '', fila1: '', fila2: '', fila3: '',
    custo: '', qtde: '', condicao: '', genero: '', descricao: '',
    isNew: true, deleted: false, isSent: false, liberado: false,
  }
}

function mapRow(row) {
  return {
    _key:         row.id || gerarId(), // KEY ESTÁVEL SEMPRE
    id:           row.id,
    produto:      row.produto      || '',
    modelo:       row.modelo       || '',
    cor:          row.cor          || '',
    marca:        row.marca        || '',
    tamanho:      row.tamanho      || '',
    preco:        formatMoney(row.preco),
    preco_promocional: (() => {
      const valor = row.preco_promocional
      console.log('📊 mapRow preco_promocional:', { raw: valor, tipo: typeof valor })
      if (!valor) return ''
      if (String(valor) === '0' || String(valor) === '0,00' || String(valor) === '0.00') return ''
      return formatMoney(valor)
    })(),
    codigo:       row.codigo       || '',
    cliente_nome: row.cliente_nome || '',
    data_live:    row.data_live    || '',
    live_nome:    row.live_nome    || '',
    sacolinha:    row.sacolinha,
    status:       row.status       || '',
    fila1:        row.fila1        || '',
    fila2:        row.fila2        || '',
    fila3:        row.fila3        || '',
    isNew: false, deleted: false,
    custo:        row.custo        || '',
    qtde:         row.qtde         || '',
    condicao:     row.condicao     || '',
    genero:       row.genero       || '',
    descricao:    row.descricao    || '',
    isSent: linhaJaEnviada(row.status) && row.cliente_nome?.trim(),
    liberado: false,
  }
}

// Casa os ids vindos do insert com as linhas pelo _key.
// Casar por posição desalinha quando salvarVendas descarta linhas, e a linha que ficou
// sem id é reinserida no save seguinte — origem das vendas duplicadas.
function aplicarNovosIds(novosIds) {
  const mapa = new Map((novosIds || []).filter(n => n._key).map(n => [n._key, n.id]))
  return prev => mapa.size === 0
    ? prev
    : prev.map(l => (!l.id && mapa.has(l._key)) ? { ...l, id: mapa.get(l._key), isNew: false } : l)
}

// ✅ IMPORTANTE: Esta função é chamada DENTRO do componente para ter acesso ao sacolinhasCacheRef
// Não pode ser movida para fora!

// Removido: não queremos reordenar as linhas automaticamente
// As linhas devem permanecer na posição onde o usuário as criou
function ordenarLinhas(linhas) {
  return linhas // Retorna sem ordenar
}

const GENERO_TXT = { M: 'masculino masc', F: 'feminino fem', U: 'unissex' }

function passaFiltro(l, filtro) {
  if (!filtro.trim()) return true
  const termos = filtro.toLowerCase().split(',').map(t => t.trim()).filter(Boolean)
  const generoTxt = GENERO_TXT[l.genero] || l.genero || ''
  const txt = [l.produto, l.modelo, l.cor, l.marca, l.tamanho, l.codigo, l.cliente_nome, generoTxt, l.condicao]
    .join(' ').toLowerCase()
  return termos.every(t => txt.includes(t))
}

// ─── HELPERS DE PERSISTÊNCIA ──────────────────────────────
function storageSave(tid, data) {
  try { localStorage.setItem(`sc_vendas_${tid}`, JSON.stringify(data)) } catch {}
}
function storageLoad(tid) {
  try { return JSON.parse(localStorage.getItem(`sc_vendas_${tid}`) || 'null') } catch { return null }
}

// ─── COMPONENT ────────────────────────────────────────────
export default function VendasPage() {
  const { showToast } = useApp()
  const { profile } = useAuth()
  const tenantId = profile?.tenant_id

  // ── State ──
  const modo = 'live' // Modo fixo (histórico removido)
  const [linhas,      setLinhas]      = useState([])
  const [listas,      setListas]      = useState({ produtos: [], modelos: [], cores: [], marcas: [], clientes: [] })
  const [globalDB,    setGlobalDB]    = useState({ lives: [], bloqueados: {} })
  // Nota do cliente: mapa { chave do @ -> reputação }. Fica fora de
  // `listas`, que é substituída inteira pelos três recarregamentos de
  // cadastro da tela — a nota iria embora junto em cada um deles.
  const [notas,       setNotas]       = useState({})
  const [config,      setConfig]      = useState({ codigo_automatico: false, proximo_codigo: 100, modo_promocao: false })
  const [permissoes,  setPermissoes]  = useState({ pode_editar_enviadas: true })
  const [dataLive,    setDataLive]    = useState(() => {
    // Usa data LOCAL (não UTC) para evitar diferença de timezone
    const hoje = new Date()
    const ano = hoje.getFullYear()
    const mes = String(hoje.getMonth() + 1).padStart(2, '0')
    const dia = String(hoje.getDate()).padStart(2, '0')
    return `${ano}-${mes}-${dia}` // YYYY-MM-DD
  })
  const [liveNome,    setLiveNome]    = useState('')
  // ✅ SEMPRE BUSCA TODA A LIVE (sem filtro de status)
  const statusFiltro = 'toda-live'
  const [busy,        setBusyState]   = useState(false)
  const [busyMsg,     setBusyMsg]     = useState('')
  const [hasUnsaved,  setHasUnsaved]  = useState(false)
  const [filtro,      setFiltro]      = useState('')
  const [filtroProduto, setFiltroProduto] = useState('')
  const [produtosSugestoes, setProdutosSugestoes] = useState([])
  const [incluirSemEstoque, setIncluirSemEstoque] = useState(false)
  const [avisoPreco,  setAvisoPreco]  = useState(null) // { key, campo, valor, produto }
  const [tabelaMsg,   setTabelaMsg]   = useState('Iniciando sistema...')
  const [pronto,      setPronto]      = useState(false)
  const [scrollTop,   setScrollTop]   = useState(false)
  const novoProdutoFocus = useRef(false)
  const busyRef = useRef(false)
  const lastRealtimeKeyRef = useRef('')
  const focusReturnRef = useRef(null)  // guarda o input de cliente que disparou o bloqueio
  const skipFilterEffectRef = useRef(false)  // flag para evitar loop ao limpar filtro
  const isRecoveringBackupRef = useRef(false)  // flag para não resetar cache ao recuperar backup

  // ── Configurações de colunas ──
  const [colsConfig,    setColsConfig]    = useState({ custo: false, condicao: false, genero: false, preco_promocional: false, descricao: false })
  const [showSettings,  setShowSettings]  = useState(false)
  const [modalQt,       setModalQt]       = useState(false)
  const [qtInput,       setQtInput]       = useState('2')

  // ── Modal state ──
  const [modalEdicaoKey,    setModalEdicaoKey]    = useState(null)
  const [modalFilaKey,      setModalFilaKey]      = useState(null)
  const [showModalCadastro, setShowModalCadastro] = useState(false)
  const [showModalBuscarProduto, setShowModalBuscarProduto] = useState(false)
  const [produtosDisponiveis, setProdutosDisponiveis] = useState([])
  const [produtoParaExcluir, setProdutoParaExcluir] = useState(null)
  const [showModalLive,     setShowModalLive]     = useState(false)
  const [novaLiveNome,      setNovaLiveNome]      = useState('')
  const [salvandoLive,      setSalvandoLive]      = useState(false)
  const [alerta,            setAlerta]            = useState(null)
  const [modalClienteErro,  setModalClienteErro]  = useState(null) // { key, nome }
  const [confirmacao,       setConfirmacao]       = useState(null)

  // ── Backup e Status de Salvamento ──
  const [saveStatus, setSaveStatus] = useState('idle') // 'idle' | 'saving' | 'saved' | 'error'
  const [lastSaveTime, setLastSaveTime] = useState(null)
  const [showRecoverModal, setShowRecoverModal] = useState(false)
  const [backupRemoto, setBackupRemoto] = useState(false) // backup veio de outra máquina
  const [produtoSelIdx, setProdutoSelIdx] = useState(0)
  const [modalRestaurarLive, setModalRestaurarLive] = useState(false)
  const [livesSalvas, setLivesSalvas] = useState([])
  const [carregandoLives, setCarregandoLives] = useState(false)
  const [confirmSalvar, setConfirmSalvar] = useState(false)
  const [textoConfirmSalvar, setTextoConfirmSalvar] = useState('')
  const [modalBackupsLoja, setModalBackupsLoja] = useState(false)
  const [listaBackupsLoja, setListaBackupsLoja] = useState([])
  const [carregandoBackupsLoja, setCarregandoBackupsLoja] = useState(false)

  // ── Modo Histórico ── (REMOVIDO)

  // ── Refs ──
  const sacolinhasCacheRef = useRef({ usados: new Set(), mapa: {} }) // Cache global de sacolinhas (persiste com filtros!)
  const backupRemotoTimerRef = useRef(null)
  const backupEncontradoRef  = useRef(null) // payload do backup a recuperar (local ou do banco)
  const scrollRef    = useRef(null)
  const linhasRef    = useRef(linhas)
  const globalDBRef  = useRef(globalDB)
  const busyTimerRef = useRef(null)
  const isSavingRef    = useRef(false)
  const hasUnsavedRef  = useRef(false)
  const dataLiveRef  = useRef(dataLive)
  const liveNomeRef  = useRef(liveNome)
  const tenantIdRef  = useRef(tenantId)
  const listasRef    = useRef(listas)
  const saveTimerRef = useRef(null)
  // Atualização síncrona durante o render — sem lag de useEffect
  dataLiveRef.current  = dataLive
  liveNomeRef.current  = liveNome
  tenantIdRef.current  = tenantId
  listasRef.current    = listas
  useEffect(() => { linhasRef.current = linhas },         [linhas])
  useEffect(() => { globalDBRef.current = globalDB },     [globalDB])
  useEffect(() => { busyRef.current = busy },             [busy])
  useEffect(() => { hasUnsavedRef.current = hasUnsaved }, [hasUnsaved])

  // ✅ Reseta cache de sacolinhas ao mudar Data ou Live
  useEffect(() => {
    // ✅ Se está recuperando backup, não reseta cache (já foi restaurado)
    if (isRecoveringBackupRef.current) {
      console.log('⏩ Recuperando backup - cache já restaurado, pulando reset')
      isRecoveringBackupRef.current = false
      return
    }

    console.log('🔄 Data/Live mudou - resetando cache e sacolinhas')
    sacolinhasCacheRef.current = { usados: new Set(), mapa: {} }

    setLinhas(prev => {
      const dataAtual = dataLiveRef.current
      const liveAtual = liveNomeRef.current

      // ✅ Limpa sacolinhas das linhas da live atual (ou sem data/live)
      const linhasLimpas = prev.map(l => {
        // Linha nova (sem data_live) ou da live atual → limpa sacolinha
        if (!l.data_live || !l.live_nome ||
            (l.data_live === dataAtual && l.live_nome === liveAtual)) {
          return { ...l, sacolinha: null }
        }
        // Linha de outra live → mantém sacolinha original
        return l
      })

      // Recalcula sacolinhas com cache limpo
      return calcSacolas(linhasLimpas)
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLive, liveNome])

  // ── Função calcSacolas usando cache global (APENAS DA LIVE ATUAL!) ──
  const calcSacolas = useCallback((linhas) => {
    const cache = { usados: new Set(), mapa: {} } // mapa: cliente -> sacolinha

    // 🔑 ORDENA linhas: BANCO PRIMEIRO (com ID), depois NOVAS (sem ID)
    // Isso garante que clientes já salvos mantenham suas sacolinhas
    const linhasOrdenadas = [...linhas].sort((a, b) => {
      // Linhas do banco (com ID) vêm primeiro
      if (a.id && !b.id) return -1
      if (!a.id && b.id) return 1
      // Entre linhas do banco, ordena por ID (mais antiga primeiro)
      if (a.id && b.id) return a.id - b.id
      // Linhas novas mantêm ordem original
      return 0
    })

    // 1️⃣ PRIMEIRA PASSADA: Constrói cache baseado nas sacolinhas EXISTENTES
    // Regra: O MESMO CLIENTE sempre usa a MESMA SACOLINHA
    // ✅ IMPORTANTE: INCLUI linhas ENVIADAS para preservar o mapeamento cliente→sacolinha
    linhasOrdenadas.forEach(l => {
      if (l.deleted || !l.cliente_nome?.trim()) return  // Remove !l.isSent - precisa incluir enviadas
      const c = l.cliente_nome.trim().toLowerCase()

      // ✅ Se cliente JÁ está no cache, pula (usa o número já definido)
      if (cache.mapa[c] !== undefined) return

      // Se linha tem sacolinha válida do banco (INCLUI enviadas!)
      if (l.sacolinha && !isNaN(l.sacolinha)) {
        const num = Number(l.sacolinha)

        // ⚠️ Verifica se OUTRO CLIENTE já está usando esta sacolinha
        const outroDonoDaSacolinha = Object.keys(cache.mapa).find(
          cliente => cache.mapa[cliente] === num && cliente !== c
        )

        if (!outroDonoDaSacolinha) {
          // Sacolinha livre (ou já pertence a este cliente), pode usar
          cache.mapa[c] = num
          cache.usados.add(num)
        }
        // Se outro cliente já usa esta sacolinha, NÃO adiciona ao cache
        // (será recalculada na 2ª passada)
      }
    })

    // 2️⃣ SEGUNDA PASSADA: Atribui sacolinhas (processa linhas na ORDEM ORIGINAL!)
    const novasLinhas = linhas.map(l => {
      if (l.deleted || l.isSent) return l
      if (!l.cliente_nome?.trim()) return { ...l, sacolinha: null }

      const c = l.cliente_nome.trim().toLowerCase()

      // ✅ Se cliente já tem sacolinha no cache, TODAS as linhas dele usam a mesma
      if (cache.mapa[c] !== undefined) {
        return { ...l, sacolinha: cache.mapa[c] }
      }

      // Cliente não tem sacolinha: busca menor número disponível
      let n = 1
      while (cache.usados.has(n)) n++

      // Atualiza cache (TODAS as linhas deste cliente usarão este número)
      cache.usados.add(n)
      cache.mapa[c] = n
      return { ...l, sacolinha: n }
    })

    // ✅ Atualiza cache global
    sacolinhasCacheRef.current = cache
    return novasLinhas
  }, [])

  useEffect(() => {
    if (!tenantId) return
    try { const s = JSON.parse(localStorage.getItem(`sc_cols_${tenantId}`)); if (s) setColsConfig(s) } catch {}
  }, [tenantId])
  useEffect(() => {
    if (!tenantId) return
    localStorage.setItem(`sc_cols_${tenantId}`, JSON.stringify(colsConfig))
  }, [colsConfig, tenantId])

  // ══════════════════════════════════════════════════════════
  // PROTEÇÃO CONTRA PERDA DE DADOS
  // ══════════════════════════════════════════════════════════

  // 1. BACKUP AUTOMÁTICO em localStorage
  useEffect(() => {
    if (!tenantId || linhas.length === 0) return

    const backupData = {
      linhas,
      dataLive,
      liveNome,
      // ✅ Salva cache também (converte Set para Array para JSON)
      sacolinhasCache: {
        usados: Array.from(sacolinhasCacheRef.current.usados || []),
        mapa: sacolinhasCacheRef.current.mapa || {}
      },
      timestamp: new Date().toISOString()
    }

    try {
      localStorage.setItem(`sc_vendas_backup_${tenantId}`, JSON.stringify(backupData))
      console.log('✅ Backup automático salvo:', linhas.length, 'linhas')
    } catch (err) {
      console.error('❌ Erro ao salvar backup:', err)
    }

    // Espelha o MESMO payload no banco, para recuperar de outra máquina.
    // Debounce de 5s: sem isso seria uma requisição por tecla digitada.
    if (backupRemotoTimerRef.current) clearTimeout(backupRemotoTimerRef.current)
    backupRemotoTimerRef.current = setTimeout(() => {
      salvarBackupRemoto(tenantId, backupData)
    }, 5000)
  }, [linhas, dataLive, liveNome, tenantId])

  // Garante que o último backup suba ao fechar/minimizar a aba, sem esperar os 5s
  useEffect(() => {
    function enviarAgora() {
      if (document.hidden && backupRemotoTimerRef.current) {
        clearTimeout(backupRemotoTimerRef.current)
        salvarBackupRemoto(tenantId, {
          linhas: linhasRef.current,
          dataLive: dataLiveRef.current,
          liveNome: liveNomeRef.current,
          sacolinhasCache: {
            usados: Array.from(sacolinhasCacheRef.current.usados || []),
            mapa: sacolinhasCacheRef.current.mapa || {}
          },
          timestamp: new Date().toISOString()
        })
      }
    }
    document.addEventListener('visibilitychange', enviarAgora)
    return () => document.removeEventListener('visibilitychange', enviarAgora)
  }, [tenantId])

  // 2. AVISO ao sair/atualizar página
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      // Só avisa se tiver dados não salvos
      if (linhas.length > 0 && linhas.some(l => !l.deleted && l.produto?.trim())) {
        e.preventDefault()
        e.returnValue = 'Você tem produtos digitados. Tem certeza que quer sair?'
        return e.returnValue
      }
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [linhas])

  // 3. VERIFICAR backup ao carregar página
  const backupCheckedRef = useRef(false)
  useEffect(() => {
    if (!tenantId || backupCheckedRef.current) return
    backupCheckedRef.current = true

    ;(async () => {
      try {
        // 4. Só mostra se linhas atuais estão vazias (não sobrescrever trabalho atual)
        if (linhas.length > 0 && linhas.some(l => !l.deleted && l.produto?.trim())) {
          console.log('⚠️ Já tem dados na tela, não mostra backup')
          return
        }

        let backupLocal = null
        try {
          const bruto = localStorage.getItem(`sc_vendas_backup_${tenantId}`)
          if (bruto) backupLocal = JSON.parse(bruto)
        } catch {}

        // Se este computador não tem backup, procura o que ficou no banco
        const backupRemoto = await getBackupRemoto(tenantId)

        // Entre os dois, vale o mais recente
        const ts = b => (b?.timestamp ? new Date(b.timestamp).getTime() : 0)
        const backupData = ts(backupRemoto) > ts(backupLocal) ? backupRemoto : backupLocal
        if (!backupData) return

        // ✅ Validações para evitar modal desnecessário:
        // 1. Backup deve ter linhas
        if (!backupData.linhas?.length) return

        // 2. Deve ter pelo menos uma linha com produto
        const temProdutos = backupData.linhas.some(l => !l.deleted && l.produto?.trim())
        if (!temProdutos) return

        // 3. Backup não pode ser muito antigo (max 24h)
        const agora = Date.now()
        const diff24h = 24 * 60 * 60 * 1000
        if (agora - ts(backupData) > diff24h) {
          console.log('🗑️ Backup muito antigo (>24h), descartando')
          localStorage.removeItem(`sc_vendas_backup_${tenantId}`)
          limparBackupRemoto(tenantId)
          return
        }

        // ✅ Tudo OK, mostra modal de recuperação
        const origem = backupData === backupRemoto ? 'banco (outra máquina)' : 'este computador'
        console.log(`💾 Backup encontrado em ${origem}:`, backupData.linhas.length, 'linhas')
        backupEncontradoRef.current = backupData
        setBackupRemoto(backupData === backupRemoto)
        setShowRecoverModal(true)
      } catch (err) {
        console.error('❌ Erro ao verificar backup:', err)
      }
    })()
  }, [tenantId, linhas])

  // Função para recuperar backup
  const recuperarBackup = useCallback(() => {
    try {
      const backupData = backupEncontradoRef.current
      if (!backupData) return

      // ✅ IMPORTANTE: seta flag ANTES de mudar data/live para evitar reset do cache
      isRecoveringBackupRef.current = true

      // ✅ Restaura cache de sacolinhas ANTES de setar linhas
      if (backupData.sacolinhasCache) {
        // Reconstrói o Set de usados (JSON não preserva Set)
        sacolinhasCacheRef.current = {
          usados: new Set(backupData.sacolinhasCache.usados || []),
          mapa: backupData.sacolinhasCache.mapa || {}
        }
        console.log('✅ Cache de sacolinhas restaurado:', sacolinhasCacheRef.current)
      }

      setLinhas(backupData.linhas || [])
      setDataLive(backupData.dataLive || dataLive)
      setLiveNome(backupData.liveNome || '')
      setShowRecoverModal(false)

      showToast('✅ Dados recuperados com sucesso!', 'success')
      console.log('✅ Backup recuperado:', backupData.linhas.length, 'linhas')
    } catch (err) {
      console.error('❌ Erro ao recuperar backup:', err)
      showToast('Erro ao recuperar dados do backup', 'error')
    }
  }, [tenantId, dataLive, showToast])

  // Função para descartar backup
  const descartarBackup = useCallback(() => {
    try {
      localStorage.removeItem(`sc_vendas_backup_${tenantId}`)
      // Limpa também o localStorage normal para começar vazio
      localStorage.removeItem(`sc_vendas_${tenantId}`)
      limparBackupRemoto(tenantId)
      backupEncontradoRef.current = null
      setShowRecoverModal(false)
      setLinhas([]) // Garante que linhas fica vazio
      setTabelaMsg('Clique em + Novo para adicionar produtos.')
      console.log('🗑️ Backup descartado e localStorage limpo')
    } catch (err) {
      console.error('❌ Erro ao descartar backup:', err)
    }
  }, [tenantId])

  // ── Backups da loja (admin) ──
  // Se o vendedor vai embora sem salvar, a live fica presa no login dele.
  // Admin e master leem o backup de qualquer vendedor do tenant (a policy no
  // banco e quem autoriza) e trazem a live para a propria tela.
  const ehAdmin = profile?.role === 'admin' || profile?.role === 'master'

  const abrirBackupsDaLoja = useCallback(async () => {
    setModalBackupsLoja(true)
    setCarregandoBackupsLoja(true)
    const lista = await listarBackupsDoTenant(tenantId)
    setListaBackupsLoja(lista)
    setCarregandoBackupsLoja(false)
  }, [tenantId])

  const carregarBackupDeVendedor = useCallback(async (item) => {
    const payload = await getBackupDeUsuario(tenantId, item.usuarioId)
    if (!payload?.linhas?.length) {
      showToast('Esse backup esta vazio', 'error')
      return
    }
    // Passa pelo mesmo caminho do backup proprio, que restaura o cache de
    // sacolinhas antes das linhas e evita renumerar as sacolas.
    backupEncontradoRef.current = payload
    setModalBackupsLoja(false)
    recuperarBackup()
    showToast('Live de ' + item.usuarioNome + ' carregada', 'success')
  }, [tenantId, recuperarBackup, showToast])

  // ══════════════════════════════════════════════════════════

  // ── setBusy helper ──
  const setBusy = useCallback((v, msg = '') => {
    if (busyTimerRef.current) {
      clearTimeout(busyTimerRef.current)
      busyTimerRef.current = null
    }

    setBusyState(v)
    setBusyMsg(msg)

    if (v) {
      busyTimerRef.current = setTimeout(() => {
        setBusyState(false)
        setBusyMsg('')
        busyTimerRef.current = null
      }, 8000)
    }
  }, [])

  useEffect(() => () => {
    if (busyTimerRef.current) clearTimeout(busyTimerRef.current)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
  }, [])

  // ── Próximo código automático ──
  const proximoCodigoRef = useRef(config.proximo_codigo)

  const getProximoCodigo = useCallback(() => {
    if (!config.codigo_automatico) return ''
    const codigo = String(proximoCodigoRef.current)
    proximoCodigoRef.current += 1
    return codigo
  }, [config.codigo_automatico])

  // Salva o proximo_codigo no banco após salvar com sucesso
  const salvarProximoCodigo = useCallback(async () => {
    if (!config.codigo_automatico || !tenantId) return
    try {
      await saveConfig(tenantId, { proximo_codigo: proximoCodigoRef.current })
    } catch (err) {
      console.error('Erro ao salvar proximo_codigo:', err)
    }
  }, [config.codigo_automatico, tenantId])

  // Atualiza ref quando config muda
  useEffect(() => {
    proximoCodigoRef.current = config.proximo_codigo
  }, [config.proximo_codigo])

  // Nome da loja para a mensagem do WhatsApp. Em ref porque handleCobrar
  // roda com deps vazias e pegaria o config de antes do carregamento.
  const nomeLojaRef = useRef('')
  useEffect(() => { nomeLojaRef.current = config.nome_loja || '' }, [config.nome_loja])

  // ── Total vendido ──
  const totalInfo = useMemo(() => {
    let total = 0, qtd = 0
    linhas.forEach(l => {
      // Ignora deletados e linhas que não passam no filtro de busca
      if (l.deleted || !passaFiltro(l, filtro)) return

      // Conta apenas produtos com cliente (não filtra por status - filtro só ao buscar)
      const temCliente = l.cliente_nome?.trim()
      if (!temCliente) return

      qtd++

      // ✅ Usa PROMOÇÃO se existir, senão usa PREÇO normal
      const precoPromocional = parseFloat(String(l.preco_promocional || '').replace(/\./g, '').replace(',', '.'))
      const precoNormal = parseFloat(String(l.preco || '').replace(/\./g, '').replace(',', '.'))

      // Promoção só conta com a coluna ativa: produtos do catálogo trazem
      // preco_promocional gravado, que não vale numa live sem promoção.
      const precoFinal = (colsConfig.preco_promocional && precoPromocional > 0)
        ? precoPromocional
        : precoNormal

      if (!isNaN(precoFinal)) total += precoFinal
    })
    return { total, qtd }
  }, [linhas, filtro, colsConfig.preco_promocional])

  // ── BUSCA DE PRODUTOS DESABILITADA (evita bugs de sacolinha) ──
  // O filtro agora só filtra linhas JÁ EM MEMÓRIA, não busca no banco

  // ── INIT ──
  useEffect(() => {
    async function init() {
      if (!tenantId) return
      setBusy(true, 'Iniciando...')
      try {
        console.log('📦 Iniciando carregamento das listas... tenant_id:', tenantId)
        const [db, lst, cfg, perms, nts] = await Promise.all([
          getDadosIniciais(tenantId),
          getListas(tenantId),
          getConfig(tenantId),
          getVendasPermissoes(profile?.id),
          // Nunca rejeita: sem a nota a live continua sendo digitada.
          getNotasClientes(tenantId).catch(() => ({}))
        ])
        console.log('📊 Listas carregadas:', {
          total_clientes: lst?.clientes?.length || 0,
          total_produtos: lst?.produtos?.length || 0,
          primeiros_5_clientes: lst?.clientes?.slice(0, 5)
        })
        console.log('🔍 DEBUG Lives carregadas:', db?.lives) // DEBUG TEMPORÁRIO
        setGlobalDB(db)
        setListas(lst)
        setConfig({
          codigo_automatico: cfg?.codigo_automatico || false,
          proximo_codigo: cfg?.proximo_codigo || 100,
          modo_promocao: cfg?.modo_promocao || false,
          nome_loja: cfg?.nome_loja || ''
        })
        setPermissoes(perms)
        setNotas(nts || {})
        setPronto(true)
        setTabelaMsg('📋 Para começar: Preencha Data + Nome da Live → Clique "+ Novo" para adicionar produtos')
      } catch (err) {
        console.error('❌ Erro ao iniciar:', err)
        showToast('Erro ao iniciar o sistema.', 'error')
        setTabelaMsg('Erro ao carregar. Verifique suas credenciais no .env e recarregue.')
      } finally {
        setBusy(false)
      }
    }
    init()
  }, [tenantId])

  // ── NÃO restaurar estado automaticamente ──
  // Página sempre começa VAZIA
  // Usuário escolhe:
  // - Clicar "+ Novo" para começar nova live
  // - Clicar "Buscar" para carregar live existente
  // - Clicar "Recuperar Dados" se aparecer o modal de backup
  useEffect(() => {
    // REMOVIDO: não carrega mais automaticamente do localStorage
    // Sempre começa vazio
  }, [tenantId])

  // ── Persistir estado sempre que mudar ──
  useEffect(() => {
    if (!tenantId) return
    storageSave(tenantId, {
      linhas: linhas.filter(l => !l.deleted),
      dataLive,
      liveNome,
    })
  }, [linhas, dataLive, liveNome, tenantId])

  useEffect(() => {
    if (!novoProdutoFocus.current) return
    novoProdutoFocus.current = false
    setTimeout(() => {
      const input = document.querySelector('#tabela tbody tr:first-child td:nth-child(2) .cell-input')
      input?.focus()
    }, 120)
  }, [linhas])

  // ── triggerAutoSave: apenas marca que há alterações pendentes ──
  const triggerAutoSave = useCallback(() => {
    setHasUnsaved(true)
  }, [])

  // ── salvarAgora: salva IMEDIATAMENTE com debounce de 300ms ──
  const salvarAgora = useCallback(() => {
    // Limpa timer anterior
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
    }

    // Debounce de 300ms
    saveTimerRef.current = setTimeout(async () => {
      if (isSavingRef.current || busyRef.current) return

      // Verifica se tem linhas com cliente mas sem live_nome
      const temLinhasComCliente = linhasRef.current.some(l => !l.deleted && l.cliente_nome?.trim())
      if (temLinhasComCliente && !liveNomeRef.current?.trim()) {
        console.warn('⚠️ Salvamento bloqueado: Live não preenchida')
        return
      }

      // REMOVIDO: validação de preço zerado
      // Agora só valida ao clicar em "Salvar"

      isSavingRef.current = true

      try {
        const res = await salvarVendas(tenantIdRef.current, linhasRef.current, {
          data_live: dataLiveRef.current || null,
          live_nome: liveNomeRef.current || '',
          etapa: 'rascunho',
        })

        if (res.novosIds?.length) {
          setLinhas(aplicarNovosIds(res.novosIds))
        }

        setHasUnsaved(false)
        console.log('💾 Salvo automaticamente')

        // Salva o próximo código no banco se modo automático estiver ativo
        salvarProximoCodigo()
      } catch (err) {
        console.error('Erro ao salvar:', err)
        showToast('Erro ao salvar alterações', 'error')
      } finally {
        isSavingRef.current = false
      }
    }, 300)
  }, [showToast])

  // ── Auto-save periódico (30 segundos, pausa quando inativo) ──
  // Otimizado: reduzido de 15s para 30s + pausa quando página inativa
  useEffect(() => {
    if (!tenantId || !pronto) return

    let interval = null
    let isPageVisible = !document.hidden

    async function autoSave() {
      if (!isPageVisible) return // Não salva se página está inativa
      if (!hasUnsavedRef.current || isSavingRef.current || busyRef.current) return

      isSavingRef.current = true
      try {
        const res = await salvarVendas(tenantIdRef.current, linhasRef.current, {
          data_live: dataLiveRef.current || null,
          live_nome: liveNomeRef.current || '',
          etapa: 'rascunho',
        })
        if (res.novosIds?.length) {
          setLinhas(aplicarNovosIds(res.novosIds))
        }
        setHasUnsaved(false)
        showToast('Salvo', 'success', 1800)
      } catch (err) {
        console.error('Erro no auto-save periódico:', err)
      } finally {
        isSavingRef.current = false
      }
    }

    function startAutoSave() {
      if (interval) clearInterval(interval)
      // Auto-save a cada 30 segundos (reduzido de 15s para economizar mensagens)
      interval = setInterval(autoSave, 30000)
    }

    function handleVisibilityChange() {
      isPageVisible = !document.hidden
      if (isPageVisible) {
        startAutoSave()
      } else {
        // Pausa auto-save quando página está inativa
        if (interval) clearInterval(interval)
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    startAutoSave()

    return () => {
      if (interval) clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [tenantId, pronto, showToast])

  // ── AÇÕES PRINCIPAIS ──

  const novo = useCallback(() => {
    if (busy) return
    setLinhas(prev => {
      const primeira = prev.find(l => !l.deleted)
      if (primeira) {
        const vazia = !primeira.produto && !primeira.modelo && !primeira.cor &&
          !primeira.marca && !primeira.preco && !primeira.cliente_nome
        if (vazia) {
          setTimeout(() => {
            scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
            // Foca no primeiro input (produto) da primeira linha
            const input = document.querySelector('#tabela tbody tr:first-child td:nth-child(2) .cell-input')
            input?.focus()
          }, 50)
          return prev
        }
      }
      novoProdutoFocus.current = true
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
        // Foca no primeiro input (produto) da primeira linha
        const input = document.querySelector('#tabela tbody tr:first-child td:nth-child(2) .cell-input')
        input?.focus()
      }, 50)
      return [novaLinha(getProximoCodigo()), ...prev]
    })
    setPronto(true)
  }, [busy, getProximoCodigo])

  // Cria nova linha ACIMA da linha atual (quando Enter em CLIENTE)
  const novoAcima = useCallback((idx) => {
    if (busy) return
    setLinhas(prev => {
      const novasLinhas = [...prev]
      // Insere nova linha NA POSIÇÃO idx (empurra a linha atual para baixo)
      novasLinhas.splice(idx, 0, novaLinha(getProximoCodigo()))
      return novasLinhas
    })
    setPronto(true)
    salvarAgora()

    // Foca no campo PRODUTO da nova linha criada (posição idx)
    setTimeout(() => {
      const rows = document.querySelectorAll('#tabela tbody tr')
      let visibleIdx = 0
      let targetRow = null

      // Encontra a linha visível correspondente ao índice idx
      for (let i = 0; i < rows.length; i++) {
        if (visibleIdx === idx) {
          targetRow = rows[i]
          break
        }
        visibleIdx++
      }

      if (targetRow) {
        // Calcula qual coluna é PRODUTO considerando colunas opcionais
        let colIdx = 2 // Padrão: SACOLA(1) + PRODUTO(2)
        const input = targetRow.querySelector(`td:nth-child(${colIdx}) .cell-input`)
        input?.focus()
      }
    }, 80)
  }, [busy, salvarAgora])

  // Adiciona nova linha ao FINAL sem scroll — chamado quando usuário dá Enter na última linha
  const novoAbaixo = useCallback(() => {
    const nl = novaLinha(getProximoCodigo())
    setLinhas(prev => [...prev, nl])
    setPronto(true)
    // Foca o primeiro input da nova última linha sem rolar a tela para o topo
    setTimeout(() => {
      const rows = document.querySelectorAll('#tabela tbody tr')
      const lastRow = rows[rows.length - 1]
      const input = lastRow?.querySelector('td:nth-child(2) .cell-input')
      input?.focus()
    }, 80)
    salvarAgora()
  }, [salvarAgora])

  // Chamado ao dar Enter no campo Cliente - verifica linha vazia antes de criar nova
  const handleEnterNoCliente = useCallback(() => {
    if (busy) return

    // Procura por linha vazia (sem produto e sem cliente) começando do topo
    const linhaVazia = linhasRef.current.find(l =>
      !l.deleted &&
      !l.isSent &&
      !l.produto?.trim() &&
      !l.cliente_nome?.trim()
    )

    if (linhaVazia) {
      // Já existe linha vazia - foca no campo PRODUTO dela
      setTimeout(() => {
        const rows = document.querySelectorAll('#tabela tbody tr')
        for (let row of rows) {
          const codigoInput = row.querySelector('.col-cod .cell-input')
          if (codigoInput && codigoInput.value === linhaVazia.codigo) {
            const produtoInput = row.querySelector('.col-produto .cell-input')
            produtoInput?.focus()
            // Scroll suave para a linha
            row.scrollIntoView({ behavior: 'smooth', block: 'center' })
            break
          }
        }
      }, 50)
    } else {
      // Não existe linha vazia - cria nova no topo
      setLinhas(prev => [novaLinha(getProximoCodigo()), ...prev])
      setPronto(true)
      salvarAgora()

      // Foca no campo PRODUTO da primeira linha (nova linha criada)
      setTimeout(() => {
        const firstRow = document.querySelector('#tabela tbody tr:first-child')
        const produtoInput = firstRow?.querySelector('.col-produto .cell-input')
        produtoInput?.focus()
      }, 50)
    }
  }, [busy, salvarAgora])

  // Adiciona produto da busca às vendas
  const adicionarProdutoBusca = useCallback((produto) => {
    // Remove da lista de busca e adiciona às linhas
    setProdutosBusca(prev => prev.filter(p => p._key !== produto._key))
    setLinhas(prev => [{ ...produto, _key: `new-${Date.now()}-${Math.random()}`, _isBuscaResult: false }, ...prev])
    setHasUnsaved(true)
    salvarAgora()
  }, [salvarAgora])

  useEffect(() => {
    if (!pronto || !tenantId) return
    const channel = supabase
      .channel(`vendas-live-${tenantId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'vendas',
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload) => {
          const novoCliente = payload.new?.cliente_nome?.trim()
          const antigoCliente = payload.old?.cliente_nome?.trim()
          const realtimeKey = `${payload.new?.id || ''}:${payload.new?.updated_at || ''}:${novoCliente || ''}`
          if (realtimeKey && realtimeKey === lastRealtimeKeyRef.current) return
          lastRealtimeKeyRef.current = realtimeKey

          if (novoCliente && !antigoCliente) {
            // Ignora atualização do próprio auto-save (evita re-render/flash desnecessário)
            const existingRow = linhasRef.current.find(l => l.id === payload.new?.id)
            if (existingRow?.cliente_nome?.trim() === novoCliente) return

            setLinhas(prev => {
              const idx = prev.findIndex(l => l.id === payload.new?.id)
              if (idx < 0) return prev

              const next = [...prev]
              next[idx] = {
                ...next[idx],
                cliente_nome: payload.new?.cliente_nome || next[idx].cliente_nome,
                status: payload.new?.status || next[idx].status,
                fila1: payload.new?.fila1 || next[idx].fila1,
                fila2: payload.new?.fila2 || next[idx].fila2,
                fila3: payload.new?.fila3 || next[idx].fila3,
                sacolinha: payload.new?.sacolinha ?? next[idx].sacolinha,
                isSent: cobrancaFoiEnviada(payload.new?.status || next[idx].status),
              }
              return ordenarLinhas(calcSacolas(next))
            })
          }
        }
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [pronto, tenantId])

  // ── LISTENER REALTIME COBRANÇAS (atualiza bloqueios em tempo real) ──
  useEffect(() => {
    if (!pronto || !tenantId) return

    console.log('🔌 Conectando listener de cobranças...', { tenantId })

    const atualizarBloqueados = async () => {
      try {
        console.log('🔄 Atualizando bloqueados via realtime...')
        const db = await getDadosIniciais(tenantId)
        console.log('📊 Bloqueados atualizados:', Object.keys(db.bloqueados).length, 'clientes')
        console.log('📋 Lista de bloqueados:', db.bloqueados)
        globalDBRef.current = db
        setGlobalDB(db)
      } catch (err) {
        console.error('❌ Erro ao atualizar bloqueios:', err)
      }
    }

    const channelCob = supabase
      .channel(`cobrancas-live-${tenantId}`)
      // Escuta INSERT (nova cobrança criada = novo bloqueio)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'cobrancas',
          filter: `tenant_id=eq.${tenantId}`,
        },
        async (payload) => {
          console.log('🆕 INSERT na tabela cobrancas detectado:', payload.new)
          const status = payload.new?.status?.toUpperCase()
          const cliente = payload.new?.cliente
          const statusBloqueio = ['PENDENTE', 'ENVIADO', 'REENVIADO', 'LEMBRETE']

          console.log('📍 Status da cobrança:', status, '| Cliente:', cliente)

          if (statusBloqueio.includes(status)) {
            console.log('🚫 Bloqueando cliente:', cliente)
            await atualizarBloqueados()
            showToast('⚠️ Nova cobrança pendente. Cliente bloqueado.', 'warning')
          }
        }
      )
      // Escuta UPDATE (mudança de status)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'cobrancas',
          filter: `tenant_id=eq.${tenantId}`,
        },
        async (payload) => {
          console.log('🔄 UPDATE na tabela cobrancas detectado:', payload.new)
          const statusNovo = payload.new?.status?.toUpperCase()
          const statusAntigo = payload.old?.status?.toUpperCase()
          const cliente = payload.new?.cliente

          console.log('📍 Status mudou:', statusAntigo, '→', statusNovo, '| Cliente:', cliente)

          if (statusNovo === statusAntigo) return

          const statusLiberado = ['PAGO', 'BAIXADO', 'CANCELADO']
          const statusBloqueio = ['PENDENTE', 'ENVIADO', 'REENVIADO', 'LEMBRETE']

          if (statusLiberado.includes(statusNovo)) {
            console.log('✅ Liberando cliente:', cliente)
            await atualizarBloqueados()
            showToast('✅ Pagamento confirmado! Cliente liberado.', 'success')
          } else if (statusBloqueio.includes(statusNovo)) {
            console.log('🚫 Bloqueando cliente:', cliente)
            await atualizarBloqueados()
            showToast('⚠️ Cliente bloqueado por pendência.', 'warning')
          }
        }
      )
      // Escuta DELETE (cobrança deletada = pode liberar)
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'cobrancas',
          filter: `tenant_id=eq.${tenantId}`,
        },
        async () => {
          console.log('🗑️ DELETE na tabela cobrancas detectado')
          await atualizarBloqueados()
        }
      )
      .subscribe((status) => {
        console.log('📡 Status do canal de cobranças:', status)
        if (status === 'SUBSCRIBED') {
          console.log('✅ Listener de cobranças CONECTADO com sucesso!')
        } else if (status === 'CHANNEL_ERROR') {
          console.error('❌ Erro ao conectar listener de cobranças')
        }
      })

    return () => {
      console.log('🔌 Desconectando listener de cobranças...')
      supabase.removeChannel(channelCob)
    }
  }, [pronto, tenantId])

  // ── POLLING AUTOMÁTICO (atualiza bloqueados a cada 60s) ──
  // Otimizado: reduzido de 10s para 60s + pausa quando página inativa
  useEffect(() => {
    if (!pronto || !tenantId) return

    console.log('⏰ Iniciando polling de bloqueados (60s, pausa quando inativo)')

    let intervalId = null
    let isPageVisible = !document.hidden

    const atualizarBloqueados = async () => {
      if (!isPageVisible) return // Não atualiza se página está inativa

      try {
        const db = await getDadosIniciais(tenantId)
        const qtdBloqueados = Object.keys(db.bloqueados).length
        console.log('🔄 Polling: bloqueados atualizados -', qtdBloqueados, 'clientes')
        globalDBRef.current = db
        setGlobalDB(db)
      } catch (err) {
        console.error('❌ Erro no polling de bloqueados:', err)
      }
    }

    function startPolling() {
      if (intervalId) clearInterval(intervalId)
      // Atualiza a cada 60 segundos (reduzido de 10s para economizar mensagens)
      intervalId = setInterval(atualizarBloqueados, 60000)
    }

    function handleVisibilityChange() {
      isPageVisible = !document.hidden
      if (isPageVisible) {
        // Quando página volta a ficar visível, atualiza imediatamente
        atualizarBloqueados()
        startPolling()
      } else {
        // Pausa polling quando página está inativa
        if (intervalId) clearInterval(intervalId)
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    startPolling()

    return () => {
      console.log('⏰ Parando polling de bloqueados')
      if (intervalId) clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [pronto, tenantId])

  // ── BUSCA DE PRODUTOS NO CATÁLOGO ──
  const handleFiltroProdutoChange = useCallback((e) => {
    setFiltroProduto(e.target.value)
  }, [])

  // Busca com debounce: uma query depois que o usuário para de digitar
  useEffect(() => {
    const termo = filtroProduto.trim()
    if (!termo) {
      setProdutosSugestoes([])
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const resultado = await getProdutos(tenantId, {
          busca: termo,
          ativo: true,
          comEstoque: !incluirSemEstoque,
          limit: 10,
          contar: false, // o autocomplete não mostra paginação
          signal: controller.signal
        })
        if (controller.signal.aborted) return
        setProdutosSugestoes(resultado.data)
        setProdutoSelIdx(0) // cada busca nova comeca destacando o primeiro
      } catch (err) {
        if (controller.signal.aborted) return
        console.error('❌ Erro ao buscar produtos:', err)
        setProdutosSugestoes([])
      }
    }, 400)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [filtroProduto, tenantId, incluirSemEstoque])

  // ── ADICIONAR PRODUTO NA VENDA AO PRESSIONAR ENTER ──
  const handleFiltroProdutoKeyDown = useCallback((e) => {
    if (!produtosSugestoes.length) {
      if (e.key === 'Escape') { setProdutosSugestoes([]); setFiltroProduto('') }
      return
    }
    // Setas percorrem a lista e Enter pega o item destacado, como nos campos
    // da linha — antes o Enter pegava sempre o primeiro resultado.
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setProdutoSelIdx(i => (i + 1) % produtosSugestoes.length)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setProdutoSelIdx(i => (i - 1 + produtosSugestoes.length) % produtosSugestoes.length)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const escolhido = produtosSugestoes[produtoSelIdx] || produtosSugestoes[0]
      if (escolhido) adicionarProdutoNaVenda(escolhido)
      return
    }
    if (e.key === 'Escape') {
      setProdutosSugestoes([])
      setFiltroProduto('')
    }
  }, [produtosSugestoes, produtoSelIdx])

  // ── ADICIONAR PRODUTO DA BUSCA NA TABELA DE VENDAS ──
  const adicionarProdutoNaVenda = useCallback(async (produto) => {
    // Verifica se já existe linha vazia (não salva e sem produto)
    const linhaVaziaExistente = linhasRef.current.find(l =>
      !l.deleted && !l.produto?.trim()
    )

    // Cria nova linha com dados do produto
    const novaLinha = {
      _key: linhaVaziaExistente?._key || gerarId(),
      isNew: true,
      deleted: false,
      produto: produto.produto || '',
      modelo: produto.modelo || '',
      genero: produto.genero || '',
      cor: produto.cor || '',
      marca: produto.marca || '',
      tamanho: produto.tamanho || '',
      condicao: produto.condicao || '',
      descricao: produto.descricao || '',
      custo: formatMoney(produto.custo) || '0,00', // Formata com vírgula
      preco: formatMoney(produto.preco) || '0,00', // Formata com vírgula
      // Sem a coluna ativa a promoção do catálogo não entra na venda
      preco_promocional: colsConfig.preco_promocional
        ? (formatMoney(produto.preco_promocional) || '0,00')
        : '',
      codigo: produto.codigo || '',
      cliente_nome: '',
      sacolinha: null,
      status: '',
      isSent: false,
      liberado: false,
      _produtoId: produto.id, // De qual produto do cadastro a linha veio
    }

    if (linhaVaziaExistente) {
      // Aproveita a linha vazia existente
      setLinhas(prev => prev.map(l =>
        l._key === linhaVaziaExistente._key ? novaLinha : l
      ))
    } else {
      // Adiciona no topo da tabela
      setLinhas(prev => [novaLinha, ...prev])
    }
    setHasUnsaved(true)

    // ✅ ESTOQUE SÓ SERÁ DEDUZIDO AO COLOCAR CLIENTE
    // (não deduz aqui, deduz no handleFieldChange)

    // Limpa busca
    setFiltroProduto('')
    setProdutosSugestoes([])

    // Foca no campo cliente da nova linha
    setTimeout(() => {
      const primeiraLinha = document.querySelector('#tabela tbody tr:first-child .col-cliente input')
      primeiraLinha?.focus()
    }, 100)
  }, [tenantId, colsConfig.preco_promocional])

  // ── UPDATE DE CAMPO ──
  const handleFieldChange = useCallback((key, field, value) => {
    console.log('🔧 handleFieldChange:', { key, field, value })

    // Usa _key para identificar a linha (não depende de índice visual)
    setLinhas(prev => {
      const idx = prev.findIndex(l => l._key === key)
      if (idx === -1) {
        console.log('❌ Linha não encontrada para key:', key)
        return prev
      }

      // Criar NOVA linha com valor atualizado
      const linhaAtualizada = { ...prev[idx], [field]: value }

      if (field === 'cliente_nome') {
        const linhaAnterior = prev[idx]

        // ❌ NÃO deduz/devolve estoque aqui (será feito no onBlur quando terminar de digitar)

        linhaAtualizada.liberado = false
        linhaAtualizada.sacolinha = null  // ✅ Limpa sacolinha (será recalculada no onBlur)
        // Recalcula isSent: só deve ser true se tiver status ENVIADO/VENDIDO E cliente
        linhaAtualizada.isSent = linhaJaEnviada(linhaAtualizada.status) && value?.trim()
        const novasLinhas = [...prev]
        novasLinhas[idx] = linhaAtualizada
        // ❌ NÃO recalcula sacolinhas aqui (espera onBlur)
        return novasLinhas
      }

      if (field === 'status') {
        // Recalcula isSent quando status muda
        linhaAtualizada.isSent = linhaJaEnviada(value) && linhaAtualizada.cliente_nome?.trim()
      }

      // Formata preços automaticamente ao digitar (0,07 → 0,79 → 7,99 → 79,90)
      if (field === 'preco') {
        linhaAtualizada.preco = formatarAoDigitar(value)
      }
      if (field === 'preco_promocional') {
        linhaAtualizada.preco_promocional = formatarAoDigitar(value)
      }
      if (field === 'custo') {
        linhaAtualizada.custo = formatarAoDigitar(value)
      }

      // IMPORTANTE: Criar NOVO array para React detectar mudança
      const novasLinhas = [...prev]
      novasLinhas[idx] = linhaAtualizada

      console.log('✅ Nova linha:', { field, valor: linhaAtualizada[field], linha: linhaAtualizada })
      return novasLinhas
    })

    // NÃO salva enquanto está digitando cliente (salva no onBlur)
    if (field !== 'cliente_nome') {
      salvarAgora()
    }
  }, [salvarAgora])

  // ── VERIFICAR PREÇO BAIXO (chamado no onBlur dos campos de preço) ──
  const verificarPrecoBaixo = useCallback((key, campo, valor) => {
    // Converte o valor para número
    const valorNum = parseFloat(String(valor || '').replace(/\./g, '').replace(',', '.'))

    // Se o valor é menor que 1,00, mostra aviso
    if (valorNum > 0 && valorNum < 1.00) {
      const linha = linhasRef.current.find(l => l._key === key)
      if (linha) {
        const nomeProduto = [linha.produto, linha.modelo, linha.cor].filter(Boolean).join(' ') || 'Produto'
        const nomeCampo = campo === 'preco' ? 'Preço' : campo === 'preco_promocional' ? 'Preço Promocional' : 'Custo'

        setAvisoPreco({
          key,
          campo,
          valor: valor,
          valorNum,
          produto: nomeProduto,
          nomeCampo
        })
      }
    }
  }, [])

  // ── CHECK BLOQUEIO (chamado no onBlur do campo cliente) ──
  function showBloqueioModal(key, nomeExibido, inputEl) {
    const nome = nomeExibido.trim().toLowerCase()
    const info = globalDBRef.current.bloqueados[nome]
    if (!info) return
    focusReturnRef.current = inputEl || null
    let msg = `O cliente <b style="color:#f28b82">${nomeExibido.trim()}</b> está BLOQUEADO.<br><br>`
    if (info.manual) msg += `<b>Bloqueio Manual:</b> ${info.msgManual || 'Sem motivo especificado.'}<br><br>`
    if (info.dividas?.length) {
      msg += `<b>Pendências Financeiras:</b><br>`
      info.dividas.forEach(d => { msg += `- Live <b>${d.data}</b> — R$ <b>${d.valor}</b><br>` })
    }
    setConfirmacao({
      titulo: '🚫 Cliente Bloqueado',
      mensagem: msg,
      hideConfirm: true,
      onNao: () => {
        setLinhas(prev => calcSacolas(prev.map(l => l._key === key ? {...l, cliente_nome:'', sacolinha:null, liberado:false} : l)))
        setConfirmacao(null)
        const el = focusReturnRef.current
        if (el) setTimeout(() => { el.focus(); focusReturnRef.current = null }, 50)
      },
    })
  }

  const handleClienteBlur = useCallback(async (key) => {
    console.log('🔍 handleClienteBlur chamado para key:', key)

    const l = linhasRef.current.find(linha => linha._key === key)
    console.log('📋 Linha encontrada:', l)

    if (!l || l.liberado) {
      console.log('⚠️ Linha não encontrada ou já liberada')
      return
    }

    const nome = (l.cliente_nome || '').trim()
    console.log('👤 Nome do cliente:', nome)

    // Salva o que foi digitado (já que não salvou durante a digitação)
    salvarAgora()

    // ═══════════════════════════════════════════════════════════════
    // ESTOQUE: quem baixa e devolve agora é o banco
    // ═══════════════════════════════════════════════════════════════
    // O trigger trg_vendas_estoque (migration 20261121b) casa a peça pelo
    // código e baixa na transição "linha ganhou cliente". Isso cobre também a
    // peça digitada à mão, que aqui nunca baixava — era por ela que a mesma
    // peça podia ser vendida na live e continuar à venda na loja.
    //
    // Deduzir daqui também deixaria a conta dobrada nas peças vindas da busca.

    if (!nome) {
      console.log('⚠️ Nome vazio, recalculando sacolinhas')
      // ✅ Recalcula sacolinhas (limpa a sacolinha desta linha)
      setLinhas(prev => calcSacolas(prev))
      return
    }

    // ✅ ATUALIZA BLOQUEADOS ANTES DE VALIDAR (solução para quando Realtime não funciona)
    console.log('🔄 Atualizando bloqueados antes de validar...')
    try {
      const db = await getDadosIniciais(tenantId)
      console.log('📊 Bloqueados atualizados:', Object.keys(db.bloqueados).length, 'clientes')
      globalDBRef.current = db
      setGlobalDB(db)
    } catch (err) {
      console.error('❌ Erro ao atualizar bloqueados:', err)
    }

    // Verifica se lista de clientes está carregada
    if (!listasRef.current || !listasRef.current.clientes) {
      console.error('❌ listasRef.current.clientes não está carregado!')
      console.log('listasRef.current:', listasRef.current)
      showToast('Erro: lista de clientes não carregada. Recarregue a página.', 'error')
      return
    }

    // Valida se o cliente está cadastrado (normaliza objeto/string)
    const clienteExiste = listasRef.current.clientes.some(c => {
      const instagram = typeof c === 'string' ? c : c?.instagram
      return instagram && instagram.trim().toLowerCase() === nome.toLowerCase()
    })

    console.log('✅ Cliente existe?', clienteExiste)
    console.log('📚 Total de clientes na lista:', listasRef.current.clientes.length)
    console.log('📚 Lista de clientes:', listasRef.current.clientes)
    console.log('🔍 Procurando por:', nome)

    // Log detalhado para debug
    if (!clienteExiste) {
      const similares = listasRef.current.clientes.filter(c => {
        const instagram = typeof c === 'string' ? c : c?.instagram
        if (!instagram) return false
        return instagram.toLowerCase().includes(nome.toLowerCase()) ||
               nome.toLowerCase().includes(instagram.toLowerCase())
      })
      if (similares.length > 0) {
        console.log('⚠️ Clientes similares encontrados:', similares)
      }
    }

    if (!clienteExiste) {
      console.log('❌ Cliente NÃO cadastrado - abrindo popup')
      // Cliente não cadastrado - mostra popup
      setModalClienteErro({ key, nome })
      return
    }

    console.log('✓ Cliente válido, recalculando sacolinhas')
    // ✅ Recalcula sacolinhas após validação (antes do modal de bloqueio)
    setLinhas(prev => calcSacolas(prev))

    console.log('✓ Verificando bloqueio')
    showBloqueioModal(key, nome)
  }, [salvarAgora])

  const confirmarClienteErro = useCallback(() => {
    if (!modalClienteErro) return

    // Limpa o campo do cliente
    setLinhas(prev => calcSacolas(prev.map(linha =>
      linha._key === modalClienteErro.key
        ? {...linha, cliente_nome: '', sacolinha: null, liberado: false}
        : linha
    )))

    setModalClienteErro(null)
  }, [modalClienteErro])

  // ── Salvar Nova Live ──
  const salvarLive = useCallback(async () => {
    if (!novaLiveNome.trim() || salvandoLive) return
    setSalvandoLive(true)
    try {
      await salvarNovaLive(tenantId, novaLiveNome.trim())
      await new Promise(resolve => setTimeout(resolve, 300))

      // Recarrega dados iniciais (que agora inclui lives da tabela lives)
      const novosDB = await getDadosIniciais(tenantId)
      setGlobalDB(novosDB)

      // Define a live recém-criada como selecionada
      setLiveNome(novaLiveNome.trim())

      showToast('Live cadastrada com sucesso!', 'success')
      setShowModalLive(false)
      setNovaLiveNome('')
    } catch (err) {
      showToast(err?.message || 'Erro ao cadastrar live', 'error')
    } finally {
      setSalvandoLive(false)
    }
  }, [novaLiveNome, salvandoLive, tenantId, showToast])

  // Sem useCallback para garantir closure sempre atualizada
  function handleClienteSelect(key, nome, inputEl) {
    const l = linhasRef.current.find(linha => linha._key === key)
    if (l?.liberado) return
    showBloqueioModal(key, nome, inputEl)
  }

  function handleIsBlocked(nome) {
    return !!globalDBRef.current.bloqueados[(nome || '').trim().toLowerCase()]
  }

  // ── FILA ──
  const salvarFila = useCallback((key, f1, f2, f3) => {
    setLinhas(prev => prev.map(l => l._key === key ? {...l, fila1:f1, fila2:f2, fila3:f3} : l))
    salvarAgora(); setModalFilaKey(null)
  }, [salvarAgora])

  const trocarClienteFila = useCallback((key, novoCliente) => {
    setLinhas(prev => {
      return calcSacolas(prev.map(l => l._key === key ? {...l, cliente_nome:novoCliente, liberado:false, sacolinha:null} : l))
    })
    salvarAgora()
  }, [salvarAgora])

  // ── SALVAR LINHA (aviãozinho) ──
  const handleEnviar = useCallback(async (rowKey) => {
    const l = linhasRef.current.find(r => r._key === rowKey)
    if (!l) { showToast('Linha não encontrada.', 'error'); return }
    if (l.isSent) { showToast('Esta venda já foi finalizada!', 'info'); return }
    const dl = dataLiveRef.current
    const ln = liveNomeRef.current
    if (!dl || !ln.trim()) {
      showToast('Preencha a Data e a Live antes de salvar.', 'error'); return
    }
    if (!l.cliente_nome?.trim()) {
      showToast('Preencha o nome do Cliente antes de enviar.', 'error'); return
    }
    if (!l.preco?.trim()) {
      showToast('Preencha o Preço antes de enviar.', 'error'); return
    }
    try {
      const tid = tenantIdRef.current
      let res
      if (l.cliente_nome?.trim()) {
        res = await enviarVenda(tid, l, dl || null, ln || '')
        // ✅ NÃO recalcula sacolinhas ao enviar - apenas marca como enviada
        // Espelha o que enviarVenda grava no banco; divergir daqui fazia o auto-save sobrescrever
        setLinhas(prev => prev.map(r => r._key === rowKey ? { ...r, id: res.id, isNew: false, isSent: true, status: COBRANCA_ENVIADA } : r))
      } else {
        res = await salvarVendas(tid, [l], { data_live: dl || null, live_nome: ln || '' })
        if (!l.id && res.novosIds?.length > 0) {
          setLinhas(prev => prev.map(r => r._key === rowKey ? { ...r, id: res.novosIds[0].id, isNew: false } : r))
        }
      }
      setHasUnsaved(false)
    } catch (err) {
      showToast('Erro ao salvar: ' + (err?.message || String(err)), 'error')
    }
  }, [])

  // ModalConfirmacao injeta a mensagem com innerHTML, então nome e peça vão escapados
  const escaparHtml = (v) => String(v ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

  // ── COBRAR PEÇA AVULSA ──
  // Cliente novo paga a primeira peça para liberar o cadastro. A cobrança
  // pendente já bloqueia o cliente na tela de vendas (getDadosIniciais), e o
  // fechamento do fim da live pula esta peça porque compara item a item.
  const handleCobrar = useCallback(async (rowKey) => {
    const l = linhasRef.current.find(r => r._key === rowKey)
    if (!l) { showToast('Linha não encontrada.', 'error'); return }
    if (!l.isSent || !l.id) { showToast('Envie a venda (aviãozinho) antes de cobrar.', 'error'); return }

    setBusy(true, 'Conferindo a venda...')
    try {
      const tid = tenantIdRef.current

      // Lê do banco: na tela o preço é string formatada e pode estar sem salvar
      const { data: venda, error: eV } = await supabase
        .from('vendas')
        .select('id, cliente_nome, produto, modelo, cor, marca, tamanho, preco, preco_promocional, codigo, live_nome, data_live, status')
        .eq('id', l.id)
        .single()

      if (eV || !venda) { showToast('Não encontrei esta venda no banco.', 'error'); return }

      const cliente = String(venda.cliente_nome || '').trim()
      if (!cliente) { showToast('Preencha o cliente antes de cobrar.', 'error'); return }

      const valor = Number(venda.preco_promocional || venda.preco) || 0
      if (valor <= 0) { showToast('Esta peça está sem preço.', 'error'); return }

      // Mesma montagem do importador de cobranças — é o que evita cobrar duas vezes
      const descricao = [venda.codigo, venda.produto, venda.modelo, venda.cor, venda.marca,
        venda.tamanho ? `(${venda.tamanho})` : ''].filter(Boolean).join(' ')

      const { data: cobsExistentes } = await supabase
        .from('cobrancas')
        .select('id, itens')
        .eq('tenant_id', tid)
        .eq('data', venda.data_live)
        .neq('status', 'CANCELADO')
        .ilike('cliente', cliente)

      const jaCobrada = (cobsExistentes || []).some(c =>
        Array.isArray(c.itens) && c.itens.some(i =>
          String(i.descricao || '').toLowerCase().trim() === descricao.toLowerCase().trim()))

      if (jaCobrada) { showToast('Esta peça já está em uma cobrança.', 'info'); return }

      const { data: cli } = await supabase
        .from('clientes')
        .select('whatsapp')
        .eq('tenant_id', tid)
        .ilike('instagram', cliente)
        .maybeSingle()

      const zap = String(cli?.whatsapp || '').replace(/\D/g, '')
      if (!zap) {
        showToast(`${cliente} está sem WhatsApp no cadastro. Cadastre o número primeiro.`, 'error')
        return
      }

      const [ano, mes, dia] = String(venda.data_live).slice(0, 10).split('-')
      setConfirmacao({
        titulo: 'Cobrar esta peça',
        mensagem:
          `<b>${escaparHtml(cliente)}</b><br>${escaparHtml(descricao)}<br><br>` +
          `Valor: <b>R$ ${valor.toFixed(2).replace('.', ',')}</b><br>` +
          `WhatsApp: ${zap}<br><br>` +
          `Vai gerar o link de pagamento e abrir o WhatsApp.<br>` +
          `<i>Enquanto não pagar, o cliente fica bloqueado para novas vendas.</i>`,
        onSim: () => {
          setConfirmacao(null)
          // Abre a aba no clique: depois dos await o navegador bloqueia o popup
          const aba = window.open('', '_blank')
          executarCobranca({ venda, cliente, valor, descricao, zap, dataBR: `${dia}/${mes}/${ano}` }, aba)
        },
        onNao: () => setConfirmacao(null),
      })
    } catch (err) {
      showToast('Erro: ' + (err?.message || String(err)), 'error')
    } finally {
      setBusy(false)
    }
  }, [])

  const executarCobranca = useCallback(async ({ venda, cliente, valor, descricao, zap, dataBR }, aba) => {
    setBusy(true, 'Gerando cobrança...')
    try {
      const tid = tenantIdRef.current
      const idCobranca = crypto.randomUUID()

      let link = '', idMp = ''
      try {
        const mp = await gerarPreferenciaMp({
          cliente, total: valor, whatsapp: zap, data: dataBR,
          live: venda.live_nome || '', idCobranca, tenantId: tid,
        })
        link = mp.link; idMp = mp.id_mp
      } catch (e) {
        console.warn('Mercado Pago falhou:', e.message)
      }

      const nova = await criarCobranca(tid, {
        id: idCobranca,
        data: venda.data_live,
        cliente,
        whatsapp: zap,
        itens: [{ descricao, valor, cancelado: false, venda_id: venda.id }],
        total: valor,
        link_mp: link,
        status: 'ENVIADO',
        id_mp: idMp,
        ext_ref: idCobranca,
        live: venda.live_nome || '',
        qt_envios: 1,
      })

      const recibo = nova?.link_codigo
        ? `https://sellcontrol.app/r/${nova.link_codigo}`
        : `https://sellcontrol.app/recibo/${idCobranca}`

      const loja = nomeLojaRef.current || 'SellControl'
      const msg = `${loja}\n\nOlá ${cliente}! Tudo bem?\n\nSegue sua compra do dia *${dataBR}*.` +
        `\n\nVocê pode conferir o seu recibo clicando no link abaixo:\n${recibo}`

      const url = `https://wa.me/55${zap}?text=${encodeURIComponent(msg)}`

      if (aba && !aba.closed) aba.location.href = url
      else window.open(url, '_blank', 'noopener')

      // Reflete o bloqueio sem esperar o polling de 60s
      getDadosIniciais(tid).then(db => { globalDBRef.current = db; setGlobalDB(db) }).catch(() => {})

      showToast(`Cobrança de ${cliente} gerada e enviada.`, 'success')
    } catch (err) {
      if (aba && !aba.closed) aba.close()
      showToast('Erro ao gerar a cobrança: ' + (err?.message || String(err)), 'error')
    } finally {
      setBusy(false)
    }
  }, [])

  // Estornar derruba a cobrança junto, senão o link continua de pé e o cliente
  // segue bloqueado por uma dívida que não existe mais. Peça já paga não passa:
  // cancelar apagaria o registro de dinheiro que entrou.
  const handleEstornar = useCallback(async (rowKey) => {
    const l = linhasRef.current.find(r => r._key === rowKey)
    if (!l?.id) { showToast('Linha não encontrada.', 'error'); return }

    let cobranca = null
    setBusy(true, 'Conferindo cobranças...')
    try {
      const cliente = String(l.cliente_nome || '').trim()
      const data = l.data_live || dataLiveRef.current
      if (cliente && data) {
        const { data: cobs } = await supabase
          .from('cobrancas')
          .select('id, status, itens, total')
          .eq('tenant_id', tenantIdRef.current)
          .eq('data', data)
          .neq('status', 'CANCELADO')
          .ilike('cliente', cliente)

        cobranca = (cobs || []).find(c =>
          Array.isArray(c.itens) && c.itens.some(i => i.venda_id === l.id)) || null
      }
    } catch (err) {
      setBusy(false)
      showToast('Não consegui conferir as cobranças: ' + (err?.message || String(err)), 'error')
      return
    }
    setBusy(false)

    if (cobranca && ['PAGO', 'BAIXADO'].includes(String(cobranca.status))) {
      setAlerta({
        titulo: 'Esta peça já foi paga',
        mensagem:
          'O cliente já pagou esta peça, então ela não pode ser estornada por aqui.<br><br>' +
          'Cancelar agora apagaria o registro do pagamento.<br><br>' +
          '<b>Fale com o gestor</b> para resolver pela página de Cobranças.',
      })
      return
    }

    // Itens de peça (o crédito entra como item negativo e não conta aqui)
    const pecas = Array.isArray(cobranca?.itens) ? cobranca.itens.filter(i => i.venda_id) : []

    if (cobranca && pecas.length > 1) {
      setAlerta({
        titulo: 'Peça dentro de uma cobrança maior',
        mensagem:
          `Esta peça está numa cobrança com outras ${pecas.length - 1}.<br><br>` +
          'Cancelar aqui derrubaria a cobrança inteira do cliente.<br><br>' +
          '<b>Fale com o gestor</b> para ajustar pela página de Cobranças.',
      })
      return
    }

    setConfirmacao({
      titulo: 'Estornar Venda',
      mensagem: cobranca
        ? 'Deseja ESTORNAR esta venda?<br><br>A cobrança gerada será <b>cancelada</b> e o ' +
          'link de pagamento deixa de valer.<br>A peça volta a ficar editável.'
        : 'Deseja ESTORNAR esta venda?<br><br>Ela voltará a ficar editável.',
      onSim: async () => {
        setConfirmacao(null); setBusy(true, 'Estornando...')
        try {
          if (cobranca) await cancelarCobranca(cobranca.id)
          await estornarVenda(l.id)
          setLinhas(prev => calcSacolas(prev.map(r => r._key === rowKey ? { ...r, isSent: false, status: '' } : r)))

          if (cobranca) {
            // Tira o bloqueio do cliente sem esperar o polling de 60s
            getDadosIniciais(tenantIdRef.current)
              .then(db => { globalDBRef.current = db; setGlobalDB(db) })
              .catch(() => {})
            showToast('Venda estornada e cobrança cancelada.', 'success')
          } else {
            showToast('Venda estornada!', 'success')
          }
        } catch (err) {
          showToast('Erro ao estornar: ' + (err?.message || String(err)), 'error')
        } finally { setBusy(false) }
      },
      onNao: () => setConfirmacao(null),
    })
  }, [])

  // ── COPIAR / EXCLUIR ──
  const handleCopiar = useCallback((rowKey) => {
    const o = linhasRef.current.find(r => r._key === rowKey)
    if (!o) return
    const novoCodigo = config.codigo_automatico ? getProximoCodigo() : o.codigo
    const copia = {
      ...novaLinha(novoCodigo),
      produto: o.produto,
      modelo: o.modelo,
      cor: o.cor,
      marca: o.marca,
      tamanho: o.tamanho,
      preco: o.preco,
      preco_promocional: o.preco_promocional,
      genero: o.genero,
      condicao: o.condicao,
      custo: o.custo
    }

    // ✅ Procura linha vazia para preencher
    const linhaVaziaIdx = linhasRef.current.findIndex(l =>
      !l.deleted &&
      !l.isSent &&
      !l.produto?.trim() &&
      !l.cliente_nome?.trim() &&
      !l.codigo?.toString().trim()
    )

    if (linhaVaziaIdx >= 0) {
      // ✅ Preencher linha vazia existente
      setLinhas(prev => prev.map((l, idx) =>
        idx === linhaVaziaIdx ? { ...l, ...copia, _key: l._key } : l
      ))
    } else {
      // ✅ Criar nova linha no topo
      setLinhas(prev => [copia, ...prev])
    }

    salvarAgora()
  }, [salvarAgora, config.codigo_automatico, getProximoCodigo])

  const handleExcluir = useCallback((rowKey) => {
    setConfirmacao({
      titulo: '🗑️ Excluir Linha',
      mensagem: 'Deseja realmente EXCLUIR esta linha?',
      onSim: () => {
        setConfirmacao(null)

        // O estoque volta pelo banco: o trigger trg_vendas_estoque_delete
        // devolve a peça quando a linha é apagada, inclusive a que foi
        // digitada à mão (que nunca passou por aqui).

        setLinhas(prev => calcSacolas(prev.map(r => r._key === rowKey ? { ...r, deleted: true, cliente_nome: '', sacolinha: null } : r)))
        salvarAgora()
      },
      onNao: () => setConfirmacao(null),
    })
  }, [salvarAgora, linhas])

  // ── MODAL EDIÇÃO ──
  const salvarDiretoDoModal = useCallback(async (key, campos) => {
    const linha = linhas.find(l => l._key === key)
    if (!linha || !linha.id) {
      showToast('Linha não encontrada ou sem ID', 'error')
      return
    }

    setBusy(true, 'Salvando...')
    try {
      // Atualiza no banco
      await updateVendaEnviada(tenantId, {
        ...linha,
        ...campos,
        sacolinha: campos.sacola,
        data_live: campos.data_live,
        live_nome: campos.live_nome
      })

      // Atualiza na interface
      setLinhas(prev => prev.map(l => {
        if (l._key !== key) return l
        return {
          ...l,
          ...campos,
          sacolinha: campos.sacola,
          data_live: campos.data_live,
          live_nome: campos.live_nome
        }
      }))

      setModalEdicaoKey(null)
      showToast('Venda salva com sucesso!', 'success')
    } catch (err) {
      showToast('Erro ao salvar: ' + err.message, 'error')
    } finally {
      setBusy(false)
    }
  }, [linhas, tenantId])

  const confirmarEdicao = useCallback((key, campos) => {
    setLinhas(prev => {
      return calcSacolas(prev.map(l => {
        if (l._key !== key) return l
        const clienteMudou = l.cliente_nome !== campos.cliente_nome
        return {
          ...l,
          ...campos,
          liberado: clienteMudou ? false : campos.liberado,
          sacolinha: clienteMudou ? null : l.sacolinha
        }
      }))
    })
    salvarAgora(); setModalEdicaoKey(null)
  }, [salvarAgora])

  // ── FINALIZAR LIVE ──
  const iniciarFinalizacao = useCallback(async () => {
    if (busy) return

    // Valida se DATA está preenchida (obrigatório)
    if (!dataLive) {
      showToast('⚠️ Preencha o campo DATA antes de salvar!', 'error')
      return
    }

    // Valida se Live está preenchida (obrigatório)
    if (!liveNome?.trim()) {
      showToast('⚠️ Preencha o campo LIVE antes de salvar!', 'error')
      return
    }

    // ✅ VALIDA PREÇOS ZERADOS - só ao clicar Salvar
    const linhasComPrecoZerado = linhasRef.current.filter(l =>
      !l.deleted &&
      l.produto?.trim() &&
      (parseMoney(l.preco) === 0 || parseMoney(l.preco) === null) &&
      (parseMoney(l.custo) === 0 || parseMoney(l.custo) === null)
    )

    if (linhasComPrecoZerado.length > 0) {
      const primeiraLinha = linhasComPrecoZerado[0]
      const produtoNome = [primeiraLinha.produto, primeiraLinha.modelo, primeiraLinha.cor].filter(Boolean).join(' ')
      const codigo = primeiraLinha.codigo || 'sem código'

      // MOVE a linha para o TOPO da tabela
      setLinhas(prev => {
        const outras = prev.filter(l => l._key !== primeiraLinha._key)
        return [primeiraLinha, ...outras]
      })

      showToast(`❌ Preço R$ 0,00 não permitido! Cód: ${codigo} | ${produtoNome}`, 'error', 6000)

      // Foca, destaca e faz scroll para o topo
      setTimeout(() => {
        const linhaElement = document.querySelector(`tr[data-key="${primeiraLinha._key}"]`)
        if (linhaElement) {
          // Destaca a linha com animação
          linhaElement.style.background = 'rgba(239, 68, 68, 0.2)'
          linhaElement.style.transition = 'background 0.3s'

          setTimeout(() => {
            linhaElement.style.background = ''
          }, 3000)

          // Foca no campo de preço
          const precoInput = linhaElement.querySelector('.col-preco input')
          if (precoInput) {
            precoInput.focus()
            precoInput.select()
          }

          // Scroll para o topo
          scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
        }
      }, 150)

      return
    }

    const linhasComCliente = linhasRef.current.filter(l => !l.deleted && l.cliente_nome?.trim())
    const todasJaEnviadas  = linhasComCliente.length > 0 && linhasComCliente.every(l => l.isSent)

    // Todos os pedidos já foram enviados individualmente — só limpa a mesa
    if (todasJaEnviadas) {
      setConfirmacao({
        titulo: 'Limpar Mesa?',
        mensagem: `Todos os ${linhasComCliente.length} pedido(s) já foram enviados individualmente.<br><br>Deseja limpar a mesa para a próxima live?`,
        onSim: async () => {
          setConfirmacao(null)
          try {
            // As peças do aviãozinho estão em 'cobranca'; fechar a live é o que as
            // libera para expedição e sacolinha
            await fecharLive(tenantId, dataLive, liveNome)
          } catch (err) {
            showToast('Erro ao fechar a live: ' + (err?.message || String(err)), 'error')
            return
          }
          setLinhas([])
          setHasUnsaved(false)
          setTabelaMsg('Mesa limpa. Clique em + Novo para adicionar produtos.')
          showToast('Live fechada e mesa limpa!', 'success')
        },
        onNao: () => setConfirmacao(null),
      })
      return
    }

    // NOVO: Marca itens com cliente + data da live como "Vendido" automaticamente
    setBusy(true, 'Salvando...')

    // Cancela o auto-save pendente: ele salvaria o estado antigo em paralelo e duplicaria as linhas
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)

    try {
      const fechaVenda = l => !l.deleted && !!l.cliente_nome?.trim() && !!dataLive

      const linhasAtualizadas = linhasRef.current.map(l => {
        // Só define Vendido quando não há status — preserva ENVIADO, Comprar, Separado e Pendente
        if (fechaVenda(l) && !(l.status || '').trim()) {
          return { ...l, status: 'Vendido' }
        }
        return l
      })

      // Salva as vendas com os status atualizados
      const res = await salvarVendas(tenantId, linhasAtualizadas, {
        data_live: dataLive, live_nome: liveNome, etapa: 'fechada',
      })

      // Promove o que salvarVendas ignorou (peças já enviadas pelo aviãozinho)
      await fecharLive(tenantId, dataLive, liveNome)

      // Remove da tela tudo que foi fechado, qualquer que seja o status
      const comIds = aplicarNovosIds(res.novosIds)(linhasAtualizadas)
      const itensVendidos = comIds.filter(fechaVenda).length
      const linhasRestantes = comIds.filter(l => !fechaVenda(l))

      setLinhas(linhasRestantes)
      setHasUnsaved(false)

      // 🧹 LIMPA localStorage - dados foram salvos no banco!
      localStorage.removeItem(`sc_vendas_${tenantId}`)
      localStorage.removeItem(`sc_vendas_backup_${tenantId}`)
      limparBackupRemoto(tenantId)
      backupEncontradoRef.current = null

      if (itensVendidos > 0) {
        showToast(`✅ ${itensVendidos} item(ns) marcado(s) como Vendido e removido(s) da tela!`, 'success')
      } else {
        showToast('Vendas salvas!', 'success')
      }
    } catch (err) {
      console.error('Erro ao salvar vendas:', err)
      const msg = err?.message || String(err) || 'Tente novamente.'
      setAlerta({ titulo: 'Erro', mensagem: `Erro ao salvar vendas. ${msg}` })
    } finally {
      setBusy(false)
    }
  }, [busy, dataLive, liveNome, tenantId])

  // Salvar fecha a live e limpa a mesa — um clique sem querer custava a live
  // inteira, entao exige digitar a palavra antes de liberar o botao.
  const confirmarSalvar = useCallback(() => {
    if (textoConfirmSalvar.trim().toLowerCase() !== 'salvar') return
    setConfirmSalvar(false)
    setTextoConfirmSalvar('')
    iniciarFinalizacao()
  }, [textoConfirmSalvar, iniciarFinalizacao])

  const cancelarSalvar = useCallback(() => {
    setConfirmSalvar(false)
    setTextoConfirmSalvar('')
  }, [])
  // ── Restaurar uma live ja salva ──
  // Salvar fecha a live e limpa a mesa. Quando isso acontece sem querer, ou
  // quando ha algo a acrescentar depois, isto remonta a mesa a partir do banco.
  // E so leitura: as pecas mantem os ids, entao salvar de novo atualiza as
  // existentes em vez de duplicar.
  const abrirRestaurarLive = useCallback(async () => {
    setModalRestaurarLive(true)
    setCarregandoLives(true)
    try {
      const lista = await listarLivesSalvas(tenantId)
      setLivesSalvas(lista)
    } catch (err) {
      console.error('Erro ao listar lives:', err)
      showToast('Nao foi possivel listar as lives', 'error')
    }
    setCarregandoLives(false)
  }, [tenantId, showToast])

  const restaurarLive = useCallback(async (item) => {
    try {
      const rows = await getLiveParaRestaurar(tenantId, item.dataLive, item.liveNome)
      if (!rows.length) {
        showToast('Essa live nao tem pecas', 'error')
        return
      }
      // Impede o reset do cache de sacolinhas disparado pela troca de data/live:
      // as sacolas ja vem gravadas nas linhas e devem ser mantidas como estavam.
      isRecoveringBackupRef.current = true
      setDataLive(item.dataLive)
      setLiveNome(item.liveNome)
      setLinhas(rows.map(mapRow))
      setModalRestaurarLive(false)
      setTabelaMsg('')
      showToast('Live ' + item.liveNome + ' restaurada com ' + rows.length + ' peca(s)', 'success')
    } catch (err) {
      console.error('Erro ao restaurar live:', err)
      showToast('Erro ao restaurar a live', 'error')
    }
  }, [tenantId, showToast])



  // ── SINCRONIZAR (Atualizar bloqueios de clientes) ──
  const sincronizar = useCallback(async () => {
    if (busy) return
    setBusy(true, 'Sincronizando...')
    try {
      const db = await getDadosIniciais(tenantId)
      globalDBRef.current = db
      setGlobalDB(db)
      showToast('✅ Clientes bloqueados atualizados!', 'success')
    } catch (err) {
      console.error('Erro ao sincronizar:', err)
      showToast('Erro ao sincronizar. Tente novamente.', 'error')
    } finally {
      setBusy(false)
    }
  }, [busy, tenantId])

  // ── BUSCAR PRODUTOS DISPONÍVEIS ──
  const buscarProdutosDisponiveis = useCallback(async () => {
    if (busy) return
    setBusy(true, 'Buscando produtos...')
    try {
      // Busca produtos não vendidos dos últimos 60 dias
      const dataInicio = new Date()
      dataInicio.setDate(dataInicio.getDate() - 60)
      const dataInicioISO = dataInicio.toISOString()

      const { data, error } = await supabase
        .from('vendas')
        .select('produto, modelo, cor, marca, tamanho, preco, codigo')
        .eq('tenant_id', tenantId)
        .gte('created_at', dataInicioISO)
        .or('cliente_nome.is.null,cliente_nome.eq.') // Produtos sem cliente
        .is('data_live', null) // ✅ NÃO traz produtos que já estão em vendas (data_live preenchida)
        .order('created_at', { ascending: false })
        .limit(500)

      console.log('✅ DEBUG - Produtos COM filtro data_live:', data?.length || 0)

      if (error) throw error

      // ✅ Remove duplicatas E conta quantos registros de cada produto existem
      const produtosUnicos = []
      const chaves = new Map() // Map para armazenar chave → { produto, count }

      data?.forEach(p => {
        const chave = `${p.produto}|${p.modelo}|${p.cor}|${p.marca}|${p.tamanho}`.toLowerCase()

        if (chaves.has(chave)) {
          // Já existe, incrementa contador
          const item = chaves.get(chave)
          item.count++
        } else if (p.produto?.trim()) {
          // Primeiro registro deste produto
          const item = { ...p, count: 1 }
          chaves.set(chave, item)
          produtosUnicos.push(item)
        }
      })

      console.log('📦 Produtos únicos com contador:', produtosUnicos.map(p => `${p.produto} (${p.count}x)`))

      setProdutosDisponiveis(produtosUnicos)
      setShowModalBuscarProduto(true)
      showToast(`${produtosUnicos.length} produtos encontrados`, 'success')
    } catch (err) {
      console.error('Erro ao buscar produtos:', err)
      showToast('Erro ao buscar produtos. Tente novamente.', 'error')
    } finally {
      setBusy(false)
    }
  }, [busy, tenantId])

  // ── IMPORTAR PRODUTO SELECIONADO ──
  const importarProduto = useCallback(async (produto) => {
    // Gera código novo se automático estiver ativado, senão copia o código antigo
    const novoCodigo = config.codigo_automatico ? getProximoCodigo() : (produto.codigo || '')

    // Dados do produto para preencher
    const dadosProduto = {
      produto: produto.produto || '',
      modelo: produto.modelo || '',
      cor: produto.cor || '',
      marca: produto.marca || '',
      tamanho: produto.tamanho || '',
      preco: formatMoney(produto.preco) || '',
      codigo: novoCodigo,
      data_live: dataLiveRef.current || '',
      live_nome: liveNomeRef.current || '',
    }

    // ✅ ESTRATÉGIA: Primeiro tenta preencher linha vazia, senão cria nova no topo
    setLinhas(prev => {
      // 1. Busca primeira linha vazia (sem produto)
      const indexVazia = prev.findIndex(linha =>
        !linha.produto?.trim() &&
        !linha.isNew === false // Não é linha já salva
      )

      if (indexVazia !== -1) {
        // ✅ Encontrou linha vazia - preenche ela
        console.log(`📝 Preenchendo linha vazia no índice ${indexVazia}`)
        const novaLista = [...prev]
        novaLista[indexVazia] = {
          ...novaLista[indexVazia],
          ...dadosProduto,
        }
        return novaLista
      } else {
        // ❌ Não tem linha vazia - cria nova no TOPO
        console.log('➕ Criando nova linha no topo')
        const novaLinhaComProduto = {
          ...novaLinha(novoCodigo),
          ...dadosProduto,
          cliente_nome: '',
          sacolinha: null,
        }
        return [novaLinhaComProduto, ...prev]
      }
    })
    setHasUnsaved(true)

    // ✅ DELETA 1 REGISTRO do banco (a peça foi usada)
    try {
      console.log('🔍 Buscando registro para deletar:', {
        produto: produto.produto,
        modelo: produto.modelo,
        cor: produto.cor,
        marca: produto.marca,
        tamanho: produto.tamanho
      })

      // Busca o ID do primeiro registro que corresponde
      const { data: registros, error: erroConsulta } = await supabase
        .from('vendas')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('produto', produto.produto || '')
        .eq('modelo', produto.modelo || '')
        .eq('cor', produto.cor || '')
        .eq('marca', produto.marca || '')
        .eq('tamanho', produto.tamanho || '')
        .or('cliente_nome.is.null,cliente_nome.eq.')
        .limit(1)

      if (erroConsulta) {
        console.error('❌ Erro ao buscar registro:', erroConsulta)
        throw erroConsulta
      }

      console.log('📊 Registros encontrados:', registros)

      if (registros && registros.length > 0) {
        // Deleta apenas esse registro específico
        const { error: erroDelete } = await supabase
          .from('vendas')
          .delete()
          .eq('id', registros[0].id)

        if (erroDelete) {
          console.error('❌ Erro ao deletar:', erroDelete)
          throw erroDelete
        }

        console.log('✅ Registro deletado do banco! ID:', registros[0].id)
      } else {
        console.warn('⚠️ Nenhum registro encontrado para deletar')
      }

      // ✅ Decrementa contador ou remove da lista
      setProdutosDisponiveis(prev => {
        const index = prev.findIndex(p =>
          p.produto === produto.produto &&
          p.modelo === produto.modelo &&
          p.cor === produto.cor &&
          p.marca === produto.marca &&
          p.tamanho === produto.tamanho
        )

        if (index !== -1) {
          const novo = [...prev]
          const item = novo[index]

          console.log(`📦 Produto "${item.produto}" - Qtd ANTES: ${item.count || 1}`)

          if (item.count > 1) {
            // Decrementa contador
            novo[index] = { ...item, count: item.count - 1 }
            console.log(`➖ Decrementou para: ${novo[index].count}`)
          } else {
            // Remove da lista (era o último)
            novo.splice(index, 1)
            console.log('🗑️ Era o último, removido da lista')
          }

          console.log(`📋 Lista: ${prev.length} → ${novo.length} itens`)
          return novo
        }

        console.log('⚠️ Produto não encontrado na lista do modal')
        return prev
      })
    } catch (err) {
      console.error('❌ Erro GERAL ao deletar registro:', err)
      showToast('⚠️ Produto importado, mas não foi removido do banco', 'warning')
    }

    setShowModalBuscarProduto(false)
    showToast('✅ Produto importado! Preencha o cliente.', 'success')
  }, [config.codigo_automatico, tenantId])

  // ── EXCLUIR PRODUTO DO BANCO ──
  const excluirProduto = useCallback((produto) => {
    // Abre modal de confirmação
    setProdutoParaExcluir(produto)
  }, [])

  const confirmarExclusaoProduto = useCallback(async () => {
    if (!produtoParaExcluir) return

    setBusy(true, 'Excluindo...')
    try {
      const produto = produtoParaExcluir
      // Deleta todos os registros deste produto que não têm cliente
      const { error } = await supabase
        .from('vendas')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('produto', produto.produto || '')
        .eq('modelo', produto.modelo || '')
        .eq('cor', produto.cor || '')
        .eq('marca', produto.marca || '')
        .eq('tamanho', produto.tamanho || '')
        .or('cliente_nome.is.null,cliente_nome.eq.')

      if (error) throw error

      // Remove da lista do modal
      setProdutosDisponiveis(prev => prev.filter(p =>
        !(p.produto === produto.produto &&
          p.modelo === produto.modelo &&
          p.cor === produto.cor &&
          p.marca === produto.marca &&
          p.tamanho === produto.tamanho)
      ))

      showToast('✅ Produto excluído do banco!', 'success')
    } catch (err) {
      console.error('Erro ao excluir produto:', err)
      showToast('Erro ao excluir produto: ' + (err?.message || String(err)), 'error')
    } finally {
      setBusy(false)
      setProdutoParaExcluir(null)
    }
  }, [tenantId, produtoParaExcluir])

  // ── MULTIPLICAR LINHAS ──
  function multiplicarLinhas() {
    const n = parseInt(qtInput)
    if (!n || n < 2 || n > 99) return
    setLinhas(prev => {
      const novas = []
      prev.forEach(l => {
        if (l.deleted || l.isSent) { novas.push(l); return }
        novas.push(l)
        for (let i = 1; i < n; i++) {
          const novoCodigo = config.codigo_automatico ? getProximoCodigo() : l.codigo
          const nl = novaLinha(novoCodigo)
          novas.push({
            ...nl,
            produto: l.produto, modelo: l.modelo, cor: l.cor, marca: l.marca,
            tamanho: l.tamanho, preco: l.preco, codigo: l.codigo,
            custo: l.custo, qtde: l.qtde, condicao: l.condicao, genero: l.genero,
          })
        }
      })
      return calcSacolas(novas)
    })
    setHasUnsaved(true)
    setModalQt(false)
  }

  // ── HISTÓRICO: código completamente removido ──

  // ── RENDER ──
  const totalFmt = totalInfo.total.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })

  return (
    <AppShell title="Vendas" hideTitle flush>
    <div className="vendas-page" style={{ height:'100%', display:'flex', flexDirection:'column', overflow:'hidden' }}>

      {/* TOP LOADER */}
      {busy && (
        <>
          <div id="topLoader" style={{ display:'block' }}><div className="topLoader-bar" /></div>
          {busyMsg && <div className="topLoader-text">{busyMsg}</div>}
        </>
      )}

      {/* SCROLL TOP */}
      <button id="btnScrollTop" className={scrollTop ? 'show' : ''}
        onClick={() => scrollRef.current?.scrollTo({ top:0, behavior:'smooth' })} title="Topo">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" style={{ width:24, height:24 }}>
          <polyline points="18 15 12 9 6 15"/>
        </svg>
      </button>

      {/* TOOLBAR — MODO LIVE */}
      {modo === 'live' && (
        <div className="no-print">
          <div className="toolbar">
            <div className="field">
              <label>Data</label>
              <input type="date" value={dataLive} onChange={e => setDataLive(e.target.value)}
                onClick={e => { try { e.target.showPicker() } catch {} }} />
            </div>
            <div className="field">
              <label>Live</label>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <AutocompleteInput value={liveNome} onChange={setLiveNome}
                  list={globalDB.lives} placeholder="Buscar Live..." showOnFocus />
                <button
                  className="btn-acao btn-ghost"
                  onClick={() => { setNovaLiveNome(''); setShowModalLive(true) }}
                  style={{ minWidth: 32, height: 32, padding: 0, fontSize: 18, flexShrink: 0 }}
                  title="Cadastrar nova Live"
                >+</button>
              </div>
            </div>
            <div className="total-container">
              <label style={{ fontSize:11, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.4px', color:'var(--muted)' }}>Total Vendido</label>
              <div className="total-valor">
                {totalFmt}{' '}
                <span style={{ fontSize:13, color:'var(--muted)', fontWeight:600 }}>({totalInfo.qtd} unid.)</span>
              </div>
            </div>
            <div className="actions">
              <button className="btn-acao btn-ghost" onClick={() => setShowSettings(true)}
                style={{ minWidth:36, padding:'0 8px' }} title="Configurações de colunas">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
              </button>
              <button className="btn-acao btn-ghost" onClick={sincronizar} disabled={busy}
                style={{ minWidth:36, padding:'0 8px' }} title="Sincronizar (Atualizar bloqueios de clientes)">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/>
                </svg>
              </button>
              <button className="btn-acao btn-ghost" onClick={abrirRestaurarLive} disabled={busy}
                style={{ minWidth:36, padding:'0 8px' }} title="Restaurar uma live ja salva">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>
                </svg>
              </button>
              {ehAdmin && (
                <button className="btn-acao btn-ghost" onClick={abrirBackupsDaLoja} disabled={busy}
                  style={{ minWidth:36, padding:'0 8px' }} title="Backups de live dos vendedores">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>
                  </svg>
                </button>
              )}
              <button className="btn-acao btn-ghost" onClick={() => setShowModalCadastro(true)} disabled={busy}>+ Cadastro</button>
              <button className="btn-acao btn-ghost" onClick={novo} disabled={busy}>+ Novo</button>

              {/* INDICADOR DE STATUS */}
              {!liveNome?.trim() && (
                <div style={{ padding:'7px 10px', background:'rgba(245,158,11,.1)', border:'1px solid rgba(245,158,11,.3)', borderRadius:6, color:'#f59e0b', fontSize:12, fontWeight:600, display:'flex', alignItems:'center', gap:5, whiteSpace:'nowrap' }}>
                  ⚠️ Selecione a LIVE para começar
                </div>
              )}

              <div className="save-group">
                <button className="btn-acao btn-blue" onClick={() => { setTextoConfirmSalvar(''); setConfirmSalvar(true) }} disabled={busy}>Salvar</button>
              </div>
            </div>
          </div>
          <div className="filter-header-bar">
            <div className="filtro-vendas">
              <input
                type="text"
                value={filtro}
                onChange={e => setFiltro(e.target.value)}
                placeholder="Vendas: Buscar (Ex: camiseta, verde, zara)"
              />
            </div>
            <div className="filtro-produtos">
              <input
                type="text"
                value={filtroProduto}
                onChange={handleFiltroProdutoChange}
                onKeyDown={handleFiltroProdutoKeyDown}
                onBlur={() => {
                  // Aguarda 200ms para permitir clique na lista antes de fechar
                  setTimeout(() => {
                    setProdutosSugestoes([])
                    setFiltroProduto('')
                  }, 200)
                }}
                placeholder="Produtos: Buscar no catálogo (Enter para adicionar)"
              />
              {produtosSugestoes.length > 0 && (
                <ul className="autocomplete-list">
                  {produtosSugestoes.map((p, idx) => (
                    <li
                      key={p.id}
                      className={idx === produtoSelIdx ? 'active' : ''}
                      onMouseEnter={() => setProdutoSelIdx(idx)}
                      onClick={() => adicionarProdutoNaVenda(p)}
                    >
                      {p.codigo} - {p.produto} - {p.modelo} - {p.cor} - {p.marca} {p.tamanho && `(${p.tamanho})`} - R$ {p.preco} - Qtd: {p.quantidade}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {/* preventDefault no mousedown evita que o input perca o foco e feche a lista */}
            <label
              onMouseDown={e => e.preventDefault()}
              style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#888', fontSize: 13, whiteSpace: 'nowrap' }}
            >
              <input
                type="checkbox"
                className="switch-sm"
                checked={incluirSemEstoque}
                onChange={e => setIncluirSemEstoque(e.target.checked)}
              />
              Sem estoque
            </label>
          </div>
        </div>
      )}

      {/* TABELA — MODO LIVE */}
      {modo === 'live' && (
        <div id="tabela-container">
          <div className="table-responsive" ref={scrollRef}
            onScroll={e => setScrollTop(e.target.scrollTop > 150)}>
            {!pronto || linhas.filter(l => {
              if (l.deleted || !passaFiltro(l, filtro)) return false
              return true
            }).length === 0 ? (
              <div id="tabela-msg">{tabelaMsg}</div>
            ) : null}
            {pronto && linhas.filter(l => {
              if (l.deleted || !passaFiltro(l, filtro)) return false
              return true
            }).length > 0 && (
              <table id="tabela">
                <thead>
                  <tr>
                    <th className="col-sacola">Sacola</th>
                    <th className="col-produto">Produto</th>
                    <th className="col-modelo">Modelo</th>
                    {colsConfig.genero   && <th className="col-genero">Gênero</th>}
                    <th className="col-cor">Cor</th><th>Marca</th>
                    <th className="col-tam">Tam.</th>
                    {colsConfig.descricao && <th className="col-descricao">Descrição</th>}
                    {colsConfig.condicao && <th className="col-tam">Cond.</th>}
                    {colsConfig.custo    && <th className="col-preco">Custo</th>}
                    <th className="col-preco">Preço</th>
                    {colsConfig.preco_promocional && <th className="col-promo" style={{ color: 'var(--yellow)' }}>Promo</th>}
                    <th className="col-cod">Cód.</th>
                    <th className="col-cliente">Cliente</th>
                    <th className="col-acoes">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l, idx) => {
                    // Filtra deletados e pelo filtro de busca (filtro de status só ao clicar em Buscar)
                    if (l.deleted || !passaFiltro(l, filtro)) return null
                    return (
                      <TabelaRow key={l._key}
                        linha={l} listas={listas} tenantId={tenantId}
                        notas={notas}
                        cols={colsConfig}
                        config={config}
                        podeEditarEnviadas={permissoes.pode_editar_enviadas}
                        podeEstornar={permissoes.pode_estornar}
                        onFieldChange={handleFieldChange}
                        onClienteBlur={handleClienteBlur}
                        onClienteSelect={handleClienteSelect}
                        onIsBlocked={handleIsBlocked}
                        onEnterNoCliente={handleEnterNoCliente}
                        onAbrirModal={() => setModalEdicaoKey(l._key)}
                        onAbrirFila={() => setModalFilaKey(l._key)}
                        onEnviar={handleEnviar}
                        onCobrar={handleCobrar}
                        podeCobrar={permissoes.pode_cobrar}
                        onEstornar={handleEstornar}
                        onCopiar={handleCopiar}
                        onExcluir={handleExcluir}
                        onPrecoBlur={verificarPrecoBaixo}
                      />
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* MODAIS */}
      {modalFilaKey !== null && (
        <ModalFila
          linha={linhas.find(l => l._key === modalFilaKey)}
          clientes={listas.clientes}
          onSalvar={(res) => {
            if (res.trocarCliente) {
              trocarClienteFila(modalFilaKey, res.trocarCliente)
              salvarFila(modalFilaKey,
                res.numFila === 1 ? '' : res.fila1,
                res.numFila === 2 ? '' : res.fila2,
                res.numFila === 3 ? '' : res.fila3)
            } else {
              salvarFila(modalFilaKey, res.fila1, res.fila2, res.fila3)
            }
          }}
          onFechar={() => setModalFilaKey(null)}
        />
      )}
      {modalEdicaoKey !== null && (() => {
        const linhaModal = linhas.find(l => l._key === modalEdicaoKey)
        const podeSalvarDireto = linhaModal?.isSent && permissoes.pode_editar_enviadas
        return (
          <ModalEdicao
            linha={linhaModal}
            listas={listas}
            onConfirmar={(campos) => confirmarEdicao(modalEdicaoKey, campos)}
            onFechar={() => setModalEdicaoKey(null)}
            podeSalvarDireto={podeSalvarDireto}
            onSalvarDireto={(campos) => salvarDiretoDoModal(modalEdicaoKey, campos)}
          />
        )
      })()}
      {showModalCadastro && (
        <ModalCadastro
          listas={listas}
          onSalvar={async (tipo, val, wpp) => {
            try {
              console.log('💾 Salvando novo cadastro:', { tipo, val, wpp })
              await salvarNovoCadastro(tenantId, tipo, val, wpp)

              console.log('⏳ Aguardando 500ms para propagação no banco...')
              await new Promise(resolve => setTimeout(resolve, 500))

              console.log('🔄 Recarregando listas...')
              const novasListas = await getListas(tenantId)
              setListas(novasListas)

              showToast('✅ Cadastro realizado!', 'success')
              setShowModalCadastro(false)
            } catch (err) {
              showToast(err?.message || 'Erro ao cadastrar.', 'error')
              throw err
            }
          }}
          onAtualizar={async (tipo, nomeAntigo, nomeNovo, wpp) => {
            try {
              console.log('🔄 Atualizando cadastro:', { tipo, nomeAntigo, nomeNovo, wpp })
              await atualizarCadastro(tenantId, tipo, nomeAntigo, nomeNovo, wpp)

              console.log('⏳ Aguardando 500ms para propagação no banco...')
              await new Promise(resolve => setTimeout(resolve, 500))

              console.log('🔄 Recarregando listas...')
              const novasListas = await getListas(tenantId)
              setListas(novasListas)

              showToast('✅ Cadastro atualizado!', 'success')
              setShowModalCadastro(false)
            } catch (err) {
              showToast(err?.message || 'Erro ao atualizar.', 'error')
              throw err
            }
          }}
          onExcluir={async (tipo, nome) => {
            try {
              console.log('🗑️ Excluindo cadastro:', { tipo, nome })
              await excluirCadastro(tenantId, tipo, nome)

              console.log('⏳ Aguardando 500ms para propagação no banco...')
              await new Promise(resolve => setTimeout(resolve, 500))

              console.log('🔄 Recarregando listas...')
              const novasListas = await getListas(tenantId)
              setListas(novasListas)

              showToast('✅ Cadastro excluído!', 'success')
              setShowModalCadastro(false)
            } catch (err) {
              showToast(err?.message || 'Erro ao excluir.', 'error')
              throw err
            }
          }}
          onFechar={() => setShowModalCadastro(false)}
        />
      )}

      {/* MODAL BUSCAR PRODUTO */}
      {showModalBuscarProduto && (
        <ModalBuscarProduto
          produtos={produtosDisponiveis}
          onSelecionar={importarProduto}
          onExcluir={excluirProduto}
          onFechar={() => setShowModalBuscarProduto(false)}
        />
      )}

      {/* MODAL NOVA LIVE */}
      {showModalLive && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={() => setShowModalLive(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--card-bg)', borderRadius: 12, padding: 24, maxWidth: 400, width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ margin: '0 0 16px', fontSize: 18, color: 'var(--text-header)' }}>📺 Nova Live</h3>
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: 'block', fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>Nome da Live</label>
              <input
                type="text"
                value={novaLiveNome}
                onChange={e => setNovaLiveNome(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && novaLiveNome.trim() && !salvandoLive) {
                    salvarLive()
                  }
                }}
                placeholder="Ex: Live de Natal 2026"
                autoFocus
                disabled={salvandoLive}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: 'var(--input-bg)',
                  border: '1px solid var(--border-light)',
                  borderRadius: 6,
                  color: 'var(--text-body)',
                  fontSize: 14
                }}
              />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={() => setShowModalLive(false)}
                disabled={salvandoLive}
                style={{
                  flex: 1,
                  padding: '12px 24px',
                  background: 'transparent',
                  border: '1px solid var(--border-light)',
                  borderRadius: 8,
                  color: 'var(--muted)',
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Cancelar
              </button>
              <button
                onClick={salvarLive}
                disabled={!novaLiveNome.trim() || salvandoLive}
                style={{
                  flex: 1,
                  padding: '12px 24px',
                  background: novaLiveNome.trim() && !salvandoLive ? 'var(--green)' : 'var(--muted)',
                  border: 'none',
                  borderRadius: 8,
                  color: '#171717',
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: novaLiveNome.trim() && !salvandoLive ? 'pointer' : 'not-allowed'
                }}
              >
                {salvandoLive ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {alerta      && <ModalAlerta      titulo={alerta.titulo}      mensagem={alerta.mensagem}      onFechar={() => setAlerta(null)} />}
      {confirmacao && <ModalConfirmacao titulo={confirmacao.titulo} mensagem={confirmacao.mensagem} onSim={confirmacao.onSim} onNao={confirmacao.onNao} hideConfirm={confirmacao.hideConfirm} />}

      {/* MODAL AVISO PREÇO BAIXO */}
      {avisoPreco && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'var(--card-bg)', borderRadius: 10, padding: '16px 20px', maxWidth: 400, width: '100%', maxHeight: '90vh', overflow: 'auto', border: '2px solid var(--yellow)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 18, color: 'var(--yellow)', display: 'flex', alignItems: 'center', gap: 6 }}>
              ⚠️ Preço Muito Baixo
            </h3>
            <div style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--text-body)', lineHeight: 1.5 }}>
              <p style={{ margin: '0 0 10px', fontSize: 13 }}>
                O <strong style={{ color: 'var(--yellow)' }}>{avisoPreco.nomeCampo}</strong> está menor que <strong>R$ 1,00</strong>
              </p>
              <div style={{ background: 'rgba(251, 188, 4, 0.1)', padding: 10, borderRadius: 6, marginBottom: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 3 }}>Produto:</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-header)' }}>{avisoPreco.produto}</div>
              </div>
              <div style={{ background: 'rgba(239, 68, 68, 0.1)', padding: 10, borderRadius: 6, border: '1px solid rgba(239, 68, 68, 0.3)' }}>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 3 }}>{avisoPreco.nomeCampo}:</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--red)' }}>R$ {avisoPreco.valor}</div>
              </div>
              <p style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--muted)' }}>
                Foi <strong style={{ color: 'var(--yellow)' }}>erro de digitação</strong>?
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => {
                  const campo = avisoPreco.campo
                  const key = avisoPreco.key

                  // Limpa o campo para o usuário corrigir
                  setLinhas(prev => prev.map(l =>
                    l._key === key ? { ...l, [campo]: '' } : l
                  ))
                  setAvisoPreco(null)

                  // Foca no campo para corrigir
                  setTimeout(() => {
                    const tr = document.querySelector(`tr[data-key="${key}"]`)
                    if (tr) {
                      // Se for preço promocional, pega todos inputs de preço e seleciona o último (promocional)
                      // Se for preço normal, pega o primeiro
                      const inputs = tr.querySelectorAll('.col-preco input')
                      const input = campo === 'preco_promocional' ? inputs[inputs.length - 1] : inputs[0]
                      input?.focus()
                      input?.select()
                    }
                  }, 100)
                }}
                style={{ flex: 1, padding: 10, background: 'var(--red)', color: '#fff', border: 'none', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
              >
                Foi Erro
              </button>
              <button
                onClick={() => setAvisoPreco(null)}
                style={{ flex: 1, padding: 10, background: 'var(--green)', color: '#000', border: 'none', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
              >
                Está Correto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CONFIRMAÇÃO EXCLUIR PRODUTO */}
      {produtoParaExcluir && (
        <ModalConfirmacao
          titulo="🗑️ Excluir Produto"
          mensagem={`Deseja realmente excluir este produto do banco?<br><br><b>${produtoParaExcluir.produto || ''} ${produtoParaExcluir.modelo || ''} ${produtoParaExcluir.cor || ''}</b><br><br>Isso vai deletar <b>TODOS</b> os registros deste produto que não têm cliente.`}
          onSim={confirmarExclusaoProduto}
          onNao={() => setProdutoParaExcluir(null)}
        />
      )}

      {/* MODAL ERRO CLIENTE NÃO CADASTRADO */}
      {modalClienteErro && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: 'var(--card-bg)', borderRadius: 12, padding: 24, maxWidth: 400, width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ margin: '0 0 16px', fontSize: 18, color: 'var(--red)' }}>❌ Cliente Não Cadastrado</h3>
            <p style={{ margin: '0 0 20px', fontSize: 14, color: 'var(--text-body)', lineHeight: 1.5 }}>
              O cliente <strong>"{modalClienteErro.nome}"</strong> não está cadastrado no sistema.
              <br /><br />
              Use o botão <strong>+Cadastro</strong> para adicionar este cliente.
            </p>
            <button
              onClick={confirmarClienteErro}
              style={{
                width: '100%',
                padding: '12px 24px',
                background: 'var(--blue)',
                border: 'none',
                borderRadius: 8,
                color: '#fff',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* MODAL CONFIGURAÇÕES DE COLUNAS */}
      {showSettings && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.55)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={() => setShowSettings(false)}>
          <div className="lista-opcoes sem-scrollbar" onClick={e => e.stopPropagation()} style={{ background:'#1a2232', border:'1px solid rgba(255,255,255,.12)', borderRadius:12, padding:'20px 24px', width:320, boxShadow:'0 12px 40px rgba(0,0,0,.6)', maxHeight:'calc(100vh - 40px)', overflowY:'auto' }}>
            <div style={{ fontSize:16, fontWeight:800, color:'#e6edf3', marginBottom:18 }}>⚙ Colunas Opcionais</div>
            {[
              { key:'custo',    label:'Coluna Custo' },
              { key:'preco_promocional', label:'🎁 Coluna Preço Promocional' },
              { key:'condicao', label:'Coluna Novo / Usado' },
              { key:'genero',   label:'Coluna Masc. / Fem. / Unissex' },
              { key:'descricao', label:'Coluna Descrição' },
            ].map(({ key, label }) => (
              <label key={key}>
                <input type="checkbox" checked={!!colsConfig[key]}
                  onChange={e => setColsConfig(p => ({ ...p, [key]: e.target.checked }))} />
                {label}
              </label>
            ))}
            <button onClick={() => setShowSettings(false)}
              style={{ marginTop:18, width:'100%', padding:'9px 0', background:'rgba(255,255,255,.07)', border:'1px solid rgba(255,255,255,.12)', borderRadius:7, color:'#e6edf3', fontWeight:700, fontSize:14, cursor:'pointer' }}>
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* MODAL RESTAURAR LIVE SALVA */}
      {modalRestaurarLive && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.8)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}
          onClick={() => setModalRestaurarLive(false)}>
          <div onClick={e => e.stopPropagation()}
            style={{ background:'#1a2232', border:'1px solid rgba(255,255,255,.12)', borderRadius:12, padding:'22px 26px', width:620, maxWidth:'100%', maxHeight:'85vh', overflow:'auto', boxShadow:'0 12px 40px rgba(0,0,0,.6)' }}>
            <div style={{ fontSize:17, fontWeight:800, color:'#e6edf3', marginBottom:6 }}>Restaurar uma live salva</div>
            <div style={{ fontSize:13, color:'#8b949e', marginBottom:16, lineHeight:1.5 }}>
              Traz a live de volta para a mesa para voce continuar de onde parou. As pecas
              mantem o registro que ja tem, entao salvar de novo <strong style={{ color:'#e6edf3' }}>atualiza</strong> em vez de duplicar.
              <div style={{ marginTop:8, color:'#f59e0b' }}>Isso substitui o que estiver aberto na tela agora.</div>
            </div>

            {carregandoLives && (
              <div style={{ padding:'24px 0', textAlign:'center', color:'#8b949e', fontSize:14 }}>Carregando...</div>
            )}

            {!carregandoLives && livesSalvas.length === 0 && (
              <div style={{ padding:'24px 0', textAlign:'center', color:'#8b949e', fontSize:14 }}>Nenhuma live encontrada.</div>
            )}

            {!carregandoLives && livesSalvas.map(item => (
              <div key={item.dataLive + '|' + item.liveNome}
                style={{ display:'flex', alignItems:'center', gap:12, padding:'11px 13px', marginBottom:7, background:'rgba(255,255,255,.04)', border:'1px solid rgba(255,255,255,.08)', borderRadius:8 }}>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:15, fontWeight:700, color:'#e6edf3' }}>
                    {formatarData(item.dataLive)} · Live {item.liveNome}
                  </div>
                  <div style={{ fontSize:13, color:'#8b949e', marginTop:3 }}>
                    {item.pecas} peca(s) · <strong style={{ color:'#81c995' }}>{item.comCliente}</strong> com cliente
                  </div>
                </div>
                <button onClick={() => restaurarLive(item)}
                  style={{ padding:'9px 16px', background:'#1d6f42', border:'1px solid rgba(34,197,94,.3)', borderRadius:7, color:'#fff', fontWeight:700, fontSize:13, cursor:'pointer', whiteSpace:'nowrap' }}>
                  Restaurar
                </button>
              </div>
            ))}

            <button onClick={() => setModalRestaurarLive(false)}
              style={{ width:'100%', marginTop:14, padding:'11px 0', background:'transparent', border:'1px solid rgba(255,255,255,.15)', borderRadius:7, color:'#8b949e', fontWeight:700, fontSize:14, cursor:'pointer' }}>
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* MODAL CONFIRMAR SALVAR (exige digitar a palavra) */}
      {confirmSalvar && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.8)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
          <div style={{ background:'#1a2232', border:'2px solid #f59e0b', borderRadius:12, padding:'22px 26px', maxWidth:460, width:'100%', maxHeight:'85vh', overflow:'auto', boxShadow:'0 12px 40px rgba(0,0,0,.8)' }}>
            <div style={{ fontSize:18, fontWeight:800, color:'#f59e0b', marginBottom:10, display:'flex', alignItems:'center', gap:8 }}>
              <span style={{ fontSize:24 }}>⚠️</span>
              Fechar e salvar a live?
            </div>
            <div style={{ fontSize:14, color:'#c9d1d9', marginBottom:16, lineHeight:1.6 }}>
              Isso encerra a live <strong style={{ color:'#e6edf3' }}>{liveNome || '—'}</strong>
              {dataLive ? <> de <strong style={{ color:'#e6edf3' }}>{formatarData(dataLive)}</strong></> : null}
              {' '}e limpa a mesa.
              <div style={{ marginTop:10, padding:'10px 12px', background:'rgba(245,158,11,.1)', borderRadius:6, fontSize:13 }}>
                <strong style={{ color:'#e6edf3' }}>{totalInfo.qtd}</strong> peça(s) com cliente serao marcadas como vendidas.
              </div>
            </div>
            <label style={{ display:'block', fontSize:13, color:'#8b949e', marginBottom:6 }}>
              Para confirmar, digite <strong style={{ color:'#f59e0b' }}>salvar</strong>:
            </label>
            <input
              autoFocus
              value={textoConfirmSalvar}
              onChange={e => setTextoConfirmSalvar(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && textoConfirmSalvar.trim().toLowerCase() === 'salvar') confirmarSalvar()
                if (e.key === 'Escape') cancelarSalvar()
              }}
              placeholder="salvar"
              style={{ width:'100%', padding:'10px 12px', background:'#3a3a3a', border:'1px solid #4a4a4a', borderRadius:7, color:'#e6edf3', fontSize:15, outline:'none', marginBottom:16 }}
            />
            <div style={{ display:'flex', gap:8 }}>
              <button onClick={cancelarSalvar}
                style={{ flex:1, padding:'11px 0', background:'transparent', border:'1px solid rgba(255,255,255,.2)', borderRadius:7, color:'#8b949e', fontWeight:700, fontSize:14, cursor:'pointer' }}>
                Cancelar
              </button>
              <button onClick={confirmarSalvar}
                disabled={textoConfirmSalvar.trim().toLowerCase() !== 'salvar'}
                style={{
                  flex:2, padding:'11px 0', borderRadius:7, fontWeight:800, fontSize:14,
                  background: textoConfirmSalvar.trim().toLowerCase() === 'salvar' ? '#1d6f42' : 'rgba(255,255,255,.06)',
                  color:      textoConfirmSalvar.trim().toLowerCase() === 'salvar' ? '#fff' : '#6e7681',
                  border:     '1px solid ' + (textoConfirmSalvar.trim().toLowerCase() === 'salvar' ? 'rgba(34,197,94,.3)' : 'rgba(255,255,255,.08)'),
                  cursor:     textoConfirmSalvar.trim().toLowerCase() === 'salvar' ? 'pointer' : 'not-allowed',
                }}>
                Salvar e fechar a live
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL BACKUPS DA LOJA (admin) */}
      {modalBackupsLoja && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.75)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}
          onClick={() => setModalBackupsLoja(false)}>
          <div onClick={e => e.stopPropagation()}
            style={{ background:'#1a2232', border:'1px solid rgba(255,255,255,.12)', borderRadius:12, padding:'24px 28px', width:620, maxWidth:'100%', maxHeight:'85vh', overflow:'auto', boxShadow:'0 12px 40px rgba(0,0,0,.6)' }}>
            <div style={{ fontSize:17, fontWeight:800, color:'#e6edf3', marginBottom:6 }}>Lives em aberto dos vendedores</div>
            <div style={{ fontSize:13, color:'#8b949e', marginBottom:18, lineHeight:1.5 }}>
              O que cada vendedor tem na tela e ainda nao salvou. Carregar traz a live para a sua tela
              e <strong style={{ color:'#f59e0b' }}>substitui o que estiver aberto aqui</strong>.
            </div>

            {carregandoBackupsLoja && (
              <div style={{ padding:'24px 0', textAlign:'center', color:'#8b949e', fontSize:14 }}>Carregando...</div>
            )}

            {!carregandoBackupsLoja && listaBackupsLoja.length === 0 && (
              <div style={{ padding:'24px 0', textAlign:'center', color:'#8b949e', fontSize:14 }}>
                Nenhum vendedor tem live em aberto no momento.
              </div>
            )}

            {!carregandoBackupsLoja && listaBackupsLoja.map(item => (
              <div key={item.usuarioId}
                style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 14px', marginBottom:8, background:'rgba(255,255,255,.04)', border:'1px solid rgba(255,255,255,.08)', borderRadius:8 }}>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:15, fontWeight:700, color:'#e6edf3' }}>{item.usuarioNome}</div>
                  <div style={{ fontSize:13, color:'#8b949e', marginTop:3 }}>
                    Live {item.liveNome || '—'}
                    {item.dataLive ? ' · ' + formatarData(item.dataLive) : ''}
                    {' · '}<strong style={{ color:'#81c995' }}>{item.totalVendas}</strong> com cliente
                    {' de '}{item.totalLinhas} linha(s)
                  </div>
                  <div style={{ fontSize:12, color:'#6e7681', marginTop:2 }}>
                    Salvo em {new Date(item.atualizadoEm).toLocaleString('pt-BR')}
                  </div>
                </div>
                <button onClick={() => carregarBackupDeVendedor(item)}
                  style={{ padding:'9px 16px', background:'#1d6f42', border:'1px solid rgba(34,197,94,.3)', borderRadius:7, color:'#fff', fontWeight:700, fontSize:13, cursor:'pointer', whiteSpace:'nowrap' }}>
                  Carregar
                </button>
              </div>
            ))}

            <button onClick={() => setModalBackupsLoja(false)}
              style={{ width:'100%', marginTop:14, padding:'11px 0', background:'transparent', border:'1px solid rgba(255,255,255,.15)', borderRadius:7, color:'#8b949e', fontWeight:700, fontSize:14, cursor:'pointer' }}>
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* MODAL RECUPERAR BACKUP */}
      {showRecoverModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.7)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
          <div style={{ background:'#1a2232', border:'2px solid #f59e0b', borderRadius:12, padding:'22px 26px', maxWidth:450, width:'100%', maxHeight:'85vh', overflow:'auto', boxShadow:'0 12px 40px rgba(0,0,0,.8)' }}>
            <div style={{ fontSize:20, fontWeight:800, color:'#f59e0b', marginBottom:12, display:'flex', alignItems:'center', gap:10 }}>
              <span style={{ fontSize:28 }}>⚠️</span>
              Dados Não Salvos Encontrados!
            </div>
            <div style={{ fontSize:14, color:'#c9d1d9', marginBottom:20, lineHeight:1.6 }}>
              Encontramos produtos que você digitou anteriormente mas não foram salvos.
              {backupEncontradoRef.current && (
                <div style={{ marginTop:12, padding:12, background:'rgba(245,158,11,.1)', borderRadius:6, fontSize:13 }}>
                  <div><strong>{backupEncontradoRef.current.linhas?.length || 0}</strong> linha(s) · Live <strong>{backupEncontradoRef.current.liveNome || '—'}</strong></div>
                  <div style={{ color:'#8b949e', marginTop:4 }}>
                    Salvo às {new Date(backupEncontradoRef.current.timestamp).toLocaleString('pt-BR')}
                  </div>
                  {backupRemoto && (
                    <div style={{ color:'#f59e0b', marginTop:6, fontWeight:700 }}>
                      ☁️ Recuperado de outro computador
                    </div>
                  )}
                </div>
              )}
              <br/>
              <strong>Deseja recuperar esses dados?</strong>
            </div>
            <div style={{ display:'flex', gap:10 }}>
              <button onClick={descartarBackup}
                style={{ flex:1, padding:'12px 0', background:'transparent', border:'1px solid rgba(255,255,255,.2)', borderRadius:7, color:'#8b949e', fontWeight:700, fontSize:14, cursor:'pointer' }}>
                Descartar
              </button>
              <button onClick={recuperarBackup}
                style={{ flex:2, padding:'12px 0', background:'#1d6f42', border:'1px solid rgba(34,197,94,.3)', borderRadius:7, color:'#fff', fontWeight:800, fontSize:14, cursor:'pointer' }}>
                Recuperar Dados
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL QT — MULTIPLICAR LINHAS */}
      {modalQt && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.55)', zIndex:900, display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={() => setModalQt(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background:'#1a2232', border:'1px solid rgba(255,255,255,.12)', borderRadius:12, padding:'24px 28px', width:300, boxShadow:'0 12px 40px rgba(0,0,0,.6)' }}>
            <div style={{ fontSize:16, fontWeight:800, color:'#e6edf3', marginBottom:8 }}>QT — Multiplicar Linhas</div>
            <div style={{ fontSize:13, color:'#8b949e', marginBottom:16 }}>
              Cria N cópias de cada linha da tabela (sem cliente, sem enviadas).
            </div>
            <label style={{ fontSize:12, fontWeight:700, color:'#8b949e', textTransform:'uppercase', letterSpacing:'0.4px' }}>Quantidade de cópias</label>
            <input
              type="number" min={2} max={99} value={qtInput}
              onChange={e => setQtInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && multiplicarLinhas()}
              autoFocus
              style={{ width:'100%', marginTop:6, marginBottom:16, background:'linear-gradient(180deg,#111b28,#0f1621)', border:'1px solid rgba(255,255,255,.15)', borderRadius:7, color:'#e6edf3', fontSize:22, fontWeight:800, textAlign:'center', padding:'8px 0', outline:'none' }}
            />
            <div style={{ display:'flex', gap:8 }}>
              <button onClick={() => setModalQt(false)}
                style={{ flex:1, padding:'9px 0', background:'transparent', border:'1px solid rgba(255,255,255,.12)', borderRadius:7, color:'#8b949e', fontWeight:700, fontSize:14, cursor:'pointer' }}>
                Cancelar
              </button>
              <button onClick={multiplicarLinhas}
                style={{ flex:2, padding:'9px 0', background:'#1d6f42', border:'1px solid rgba(34,197,94,.3)', borderRadius:7, color:'#fff', fontWeight:800, fontSize:14, cursor:'pointer' }}>
                Aplicar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </AppShell>
  )
}
