import { useEffect, useState } from 'react'
import MeuContato from '../../pages/portal/MeuContato'

// Balão desenhado em SVG, não emoji: emoji muda de forma em cada sistema e
// alguns Android o pintam de azul escuro, que some no fundo do botão.
function IconeBalao() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Botão de contato que acompanha a cliente em todas as abas do portal.
 *
 * Abre a mesma tela da aba Contato dentro de um painel, para que ela possa
 * perguntar sem perder de vista a sacolinha ou o frete que estava olhando.
 *
 * - naoLidas: badge com o que a loja respondeu e ela ainda não leu
 * - escondido: some quando a aba Contato já está aberta (seria o mesmo botão)
 * - onFechado: o pai recarrega o contador, porque ler as mensagens zera
 */
export default function ContatoFlutuante({
  nomeEmpresa, naoLidas = 0, escondido = false, onFechado,
}) {
  const [aberto, setAberto] = useState(false)

  function fechar() {
    setAberto(false)
    onFechado?.()
  }

  // Esc fecha, e o fundo para de rolar enquanto o painel está aberto: no
  // celular ele ocupa a tela inteira e a página de trás rolando por baixo
  // leva a cliente para outro lugar quando ela fecha.
  useEffect(() => {
    if (!aberto) return
    const aoTeclar = e => { if (e.key === 'Escape') fechar() }
    const overflowAnterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', aoTeclar)
    return () => {
      document.body.style.overflow = overflowAnterior
      window.removeEventListener('keydown', aoTeclar)
    }
  }, [aberto]) // eslint-disable-line

  if (escondido && !aberto) return null

  return (
    <>
      {!aberto && (
        <button
          className={`portal-fab${naoLidas > 0 ? ' tem-novas' : ''}`}
          onClick={() => setAberto(true)}
          title="Falar com a loja"
          aria-label={naoLidas > 0
            ? `Falar com a loja — ${naoLidas} mensagem${naoLidas > 1 ? 's' : ''} nova${naoLidas > 1 ? 's' : ''}`
            : 'Falar com a loja'}
        >
          <IconeBalao />
          <span className="portal-fab-texto">Falar com a loja</span>
          {naoLidas > 0 && (
            <span className="portal-fab-badge">{naoLidas > 9 ? '9+' : naoLidas}</span>
          )}
        </button>
      )}

      {aberto && (
        <div className="portal-chat-overlay" onClick={fechar}>
          <div
            className="portal-chat-painel"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Falar com a loja"
          >
            <div className="portal-chat-topo">
              <span className="portal-chat-titulo">
                Falar com {nomeEmpresa || 'a loja'}
              </span>
              <button className="portal-chat-fechar" onClick={fechar} aria-label="Fechar">
                ×
              </button>
            </div>
            <div className="portal-chat-corpo">
              <MeuContato emModal nomeEmpresa={nomeEmpresa} />
            </div>
          </div>
        </div>
      )}
    </>
  )
}
