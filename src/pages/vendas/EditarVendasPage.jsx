import { useState, useEffect, useCallback, useRef } from 'react'
import { getVendas, excluirVenda, updateVendaEnviada, formatMoney } from '../../services/vendasService'
import { getListas } from '../../services/vendasService'
import { getDadosIniciais } from '../../services/vendasService'
import { useApp } from '../../context/AppContext'
import { useAuth } from '../../context/AuthContext'
import AppShell from '../../components/ui/AppShell'
import AutocompleteInput from '../../components/ui/AutocompleteInput'
import ModalConfirmacao from '../../components/ui/ModalConfirmacao'
import { formatarAoDigitar } from '../../utils/moeda'

const COLUNAS = [
  { campo: 'data_live',    label: 'Data',    cls: 'col-data' },
  { campo: 'live_nome',    label: 'Live',    cls: 'col-live' },
  { campo: 'codigo',       label: 'Cód.',    cls: 'col-cod' },
  { campo: 'sacolinha',    label: 'Sacola',  cls: 'col-sacola' },
  { campo: 'produto',      label: 'Produto', cls: 'col-produto' },
  { campo: 'modelo',       label: 'Modelo',  cls: 'col-modelo' },
  { campo: 'cor',          label: 'Cor',     cls: 'col-cor' },
  { campo: 'marca',        label: 'Marca',   cls: '' },
  { campo: 'tamanho',      label: 'Tam.',    cls: 'col-tam' },
  { campo: 'preco',        label: 'Preço',   cls: 'col-preco' },
  { campo: 'cliente_nome', label: 'Cliente', cls: 'col-cliente' },
  { campo: 'status',       label: 'Status',  cls: '' },
]

const filaDe = v => [v.fila1, v.fila2, v.fila3].filter(c => c?.trim())

export default function EditarVendasPage() {
  const { showToast } = useApp()
  const { profile } = useAuth()
  const tenantId = profile?.tenant_id

  const [vendas, setVendas] = useState([])
  const [listas, setListas] = useState({ produtos: [], modelos: [], cores: [], marcas: [], clientes: [] })
  const [globalDB, setGlobalDB] = useState({ lives: [] })
  const [busy, setBusy] = useState(false)
  const [dataFiltro, setDataFiltro] = useState('')
  const [liveFiltro, setLiveFiltro] = useState('')
  const [clienteFiltro, setClienteFiltro] = useState('')
  const [filtroRapido, setFiltroRapido] = useState('')
  const [modalEdicao, setModalEdicao] = useState(null)
  const [confirmacao, setConfirmacao] = useState(null)
  const [ordenacao, setOrdenacao] = useState({ campo: null, direcao: 'asc' })

  // ── Carrega dados iniciais ──
  useEffect(() => {
    if (!tenantId) return
    async function init() {
      setBusy(true)
      try {
        const [db, lst] = await Promise.all([
          getDadosIniciais(tenantId),
          getListas(tenantId)
        ])
        setGlobalDB(db)
        setListas(lst)
      } catch (err) {
        showToast('Erro ao carregar dados iniciais', 'error')
      } finally {
        setBusy(false)
      }
    }
    init()
  }, [tenantId])

  // ── Buscar vendas ──
  const buscar = useCallback(async () => {
    if (!tenantId) return
    setBusy(true)
    try {
      const rows = await getVendas(tenantId, dataFiltro || null, liveFiltro || null, {
        apenasComCliente: false
      })

      // Filtra por cliente no frontend (se preenchido)
      let vendas = rows
      if (clienteFiltro?.trim()) {
        const clienteLower = clienteFiltro.toLowerCase()
        vendas = rows.filter(v =>
          (v.cliente_nome || '').toLowerCase().includes(clienteLower)
        )
      }

      setVendas(vendas)
      if (vendas.length === 0) {
        showToast('Nenhuma venda encontrada', 'info')
      }
    } catch (err) {
      showToast('Erro ao buscar vendas', 'error')
      console.error('Erro ao buscar vendas:', err)
    } finally {
      setBusy(false)
    }
  }, [tenantId, dataFiltro, liveFiltro, clienteFiltro])

  // ── Filtro rápido (multi-termo) ──
  const vendasFiltradas = vendas.filter(v => {
    if (!filtroRapido.trim()) return true
    const termos = filtroRapido.toLowerCase().split(',').map(t => t.trim()).filter(Boolean)
    const txt = [
      v.produto, v.modelo, v.cor, v.marca, v.tamanho, v.codigo,
      v.cliente_nome, v.data_live, v.live_nome, v.status
    ].join(' ').toLowerCase()
    return termos.every(t => txt.includes(t))
  })

  // ── Ordenação por coluna: asc → desc → ordem original ──
  const alternarOrdem = useCallback((campo) => {
    setOrdenacao(atual => {
      if (atual.campo !== campo) return { campo, direcao: 'asc' }
      if (atual.direcao === 'asc') return { campo, direcao: 'desc' }
      return { campo: null, direcao: 'asc' }
    })
  }, [])

  const CAMPOS_NUMERICOS = ['preco', 'sacolinha']

  const vendasOrdenadas = (() => {
    if (!ordenacao.campo) return vendasFiltradas
    const { campo, direcao } = ordenacao
    const sinal = direcao === 'asc' ? 1 : -1

    return [...vendasFiltradas].sort((a, b) => {
      const va = a[campo], vb = b[campo]

      // Vazios sempre no fim, independente da direção
      const aVazio = va === null || va === undefined || va === ''
      const bVazio = vb === null || vb === undefined || vb === ''
      if (aVazio && bVazio) return 0
      if (aVazio) return 1
      if (bVazio) return -1

      if (CAMPOS_NUMERICOS.includes(campo)) {
        return sinal * (Number(va) - Number(vb))
      }
      return sinal * String(va).localeCompare(String(vb), 'pt-BR', { numeric: true })
    })
  })()

  const setaDe = campo => ordenacao.campo !== campo ? '↕' : (ordenacao.direcao === 'asc' ? '↑' : '↓')

  // ── Excluir venda ──
  const handleExcluir = useCallback((venda) => {
    setConfirmacao({
      titulo: '🗑️ Excluir Venda',
      mensagem: `Deseja realmente excluir esta venda?<br><br><b>${venda.produto || ''} ${venda.modelo || ''}</b><br>Cliente: <b>${venda.cliente_nome || 'sem cliente'}</b>`,
      onSim: async () => {
        setConfirmacao(null)
        setBusy(true)
        try {
          await excluirVenda(venda.id)
          setVendas(prev => prev.filter(v => v.id !== venda.id))
          showToast('Venda excluída com sucesso!', 'success')
        } catch (err) {
          showToast('Erro ao excluir venda', 'error')
        } finally {
          setBusy(false)
        }
      },
      onNao: () => setConfirmacao(null)
    })
  }, [])

  // ── Salvar edição ──
  const salvarEdicao = useCallback(async (vendaEditada) => {
    setBusy(true)
    try {
      await updateVendaEnviada(tenantId, vendaEditada)
      setVendas(prev => prev.map(v => v.id === vendaEditada.id ? { ...v, ...vendaEditada } : v))
      setModalEdicao(null)
      showToast('Venda atualizada com sucesso!', 'success')
    } catch (err) {
      showToast('Erro ao salvar venda', 'error')
    } finally {
      setBusy(false)
    }
  }, [tenantId])

  return (
    <AppShell title="Editar Vendas" hideTitle flush>
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

        {/* TOOLBAR */}
        <div className="no-print">
          <div className="toolbar editar-vendas-toolbar">
            <div className="field field-data">
              <label>Data</label>
              <input type="date" value={dataFiltro} onChange={e => setDataFiltro(e.target.value)}
                onClick={e => { try { e.target.showPicker() } catch {} }} />
            </div>
            <div className="field field-live">
              <label>Live</label>
              <AutocompleteInput value={liveFiltro} onChange={setLiveFiltro}
                list={globalDB.lives} placeholder="Buscar Live..." showOnFocus />
            </div>
            <div className="field field-cliente-buscar">
              <label>Cliente (Opcional)</label>
              <div className="cliente-buscar-wrapper">
                <AutocompleteInput value={clienteFiltro} onChange={setClienteFiltro}
                  list={(listas.clientes || [])
                    .map(c => typeof c === 'string' ? c : c?.instagram)
                    .filter(c => c && typeof c === 'string')}
                  placeholder="Todos os clientes..." showOnFocus />
                <button className="btn-acao btn-green btn-buscar-inline" onClick={buscar} disabled={busy}>Buscar</button>
              </div>
            </div>
          </div>

          {/* FILTRO RÁPIDO */}
          <div className="filter-header-bar">
            <input type="text" value={filtroRapido} onChange={e => setFiltroRapido(e.target.value)}
              placeholder="Filtro Rápido: Digite para buscar (Ex: camiseta, verde, zara)" />
          </div>
        </div>

        {/* TABELA */}
        <div id="tabela-container">
          <div className="table-responsive">
            {vendasFiltradas.length === 0 ? (
              <div id="tabela-msg">
                {vendas.length === 0
                  ? 'Use os filtros acima e clique em Buscar para ver as vendas.'
                  : 'Nenhuma venda encontrada com este filtro.'}
              </div>
            ) : (
              <>
                {/* LAYOUT DESKTOP - TABELA */}
                <table id="tabela" className="vendas-table-desktop">
                  <thead>
                    <tr>
                      {COLUNAS.map(c => (
                        <th
                          key={c.campo}
                          className={c.cls}
                          onClick={() => alternarOrdem(c.campo)}
                          style={{ cursor:'pointer', userSelect:'none', whiteSpace:'nowrap' }}
                          title={`Ordenar por ${c.label}`}
                        >
                          {c.label}
                          <span style={{ marginLeft:4, opacity: ordenacao.campo === c.campo ? 1 : 0.3 }}>
                            {setaDe(c.campo)}
                          </span>
                        </th>
                      ))}
                      <th className="col-acoes">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vendasOrdenadas.map(v => (
                      <tr key={v.id} onClick={() => setModalEdicao(v)}>
                        <td className="col-data">{v.data_live ? new Date(v.data_live + 'T00:00:00').toLocaleDateString('pt-BR') : ''}</td>
                        <td className="col-live">{v.live_nome}</td>
                        <td className="col-cod">{v.codigo}</td>
                        <td className="col-sacola">{v.sacolinha || ''}</td>
                        <td className="col-produto">{v.produto}</td>
                        <td className="col-modelo">{v.modelo}</td>
                        <td className="col-cor">{v.cor}</td>
                        <td>{v.marca}</td>
                        <td className="col-tam">{v.tamanho}</td>
                        <td className="col-preco">{formatMoney(v.preco)}</td>
                        <td className="col-cliente">
                          {v.cliente_nome}
                          {filaDe(v).length > 0 && (
                            <div className="fila-inline">
                              {filaDe(v).map((c, i) => <span key={i}>{i + 1}º {c}</span>)}
                            </div>
                          )}
                        </td>
                        <td>{v.status}</td>
                        <td className="col-acoes">
                          <div className="acoes-wrapper">
                            <button
                              type="button"
                              className="btn-action-sm del"
                              onClick={(e) => { e.stopPropagation(); handleExcluir(v) }}
                              title="Excluir venda"
                            >
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* LAYOUT MOBILE - CARDS */}
                <div className="vendas-cards-mobile">
                  {vendasOrdenadas.map(v => (
                    <div key={v.id} className="venda-card-mobile-compact" onClick={() => setModalEdicao(v)}>
                      {/* Linha 1: Código, produto, modelo, cor, marca, tamanho, preço */}
                      <div className="venda-card-linha1">
                        #{v.codigo} · {v.produto} {v.modelo} · {v.cor} {v.marca} · {v.tamanho} · <span className="preco-destaque">{formatMoney(v.preco)}</span>
                      </div>

                      {/* Linha 2: Cliente e data */}
                      <div className="venda-card-linha2">
                        <span className="cliente-destaque">{v.cliente_nome || 'Sem cliente'}</span>
                        <span className="data-destaque">{v.data_live ? new Date(v.data_live + 'T00:00:00').toLocaleDateString('pt-BR') : ''}</span>
                      </div>

                      {/* Fila de espera */}
                      {filaDe(v).length > 0 && (
                        <div className="venda-card-fila">
                          Fila: {filaDe(v).map((c, i) => `${i + 1}º ${c}`).join('  ·  ')}
                        </div>
                      )}

                      {/* Linha 3: Live, sacola, status e botão excluir */}
                      <div className="venda-card-linha3">
                        <div className="info-linha3">
                          <span>Live: {v.live_nome}</span>
                          {v.sacolinha && <span>· Sacola: {v.sacolinha}</span>}
                          {v.status && <span className="status-badge">{v.status}</span>}
                        </div>
                        <button
                          type="button"
                          className="btn-action-sm del"
                          onClick={(e) => { e.stopPropagation(); handleExcluir(v) }}
                          title="Excluir venda"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* MODAL EDIÇÃO */}
        {modalEdicao && (
          <ModalEdicaoVenda
            venda={modalEdicao}
            listas={listas}
            onSalvar={salvarEdicao}
            onFechar={() => setModalEdicao(null)}
          />
        )}

        {/* MODAL CONFIRMAÇÃO */}
        {confirmacao && (
          <ModalConfirmacao
            titulo={confirmacao.titulo}
            mensagem={confirmacao.mensagem}
            onSim={confirmacao.onSim}
            onNao={confirmacao.onNao}
          />
        )}
      </div>
    </AppShell>
  )
}

// ── MODAL EDIÇÃO ──
function ModalEdicaoVenda({ venda, listas, onSalvar, onFechar }) {
  const [form, setForm] = useState({
    id: venda.id,
    produto: venda.produto || '',
    modelo: venda.modelo || '',
    cor: venda.cor || '',
    marca: venda.marca || '',
    tamanho: venda.tamanho || '',
    preco: formatMoney(venda.preco) || '',
    codigo: venda.codigo || '',
    cliente_nome: venda.cliente_nome || '',
    sacolinha: venda.sacolinha || '',
    status: venda.status || '',
    data_live: venda.data_live || '',
    live_nome: venda.live_nome || '',
    fila1: venda.fila1 || '',
    fila2: venda.fila2 || '',
    fila3: venda.fila3 || ''
  })

  const handleChange = (field, value) => {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  const handleSubmit = () => {
    onSalvar(form)
  }

  // Promove quem esta na fila a cliente principal e faz a fila andar
  const promoverDaFila = (posicao) => {
    const novoCliente = form['fila' + posicao]?.trim()
    if (!novoCliente) return
    const restante = [form.fila1, form.fila2, form.fila3]
      .filter((_, i) => i !== posicao - 1)
      .filter(c => c?.trim())
    setForm(prev => ({
      ...prev,
      cliente_nome: novoCliente,
      fila1: restante[0] || '',
      fila2: restante[1] || '',
      fila3: restante[2] || ''
    }))
  }

  // Lista de clientes como array de strings (instagram)
  const clientesList = (listas.clientes || [])
    .map(c => typeof c === 'string' ? c : c?.instagram)
    .filter(c => c && typeof c === 'string')

  return (
    <div className="modal-overlay" onClick={onFechar}>
      <div className="modal-card" onClick={e => e.stopPropagation()} style={{ maxWidth: 800 }}>
        <div className="modal-header">
          <h3>Editar Venda</h3>
        </div>
        <div className="modal-body modal-editar-venda-body" onClick={e => e.stopPropagation()} style={{ padding: '16px 20px' }}>
          <div className="modal-editar-venda-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: 12 }}>
            {/* Linha 1: Data / Live / Sacolinha (3 colunas) */}
            <div style={{ gridColumn: 'span 4' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Data</label>
              <input type="date" value={form.data_live} onChange={e => handleChange('data_live', e.target.value)}
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
            </div>
            <div style={{ gridColumn: 'span 4' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Live</label>
              <input type="text" value={form.live_nome} onChange={e => handleChange('live_nome', e.target.value)} list="dlLives"
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
              <datalist id="dlLives">{listas.lives?.map(l => <option key={l} value={l} />)}</datalist>
            </div>
            <div style={{ gridColumn: 'span 4' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Sacolinha</label>
              <input type="text" value={form.sacolinha} onChange={e => handleChange('sacolinha', e.target.value)}
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
            </div>

            {/* Linha 2: Código / Produto / Modelo (3 colunas) */}
            <div style={{ gridColumn: 'span 4' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Código</label>
              <input type="text" value={form.codigo} onChange={e => handleChange('codigo', e.target.value)}
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
            </div>
            <div style={{ gridColumn: 'span 4' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Produto</label>
              <input type="text" value={form.produto} onChange={e => handleChange('produto', e.target.value)} list="dlProdutos"
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
              <datalist id="dlProdutos">{listas.produtos?.map(p => <option key={p} value={p} />)}</datalist>
            </div>
            <div style={{ gridColumn: 'span 4' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Modelo</label>
              <input type="text" value={form.modelo} onChange={e => handleChange('modelo', e.target.value)} list="dlModelos"
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
              <datalist id="dlModelos">{listas.modelos?.map(m => <option key={m} value={m} />)}</datalist>
            </div>

            {/* Linha 3: Cor / Marca / Tamanho / Preço (4 colunas) */}
            <div style={{ gridColumn: 'span 3' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Cor</label>
              <input type="text" value={form.cor} onChange={e => handleChange('cor', e.target.value)} list="dlCores"
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
              <datalist id="dlCores">{listas.cores?.map(c => <option key={c} value={c} />)}</datalist>
            </div>
            <div style={{ gridColumn: 'span 3' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Marca</label>
              <input type="text" value={form.marca} onChange={e => handleChange('marca', e.target.value)} list="dlMarcas"
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
              <datalist id="dlMarcas">{listas.marcas?.map(m => <option key={m} value={m} />)}</datalist>
            </div>
            <div style={{ gridColumn: 'span 3' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Tamanho</label>
              <input type="text" value={form.tamanho} onChange={e => handleChange('tamanho', e.target.value)}
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
            </div>
            <div style={{ gridColumn: 'span 3' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Preço</label>
              <input type="text" value={form.preco} inputMode="numeric" placeholder="0,00"
                onChange={e => handleChange('preco', formatarAoDigitar(e.target.value))}
                style={{ width: '100%', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', fontSize: 14 }} />
            </div>

            {/* Linha 4: Cliente (full width) */}
            <div style={{ gridColumn: '1 / -1', marginTop: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Cliente</label>
              <AutocompleteInput
                value={form.cliente_nome}
                onChange={value => handleChange('cliente_nome', value)}
                list={clientesList}
                placeholder="Selecione o cliente..."
                showOnFocus
                className="modal-autocomplete-input"
              />
            </div>

            {/* Linha 5: Fila de espera */}
            <div style={{ gridColumn: '1 / -1', marginTop: 8, paddingTop: 10, borderTop: '1px solid var(--border-light)' }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', display: 'block', marginBottom: 6 }}>
                Fila de espera <span style={{ fontWeight: 400, textTransform: 'none' }}>— clique em ⬆ para promover a cliente</span>
              </label>
              <div className="fila-espera-grid">
                {[1, 2, 3].map(n => (
                  <div key={n} className="fila-espera-item">
                    <AutocompleteInput
                      value={form['fila' + n]}
                      onChange={value => handleChange('fila' + n, value)}
                      list={clientesList}
                      placeholder={n + 'º da fila...'}
                      showOnFocus
                      className="modal-autocomplete-input"
                    />
                    <button
                      type="button"
                      className="btn-promover-fila"
                      onClick={() => promoverDaFila(n)}
                      disabled={!form['fila' + n]?.trim()}
                      title="Passar para cliente principal"
                    >
                      ⬆
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn-cancel" onClick={onFechar}>Cancelar</button>
          <button className="btn-confirm" onClick={handleSubmit}>Salvar</button>
        </div>
      </div>
    </div>
  )
}
