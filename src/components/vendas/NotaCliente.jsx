// Chip da nota do cliente — reputação de pagamento ao lado do @
//
// Quem digita a live decide em um segundo se atende aquela pessoa, então a
// nota tem de ser lida sem parar para interpretar: cor para a decisão, número
// para o grau, e o detalhe no hover para quando a cor não bastar.
//
// A faixa é larga de propósito. Um atraso de dois dias em doze meses (-2) não
// pode acender vermelho: cliente boa com um tropeço continua verde, e o
// vermelho fica para quem realmente arrasta.

const FAIXAS = [
  { min: 90, cor: '#81c995', bg: 'rgba(129, 201, 149, 0.12)', borda: 'rgba(129, 201, 149, 0.35)' },
  { min: 70, cor: '#fbbc04', bg: 'rgba(251, 188, 4, 0.12)',   borda: 'rgba(251, 188, 4, 0.35)'   },
  { min: 50, cor: '#f8a055', bg: 'rgba(248, 160, 85, 0.12)',  borda: 'rgba(248, 160, 85, 0.35)'  },
  { min: -1, cor: '#f28b82', bg: 'rgba(242, 139, 130, 0.12)', borda: 'rgba(242, 139, 130, 0.35)' },
]

function faixaDe(nota) {
  return FAIXAS.find(f => nota >= f.min) || FAIXAS[FAIXAS.length - 1]
}

// O hover explica de onde veio o desconto. Sem isso a nota é um número sem
// defesa — e com cancelamento entrando sem motivo gravado, é justamente o
// detalhe que permite à pessoa discordar da nota.
function detalhe(n) {
  const partes = []

  if (n.pendentes > 0) {
    partes.push(n.pendentes === 1
      ? '1 cobrança em aberto'
      : `${n.pendentes} cobranças em aberto`)
  }
  if (n.atrasos > 0) {
    partes.push(n.atrasos === 1
      ? `1 atraso (${n.piorAtraso} ${n.piorAtraso === 1 ? 'dia' : 'dias'})`
      : `${n.atrasos} atrasos (pior: ${n.piorAtraso} dias)`)
  }
  if (n.cancelamentos > 0) {
    partes.push(n.cancelamentos === 1
      ? '1 peça cancelada'
      : `${n.cancelamentos} peças canceladas`)
  }
  if (n.emDia > 0) {
    partes.push(n.emDia === 1
      ? '1 cobrança paga no dia'
      : `${n.emDia} cobranças pagas no dia`)
  }

  if (!partes.length) return 'Sem atraso e sem cancelamento nos últimos 12 meses'
  return partes.join(' · ')
}

export default function NotaCliente({ nota, compacto = false }) {
  // Cliente sem histórico não ganha nota: 100 ali leria como "ótima pagadora",
  // quando o certo é "não sei ainda". É a diferença que a cliente nova merece.
  if (!nota || !nota.eventos) {
    if (compacto) return null
    return (
      <span
        title="Cliente sem histórico de cobrança nos últimos 12 meses"
        style={{
          fontSize: 9, fontWeight: 700, color: 'var(--muted)',
          whiteSpace: 'nowrap', padding: '1px 5px', borderRadius: 4,
          border: '1px solid var(--border-light)', flexShrink: 0,
        }}
      >
        novo
      </span>
    )
  }

  const f = faixaDe(nota.nota)

  return (
    <span
      title={`Nota ${nota.nota} de 100 — ${detalhe(nota)}`}
      style={{
        fontSize: compacto ? 9 : 10,
        fontWeight: 700,
        color: f.cor,
        background: f.bg,
        border: `1px solid ${f.borda}`,
        borderRadius: 4,
        padding: compacto ? '1px 4px' : '2px 6px',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        lineHeight: 1.3,
      }}
    >
      {nota.nota}
    </span>
  )
}
