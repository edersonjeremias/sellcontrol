import { useState } from 'react'
import { linkRastreio } from '../../lib/rastreio'
import { siteUrl } from '../../lib/siteUrl'

// Status do romaneio, na ordem em que acontecem. O portal mostra o MENOS
// avançado do grupo: é o que ainda falta resolver.
const ETAPAS_ROMANEIO = [
  { chave: 'preparando',      texto: 'Em separação',                           cor: 'var(--p-muted)'  },
  { chave: 'pronto',          texto: 'Pronto · aguardando pagamento do frete', cor: 'var(--p-yellow)' },
  { chave: 'frete_cotado',    texto: 'Frete calculado · aguardando pagamento', cor: 'var(--p-yellow)' },
  { chave: 'frete_pago',      texto: 'Frete pago',                             cor: 'var(--p-blue)'   },
  { chave: 'etiqueta_gerada', texto: 'Etiqueta gerada',                        cor: 'var(--p-blue)'   },
  { chave: 'despachado',      texto: 'Despachado',                             cor: 'var(--p-green)'  },
  { chave: 'em_transito',     texto: 'A caminho',                              cor: 'var(--p-green)'  },
  { chave: 'entregue',        texto: 'Entregue',                               cor: 'var(--p-green)'  },
]

function etapaDoGrupo(pecas) {
  const indices = pecas
    .map(p => ETAPAS_ROMANEIO.findIndex(e => e.chave === p.status_romaneio))
    .filter(i => i >= 0)
  return indices.length ? ETAPAS_ROMANEIO[Math.min(...indices)] : null
}

// Entre a etiqueta e o despacho o pacote fica parado esperando quem leva.
// Com a etiqueta já paga, "Etiqueta gerada" sozinho não diz o que falta.
function textoColeta(transportadora) {
  const nome = String(transportadora || '').toLowerCase()
  // Vazio quando o grupo tem pacotes em transportadoras diferentes: aí a
  // frase genérica é a única verdadeira para todos eles.
  if (!nome) return 'Aguardando coleta'
  if (nome.includes('correio')) return 'Aguardando coleta Correios'
  return 'Aguardando coleta Transportadora'
}

// Transportadora das peças que estão nesta etapa — só quando é uma só.
function transportadoraDaEtapa(pecas, chave) {
  const nomes = [...new Set(
    pecas
      .filter(p => p.status_romaneio === chave)
      .map(p => String(p.transportadora || '').trim())
      .filter(Boolean)
  )]
  return nomes.length === 1 ? nomes[0] : ''
}

const STATUS_LABEL = {
  PENDENTE:  'Pendente',
  ENVIADO:   'Enviado',
  REENVIADO: 'Reenviado',
  LEMBRETE:  'Lembrete',
}

function fmtValor(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function fmtData(iso) {
  if (!iso) return ''
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

function statusCss(status) {
  const s = (status || '').toLowerCase()
  if (s.includes('entregue')) return 'entregue'
  if (s.includes('enviado') || s.includes('retirou') || s.includes('retirada')) return 'enviado'
  if (s.includes('produ')) return 'producao'
  return 'separado'
}

function PecaCard({ peca, getStatusOverride }) {
  const statusReal  = peca.status_peca || ''
  const statusExibir = getStatusOverride ? (getStatusOverride(peca) ?? statusReal) : statusReal

  return (
    <div className="portal-peca-card">
      {peca.codigo_peca && (
        <div className="portal-peca-codigo">#{peca.codigo_peca}</div>
      )}
      <div className="portal-peca-desc">
        {peca.descricao_completa || '(sem descrição)'}
      </div>
      {peca.observacao && (
        <div style={{ fontSize:12, color:'var(--p-muted)', fontStyle:'italic' }}>
          {peca.observacao}
        </div>
      )}
      <div className="portal-peca-footer">
        {statusExibir && (
          <span className={`portal-peca-status ${statusCss(statusExibir)}`}>
            {statusExibir}
          </span>
        )}
      </div>
      {peca.romaneio && (
        <div style={{ fontSize:11, color:'var(--p-muted)', marginTop:2 }}>
          Pacote {peca.romaneio}
          {peca.transportadora ? ' · ' + peca.transportadora : ''}
        </div>
      )}
      {peca.rastreio && (
        <a
          href={linkRastreio(peca.rastreio, peca.transportadora)}
          target="_blank"
          rel="noopener noreferrer"
          style={{ display:'inline-block', fontSize:11, color:'var(--p-blue)', marginTop:2, fontWeight:600 }}
        >
          Rastreio: {peca.rastreio}
        </a>
      )}
    </div>
  )
}

function AccordionGroup({ data, pecas, getStatusOverride, debito }) {
  const [open, setOpen] = useState(false)

  const dataFmt = (() => {
    try {
      return new Date(data + 'T00:00').toLocaleDateString('pt-BR', {
        day: '2-digit', month: 'short', year: 'numeric',
      })
    } catch { return data }
  })()

  const etapa = etapaDoGrupo(pecas)
  const coleta = etapa?.chave === 'etiqueta_gerada'
    ? textoColeta(transportadoraDaEtapa(pecas, etapa.chave))
    : null
  const pago = debito?.status_pagamento === 'PAGO'
  const reciboUrl = debito ? siteUrl(`/recibo/${debito.id}`) : null

  return (
    <div className="portal-accordion-group">
      <div className="portal-accordion-header" onClick={() => setOpen(o => !o)}>
        <div className="portal-accordion-info">
          <div className="portal-accordion-data">{dataFmt}</div>
          <div className="portal-accordion-resumo">
            {pecas.length} {pecas.length === 1 ? 'peça' : 'peças'}
          </div>
        </div>

        {/* Cobrança no topo: com muitas peças, no rodapé só se chega rolando tudo.
            Leva ao recibo, e não ao link direto do Mercado Pago: é lá que o
            cliente escolhe PIX ou cartão, aplica cupom e divide o pagamento. */}
        {reciboUrl && (
          <div className="portal-accordion-acoes" onClick={e => e.stopPropagation()}>
            <a
              href={reciboUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`portal-btn portal-btn-sm ${pago ? 'portal-btn-blue' : 'portal-btn-green'}`}
              style={{ textDecoration: 'none' }}
            >
              {pago ? 'Recibo' : 'Pagar'}
            </a>
          </div>
        )}

        {etapa && (
          <div className="portal-accordion-etapas">
            <span className="portal-accordion-etapa" style={{ color: etapa.cor }}>
              {etapa.texto}
            </span>
            {coleta && (
              <span className="portal-accordion-etapa portal-accordion-coleta">
                {coleta}
              </span>
            )}
          </div>
        )}

        <div className="portal-accordion-right">
          {debito && !pago && (
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '4px 12px',
              borderRadius: 20,
              color: 'var(--p-yellow)',
              background: 'rgba(251,188,4,0.12)',
              marginRight: 12,
            }}>
              Aguardando Pagamento
            </span>
          )}
          {debito && pago && (
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '4px 12px',
              borderRadius: 20,
              color: 'var(--p-green)',
              background: 'rgba(129,201,149,0.12)',
              marginRight: 12,
            }}>
              PAGO
            </span>
          )}
          <span className={`portal-accordion-arrow${open ? ' open' : ''}`}>▼</span>
        </div>
      </div>
      {open && (
        <div className="portal-accordion-body">
          {pecas.map(p => (
            <PecaCard key={p.id} peca={p} getStatusOverride={getStatusOverride} />
          ))}

          {/* Seção de pagamento */}
          {debito && (
            <div style={{
              background: 'var(--p-card)',
              border: '1px solid var(--p-border)',
              borderRadius: 10,
              padding: '14px 16px',
              marginTop: 12,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--p-muted)' }}>
                  TOTAL
                </span>
                <span style={{ fontSize: 20, fontWeight: 900, color: pago ? 'var(--p-green)' : 'var(--p-yellow)' }}>
                  {fmtValor(debito.total)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// getStatusOverride: função (peca) => string | null
// Se retornar string, substitui o status_peca para exibição.
// Se null, usa o status real da peça.
export default function AccordionPecas({ pecas, getStatusOverride, debitos = [] }) {
  if (!pecas.length) {
    return <div className="portal-empty">Nenhuma peça encontrada.</div>
  }

  // Agrupar por data_envio (se tiver) ou data_insercao (para peças na sacolinha)
  const grupos = {}
  pecas.forEach(p => {
    const d = (p.data_envio || p.data_insercao || '').slice(0, 10) || '0000-00-00'
    if (!grupos[d]) grupos[d] = []
    grupos[d].push(p)
  })

  const datas = Object.keys(grupos).sort((a, b) => b.localeCompare(a))

  // Encontrar débito correspondente para cada data
  function encontrarDebito(data) {
    return debitos.find(d => d.data?.slice(0, 10) === data)
  }

  return (
    <div>
      {datas.map(d => (
        <AccordionGroup
          key={d}
          data={d}
          pecas={grupos[d]}
          getStatusOverride={getStatusOverride}
          debito={encontrarDebito(d)}
        />
      ))}
    </div>
  )
}
