import { describe, expect, it } from 'vitest'
import { armarReporte, nombreArchivo } from './reporteSemanal'
import type { ServicioPago } from './pagosConductores'
import type { LineaMotor } from './motorZonas'
import type { Adicional } from './adicionalesConductores'

const linea = (monto: number | null): LineaMotor => ({
  servicio: 'S1', tramo: 'principal', conductorId: 7, conductor: 'Juan', concepto: 'Tramo', ruleId: null, monto,
  estado: 'simulado', version: 'v', hito: null, fuente: null,
})

function servicio(id: number, fecha: string, etapa = 'Servicio Finalizado'): ServicioPago {
  return {
    id, name: `S0${3000 + id} - Servicio`, fecha, etapa, cliente: 'CLIENTE SAC', clienteId: 1, conductorId: 7, conductor: 'Juan',
    placa: null, horaCita: null, flujo: 'despacho', devolucionOtroConductor: false, contenedor: 'TGHU0000001',
    atributos: { tipoServicio: 'Despacho', modalidad: 'Carga Suelta', tipoCarga: 'General', zona: 'Zona 2' },
    horarios: { inicio: 6 * 60, fin: 15 * 60, devolucion: null, linea: [] },
  }
}

const adicional = (over: Partial<Adicional>): Adicional => ({
  concepto: 'cena', monto: 20, estado: 'simulado', fecha: '2026-12-07', servicio: 'S03001', detalle: 'x', motivo: null,
  regla: '', hitos: [], servicioIds: [], claves: [], ...over,
})

describe('armarReporte', () => {
  const s1 = servicio(1, '2026-12-06')
  const s2 = servicio(2, '2026-12-07')
  const s3 = servicio(3, '2026-12-08', 'En ruta')
  const r = armarReporte({
    conductorId: 7, conductor: 'Juan Pérez', rango: { start: '2026-12-05', end: '2026-12-11' },
    tarifas: [{ servicio: s1, linea: linea(90), motivo: null }, { servicio: s2, linea: linea(null), motivo: 'Falta precio' }],
    adicionales: [adicional({}), adicional({ concepto: 'maquina', monto: 10, fecha: null }), adicional({ estado: 'requiere_revision', monto: null })],
    servicios: [s1, s2, s3], devoluciones: [],
  })

  it('totales: solo suma lo calculado', () => {
    expect(r.totalServicios).toBe(90)
    expect(r.totalAdicionales).toBe(30)
    expect(r.total).toBe(120)
    expect(r.enRevision).toBe(2)
  })

  it('estadísticas de la semana', () => {
    expect(r.stats).toMatchObject({ asignados: 3, finalizados: 2, pendientes: 1, diasTrabajados: 3, salidaPromedio: 360, jornadaPromedio: 540 })
    expect(r.stats.porTipo).toEqual([['Despacho', 3]])
  })

  it('día por día de sábado a viernes, marcando domingos y feriados', () => {
    expect(r.stats.dias).toHaveLength(7)
    expect(r.stats.dias[0]).toMatchObject({ fecha: '2026-12-05', nombre: 'Sábado', servicios: 0 })
    expect(r.stats.dias[1]).toMatchObject({ nombre: 'Domingo', especial: 'Domingo', base: 90 })
    expect(r.stats.dias[3].especial).toBe('Feriado: Inmaculada Concepción')
    expect(r.stats.dias[2].adicionales).toBe(20)
    expect(r.stats.adicionalesSemana).toBe(10)
  })

  it('líneas con contenedor', () => {
    expect(r.servicios[0]).toMatchObject({ servicio: 'S03001', contenedor: 'TGHU0000001', monto: 90 })
    expect(r.servicios[1]).toMatchObject({ monto: null, nota: 'Falta precio' })
  })

  it('nombre de archivo sin tildes ni espacios', () => {
    expect(nombreArchivo('Pérez Gómez, Juan Ñ.')).toBe('Perez_Gomez_Juan_N')
  })
})
