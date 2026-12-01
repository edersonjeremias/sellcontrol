import { supabase } from '../lib/supabase'
import { isoLocal, dataLocal, diasTrabalhoSet, competenciaDe } from './rhService'
import { exigirTenant } from '../lib/tenant'

const tid = (tenantId) => exigirTenant(tenantId, 'pontoService')

const BUCKET_PONTO  = 'rh-ponto'
const MESES_GUARDAR = 6          // selfies; a marcação nunca é apagada

export const TIPOS_BATIDA = ['ENTRADA', 'SAIDA_ALMOCO', 'VOLTA_ALMOCO', 'SAIDA']

export const LABEL_BATIDA = {
  ENTRADA:      'Entrada',
  SAIDA_ALMOCO: 'Saída almoço',
  VOLTA_ALMOCO: 'Volta almoço',
  SAIDA:        'Saída',
}

export function tabelaFaltaPonto(error) {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST202' || error.code === 'PGRST205' ||
    error.message?.includes('does not exist') || error.message?.includes('schema cache')
}

// ── Helpers de hora ────────────────────────────────────────────
export function horaDe(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 7.5 → "7h30". Negativo sai com o sinal: "-1h15" */
export function fmtHoras(horas) {
  const n = Number(horas) || 0
  const sinal = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  const h = Math.floor(abs)
  const m = Math.round((abs - h) * 60)
  if (m === 60) return `${sinal}${h + 1}h00`
  return `${sinal}${h}h${String(m).padStart(2, '0')}`
}

function horasEntre(a, b) {
  if (!a || !b) return 0
  return (new Date(b) - new Date(a)) / 3600000
}

/** '08:00:00' → 480. Devolve null quando não há horário. */
export function minutosDeHora(h) {
  if (!h) return null
  const [hh, mm] = String(h).split(':').map(Number)
  if (!Number.isFinite(hh)) return null
  return hh * 60 + (Number.isFinite(mm) ? mm : 0)
}

const hhmm = (h) => String(h || '').slice(0, 5)

/**
 * Quanto vale descontar uma falta ou um atraso.
 *
 * Dia de falta é o salário dividido por 30, como manda a CLT (art. 64):
 * o mês comercial tem 30 dias para esse cálculo, não o número de dias do
 * mês nem o de dias trabalhados. A hora sai do dia dividido pela jornada.
 *
 * Não entra aqui o DSR: falta sem justificativa também faz perder o
 * descanso semanal remunerado daquela semana. É uma decisão da loja, e
 * some sem avisar se for calculada por dentro.
 */
export function valorDescontoOcorrencia(funcionario, { tipo, minutos } = {}) {
  const salario = Number(funcionario?.salario) || 0
  if (!salario) return { valor: 0, valorDia: 0, valorHora: 0, conta: null }

  const jornada   = jornadaDe(funcionario)
  const valorDia  = salario / 30
  const horasDia  = jornada.horas || 8
  const valorHora = horasDia > 0 ? valorDia / horasDia : 0

  const arredonda = (n) => Math.round(n * 100) / 100

  if (tipo === 'FALTA') {
    return {
      valor: arredonda(valorDia), valorDia: arredonda(valorDia), valorHora: arredonda(valorHora),
      conta: `salário ÷ 30 = ${arredonda(valorDia).toFixed(2).replace('.', ',')} por dia`,
    }
  }

  if (tipo === 'ATRASO' || tipo === 'SAIDA_ANTECIPADA') {
    const min = Number(minutos) || 0
    return {
      valor: arredonda((valorHora / 60) * min),
      valorDia: arredonda(valorDia), valorHora: arredonda(valorHora),
      conta: min
        ? `${min} min × ${arredonda(valorHora).toFixed(2).replace('.', ',')} por hora ÷ 60`
        : 'informe os minutos para calcular',
    }
  }

  // Atestado e folga não descontam
  return { valor: 0, valorDia: arredonda(valorDia), valorHora: arredonda(valorHora), conta: null }
}

/**
 * Em que pé está o dia, lendo a sequência das batidas. Quem bateu a saída
 * consta como fora, mesmo que ainda esteja na loja: o ponto registra o que
 * foi marcado, não o que parece.
 */
export function situacaoDoDia(horarios = {}) {
  const { ENTRADA, SAIDA_ALMOCO, VOLTA_ALMOCO, SAIDA } = horarios
  if (SAIDA)        return { texto: `saiu ${horaDe(SAIDA)}`,                  estado: 'fim'    }
  if (VOLTA_ALMOCO) return { texto: `trabalhando desde ${horaDe(VOLTA_ALMOCO)}`, estado: 'ativo'  }
  if (SAIDA_ALMOCO) return { texto: `em almoço desde ${horaDe(SAIDA_ALMOCO)}`,   estado: 'almoco' }
  if (ENTRADA)      return { texto: `trabalhando desde ${horaDe(ENTRADA)}`,      estado: 'ativo'  }
  return { texto: 'sem batida', estado: 'nada' }
}

/**
 * Jornada contratual do funcionário. As horas por dia saem dos horários
 * quando eles existem; carga_horaria_diaria fica como reserva para quem
 * ainda não tem jornada cadastrada.
 */
export function jornadaDe(func = {}) {
  const entrada     = minutosDeHora(func.hora_entrada)
  const saidaAlmoco = minutosDeHora(func.hora_saida_almoco)
  const voltaAlmoco = minutosDeHora(func.hora_volta_almoco)
  const saida       = minutosDeHora(func.hora_saida)

  let horas = Number(func.carga_horaria_diaria) || 8
  let texto = null

  if (entrada != null && saida != null) {
    const almoco = (saidaAlmoco != null && voltaAlmoco != null)
      ? Math.max(0, voltaAlmoco - saidaAlmoco)
      : 0
    horas = Number(((saida - entrada - almoco) / 60).toFixed(2))
    texto = almoco
      ? `${hhmm(func.hora_entrada)}–${hhmm(func.hora_saida_almoco)} / ${hhmm(func.hora_volta_almoco)}–${hhmm(func.hora_saida)}`
      : `${hhmm(func.hora_entrada)}–${hhmm(func.hora_saida)}`
  }

  const intervaloMinutos = (saidaAlmoco != null && voltaAlmoco != null)
    ? Math.max(0, voltaAlmoco - saidaAlmoco) : 60

  // Horário flexível: os horários continuam valendo como carga do dia e como
  // intervalo mínimo, mas deixam de ser hora marcada para entrar. Sem isso,
  // quem entra às 13h num dia e às 8h no outro acumula atraso que não existe.
  const flexivel = func.horario_flexivel === true

  return {
    entrada, saidaAlmoco, voltaAlmoco, saida,
    horas,
    intervaloMinutos,
    flexivel,
    tolerancia: Number.isFinite(Number(func.tolerancia_minutos)) ? Number(func.tolerancia_minutos) : 10,
    texto: flexivel ? null : texto,
  }
}

// ── Quiosque ───────────────────────────────────────────────────
export async function getFuncionariosPonto() {
  const { data, error } = await supabase.rpc('rh_funcionarios_ponto')
  if (tabelaFaltaPonto(error)) return { data: [], semEstrutura: true }
  if (error) throw error
  return { data: data || [], semEstrutura: false }
}

/** Envia a selfie e devolve o caminho no bucket (null se não houver foto) */
export async function enviarFotoPonto(blob, tenantId, funcionarioId) {
  if (!blob) return null
  const caminho = `${tid(tenantId)}/fotos/${funcionarioId}/${Date.now()}.jpg`
  const { data, error } = await supabase.storage
    .from(BUCKET_PONTO)
    .upload(caminho, blob, { contentType: 'image/jpeg', cacheControl: '3600', upsert: false })
  if (error) {
    // Foto é prova de apoio: se o upload falhar, a batida não pode ser perdida
    console.error('Falha ao enviar a selfie do ponto', error)
    return null
  }
  return data.path
}

/**
 * Grava a batida. Quem confere o PIN e carimba a hora é o banco:
 * o relógio do aparelho não entra na conta.
 */
export async function registrarPonto({
  funcionarioId, pin, tipo, fotoPath, origem = 'QUIOSQUE', local = null,
}) {
  const { data, error } = await supabase.rpc('rh_registrar_ponto', {
    p_funcionario: funcionarioId,
    p_pin:         pin,
    p_tipo:        tipo,
    p_foto:        fotoPath || null,
    p_origem:      origem,
    p_lat:         local?.latitude ?? null,
    p_lng:         local?.longitude ?? null,
    p_precisao:    local?.precisao ?? null,
  })
  if (error) throw error
  return Array.isArray(data) ? data[0] : data
}

/**
 * Posição do aparelho. Devolve null em vez de estourar: quem decide se a
 * batida vale sem localização é o banco, não esta função.
 */
export function pegarLocalizacao({ timeout = 12000 } = {}) {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      pos => resolve({
        latitude:  pos.coords.latitude,
        longitude: pos.coords.longitude,
        precisao:  Math.round(pos.coords.accuracy || 0),
      }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 0 },
    )
  })
}

export async function definirPinPonto(funcionarioId, pin) {
  const { error } = await supabase.rpc('rh_definir_pin', {
    p_funcionario: funcionarioId,
    p_pin:         pin,
  })
  if (error) throw error
}

// ── Consulta ───────────────────────────────────────────────────
export async function getMarcacoes(tenantId, { dataInicio, dataFim, funcionarioId } = {}) {
  let q = supabase
    .from('rh_ponto_marcacoes')
    .select('*, funcionarios(id, nome, apelido)')
    .eq('tenant_id', tid(tenantId))
    .order('registrado_em', { ascending: true })

  if (dataInicio)    q = q.gte('dia', dataInicio)
  if (dataFim)       q = q.lte('dia', dataFim)
  if (funcionarioId) q = q.eq('funcionario_id', funcionarioId)

  const { data, error } = await q
  if (tabelaFaltaPonto(error)) return { data: [], semEstrutura: true }
  if (error) throw error
  return { data: data || [], semEstrutura: false }
}

export async function getAjustes(tenantId, { dataInicio, dataFim, funcionarioId } = {}) {
  let q = supabase
    .from('rh_ponto_ajustes')
    .select('*')
    .eq('tenant_id', tid(tenantId))
    .order('created_at', { ascending: true })

  if (dataInicio)    q = q.gte('dia', dataInicio)
  if (dataFim)       q = q.lte('dia', dataFim)
  if (funcionarioId) q = q.eq('funcionario_id', funcionarioId)

  const { data, error } = await q
  if (tabelaFaltaPonto(error)) return { data: [], semEstrutura: true }
  if (error) throw error
  return { data: data || [], semEstrutura: false }
}

/** Correção nunca sobrescreve: entra como ajuste, com motivo e autor. */
export async function registrarAjuste(tenantId, ajuste) {
  const { error } = await supabase.from('rh_ponto_ajustes').insert([{
    ...ajuste,
    tenant_id: tid(tenantId),
  }])
  if (error) throw error
}

export async function assinarUrlsPonto(caminhos) {
  if (!caminhos?.length) return {}
  const { data, error } = await supabase.storage
    .from(BUCKET_PONTO).createSignedUrls(caminhos, 3600)
  if (error) throw error
  const mapa = {}
  ;(data || []).forEach(i => { if (i.signedUrl) mapa[i.path] = i.signedUrl })
  return mapa
}

// ── Espelho do mês ─────────────────────────────────────────────
/**
 * Monta o dia a dia do funcionário no período: as 4 batidas (já com os
 * ajustes aplicados por cima), horas trabalhadas, intervalo e saldo.
 * O ajuste mais recente de cada dia+tipo é o que vale.
 */
export function montarEspelho({
  funcionario, dataInicio, dataFim, marcacoes = [], ajustes = [], feriados = [],
  ocorrencias = [], hoje = isoLocal(new Date()),
}) {
  const escala    = diasTrabalhoSet(funcionario)
  const jornada   = jornadaDe(funcionario)
  // Intervalo cumprido abaixo do mínimo vira hora extra com adicional:
  // o espelho precisa apontar, não só o quiosque barrar daqui para frente.
  const intervaloMinimo = Number.isFinite(Number(funcionario?.intervalo_minimo_minutos))
    ? Number(funcionario.intervalo_minimo_minutos)
    : (jornada.saidaAlmoco != null && jornada.voltaAlmoco != null
        ? Math.max(0, jornada.voltaAlmoco - jornada.saidaAlmoco)
        : 60)
  const carga     = jornada.horas
  const setFeriado = new Set(feriados.map(f => String(f.data).slice(0, 10)))

  // Atestado e falta justificada abonam o dia: sem isto o espelho cobrava
  // como falta o dia que a lei manda pagar, e o saldo do mês saía errado.
  // Falta descontada em folha sai da conta de horas: ja foi cobrada em
  // dinheiro, e debitar o banco de horas tambem cobraria duas vezes.
  const descontados = new Map()
  ocorrencias.forEach(o => {
    if (o.descontar === false || !(Number(o.valor_desconto) > 0)) return
    if (o.tipo === 'ATESTADO' || o.tipo === 'FOLGA' || o.justificada) return
    const dia = String(o.data).slice(0, 10)
    const atual = descontados.get(dia)
    const minutos = Number(o.minutos) || 0
    descontados.set(dia, {
      diaTodo: atual?.diaTodo || minutos === 0,
      minutos: (atual?.minutos || 0) + minutos,
    })
  })

  const abonos = new Map()
  ocorrencias.forEach(o => {
    const dia = String(o.data).slice(0, 10)
    if (o.tipo === 'FOLGA') return abonos.set(dia, { folga: true, ocorrencia: o })
    if (o.tipo !== 'ATESTADO' && !o.justificada) return
    const atual = abonos.get(dia)
    // Dois abonos no mesmo dia somam os minutos; sem minutos, abona o dia todo
    const minutos = Number(o.minutos) || 0
    abonos.set(dia, {
      ocorrencia: atual?.ocorrencia || o,
      // Uma ocorrência sem minutos manda no dia inteiro
      diaTodo: atual?.diaTodo || minutos === 0,
      minutos: (atual?.minutos || 0) + minutos,
    })
  })

  const porDia = new Map()
  const garante = (dia) => {
    if (!porDia.has(dia)) {
      porDia.set(dia, { dia, batidas: {}, ajustadas: {}, extras: [] })
    }
    return porDia.get(dia)
  }

  marcacoes.forEach(m => {
    const dia = String(m.dia).slice(0, 10)
    const reg = garante(dia)
    // Duas batidas do mesmo tipo no dia: a primeira é a válida, a outra
    // vira observação em vez de sumir do espelho
    if (reg.batidas[m.tipo]) reg.extras.push(m)
    else reg.batidas[m.tipo] = m
  })

  ajustes.forEach(a => {
    const dia = String(a.dia).slice(0, 10)
    const reg = garante(dia)
    reg.ajustadas[a.tipo] = a      // ordenados por created_at: o último vence
  })

  const dias = []
  const ini = dataLocal(dataInicio)
  const fim = dataLocal(dataFim)
  for (let d = new Date(ini); d <= fim; d.setDate(d.getDate() + 1)) {
    const dia = isoLocal(d)
    const reg = porDia.get(dia) || { dia, batidas: {}, ajustadas: {}, extras: [] }
    const diaUtil = escala.has(dataLocal(dia).getDay()) && !setFeriado.has(dia)

    const horarios = {}
    TIPOS_BATIDA.forEach(tipo => {
      const ajuste = reg.ajustadas[tipo]
      horarios[tipo] = ajuste ? ajuste.valor_novo : (reg.batidas[tipo]?.registrado_em || null)
    })

    const manha = horasEntre(horarios.ENTRADA, horarios.SAIDA_ALMOCO)
    const tarde = horasEntre(horarios.VOLTA_ALMOCO, horarios.SAIDA)
    // Sem batida de almoço, conta entrada → saída direto
    const direto = (!horarios.SAIDA_ALMOCO && !horarios.VOLTA_ALMOCO)
      ? horasEntre(horarios.ENTRADA, horarios.SAIDA)
      : 0

    // Trecho negativo é batida trocada (saída antes da entrada). Somar isso
    // produzia dias com horas negativas e saldo absurdo, como -12h56 em um
    // dia de 8 horas. O trecho vira zero e o dia fica marcado para conferir.
    const trocado = manha < 0 || tarde < 0 || direto < 0

    // Depois das 22h a hora vale mais (CLT art. 73): marca o dia para
    // conferencia, porque o calculo do adicional nao e feito aqui.
    const saiuNoturno = horarios.SAIDA && new Date(horarios.SAIDA).getHours() >= 22
    const entrouNoturno = horarios.ENTRADA && new Date(horarios.ENTRADA).getHours() < 5
    const noturno = Boolean(saiuNoturno || entrouNoturno)
    const trabalhadas = Number(
      (Math.max(0, manha) + Math.max(0, tarde) + Math.max(0, direto)).toFixed(2)
    )
    const intervalo   = Number(horasEntre(horarios.SAIDA_ALMOCO, horarios.VOLTA_ALMOCO).toFixed(2))
    const intervaloMin = Math.round(intervalo * 60)
    const intervaloCurto = intervaloMinimo > 0 && horarios.SAIDA_ALMOCO && horarios.VOLTA_ALMOCO
      && intervaloMin < intervaloMinimo
      ? intervaloMinimo - intervaloMin : 0

    const semBatida = TIPOS_BATIDA.every(t => !horarios[t])
    // Dia que ainda não chegou não deve horas nem é falta: sem isto o mês
    // inteiro nasce no vermelho já no dia 1º.
    const futuro    = dia > hoje
    const previstasBase = diaUtil && !futuro ? carga : 0

    const descontado = descontados.get(dia)
    const horasDescontadas = descontado
      ? (descontado.diaTodo ? previstasBase : Math.min(descontado.minutos / 60, previstasBase))
      : 0
    const previstas = Number(Math.max(0, previstasBase - horasDescontadas).toFixed(2))

    // Horas abonadas por atestado ou falta justificada. Sem minutos
    // informados, abona o que faltou para fechar a jornada — é o caso de
    // quem saiu mais cedo para o médico e de quem não veio o dia inteiro.
    const abono = abonos.get(dia)
    let abonadas = 0
    if (abono && !abono.folga && previstas > 0) {
      abonadas = abono.diaTodo
        ? Math.max(0, previstas - trabalhadas)
        : Math.min(abono.minutos / 60, Math.max(0, previstas - trabalhadas))
      abonadas = Number(abonadas.toFixed(2))
    }

    // Atraso na entrada, respeitando a tolerância do cadastro
    let atrasoMin = 0
    if (diaUtil && !jornada.flexivel && horarios.ENTRADA && jornada.entrada != null) {
      const bateu = new Date(horarios.ENTRADA)
      const diff  = (bateu.getHours() * 60 + bateu.getMinutes()) - jornada.entrada
      if (diff > jornada.tolerancia) atrasoMin = diff
    }

    // A tolerância vale para os dois lados: se ela não conta o atraso de
    // 8 minutos, também não pode contar como extra os 8 que ficou a mais.
    // Regra da CLT (art. 58 §1º): dentro da tolerância do dia nada é
    // somado nem descontado; passou dela, o tempo todo conta, não só o
    // excedente.
    // Comparação em minutos inteiros: em horas decimais, 10 minutos viram
    // 0,17 contra uma tolerância de 0,1666… e o dia na borda escaparia.
    const diferenca   = Number((trabalhadas + abonadas - previstas).toFixed(2))
    const difMinutos  = Math.round((trabalhadas + abonadas - previstas) * 60)
    const dentroTolerancia = !semBatida && difMinutos !== 0 &&
      Math.abs(difMinutos) <= (jornada.tolerancia || 0)

    dias.push({
      dia,
      diaUtil,
      futuro,
      feriado:     setFeriado.has(dia),
      horarios,
      ajustadas:   reg.ajustadas,
      marcacoes:   reg.batidas,
      extras:      reg.extras,
      trabalhadas,
      intervalo,
      intervaloMin,
      intervaloCurto,
      previstas,
      previstasBase,
      horasDescontadas,
      atrasoMin,
      dentroTolerancia,
      abonadas,
      abono:       abono?.ocorrencia || null,
      saldoBruto:  diferenca,
      saldo:       dentroTolerancia ? 0 : diferenca,
      trocado,
      noturno,
      // Dia abonado não é falta: é dia que a lei manda pagar
      falta:       diaUtil && semBatida && !futuro && abonadas <= 0,
      incompleto:  !semBatida && TIPOS_BATIDA.some(t => !horarios[t]),
    })
  }

  const totais = dias.reduce((acc, d) => ({
    previstas:   acc.previstas   + d.previstas,
    trabalhadas: acc.trabalhadas + d.trabalhadas,
    faltas:      acc.faltas      + (d.falta ? 1 : 0),
    atrasos:     acc.atrasos     + (d.atrasoMin ? 1 : 0),
    trocados:    acc.trocados    + (d.trocado ? 1 : 0),
    intervalosCurtos: acc.intervalosCurtos + (d.intervaloCurto ? 1 : 0),
    noturnos:    acc.noturnos    + (d.noturno ? 1 : 0),
    atrasoMin:   acc.atrasoMin   + d.atrasoMin,
    // Hora em feriado ou folga é paga de outro jeito: separada à parte
    horasNaoUteis: acc.horasNaoUteis + (!d.diaUtil ? d.trabalhadas : 0),
    horasAbonadas: acc.horasAbonadas + d.abonadas,
    diasAbonados:  acc.diasAbonados  + (d.abonadas > 0 ? 1 : 0),
    // Soma dos saldos do dia, não trabalhadas menos previstas do mês: o que
    // a tolerância perdoou em cada dia não pode voltar no total.
    saldo:       acc.saldo       + d.saldo,
    diasTolerados: acc.diasTolerados + (d.dentroTolerancia ? 1 : 0),
    minutosTolerados: acc.minutosTolerados + (d.dentroTolerancia ? Math.round(Math.abs(d.saldoBruto) * 60) : 0),
  }), {
    previstas: 0, trabalhadas: 0, faltas: 0, atrasos: 0, atrasoMin: 0,
    horasNaoUteis: 0, saldo: 0, diasTolerados: 0, minutosTolerados: 0, trocados: 0,
    horasAbonadas: 0, diasAbonados: 0, intervalosCurtos: 0, noturnos: 0,
  })

  return {
    dias,
    jornada,
    totais: {
      ...totais,
      previstas:     Number(totais.previstas.toFixed(2)),
      horasNaoUteis: Number(totais.horasNaoUteis.toFixed(2)),
      horasAbonadas: Number(totais.horasAbonadas.toFixed(2)),
      trabalhadas:   Number(totais.trabalhadas.toFixed(2)),
      saldo:         Number(totais.saldo.toFixed(2)),
    },
  }
}

// ── Fechamento ─────────────────────────────────────────────────
export async function getFechamentos(tenantId, { competencia, funcionarioId } = {}) {
  let q = supabase
    .from('rh_ponto_fechamentos')
    .select('*, funcionarios(id, nome, apelido, whatsapp)')
    .eq('tenant_id', tid(tenantId))
    .order('competencia', { ascending: false })

  if (competencia)   q = q.eq('competencia', competencia)
  if (funcionarioId) q = q.eq('funcionario_id', funcionarioId)

  const { data, error } = await q
  if (tabelaFaltaPonto(error)) return { data: [], semEstrutura: true }
  if (error) throw error
  return { data: data || [], semEstrutura: false }
}

export async function salvarFechamento(tenantId, fechamento) {
  const { data, error } = await supabase
    .from('rh_ponto_fechamentos')
    .upsert({ ...fechamento, tenant_id: tid(tenantId) }, { onConflict: 'funcionario_id,competencia' })
    .select('id')
    .single()
  if (error) throw error
  return data?.id
}

/** SHA-256 do PDF enviado: prova que o assinado é o mesmo documento */
export async function hashArquivo(arrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', arrayBuffer)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function enviarEspelhoAssinado(file, tenantId, funcionarioId, competencia) {
  const ext = (file.name.split('.').pop() || 'pdf').toLowerCase()
  const caminho = `${tid(tenantId)}/assinados/${funcionarioId}/${competencia}-${Date.now()}.${ext}`
  const { data, error } = await supabase.storage
    .from(BUCKET_PONTO)
    .upload(caminho, file, { cacheControl: '3600', upsert: false })
  if (error) throw new Error('Erro ao enviar o espelho assinado: ' + error.message)
  return data.path
}

// ── Expurgo das selfies ────────────────────────────────────────
const CHAVE_EXPURGO = 'rh_ponto_ultimo_expurgo'

/** Roda no máximo uma vez por dia, ao abrir a aba Ponto. */
export async function expurgarFotosAntigas() {
  try {
    const hoje = isoLocal(new Date())
    if (localStorage.getItem(CHAVE_EXPURGO) === hoje) return 0
    localStorage.setItem(CHAVE_EXPURGO, hoje)
  } catch (_) { /* storage bloqueado: segue e tenta expurgar */ }

  const { data, error } = await supabase.rpc('rh_ponto_expirar_fotos', { p_meses: MESES_GUARDAR })
  if (error || !data?.length) return 0

  const caminhos = data.map(r => r.caminho).filter(Boolean)
  if (caminhos.length) {
    const { error: errStorage } = await supabase.storage.from(BUCKET_PONTO).remove(caminhos)
    if (errStorage) console.error('Falha ao apagar selfies expiradas', errStorage)
  }
  return caminhos.length
}

export { competenciaDe }
