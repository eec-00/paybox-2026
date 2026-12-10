// ============================================================================
// Adicionales del pago a conductores (módulo Pruebas · Pagos conductores).
//
// Fuente única: «Reglas de liquidación de conductores · Guía de implementación
// para Michael · Piloto v1.0 · 07/11/2026» (13 conceptos, §1–§4).
// SOLO SIMULACIÓN: no paga, no descuenta ni sincroniza con Odoo.
//
// Estados por línea: 'simulado' (importe propuesto), 'requiere_revision' (sin
// importe: falta dato, umbral o evidencia) y 'pagado' (gasto ya desembolsado:
// se muestra, nunca se vuelve a sumar).
//
// Hitos: los que marca el conductor en la app. I13/D12 («Servicio
// finalizado») son cierres administrativos y nunca activan un pago.
// Horarios en minutos desde la medianoche del día de programación (> 1440 =
// días después), ver lib/servicios/fechasHitos.ts.
//
// Desde VIGENCIA_REGLAS_NOV (pagosConductores.ts) rigen las respuestas de
// Margiory al correo de Mirella (nov. 2026): cena por hora efectiva de
// devolución (I12 desde las 19:00) y ADHT por retiro antes de las 06:00 (I04)
// con devolución tardía; el ADHT reemplaza a la cena en todos los clientes.
// Los servicios anteriores conservan las reglas de la guía v1.0.
//
// 08 · Pernocte (S/40): no tiene hito disparador. Sale de la solicitud «Voy a
// pernoctar» de la app, aprobada por Operaciones en Pruebas > Pernoctes
// (lib/pernoctes/reglas.ts). 05 · Devolución posterior Crosland ya no se paga
// aparte: va en la tarifa (Rosario, 12/11/2026). El tramo base y el reparto Crosland A/B (06 · TDC
// de Crosland) los calcula motorZonas.ts.
// ============================================================================

import {
  reglasNuevas, servicioCodigo, VIGENCIA_REGLAS_NOV, type AsistenciaPago, type DevolucionPago, type GastoPago, type ServicioPago,
} from './pagosConductores'
import type { PernoctePago } from './pagosConductores'
import { EXCLUSION_CORTA, MONTO_PERNOCTE, MOTIVOS_PERNOCTE, type ExclusionPernocte, type MotivoPernocte } from '@/lib/pernoctes/reglas'
import { esDomingo, feriadoPeru } from './feriadosPeru'

export type ConceptoAdicional =
  | 'cena'
  | 'adht'
  | 'crosland_nocturno'
  | 'crosland_medianoche'
  | 'tdc'
  | 'retiro_0300'
  | 'pernocte'
  | 'maquina'
  | 'bono'
  | 'viatico'
  | 'gasto'
  | 'no_devolucion'
  | 'sabado'
  | 'domingo_feriado'

export type EstadoAdicional = 'simulado' | 'requiere_revision' | 'pagado'

/** Número y nombre del concepto en la tabla-resumen de la guía (§1) */
export const CONCEPTO_LABEL: Record<ConceptoAdicional, string> = {
  cena: '01 · Cena ordinaria',
  adht: '02 · Cena extraordinaria (ADHT)',
  crosland_nocturno: '03 · Crosland nocturno',
  crosland_medianoche: '04 · Crosland medianoche',
  tdc: '06 · TDC por otro conductor',
  retiro_0300: '07 · Retiro 03:00',
  pernocte: '08 · Pernocte',
  maquina: '09 · Máquina',
  bono: '10 · Bono ocho integrales',
  viatico: '11 · Viático provincia',
  gasto: '12 · Gasto reembolsable',
  no_devolucion: '13 · No devolución',
  sabado: '14 · Sábado fuera de horario',
  domingo_feriado: '15 · Domingo o feriado',
}

export interface Adicional {
  concepto: ConceptoAdicional
  /** null si requiere revisión */
  monto: number | null
  estado: EstadoAdicional
  /** Fecha de programación (null para conceptos semanales) */
  fecha: string | null
  servicio: string | null
  /** Qué pasó, con horas */
  detalle: string
  /** Por qué requiere revisión (null si simulado) */
  motivo: string | null
  /** Regla de la guía v1.0 */
  regla: string
  /** Códigos de hito usados (I08, D10…) */
  hitos: string[]
  /** Tareas de Odoo que sustentan el adicional */
  servicioIds: number[]
  /** Claves de hito a resaltar en el detalle ('cita' = hora de cita) */
  claves: string[]
  umbral?: { min: number; label: string }
}

const FECHA_NUEVAS = VIGENCIA_REGLAS_NOV.split('-').reverse().join('/')

/** Reglas que rigen desde VIGENCIA_REGLAS_NOV (respuesta de Margiory, nov. 2026) */
export const REGLAS_NUEVAS: Partial<Record<ConceptoAdicional, string>> = {
  cena: `Desde el ${FECHA_NUEVAS} · S/20. Importación: devolución efectiva del contenedor (I12, hora real marcada en la app, no la cita) a partir de las 19:00 (Margiory, nov. 2026). Despacho: D10 a partir de las 19:00. Si la devolución la hace otro conductor (B), la cena es para B cuando además trabajó ese día en otro servicio; el conductor A no cobra nada (Margiory, 18/11/2026). Una sola cena por día. Nunca I13/D12 ni hora de regreso a cochera.`,
  adht: `Desde el ${FECHA_NUEVAS} · S/30. Cena extraordinaria: retiro efectivo del contenedor (I04 Salida almacén de retiro) antes de las 06:00 y devolución efectiva (I12) tarde, con horas reales, no las de la cita. Devolución desde las 17:00 (opción A, elegida por Margiory). Reemplaza a la cena de S/20, no se acumulan (Margiory, nov. 2026).`,
}

export const REGLAS: Record<ConceptoAdicional, string> = {
  cena: 'Guía §3.01 · S/20. Importación: I08 (Fin descarga) después de las 19:00; despacho: D10. Crosland: también si el mismo conductor devuelve (I12) después de las 19:00, porque la devolución va en su tarifa (Rosario, 12/11/2026). En otros clientes, si I08/D10 fue antes de las 19:00 pero el conductor siguió trabajando después (I09/D11, I10–I12), requiere revisión. Nunca I13/D12 ni hora de regreso a cochera.',
  adht: 'S/30. Regla de Margiory (10/11/2026), confirmada el 12/11/2026 en lugar de la guía §3.02: I10 (Llegada a depósito) a las 17:00 o después, con cita de devolución a las 17:00 o después (Servicio Extraordinario, SSEE: el mismo conductor hace retiro, traslado y devolución de vacío). Si el conductor ingresa (I11) antes de la cita, no corresponde: ya lo cubre la máquina. Crosland: el ADHT reemplaza a la cena (Rosario, 12/11/2026).',
  crosland_nocturno: 'Guía §3.03 · S/30 ref. Crosland, atención desde I06 (Ingreso cliente). Hito decisivo: I09 (Salida cliente) después de las 22:00, definido por Margiory el 10/11/2026. No usar I12 ni I13; no duplicar con ADHT.',
  crosland_medianoche: 'Guía §3.04 · S/50 ref. Crosland, atención desde I06. Hito decisivo: I09 (Salida cliente) después de las 00:00, igual que el nocturno (Margiory, 12/11/2026). Sustituye los S/30 nocturnos; no se suman (Rosario, 12/11/2026).',
  tdc: 'Guía §3.06 · Otros clientes: el conductor B que devuelve el contenedor de otro cobra S/30 si lo devuelve en APM o DPW y S/20 en cualquier otro almacén (Rosario, 12/11/2026). Basta I12 en la subtarea asignada. Crosland va en la tarifa base (CR-03/CR-04).',
  pernocte: 'S/40 por cada noche efectiva en que el conductor duerme en su camión por la operación (Margiory, nov. 2026). Fuente: solicitud «Voy a pernoctar» de la app (motivo, hora, ubicación y evidencia) aprobada en Pruebas > Pernoctes; autoriza Charito si la evidencia es clara, si no Emerson. No corresponde si la unidad se quedó en el cliente y el conductor volvió a su casa, si se depositó hotel o movilidad de retorno, ni en viajes a provincia (ahí se paga hospedaje y, si la unidad no queda en el almacén del cliente, cochera — Rosario). No se activa por cruzar la medianoche. Pendiente: compatibilidad con cena y con retiro 03:00.',
  retiro_0300: 'Guía §3.07 · S/20. Cita original Odoo de RETIRO exactamente a las 03:00; contrastar I01 (Inicio ruta), I02/I03 y foto de salida de cochera. No aplica a cita 03:30 ni a I01 aislado. Revisar incompatibilidad con pernocte.',
  maquina: 'Guía §3.09 · S/5 por día válido, máximo S/30 por semana (seis días). Día válido: servicio asignado ese día y entrada marcada en el módulo Asistencia de la app (la salida no es obligatoria). Si no marcó entrada pero inició un servicio ese día, el inicio del servicio cuenta como entrada. No aplica a días sin servicio.',
  bono: 'Guía §3.10 · S/100 semanal. Ocho Sxxxxx únicos y completos (sábado–viernes). Importación: I08/I09 + devolución propia I12. Despacho/exportación: flujo propio completo. Las entregas de isotanque lleno o vacío sí cuentan. NO son acumulables: traslados internos de isotanque (ITK), viajes a provincia (fuera de Lima) y devoluciones por terceros (Rosario, 11 y 12/11/2026).',
  viatico: 'Guía §3.11 · S/35. Despacho a provincia con D06/D07/D08/D11, destino físico Odoo, autorización previa y comprobante. Excluye Chancay. D07 solo no activa el viático.',
  gasto: 'Guía §3.12 · Importe realmente sustentado en el módulo Gastos de la app (comprobante). Diferenciar pendiente y pagado; no abonar dos veces lo ya desembolsado. Gastos en dólares: tipo de cambio venta de la SBS del día del gasto (Rosario, 12/11/2026), serie PD04640PD del BCRP; fin de semana o feriado: el último publicado.',
  no_devolucion: 'Guía §3.13 · Incidencia. Ausencia de I12 no prueba por sí sola la falta de devolución; Operaciones puede acreditarla. Descuento histórico S/20: PROHIBIDO AUTOMATIZAR.',
  sabado: 'Rosario, reunión del 01/12/2026 · Los sábados la jornada normal termina a las 14:00. Si el último hito operativo del día (de todos sus servicios y devoluciones, sin contar el cierre «Servicio finalizado») pasa de las 14:00 y es antes de las 19:00: S/20. Desde las 19:00: S/30 (reemplaza a la cena de S/20 de ese día). Si pasa de las 22:00 se paga como noche con cena: monto por definir, queda en revisión. Uno por sábado.',
  domingo_feriado: 'Rosario, reunión del 03/12/2026 · El servicio programado un domingo o un feriado nacional se paga doble: este adicional suma otra vez la tarifa base que le toca al conductor por ese servicio. Feriados: los 16 del calendario oficial del Perú (incluye Jueves y Viernes Santo); los días no laborables del sector público no cuentan. Si la tarifa base está en revisión, el adicional también, hasta que tenga precio.',
}

const ETAPA_FINALIZADA = 'Servicio Finalizado'
const MIN_19 = 19 * 60
const MIN_17 = 17 * 60
const MIN_06 = 6 * 60
const MIN_22 = 22 * 60
const MIN_14 = 14 * 60
const MIN_24 = 24 * 60
const CITA_0300 = 3 * 60
const MAQUINA_DIA = 5
const MAQUINA_DIAS_MAX = 6
const BONO_MIN = 8

export function horaLabel(min: number): string {
  const m = ((min % 1440) + 1440) % 1440
  const txt = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  return min >= 1440 ? `${txt} (+1 día)` : txt
}

export function esFinalizado(etapa: string | null): boolean {
  return etapa === ETAPA_FINALIZADA
}

export function esPuerto(almacen: string | null): boolean {
  const a = (almacen ?? '').toUpperCase()
  return a.includes('DPW') || a.includes('DP WORLD') || /\bAPM/.test(a)
}

/**
 * Clientes (partner_id de Odoo) que se pagan con la tarifa Crosland, confirmados
 * por Margiory el 12/11/2026: «aplica para todos», salvo Crosland Técnica (es
 * contacto, no almacén de entrega) y el contacto de facturación «Crossland Facturas».
 */
export const CROSLAND_ODOO_IDS: Record<number, string> = {
  308: 'CROSLAND MOTOS S.A.C',
  417: 'CROSLAND MOTOS · Akemi Kiwaki Arauco',
  964: 'CROSLAND MOTOS · Elevadores',
  1063: 'CROSLAND MOTOS · Santa Rosa',
  419: 'CROSLAND MOTOS · Sensores',
  420: 'CROSLAND REPUESTOS S.A.C.',
  421: 'CROSLAND REPUESTOS · Almacén Callao',
  317: 'HERTFORD AUTOMOTRIZ S.A.',
  360: 'HERTFORD AUTOMOTRIZ · entrega',
}

/** Excluidos expresamente por Margiory (12/11/2026) */
export const CROSLAND_EXCLUIDOS: Record<number, string> = {
  804: 'CROSLAND TECNICA S.A.',
  918: 'Crossland Facturas',
}

export function esCrosland(clienteId: number | null): boolean {
  return clienteId !== null && clienteId in CROSLAND_ODOO_IDS
}

/** Minutos de un hito marcado, o null */
export function hora(s: ServicioPago, key: string): number | null {
  return s.horarios.linea.find(h => h.key === key)?.min ?? null
}

/** ¿El hito quedó registrado con ubicación desde la app? (fuente de la marca, guía §2) */
function conUbicacion(s: ServicioPago, key: string): boolean {
  return s.horarios.linea.find(h => h.key === key)?.real ?? false
}

/** «I08 19:30» o «I08 19:30 (sin ubicación)» o «I08 —» */
function marca(s: ServicioPago, key: string, codigo: string): string {
  const m = hora(s, key)
  if (m === null) return `${codigo} —`
  return `${codigo} ${horaLabel(m)}${conUbicacion(s, key) ? '' : ' (sin ubicación)'}`
}

const RECONSTRUCCION: [string, string][] = [
  ['salida_cliente', 'I09'], ['llegada_devolucion', 'I10'], ['ingreso_devolucion', 'I11'], ['contenedor_devuelto', 'I12'],
]

function sim(base: Omit<Adicional, 'estado' | 'motivo'>): Adicional {
  return { ...base, estado: 'simulado', motivo: null }
}
function rev(base: Omit<Adicional, 'estado' | 'motivo' | 'monto'>, motivo: string): Adicional {
  return { ...base, monto: null, estado: 'requiere_revision', motivo }
}

// ── 01 · Cena ───────────────────────────────────────────────────────────

const CENA: Record<string, { fin: [string, string]; despues: [string, string][] }> = {
  importacion: {
    fin: ['fin_descarga', 'I08'],
    despues: [['salida_cliente', 'I09'], ['llegada_devolucion', 'I10'], ['ingreso_devolucion', 'I11'], ['contenedor_devuelto', 'I12']],
  },
  despacho: { fin: ['fin_descarga', 'D10'], despues: [['salida_destino', 'D11']] },
}

/** Desde VIGENCIA_REGLAS_NOV: la cena la define la hora efectiva de devolución (I12) */
function cenaNuevaDe(s: ServicioPago): Adicional | null {
  const def = CENA[s.flujo]
  if (!def || !s.fecha) return null
  const base = {
    concepto: 'cena' as const, fecha: s.fecha, servicio: servicioCodigo(s.name), regla: REGLAS_NUEVAS.cena!,
    servicioIds: [s.id], umbral: { min: MIN_19, label: 'Desde 19:00' },
  }
  if (s.flujo === 'despacho') {
    const d10 = hora(s, 'fin_descarga')
    if (d10 !== null && d10 >= MIN_19) {
      return sim({ ...base, monto: 20, detalle: `${marca(s, 'fin_descarga', 'D10')} (Fin descarga)`, hitos: ['D10'], claves: ['fin_descarga'] })
    }
    const d11 = hora(s, 'salida_destino')
    if (d11 === null || d11 < MIN_19) return null
    return rev(
      { ...base, detalle: `${d10 === null ? 'D10 sin marcar' : marca(s, 'fin_descarga', 'D10')}; ${marca(s, 'salida_destino', 'D11')}`, hitos: ['D10', 'D11'], claves: ['fin_descarga', 'salida_destino'] },
      d10 === null ? 'D10 sin marcar y salió del destino después de las 19:00' : 'D10 antes de las 19:00 pero salió del destino después',
    )
  }
  // Importación: si la devolución la hace otro conductor, su cena se ve en la subtarea
  if (s.devolucionOtroConductor) return null
  const i12 = hora(s, 'contenedor_devuelto')
  if (i12 !== null) {
    if (i12 < MIN_19) return null
    return sim({ ...base, monto: 20, detalle: `${marca(s, 'contenedor_devuelto', 'I12')} (devolución efectiva)`, hitos: ['I12'], claves: ['contenedor_devuelto'] })
  }
  const previo = (['ingreso_devolucion', 'llegada_devolucion'] as const).map(k => [k, hora(s, k)] as const).find(([, m]) => m !== null && m >= MIN_19)
  if (!previo) return null
  const [k] = previo
  const c = k === 'ingreso_devolucion' ? 'I11' : 'I10'
  return rev(
    { ...base, detalle: `${marca(s, k, c)}; I12 sin marcar`, hitos: [c, 'I12'], claves: [k, 'contenedor_devuelto'] },
    `Sin I12 (devolución efectiva), pero ${c} ya fue después de las 19:00`,
  )
}

/** Desde VIGENCIA_REGLAS_NOV: el conductor B devolvió el vacío de otro después de las 19:00 */
function cenaDevolucionTerceroDe(d: DevolucionPago, todos: ServicioPago[]): Adicional | null {
  if (!reglasNuevas(d.fecha) || d.devueltoMin === null || d.devueltoMin < MIN_19) return null
  if (d.conductorId === null || d.conductorId === d.padreConductorId) return null
  // «Si viene todo el día trabajando y además devuelve un vacío, el pago va para él» (Margiory, 18/11/2026)
  const otros = todos.filter(s => s.conductorId === d.conductorId && s.fecha === d.fecha && s.id !== d.padreId)
  const linea = {
    concepto: 'cena' as const, fecha: d.fecha || null, servicio: servicioCodigo(d.padreName), regla: REGLAS_NUEVAS.cena!,
    detalle: `Devolvió el vacío de ${d.padreConductor ?? 'otro conductor'}${d.almacen ? ` en ${d.almacen}` : ''} · I12 ${horaLabel(d.devueltoMin)}`
      + (otros.length ? ` · ese día también hizo ${otros.map(s => servicioCodigo(s.name)).join(', ')}` : ''),
    hitos: ['I12'], servicioIds: [d.padreId, ...otros.map(s => s.id)], claves: [], umbral: { min: MIN_19, label: 'Desde 19:00' },
  }
  if (otros.length === 0) return rev(linea, 'Solo hizo esta devolución ese día: la cena va para quien viene trabajando todo el día')
  return sim({ ...linea, monto: 20 })
}

function cenaDe(s: ServicioPago): Adicional | null {
  if (reglasNuevas(s.fecha)) return cenaNuevaDe(s)
  const def = CENA[s.flujo]
  if (!def || !s.fecha) return null
  const [keyFin, codFin] = def.fin
  const fin = hora(s, keyFin)
  const base = {
    concepto: 'cena' as const, fecha: s.fecha, servicio: servicioCodigo(s.name), regla: REGLAS.cena,
    servicioIds: [s.id], umbral: { min: MIN_19, label: 'Límite 19:00' },
  }
  if (fin !== null && fin > MIN_19) {
    return sim({ ...base, monto: 20, detalle: `${marca(s, keyFin, codFin)} (Fin descarga)`, hitos: [codFin], claves: [keyFin] })
  }
  // Crosland: la devolución propia va en la tarifa; si termina después de las 19:00 se paga la cena
  const i12 = hora(s, 'contenedor_devuelto')
  if (s.flujo === 'importacion' && esCrosland(s.clienteId) && !s.devolucionOtroConductor && i12 !== null && i12 > MIN_19) {
    return sim({
      ...base, monto: 20, detalle: `${fin === null ? `${codFin} sin marcar` : marca(s, keyFin, codFin)}; ${marca(s, 'contenedor_devuelto', 'I12')} (devolución propia)`,
      hitos: [codFin, 'I12'], claves: [keyFin, 'contenedor_devuelto'],
    })
  }
  const posterior = def.despues.map(([k, c]) => [k, c, hora(s, k)] as const).find(([, , m]) => m !== null && m > MIN_19)
  if (!posterior) return null
  const [k, c] = posterior
  return rev(
    { ...base, detalle: `${fin === null ? `${codFin} sin marcar` : marca(s, keyFin, codFin)}; ${marca(s, k, c)}`, hitos: [codFin, c], claves: [keyFin, k] },
    fin === null ? `${codFin} sin marcar y siguió trabajando después de las 19:00` : `${codFin} antes de las 19:00 pero siguió trabajando después`,
  )
}

// ── 02 · ADHT ───────────────────────────────────────────────────────────

/** Desde VIGENCIA_REGLAS_NOV: retiro efectivo (I04) antes de las 06:00 y devolución efectiva (I12) tarde */
function adhtNuevoDe(s: ServicioPago): Adicional | null {
  if (s.flujo !== 'importacion' || s.devolucionOtroConductor) return null
  const i12 = hora(s, 'contenedor_devuelto')
  if (i12 === null || i12 < MIN_17) return null
  const i04 = hora(s, 'salida_almacen_retiro')
  if (i04 !== null && i04 >= MIN_06) return null
  const linea = {
    concepto: 'adht' as const, fecha: s.fecha || null, servicio: servicioCodigo(s.name), regla: REGLAS_NUEVAS.adht!,
    detalle: `${marca(s, 'salida_almacen_retiro', 'I04')} (retiro) → ${marca(s, 'contenedor_devuelto', 'I12')} (devolución)`,
    hitos: ['I04', 'I12'], servicioIds: [s.id], claves: ['salida_almacen_retiro', 'contenedor_devuelto'],
    umbral: { min: MIN_17, label: 'Devolución desde 17:00' },
  }
  if (i04 === null) return rev(linea, 'Devolución tardía pero sin I04 (salida del almacén de retiro) para comprobar el retiro antes de las 06:00')
  return sim({ ...linea, monto: 30 })
}

function adhtDe(s: ServicioPago): Adicional | null {
  if (reglasNuevas(s.fecha)) return adhtNuevoDe(s)
  if (s.flujo !== 'importacion' || s.devolucionOtroConductor) return null
  const i10 = hora(s, 'llegada_devolucion')
  if (i10 === null || i10 < MIN_17) return null
  const cita = s.citaDevolucion ?? null
  // SSEE (Servicio Extraordinario): el mismo conductor hace retiro + traslado + devolución de vacío
  // y la cita de devolución es de 17:00 en adelante. Cita = Fecha de Devolucion + Hora de Devolucion.
  if (cita !== null && cita < MIN_17) return null
  const i11 = hora(s, 'ingreso_devolucion')
  if (cita !== null && i11 !== null && i11 < cita) return null
  const linea = {
    concepto: 'adht' as const, fecha: s.fecha || null, servicio: servicioCodigo(s.name), regla: REGLAS.adht,
    detalle: `Cita ${cita === null ? 'sin hora en Odoo' : horaLabel(cita)} · ${RECONSTRUCCION.slice(1).map(([k, c]) => marca(s, k, c)).join(' → ')}`,
    hitos: ['Cita', 'I10', 'I11', 'I12'], servicioIds: [s.id], claves: ['llegada_devolucion', 'ingreso_devolucion', 'contenedor_devuelto'],
    umbral: { min: MIN_17, label: 'Límite 17:00' },
  }
  if (cita === null) return rev(linea, 'Falta la hora de la cita de devolución en Odoo (hoy la cita solo se adjunta como archivo)')
  return sim({ ...linea, monto: 30 })
}

// ── 03/04 · Crosland ─────────────────────────────────────────────────

function croslandDe(s: ServicioPago): Adicional | null {
  if (s.flujo !== 'importacion' || !esCrosland(s.clienteId)) return null
  const [i06, i09] = ['ingreso_cliente', 'salida_cliente'].map(k => hora(s, k))
  const base = { fecha: s.fecha || null, servicio: servicioCodigo(s.name), servicioIds: [s.id] }
  const intervalo = [['ingreso_cliente', 'I06'], ['inicio_descarga', 'I07'], ['fin_descarga', 'I08'], ['salida_cliente', 'I09']]
    .map(([k, c]) => marca(s, k, c)).join(' → ')

  // 04 · medianoche y 03 · nocturno: decide I09 Salida cliente, después de las
  // 00:00 o de las 22:00 (Margiory, 10/11 y 12/11/2026)
  const medianoche = i09 !== null && i09 >= MIN_24
  const nocturno = !medianoche && i09 !== null && i09 >= MIN_22
  if (medianoche || nocturno) {
    const concepto = medianoche ? 'crosland_medianoche' as const : 'crosland_nocturno' as const
    const linea = {
      ...base, concepto, detalle: intervalo, regla: REGLAS[concepto],
      hitos: ['I06', 'I09'],
      claves: ['ingreso_cliente', 'salida_cliente'],
      umbral: medianoche ? { min: MIN_24, label: 'Límite 00:00' } : { min: MIN_22, label: 'Límite 22:00' },
    }
    if (i06 === null) return rev(linea, 'Falta I06 (Ingreso cliente) para reconstruir la atención en el cliente')
    return sim({ ...linea, monto: medianoche ? 50 : 30 })
  }

  // 05 · la devolución propia no se paga aparte: va en la tarifa y suma la cena (Rosario, 12/11/2026)
  return null
}

// ── 06 · TDC fuera de Crosland ──────────────────────────────────────────

function tdcDe(d: DevolucionPago, padre: ServicioPago | undefined): Adicional | null {
  if (d.conductorId === null || d.conductorId === d.padreConductorId) return null
  if (padre && esCrosland(padre.clienteId)) return null // CR-03/CR-04 en motorZonas
  const linea = {
    concepto: 'tdc' as const, fecha: d.fecha || null, servicio: servicioCodigo(d.padreName), regla: REGLAS.tdc,
    detalle: `Devolución de ${d.padreConductor ?? 'otro conductor'}${d.almacen ? ` en ${d.almacen}` : ''} · I12 ${d.devueltoMin === null ? 'sin marcar' : horaLabel(d.devueltoMin)}`,
    hitos: ['I12'], servicioIds: [d.padreId], claves: [],
  }
  if (d.devueltoMin === null) return rev(linea, 'Sin I12 en la subtarea de devolución')
  return sim({ ...linea, monto: esPuerto(d.almacen) ? 30 : 20 })
}

// ── 07 · Retiro 03:00 ───────────────────────────────────────────────────

function retiroDe(s: ServicioPago): Adicional | null {
  if (s.horaCita !== CITA_0300) return null
  const i01 = hora(s, 'inicio_ruta')
  const linea = {
    concepto: 'retiro_0300' as const, fecha: s.fecha || null, servicio: servicioCodigo(s.name), regla: REGLAS.retiro_0300,
    detalle: `Cita ${horaLabel(s.horaCita)} · ${marca(s, 'inicio_ruta', 'I01')} · ${marca(s, 'llegada_cola_retiro', 'I02')} · ${marca(s, 'ingreso_almacen_retiro', 'I03')}`,
    hitos: ['Cita', 'I01', 'I02', 'I03'], servicioIds: [s.id], claves: ['cita', 'inicio_ruta', 'llegada_cola_retiro', 'ingreso_almacen_retiro'],
  }
  if (i01 === null) return rev(linea, 'Sin I01 (Inicio ruta) que respalde la salida')
  // La app no pide foto en I01: la hora de salida se acepta solo si quedó registrada con ubicación
  if (!conUbicacion(s, 'inicio_ruta')) return rev(linea, 'Salida de cochera sin ubicación registrada ni foto: hay que comprobarla, no asumirla')
  return sim({ ...linea, monto: 20 })
}

// ── 08 · Pernocte ───────────────────────────────────────────────────────

const PENDIENTE_PERNOCTE: Record<string, string> = {
  pendiente: 'Pendiente de aprobación en Pruebas > Pernoctes',
  escalado: 'Escalado a Emerson: falta su decisión',
}

function pernocteDe(p: PernoctePago, todos: ServicioPago[]): Adicional | null {
  if (p.estado === 'rechazado' || p.estado === 'anulado') return null
  const s = todos.find(x => x.id === p.servicioId)
  const [y, m, d] = p.noche.split('-')
  const linea = {
    concepto: 'pernocte' as const, fecha: p.noche, servicio: servicioCodigo(p.servicio), regla: REGLAS.pernocte,
    detalle: `Noche del ${d}/${m}/${y} · ${MOTIVOS_PERNOCTE[p.motivo as MotivoPernocte] ?? p.motivo} · ${p.evidencias} foto(s)${p.revisadoPor ? ` · revisó ${p.revisadoPor}` : ''}`,
    hitos: ['App Pernocte'], servicioIds: s ? [s.id] : [], claves: [],
  }
  if (p.estado !== 'aprobado') return rev(linea, PENDIENTE_PERNOCTE[p.estado] ?? `Estado ${p.estado}`)
  if (p.exclusiones.length) {
    return rev(linea, `Aprobado, pero marcado: ${p.exclusiones.map(k => EXCLUSION_CORTA[k as ExclusionPernocte] ?? k).join(', ')}`)
  }
  if (s?.atributos.zona === 'Provincia') {
    return rev(linea, 'El servicio es a provincia en Odoo: ahí se paga hospedaje, no pernocte')
  }
  return sim({ ...linea, monto: MONTO_PERNOCTE })
}

function diaAnterior(fecha: string): string {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1, 12)).toISOString().slice(0, 10)
}

// ── 09 · Máquina ────────────────────────────────────────────────────────

/** ¿El conductor inició el servicio? Marcó al menos un hito operativo
 * (el cierre administrativo «Servicio finalizado» no cuenta). */
function servicioIniciado(s: ServicioPago): boolean {
  return s.horarios.linea.some(h => h.key !== 'servicio_finalizado' && h.min !== null)
}

/** Día válido: servicio asignado ese día + entrada en Asistencia (la salida
 * no es obligatoria). Si no marcó entrada pero inició un servicio ese día, el
 * inicio del servicio cuenta como su entrada. */
function maquinaDe(servicios: ServicioPago[], asistencias: AsistenciaPago[]): Adicional | null {
  const conServicio = new Set(servicios.flatMap(s => s.fecha ? [s.fecha] : []))
  const conEntrada = new Set(asistencias.map(a => a.fecha))
  const iniciados = new Set(servicios.flatMap(s => s.fecha && servicioIniciado(s) ? [s.fecha] : []))
  const validos = Array.from(conServicio).filter(f => conEntrada.has(f) || iniciados.has(f)).sort()
  if (validos.length === 0) return null
  const contados = validos.slice(0, MAQUINA_DIAS_MAX)
  const porServicio = contados.filter(f => !conEntrada.has(f))
  return sim({
    concepto: 'maquina' as const, fecha: null, servicio: null, regla: REGLAS.maquina, hitos: ['Asistencia'],
    servicioIds: servicios.filter(s => s.fecha && contados.includes(s.fecha)).map(s => s.id), claves: [],
    detalle: `${contados.length} día(s) con entrada y servicio${porServicio.length ? ` · entrada tomada del inicio del servicio: ${porServicio.join(', ')}` : ''} · actividad efectiva por contrastar con Operaciones`,
    monto: contados.length * MAQUINA_DIA,
  })
}

// ── 10 · Bono ───────────────────────────────────────────────────────────

/** 'excluido': completo, pero Rosario (11 y 12/11) lo deja fuera del bono (ITK, provincia o devolución por tercero) */
type Integralidad = 'integral' | 'excluido' | 'no'

export function integralidad(s: ServicioPago): Integralidad {
  const i = integralidadFlujo(s)
  return i === 'integral' && s.atributos.zona === 'Provincia' ? 'excluido' : i
}

function integralidadFlujo(s: ServicioPago): Integralidad {
  const operativos = s.horarios.linea.filter(h => h.key !== 'servicio_finalizado')
  const completo = operativos.length > 0 && operativos.every(h => h.min !== null)
  switch (s.flujo) {
    case 'importacion': {
      const principal = hora(s, 'fin_descarga') !== null || hora(s, 'salida_cliente') !== null
      if (!principal) return 'no'
      if (s.devolucionOtroConductor) return 'excluido'
      return hora(s, 'contenedor_devuelto') !== null ? 'integral' : 'no'
    }
    case 'despacho':
    case 'exportacion':
    case 'isotanque_lleno':
    case 'isotanque_vacio':
      return completo ? 'integral' : 'no'
    case 'traslado_interno':
      return completo ? 'excluido' : 'no'
    default:
      return 'no'
  }
}

function bonoDe(servicios: ServicioPago[]): Adicional | null {
  const porCodigo = new Map<string, Integralidad>()
  const ids = new Map<string, number>()
  for (const s of servicios) {
    const i = integralidad(s)
    if (i === 'no') continue
    const cod = servicioCodigo(s.name)
    if (porCodigo.get(cod) !== 'integral') { porCodigo.set(cod, i); ids.set(cod, s.id) }
  }
  const integrales = Array.from(porCodigo).filter(([, i]) => i === 'integral').map(([cod]) => cod)
  const excluidos = Array.from(porCodigo.values()).filter(i => i === 'excluido').length
  if (integrales.length < BONO_MIN) return null
  return sim({
    concepto: 'bono' as const, fecha: null, servicio: null, regla: REGLAS.bono, hitos: ['I08/I09', 'I12', 'flujo completo'],
    servicioIds: integrales.map(cod => ids.get(cod)!), claves: [], monto: 100,
    detalle: `${integrales.length} integrales completos${excluidos ? ` · ${excluidos} no acumulable(s) (ITK / provincia / devolución por tercero)` : ''} · evidencia EIR/ticket/portal por contrastar`,
  })
}

// ── 11 · Viático ────────────────────────────────────────────────────────

function viaticoDe(s: ServicioPago): Adicional | null {
  if (s.atributos.zona !== 'Provincia') return null
  const marcas = [['salida_origen', 'D06'], ['llegada_destino', 'D07'], ['ingreso_destino', 'D08'], ['salida_destino', 'D11']] as const
  const detalle = s.flujo === 'despacho'
    ? marcas.map(([k, c]) => `${c} ${hora(s, k) === null ? '—' : horaLabel(hora(s, k)!)}`).join(' · ')
    : `${s.atributos.tipoServicio ?? 'Servicio'} a provincia`
  return rev({
    concepto: 'viatico', fecha: s.fecha || null, servicio: servicioCodigo(s.name), detalle, regla: REGLAS.viatico,
    hitos: s.flujo === 'despacho' ? marcas.map(([, c]) => c) : [], servicioIds: [s.id], claves: marcas.map(([k]) => k),
  }, s.flujo === 'despacho'
    ? 'Requiere destino físico, autorización previa y comprobante (no aplica a Chancay)'
    : 'Importación/exportación a provincia: consultar el mapa operativo; sin equivalencia definida')
}

// ── 12 · Gastos ─────────────────────────────────────────────────────────

/** « × TC SBS 3.414 (11/11) = S/ 42.68» para gastos en dólares con tipo de cambio */
function conversion(g: GastoPago): string {
  const tc = g.moneda === 'dolares' ? g.tipoCambio : null
  if (!tc) return ''
  const [, m, d] = tc.fecha.split('-')
  const nota = tc.fecha !== g.fecha ? ', último publicado' : ''
  return ` × TC venta SBS ${tc.valor.toFixed(3)} (${d}/${m}${nota}) = S/ ${(Math.round(g.monto * tc.valor * 100) / 100).toFixed(2)}`
}

function gastoDe(g: GastoPago, servicios: ServicioPago[]): Adicional {
  const s = servicios.find(x => x.id === g.servicioId)
  const base = {
    concepto: 'gasto' as const, fecha: g.fecha, servicio: g.servicio ? servicioCodigo(g.servicio) : (s ? servicioCodigo(s.name) : null),
    regla: REGLAS.gasto, hitos: ['App Gastos'], servicioIds: s ? [s.id] : [], claves: [],
    detalle: `${g.descripcion ?? 'Gasto'} · ${g.moneda === 'dolares' ? 'US$' : 'S/'} ${g.monto.toFixed(2)}${conversion(g)} · ${g.fotos} comprobante(s)`,
  }
  const tc = g.moneda === 'dolares' ? g.tipoCambio ?? null : null
  const soles = tc ? Math.round(g.monto * tc.valor * 100) / 100 : g.monto
  if (g.estado === 'pagado') return { ...base, monto: soles, estado: 'pagado', motivo: null }
  if (g.moneda !== 'soles' && !tc) return rev(base, `Gasto en dólares: aún no hay tipo de cambio venta SBS publicado para el ${g.fecha}`)
  if (g.fotos === 0) return rev(base, 'Sin comprobante adjunto')
  return sim({ ...base, monto: soles })
}

// ── 13 · No devolución ──────────────────────────────────────────────────

function noDevolucionDe(s: ServicioPago, devoluciones: DevolucionPago[]): Adicional | null {
  if (s.flujo !== 'importacion' || !esFinalizado(s.etapa)) return null
  const subtareas = devoluciones.filter(d => d.padreId === s.id)
  const i12 = s.devolucionOtroConductor ? subtareas.find(d => d.devueltoMin !== null) : hora(s, 'contenedor_devuelto')
  if (i12 !== null && i12 !== undefined) return null
  const responsable = s.devolucionOtroConductor ? (subtareas[0]?.conductor ?? 'sin asignar') : (s.conductor ?? '—')
  return rev({
    concepto: 'no_devolucion', fecha: s.fecha || null, servicio: servicioCodigo(s.name), regla: REGLAS.no_devolucion,
    detalle: `Servicio cerrado sin I12 · ${RECONSTRUCCION.slice(0, 3).map(([k, c]) => marca(s, k, c)).join(' → ')} · responsable de la devolución: ${responsable}`,
    hitos: ['I09', 'I10', 'I11', 'I12'],
    servicioIds: [s.id], claves: ['salida_cliente', 'llegada_devolucion', 'ingreso_devolucion', 'contenedor_devuelto'],
  }, 'Incidencia: Operaciones debe acreditar la devolución. No se descuenta')
}

// ── 14 · Sábado fuera de horario ──────────────────────────────────────

/** ¿La fecha (YYYY-MM-DD) cae sábado? */
export function esSabado(fecha: string | false | null | undefined): boolean {
  if (!fecha) return false
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() === 6
}

/** Último hito operativo de un servicio (sin «Servicio finalizado»), con su etiqueta */
function ultimoHito(s: ServicioPago): { key: string; label: string; min: number } | null {
  let ultimo: { key: string; label: string; min: number } | null = null
  for (const h of s.horarios.linea) {
    if (h.key === 'servicio_finalizado' || h.min === null) continue
    if (!ultimo || h.min > ultimo.min) ultimo = { key: h.key, label: h.label, min: h.min }
  }
  return ultimo
}

/**
 * Sábados (Rosario, 01/12/2026): la jornada termina a las 14:00. Se mira a qué
 * hora terminó el conductor ese sábado (el mayor hito operativo de sus
 * servicios y de las devoluciones de vacío que hizo para otros).
 */
function sabadosDe(servicios: ServicioPago[], devoluciones: DevolucionPago[], conductorId: number): Adicional[] {
  const porDia = new Map<string, { min: number; detalle: string; servicio: string; ids: number[]; claves: string[] }>()
  const anotar = (fecha: string, min: number, detalle: string, servicio: string, sid: number, clave: string | null) => {
    const actual = porDia.get(fecha)
    const ids = Array.from(new Set([...(actual?.ids ?? []), sid]))
    if (!actual || min > actual.min) porDia.set(fecha, { min, detalle, servicio, ids, claves: clave ? [clave] : [] })
    else actual.ids = ids
  }
  for (const s of servicios) {
    if (!s.fecha || !esSabado(s.fecha) || !reglasNuevas(s.fecha)) continue
    const u = ultimoHito(s)
    if (!u) continue
    anotar(s.fecha, u.min, `${servicioCodigo(s.name)} · último hito: ${u.label} ${horaLabel(u.min)}${conUbicacion(s, u.key) ? '' : ' (sin ubicación)'}`,
      servicioCodigo(s.name), s.id, u.key)
  }
  for (const d of devoluciones) {
    if (d.conductorId !== conductorId || d.conductorId === d.padreConductorId) continue
    if (!d.fecha || !esSabado(d.fecha) || !reglasNuevas(d.fecha) || d.devueltoMin === null) continue
    anotar(d.fecha, d.devueltoMin, `Devolución de vacío de ${servicioCodigo(d.padreName)} · I12 ${horaLabel(d.devueltoMin)}`,
      servicioCodigo(d.padreName), d.padreId, null)
  }

  const out: Adicional[] = []
  for (const [fecha, dia] of Array.from(porDia.entries())) {
    if (dia.min <= MIN_14) continue
    const tramo = dia.min > MIN_22 ? 'noche' : dia.min >= MIN_19 ? 'tarde' : 'mediodia'
    const base = {
      concepto: 'sabado' as const, fecha, servicio: dia.servicio, regla: REGLAS.sabado,
      detalle: `Sábado · terminó ${horaLabel(dia.min)} · ${dia.detalle}`, hitos: ['Último hito'],
      servicioIds: dia.ids, claves: dia.claves,
      umbral: tramo === 'noche' ? { min: MIN_22, label: 'Después de 22:00' } : tramo === 'tarde' ? { min: MIN_19, label: 'Desde 19:00' } : { min: MIN_14, label: 'Después de 14:00' },
    }
    if (tramo === 'noche') out.push(rev(base, 'Terminó después de las 22:00: se paga como noche con cena y falta definir el monto'))
    else out.push(sim({ ...base, monto: tramo === 'tarde' ? 30 : 20 }))
  }
  return out
}

// ── 15 · Domingo o feriado ────────────────────────────────────────────

/** Tarifa base de un tramo que le toca al conductor (null = en revisión) */
export interface TarifaBaseConductor {
  servicioId: number
  /** Código del servicio (S01234) */
  servicio: string
  fecha: string | null
  monto: number | null
}

/** «Domingo» · «Feriado: Navidad» · «Domingo y feriado: Navidad», o null */
export function diaEspecial(fecha: string | false | null | undefined): string | null {
  const feriado = feriadoPeru(fecha)
  const domingo = esDomingo(fecha)
  if (domingo && feriado) return `Domingo y feriado: ${feriado}`
  if (feriado) return `Feriado: ${feriado}`
  return domingo ? 'Domingo' : null
}

/** Pago doble (Rosario, 03/12/2026): una línea por servicio programado en domingo o feriado */
function domingosFeriadosDe(tarifas: TarifaBaseConductor[]): Adicional[] {
  const porServicio = new Map<number, TarifaBaseConductor[]>()
  for (const t of tarifas) {
    if (!diaEspecial(t.fecha)) continue
    porServicio.set(t.servicioId, [...(porServicio.get(t.servicioId) ?? []), t])
  }
  return Array.from(porServicio.values()).map(lineas => {
    const t = lineas[0]
    const [, m, d] = t.fecha!.split('-')
    const base = {
      concepto: 'domingo_feriado' as const, fecha: t.fecha, servicio: t.servicio, regla: REGLAS.domingo_feriado,
      hitos: [], servicioIds: [t.servicioId], claves: [],
    }
    if (lineas.some(l => l.monto === null)) {
      return rev({ ...base, detalle: `${diaEspecial(t.fecha)} (${d}/${m}) · se paga doble` }, 'La tarifa base de este servicio está en revisión: el pago doble sale cuando tenga precio')
    }
    const monto = lineas.reduce((s, l) => s + l.monto!, 0)
    return sim({ ...base, monto, detalle: `${diaEspecial(t.fecha)} (${d}/${m}) · se paga doble: otra vez la tarifa base de S/ ${monto.toFixed(2)}` })
  })
}

// ── Consolidado por conductor ───────────────────────────────────────────

export interface EntradaAdicionales {
  /** Servicios del conductor que entran al cálculo */
  servicios: ServicioPago[]
  /** Todas las subtareas de devolución de la semana */
  devoluciones: DevolucionPago[]
  /** Todos los servicios de la semana (para ubicar el padre de una subtarea) */
  todos: ServicioPago[]
  /** Id del conductor (empleado Odoo) */
  conductorId: number
  asistencias: AsistenciaPago[]
  gastos: GastoPago[]
  /** Solicitudes de pernocte de la semana (por noche), de todos los conductores */
  pernoctes?: PernoctePago[]
  /** Tarifa base de cada tramo de este conductor (para el pago doble de domingos y feriados) */
  tarifasBase?: TarifaBaseConductor[]
}

const ORDEN: ConceptoAdicional[] = [
  'cena', 'adht', 'crosland_nocturno', 'crosland_medianoche', 'tdc', 'retiro_0300', 'pernocte',
  'sabado', 'domingo_feriado', 'maquina', 'bono', 'viatico', 'gasto', 'no_devolucion',
]

export function calcularAdicionales(e: EntradaAdicionales): Adicional[] {
  const out: Adicional[] = []
  const ordenados = [...e.servicios].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))

  // 01 · una cena simulada por día; otra el mismo día queda en revisión
  const cenaDia = new Set<string>()
  for (const s of ordenados) {
    const c = cenaDe(s)
    if (!c) continue
    if (c.estado === 'simulado' && cenaDia.has(c.fecha!)) {
      out.push({ ...c, monto: null, estado: 'requiere_revision', motivo: 'Segunda cena el mismo día' })
      continue
    }
    if (c.estado === 'simulado') cenaDia.add(c.fecha!)
    out.push(c)
  }

  for (const s of ordenados) {
    const crosland = croslandDe(s)
    if (crosland) out.push(crosland)
    // No reconocer dos veces el mismo trabajo como ADHT y Crosland nocturno/medianoche
    if (!crosland) {
      const a = adhtDe(s)
      if (a) out.push(a)
      // El ADHT (S/30) reemplaza a la cena: en Crosland (Rosario, 12/11/2026) y,
      // desde VIGENCIA_REGLAS_NOV, en todos los clientes (Margiory, nov. 2026)
      if (a?.estado === 'simulado' && (esCrosland(s.clienteId) || reglasNuevas(s.fecha))) {
        const i = out.findIndex(x => x.concepto === 'cena' && x.servicioIds.includes(s.id) && x.estado === 'simulado')
        if (i >= 0) out.splice(i, 1)
      }
    }
    const r = retiroDe(s); if (r) out.push(r)
    const v = viaticoDe(s); if (v) out.push(v)
    const n = noDevolucionDe(s, e.devoluciones); if (n) out.push(n)
  }

  for (const d of e.devoluciones) {
    if (d.conductorId !== e.conductorId) continue
    const t = tdcDe(d, e.todos.find(s => s.id === d.padreId)); if (t) out.push(t)
    const c = cenaDevolucionTerceroDe(d, e.todos)
    if (c) {
      // Una sola cena por día: si ya tiene cena o cena extraordinaria simulada ese día, esta queda en revisión
      const yaCena = out.some(x => (x.concepto === 'cena' || x.concepto === 'adht') && x.estado === 'simulado' && x.fecha === c.fecha)
      out.push(yaCena && c.estado === 'simulado' ? { ...c, monto: null, estado: 'requiere_revision', motivo: 'Ya tiene cena ese día' } : c)
    }
  }

  // 14 · Sábado fuera de horario: uno por sábado. Desde las 19:00 (S/30)
  // reemplaza a la cena de S/20 de ese día; con cena extraordinaria (ADHT) o
  // Crosland nocturno ese mismo día no se suma sin que alguien lo mire.
  for (const sab of sabadosDe(e.servicios, e.devoluciones, e.conductorId)) {
    const choca = out.find(x => (x.concepto === 'adht' || x.concepto === 'crosland_nocturno' || x.concepto === 'crosland_medianoche')
      && x.estado === 'simulado' && x.fecha === sab.fecha)
    if (choca && sab.estado === 'simulado') {
      out.push({ ...sab, monto: null, estado: 'requiere_revision', motivo: `Ese sábado ya tiene ${CONCEPTO_LABEL[choca.concepto].replace(/^\d+ · /, '')}: falta definir si se suman` })
      continue
    }
    if (sab.estado === 'simulado' && sab.monto === 30) {
      for (let i = out.length - 1; i >= 0; i--) {
        if (out[i].concepto === 'cena' && out[i].estado === 'simulado' && out[i].fecha === sab.fecha) out.splice(i, 1)
      }
    }
    out.push(sab)
  }

  // 15 · Domingo o feriado: pago doble de la tarifa base de ese servicio
  out.push(...domingosFeriadosDe(e.tarifasBase ?? []))

  // Máquina: día con servicio realmente asignado, finalizado o no (guía §3.09)
  const asignados = e.todos.filter(s => s.conductorId === e.conductorId)
  const m = maquinaDe(asignados, e.asistencias.filter(a => a.conductorId === e.conductorId)); if (m) out.push(m)
  const b = bonoDe(e.servicios); if (b) out.push(b)
  for (const g of e.gastos) if (g.conductorId === e.conductorId) out.push(gastoDe(g, e.todos))

  // 08 · Pernocte: una línea por noche
  for (const p of e.pernoctes ?? []) {
    if (p.conductorId !== e.conductorId) continue
    const x = pernocteDe(p, e.todos); if (x) out.push(x)
  }
  // Retiro 03:00 la mañana siguiente a un pernocte aprobado: la compatibilidad
  // está sin definir, así que no se suman los dos sin que alguien lo mire
  const noches = new Set(out.filter(a => a.concepto === 'pernocte' && a.estado === 'simulado').map(a => a.fecha))
  out.forEach((a, i) => {
    if (a.concepto !== 'retiro_0300' || a.estado !== 'simulado' || !a.fecha || !noches.has(diaAnterior(a.fecha))) return
    out[i] = { ...a, monto: null, estado: 'requiere_revision', motivo: 'Pernocte aprobado la noche anterior: falta definir si se pagan los dos' }
  })

  return out.sort((a, b) => ORDEN.indexOf(a.concepto) - ORDEN.indexOf(b.concepto) || String(a.fecha).localeCompare(String(b.fecha)))
}

/** Solo suma lo simulado: lo que requiere revisión y lo ya pagado no entran */
export function totalAdicionales(adicionales: Adicional[]): number {
  return adicionales.reduce((t, a) => t + (a.estado === 'simulado' ? a.monto ?? 0 : 0), 0)
}
