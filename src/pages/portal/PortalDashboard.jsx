import { useState, useEffect, useCallback } from 'react'
import { usePortalAuth } from '../../context/PortalAuthContext'
import { portalGetConversas } from '../../services/conversasService'
import ContatoFlutuante from '../../components/portal/ContatoFlutuante'
import MinhaSacolinha from './MinhaSacolinha'
import MeuCadastro    from './MeuCadastro'
import MeuContato     from './MeuContato'
import MeusEnderecos  from './MeusEnderecos'
import MeuFrete       from './MeuFrete'

const TABS = [
  { id: 'sacola',    label: '🛍 Sacolinha' },
  { id: 'frete',     label: '🚚 Frete'     },
  { id: 'enderecos', label: '📍 Endereços' },
  { id: 'contato',   label: '✉ Contato'    },
  { id: 'cadastro',  label: '👤 Cadastro'  },
]

export default function PortalDashboard({ nomeEmpresa = 'Portal' }) {
  const { cliente, logout } = usePortalAuth()
  const [aba, setAba]       = useState('sacola')
  const [totalNovas, setTotalNovas] = useState(0)

  // Busca total de mensagens não lidas
  const buscarNovas = useCallback(async () => {
    try {
      const convs = await portalGetConversas()
      const total = convs.reduce((s, c) => s + (c.nao_lidas_cliente || 0), 0)
      setTotalNovas(total)
    } catch {}
  }, [])

  useEffect(() => {
    buscarNovas()
    const interval = setInterval(buscarNovas, 30000) // atualiza a cada 30s
    return () => clearInterval(interval)
  }, [buscarNovas])

  return (
    <div>
      {/* Header */}
      <header className="portal-header">
        <div className="portal-header-logo">{nomeEmpresa}</div>
        <div className="portal-header-right">
          <span className="portal-header-insta">
            @{(cliente?.instagram || '').replace('@', '')}
          </span>
          <button className="portal-btn-logout" onClick={logout} title="Sair">
            Sair
          </button>
        </div>
      </header>

      {/* Nav */}
      <nav className="portal-nav">
        {TABS.map(t => (
          <button
            key={t.id}
            className={`portal-nav-btn${aba === t.id ? ' active' : ''}`}
            onClick={() => setAba(t.id)}
            style={{ position:'relative' }}
          >
            {t.label}
            {t.id === 'contato' && totalNovas > 0 && (
              <span style={{
                position:'absolute', top:4, right:4,
                background:'var(--p-red)', color:'#fff',
                borderRadius:10, fontSize:10, fontWeight:700,
                padding:'1px 6px', minWidth:18, textAlign:'center',
              }}>
                {totalNovas}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Conteúdo - SEM padding extra */}
      <div style={{ marginTop: '104px' }}>
        {aba === 'sacola'    && <MinhaSacolinha onIrParaFrete={() => setAba('frete')} />}
        {aba === 'frete'     && <MeuFrete />}
        {aba === 'enderecos' && <MeusEnderecos />}
        {aba === 'contato'   && <MeuContato onAtualizar={() => setTotalNovas(0)} nomeEmpresa={nomeEmpresa} />}
        {aba === 'cadastro'  && <MeuCadastro />}
      </div>

      {/* Atalho para o contato de qualquer aba. Some quando a aba Contato já
          está aberta: seria o mesmo botão duas vezes na tela. */}
      <ContatoFlutuante
        nomeEmpresa={nomeEmpresa}
        naoLidas={totalNovas}
        escondido={aba === 'contato'}
        onFechado={buscarNovas}
      />
    </div>
  )
}
