import { useState, useEffect, useCallback, useMemo } from 'react'
import { useAuth } from '../../context/AuthContext'
import AppShell from '../../components/ui/AppShell'
import DateSearchInput from '../../components/ui/DateSearchInput'
import SearchableSelect from '../../components/ui/SearchableSelect'
import { supabase } from '../../lib/supabase'
import { toDateOnly } from '../../lib/datas'

const STORAGE_KEY = 'sellcontrol_etiquetas_layout_v1'

const DEFAULT_LAYOUT = {
  paperW: 60,
  paperH: 40,
  cols: 1,
  fields: [
    { id: 'textoLivre',      label: 'Texto Livre',       show: false, text: '', top: 2,  left: 2, width: 56, height: 6,  fontSize: 7,  barWidth: 1.5, align: 'center' },
    { id: 'codigo',          label: 'Código',            show: true,  text: '', top: 2,  left: 2, width: 56, height: 5,  fontSize: 8,  barWidth: 1.5, align: 'center' },
    { id: 'produtoCompleto', label: 'Produto Completo',  show: true,  text: '', top: 8,  left: 2, width: 56, height: 14, fontSize: 7,  barWidth: 1.5, align: 'center' },
    { id: 'barcode',         label: 'Código de Barras',  show: false, text: '', top: 22, left: 2, width: 56, height: 10, fontSize: 8,  barWidth: 1.5, barHeight: 35, barcodeW: 50, align: 'center' },
    { id: 'preco',           label: 'Preço',             show: true,  text: '', top: 33, left: 2, width: 56, height: 6,  fontSize: 12, barWidth: 1.5, align: 'center' },
  ],
}

function fmtPreco(val) {
  const n = parseFloat(String(val ?? '').replace(',', '.')) || 0
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2 })
}

function buildLabelHtml(item, layout, labelW) {
  const { paperH, fields } = layout
  const fieldDivs = fields.filter(f => f.show).map(f => {
    if (f.id === 'barcode') {
      const code = item.codigo || ''
      if (!code) return ''
      // Div posicionado controla tamanho; SVG preenchimento 100% evita que JsBarcode
      // sobrescreva as dimensões em px e quebre o layout
      const bW = f.barcodeW || f.width
      return `<div style="position:absolute;top:${f.top}mm;left:${f.left}mm;width:${f.width}mm;height:${f.height}mm;overflow:hidden;display:flex;align-items:center;justify-content:center;">` +
             `<svg data-barcode="${code}" data-bw="${f.barWidth || 1.5}" data-bh="${f.barHeight || 35}" style="width:${bW}mm;height:${f.height}mm;flex-shrink:0;display:block;"></svg>` +
             `</div>`
    }
    let text = ''
    if      (f.id === 'textoLivre')      text = f.text || ''
    else if (f.id === 'codigo')          text = item.codigo || ''
    else if (f.id === 'produtoCompleto') text = item.desc || ''
    else if (f.id === 'preco')           text = item.precoFmt ? `R$ ${item.precoFmt}` : ''
    const align = f.align || 'center'
    const jc    = align === 'center' ? 'center' : 'flex-start'
    return `<div style="position:absolute;top:${f.top}mm;left:${f.left}mm;width:${f.width}mm;height:${f.height}mm;font-size:${f.fontSize}pt;line-height:1.2;overflow:hidden;word-wrap:break-word;display:flex;align-items:center;justify-content:${jc};text-align:${align};">${text}</div>`
  }).join('')
  return `<div style="position:relative;width:${labelW}mm;height:${paperH}mm;overflow:hidden;box-sizing:border-box;display:inline-block;vertical-align:top;">${fieldDivs}</div>`
}

function buildPrintHtml(labels, layout) {
  const { paperW, paperH, cols } = layout
  const labelW = cols === 2 ? paperW / 2 : paperW
  let pages = ''
  for (let i = 0; i < labels.length; i += cols) {
    const group = labels.slice(i, i + cols)
    const isLast = i + cols >= labels.length
    const labelsHtml = group.map(item => buildLabelHtml(item, layout, labelW)).join('')
    pages += `<div style="width:${paperW}mm;height:${paperH}mm;page-break-after:${isLast ? 'auto' : 'always'};overflow:hidden;">${labelsHtml}</div>`
  }
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; font-family: Arial, sans-serif; }
@page { size: ${paperW}mm ${paperH}mm; margin: 0; }
body { background: white; }
</style>
<script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"><\/script>
</head><body>
${pages}
<script>
window.addEventListener('load', function() {
  try {
    document.querySelectorAll('[data-barcode]').forEach(function(el) {
      var code = el.getAttribute('data-barcode')
      if (!code || !window.JsBarcode) return
      JsBarcode(el, code, { format: 'CODE128', displayValue: false, width: parseFloat(el.getAttribute('data-bw')) || 1.5, height: parseFloat(el.getAttribute('data-bh')) || 35, margin: 2, textMargin: 0 })
      // JsBarcode seta width/height em px — captura como viewBox e reseta para 100%
      var w = el.width && el.width.baseVal ? el.width.baseVal.value : 200
      var h = el.height && el.height.baseVal ? el.height.baseVal.value : 60
      if (!el.getAttribute('viewBox')) el.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
      el.setAttribute('width', '100%')
      el.setAttribute('height', '100%')
      el.setAttribute('preserveAspectRatio', 'xMidYMid meet')
    })
  } catch(e) {}
  window.print()
})
<\/script>
</body></html>`
}

export default function EtiquetasPage() {
  const { profile } = useAuth()
  const tenantId = profile?.tenant_id

  const [layout, setLayout] = useState(DEFAULT_LAYOUT)
  const [layoutCarregado, setLayoutCarregado] = useState(false)

  const [datasRaw,   setDatasRaw]   = useState([])
  const [dataFiltro, setDataFiltro] = useState('')
  const [rows,       setRows]       = useState([])
  const [filtro,     setFiltro]     = useState('')
  const [selected,   setSelected]   = useState({})
  const [qtds,       setQtds]       = useState({})
  const [loading,    setLoading]    = useState(false)
  const [err,        setErr]        = useState(null)
  const [gerado,     setGerado]     = useState(false)
  const [mostrarEstoque, setMostrarEstoque] = useState('todos') // 'todos' ou 'com_estoque'

  // Carregar configuração de layout do banco de dados
  useEffect(() => {
    if (!tenantId || layoutCarregado) return

    async function carregarLayout() {
      try {
        const { data, error } = await supabase
          .from('config_etiquetas')
          .select('layout')
          .eq('tenant_id', tenantId)
          .single()

        if (error) {
          // Se não encontrar, usa o padrão
          if (error.code !== 'PGRST116') {
            console.error('Erro ao carregar layout:', error)
          }
          setLayoutCarregado(true)
          return
        }

        if (data?.layout) {
          // Merge com valores padrão para garantir que novos campos existam
          const mergedFields = DEFAULT_LAYOUT.fields.map(df => {
            const sf = (data.layout.fields || []).find(f => f.id === df.id)
            if (!sf) return df
            return {
              ...df, ...sf,
              height:   sf.height   > 0 ? sf.height   : df.height,
              barHeight: sf.barHeight > 0 ? sf.barHeight : df.barHeight ?? 35,
              barcodeW:  sf.barcodeW  > 0 ? sf.barcodeW  : df.barcodeW  ?? 50,
            }
          })
          setLayout({ ...DEFAULT_LAYOUT, ...data.layout, fields: mergedFields })
        }
      } catch (err) {
        console.error('Erro ao carregar layout:', err)
      } finally {
        setLayoutCarregado(true)
      }
    }

    carregarLayout()
  }, [tenantId, layoutCarregado])

  useEffect(() => {
    if (!tenantId) return
    supabase
      .from('produtos')
      .select('created_at')
      .eq('tenant_id', tenantId)
      .not('created_at', 'is', null)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        // Agrupa pelo dia local: um produto cadastrado às 21h não pode
        // aparecer na lista como se fosse do dia seguinte
        const unicas = [...new Set((data || []).map(r => toDateOnly(r.created_at)))]
          .filter(Boolean).slice(0, 90)
        setDatasRaw(unicas)
      })
  }, [tenantId])

  const puxarProdutos = useCallback(async () => {
    setLoading(true); setErr(null); setGerado(false); setRows([])
    try {
      let query = supabase
        .from('produtos')
        .select('id, codigo, produto, modelo, cor, marca, tamanho, preco, preco_promocional, quantidade, ativo')
        .eq('tenant_id', tenantId)
        .eq('ativo', true)

      // Filtra por data de cadastro (se tiver data)
      if (dataFiltro) {
        // Converte o dia local para UTC, que é como o created_at é comparado
        const dataInicio = new Date(`${dataFiltro}T00:00:00`).toISOString()
        const dataFim = new Date(`${dataFiltro}T23:59:59.999`).toISOString()
        query = query.gte('created_at', dataInicio).lte('created_at', dataFim)
      }

      query = query.order('created_at', { ascending: false }).limit(500)

      const { data, error } = await query
      if (error) throw error

      const allRows = (data || []).map(r => ({
        uid:       r.id,
        codigo:    r.codigo || '',
        desc:      [r.produto, r.modelo, r.cor, r.marca, r.tamanho ? `(${r.tamanho})` : null].filter(Boolean).join(' '),
        preco:     r.preco_promocional || r.preco,
        precoFmt:  fmtPreco(r.preco_promocional || r.preco),
        quantidade: r.quantidade || 0,
      }))

      setRows(allRows)
      const sel = {}; const q = {}
      allRows.forEach(r => {
        sel[r.uid] = true
        q[r.uid] = r.quantidade || 0
      })
      setSelected(sel); setQtds(q); setGerado(true)
    } catch (e) {
      setErr(e.message || 'Erro ao carregar.')
    } finally {
      setLoading(false)
    }
  }, [tenantId, dataFiltro])

  // Filtro em tempo real dos produtos já carregados
  const rowsFiltrados = useMemo(() => {
    let filtered = rows

    // Filtro por estoque
    if (mostrarEstoque === 'com_estoque') {
      filtered = filtered.filter(r => r.quantidade > 0)
    }

    // Filtro por texto
    if (filtro.trim()) {
      const termos = filtro.toLowerCase().split(',').map(t => t.trim()).filter(Boolean)
      filtered = filtered.filter(r => {
        const txt = [r.desc, r.codigo, r.precoFmt].join(' ').toLowerCase()
        return termos.every(t => txt.includes(t))
      })
    }

    return filtered
  }, [rows, filtro, mostrarEstoque])

  const allChecked = rowsFiltrados.length > 0 && rowsFiltrados.every(r => selected[r.uid])

  function toggleAll() {
    const next = !allChecked
    setSelected(prev => {
      const updated = { ...prev }
      rowsFiltrados.forEach(r => { updated[r.uid] = next })
      return updated
    })
  }

  // Salvar configuração de layout no banco de dados
  useEffect(() => {
    if (!tenantId || !layoutCarregado) return

    async function salvarLayout() {
      try {
        const { error } = await supabase
          .from('config_etiquetas')
          .upsert({
            tenant_id: tenantId,
            layout: layout,
            updated_at: new Date().toISOString()
          }, {
            onConflict: 'tenant_id'
          })

        if (error) {
          console.error('Erro ao salvar layout:', error)
        }
      } catch (err) {
        console.error('Erro ao salvar layout:', err)
      }
    }

    // Debounce: espera 1 segundo antes de salvar para não fazer muitas requisições
    const timer = setTimeout(() => {
      salvarLayout()
    }, 1000)

    return () => clearTimeout(timer)
  }, [layout, tenantId, layoutCarregado])

  function updatePaper(key, val) {
    setLayout(prev => ({ ...prev, [key]: parseFloat(val) || 0 }))
  }

  function preconfigurar() {
    const labelW = layout.cols === 2 ? layout.paperW / 2 : layout.paperW
    const H = layout.paperH
    const W = labelW
    const m = Math.max(1, Math.round(W * 0.03))
    const fw = Math.round(W - m * 2)
    const r = v => Math.round(v * 10) / 10
    setLayout(prev => ({
      ...prev,
      fields: prev.fields.map(f => {
        if (f.id === 'textoLivre')      return { ...f, top: r(H*0.03), left: m, width: fw, height: r(H*0.13), fontSize: Math.max(7, Math.round(H*0.14)) }
        if (f.id === 'codigo')          return { ...f, top: r(H*0.16), left: m, width: fw, height: r(H*0.11), fontSize: Math.max(7, Math.round(H*0.12)) }
        if (f.id === 'produtoCompleto') return { ...f, top: r(H*0.27), left: m, width: fw, height: r(H*0.14), fontSize: Math.max(6, Math.round(H*0.08)) }
        if (f.id === 'barcode')         return { ...f, top: r(H*0.41), left: m, width: fw, height: r(H*0.33), barHeight: Math.round(H*0.28), barcodeW: Math.round(W*0.82) }
        if (f.id === 'preco')           return { ...f, top: r(H*0.76), left: m, width: fw, height: r(H*0.20), fontSize: Math.max(10, Math.round(H*0.17)) }
        return f
      })
    }))
  }

  function updateField(idx, key, val) {
    setLayout(prev => {
      const fields = [...prev.fields]
      fields[idx] = { ...fields[idx], [key]: val }
      return { ...prev, fields }
    })
  }

  function moveField(idx, dir) {
    setLayout(prev => {
      const fields = [...prev.fields]
      const target = idx + dir
      if (target < 0 || target >= fields.length) return prev
      ;[fields[idx], fields[target]] = [fields[target], fields[idx]]
      return { ...prev, fields }
    })
  }

  function imprimir() {
    const selecionados = rowsFiltrados.filter(r => selected[r.uid])
    if (!selecionados.length) { setErr('Selecione ao menos um item.'); return }

    // Ordena por código (crescente)
    const ordenados = selecionados.sort((a, b) => {
      const codigoA = parseInt(a.codigo) || 0
      const codigoB = parseInt(b.codigo) || 0
      return codigoA - codigoB
    })

    const labels = []
    ordenados.forEach(r => {
      const qty = Math.max(1, parseInt(qtds[r.uid]) || 1)
      for (let i = 0; i < qty; i++) labels.push(r)
    })
    const html = buildPrintHtml(labels, layout)
    const win = window.open('', '_blank')
    if (!win) { setErr('Pop-ups bloqueados. Permita pop-ups para imprimir.'); return }
    win.document.write(html)
    win.document.close()
  }

  function limpar() {
    setDataFiltro(''); setRows([])
    setGerado(false); setSelected({}); setQtds({}); setFiltro(''); setErr(null)
  }

  return (
    <AppShell flush hideTitle>
      <div className="eti-page">

        {/* ── Sidebar ── */}
        <aside className="eti-sidebar">
          <div className="eti-sidebar-title">Layout da Etiqueta</div>

          <div className="eti-section">
            <div className="eti-section-label">PAPEL (mm)</div>
            <div className="eti-grid2">
              <div className="eti-pi">
                <label>Largura</label>
                <input type="number" value={layout.paperW} min={10} max={300}
                  onChange={e => updatePaper('paperW', e.target.value)} />
              </div>
              <div className="eti-pi">
                <label>Altura</label>
                <input type="number" value={layout.paperH} min={10} max={300}
                  onChange={e => updatePaper('paperH', e.target.value)} />
              </div>
            </div>
          </div>

          <div className="eti-section">
            <div className="eti-section-label">COLUNAS</div>
            <div className="eti-cols-btns">
              <button className={`eti-col-btn${layout.cols === 1 ? ' active' : ''}`}
                onClick={() => setLayout(p => ({ ...p, cols: 1 }))}>1 coluna</button>
              <button className={`eti-col-btn${layout.cols === 2 ? ' active' : ''}`}
                onClick={() => setLayout(p => ({ ...p, cols: 2 }))}>2 colunas</button>
            </div>
          </div>

          <button
            onClick={preconfigurar}
            style={{ width: '100%', padding: '9px 0', marginBottom: 12, borderRadius: 7, border: '1px solid rgba(96,165,250,.5)', background: 'rgba(96,165,250,.12)', color: '#60a5fa', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
          >
            Pré-configurar campos automaticamente
          </button>

          <div className="eti-section-label">CAMPOS</div>

          {layout.fields.map((f, i) => (
            <div key={f.id} className="eti-field-card">
              <div className="eti-field-header">
                <label className="eti-field-toggle">
                  <input type="checkbox" className="switch-sm" checked={f.show}
                    onChange={e => updateField(i, 'show', e.target.checked)} />
                  <span>{f.label}</span>
                </label>
                <div className="eti-move-btns">
                  <button className="eti-move-btn" onClick={() => moveField(i, -1)} disabled={i === 0}>▲</button>
                  <button className="eti-move-btn" onClick={() => moveField(i, 1)} disabled={i === layout.fields.length - 1}>▼</button>
                </div>
              </div>
              {f.show && (
                <div className="eti-field-body">
                  {f.id === 'textoLivre' && (
                    <input className="eti-text-input" type="text" value={f.text}
                      onChange={e => updateField(i, 'text', e.target.value)}
                      placeholder="Texto fixo..." />
                  )}
                  <div className="eti-grid2">
                    <div className="eti-pi"><label>Topo</label>
                      <input type="number" value={f.top} onChange={e => updateField(i, 'top', parseFloat(e.target.value) || 0)} /></div>
                    <div className="eti-pi"><label>Marg.E</label>
                      <input type="number" value={f.left} onChange={e => updateField(i, 'left', parseFloat(e.target.value) || 0)} /></div>
                    <div className="eti-pi"><label>Larg</label>
                      <input type="number" value={f.width} onChange={e => updateField(i, 'width', parseFloat(e.target.value) || 0)} /></div>
                    <div className="eti-pi"><label>Alt (mm)</label>
                      <input type="number" value={f.height} onChange={e => updateField(i, 'height', parseFloat(e.target.value) || 0)} /></div>
                    {f.id !== 'barcode' && (
                      <div className="eti-pi"><label>Fonte (pt)</label>
                        <input type="number" value={f.fontSize} onChange={e => updateField(i, 'fontSize', parseFloat(e.target.value) || 0)} /></div>
                    )}
                    {f.id === 'barcode' && (<>
                      <div className="eti-pi"><label>Esp. barra</label>
                        <input type="number" step="0.1" value={f.barWidth}
                          onChange={e => updateField(i, 'barWidth', parseFloat(e.target.value) || 1)} /></div>
                      <div className="eti-pi"><label>Alt barras (px)</label>
                        <input type="number" min={5} value={f.barHeight ?? 35}
                          onChange={e => updateField(i, 'barHeight', parseFloat(e.target.value) || 20)} /></div>
                      <div className="eti-pi"><label>Larg cód (mm)</label>
                        <input type="number" min={5} value={f.barcodeW ?? 50}
                          onChange={e => updateField(i, 'barcodeW', parseFloat(e.target.value) || 20)} /></div>
                    </>)}
                  </div>
                  {f.id !== 'barcode' && (
                    <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                      <button
                        className={`eti-col-btn${(f.align || 'center') === 'left' ? ' active' : ''}`}
                        onClick={() => updateField(i, 'align', 'left')}
                        style={{ flex: 1 }}>
                        ≡ Esquerda
                      </button>
                      <button
                        className={`eti-col-btn${(f.align || 'center') === 'center' ? ' active' : ''}`}
                        onClick={() => updateField(i, 'align', 'center')}
                        style={{ flex: 1 }}>
                        ⊙ Centro
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

        </aside>

        {/* ── Content ── */}
        <div className="eti-content">

          {/* Toolbar */}
          <div className="sacol-toolbar">
            <div className="sacol-field" style={{ flex: '0 0 160px' }}>
              <label>DATA DE CADASTRO</label>
              <DateSearchInput value={dataFiltro} onChange={setDataFiltro}
                options={datasRaw} placeholder="DD/MM/AAAA" />
            </div>
            <div className="sacol-field" style={{ flex: '0 0 auto' }}>
              <label>ESTOQUE</label>
              <div style={{ display: 'flex', gap: 4, height: 44 }}>
                <button
                  className={`sacol-btn${mostrarEstoque === 'todos' ? ' sacol-btn-green' : ' sacol-btn-ghost'}`}
                  onClick={() => setMostrarEstoque('todos')}
                  style={{ fontSize: 13, padding: '0 12px' }}
                >
                  Todos
                </button>
                <button
                  className={`sacol-btn${mostrarEstoque === 'com_estoque' ? ' sacol-btn-green' : ' sacol-btn-ghost'}`}
                  onClick={() => setMostrarEstoque('com_estoque')}
                  style={{ fontSize: 13, padding: '0 12px' }}
                >
                  Com Estoque
                </button>
              </div>
            </div>
            <div className="sacol-field" style={{ flex: 1, minWidth: 300 }}>
              <label>BUSCA (filtra em tempo real)</label>
              <input
                className="eti-filter-input"
                type="text"
                value={filtro}
                onChange={e => setFiltro(e.target.value)}
                placeholder="Digite para filtrar: código, nome, cor, marca... (separe termos por vírgula)"
                style={{
                  height: 44,
                  fontSize: 13,
                  background: 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: 8,
                  padding: '0 12px',
                  color: '#e8eaed'
                }}
              />
            </div>
            <div className="sacol-actions">
              <button className="sacol-btn sacol-btn-green" onClick={puxarProdutos}
                disabled={loading}>
                {loading ? 'Carregando…' : 'Puxar'}
              </button>
              <button className="sacol-btn sacol-btn-blue" onClick={imprimir} disabled={!gerado}>
                Imprimir
              </button>
              <button className="sacol-btn sacol-btn-ghost" onClick={limpar}>
                Limpar
              </button>
            </div>
            {err && <span style={{ color: '#f28b82', fontSize: 13, alignSelf: 'center' }}>{err}</span>}
          </div>

          {/* Table */}
          <div className="eti-table-wrap">
            {!gerado && (
              <div className="pedidos-placeholder">Clique em Puxar para carregar os produtos.</div>
            )}
            {gerado && rowsFiltrados.length === 0 && (
              <div className="pedidos-placeholder">Nenhum produto encontrado.</div>
            )}
            {gerado && rowsFiltrados.length > 0 && (
              <table className="eti-table">
                <thead>
                  <tr>
                    <th style={{ width: 36 }}>
                      <input type="checkbox" className="check-selecao" checked={allChecked} onChange={toggleAll} />
                    </th>
                    <th style={{ width: 64 }}>QTD</th>
                    <th>DESCRIÇÃO</th>
                    <th style={{ width: 84 }}>PREÇO</th>
                    <th style={{ width: 100 }}>CÓDIGO</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsFiltrados.map(r => (
                    <tr key={r.uid} className={selected[r.uid] ? '' : 'eti-row-off'}>
                      <td>
                        <input type="checkbox" className="check-selecao" checked={!!selected[r.uid]}
                          onChange={e => setSelected(prev => ({ ...prev, [r.uid]: e.target.checked }))} />
                      </td>
                      <td style={{ textAlign: 'center', fontWeight: r.quantidade === 0 ? 400 : 700, color: r.quantidade === 0 ? '#888' : '#e8eaed' }}>
                        {r.quantidade}
                      </td>
                      <td>{r.desc}</td>
                      <td>{r.precoFmt}</td>
                      <td>{r.codigo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  )
}
