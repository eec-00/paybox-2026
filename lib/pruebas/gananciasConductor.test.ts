import { describe, expect, it } from 'vitest'
import { calcularGanancias, hoyLima, sabadoDeFecha, viernesDe } from './gananciasConductor'
import type { DatosPagoSemana, ServicioPago } from './pagosConductores'

const H = (h: number, m = 0) => h * 60 + m
const KEYS = ['inicio_ruta', 'salida_almacen_retiro', 'ingreso_cliente', 'inicio_descarga', 'fin_descarga', 'salida_cliente',
  'llegada_devolucion', 'ingreso_devolucion', 'contenedor_devuelto', 'servicio_finalizado']
const COMPLETO: Record<string, number> = {
  inicio_ruta: H(6), salida_almacen_retiro: H(7), ingreso_cliente: H(9), inicio_descarga: H(10), fin_descarga: H(12),
  salida_cliente: H(12, 30), llegada_devolucion: H(14), ingreso_devolucion: H(14, 20), contenedor_devuelto: H(13, 50),
}

let id = 0
function servicio(over: Partial<ServicioPago> & { horas?: Record<string, number | null> } = {}): ServicioPago {
  const { horas = COMPLETO, ...rest } = over
  id++
  return {
    id, name: `S0${2000 + id} - Servicio`, fecha: '2026-11-24', etapa: 'Servicio Finalizado', cliente: 'CLIENTE SAC',
    clienteId: 1, conductorId: 7, conductor: 'Conductor', placa: null, horaCita: null, flujo: 'importacion', devolucionOtroConductor: false,
    atributos: { tipoServicio: 'Importación', modalidad: 'Contenedor 40', tipoCarga: 'General', zona: 'Zona 4' },
    horarios: { inicio: null, fin: null, devolucion: null, linea: KEYS.map(key => ({ key, label: key, min: horas[key] ?? null, real: true })) },
    almacenDestino: { id: 875, nombre: 'PLANTA ATE', distrito: 'Ate' },
    ...rest,
  }
}

function datos(servicios: ServicioPago[]): DatosPagoSemana {
  return { servicios, devoluciones: [], asistencias: [], gastos: [], tarifasAprobadas: [], pernoctes: [], rango: { start: '2026-11-21', end: '2026-11-27' } }
}

describe('calcularGanancias', () => {
  it('servicio finalizado con precio → confirmado y suma al total', () => {
    const g = calcularGanancias(datos([servicio()]), 7)
    expect(g.servicios).toHaveLength(1)
    expect(g.servicios[0]).toMatchObject({ estado: 'confirmado', monto: 90, servicio: expect.stringMatching(/^S0/) })
    expect(g.totalServicios).toBe(90)
    expect(g.total).toBe(g.totalServicios + g.totalAdicionales)
  })

  it('solo ve lo suyo', () => {
    const g = calcularGanancias(datos([servicio({ conductorId: 8 })]), 7)
    expect(g.servicios).toHaveLength(0)
    expect(g.total).toBe(0)
  })

  it('sin el hito que acredita el tramo → en revisión, le dice qué marcar', () => {
    const g = calcularGanancias(datos([servicio({ horas: { ...COMPLETO, fin_descarga: null, salida_cliente: null } })]), 7)
    expect(g.servicios[0]).toMatchObject({ estado: 'en_revision', monto: null })
    expect(g.servicios[0].nota).toMatch(/^Falta que marques/)
    expect(g.enRevision).toBeGreaterThan(0)
    expect(g.totalServicios).toBe(0)
  })

  it('servicio aún no finalizado → no suma, pero muestra cuánto ganaría', () => {
    const g = calcularGanancias(datos([servicio({ etapa: 'En ruta', horas: { inicio_ruta: H(6) } })]), 7)
    expect(g.servicios).toHaveLength(0)
    expect(g.pendientes).toEqual([expect.objectContaining({ monto: 90 })])
    expect(g.totalPendiente).toBe(90)
  })

  it('destino sin precio definido → estimado null', () => {
    const g = calcularGanancias(datos([servicio({ etapa: 'Programado', horas: {}, almacenDestino: { id: 1, nombre: 'X', distrito: null } })]), 7)
    expect(g.pendientes[0].monto).toBeNull()
  })

  it('avance del bono por servicios completos', () => {
    const g = calcularGanancias(datos([servicio(), servicio(), servicio({ horas: { ...COMPLETO, contenedor_devuelto: null } })]), 7)
    expect(g.bono).toEqual({ completos: 2, meta: 8 })
  })

  it('el sábado fuera de horario aparece como adicional', () => {
    const g = calcularGanancias(datos([servicio({ fecha: '2026-11-21', horas: { ...COMPLETO, contenedor_devuelto: H(16) } })]), 7)
    expect(g.adicionales).toEqual(expect.arrayContaining([expect.objectContaining({ titulo: 'Sábado fuera de horario', monto: 20, estado: 'confirmado' })]))
  })
})

describe('fechas de la semana de pago', () => {
  it('sábado de cualquier día de la semana', () => {
    expect(sabadoDeFecha('2026-11-21')).toBe('2026-11-21')
    expect(sabadoDeFecha('2026-11-27')).toBe('2026-11-21')
    expect(sabadoDeFecha('2026-12-03')).toBe('2026-11-28')
    expect(viernesDe('2026-11-28')).toBe('2026-12-04')
  })

  it('hoy en Lima (UTC-5)', () => {
    expect(hoyLima(new Date('2026-12-04T03:00:00Z'))).toBe('2026-12-03')
    expect(hoyLima(new Date('2026-12-04T06:00:00Z'))).toBe('2026-12-04')
  })
})

describe('domingo o feriado: pago doble', () => {
  const semana = (servicios: ServicioPago[]): DatosPagoSemana => ({ ...datos(servicios), rango: { start: '2026-12-05', end: '2026-12-11' } })

  it('servicio un domingo → adicional igual a la tarifa base', () => {
    const g = calcularGanancias(semana([servicio({ fecha: '2026-12-06' })]), 7)
    const doble = g.adicionales.find(a => a.titulo.startsWith('Pago doble'))
    expect(doble).toMatchObject({ estado: 'confirmado', monto: 90, nota: 'Domingo' })
    expect(g.total).toBe(g.totalServicios + g.totalAdicionales)
  })

  it('servicio un feriado (8 de diciembre) → pago doble con el nombre del feriado', () => {
    const g = calcularGanancias(semana([servicio({ fecha: '2026-12-08' })]), 7)
    expect(g.adicionales.find(a => a.titulo.startsWith('Pago doble'))).toMatchObject({ monto: 90, nota: 'Feriado: Inmaculada Concepción' })
  })

  it('día normal → sin pago doble', () => {
    const g = calcularGanancias(semana([servicio({ fecha: '2026-12-07' })]), 7)
    expect(g.adicionales.some(a => a.titulo.startsWith('Pago doble'))).toBe(false)
  })

  it('tarifa base en revisión → el pago doble también', () => {
    const g = calcularGanancias(semana([servicio({ fecha: '2026-12-06', horas: { ...COMPLETO, fin_descarga: null, salida_cliente: null } })]), 7)
    expect(g.adicionales.find(a => a.titulo.startsWith('Pago doble'))).toMatchObject({ estado: 'en_revision', monto: null })
  })

  it('muestra el contenedor junto al código del servicio', () => {
    const g = calcularGanancias(semana([servicio({ fecha: '2026-12-07', contenedor: 'MSKU1234567' })]), 7)
    expect(g.servicios[0].contenedor).toBe('MSKU1234567')
  })
})
