import { describe, it, expect } from 'vitest'
import { calcularRanking, calcularPuntaje, contarPorCliente, placasDe, porServicios, serviciosPorDia, desglosePuntaje, difCitaMin, type RankingTask, type DatosApp } from './rankingConductores'
import { TIPOS_SERVICIO } from './hitos'

let nextId = 1
function t(p: Partial<RankingTask>): RankingTask {
  return {
    id: nextId++, stage_id: [1, 'En ruta'], partner_id: [9, 'QUIMTIA'],
    x_studio_conductor: false, x_studio_fecha_de_la_programacin: '2026-12-10', ...p,
  }
}
const FIN: [number, string] = [5, 'Servicio Finalizado']
const ana: [number, string] = [1, 'Ana']
const beto: [number, string] = [2, 'Beto']
const rango = { start: '2026-12-01', end: '2026-12-31' }
const app = (p: Partial<DatosApp>): DatosApp => ({
  pasosConGps: new Map(), progreso: new Map(), fotos: new Map(), completados: new Set(), ...p,
})

// Despacho: inicio_ruta, llegada_punto_carga, ingreso, inicio_carga (foto),
// fin_carga (foto), salida_origen, llegada_destino, ingreso_destino,
// inicio_descarga (opcional), fin_descarga (foto), salida_destino, finalizado
const DESPACHO = TIPOS_SERVICIO.despacho.hitos

describe('calcularRanking · servicios', () => {
  it('ordena por terminados y luego por total', () => {
    const r = calcularRanking([
      t({ x_studio_conductor: ana, stage_id: FIN }),
      t({ x_studio_conductor: ana }), t({ x_studio_conductor: ana }),
      t({ x_studio_conductor: beto, stage_id: FIN }),
      t({ x_studio_conductor: beto, stage_id: FIN }),
    ], rango)
    expect(r.conductores.map((c) => c.nombre)).toEqual(['Beto', 'Ana'])
    expect(r.conductores[1]).toMatchObject({ terminados: 1, porTerminar: 2, total: 3 })
    expect(r).toMatchObject({ total: 5, terminados: 3 })
  })

  it('«Finalizó carga - descarga» todavía no es terminado', () => {
    const r = calcularRanking([t({ x_studio_conductor: ana, stage_id: [4, 'Finalizó carga - descarga'] })], rango)
    expect(r.conductores[0]).toMatchObject({ terminados: 0, porTerminar: 1 })
  })

  it('excluye cancelados y lo que cae fuera del rango', () => {
    const r = calcularRanking([
      t({ x_studio_conductor: ana, stage_id: [6, 'Cancelado'] }),
      t({ x_studio_conductor: ana, x_studio_fecha_de_la_programacin: '2026-11-30' }),
      t({ x_studio_conductor: ana, x_studio_fecha_de_la_programacin: false }),
    ], rango)
    expect(r.total).toBe(0)
  })

  it('subtareas: usan fecha y cliente del padre, y se pueden excluir', () => {
    const padre = t({ x_studio_conductor: ana, partner_id: [3, 'E&M'] })
    const sub = t({ x_studio_conductor: beto, parent_id: [padre.id, 'S01 - x'], partner_id: false, x_studio_fecha_de_la_programacin: false })
    const con = calcularRanking([padre, sub], { ...rango, incluirSubtareas: true, cliente: 'E&M' })
    expect(con.conductores.map((c) => c.nombre).sort()).toEqual(['Ana', 'Beto'])
    const sin = calcularRanking([padre, sub], { ...rango, incluirSubtareas: false })
    expect(sin.conductores.map((c) => c.nombre)).toEqual(['Ana'])
  })

  it('cuenta aparte los servicios sin conductor y arma la serie por día', () => {
    const r = calcularRanking([t({}), t({ x_studio_conductor: ana, stage_id: FIN })], { start: '2026-12-09', end: '2026-12-11' })
    expect(r).toMatchObject({ total: 2, sinConductor: 1 })
    expect(r.porDia).toEqual([
      { fecha: '2026-12-09', terminados: 0, porTerminar: 0 },
      { fecha: '2026-12-10', terminados: 1, porTerminar: 1 },
      { fecha: '2026-12-11', terminados: 0, porTerminar: 0 },
    ])
  })
})

describe('calcularRanking · quién llenó las horas y fotos', () => {
  it('separa horas marcadas en la app, llenadas por oficina y vacías', () => {
    // Pasos 0-2 marcados en la app; 3 y 4 solo están en Odoo; el resto vacío
    const s = t({
      x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true,
      [DESPACHO[3].field]: 10.5, [DESPACHO[4].field]: 11,
    })
    const r = calcularRanking([s], rango, app({ pasosConGps: new Map([[s.id, new Set([0, 1, 2])]]) }))
    const c = r.conductores[0]
    expect(c).toMatchObject({
      horasEsperadas: DESPACHO.length, horasConductor: 3, horasOficina: 2,
      horasVacias: DESPACHO.length - 5, terminadosConApp: 1, pctApp: 100,
    })
  })

  it('un terminado sin nada en la app lo llenó la oficina', () => {
    const s = t({ x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true, [DESPACHO[1].field]: 8 })
    const c = calcularRanking([s], rango).conductores[0]
    expect(c).toMatchObject({ terminadosConApp: 0, pctApp: 0, horasConductor: 0, horasOficina: 1, estado: 'bad' })
  })

  it('el progreso a medias (marcas sin GPS) cuenta como horas propias', () => {
    const s = t({ x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true })
    const c = calcularRanking([s], rango, app({ progreso: new Map([[s.id, 4]]) })).conductores[0]
    expect(c.horasConductor).toBe(4)
  })

  it('cerrado por el conductor en la app: todas las horas son propias aunque falte GPS en el medio', () => {
    const s = t({ x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true })
    const ultimo = DESPACHO.length - 1
    const c = calcularRanking([s], rango, app({
      pasosConGps: new Map([[s.id, new Set([0, ultimo])]]), completados: new Set([s.id]),
    })).conductores[0]
    expect(c).toMatchObject({ horasConductor: DESPACHO.length, horasOficina: 0 })
  })

  it('«Finalizar» de la oficina (completado sin marcas al final) no cuenta como cerrado por el conductor', () => {
    const s = t({ x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true, [DESPACHO[5].field]: 12 })
    const c = calcularRanking([s], rango, app({
      pasosConGps: new Map([[s.id, new Set([0, 1])]]), completados: new Set([s.id]),
    })).conductores[0]
    expect(c).toMatchObject({ horasConductor: 2, horasOficina: 1 })
  })

  it('fotos: obligatorias enviadas, extras y con GPS', () => {
    const s = t({ x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true })
    const fotos = new Map([[s.id, [
      { hito_key: 'inicio_carga', gps: true },
      { hito_key: 'fin_carga', gps: false },
      { hito_key: 'inicio_descarga', gps: true }, // opcional
    ]]])
    const c = calcularRanking([s], rango, app({ fotos })).conductores[0]
    expect(c).toMatchObject({ fotosPedidas: 3, fotosEnviadas: 2, fotosExtra: 1, fotosTotal: 3, fotosConGps: 2, pctFotos: 67 })
  })
})

describe('puntualidad', () => {
  it('difCitaMin maneja el cruce de medianoche', () => {
    expect(difCitaMin(8.5, 8)).toBe(30)
    expect(difCitaMin(7.75, 8)).toBe(-15)
    expect(difCitaMin(0.5, 23.5)).toBe(60)
    expect(difCitaMin(23.5, 0.5)).toBe(-60)
  })

  it('llegada al primer punto vs. hora de cita, con 15 min de tolerancia', () => {
    const llegada = DESPACHO[1].field
    const r = calcularRanking([
      t({ x_studio_conductor: ana, x_studio_es_despacho: true, x_studio_hora_de_cita: 8, [llegada]: 8.25 }), // +15 a tiempo
      t({ x_studio_conductor: ana, x_studio_es_despacho: true, x_studio_hora_de_cita: 8, [llegada]: 9 }),    // +60 tarde
      t({ x_studio_conductor: ana, x_studio_es_despacho: true, x_studio_hora_de_cita: 8 }),                  // sin llegada: no se mide
    ], rango)
    expect(r.conductores[0]).toMatchObject({ citasMedidas: 2, citasATiempo: 1, pctPuntual: 50, atrasoPromedio: 60 })
  })
})

describe('puntaje general', () => {
  it('reparte el peso de un factor sin datos entre los demás', () => {
    expect(calcularPuntaje({ horas: 100, fotos: 100, volumen: 100, app: 100, puntualidad: null })).toBe(100)
    expect(calcularPuntaje({ horas: 0, fotos: 100, volumen: null, app: null, puntualidad: null })).toBe(45) // 25/55
    expect(calcularPuntaje({ horas: null, fotos: null, volumen: null, app: null, puntualidad: null })).toBeNull()
  })

  it('el que más termina pero no registra nada queda detrás del que registra todo', () => {
    // Ana: 6 terminados, todo lo llenó la oficina. Beto: 3 terminados, todo en la app.
    const anaS = Array.from({ length: 6 }, () => t({ x_studio_conductor: ana, stage_id: FIN, x_studio_es_despacho: true, [DESPACHO[1].field]: 8 }))
    const betoS = Array.from({ length: 3 }, () => t({ x_studio_conductor: beto, stage_id: FIN, x_studio_es_despacho: true }))
    const pasosConGps = new Map(betoS.map((s) => [s.id, new Set(DESPACHO.map((_, i) => i))]))
    const fotos = new Map(betoS.map((s) => [s.id, DESPACHO.filter((h) => h.foto === 'si').map((h) => ({ hito_key: h.key, gps: true }))]))
    const r = calcularRanking([...anaS, ...betoS], rango, app({ pasosConGps, fotos, completados: new Set(betoS.map((s) => s.id)) }))
    expect(r.conductores.map((c) => c.nombre)).toEqual(['Beto', 'Ana'])
    expect(r.conductores[0].puntaje).toBeGreaterThan(r.conductores[1].puntaje!)
  })

  it('con menos de 3 terminados no tiene puntaje y va al final', () => {
    const r = calcularRanking([
      t({ x_studio_conductor: ana, stage_id: FIN }),
      ...Array.from({ length: 3 }, () => t({ x_studio_conductor: beto, stage_id: FIN })),
    ], rango)
    expect(r.conductores.map((c) => [c.nombre, c.puntaje === null])).toEqual([['Beto', false], ['Ana', true]])
  })
})

describe('desglosePuntaje', () => {
  it('los puntos suman el puntaje y los máximos suman 100', () => {
    const f = { horas: 68, fotos: 100, volumen: 75, app: 100, puntualidad: 58 }
    const d = desglosePuntaje(f)
    expect(Math.round(d.reduce((s, x) => s + x.puntos, 0))).toBe(calcularPuntaje(f))
    expect(Math.round(d.reduce((s, x) => s + x.maximo, 0))).toBe(100)
    expect(d.find((x) => x.factor === 'horas')).toMatchObject({ maximo: 30 })
  })

  it('un factor sin datos no aporta y su máximo se reparte', () => {
    const d = desglosePuntaje({ horas: 100, fotos: 100, volumen: 100, app: 100, puntualidad: null })
    expect(d.find((x) => x.factor === 'puntualidad')).toMatchObject({ puntos: 0, maximo: 0 })
    expect(Math.round(d.find((x) => x.factor === 'horas')!.maximo * 10) / 10).toBe(33.3)
  })
})

describe('servicios del periodo (perfil del conductor y tabla)', () => {
  const placa = (p: string): [number, string] => [1, `Volvo/FH/${p}`]

  it('guarda código, placa y lo medido en cada servicio, del más reciente al más antiguo', () => {
    const viejo = t({ name: 'S00001 - Transporte', x_studio_conductor: ana, x_studio_placa: placa('ABC123'), stage_id: FIN, x_studio_es_despacho: true,
      x_studio_hora_de_cita: 8, [DESPACHO[1].field]: 10 })
    const nuevo = t({ name: 'S00002 - Transporte', x_studio_conductor: ana, x_studio_fecha_de_la_programacin: '2026-12-12' })
    const sub = t({ name: 'Devolución de vacío', parent_id: [viejo.id, 'S00001 - Transporte'], partner_id: false, x_studio_fecha_de_la_programacin: false })
    const fotos = new Map([[viejo.id, [{ hito_key: 'inicio_carga', gps: true }]]])
    const r = calcularRanking([viejo, nuevo, sub], { ...rango, incluirSubtareas: true }, app({ fotos }))
    expect(r.servicios.map((s) => s.codigo)).toEqual(['S00002', 'S00001', 'S00001'])
    expect(r.servicios.find((s) => s.id === viejo.id)).toMatchObject({
      placa: 'ABC123', cliente: 'QUIMTIA', terminado: true, conApp: true, fotosPedidas: 3, fotosEnviadas: 1, fotosCompletas: false, aTiempo: false,
    })
    // Sin terminar y sin nada en la app: no se marca como falta
    expect(r.servicios.find((s) => s.id === nuevo.id)).toMatchObject({ placa: null, conApp: null, fotosCompletas: null, aTiempo: null })
    expect(r.servicios.find((s) => s.id === sub.id)).toMatchObject({ conductor: null, cliente: 'QUIMTIA' })
  })

  it('un terminado sin nada en la app sí cuenta como sin app', () => {
    const r = calcularRanking([t({ x_studio_conductor: ana, stage_id: FIN })], rango)
    expect(r.servicios[0].conApp).toBe(false)
  })

  it('agrupa por cliente, placa y día', () => {
    const r = calcularRanking([
      t({ x_studio_conductor: ana, x_studio_placa: placa('AAA111') }),
      t({ x_studio_conductor: ana, x_studio_placa: placa('BBB222'), partner_id: [3, 'E&M'], stage_id: FIN }),
      t({ x_studio_conductor: ana, x_studio_placa: placa('BBB222'), partner_id: [3, 'E&M'] }),
      t({ x_studio_conductor: ana, partner_id: false }),
    ], rango)
    expect(contarPorCliente(r.servicios)).toEqual([
      { cliente: 'E&M', cantidad: 2 }, { cliente: 'QUIMTIA', cantidad: 1 }, { cliente: 'Sin cliente', cantidad: 1 },
    ])
    expect(placasDe(r.servicios)).toEqual(['BBB222', 'AAA111'])
    expect(serviciosPorDia(r.servicios, '2026-12-10', '2026-12-11')).toEqual([
      { fecha: '2026-12-10', terminados: 1, porTerminar: 3 }, { fecha: '2026-12-11', terminados: 0, porTerminar: 0 },
    ])
  })

  it('por servicios: manda el total programado y desempatan los terminados', () => {
    const r = calcularRanking([
      t({ x_studio_conductor: ana }), t({ x_studio_conductor: ana }),
      t({ x_studio_conductor: beto, stage_id: FIN }), t({ x_studio_conductor: beto }),
      t({ x_studio_conductor: [3, 'Carla'], stage_id: FIN }),
    ], rango)
    expect([...r.conductores].sort(porServicios).map((c) => c.nombre)).toEqual(['Beto', 'Ana', 'Carla'])
  })
})
