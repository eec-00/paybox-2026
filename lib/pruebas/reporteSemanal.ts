// ============================================================================
// Reporte semanal de pagos por conductor (Pruebas > Pagos conductores →
// «Descargar PDFs»). Arma, a partir de lo que ya calculó la pantalla (tarifa
// base y adicionales), el contenido de cada PDF: líneas de pago y un resumen
// rápido de cómo le fue en la semana. Sin dependencias de PDF: se puede probar.
// ============================================================================

import { servicioCodigo, type DevolucionPago, type ServicioPago } from './pagosConductores'
import { diaEspecial, esFinalizado, integralidad, type Adicional, type EstadoAdicional } from './adicionalesConductores'
import { TITULO_ADICIONAL } from './gananciasConductor'
import type { LineaMotor } from './motorZonas'

export const META_BONO = 8
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']

export interface LineaServicioReporte {
  fecha: string | null
  servicio: string
  contenedor: string | null
  cliente: string | null
  destino: string | null
  tipo: string
  /** Devolución de vacío de otro conductor (tramo de retorno) */
  retorno: boolean
  /** null = en revisión */
  monto: number | null
  nota: string | null
}

export interface LineaAdicionalReporte {
  fecha: string | null
  titulo: string
  servicio: string | null
  detalle: string
  estado: EstadoAdicional
  monto: number | null
  motivo: string | null
}

export interface DiaReporte {
  fecha: string
  nombre: string
  /** «Domingo», «Feriado: Navidad»… o null */
  especial: string | null
  servicios: number
  base: number
  adicionales: number
}

export interface EstadisticasSemana {
  asignados: number
  finalizados: number
  pendientes: number
  completosBono: number
  diasTrabajados: number
  devolucionesOtros: number
  porTipo: [string, number][]
  porZona: [string, number][]
  clientes: [string, number][]
  /** Promedios en minutos desde la medianoche (null si no hay datos) */
  salidaPromedio: number | null
  finPromedio: number | null
  jornadaPromedio: number | null
  jornadaMax: { servicio: string; min: number } | null
  dias: DiaReporte[]
  /** Adicionales semanales (máquina, bono): no tienen día */
  adicionalesSemana: number
}

export interface ReporteConductor {
  conductorId: number
  conductor: string
  rango: { start: string; end: string }
  servicios: LineaServicioReporte[]
  adicionales: LineaAdicionalReporte[]
  totalServicios: number
  totalAdicionales: number
  total: number
  enRevision: number
  stats: EstadisticasSemana
}

/** Una línea de tarifa base tal como la arma la pantalla (null en motivo = simulada) */
export interface TarifaReporte { servicio: ServicioPago; linea: LineaMotor; motivo: string | null }

function sumarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias, 12)).toISOString().slice(0, 10)
}

function nombreDia(fecha: string): string {
  const [y, m, d] = fecha.split('-').map(Number)
  return DIAS[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()]
}

function contar(valores: (string | null)[], sinDato: string): [string, number][] {
  const m = new Map<string, number>()
  for (const v of valores) m.set(v || sinDato, (m.get(v || sinDato) ?? 0) + 1)
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

function promedio(xs: number[]): number | null {
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null
}

export function armarReporte(e: {
  conductorId: number
  conductor: string
  rango: { start: string; end: string }
  tarifas: TarifaReporte[]
  adicionales: Adicional[]
  /** Todos los servicios de la semana (finalizados o no) */
  servicios: ServicioPago[]
  devoluciones: DevolucionPago[]
}): ReporteConductor {
  const servicios: LineaServicioReporte[] = e.tarifas.map(({ servicio: s, linea, motivo }) => ({
    fecha: s.fecha || null,
    servicio: servicioCodigo(s.name),
    contenedor: s.contenedor ?? null,
    cliente: s.cliente,
    destino: s.almacenDestino?.distrito ?? s.almacenDestino?.nombre ?? null,
    tipo: [s.atributos.tipoServicio, s.atributos.modalidad, s.atributos.zona].filter(Boolean).join(' · ') || '—',
    retorno: linea.tramo === 'retorno',
    monto: motivo || linea.monto === null ? null : linea.monto,
    nota: motivo,
  })).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.servicio.localeCompare(b.servicio))

  const adicionales: LineaAdicionalReporte[] = e.adicionales.map(a => ({
    fecha: a.fecha,
    titulo: TITULO_ADICIONAL[a.concepto],
    servicio: a.servicio,
    detalle: a.detalle,
    estado: a.estado,
    monto: a.monto,
    motivo: a.motivo,
  }))

  const totalServicios = servicios.reduce((t, l) => t + (l.monto ?? 0), 0)
  const totalAdicionales = e.adicionales.reduce((t, a) => t + (a.estado === 'simulado' ? a.monto ?? 0 : 0), 0)
  const enRevision = servicios.filter(l => l.monto === null).length + e.adicionales.filter(a => a.estado === 'requiere_revision').length

  // Estadísticas de la semana
  const asignados = e.servicios.filter(s => s.conductorId === e.conductorId)
  const finalizados = asignados.filter(s => esFinalizado(s.etapa))
  const completosBono = new Set(finalizados.filter(s => integralidad(s) === 'integral').map(s => servicioCodigo(s.name))).size
  const devolucionesOtros = e.devoluciones.filter(d => d.conductorId === e.conductorId && d.padreConductorId !== e.conductorId).length

  const conHorario = finalizados.filter(s => s.horarios.inicio !== null && s.horarios.fin !== null && s.horarios.fin > s.horarios.inicio!)
  const jornadas = conHorario.map(s => ({ servicio: servicioCodigo(s.name), min: s.horarios.fin! - s.horarios.inicio! }))
  const jornadaMax = jornadas.reduce<{ servicio: string; min: number } | null>((m, j) => (!m || j.min > m.min ? j : m), null)

  const dias: DiaReporte[] = Array.from({ length: 7 }, (_, i) => {
    const fecha = sumarDias(e.rango.start, i)
    return {
      fecha, nombre: nombreDia(fecha), especial: diaEspecial(fecha),
      servicios: asignados.filter(s => s.fecha === fecha).length,
      base: servicios.filter(l => l.fecha === fecha).reduce((t, l) => t + (l.monto ?? 0), 0),
      adicionales: e.adicionales.filter(a => a.fecha === fecha && a.estado === 'simulado').reduce((t, a) => t + (a.monto ?? 0), 0),
    }
  })
  const enRango = new Set(dias.map(d => d.fecha))
  const adicionalesSemana = e.adicionales
    .filter(a => a.estado === 'simulado' && (!a.fecha || !enRango.has(a.fecha)))
    .reduce((t, a) => t + (a.monto ?? 0), 0)

  return {
    conductorId: e.conductorId,
    conductor: e.conductor,
    rango: e.rango,
    servicios,
    adicionales,
    totalServicios,
    totalAdicionales,
    total: totalServicios + totalAdicionales,
    enRevision,
    stats: {
      asignados: asignados.length,
      finalizados: finalizados.length,
      pendientes: asignados.length - finalizados.length,
      completosBono: Math.min(completosBono, META_BONO),
      diasTrabajados: new Set(asignados.flatMap(s => (s.fecha ? [s.fecha] : []))).size,
      devolucionesOtros,
      porTipo: contar(asignados.map(s => s.atributos.tipoServicio), 'Sin tipo'),
      porZona: contar(asignados.map(s => s.atributos.zona), 'Sin zona'),
      clientes: contar(asignados.map(s => s.cliente), 'Sin cliente'),
      salidaPromedio: promedio(conHorario.map(s => s.horarios.inicio!).filter(m => m >= 0 && m < 1440)),
      finPromedio: promedio(conHorario.map(s => s.horarios.fin!)),
      jornadaPromedio: promedio(jornadas.map(j => j.min)),
      jornadaMax,
      dias,
      adicionalesSemana,
    },
  }
}

/** «Pérez Gómez, Juan» → «Perez_Gomez_Juan» (nombre de archivo seguro) */
export function nombreArchivo(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'conductor'
}
