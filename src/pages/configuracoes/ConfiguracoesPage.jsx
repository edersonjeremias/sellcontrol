import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useApp } from '../../context/AppContext'
import AppShell from '../../components/ui/AppShell'
import {
  getConfig, saveConfig,
  getUsuarios, updateUsuarioRole, ROLES,
} from '../../services/configService'
import {
  getTenantPages, getUserPageIds, saveUserPageAccess,
} from '../../services/authService'
import ConfigAssuntos from './ConfigAssuntos'
import ConfigMenu from './ConfigMenu'
import UserActionsMenu from '../../components/config/UserActionsMenu'
import { emailDeUsername } from '../../lib/emailInterno'
import { postApiInterna } from '../../lib/apiInterna'
import AbaStatusExpedicao from './AbaStatusExpedicao'
import AbaTransportadoras from './AbaTransportadoras'
import AbaIntegracoes from './AbaIntegracoes'
import AbaLoja from './AbaLoja'
import AbaBio from './AbaBio'

const SI = {
  background: 'var(--input-bg)', border: '1px solid var(--border-light)',
  color: 'var(--text-body)', borderRadius: 6, padding: '8px 10px',
  fontSize: 14, width: '100%', colorScheme: 'dark',
}

function TabBtn({ label, active, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        background: 'none', border: 'none', cursor: 'pointer',
        padding: '10px 18px', fontSize: 14, fontWeight: 600,
        color: active ? 'var(--blue)' : 'var(--muted)',
        borderBottom: active ? '2px solid var(--blue)' : '2px solid transparent',
        transition: 'all 0.15s',
      }}
    >
      {label}
    </button>
  )
}

// ── Aba: Configurações da empresa ──────────────────────────────
function AbaConfiguracoes({ tenantId, showToast }) {
  const [form, setForm]         = useState({
    mp_access_token: '',
    desconto_pix_percentual: 0,
    nome_loja: '',
    cnpj: '',
    whatsapp: '',
    email_contato: '',
    link_frete: '',
    mensagem_encerramento_sacolinha: '',
    sacolinha_encerrar_auto: false,
    sacolinha_prazo_dias: 60,
    codigo_automatico: false,
    proximo_codigo: 100,
    produtos_codigo_automatico: false,
    produtos_proximo_codigo: 100,
    produtos_permitir_duplicado: false,
    token_melhor_envio: '',
    melhor_envio_api_url: 'https://sandbox.melhorenvio.com.br',
    margem_frete: 10,
    nota_base: 100,
    nota_peso_atraso_dia: 1,
    nota_teto_atraso: 5,
    nota_peso_cancelamento: 3,
    nota_bonus_em_dia: 1,
    nota_janela_meses: 12,
  })
  // `saveConfig` manda o form inteiro num upsert: coluna que ainda não existe
  // no banco derruba o salvamento da tela TODA. A Vercel publica no push e a
  // migration é aplicada à mão, então existe uma janela entre as duas — e nela
  // esta seção fica escondida e fora do payload, em vez de quebrar o resto.
  const [temNota, setTemNota]   = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [mostrarToken, setMostrarToken] = useState(false)
  const [mostrarTokenME, setMostrarTokenME] = useState(false)
  const [pacotes, setPacotes]   = useState([])
  const [novoPacote, setNovoPacote] = useState('')
  const [salvandoPacote, setSalvandoPacote] = useState(false)

  useEffect(() => {
    if (!tenantId) return
    getConfig(tenantId).then(cfg => {
      console.log('📥 Config carregada do banco:', {
        mp_token: cfg?.mp_access_token?.substring(0, 20) + '...',
        mp_token_length: cfg?.mp_access_token?.length || 0,
        whatsapp: cfg?.whatsapp,
        token_me_length: cfg?.token_melhor_envio?.length || 0
      })
      if (cfg) {
        setTemNota(Object.prototype.hasOwnProperty.call(cfg, 'nota_base'))
        setForm({
          mp_access_token: cfg.mp_access_token || '',
          desconto_pix_percentual: cfg.desconto_pix_percentual || 0,
          nome_loja: cfg.nome_loja || '',
          cnpj: cfg.cnpj || '',
          whatsapp: cfg.whatsapp || '',
          email_contato: cfg.email_contato || '',
          link_frete: cfg.link_frete || '',
          mensagem_encerramento_sacolinha: cfg.mensagem_encerramento_sacolinha || '',
          sacolinha_encerrar_auto: cfg.sacolinha_encerrar_auto || false,
          sacolinha_prazo_dias: cfg.sacolinha_prazo_dias || 60,
          codigo_automatico: cfg.codigo_automatico || false,
          proximo_codigo: cfg.proximo_codigo || 100,
          produtos_codigo_automatico: cfg.produtos_codigo_automatico || false,
          produtos_proximo_codigo: cfg.produtos_proximo_codigo || 100,
          produtos_permitir_duplicado: cfg.produtos_permitir_duplicado || false,
          token_melhor_envio: cfg.token_melhor_envio || '',
          melhor_envio_api_url: cfg.melhor_envio_api_url || 'https://sandbox.melhorenvio.com.br',
          margem_frete: cfg.margem_frete || 10,
          // ?? e não ||: zero aqui é intencional (desligar o peso), e
          // || 1 ressuscitaria o padrão a cada abertura da tela.
          nota_base: cfg.nota_base ?? 100,
          nota_peso_atraso_dia: cfg.nota_peso_atraso_dia ?? 1,
          nota_teto_atraso: cfg.nota_teto_atraso ?? 5,
          nota_peso_cancelamento: cfg.nota_peso_cancelamento ?? 3,
          nota_bonus_em_dia: cfg.nota_bonus_em_dia ?? 1,
          nota_janela_meses: cfg.nota_janela_meses ?? 12,
        })
        setPacotes(cfg.pacotes || [])
      }
    })
  }, [tenantId])

  async function salvarPacotes(lista) {
    setSalvandoPacote(true)
    try {
      await saveConfig(tenantId, { pacotes: lista })
    } catch (e) {
      showToast('Erro ao salvar embalagem: ' + e.message, 'error')
    } finally {
      setSalvandoPacote(false)
    }
  }

  function addPacote() {
    const nome = novoPacote.trim()
    if (!nome || pacotes.includes(nome)) return
    const nova = [...pacotes, nome]
    setPacotes(nova)
    setNovoPacote('')
    salvarPacotes(nova)
  }

  function removePacote(idx) {
    const nova = pacotes.filter((_, i) => i !== idx)
    setPacotes(nova)
    salvarPacotes(nova)
  }

  function moverPacote(idx, dir) {
    const nova = [...pacotes]
    const troca = idx + dir
    if (troca < 0 || troca >= nova.length) return
    ;[nova[idx], nova[troca]] = [nova[troca], nova[idx]]
    setPacotes(nova)
    salvarPacotes(nova)
  }

  async function salvar() {
    setSalvando(true)
    try {
      console.log('🔍 Salvando configurações:', {
        mp_token_length: form.mp_access_token?.length || 0,
        whatsapp: form.whatsapp,
        token_me_length: form.token_melhor_envio?.length || 0
      })
      const payload = { ...form }
      if (!temNota) {
        Object.keys(payload).filter(k => k.startsWith('nota_')).forEach(k => { delete payload[k] })
      }
      await saveConfig(tenantId, payload)
      showToast('Configurações salvas!')
    } catch (e) {
      showToast('Erro ao salvar: ' + e.message, 'error')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div style={{ maxWidth: 520, padding: '24px 0' }}>

      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Nome da Loja</label>
        <input
          type="text"
          value={form.nome_loja}
          onChange={e => setForm(p => ({ ...p, nome_loja: e.target.value }))}
          placeholder="Ex: VM Kids"
          style={SI}
        />
      </div>

      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>CNPJ da empresa</label>
        <input
          type="text"
          value={form.cnpj}
          onChange={e => setForm(p => ({ ...p, cnpj: e.target.value }))}
          placeholder="00.000.000/0001-00"
          style={SI}
          autoComplete="off"
          name="loja-cnpj"
          data-form-type="other"
        />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
          Sai no cabeçalho do recibo de pagamento do RH.
        </span>
      </div>

      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>WhatsApp da Loja</label>
        <input
          type="tel"
          value={form.whatsapp}
          onChange={e => setForm(p => ({ ...p, whatsapp: e.target.value }))}
          placeholder="11999999999"
          style={SI}
          autoComplete="off"
          name="loja-whatsapp"
          data-form-type="other"
        />
      </div>

      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>E-mail de contato</label>
        <input
          type="email"
          value={form.email_contato}
          onChange={e => setForm(p => ({ ...p, email_contato: e.target.value }))}
          placeholder="contato@suaempresa.com"
          style={SI}
        />
      </div>

      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Link de Pagamento do Frete (para Produção)</label>
        <input
          type="url"
          value={form.link_frete}
          onChange={e => setForm(p => ({ ...p, link_frete: e.target.value }))}
          placeholder="https://linknabio.gg/suaempresa"
          style={SI}
        />
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
          Este link é enviado automaticamente na mensagem de cobrança do frete via WhatsApp na página de Produção.
        </div>
      </div>

      <div style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
          Informativo ao Encerrar Sacolinha (Portal do Cliente)
        </label>
        <textarea
          rows={6}
          value={form.mensagem_encerramento_sacolinha}
          onChange={e => setForm(p => ({ ...p, mensagem_encerramento_sacolinha: e.target.value }))}
          placeholder={'Ex: Seu pedido foi registrado!\n\n• O prazo de separação é de até 2 dias úteis\n• O frete será cotado e enviado para pagamento\n• Após o pagamento, a etiqueta é gerada e postada'}
          style={{ ...SI, resize: 'vertical', lineHeight: 1.5, fontFamily: 'inherit' }}
        />
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
          Exibido em um modal logo após o cliente encerrar a sacolinha no portal. Ele precisa marcar um check de ciência
          e clicar em "Entendi" para fechar. Deixe em branco para não exibir nenhum aviso.
        </div>
      </div>

      {/* ── Prazo de guarda da sacolinha ── */}
      <div style={{ marginBottom: 28, padding: 16, background: 'var(--card-bg)', borderRadius: 8 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 8, fontWeight: 600 }}>
          ⏳ Prazo de Guarda da Sacolinha
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', padding: '8px 0' }}>
          <input
            type="checkbox"
            checked={form.sacolinha_encerrar_auto}
            onChange={e => setForm(p => ({ ...p, sacolinha_encerrar_auto: e.target.checked }))}
            style={{ cursor: 'pointer' }}
          />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, color: 'var(--text-body)', fontWeight: 600, marginBottom: 2 }}>
              Encerrar a sacolinha automaticamente
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Quando a peça mais antiga da cliente passa do prazo, o sistema cria o pedido
              na Produção sozinho, sem esperar a cliente pedir.
            </div>
          </div>
        </label>

        {form.sacolinha_encerrar_auto && (
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Prazo em dias
            </label>
            <input
              type="number"
              min="1"
              value={form.sacolinha_prazo_dias}
              onChange={e => setForm(p => ({ ...p, sacolinha_prazo_dias: parseInt(e.target.value) || 60 }))}
              style={{ ...SI, maxWidth: 120 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
              60 dias ≈ 2 meses. A conta começa na peça mais antiga que ainda está na
              sacolinha, não na última compra.
              <br />
              Na Produção, esses pedidos aparecem com o selo <b>SISTEMA</b> ao lado do nome,
              para a equipe saber explicar à cliente que foi o prazo que venceu — ela não pediu o envio.
            </div>
          </div>
        )}
      </div>

      {/* ── Nota do cliente ── */}
      {temNota && (
      <div style={{ marginBottom: 28, padding: 16, background: 'var(--card-bg)', borderRadius: 8 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 8, fontWeight: 600 }}>
          ⭐ Nota do Cliente (tela de Vendas)
        </label>

        <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14, lineHeight: 1.5 }}>
          O chip colorido ao lado do @ na digitação da live. A nota parte da base e
          desconta o histórico da janela: atraso no pagamento e peça cancelada na
          Expedição. Cobrança paga no dia soma de volta, até o limite da base — é o que
          dá folga a quem paga em dia há muito tempo.
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 16 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Nota base
            </label>
            <input
              type="number"
              min="1"
              value={form.nota_base}
              onChange={e => setForm(p => ({ ...p, nota_base: e.target.value === '' ? 0 : Number(e.target.value) }))}
              style={{ ...SI, maxWidth: 110 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
              Cliente sem histórico. Também é o teto da nota.
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Por dia de atraso
            </label>
            <input
              type="number"
              min="0"
              value={form.nota_peso_atraso_dia}
              onChange={e => setForm(p => ({ ...p, nota_peso_atraso_dia: e.target.value === '' ? 0 : Number(e.target.value) }))}
              style={{ ...SI, maxWidth: 110 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
              Pontos perdidos a cada dia depois do vencimento.
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Teto por cobrança
            </label>
            <input
              type="number"
              min="0"
              value={form.nota_teto_atraso}
              onChange={e => setForm(p => ({ ...p, nota_teto_atraso: e.target.value === '' ? 0 : Number(e.target.value) }))}
              style={{ ...SI, maxWidth: 110 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
              O máximo que UMA cobrança atrasada custa. Sem teto, uma dívida velha afunda a nota e ela para de comparar clientes.
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Por peça cancelada
            </label>
            <input
              type="number"
              min="0"
              value={form.nota_peso_cancelamento}
              onChange={e => setForm(p => ({ ...p, nota_peso_cancelamento: e.target.value === '' ? 0 : Number(e.target.value) }))}
              style={{ ...SI, maxWidth: 110 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
              Vale para todo status Cancelado da Expedição — inclusive cancelamento da loja, que hoje não grava motivo. O hover do chip mostra quantas foram.
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Bônus por pagar no dia
            </label>
            <input
              type="number"
              min="0"
              value={form.nota_bonus_em_dia}
              onChange={e => setForm(p => ({ ...p, nota_bonus_em_dia: e.target.value === '' ? 0 : Number(e.target.value) }))}
              style={{ ...SI, maxWidth: 110 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
              Somado por cobrança paga na data. Zero deixa a nota só com punição.
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              Janela (meses)
            </label>
            <input
              type="number"
              min="1"
              value={form.nota_janela_meses}
              onChange={e => setForm(p => ({ ...p, nota_janela_meses: e.target.value === '' ? 0 : Number(e.target.value) }))}
              style={{ ...SI, maxWidth: 110 }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
              Histórico mais antigo que isso não conta mais.
            </div>
          </div>
        </div>

        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 14, lineHeight: 1.5 }}>
          Zero em qualquer peso desliga aquele critério. A nota é recalculada no banco a
          cada vez que a tela de Vendas é aberta — mudança aqui aparece na próxima
          abertura, não na aba já aberta.
        </div>
      </div>
      )}

      {/* ── Embalagens ── */}
      <div style={{ marginBottom: 28 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 8, fontWeight: 600 }}>
          📦 Tipos de Embalagem (Produção)
        </label>

        {/* Lista existente */}
        <div style={{ marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {pacotes.length === 0 && (
            <div style={{ fontSize: 12, color: 'var(--muted)', fontStyle: 'italic' }}>
              Nenhuma embalagem cadastrada. Adicione abaixo.
            </div>
          )}
          {pacotes.map((p, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'var(--card-bg)', border: '1px solid var(--border-light)',
              borderRadius: 6, padding: '6px 10px',
            }}>
              <span style={{ flex: 1, fontSize: 13, color: 'var(--text-body)' }}>{p}</span>
              <button onClick={() => moverPacote(i, -1)} disabled={i === 0 || salvandoPacote}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 13, padding: '0 4px' }}>▲</button>
              <button onClick={() => moverPacote(i, 1)} disabled={i === pacotes.length - 1 || salvandoPacote}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 13, padding: '0 4px' }}>▼</button>
              <button onClick={() => removePacote(i)} disabled={salvandoPacote}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#f28b82', fontSize: 14, padding: '0 4px', lineHeight: 1 }}>✕</button>
            </div>
          ))}
        </div>

        {/* Adicionar nova embalagem */}
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            value={novoPacote}
            onChange={e => setNovoPacote(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addPacote()}
            placeholder="Ex: CP 40x20x20"
            style={{ ...SI, flex: 1 }}
          />
          <button
            className="btn-acao btn-green"
            onClick={addPacote}
            disabled={salvandoPacote || !novoPacote.trim()}
            style={{ whiteSpace: 'nowrap', padding: '0 16px', fontSize: 13, color: '#171717', fontWeight: 700 }}
          >
            {salvandoPacote ? '…' : '+ Adicionar'}
          </button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
          Estas opções aparecem no campo Pacote da página de Produção.
        </div>
      </div>

      {/* ── Código Automático ── */}
      <div style={{ marginBottom: 28 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 8, fontWeight: 600 }}>
          🔢 Código das Peças (Vendas)
        </label>

        <div style={{
          background: 'var(--card-bg)', border: '1px solid var(--border-light)',
          borderRadius: 8, padding: 14
        }}>

          {/* Toggle Código Automático */}
          <label style={{
            display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer',
            padding: '8px 0'
          }}>
            <input
              type="checkbox"
              checked={form.codigo_automatico}
              onChange={e => setForm(p => ({ ...p, codigo_automatico: e.target.checked }))}
              style={{ cursor: 'pointer' }}
            />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, color: 'var(--text-body)', fontWeight: 600, marginBottom: 2 }}>
                Gerar código automaticamente
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Quando ativado, o sistema gera códigos sequenciais começando de {form.proximo_codigo}
              </div>
            </div>
          </label>

          {/* Campo Próximo Código (só aparece se automático estiver ativo) */}
          {form.codigo_automatico && (
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
                Próximo código a ser usado
              </label>
              <input
                type="number"
                min="1"
                value={form.proximo_codigo}
                onChange={e => setForm(p => ({ ...p, proximo_codigo: parseInt(e.target.value) || 100 }))}
                style={{
                  ...SI,
                  maxWidth: 120,
                  fontFamily: 'monospace',
                  fontSize: 15,
                  fontWeight: 700,
                  textAlign: 'center'
                }}
              />
              <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                ⚠️ Atenção: Este valor incrementa automaticamente após cada venda.
              </div>
            </div>
          )}

          {/* Aviso quando manual */}
          {!form.codigo_automatico && (
            <div style={{
              marginTop: 10, padding: 10, background: 'rgba(139, 180, 248, 0.1)',
              border: '1px solid rgba(139, 180, 248, 0.3)', borderRadius: 6
            }}>
              <div style={{ fontSize: 12, color: 'var(--blue)' }}>
                ℹ️ Modo Manual: Você digita o código manualmente na página de Vendas
              </div>
            </div>
          )}

          {/* Aviso quando automático */}
          {form.codigo_automatico && (
            <div style={{
              marginTop: 10, padding: 10, background: 'rgba(52, 211, 153, 0.1)',
              border: '1px solid rgba(52, 211, 153, 0.3)', borderRadius: 6
            }}>
              <div style={{ fontSize: 12, color: 'var(--green)' }}>
                ✅ Modo Automático: O campo código será bloqueado e preenchido automaticamente
              </div>
            </div>
          )}

        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* CÓDIGO DAS PEÇAS - PRODUTOS */}
      {/* ═══════════════════════════════════════════════════════════ */}
      <div style={{ marginBottom: 32, padding: '20px 24px', background: '#222', borderRadius: 8, border: '1px solid var(--border-light)' }}>
        <h3 style={{ fontSize: 15, color: 'var(--text-header)', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          📦 Código das Peças (Produtos)
        </h3>

        <div>
          {/* Toggle Código Automático */}
          <label style={{
            display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer',
            padding: '8px 0'
          }}>
            <input
              type="checkbox"
              checked={form.produtos_codigo_automatico}
              onChange={e => setForm(p => ({ ...p, produtos_codigo_automatico: e.target.checked }))}
              style={{ cursor: 'pointer' }}
            />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, color: 'var(--text-body)', fontWeight: 600, marginBottom: 2 }}>
                Gerar código automaticamente
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Quando ativado, o sistema gera códigos sequenciais começando de {form.produtos_proximo_codigo}
              </div>
            </div>
          </label>

          {/* Campo Próximo Código - SEMPRE VISÍVEL */}
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
              {form.produtos_codigo_automatico ? 'Próximo código a ser usado' : 'Código inicial (quando ativar automático)'}
            </label>
            <input
              type="number"
              min="1"
              value={form.produtos_proximo_codigo}
              onChange={e => setForm(p => ({ ...p, produtos_proximo_codigo: parseInt(e.target.value) || 100 }))}
              style={{
                ...SI,
                maxWidth: 120,
                fontFamily: 'monospace',
                fontSize: 15,
                fontWeight: 700,
                textAlign: 'center'
              }}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
              {form.produtos_codigo_automatico
                ? '⚠️ Atenção: Este valor incrementa automaticamente após cada cadastro.'
                : 'ℹ️ Define qual será o primeiro código quando ativar o modo automático.'
              }
            </div>
          </div>

          {/* Toggle Permitir Duplicado */}
          {!form.produtos_codigo_automatico && (
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>
              <label style={{
                display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer',
                padding: '8px 0'
              }}>
                <input
                  type="checkbox"
                  checked={form.produtos_permitir_duplicado}
                  onChange={e => setForm(p => ({ ...p, produtos_permitir_duplicado: e.target.checked }))}
                  style={{ cursor: 'pointer' }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, color: 'var(--text-body)', fontWeight: 600, marginBottom: 2 }}>
                    Permitir código duplicado
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    Permite cadastrar produtos com o mesmo código
                  </div>
                </div>
              </label>
            </div>
          )}

          {/* Aviso quando manual */}
          {!form.produtos_codigo_automatico && (
            <div style={{
              marginTop: 10, padding: 10, background: 'rgba(139, 180, 248, 0.1)',
              border: '1px solid rgba(139, 180, 248, 0.3)', borderRadius: 6
            }}>
              <div style={{ fontSize: 12, color: 'var(--blue)' }}>
                ℹ️ Modo Manual: Você digita o código manualmente na página de Produtos
              </div>
            </div>
          )}

          {/* Aviso quando automático */}
          {form.produtos_codigo_automatico && (
            <div style={{
              marginTop: 10, padding: 10, background: 'rgba(52, 211, 153, 0.1)',
              border: '1px solid rgba(52, 211, 153, 0.3)', borderRadius: 6
            }}>
              <div style={{ fontSize: 12, color: 'var(--green)' }}>
                ✅ Modo Automático: O campo código será bloqueado e preenchido automaticamente
              </div>
            </div>
          )}

        </div>
      </div>

      <div style={{ marginBottom: 28 }}>
        <label style={{ fontSize: 12, color: 'var(--yellow)', display: 'block', marginBottom: 4, fontWeight: 600 }}>
          🔑 Token Mercado Pago (Access Token de Produção)
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type={mostrarToken ? 'text' : 'password'}
            value={form.mp_access_token}
            onChange={e => setForm(p => ({ ...p, mp_access_token: e.target.value }))}
            placeholder="APP_USR-..."
            style={{ ...SI, flex: 1, fontFamily: 'monospace', fontSize: 12 }}
            autoComplete="new-password"
            name="mp-token-do-not-autofill"
            data-form-type="other"
            data-lpignore="true"
            readOnly
            onFocus={e => e.target.removeAttribute('readOnly')}
          />
          <button
            onClick={() => setMostrarToken(v => !v)}
            style={{ background: 'var(--input-bg)', border: '1px solid var(--border-light)', borderRadius: 6, padding: '0 12px', cursor: 'pointer', color: 'var(--muted)', fontSize: 13 }}
          >
            {mostrarToken ? '🙈' : '👁️'}
          </button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 5 }}>
          Encontre em mercadopago.com.br → Seu negócio → Configurações → Credenciais de produção
        </div>
      </div>

      <div style={{ marginBottom: 28 }}>
        <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
          Desconto para pagamento no PIX (%)
        </label>
        <input
          type="number"
          min="0"
          max="100"
          step="0.1"
          value={form.desconto_pix_percentual}
          onChange={e => setForm(p => ({ ...p, desconto_pix_percentual: parseFloat(e.target.value) || 0 }))}
          style={{ ...SI, maxWidth: 150 }}
        />
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 5 }}>
          {Number(form.desconto_pix_percentual) > 0 ? (
            <>
              O cliente vê o desconto no recibo e paga menos ao escolher PIX.
              <br />
              <strong>Exemplo:</strong> Pedido de R$ 100,00 sai por{' '}
              <span style={{ color: 'var(--green)' }}>
                R$ {(100 * (1 - Number(form.desconto_pix_percentual) / 100)).toFixed(2).replace('.', ',')}
              </span>{' '}
              no PIX.
              <br />
              Quem usou cupom não acumula: nesse caso vale só o cupom.
              <br />
              Deixe 0 para desligar.
            </>
          ) : (
            <>Desligado. Coloque um valor acima de 0 para oferecer desconto no PIX.</>
          )}
        </div>
      </div>

      {/* ── Melhor Envio ── */}
      <div style={{ marginBottom: 28, paddingTop: 20, borderTop: '2px solid var(--border-light)' }}>
        <label style={{ fontSize: 14, color: 'var(--blue)', display: 'block', marginBottom: 12, fontWeight: 700 }}>
          📦 Melhor Envio - Integração de Frete
        </label>

        {/* Ambiente */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Ambiente
          </label>
          <select
            value={form.melhor_envio_api_url}
            onChange={e => setForm(p => ({ ...p, melhor_envio_api_url: e.target.value }))}
            style={SI}
          >
            <option value="https://sandbox.melhorenvio.com.br">🧪 Sandbox (Teste - não cobra)</option>
            <option value="https://melhorenvio.com.br">🚀 Produção (Real - cobra valores)</option>
          </select>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
            Use Sandbox para testes. Produção para envios reais.
          </div>
        </div>

        {/* Token */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Token de Acesso
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type={mostrarTokenME ? 'text' : 'password'}
              value={form.token_melhor_envio}
              onChange={e => setForm(p => ({ ...p, token_melhor_envio: e.target.value }))}
              placeholder="eyJ0eXAiOiJKV1QiLCJhbGc..."
              style={{ ...SI, flex: 1, fontFamily: 'monospace', fontSize: 11 }}
              autoComplete="new-password"
              name="me-token-do-not-autofill"
              data-lpignore="true"
              readOnly
              onFocus={e => e.target.removeAttribute('readOnly')}
            />
            <button
              onClick={() => setMostrarTokenME(v => !v)}
              style={{ background: 'var(--input-bg)', border: '1px solid var(--border-light)', borderRadius: 6, padding: '0 12px', cursor: 'pointer', color: 'var(--muted)', fontSize: 13 }}
            >
              {mostrarTokenME ? '🙈' : '👁️'}
            </button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 5 }}>
            {form.melhor_envio_api_url.includes('sandbox')
              ? 'Sandbox: https://sandbox.melhorenvio.com.br → Menu → Gerenciar → Aplicações'
              : 'Produção: https://melhorenvio.com.br → Menu → Gerenciar → Aplicações'
            }
          </div>
        </div>

        {/* Aviso */}
        <div style={{
          padding: 12,
          background: form.melhor_envio_api_url.includes('sandbox')
            ? 'rgba(139, 180, 248, 0.1)'
            : 'rgba(251, 191, 36, 0.1)',
          border: form.melhor_envio_api_url.includes('sandbox')
            ? '1px solid rgba(139, 180, 248, 0.3)'
            : '1px solid rgba(251, 191, 36, 0.3)',
          borderRadius: 6
        }}>
          <div style={{
            fontSize: 12,
            color: form.melhor_envio_api_url.includes('sandbox') ? 'var(--blue)' : 'var(--yellow)'
          }}>
            {form.melhor_envio_api_url.includes('sandbox')
              ? '🧪 Modo Teste: Os envios não serão cobrados. Use para testar a integração.'
              : '⚠️ Modo Produção: Os envios serão COBRADOS de verdade. Certifique-se de ter saldo na conta.'
            }
          </div>
        </div>

        {/* Margem de Frete */}
        <div style={{ marginTop: 16 }}>
          <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 6, fontWeight: 600 }}>
            💰 Margem de Frete (%)
          </label>
          <input
            type="number"
            min="0"
            max="100"
            step="0.1"
            value={form.margem_frete}
            onChange={e => setForm(p => ({ ...p, margem_frete: parseFloat(e.target.value) || 0 }))}
            style={{ ...SI, maxWidth: 150 }}
          />
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 5 }}>
            Percentual adicionado sobre o frete para cobrir taxas e ter margem de lucro.
            <br />
            <strong>Exemplo:</strong> Frete R$ 50,00 + {form.margem_frete}% = <span style={{ color: 'var(--green)' }}>R$ {(50 * (1 + form.margem_frete / 100)).toFixed(2)}</span> cobrado do cliente
          </div>
        </div>
      </div>

      <button
        className="btn-acao btn-blue"
        style={{ width: '100%', minHeight: 46, fontSize: 15, color: '#171717', fontWeight: 700 }}
        onClick={salvar}
        disabled={salvando}
      >
        {salvando ? 'Salvando…' : 'Salvar Configurações'}
      </button>
    </div>
  )
}

// ── Aba: Usuários ──────────────────────────────────────────────
function AbaUsuarios({ tenantId, profileAtual, showToast }) {
  const [usuarios,     setUsuarios]     = useState([])
  const [salvando,     setSalvando]     = useState(null)
  const [showForm,     setShowForm]     = useState(false)
  const [criando,      setCriando]      = useState(false)
  const [form,         setForm]         = useState({ nome: '', username: '', email: '', password: '', role: 'usuario' })
  const [formPageIds,  setFormPageIds]  = useState([])   // páginas selecionadas no formulário de criação
  const [tenantPages,  setTenantPages]  = useState([])   // páginas disponíveis na empresa
  const [paginasOpen,  setPaginasOpen]  = useState(null) // userId com painel de páginas aberto
  const [userPageIds,  setUserPageIds]  = useState([])
  const [salvandoPag,  setSalvandoPag]  = useState(false)

  useEffect(() => {
    if (!tenantId) return
    getUsuarios(tenantId).then(setUsuarios)
    getTenantPages(tenantId).then(({ data }) => setTenantPages(data || []))
  }, [tenantId])

  async function mudarRole(userId, novoRole) {
    if (userId === profileAtual?.id && novoRole !== 'admin') {
      showToast('Você não pode rebaixar a si mesmo.', 'error'); return
    }
    setSalvando(userId)
    try {
      await updateUsuarioRole(userId, novoRole)
      setUsuarios(prev => prev.map(u => u.id === userId ? { ...u, role: novoRole } : u))
      showToast('Permissão atualizada!')
    } catch (e) {
      showToast('Erro: ' + e.message, 'error')
    } finally {
      setSalvando(null)
    }
  }

  async function abrirPaginas(userId) {
    if (paginasOpen === userId) { setPaginasOpen(null); return }
    const { data } = await getUserPageIds(userId)
    setUserPageIds(data || [])
    setPaginasOpen(userId)
  }

  function togglePagina(pageId) {
    setUserPageIds(prev =>
      prev.includes(pageId) ? prev.filter(id => id !== pageId) : [...prev, pageId]
    )
  }

  async function salvarPaginas(userId) {
    setSalvandoPag(true)
    try {
      await saveUserPageAccess(userId, tenantId, userPageIds)
      showToast('Páginas do usuário salvas!')
      setPaginasOpen(null)
    } catch (e) {
      showToast('Erro: ' + e.message, 'error')
    } finally {
      setSalvandoPag(false)
    }
  }

  async function criarUsuario() {
    if (!form.nome || !form.username || !form.password) {
      showToast('Preencha nome, username e senha', 'error'); return
    }
    if (form.password.length < 6) {
      showToast('Senha deve ter no mínimo 6 caracteres', 'error'); return
    }
    setCriando(true)
    try {
      // Gera email fictício se não fornecido
      const emailFinal = form.email?.trim() || emailDeUsername(form.username)

      // A rota confere quem está criando e usa a empresa de quem chamou: o
      // tenant_id vai junto só porque o master pode criar em outra empresa.
      const json = await postApiInterna('/api/criar-usuario', {
        nome: form.nome,
        username: form.username,
        email: emailFinal,
        password: form.password,
        role: form.role,
        tenant_id: tenantId,
      })

      // Salva as páginas selecionadas para o novo usuário
      if (formPageIds.length > 0) {
        try {
          await saveUserPageAccess(json.userId, tenantId, formPageIds)
        } catch (e) {
          console.error('Erro ao salvar páginas do usuário:', e)
        }
      }

      setUsuarios(prev => [...prev, {
        id: json.userId,
        nome: form.nome,
        username: form.username,
        email: emailFinal,
        role: form.role
      }])
      setForm({ nome: '', username: '', email: '', password: '', role: 'usuario' })
      setFormPageIds([])
      setShowForm(false)
      showToast(`Usuário ${form.nome} (${form.username}) criado com sucesso!`)
    } catch (e) {
      showToast('Erro: ' + e.message, 'error')
    } finally {
      setCriando(false)
    }
  }

  return (
    <div style={{ padding: '20px 0' }}>

      {/* Legenda de funções */}
      <div style={{ marginBottom: 16, padding: '10px 14px', background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.2)', borderRadius: 8, fontSize: 13, color: 'var(--muted)' }}>
        <strong style={{ color: 'var(--blue)' }}>Funções disponíveis:</strong>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
          {ROLES.map(r => (
            <span key={r.value}><strong style={{ color: 'var(--text-body)' }}>{r.label}</strong> — {r.desc}</span>
          ))}
        </div>
        <div style={{ marginTop: 8, fontSize: 12 }}>
          O que cada pessoa enxerga é definido no botão <strong style={{ color: 'var(--text-body)' }}>Páginas</strong>,
          um a um. A função controla apenas quem administra a empresa.
        </div>
      </div>

      {/* Botão novo usuário */}
      <button
        className="btn-acao btn-blue"
        style={{ marginBottom: 16, padding: '0 18px', height: 36, fontSize: 13, color: '#171717', fontWeight: 600 }}
        onClick={() => setShowForm(v => !v)}
      >
        {showForm ? 'Cancelar' : '+ Novo Usuário'}
      </button>

      {/* Formulário de criação */}
      {showForm && (
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '16px', marginBottom: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Nome *</label>
              <input type="text" value={form.nome} onChange={e => setForm(p => ({ ...p, nome: e.target.value }))} placeholder="Ex: Ana Paula" style={SI} />
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Username * (para login)</label>
              <input
                type="text"
                value={form.username}
                onChange={e => setForm(p => ({ ...p, username: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '') }))}
                placeholder="Ex: vendedor1"
                style={SI}
              />
              {form.username && (
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
                  Email gerado: {emailDeUsername(form.username)}
                </div>
              )}
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>E-mail (opcional)</label>
              <input type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))} placeholder="" style={SI} />
              <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
                Deixe vazio para gerar automaticamente
              </div>
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Senha * (mín. 6 caracteres)</label>
              <input type="password" value={form.password} onChange={e => setForm(p => ({ ...p, password: e.target.value }))} placeholder="••••••" style={SI} />
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>Função</label>
              <select value={form.role} onChange={e => setForm(p => ({ ...p, role: e.target.value }))} style={{ ...SI, height: 36, padding: '0 8px' }}>
                {ROLES.map(r => <option key={r.value} value={r.value}>{r.label} — {r.desc}</option>)}
              </select>
            </div>
          </div>

          {/* Seleção de páginas */}
          <div style={{ marginTop: 12, marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: 'var(--muted)', display: 'block', marginBottom: 8, fontWeight: 600 }}>
              Páginas que o usuário poderá acessar:
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '6px 12px' }}>
              {tenantPages.map(p => (
                <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={formPageIds.includes(p.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setFormPageIds(prev => [...prev, p.id])
                      } else {
                        setFormPageIds(prev => prev.filter(id => id !== p.id))
                      }
                    }}
                    style={{ cursor: 'pointer' }}
                  />
                  <span style={{ color: 'var(--text-body)' }}>{p.label}</span>
                </label>
              ))}
            </div>
            {formPageIds.length === 0 && (
              <div style={{ fontSize: 11, color: 'var(--yellow)', marginTop: 6 }}>
                ⚠️ Nenhuma página selecionada - usuário não terá acesso a nada
              </div>
            )}
          </div>

          <button className="btn-acao btn-green"
            style={{ width: '100%', minHeight: 40, fontSize: 14, color: '#171717', fontWeight: 700 }}
            onClick={criarUsuario} disabled={criando}>
            {criando ? 'Criando…' : 'Criar Usuário'}
          </button>
        </div>
      )}

      {/* Lista de usuários */}
      {usuarios.length === 0 && (
        <div style={{ textAlign: 'center', color: 'var(--muted)', padding: 30 }}>Nenhum usuário encontrado</div>
      )}

      {usuarios.map(u => {
        const isMaster = u.role === 'master'
        const isOpen   = paginasOpen === u.id
        return (
          <div key={u.id} style={{ marginBottom: 8 }}>
            {/* Linha do usuário */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              background: 'var(--card-bg)', borderRadius: isOpen ? '8px 8px 0 0' : 8,
              padding: '10px 14px',
              border: u.id === profileAtual?.id ? '1px solid rgba(59,130,246,0.3)' : '1px solid var(--border-light)',
              borderBottom: isOpen ? 'none' : undefined,
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {u.nome || u.username || u.email}
                  {u.id === profileAtual?.id && <span style={{ fontSize: 11, color: 'var(--blue)', marginLeft: 8 }}>(você)</span>}
                  {u.ativo === false && (
                    <span style={{
                      fontSize: 10,
                      color: '#f28b82',
                      background: 'rgba(242,139,130,0.15)',
                      padding: '2px 8px',
                      borderRadius: 10,
                      marginLeft: 8,
                      fontWeight: 700,
                    }}>INATIVO</span>
                  )}
                </div>
                {u.username && <div style={{ fontSize: 12, color: 'var(--green)' }}>@{u.username}</div>}
                {u.email && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{u.email}</div>}
              </div>

              {/* Role: badge para master, select para os demais */}
              {isMaster ? (
                <span style={{
                  padding: '3px 10px', borderRadius: 6, fontSize: 12, fontWeight: 700,
                  background: 'rgba(197,138,249,.15)', color: 'var(--purple)',
                  border: '1px solid rgba(197,138,249,.3)',
                }}>Master</span>
              ) : (
                <select
                  value={ROLES.some(r => r.value === u.role) ? u.role : 'usuario'}
                  onChange={e => mudarRole(u.id, e.target.value)}
                  disabled={salvando === u.id}
                  style={{ ...SI, width: 130, height: 34, padding: '0 8px', fontSize: 13 }}
                >
                  {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              )}

              {/* Botão páginas — apenas para não-master */}
              {!isMaster && (
                <button
                  onClick={() => abrirPaginas(u.id)}
                  style={{
                    height: 34, padding: '0 12px', borderRadius: 6, fontSize: 12, fontWeight: 600,
                    border: '1px solid var(--border-light)', background: isOpen ? 'rgba(138,180,248,.15)' : 'transparent',
                    color: isOpen ? 'var(--blue)' : 'var(--muted)', cursor: 'pointer', whiteSpace: 'nowrap',
                  }}>
                  Páginas {isOpen ? '▲' : '▼'}
                </button>
              )}

              {/* Menu de ações do usuário */}
              {!isMaster && (
                <UserActionsMenu
                  user={u}
                  onUpdate={() => getUsuarios(tenantId).then(setUsuarios)}
                  showToast={showToast}
                />
              )}

              {salvando === u.id && <span style={{ fontSize: 12, color: 'var(--muted)' }}>…</span>}
            </div>

            {/* Painel de páginas */}
            {isOpen && (
              <div style={{
                background: 'var(--card-bg)', border: '1px solid var(--border-light)',
                borderTop: '1px solid rgba(138,180,248,.2)',
                borderRadius: '0 0 8px 8px', padding: '14px 14px 12px',
              }}>
                {tenantPages.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: 13, margin: 0 }}>
                    Esta empresa ainda não tem páginas configuradas. Acesse <strong>Master → Empresas → Páginas por Empresa</strong> para configurar.
                  </p>
                ) : (
                  <>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>
                      Marque as páginas que <strong style={{ color: 'var(--text-body)' }}>{u.nome}</strong> poderá acessar:
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 6, marginBottom: 12 }}>
                      {tenantPages.map(p => (
                        <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', padding: '5px 6px', borderRadius: 5 }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--table-row-hover)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                          <input type="checkbox"
                            checked={userPageIds.includes(p.id)}
                            onChange={() => togglePagina(p.id)}
                            style={{ cursor: 'pointer' }} />
                          <span style={{ fontSize: 13, color: 'var(--text-body)' }}>{p.label}</span>
                        </label>
                      ))}
                    </div>
                    <button className="btn-acao btn-blue"
                      onClick={() => salvarPaginas(u.id)} disabled={salvandoPag}
                      style={{ height: 34, padding: '0 18px', fontSize: 13, color: '#171717', fontWeight: 700 }}>
                      {salvandoPag ? 'Salvando…' : 'Salvar Páginas'}
                    </button>
                    <button onClick={() => setPaginasOpen(null)}
                      style={{ marginLeft: 8, height: 34, padding: '0 14px', borderRadius: 6, border: '1px solid var(--border-light)', background: 'transparent', color: 'var(--muted)', fontSize: 13, cursor: 'pointer' }}>
                      Cancelar
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Página principal ───────────────────────────────────────────
export default function ConfiguracoesPage() {
  const { profile, temModulo } = useAuth()
  const { showToast } = useApp()
  const [aba, setAba] = useState('config')

  const tenantId = profile?.tenant_id

  return (
    <AppShell title="Configurações">
      {/* A aba do link da bio mostra a configuração e a pré-visualização lado
          a lado: nos 640px das outras o celular da prévia não cabe. */}
      <div style={{ padding: '0 16px', maxWidth: aba === 'bio' ? 1100 : 640 }}>

        <div style={{ borderBottom: '1px solid var(--border-header)', marginBottom: 4 }}>
          <TabBtn label="Configurações da Empresa" active={aba === 'config'} onClick={() => setAba('config')} />
          {['admin', 'master'].includes(profile?.role) && (
            <>
              <TabBtn label="Usuários e Permissões" active={aba === 'usuarios'} onClick={() => setAba('usuarios')} />
              <TabBtn label="Transportadoras" active={aba === 'transportadoras'} onClick={() => setAba('transportadoras')} />
              {temModulo('loja')  && <TabBtn label="Loja" active={aba === 'loja'} onClick={() => setAba('loja')} />}
              {temModulo('bio')   && <TabBtn label="Link da Bio" active={aba === 'bio'} onClick={() => setAba('bio')} />}
              <TabBtn label="Status Expedição" active={aba === 'status'} onClick={() => setAba('status')} />
              <TabBtn label="Assuntos" active={aba === 'assuntos'} onClick={() => setAba('assuntos')} />
              <TabBtn label="Integrações" active={aba === 'integracoes'} onClick={() => setAba('integracoes')} />
            </>
          )}
          {/* Só master: a RLS da tabela pages só aceita escrita de master */}
          {profile?.role === 'master' && (
            <TabBtn label="Menu" active={aba === 'menu'} onClick={() => setAba('menu')} />
          )}
        </div>

        {aba === 'config' && (
          <AbaConfiguracoes tenantId={tenantId} showToast={showToast} />
        )}
        {aba === 'usuarios' && (
          <AbaUsuarios tenantId={tenantId} profileAtual={profile} showToast={showToast} />
        )}
        {aba === 'transportadoras' && (
          <AbaTransportadoras tenantId={tenantId} showToast={showToast} />
        )}
        {aba === 'loja' && temModulo('loja') && (
          <AbaLoja tenantId={tenantId} showToast={showToast} />
        )}
        {aba === 'bio' && temModulo('bio') && (
          <AbaBio tenantId={tenantId} showToast={showToast} />
        )}
        {aba === 'status' && (
          <AbaStatusExpedicao tenantId={tenantId} showToast={showToast} />
        )}
        {aba === 'assuntos' && (
          <ConfigAssuntos />
        )}
        {aba === 'integracoes' && (
          <AbaIntegracoes tenantId={tenantId} showToast={showToast} />
        )}
        {aba === 'menu' && (
          <ConfigMenu />
        )}
      </div>
    </AppShell>
  )
}
