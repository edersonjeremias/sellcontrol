import { useState, useEffect, useRef } from 'react'
import { usePortalToast } from '../../components/portal/PortalToast'
import {
  portalCriarConversa, portalGetConversas,
  portalGetMensagens, portalResponder, portalMarcarLida,
} from '../../services/conversasService'
import { ASSUNTOS_DISPONIVEIS } from '../../services/assuntosService'
import { mensagemErro } from '../../lib/erroPortal'
import {
  useAnexos, BotaoAnexo, PreviaAnexos, AnexosMensagem, arquivosDoEvento,
} from '../../components/ui/Anexos'
import { portalSb } from '../../lib/portalSupabase'

function fmtHora(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })
}

const STATUS_LABEL = {
  Novo:                'Novo',
  Orçamento:           'Orçamento',
  Negociação:          'Negociação',
  'Aguardando Resposta':'Aguard. Resposta',
  Encerrado:           'Encerrado',
}
const STATUS_COR = {
  Novo:                '#8ab4f8',
  Orçamento:           '#fbbc04',
  Negociação:          '#c58af9',
  'Aguardando Resposta':'#f28b82',
  Encerrado:           '#81c995',
}

// ── Thread de mensagens ────────────────────────────────────────
function ThreadConversa({ conversa, instagram, onVoltar, nomeEmpresa, emModal }) {
  const toast = usePortalToast()
  const [msgs, setMsgs]       = useState([])
  const [texto, setTexto]     = useState('')
  const [enviando, setEnviando] = useState(false)
  const [arrastando, setArrastando] = useState(false)
  const endRef = useRef(null)
  const containerRef = useRef(null)
  const anexos = useAnexos({
    pasta:'contatos', client: portalSb,
    onErro: msg => toast(msg, 'error', 5000),
  })

  useEffect(() => {
    portalGetMensagens(conversa.id).then(setMsgs).catch(() => {})
    // Marca como lida ao abrir
    if (conversa.nao_lidas_cliente > 0) {
      portalMarcarLida(conversa.id).catch(() => {})
    }
  }, [conversa.id, conversa.nao_lidas_cliente])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior:'smooth' })
  }, [msgs])

  // Previne scroll da página quando teclado abre
  useEffect(() => {
    if (emModal) return   // no painel quem trava o fundo é o próprio modal
    const preventScroll = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        e.preventDefault()
      }
    }
    window.addEventListener('touchmove', preventScroll, { passive: false })
    return () => window.removeEventListener('touchmove', preventScroll)
  }, [emModal])

  async function enviar() {
    if ((!texto.trim() && !anexos.temAnexos) || enviando) return
    setEnviando(true)
    try {
      const arquivos = await anexos.subir()
      await portalResponder(conversa.id, texto.trim(), arquivos)
      setTexto('')
      anexos.limpar()
      const novas = await portalGetMensagens(conversa.id)
      setMsgs(novas)
    } catch (err) { console.error(err); toast(mensagemErro(err, 'Erro ao enviar mensagem'), 'error', 7000) }
    setEnviando(false)
  }

  const cor = STATUS_COR[conversa.coluna] || '#8ab4f8'

  return (
    <div style={emModal
      ? { position:'absolute', inset:0, display:'flex', flexDirection:'column', background:'var(--p-bg)', zIndex:2 }
      : { position:'fixed', top:'104px', left:0, right:0, bottom:0, display:'flex', flexDirection:'column', background:'var(--p-bg)' }}>
      {/* Header */}
      <div style={{ position:'sticky', top:0, zIndex:99, display:'flex', alignItems:'center', gap:10, padding:'12px 16px', borderBottom:'1px solid var(--p-border)', flexShrink:0, background:'var(--p-bg)' }}>
        <button onClick={onVoltar} style={{ background:'none', border:'none', color:'var(--p-blue)', cursor:'pointer', fontSize:18, lineHeight:1, padding:0 }}>←</button>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:14, fontWeight:700, color:'var(--p-text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
            {conversa.assunto}
          </div>
        </div>
        <span style={{ fontSize:11, fontWeight:700, color:cor, background:`${cor}22`, padding:'3px 10px', borderRadius:20, whiteSpace:'nowrap' }}>
          {STATUS_LABEL[conversa.coluna] || conversa.coluna}
        </span>
      </div>

      {/* Mensagens com scroll - ÁREA ROLÁVEL */}
      <div style={{ flex:1, overflowY:'auto', overflowX:'hidden', display:'flex', flexDirection:'column', gap:10, padding:'12px 16px', WebkitOverflowScrolling:'touch' }}>
        {msgs.map(m => {
          const isCliente = m.remetente === 'cliente'
          return (
            <div key={m.id} style={{ display:'flex', flexDirection:'column', alignItems: isCliente ? 'flex-end' : 'flex-start' }}>
              <div style={{
                maxWidth:'85%', padding:'10px 14px',
                borderRadius: isCliente ? '14px 14px 2px 14px' : '14px 14px 14px 2px',
                background: isCliente ? 'var(--p-blue)' : 'var(--p-card)',
                color: isCliente ? '#0f0f0f' : 'var(--p-text)',
                fontSize:14, lineHeight:1.5,
                display:'flex', flexDirection:'column', gap:6,
              }}>
                {m.texto ? <span style={{ whiteSpace:'pre-wrap' }}>{m.texto}</span> : null}
                <AnexosMensagem anexos={m.anexos} tema="portal" />
              </div>
              <span style={{ fontSize:10, color:'var(--p-muted)', marginTop:3 }}>
                {isCliente ? 'Você' : (m.autor_nome || nomeEmpresa || 'Loja')} · {fmtHora(m.created_at)}
              </span>
            </div>
          )
        })}
        {msgs.length === 0 && (
          <p style={{ color:'var(--p-muted)', textAlign:'center', fontSize:13 }}>Sem mensagens ainda.</p>
        )}
        <div ref={endRef} />
      </div>

      {/* Input resposta - FIXO NA BASE */}
      {conversa.encerrado ? (
        <div style={{ padding:'12px 16px', paddingBottom:'env(safe-area-inset-bottom, 12px)', textAlign:'center', fontSize:12, color:'var(--p-muted)', borderTop:'1px solid var(--p-border)', flexShrink:0, background:'var(--p-bg)' }}>
          Esta conversa foi encerrada.
        </div>
      ) : (
        <div
          style={{
            padding:'8px 16px', paddingBottom:'max(8px, env(safe-area-inset-bottom))',
            borderTop:'1px solid var(--p-border)', flexShrink:0,
            background: arrastando ? 'rgba(138,180,248,0.08)' : 'var(--p-bg)',
          }}
          onDragOver={e => { e.preventDefault(); setArrastando(true) }}
          onDragLeave={() => setArrastando(false)}
          onDrop={e => {
            e.preventDefault(); setArrastando(false)
            const files = arquivosDoEvento(e)
            if (files.length) anexos.adicionar(files)
          }}
        >
          <div style={{ display:'flex', gap:8 }}>
            <textarea
              value={texto}
              onChange={e => setTexto(e.target.value)}
              onKeyDown={e => { if (e.key==='Enter' && !e.shiftKey) { e.preventDefault(); enviar() } }}
              onPaste={e => {
                const files = arquivosDoEvento(e)
                if (files.length) { e.preventDefault(); anexos.adicionar(files) }
              }}
              placeholder={arrastando ? 'Solte o arquivo aqui…' : 'Responder…'}
              rows={2}
              style={{ flex:1, background:'var(--p-input)', border:'1px solid var(--p-border)', borderRadius:10, color:'var(--p-text)', padding:'10px 14px', fontSize:14, resize:'none', outline:'none', maxHeight:80 }}
            />
            <BotaoAnexo onArquivos={anexos.adicionar} disabled={enviando} tema="portal" />
            <button onClick={enviar} disabled={enviando || (!texto.trim() && !anexos.temAnexos)}
              className="portal-btn portal-btn-blue"
              style={{ alignSelf:'stretch', minWidth:60, fontSize:13 }}>
              {enviando ? '…' : '➤'}
            </button>
          </div>
          <PreviaAnexos itens={anexos.itens} onRemover={anexos.remover} tema="portal" subindo={enviando} />
        </div>
      )}
    </div>
  )
}

// ── Formulário de nova conversa ────────────────────────────────
function NovaConversa({ onEnviada, onCancelar }) {
  const toast = usePortalToast()
  const [assunto, setAssunto] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [enviando, setEnviando] = useState(false)
  const anexos = useAnexos({
    pasta:'contatos', client: portalSb,
    onErro: msg => toast(msg, 'error', 5000),
  })

  async function enviar() {
    if (!assunto.trim() || (!mensagem.trim() && !anexos.temAnexos)) {
      return toast('Preencha assunto e mensagem.', 'error')
    }
    setEnviando(true)
    try {
      const arquivos = await anexos.subir()
      await portalCriarConversa(assunto.trim(), mensagem.trim(), arquivos)
      anexos.limpar()
      toast('Mensagem enviada!', 'success')
      onEnviada()
    } catch (err) { console.error(err); toast(mensagemErro(err, 'Erro ao enviar'), 'error', 7000) }
    setEnviando(false)
  }

  return (
    <div>
      <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:16 }}>
        <button onClick={onCancelar} style={{ background:'none', border:'none', color:'var(--p-blue)', cursor:'pointer', fontSize:18, padding:0 }}>←</button>
        <h3 style={{ margin:0, fontSize:16, color:'var(--p-text)' }}>Nova Mensagem</h3>
      </div>
      <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
        <div>
          <label style={{ fontSize:11, fontWeight:700, color:'var(--p-muted)', textTransform:'uppercase', display:'block', marginBottom:6 }}>Assunto *</label>
          <select value={assunto} onChange={e => setAssunto(e.target.value)}
            style={{ width:'100%', background:'var(--p-input)', border:'1px solid var(--p-border)', borderRadius:10, color:'var(--p-text)', padding:'12px 14px', fontSize:14, outline:'none', boxSizing:'border-box', cursor:'pointer' }}>
            <option value="">Selecione o assunto...</option>
            {ASSUNTOS_DISPONIVEIS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label style={{ fontSize:11, fontWeight:700, color:'var(--p-muted)', textTransform:'uppercase', display:'block', marginBottom:6 }}>Mensagem *</label>
          <textarea value={mensagem} onChange={e => setMensagem(e.target.value)} rows={5} placeholder="Escreva sua mensagem aqui…"
            onPaste={e => {
              const files = arquivosDoEvento(e)
              if (files.length) { e.preventDefault(); anexos.adicionar(files) }
            }}
            style={{ width:'100%', background:'var(--p-input)', border:'1px solid var(--p-border)', borderRadius:10, color:'var(--p-text)', padding:'12px 14px', fontSize:14, resize:'none', outline:'none', boxSizing:'border-box' }} />
        </div>

        {/* Anexos */}
        <div
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault()
            const files = arquivosDoEvento(e)
            if (files.length) anexos.adicionar(files)
          }}
        >
          <label style={{ fontSize:11, fontWeight:700, color:'var(--p-muted)', textTransform:'uppercase', display:'block', marginBottom:6 }}>Anexos</label>
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <BotaoAnexo onArquivos={anexos.adicionar} disabled={enviando} tema="portal" titulo="Anexar foto ou PDF" />
            <span style={{ fontSize:11, color:'var(--p-muted)' }}>Foto ou PDF — até 10MB cada</span>
          </div>
          <PreviaAnexos itens={anexos.itens} onRemover={anexos.remover} tema="portal" subindo={enviando} />
        </div>

        <div style={{ display:'flex', gap:10 }}>
          <button onClick={onCancelar} className="portal-btn" style={{ flex:1, background:'var(--p-card)', color:'var(--p-muted)' }}>Cancelar</button>
          <button onClick={enviar} disabled={enviando} className="portal-btn portal-btn-green" style={{ flex:2 }}>
            {enviando ? 'Enviando…' : 'Enviar Mensagem'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════
export default function MeuContato({ onAtualizar, nomeEmpresa, emModal = false }) {
  const toast = usePortalToast()
  const [conversas,   setConversas]   = useState([])
  const [loading,     setLoading]     = useState(true)
  const [tela,        setTela]        = useState('lista')  // 'lista' | 'nova' | 'thread'
  const [selConv,     setSelConv]     = useState(null)

  async function carregar() {
    setLoading(true)
    try {
      const convs = await portalGetConversas()
      setConversas(convs)
      // Notifica o pai sobre o total de não lidas
      if (onAtualizar) {
        const total = convs.reduce((s, c) => s + (c.nao_lidas_cliente || 0), 0)
        if (total === 0) onAtualizar()
      }
    }
    catch { toast('Erro ao carregar conversas.', 'error') }
    setLoading(false)
  }

  useEffect(() => { carregar() }, []) // eslint-disable-line

  if (loading) return <div className="portal-loading">Carregando…</div>

  return (
    <div style={emModal
      ? { position:'relative', height:'100%', display:'flex', flexDirection:'column', overflow:'hidden' }
      : { position:'relative', minHeight:'calc(100vh - 104px)' }}>

      {tela === 'nova' && (
        <div className="portal-content" style={emModal ? { flex:1, overflowY:'auto', minHeight:0 } : undefined}>
          <NovaConversa
            onEnviada={() => { carregar(); setTela('lista') }}
            onCancelar={() => setTela('lista')}
          />
        </div>
      )}

      {tela === 'thread' && selConv && (
        <ThreadConversa
          conversa={selConv}
          emModal={emModal}
          nomeEmpresa={nomeEmpresa}
          onVoltar={() => { setTela('lista'); carregar() }}
        />
      )}

      {tela === 'lista' && (
        <>
          {/* Botão nova mensagem - FIXO */}
          <div style={{ position:'sticky', top: emModal ? 0 : '104px', zIndex:98, background:'var(--p-bg)', padding:'14px 16px', borderBottom:'1px solid var(--p-border)', flexShrink:0 }}>
            <button onClick={() => setTela('nova')} className="portal-btn portal-btn-green"
              style={{ width:'100%', fontSize:14, padding:'12px' }}>
              Nova Mensagem / Contato
            </button>
          </div>

          {/* Lista de conversas - SEM espaço extra */}
          <div style={emModal
            ? { padding:'14px 16px', flex:1, minHeight:0, overflowY:'auto' }
            : { padding:'14px 16px 0', maxHeight:'calc(100vh - 220px)', overflowY:'auto' }}>
            {conversas.length === 0 ? (
              <div className="portal-empty" style={{ color:'var(--p-muted)' }}>
                Nenhuma conversa ainda. Clique em "Nova Mensagem" para entrar em contato.
              </div>
            ) : (
              <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {conversas.map(c => {
                const cor = STATUS_COR[c.coluna] || '#8ab4f8'
                const temNovas = (c.nao_lidas_cliente || 0) > 0
                return (
                  <div key={c.id}
                    onClick={() => { setSelConv(c); setTela('thread') }}
                    style={{
                      background:'var(--p-card)',
                      border: temNovas ? '1px solid var(--p-blue)' : '1px solid var(--p-border)',
                      borderRadius:12,
                      padding:'14px 16px', cursor:'pointer', transition:'background 0.15s',
                      borderLeft: temNovas ? '3px solid var(--p-blue)' : '3px solid transparent',
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--p-card2)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'var(--p-card)'}
                  >
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:8, flex:1, minWidth:0 }}>
                        <span style={{ fontSize:14, fontWeight:700, color:'var(--p-text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', flex:1 }}>
                          {c.assunto}
                        </span>
                        {temNovas && (
                          <span style={{
                            background:'var(--p-blue)', color:'#0f0f0f', borderRadius:10,
                            fontSize:11, fontWeight:700, padding:'2px 8px', flexShrink:0,
                          }}>
                            {c.nao_lidas_cliente} nova{c.nao_lidas_cliente > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize:11, fontWeight:700, color:cor, background:`${cor}22`, padding:'3px 10px', borderRadius:20, whiteSpace:'nowrap', flexShrink:0, marginLeft:8 }}>
                        {STATUS_LABEL[c.coluna] || c.coluna}
                      </span>
                    </div>
                    {c.ultima_msg && (
                      <div style={{ fontSize:13, color:'var(--p-muted)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {c.ultima_msg}
                      </div>
                    )}
                    <div style={{ fontSize:11, color:'var(--p-muted)', marginTop:4 }}>
                      {fmtHora(c.updated_at)}
                      {c.encerrado && <span style={{ marginLeft:8, color:'var(--p-green)' }}>· Encerrado</span>}
                    </div>
                  </div>
                )
              })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
