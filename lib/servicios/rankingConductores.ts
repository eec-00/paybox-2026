// ============================================================
// Ranking y métricas de conductores (Servicios > Ranking conductores)
//
// Para un periodo (fecha de programación) y por conductor:
//  - Servicios: total, terminados, por terminar, por tipo, clientes.
//  - Uso de la app: en los servicios terminados, cuántas horas (hitos) marcó
//    el propio conductor desde la app y cuántas llenó la oficina en Odoo.
//  - Fotos: obligatorias enviadas vs. pedidas, extras, con ubicación GPS.
//  - Puntualidad: llegada al primer punto vs. la hora de cita.
//
// Cómo se sabe quién llenó cada hora: cuando el conductor marca un hito en la
// app queda una fila en service_locations (con su número de paso). Si la hora
// está en Odoo pero no hay esa fila, la llenó alguien de la oficina. El
// progreso a medias (conductor_servicios_progreso) cubre marcas sin GPS, y un
// servicio cerrado por el conductor en la app cuenta completo (ver
// cerradoPorConductor).
// Ojo: conductor_servicios_completados NO sirve para esto — el botón
// «Finalizar servicio» de la oficina también escribe ahí.
// ============================================================

import { getHitosForTask, detectTipoServicio, TIPOS_SERVICIO, type TaskTypeFlags, type TipoServicioKey } from './hitos'

export type RankingTask = TaskTypeFlags & {
  id: number
  stage_id: [number, string] | false
  partner_id: [number, string] | false
  x_studio_conductor: [number, string] | false
  x_studio_fecha_de_la_programacin: string | false
  x_studio_hora_de_cita?: number | false
  parent_id?: [number, string] | false
  [key: string]: unknown
}

/** Lo que el conductor dejó en PayBox, por servicio */
export interface DatosApp {
  /** Pasos (índice de hito) marcados con ubicación desde la app */
  pasosConGps: Map<number, Set<number>>
  /** Paso actual de un servicio a medias (conductor_servicios_progreso) */
  progreso: Map<number, number>
  /** Fotos por servicio: hito_key de cada foto y si traía GPS */
  fotos: Map<number, { hito_key: string; gps: boolean }[]>
  /** Terminados en la app (o por el botón Finalizar de la oficina) */
  completados: Set<number>
}

export const DATOS_APP_VACIOS: DatosApp = {
  pasosConGps: new Map(), progreso: new Map(), fotos: new Map(), completados: new Set(),
}

export type EstadoConductor = 'ok' | 'reg' | 'bad' | 'na'

export interface RankingConductor {
  nombre: string
  total: number
  terminados: number
  porTerminar: number
  /** Terminados donde el conductor marcó al menos una hora o subió una foto */
  terminadosConApp: number
  /** Horas (hitos) de los servicios terminados */
  horasEsperadas: number
  horasConductor: number
  horasOficina: number
  horasVacias: number
  fotosPedidas: number
  fotosEnviadas: number
  /** Fotos opcionales / condicionales que igual subió */
  fotosExtra: number
  fotosTotal: number
  fotosConGps: number
  citasMedidas: number
  citasATiempo: number
  /** Suma de minutos de atraso (solo las llegadas tarde) */
  minutosAtraso: number
  clientes: number
  porTipo: Partial<Record<TipoServicioKey, number>>
  // Porcentajes (0-100, null si no hay base)
  pctTerminado: number
  pctApp: number | null
  pctHorasPropias: number | null
  pctFotos: number | null
  pctPuntual: number | null
  atrasoPromedio: number | null
  estado: EstadoConductor
  /** Puntaje general 0-100 (null si tiene menos de PUNTAJE_MIN_TERMINADOS terminados) */
  puntaje: number | null
  /** Nota 0-100 de cada factor (null si no hay base para medirlo) */
  factores: Record<FactorPuntaje, number | null>
}

/** Un servicio del periodo, con lo que se midió en él */
export interface ServicioRanking {
  id: number
  /** S0XXXX; las subtareas usan el del servicio padre */
  codigo: string
  fecha: string
  conductor: string | null
  /** Placa del tracto (últimos 6 caracteres), si está asignada */
  placa: string | null
  cliente: string | null
  tipo: TipoServicioKey
  terminado: boolean
  /** El conductor marcó al menos una hora o subió una foto. Sin terminar y sin nada en la app: null (todavía no se sabe) */
  conApp: boolean | null
  /** Subió todas las fotos obligatorias (null = sin terminar o no se pedían) */
  fotosCompletas: boolean | null
  fotosPedidas: number
  fotosEnviadas: number
  /** Llegó a tiempo a la cita (null = sin cita u hora de llegada) */
  aTiempo: boolean | null
}

export interface RankingResultado {
  conductores: RankingConductor[]
  /** Todos los servicios del periodo, del más reciente al más antiguo */
  servicios: ServicioRanking[]
  total: number
  terminados: number
  sinConductor: number
  terminadosConApp: number
  horasEsperadas: number
  horasConductor: number
  horasOficina: number
  horasVacias: number
  fotosPedidas: number
  fotosEnviadas: number
  fotosTotal: number
  citasMedidas: number
  citasATiempo: number
  porDia: { fecha: string; terminados: number; porTerminar: number }[]
  porTipo: { tipo: TipoServicioKey; label: string; cantidad: number }[]
}

export interface RankingOpciones {
  start: string
  end: string
  /** Nombre del cliente; vacío o 'all' = todos */
  cliente?: string
  /** Contar también las subtareas de devolución / retiro de vacío */
  incluirSubtareas?: boolean
}

/**
 * Puntaje general: no gana solo quien termina más servicios, sino quien los
 * hace bien. Cada factor se mide de 0 a 100 y pesa según PESOS_PUNTAJE. Si un
 * factor no se puede medir (ej. ninguna cita con hora), su peso se reparte
 * entre los demás.
 */
export type FactorPuntaje = 'horas' | 'fotos' | 'app' | 'volumen' | 'puntualidad'
export const PESOS_PUNTAJE: Record<FactorPuntaje, number> = {
  horas: 30,       // horas marcadas por él (vs. oficina / vacías)
  fotos: 25,       // fotos obligatorias enviadas
  volumen: 20,     // servicios terminados, frente al que más terminó
  app: 15,         // terminados registrados en la app
  puntualidad: 10, // llegó a tiempo a la cita
}
export const FACTOR_LABEL: Record<FactorPuntaje, string> = {
  horas: 'Horas marcadas por él',
  fotos: 'Fotos obligatorias',
  volumen: 'Servicios terminados',
  app: 'Terminados con la app',
  puntualidad: 'Puntualidad',
}
/** Con menos terminados que esto el puntaje no es representativo */
export const PUNTAJE_MIN_TERMINADOS = 3

export function calcularPuntaje(f: Record<FactorPuntaje, number | null>): number | null {
  let suma = 0, pesos = 0
  for (const k of Object.keys(PESOS_PUNTAJE) as FactorPuntaje[]) {
    const v = f[k]
    if (v === null) continue
    suma += v * PESOS_PUNTAJE[k]
    pesos += PESOS_PUNTAJE[k]
  }
  return pesos ? Math.round(suma / pesos) : null
}

export interface ParteDelPuntaje {
  factor: FactorPuntaje
  /** Nota 0-100 en este factor (null = no se pudo medir) */
  nota: number | null
  /** Puntos que aporta y máximo que podría aportar (suman ~100 entre todos) */
  puntos: number
  maximo: number
}

/** Cuánto aporta cada factor al puntaje, en puntos sobre 100. Los factores
 * sin datos no aportan y su máximo se reparte entre los demás. */
export function desglosePuntaje(f: Record<FactorPuntaje, number | null>): ParteDelPuntaje[] {
  const claves = Object.keys(PESOS_PUNTAJE) as FactorPuntaje[]
  const pesosConDatos = claves.reduce((s, k) => s + (f[k] === null ? 0 : PESOS_PUNTAJE[k]), 0)
  return claves.map((k) => {
    const nota = f[k]
    if (nota === null || !pesosConDatos) return { factor: k, nota, puntos: 0, maximo: 0 }
    const maximo = (PESOS_PUNTAJE[k] * 100) / pesosConDatos
    return { factor: k, nota, puntos: (nota * maximo) / 100, maximo }
  })
}

/** Margen para considerar que llegó a tiempo a la cita */
export const TOLERANCIA_CITA_MIN = 15

const etapaDe = (t: RankingTask) => (t.stage_id ? t.stage_id[1].toLowerCase() : '')

export const esCancelado = (t: RankingTask) => etapaDe(t).includes('cancel')

/** Terminado = etapa «Servicio Finalizado» en Odoo o cerrado en la app.
 * «Finalizó carga - descarga» es una etapa intermedia (falta el retorno). */
export function esFinalizado(t: RankingTask, completados?: Set<number>): boolean {
  if (completados?.has(t.id)) return true
  const e = etapaDe(t)
  return e.includes('servicio finalizado') || e.includes('cerrado')
}

/** Fecha de programación de la tarea. Las subtareas suelen no traer fecha
 * propia: usan la del servicio padre, si está en la lista. */
export function fechaDe(t: RankingTask, porId: Map<number, RankingTask>): string | null {
  if (typeof t.x_studio_fecha_de_la_programacin === 'string') return t.x_studio_fecha_de_la_programacin
  if (t.parent_id) {
    const f = porId.get(t.parent_id[0])?.x_studio_fecha_de_la_programacin
    if (typeof f === 'string') return f
  }
  return null
}

/** Hora (float de Odoo) cargada. Odoo devuelve 0 para un campo hora vacío. */
const tieneHora = (v: unknown) => typeof v === 'number' && v > 0

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null)

/** Minutos de diferencia llegada − cita, llevados a ±12 h (cruce de medianoche) */
export function difCitaMin(llegada: number, cita: number): number {
  let d = Math.round((llegada - cita) * 60)
  if (d > 720) d -= 1440
  if (d < -720) d += 1440
  return d
}

/**
 * ¿El conductor cerró el servicio desde la app? La app obliga a marcar los
 * pasos en orden y el último cierra el servicio, así que en ese caso todas las
 * horas pasaron por la app — aunque alguna marca intermedia no tenga GPS (y el
 * progreso a medias se borra al cerrar). El botón «Finalizar» de la oficina
 * también deja el servicio en completados, pero sin marcas al final: por eso
 * se exige GPS en alguno de los dos últimos pasos.
 */
export function cerradoPorConductor(taskId: number, totalHitos: number, pasosGps: Set<number>, completados: Set<number>): boolean {
  if (!completados.has(taskId) || totalHitos === 0) return false
  for (const p of Array.from(pasosGps)) if (p >= totalHitos - 2) return true
  return false
}

/** Correcto: ≥80% de sus terminados con la app, ≥80% de las horas marcadas por
 * él y ≥85% de las fotos obligatorias. Regular: ≥60% con la app. */
function estadoDe(c: Pick<RankingConductor, 'terminados' | 'pctApp' | 'pctHorasPropias' | 'pctFotos'>): EstadoConductor {
  if (!c.terminados || c.pctApp === null) return 'na'
  if (c.pctApp >= 80 && (c.pctHorasPropias ?? 0) >= 80 && (c.pctFotos ?? 100) >= 85) return 'ok'
  if (c.pctApp >= 60) return 'reg'
  return 'bad'
}

function diasDelRango(start: string, end: string): string[] {
  const out: string[] = []
  const d = new Date(`${start}T12:00:00Z`)
  const last = new Date(`${end}T12:00:00Z`)
  while (d <= last && out.length < 400) {
    out.push(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

/** Tareas del periodo que entran en el cálculo (sirve también para saber de
 * qué servicios pedir fotos y ubicaciones a Supabase). */
export function tareasDelPeriodo(tasks: RankingTask[], op: RankingOpciones): RankingTask[] {
  const porId = new Map(tasks.map((t) => [t.id, t]))
  return tasks.filter((t) => {
    if (esCancelado(t)) return false
    if (!op.incluirSubtareas && t.parent_id) return false
    const f = fechaDe(t, porId)
    if (!f || f < op.start || f > op.end) return false
    if (op.cliente && op.cliente !== 'all') {
      // Las subtareas pueden no traer cliente propio: se usa el del padre
      const cli = t.partner_id || (t.parent_id ? porId.get(t.parent_id[0])?.partner_id : false)
      if (!cli || cli[1] !== op.cliente) return false
    }
    return true
  })
}

type Acum = Omit<RankingConductor,
  'clientes' | 'pctTerminado' | 'pctApp' | 'pctHorasPropias' | 'pctFotos' | 'pctPuntual' | 'atrasoPromedio' | 'estado' | 'puntaje' | 'factores'
> & { clientesSet: Set<string> }

function nuevoAcum(nombre: string): Acum {
  return {
    nombre, total: 0, terminados: 0, porTerminar: 0, terminadosConApp: 0,
    horasEsperadas: 0, horasConductor: 0, horasOficina: 0, horasVacias: 0,
    fotosPedidas: 0, fotosEnviadas: 0, fotosExtra: 0, fotosTotal: 0, fotosConGps: 0,
    citasMedidas: 0, citasATiempo: 0, minutosAtraso: 0, porTipo: {}, clientesSet: new Set(),
  }
}

/** "S01152 - Servicio de transporte (…)" → "S01152" */
function codigoDe(t: RankingTask): string {
  const nombre = t.parent_id ? t.parent_id[1] : typeof t.name === 'string' ? t.name : ''
  return nombre.split(' - ')[0] || `#${t.id}`
}

function placaDe(t: RankingTask): string | null {
  const v = t.x_studio_placa
  return (Array.isArray(v) && typeof v[1] === 'string' && v[1].slice(-6).trim()) || null
}

export interface ClienteCantidad { cliente: string; cantidad: number }
export const SIN_CLIENTE = 'Sin cliente'

/** Servicios por cliente, de mayor a menor. */
export function contarPorCliente(servicios: ServicioRanking[]): ClienteCantidad[] {
  const m = new Map<string, number>()
  for (const s of servicios) { const c = s.cliente ?? SIN_CLIENTE; m.set(c, (m.get(c) ?? 0) + 1) }
  return Array.from(m, ([cliente, cantidad]) => ({ cliente, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad || a.cliente.localeCompare(b.cliente, 'es'))
}

/** Placas que manejó en el periodo, la más usada primero. */
export function placasDe(servicios: ServicioRanking[]): string[] {
  const m = new Map<string, number>()
  for (const s of servicios) if (s.placa) m.set(s.placa, (m.get(s.placa) ?? 0) + 1)
  return Array.from(m).sort((a, b) => b[1] - a[1]).map(([p]) => p)
}

/** Serie por día (días sin servicios en cero). */
export function serviciosPorDia(servicios: ServicioRanking[], start: string, end: string) {
  const m = new Map<string, { terminados: number; porTerminar: number }>()
  for (const s of servicios) {
    const d = m.get(s.fecha) ?? { terminados: 0, porTerminar: 0 }
    if (s.terminado) d.terminados++; else d.porTerminar++
    m.set(s.fecha, d)
  }
  return diasDelRango(start, end).map((fecha) => ({ fecha, ...(m.get(fecha) ?? { terminados: 0, porTerminar: 0 }) }))
}

/** Orden por cantidad de servicios: más programados primero; a igualdad, más terminados. */
export function porServicios(a: RankingConductor, b: RankingConductor): number {
  return b.total - a.total || b.terminados - a.terminados || a.nombre.localeCompare(b.nombre, 'es')
}

/** Ordena por puntaje general (los de pocos datos al final); a igualdad, por terminados. */
export function calcularRanking(tasks: RankingTask[], op: RankingOpciones, app: DatosApp = DATOS_APP_VACIOS): RankingResultado {
  const porId = new Map(tasks.map((t) => [t.id, t]))
  const delPeriodo = tareasDelPeriodo(tasks, op)
  const porConductor = new Map<string, Acum>()
  const global = nuevoAcum('')
  let sinConductor = 0
  const servicios: ServicioRanking[] = []

  for (const t of delPeriodo) {
    const fin = esFinalizado(t, app.completados)
    const tipo = detectTipoServicio(t)
    const fecha = fechaDe(t, porId)!

    const nombre = t.x_studio_conductor ? t.x_studio_conductor[1] : null
    if (!nombre) sinConductor++
    let c: Acum | undefined
    if (nombre) {
      c = porConductor.get(nombre)
      if (!c) { c = nuevoAcum(nombre); porConductor.set(nombre, c) }
    }
    const destinos = c ? [global, c] : [global]
    const sumar = (k: keyof Acum, n = 1) => { for (const a of destinos) (a[k] as number) += n }

    sumar('total')
    for (const a of destinos) a.porTipo[tipo] = (a.porTipo[tipo] ?? 0) + 1
    const cli = t.partner_id || (t.parent_id ? porId.get(t.parent_id[0])?.partner_id : false)
    if (c && cli) c.clientesSet.add(cli[1])

    const hitos = getHitosForTask(t)
    const fotos = app.fotos.get(t.id) ?? []
    const conFoto = new Set(fotos.map((f) => f.hito_key))
    sumar('fotosTotal', fotos.length)
    sumar('fotosConGps', fotos.filter((f) => f.gps).length)

    const pasosGps = app.pasosConGps.get(t.id) ?? new Set<number>()
    const pasoProgreso = app.progreso.get(t.id) ?? 0
    const fila: ServicioRanking = {
      id: t.id, codigo: codigoDe(t), fecha, conductor: nombre, placa: placaDe(t), cliente: cli ? cli[1] : null, tipo, terminado: fin,
      conApp: pasosGps.size > 0 || pasoProgreso > 0 || fotos.length > 0 ? true : null,
      fotosCompletas: null, fotosPedidas: 0, fotosEnviadas: 0, aTiempo: null,
    }
    servicios.push(fila)

    // Puntualidad: primera llegada (el hito después de «Inicio de ruta») vs.
    // la hora de cita. Solo servicios principales con ambas horas.
    const cita = t.x_studio_hora_de_cita
    const llegadaHito = hitos[0]?.key === 'inicio_ruta' ? hitos[1] : undefined
    if (!t.parent_id && tieneHora(cita) && llegadaHito && tieneHora(t[llegadaHito.field])) {
      const dif = difCitaMin(t[llegadaHito.field] as number, cita as number)
      fila.aTiempo = dif <= TOLERANCIA_CITA_MIN
      sumar('citasMedidas')
      if (fila.aTiempo) sumar('citasATiempo')
      else sumar('minutosAtraso', dif)
    }

    if (!fin) { sumar('porTerminar'); continue }
    sumar('terminados')

    // Horas de un servicio terminado: quién las llenó
    const cerradoEnApp = cerradoPorConductor(t.id, hitos.length, pasosGps, app.completados)
    let propias = 0, oficina = 0, vacias = 0
    hitos.forEach((h, i) => {
      const marcadoApp = cerradoEnApp || pasosGps.has(i) || i < pasoProgreso
      if (marcadoApp) propias++
      else if (tieneHora(t[h.field])) oficina++
      else vacias++
    })
    sumar('horasEsperadas', hitos.length)
    sumar('horasConductor', propias)
    sumar('horasOficina', oficina)
    sumar('horasVacias', vacias)
    fila.conApp = propias > 0 || fotos.length > 0
    if (fila.conApp) sumar('terminadosConApp')

    for (const h of hitos) {
      if (h.foto === 'si') {
        sumar('fotosPedidas')
        fila.fotosPedidas++
        if (conFoto.has(h.key)) { sumar('fotosEnviadas'); fila.fotosEnviadas++ }
      } else if (conFoto.has(h.key)) {
        sumar('fotosExtra')
      }
    }
    if (fila.fotosPedidas > 0) fila.fotosCompletas = fila.fotosEnviadas === fila.fotosPedidas
  }

  const maxTerminados = Math.max(0, ...Array.from(porConductor.values()).map((a) => a.terminados))
  const conductores = Array.from(porConductor.values()).map((a): RankingConductor => {
    const { clientesSet, ...resto } = a
    const base = {
      ...resto,
      clientes: clientesSet.size,
      pctTerminado: pct(a.terminados, a.total) ?? 0,
      pctApp: pct(a.terminadosConApp, a.terminados),
      pctHorasPropias: pct(a.horasConductor, a.horasEsperadas),
      pctFotos: pct(a.fotosEnviadas, a.fotosPedidas),
      pctPuntual: pct(a.citasATiempo, a.citasMedidas),
      atrasoPromedio: a.citasMedidas - a.citasATiempo > 0 ? Math.round(a.minutosAtraso / (a.citasMedidas - a.citasATiempo)) : null,
    }
    const factores: Record<FactorPuntaje, number | null> = {
      horas: base.pctHorasPropias,
      fotos: base.pctFotos,
      volumen: pct(a.terminados, maxTerminados),
      app: base.pctApp,
      puntualidad: base.pctPuntual,
    }
    const puntaje = a.terminados >= PUNTAJE_MIN_TERMINADOS ? calcularPuntaje(factores) : null
    return { ...base, estado: estadoDe(base), puntaje, factores }
  }).sort((a, b) =>
    (a.puntaje === null ? 1 : 0) - (b.puntaje === null ? 1 : 0)
    || (b.puntaje ?? 0) - (a.puntaje ?? 0)
    || b.terminados - a.terminados || b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'))

  const porTipo = (Object.entries(global.porTipo) as [TipoServicioKey, number][])
    .map(([tipo, cantidad]) => ({ tipo, label: TIPOS_SERVICIO[tipo].label, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad)

  return {
    conductores,
    servicios: servicios.sort((a, b) => b.fecha.localeCompare(a.fecha) || b.codigo.localeCompare(a.codigo)),
    total: global.total,
    terminados: global.terminados,
    sinConductor,
    terminadosConApp: global.terminadosConApp,
    horasEsperadas: global.horasEsperadas,
    horasConductor: global.horasConductor,
    horasOficina: global.horasOficina,
    horasVacias: global.horasVacias,
    fotosPedidas: global.fotosPedidas,
    fotosEnviadas: global.fotosEnviadas,
    fotosTotal: global.fotosTotal,
    citasMedidas: global.citasMedidas,
    citasATiempo: global.citasATiempo,
    porDia: serviciosPorDia(servicios, op.start, op.end),
    porTipo,
  }
}
