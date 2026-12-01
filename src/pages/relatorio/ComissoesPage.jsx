import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { hojeISO, toDateOnly } from '../../lib/datas'
import { useApp } from '../../context/AppContext'
import AppShell from '../../components/ui/AppShell'
import { supabase } from '../../lib/supabase'
import {
  getFuncionarios, salvarLancamento, mascaraValor, parseValor, valorParaInput,
} from '../../services/rhService'
import { exigirTenant } from '../../lib/tenant'

const tid = (tenantId) => exigirTenant(tenantId, 'ComissoesPage')

// Compara nome de live com nome de cadastro ignorando acento e caixa
function normalizar(txt) {
  return String(txt || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

// Formata valor monetário
function fmtR(val) {
  if (!val && val !== 0) return 'R$ 0,00'
  const n = typeof val === 'string' ? parseFloat(val.replace(/\./g, '').replace(',', '.')) : Number(val)
  if (isNaN(n)) return 'R$ 0,00'
  return 'R$ ' + n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

// Formata data para exibição
function fmtData(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

export default function ComissoesPage() {
  const { profile } = useAuth()
  const { showToast } = useApp()
  const tenantId = profile?.tenant_id

  const hoje = hojeISO()
  const primeiroDia = toDateOnly(new Date(new Date().getFullYear(), new Date().getMonth(), 1))

  const [dataInicio, setDataInicio] = useState(primeiroDia)
  const [dataFim, setDataFim] = useState(hoje)
  const [vendedoraSel, setVendedoraSel] = useState('')
  const [dados, setDados] = useState([])
  const [vendedoras, setVendedoras] = useState([])
  const [comissoes, setComissoes] = useState({}) // { "chave": percentual }
  const [carregando, setCarregando] = useState(false)
  const [nomeEmpresa, setNomeEmpresa] = useState('')

  // Lançamento da comissão no módulo RH
  const [funcionariosRH, setFuncionariosRH] = useState([])
  const [modalRH,        setModalRH]        = useState(null)
  const [salvandoRH,     setSalvandoRH]     = useState(false)
  const [percentTodas,   setPercentTodas]   = useState('')

  useEffect(() => {
    if (!tenantId) return
    getFuncionarios(tenantId, { incluirInativos: false })
      .then(({ data }) => setFuncionariosRH(data))
      .catch(() => setFuncionariosRH([]))
  }, [tenantId])

  // Busca nome da empresa
  useEffect(() => {
    if (!tenantId) return
    const fetchEmpresa = async () => {
      const { data } = await supabase
        .from('tenants')
        .select('name')
        .eq('id', tid(tenantId))
        .single()

      if (data) {
        setNomeEmpresa(data.name)
      }
    }
    fetchEmpresa()
  }, [tenantId])

  // Busca lista de vendedoras (lives) únicas do período selecionado
  async function atualizarVendedoras(dataIni, dataFi) {
    if (!tenantId) return

    // Busca TODAS as vendas com paginação
    let todasVendas = []
    let pagina = 0
    const TAMANHO_PAGINA = 1000

    while (true) {
      const { data, error } = await supabase
        .from('vendas')
        .select('live_nome')
        .eq('tenant_id', tid(tenantId))
        .eq('etapa', 'fechada')
        .gte('data_live', dataIni)
        .lte('data_live', dataFi)
        .not('live_nome', 'is', null)
        .range(pagina * TAMANHO_PAGINA, (pagina + 1) * TAMANHO_PAGINA - 1)

      if (error) break
      if (!data || data.length === 0) break

      todasVendas = todasVendas.concat(data)
      if (data.length < TAMANHO_PAGINA) break
      pagina++
    }

    const unique = [...new Set(todasVendas.map(v => v.live_nome).filter(Boolean))]
    setVendedoras(unique)
  }

  // Atualiza vendedoras quando muda o período
  useEffect(() => {
    if (tenantId && dataInicio && dataFim) {
      atualizarVendedoras(dataInicio, dataFim)
    }
  }, [tenantId, dataInicio, dataFim])

  // Busca vendas e agrupa
  async function buscar() {
    if (!tenantId) return
    if (!dataInicio || !dataFim) {
      showToast('Selecione o período', 'error')
      return
    }

    setCarregando(true)
    try {
      // Busca TODAS as vendas com paginação (Supabase limita a 1000 por página)
      let todasVendas = []
      let pagina = 0
      const TAMANHO_PAGINA = 1000

      while (true) {
        let query = supabase
          .from('vendas')
          .select('data_live, live_nome, preco, preco_promocional, status, created_at, cliente_nome')
          .eq('tenant_id', tid(tenantId))
          .eq('etapa', 'fechada')
          .or(`and(data_live.gte.${dataInicio},data_live.lte.${dataFim}),and(data_live.is.null,created_at.gte.${dataInicio}T00:00:00,created_at.lte.${dataFim}T23:59:59)`)
          .range(pagina * TAMANHO_PAGINA, (pagina + 1) * TAMANHO_PAGINA - 1)

        if (vendedoraSel) {
          query = query.eq('live_nome', vendedoraSel)
        }

        const { data, error } = await query
        if (error) throw error
        if (!data || data.length === 0) break

        todasVendas = todasVendas.concat(data)
        if (data.length < TAMANHO_PAGINA) break
        pagina++
      }

      const vendas = todasVendas

      // Agrupar por data + vendedora
      const grouped = {}
      ;(vendas || []).forEach(v => {
        // Filtra apenas vendas com cliente (mesma lógica do dashboard)
        if (!(v.cliente_nome || '').trim()) return

        const status = (v.status || '').toUpperCase()

        // Verifica se é cancelado/devolvido
        const isCancelado = status === 'CANCELADO' || status === 'DEVOLVIDO'

        // Usa data_live se disponível, senão usa created_at
        let dataVenda = v.data_live
        if (!dataVenda && v.created_at) {
          dataVenda = v.created_at.slice(0, 10)
        }
        if (!dataVenda) return

        const key = `${dataVenda}|${v.live_nome || '(sem live)'}`
        if (!grouped[key]) {
          grouped[key] = {
            data: dataVenda,
            vendedora: v.live_nome || '(sem live)',
            bruto: 0,
            cancelado: 0
          }
        }

        // Usa preço promocional se existir, senão usa preço normal
        const valor = Number(v.preco_promocional || v.preco) || 0

        // Se cancelado/devolvido: soma em cancelados; senão: soma em bruto
        if (isCancelado) {
          grouped[key].cancelado += valor
        } else {
          grouped[key].bruto += valor
        }
      })

      // Converter para array e calcular líquido
      const resultado = Object.entries(grouped).map(([key, item]) => ({
        chave: key,
        data: item.data,
        vendedora: item.vendedora,
        bruto: item.bruto,
        cancelado: item.cancelado,
        liquido: item.bruto - item.cancelado
      }))

      resultado.sort((a, b) => a.data.localeCompare(b.data))
      setDados(resultado)

      // Percentual do cadastro já preenchido: sem ele nada é calculado e o
      // relatório fechava zerado até digitar linha a linha.
      const preenchidos = {}
      resultado.forEach(item => {
        const pct = percentualDaVendedora(item.vendedora)
        if (pct) preenchidos[item.chave] = String(pct)
      })
      if (Object.keys(preenchidos).length) {
        setComissoes(prev => ({ ...preenchidos, ...prev }))
      }

      if (!resultado.length) {
        showToast('Nenhuma venda encontrada no período', 'info')
      }
    } catch (e) {
      showToast('Erro ao buscar dados: ' + e.message, 'error')
      console.error(e)
    } finally {
      setCarregando(false)
    }
  }

  // Atualiza percentual de comissão
  function setComissao(chave, valor) {
    setComissoes(prev => ({ ...prev, [chave]: valor }))
  }

  // Calcula valor a pagar baseado no percentual
  function calcValorPagar(liquido, chave) {
    const percent = Number(comissoes[chave]) || 0
    return (liquido * percent) / 100
  }

  // Calcula totais
  const totais = dados.reduce((acc, item) => ({
    bruto: acc.bruto + item.bruto,
    cancelado: acc.cancelado + item.cancelado,
    liquido: acc.liquido + item.liquido,
    comissao: acc.comissao + calcValorPagar(item.liquido, item.chave)
  }), { bruto: 0, cancelado: 0, liquido: 0, comissao: 0 })

  // Imprimir PDF
  function imprimirPDF() {
    window.print()
  }

  // Acha o funcionário do RH correspondente à vendedora da live
  function funcionarioDaVendedora(vendedora) {
    const alvo = normalizar(vendedora)
    return (
      funcionariosRH.find(f => f.nome_live && normalizar(f.nome_live) === alvo) ||
      funcionariosRH.find(f => f.apelido   && normalizar(f.apelido)   === alvo) ||
      funcionariosRH.find(f => f.nome      && normalizar(f.nome).includes(alvo))
    )
  }

  function percentualDaVendedora(vendedora) {
    return Number(funcionarioDaVendedora(vendedora)?.comissao_percentual) || 0
  }

  // Mesmo percentual em todas as linhas de uma vez
  function aplicarPercentualEmTodas(valor) {
    setPercentTodas(valor)
    const novo = {}
    dados.forEach(item => { novo[item.chave] = valor })
    setComissoes(novo)
  }

  // ── Lançar a comissão calculada no RH ───────────────────────
  const porVendedora = (() => {
    const mapa = new Map()
    dados.forEach(item => {
      if (!mapa.has(item.vendedora)) {
        mapa.set(item.vendedora, { vendedora: item.vendedora, liquido: 0, comissao: 0 })
      }
      const atual = mapa.get(item.vendedora)
      atual.liquido  += item.liquido
      atual.comissao += calcValorPagar(item.liquido, item.chave)
    })
    // Mostra mesmo sem percentual: é assim que se percebe que falta informá-lo
    return [...mapa.values()]
      .filter(v => v.liquido > 0)
      .sort((a, b) => b.comissao - a.comissao)
  })()

  function abrirLancamentoRH(v) {
    if (!v.comissao) {
      return showToast('Informe o % de comissão antes de lançar.', 'error')
    }
    // O nome da live raramente é igual ao nome do cadastro, por isso o campo
    // "Nome nas lives" do funcionário; nome e apelido ficam como alternativa.
    const achado = funcionarioDaVendedora(v.vendedora)

    setModalRH({
      vendedora:      v.vendedora,
      funcionario_id: achado?.id || '',
      valor:          valorParaInput(v.comissao),
      data:           dataFim,
      descricao:      `Comissão ${fmtData(dataInicio)} a ${fmtData(dataFim)}`,
    })
  }

  async function confirmarLancamentoRH() {
    if (!modalRH.funcionario_id) return showToast('Escolha o funcionário.', 'error')
    const valor = parseValor(modalRH.valor)
    if (!valor) return showToast('Informe o valor da comissão.', 'error')

    setSalvandoRH(true)
    try {
      await salvarLancamento(tenantId, {
        funcionario_id: modalRH.funcionario_id,
        tipo:           'COMISSAO',
        descricao:      modalRH.descricao.trim() || null,
        valor,
        data_prevista:  modalRH.data,
        status:         'PENDENTE',
      })
      showToast('Comissão lançada no RH!', 'success')
      setModalRH(null)
    } catch (e) {
      showToast('Erro ao lançar: ' + e.message, 'error')
    }
    setSalvandoRH(false)
  }

  const S = {
    inp: { background: 'var(--input-bg)', border: '1px solid var(--input-border)', borderRadius: 6, color: 'var(--input-text)', padding: '7px 10px', fontSize: 13, outline: 'none' }
  }

  return (
    <AppShell title="Relatório de Comissões" hideTitle>
      {/* Header - esconde na impressão */}
      <div className="print:hidden" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '12px 16px', borderBottom: '1px solid var(--border-light)', background: 'var(--header-bg)' }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-header)' }}>Relatório de Comissões</span>
        <div style={{ flex: 1 }} />

        <label style={{ fontSize: 12, color: 'var(--muted)' }}>De:</label>
        <input type="date" value={dataInicio} onChange={e => setDataInicio(e.target.value)} style={S.inp} />

        <label style={{ fontSize: 12, color: 'var(--muted)' }}>Até:</label>
        <input type="date" value={dataFim} onChange={e => setDataFim(e.target.value)} style={S.inp} />

        <label style={{ fontSize: 12, color: 'var(--muted)' }}>Vendedora:</label>
        <select value={vendedoraSel} onChange={e => setVendedoraSel(e.target.value)} style={{ ...S.inp, width: 150 }}>
          <option value="">Todas</option>
          {vendedoras.map(v => <option key={v} value={v}>{v}</option>)}
        </select>

        <button onClick={buscar} disabled={carregando} style={{
          background: 'var(--blue)', color: '#fff', border: 'none', borderRadius: 6,
          padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: carregando ? 'wait' : 'pointer'
        }}>
          {carregando ? 'Buscando...' : 'Buscar'}
        </button>

        {dados.length > 0 && (
          <>
            <label style={{ fontSize: 12, color: 'var(--muted)' }}>% todas:</label>
            <input type="number" min="0" max="100" step="0.5" value={percentTodas}
              onChange={e => aplicarPercentualEmTodas(e.target.value)}
              title="Aplica o mesmo percentual em todas as linhas"
              style={{ ...S.inp, width: 70 }} />
          </>
        )}

        {dados.length > 0 && (
          <button onClick={imprimirPDF} style={{
            background: '#9b59b6', color: '#fff', border: 'none', borderRadius: 6,
            padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer'
          }}>
            Salvar PDF
          </button>
        )}
      </div>

      {/* Conteúdo principal */}
      <div className="p-4 print:p-0 print:bg-white" data-print-area>
        {/* Cabeçalho para impressão - só aparece ao imprimir */}
        <div className="hidden print:block text-center mb-6 pb-4 border-b-2 border-gray-300">
          <h1 className="text-2xl font-bold mb-2 print:text-black print:!text-5xl">
            Relatório de Comissões{nomeEmpresa && ` - ${nomeEmpresa}`}
          </h1>
          <p className="text-base print:text-gray-600 print:!text-2xl">
            Período: {fmtData(dataInicio)} a {fmtData(dataFim)}
            {vendedoraSel && ` | Vendedora: ${vendedoraSel}`}
          </p>
        </div>

        {dados.length === 0 ? (
          <div className="text-center py-10" style={{ color: 'var(--muted)' }}>
            {carregando ? 'Carregando...' : 'Selecione o período e clique em Buscar'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full max-w-4xl mx-auto border-collapse text-sm
                           print:max-w-full print:text-black print:!text-xl">
              <thead>
                <tr className="border-b-2 print:border-gray-400" style={{ borderColor: 'var(--border-light)' }}>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    Data
                  </th>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    Vendedora (Live)
                  </th>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    Vendido Bruto
                  </th>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    Cancelados
                  </th>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    Líquido Base
                  </th>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    % Comissão
                  </th>
                  <th className="px-2 py-2 text-center font-semibold text-xs
                               print:border print:border-gray-400 print:bg-gray-100 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    Valor a Pagar
                  </th>
                </tr>
              </thead>
              <tbody>
                {dados.map(item => (
                  <tr key={item.chave} className="border-b print:border-gray-400" style={{ borderColor: 'var(--border-light)' }}>
                    <td className="px-2 py-2 text-center text-xs
                                 print:border print:border-gray-400 print:text-black print:!text-lg"
                        style={{ color: 'var(--text-body)' }}>
                      {fmtData(item.data)}
                    </td>
                    <td className="px-2 py-2 text-center text-xs
                                 print:border print:border-gray-400 print:text-black print:!text-lg"
                        style={{ color: 'var(--text-body)' }}>
                      {item.vendedora}
                    </td>
                    <td className="px-2 py-2 text-right text-xs font-semibold
                                 print:border print:border-gray-400 print:text-black print:!text-lg"
                        style={{ color: 'var(--blue)' }}>
                      {fmtR(item.bruto)}
                    </td>
                    <td className="px-2 py-2 text-right text-xs font-semibold
                                 print:border print:border-gray-400 print:text-black print:!text-lg"
                        style={{ color: 'var(--red)' }}>
                      {fmtR(item.cancelado)}
                    </td>
                    <td className="px-2 py-2 text-right text-xs font-bold
                                 print:border print:border-gray-400 print:text-black print:!text-lg"
                        style={{ color: 'var(--green)' }}>
                      {fmtR(item.liquido)}
                    </td>
                    <td className="px-2 py-2 text-center text-xs
                                 print:border print:border-gray-400 print:text-black print:!text-lg">
                      <input
                        type="number"
                        value={comissoes[item.chave] || ''}
                        onChange={e => setComissao(item.chave, e.target.value)}
                        placeholder="0"
                        className="w-16 px-2 py-1 text-center text-xs rounded
                                 print:border-none print:bg-transparent print:w-auto print:p-0 print:appearance-none print:text-black print:!text-lg"
                        style={{
                          background: 'var(--input-bg)',
                          border: '1px solid var(--input-border)',
                          color: 'var(--input-text)'
                        }}
                        min="0"
                        max="100"
                        step="0.1"
                      />
                      <span className="ml-1 print:!text-lg">%</span>
                    </td>
                    <td className="px-2 py-2 text-right text-xs font-bold
                                 print:border print:border-gray-400 print:text-black print:!text-lg"
                        style={{ color: 'var(--yellow)' }}>
                      {fmtR(calcValorPagar(item.liquido, item.chave))}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 print:border-t-2 print:border-gray-400 print:bg-gray-100"
                    style={{ borderColor: 'var(--border-light)', background: 'rgba(138,180,248,0.05)' }}>
                  <th colSpan="2" className="px-2 py-3 text-right font-bold text-xs
                                           print:border print:border-gray-400 print:text-black print:!text-lg"
                      style={{ color: 'var(--text-header)' }}>
                    TOTAIS:
                  </th>
                  <th className="px-2 py-3 text-right font-bold text-xs
                               print:border print:border-gray-400 print:text-black print:!text-lg"
                      style={{ color: 'var(--blue)' }}>
                    {fmtR(totais.bruto)}
                  </th>
                  <th className="px-2 py-3 text-right font-bold text-xs
                               print:border print:border-gray-400 print:text-black print:!text-lg"
                      style={{ color: 'var(--red)' }}>
                    {fmtR(totais.cancelado)}
                  </th>
                  <th className="px-2 py-3 text-right font-bold text-xs
                               print:border print:border-gray-400 print:text-black print:!text-lg"
                      style={{ color: 'var(--green)' }}>
                    {fmtR(totais.liquido)}
                  </th>
                  <th className="px-2 py-3 print:border print:border-gray-400"></th>
                  <th className="px-2 py-3 text-right font-bold text-xs
                               print:border print:border-gray-400 print:text-black print:!text-lg"
                      style={{ color: 'var(--yellow)' }}>
                    {fmtR(totais.comissao)}
                  </th>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Fecha o ciclo: o que foi calculado aqui vira lançamento no RH */}
        {porVendedora.length > 0 && (
          <div className="print:hidden" style={{ maxWidth: 900, margin: '24px auto 0', background: 'var(--card-bg)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '14px 18px' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 10 }}>
              Comissão por vendedora
            </div>
            {porVendedora.every(v => !v.comissao) && (
              <div style={{ fontSize: 12, color: 'var(--yellow)', marginBottom: 8 }}>
                Nenhum percentual informado. Use o campo <b>% todas</b> no topo, digite linha a linha,
                ou grave o percentual no cadastro em RH → Funcionários para ele já vir preenchido.
              </div>
            )}
            {porVendedora.map(v => (
              <div key={v.vendedora} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 0', borderTop: '1px solid var(--border-light)' }}>
                <span style={{ flex: 1, minWidth: 140, fontSize: 14, color: 'var(--text-header)', fontWeight: 600 }}>
                  {v.vendedora}
                </span>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  base {fmtR(v.liquido)}
                </span>
                <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--green)', minWidth: 110, textAlign: 'right' }}>
                  {fmtR(v.comissao)}
                </span>
                <button onClick={() => abrirLancamentoRH(v)} style={{
                  background: 'var(--blue)', color: '#0f0f0f', border: 'none', borderRadius: 6,
                  padding: '7px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
                }}>
                  Lançar no RH
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {modalRH && (
        <div className="modal-overlay" onClick={() => setModalRH(null)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Lançar comissão no RH</h3>
              <button onClick={() => setModalRH(null)} style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, cursor: 'pointer' }}>✕</button>
            </div>
            <div className="modal-body" style={{ padding: 20, paddingBottom: 20, display: 'grid', gap: 12 }}>
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                Vendedora nas lives: <b style={{ color: 'var(--text-header)' }}>{modalRH.vendedora}</b>
              </div>

              <label style={{ display: 'grid', gap: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>Funcionário *</span>
                <select value={modalRH.funcionario_id}
                  onChange={e => setModalRH(p => ({ ...p, funcionario_id: e.target.value }))}
                  style={{ ...S.inp, width: '100%' }}>
                  <option value="">Selecione…</option>
                  {funcionariosRH.map(f => (
                    <option key={f.id} value={f.id}>{f.apelido || f.nome}</option>
                  ))}
                </select>
              </label>

              {!funcionariosRH.length && (
                <p style={{ color: 'var(--yellow)', fontSize: 12, margin: 0 }}>
                  Nenhum funcionário cadastrado no RH. Cadastre em RH → Funcionários.
                </p>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ display: 'grid', gap: 4 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>Valor *</span>
                  <input value={modalRH.valor}
                    onChange={e => setModalRH(p => ({ ...p, valor: mascaraValor(e.target.value) }))}
                    style={{ ...S.inp, width: '100%' }} inputMode="numeric" />
                </label>
                <label style={{ display: 'grid', gap: 4 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>Pagar em</span>
                  <input type="date" value={modalRH.data}
                    onChange={e => setModalRH(p => ({ ...p, data: e.target.value }))}
                    style={{ ...S.inp, width: '100%' }} />
                </label>
              </div>

              <label style={{ display: 'grid', gap: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>Descrição</span>
                <input value={modalRH.descricao}
                  onChange={e => setModalRH(p => ({ ...p, descricao: e.target.value }))}
                  style={{ ...S.inp, width: '100%' }} />
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn-cancel" onClick={() => setModalRH(null)}>Cancelar</button>
              <button className="btn-confirm" onClick={confirmarLancamentoRH} disabled={salvandoRH}>
                {salvandoRH ? 'Lançando…' : 'Lançar comissão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Estilos para impressão */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 8mm 4mm;
          }

          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }

          html, body {
            margin: 0;
            padding: 0;
            background: white;
          }

          .app-container,
          .app-drawer,
          .app-drawer-overlay,
          .app-header,
          nav,
          header {
            display: none !important;
          }

          body * {
            visibility: hidden;
          }

          [data-print-area],
          [data-print-area] * {
            visibility: visible !important;
          }

          [data-print-area] {
            position: absolute;
            left: 0;
            top: 0;
            width: 100% !important;
            padding: 0 !important;
          }

          /* O projeto nao usa Tailwind: "print:hidden" e classe morta, entao
             o card escuro de Comissao por vendedora entrava no PDF. A regra
             abaixo faz a classe valer de verdade na impressao. */
          [class~="print:hidden"],
          [class~="print:hidden"] * {
            display: none !important;
            visibility: hidden !important;
          }

          /* Input vira texto no PDF */
          input {
            border: none !important;
            background: transparent !important;
            -webkit-appearance: none !important;
            -moz-appearance: none !important;
            appearance: none !important;
            padding: 0 !important;
            margin: 0 !important;
            width: auto !important;
            color: #1a1a1a !important;
            font-size: 18px !important;
            font-weight: normal !important;
            text-align: center !important;
          }

          /* Cabeçalho */
          [data-print-area] h1 {
            font-size: 36px !important;
            font-weight: 700 !important;
            text-align: center !important;
            margin: 0 0 12px 0 !important;
            color: #1a1a1a !important;
          }

          [data-print-area] p {
            font-size: 20px !important;
            text-align: center !important;
            margin: 0 0 14px 0 !important;
            color: #666 !important;
            padding-bottom: 10px !important;
            border-bottom: 2px solid #ddd !important;
          }

          /* Tabela compacta */
          table {
            width: 100% !important;
            table-layout: fixed !important;
            border-collapse: collapse !important;
            margin-top: 12px !important;
            font-size: 18px !important;
            color: #1a1a1a !important;
            border: none !important;
          }

          /* Cabeçalho da tabela */
          table thead th {
            background: #f5f5f5 !important;
            border: none !important;
            border-bottom: 2px solid #333 !important;
            padding: 10px 6px !important;
            text-align: center !important;
            font-size: 17px !important;
            font-weight: 700 !important;
            color: #333 !important;
            text-transform: uppercase !important;
            white-space: nowrap !important;
          }

          /* Células do corpo */
          table tbody td {
            border: none !important;
            border-bottom: 1px solid #e0e0e0 !important;
            padding: 10px 6px !important;
            font-size: 18px !important;
            color: #1a1a1a !important;
            line-height: 1.5 !important;
            white-space: nowrap !important;
          }

          /* Larguras iguais à página - tabela de 600px */
          table th:nth-child(1),
          table td:nth-child(1) {
            width: 11% !important;
          }

          table th:nth-child(2),
          table td:nth-child(2) {
            width: 9% !important;
          }

          table th:nth-child(3),
          table td:nth-child(3) {
            width: 16% !important;
          }

          table th:nth-child(4),
          table td:nth-child(4) {
            width: 14% !important;
          }

          table th:nth-child(5),
          table td:nth-child(5) {
            width: 16% !important;
          }

          table th:nth-child(6),
          table td:nth-child(6) {
            width: 10% !important;
          }

          table th:nth-child(7),
          table td:nth-child(7) {
            width: 16% !important;
          }

          /* Alinhamentos */
          table tbody td:nth-child(1) {
            text-align: center !important;
            font-weight: 600 !important;
          }

          table tbody td:nth-child(2) {
            text-align: center !important;
          }

          table tbody td:nth-child(3),
          table tbody td:nth-child(4),
          table tbody td:nth-child(5),
          table tbody td:nth-child(7) {
            text-align: right !important;
            font-family: 'Courier New', monospace !important;
          }

          table tbody td:nth-child(6) {
            text-align: center !important;
            font-weight: 600 !important;
          }

          /* Span do % junto do número */
          table tbody td span {
            margin-left: 2px !important;
            font-size: 18px !important;
            font-weight: normal !important;
          }

          /* Rodapé */
          table tfoot tr {
            background: #f9f9f9 !important;
          }

          table tfoot th {
            border: none !important;
            border-top: 2px solid #333 !important;
            border-bottom: 2px solid #333 !important;
            padding: 12px 6px !important;
            font-size: 19px !important;
            font-weight: 700 !important;
            color: #1a1a1a !important;
            white-space: nowrap !important;
          }

          table tfoot th:nth-child(1) {
            text-align: right !important;
          }

          table tfoot th:nth-child(2),
          table tfoot th:nth-child(3),
          table tfoot th:nth-child(4),
          table tfoot th:nth-child(5) {
            text-align: right !important;
            font-family: 'Courier New', monospace !important;
          }

          table tfoot th:nth-child(6) {
            text-align: center !important;
          }

          table tfoot th:nth-child(7) {
            text-align: right !important;
            font-family: 'Courier New', monospace !important;
          }

          /* Sem quebras */
          tr {
            page-break-inside: avoid !important;
          }
        }
      `}</style>
    </AppShell>
  )
}
