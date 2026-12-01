import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useApp } from '../../context/AppContext'
import AppShell from '../../components/ui/AppShell'
import { getFuncionarios, getDestinoWhats, setDestinoWhats, getEmpresaDocumentos } from '../../services/rhService'
import { getConfig } from '../../services/configService'
import AbaFuncionarios from './AbaFuncionarios'
import AbaVales from './AbaVales'
import AbaOcorrencias from './AbaOcorrencias'
import AbaValeTransporte from './AbaValeTransporte'
import AbaPonto from './AbaPonto'
import './rh.css'

const ABAS = [
  ['funcionarios', 'Funcionários'],
  ['vales',        'Vales e Pagamentos'],
  ['ocorrencias',  'Faltas e Atrasos'],
  ['vt',           'Vale Transporte'],
  ['ponto',        'Ponto'],
]

export default function RhPage() {
  const { profile }   = useAuth()
  const { showToast } = useApp()
  const tenantId      = profile?.tenant_id

  const [aba,          setAba]          = useState('funcionarios')
  const [destinoWhats, setDestinoWhatsUI] = useState(getDestinoWhats)
  const [funcionarios, setFuncionarios] = useState([])
  const [semTabela,    setSemTabela]    = useState(false)
  const [carregando,   setCarregando]   = useState(true)
  const [empresa,      setEmpresa]      = useState(null)   // cabeçalho do recibo

  const carregarFuncionarios = useCallback(async () => {
    if (!tenantId) return
    setCarregando(true)
    try {
      const { data, tabelaFalta } = await getFuncionarios(tenantId)
      setFuncionarios(data)
      setSemTabela(tabelaFalta)
    } catch (e) {
      showToast('Erro ao carregar funcionários: ' + e.message, 'error')
    }
    setCarregando(false)
  }, [tenantId, showToast])

  useEffect(() => { carregarFuncionarios() }, [carregarFuncionarios])

  useEffect(() => {
    if (!tenantId) return
    getConfig(tenantId)
      .then(getEmpresaDocumentos)   // completa o CNPJ pelo cadastro da empresa
      .then(setEmpresa)
      .catch(() => setEmpresa(null))
  }, [tenantId])

  const props = { tenantId, showToast, funcionarios, empresa, recarregarFuncionarios: carregarFuncionarios }

  return (
    <AppShell title="RH" hideTitle>
      <div className="rh-topbar">
        <div className="rh-abas">
          {ABAS.map(([id, label]) => (
            <button
              key={id}
              className={`rh-aba${aba === id ? ' ativa' : ''}`}
              onClick={() => setAba(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="rh-topbar-dir">
          <label htmlFor="rh-destino-whats">Enviar WhatsApp pelo</label>
          <select
            id="rh-destino-whats"
            value={destinoWhats}
            onChange={e => { setDestinoWhatsUI(e.target.value); setDestinoWhats(e.target.value) }}
          >
            <option value="web">WhatsApp Web</option>
            <option value="app">App do WhatsApp</option>
          </select>
        </div>
      </div>

      {semTabela ? (
        <div className="rh-migracao">
          <h4>Migração pendente</h4>
          As tabelas do módulo RH ainda não existem no banco. Rode o arquivo abaixo
          no SQL Editor do Supabase e recarregue a página.
          <code>supabase/migrations/20261031_create_rh.sql</code>
        </div>
      ) : (
        <>
          {aba === 'funcionarios' && <AbaFuncionarios {...props} carregando={carregando} />}
          {aba === 'vales'        && <AbaVales {...props} />}
          {aba === 'ocorrencias'  && <AbaOcorrencias {...props} />}
          {aba === 'vt'           && <AbaValeTransporte {...props} />}
          {aba === 'ponto'        && <AbaPonto {...props} profile={profile} />}
        </>
      )}
    </AppShell>
  )
}
