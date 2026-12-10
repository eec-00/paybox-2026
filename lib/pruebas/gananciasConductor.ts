// ============================================================================
// «Mis ganancias» del portal del conductor (reunión del 01/12/2026).
//
// Lo que el conductor ve de su semana de pago (sábado a viernes), calculado
// con el MISMO motor que Pruebas > Pagos conductores (motorZonas.ts +
// adicionalesConductores.ts), para que lo que ve él y lo que ve Rosario sea
// siempre lo mismo. Igual que allí, solo entran los servicios finalizados.
//
// Al conductor no se le muestra el detalle interno (reglas, hitos, quién
// revisa): solo el concepto, el monto y, si algo está en revisión, qué le
// falta hacer a él cuando depende de él (ej. marcar un hito en la app).
// ============================================================================

import {
  servicioCodigo, type DatosPagoSemana, type ServicioPago,
} from './pagosConductores'
import {
  calcularAdicionales, diaEspecial, esFinalizado, integralidad, type Adicional, type ConceptoAdicional, type TarifaBaseConductor,
} from './adicionalesConductores'
import { entradaDesdeOdoo, simularTarifa, type EntradaMotor, type LineaMotor, type ResultadoMotor } from './motorZonas'

export type EstadoGanancia = 'confirmado' | 'en_revision' | 'pagado'

export interface LineaGanancia {
  titulo: string
  /** Código del servicio (S01234) o null para conceptos semanales */
  servicio: string | null
  /** N° de contenedor del servicio (null si no tiene o es un concepto semanal) */
  contenedor: string | null
  fecha: string | null
  /** null mientras está en revisión */
  monto: number | null
  estado: EstadoGanancia
  /** Texto corto para el conductor (qué falta, de qué se trata) */
  nota: string | null
}

/** Servicio asignado que todavía no termina: cuánto ganaría al completarlo */
export interface EstimadoServicio {
  taskId: number
  servicio: string
  contenedor: string | null
  fecha: string | null
  cliente: string | null
  /** null si el precio de ese destino todavía no está definido */
  monto: number | null
}

export interface GananciasSemana {
  rango: { start: string; end: string }
  servicios: LineaGanancia[]
  adicionales: LineaGanancia[]
  totalServicios: number
  totalAdicionales: number
  /** Servicios + adicionales confirmados (no incluye lo ya pagado ni lo que está en revisión) */
  total: number
  enRevision: number
  /** Servicios de la semana aún no finalizados, con lo que ganaría al completarlos */
  pendientes: EstimadoServicio[]
  totalPendiente: number
  /** Avance del bono semanal de servicios completos */
  bono: { completos: number; meta: number }
}

/** Nombre del adicional como lo entiende el conductor */
export const TITULO_ADICIONAL: Record<ConceptoAdicional, string> = {
  cena: 'Cena',
  adht: 'Cena extraordinaria',
  crosland_nocturno: 'Atención nocturna',
  crosland_medianoche: 'Atención de medianoche',
  tdc: 'Devolución de vacío de otro conductor',
  retiro_0300: 'Retiro de madrugada (03:00)',
  pernocte: 'Pernocte',
  maquina: 'Máquina',
  bono: 'Bono por 8 servicios completos',
  viatico: 'Viático de provincia',
  gasto: 'Reembolso de gasto',
  no_devolucion: 'Devolución de vacío sin marcar',
  sabado: 'Sábado fuera de horario',
  domingo_feriado: 'Pago doble por domingo o feriado',
}

const META_BONO = 8
const EN_REVISION = 'Operaciones lo está revisando'

/** «el conductor no marcó X en la app» → «Falta que marques X en la app» */
function notaRevisionTarifa(motivos: string[]): string {
  const sinHito = motivos.map(m => /no marcó (.+?) en la app/.exec(m)).find(Boolean)
  if (sinHito) return `Falta que marques ${sinHito[1]} en la app`
  return 'El precio de este destino está por confirmar'
}

function notaAdicional(a: Adicional): string | null {
  if (a.estado === 'pagado') return 'Ya te lo pagaron'
  if (a.estado === 'requiere_revision') return EN_REVISION
  if (a.concepto === 'domingo_feriado') return diaEspecial(a.fecha)
  if (a.concepto === 'gasto' || a.concepto === 'maquina' || a.concepto === 'sabado') {
    // El detalle de estos tres no lleva códigos internos de la guía
    return a.detalle.split(' · ').filter(p => !/ubicación|contrastar|Operaciones/.test(p)).slice(0, 2).join(' · ') || null
  }
  return null
}

/** Fecha de hoy en Lima (YYYY-MM-DD), sin depender de la zona horaria del servidor */
export function hoyLima(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 5 * 3600_000).toISOString().slice(0, 10)
}

/** Sábado (inicio de la semana de pago) de una fecha YYYY-MM-DD */
export function sabadoDeFecha(fecha: string): string {
  const [y, m, d] = fecha.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12))
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 1) % 7))
  return dt.toISOString().slice(0, 10)
}

export function viernesDe(sabado: string): string {
  const [y, m, d] = sabado.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 6, 12)).toISOString().slice(0, 10)
}

function lineaSimulada(linea: LineaMotor, res: ResultadoMotor): boolean {
  return linea.estado === 'simulado' && res.estado === 'simulado' && linea.monto !== null
}

function tituloServicio(s: ServicioPago, linea: LineaMotor): string {
  const destino = s.almacenDestino?.distrito ?? s.almacenDestino?.nombre ?? null
  if (linea.tramo === 'retorno') return `Devolución de vacío${s.cliente ? ` · ${s.cliente}` : ''}`
  return [s.cliente ?? 'Servicio', destino].filter(Boolean).join(' · ')
}

/**
 * Lo que ganaría si completa el servicio: el mismo motor, suponiendo que marca
 * todos los hitos (y que la devolución propia también la hace él).
 */
export function estimarServicio(s: ServicioPago, datos: Pick<DatosPagoSemana, 'devoluciones' | 'tarifasAprobadas'>, conductorId: number): number | null {
  const e: EntradaMotor = entradaDesdeOdoo(s, datos.devoluciones)
  const supuesto = { codigo: 'estimado', etiqueta: 'Estimado al completar', momento: `${s.fecha || '1970-01-01'} 12:00` }
  const entrada: EntradaMotor = {
    ...e,
    principal: { ...e.principal, hito: e.principal.hito ?? supuesto },
    retorno: e.retorno ? { ...e.retorno, hito: e.retorno.hito ?? supuesto } : null,
  }
  const res = simularTarifa(entrada, datos.tarifasAprobadas)
  const mias = res.lineas.filter(l => l.conductorId === conductorId)
  if (res.estado !== 'simulado' || mias.length === 0 || mias.some(l => l.monto === null)) return null
  return mias.reduce((t, l) => t + l.monto!, 0)
}

export function calcularGanancias(datos: DatosPagoSemana, conductorId: number): GananciasSemana {
  const finalizados = datos.servicios.filter(s => esFinalizado(s.etapa))

  // Tarifa base: líneas de este conductor en cualquier servicio (también el
  // tramo de retorno cuando devolvió el vacío de otro)
  const servicios: LineaGanancia[] = []
  const tarifasBase: TarifaBaseConductor[] = []
  for (const s of finalizados) {
    const res = simularTarifa(entradaDesdeOdoo(s, datos.devoluciones), datos.tarifasAprobadas)
    for (const linea of res.lineas) {
      if (linea.conductorId !== conductorId) continue
      const ok = lineaSimulada(linea, res)
      tarifasBase.push({ servicioId: s.id, servicio: servicioCodigo(s.name), fecha: s.fecha || null, monto: ok ? linea.monto : null })
      servicios.push({
        titulo: tituloServicio(s, linea), servicio: servicioCodigo(s.name), contenedor: s.contenedor ?? null, fecha: s.fecha || null,
        monto: ok ? linea.monto : null, estado: ok ? 'confirmado' : 'en_revision',
        nota: ok ? null : notaRevisionTarifa(res.motivos),
      })
    }
  }

  const adicionales: LineaGanancia[] = calcularAdicionales({
    servicios: finalizados.filter(s => s.conductorId === conductorId), devoluciones: datos.devoluciones,
    todos: datos.servicios, conductorId, asistencias: datos.asistencias, gastos: datos.gastos, pernoctes: datos.pernoctes,
    tarifasBase,
  })
    // La no devolución es una incidencia sin monto: no es una ganancia
    .filter(a => a.concepto !== 'no_devolucion')
    .map(a => ({
      titulo: TITULO_ADICIONAL[a.concepto], servicio: a.servicio, fecha: a.fecha,
      contenedor: a.servicioIds.length === 1 && a.servicio ? (datos.servicios.find(s => s.id === a.servicioIds[0])?.contenedor ?? null) : null,
      monto: a.estado === 'requiere_revision' ? null : a.monto,
      estado: a.estado === 'simulado' ? 'confirmado' : a.estado === 'pagado' ? 'pagado' : 'en_revision',
      nota: notaAdicional(a),
    }))

  const pendientes: EstimadoServicio[] = datos.servicios
    .filter(s => s.conductorId === conductorId && !esFinalizado(s.etapa))
    .map(s => ({
      taskId: s.id, servicio: servicioCodigo(s.name), contenedor: s.contenedor ?? null, fecha: s.fecha || null, cliente: s.cliente,
      monto: estimarServicio(s, datos, conductorId),
    }))

  const suma = (l: LineaGanancia[]) => l.reduce((t, x) => t + (x.estado === 'confirmado' ? x.monto ?? 0 : 0), 0)
  const totalServicios = suma(servicios)
  const totalAdicionales = suma(adicionales)
  const completos = new Set(
    finalizados.filter(s => s.conductorId === conductorId && integralidad(s) === 'integral').map(s => servicioCodigo(s.name)),
  ).size

  const porFecha = (a: LineaGanancia, b: LineaGanancia) => String(a.fecha).localeCompare(String(b.fecha))
  return {
    rango: datos.rango,
    servicios: servicios.sort(porFecha),
    adicionales,
    totalServicios,
    totalAdicionales,
    total: totalServicios + totalAdicionales,
    enRevision: [...servicios, ...adicionales].filter(x => x.estado === 'en_revision').length,
    pendientes: pendientes.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))),
    totalPendiente: pendientes.reduce((t, p) => t + (p.monto ?? 0), 0),
    bono: { completos: Math.min(completos, META_BONO), meta: META_BONO },
  }
}
