// Qué marcas de los conductores se señalan para revisar, y cuándo se pide motivo.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TIPOS_SERVICIO } from '@/lib/servicios/hitos'
import { avisoLejos, avisosDeMarca, demoraSubida, distanciaMetros, lugarEsperado, type Marca } from '@/lib/servicios/marcas'
import { anotarMarca, debePedirMotivo, motivoDeTanda, segundosDesdeAnterior } from '@/lib/servicios/ritmoMarcas'
import { calcularProgreso } from '@/lib/servicios/progreso'

const ALMACEN = { nombre: 'Almacén A', lat: -12.0, lng: -77.1, radio_metros: 1000 }
const COCHERA = { nombre: 'Cochera', lat: -12.1, lng: -77.0, radio_metros: 150 }

function marca(over: Partial<Marca> = {}): Marca {
  return {
    id: 'm', conductor_id: 'c', servicio_id: 1, servicio_nombre: 'S1', accion: 'marca', estado: 'ok', error: null,
    step_index: 1, hito_key: 'llegada_destino', hito_label: 'Llegada destino', valor: 10,
    capturado_at: '2026-12-19T15:00:00Z', recibido_at: '2026-12-19T15:00:05Z',
    lat: -12.0, lng: -77.1, accuracy: 10, sin_gps: false, lugar_esperado: null,
    segundos_desde_anterior: null, motivo: null, ...over,
  }
}
const tipos = (m: Marca, esperado: string | null = 'Almacén A') =>
  avisosDeMarca(m, esperado, [ALMACEN], [COCHERA]).map(a => a.tipo)

describe('lugar esperado', () => {
  const almacenes = {
    x_studio_almacen_de_retiro: [1, 'Retiro'], x_studio_almacen_de_destino: [2, 'Destino'],
    x_studio_almacen_de_devolucion: [3, 'Devolución'],
  }
  it('usa el almacén que corresponde a cada hito', () => {
    const impo = { x_studio_es_import: true, ...almacenes }
    expect(lugarEsperado(impo, 'llegada_cola_retiro')).toBe('Retiro')
    expect(lugarEsperado(impo, 'llegada_cliente')).toBe('Destino')
    expect(lugarEsperado(impo, 'contenedor_devuelto')).toBe('Devolución')
    expect(lugarEsperado({ x_studio_es_despacho: true, ...almacenes }, 'inicio_carga')).toBe('Retiro')
  })
  it('no inventa un lugar cuando no se sabe', () => {
    const expo = { x_studio_es_export: true, ...almacenes }
    expect(lugarEsperado(expo, 'llegada_cliente')).toBeNull() // la planta no está en Odoo
    expect(lugarEsperado(expo, 'inicio_carga')).toBeNull()
    expect(lugarEsperado({ x_studio_es_import: true, x_studio_almacen_de_destino: false } as never, 'llegada_cliente')).toBeNull()
    for (const t of Object.values(TIPOS_SERVICIO)) {
      for (const key of ['inicio_ruta', 'servicio_finalizado', 'llegada_cochera', 'contenedor_dejado_cochera']) {
        if (t.hitos.some(h => h.key === key)) expect(lugarEsperado(almacenes as never, key)).toBeNull()
      }
    }
  })
})

describe('avisos', () => {
  it('una marca normal no genera avisos', () => expect(tipos(marca())).toEqual([]))
  it('lejos del almacén, descontando la imprecisión del GPS', () => {
    const a2km = marca({ lat: -12.018 })
    expect(Math.round(distanciaMetros({ lat: -12.018, lng: -77.1 }, ALMACEN) / 100)).toBe(20)
    expect(tipos(a2km)).toEqual(['lejos'])
    expect(tipos({ ...a2km, accuracy: 1500 })).toEqual([])
  })
  it('sin ubicación del almacén, avisa si se marcó en la cochera', () => {
    const p = { lat: COCHERA.lat, lng: COCHERA.lng }
    expect(avisoLejos(p, 'llegada_destino', 'Otro', [ALMACEN], [COCHERA])).toBe('Marcado en Cochera')
    expect(avisoLejos(p, 'inicio_ruta', null, [ALMACEN], [COCHERA])).toBeNull()
    expect(avisoLejos(p, 'llegada_cochera', null, [ALMACEN], [COCHERA])).toBeNull()
  })
  it('seguidas, sin GPS, saltos y rechazadas', () => {
    expect(tipos(marca({ segundos_desde_anterior: 12 }))).toEqual(['seguida'])
    expect(tipos(marca({ segundos_desde_anterior: 61 }))).toEqual([])
    expect(tipos(marca({ hito_key: 'servicio_finalizado', segundos_desde_anterior: 5 }))).toEqual([])
    expect(tipos(marca({ lat: null, lng: null, sin_gps: true }))).toEqual(['sin_gps'])
    expect(tipos(marca({ accion: 'salto', motivo: 'No aplica' }))).toEqual(['salto'])
    expect(tipos(marca({ estado: 'rechazada', error: '403' }))).toEqual(['rechazada'])
  })
  it('la demora en subir solo se muestra si es apreciable', () => {
    expect(demoraSubida(marca())).toBeNull()
    expect(demoraSubida(marca({ recibido_at: '2026-12-19T17:05:00Z' }))).toBe('2 h 5 min después')
  })
})

describe('motivo al marcar seguido', () => {
  const datos = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => { datos.set(k, v) },
  })
  beforeEach(() => datos.clear())
  const T = Date.parse('2026-12-19T15:00:00Z')

  it('pregunta una sola vez por tanda', () => {
    expect(debePedirMotivo(1, 'llegada_destino', T)).toBe(false) // primera marca
    anotarMarca(1, null, T)
    expect(debePedirMotivo(1, 'ingreso_destino', T + 20_000)).toBe(true)
    expect(debePedirMotivo(2, 'ingreso_destino', T + 20_000)).toBe(false) // otro servicio
    expect(debePedirMotivo(1, 'servicio_finalizado', T + 20_000)).toBe(false)

    anotarMarca(1, 'Lo hice antes', T + 20_000)
    expect(debePedirMotivo(1, 'inicio_descarga', T + 40_000)).toBe(false)
    expect(motivoDeTanda(1, T + 40_000)).toBe('Lo hice antes')
    expect(segundosDesdeAnterior(1, T + 40_000)).toBe(20)

    // Pasó el rato: tanda nueva, el motivo viejo ya no vale
    expect(motivoDeTanda(1, T + 200_000)).toBeNull()
    expect(debePedirMotivo(1, 'inicio_descarga', T + 200_000)).toBe(false)
  })
})

describe('quién cerró', () => {
  const tarea = { id: 1, stage_id: [9, 'Servicio Finalizado'] as [number, string], x_studio_fecha_de_la_programacin: '2026-12-19' }
  it('distingue conductor, oficina y cambio de etapa', () => {
    const cierre = (cerrado: boolean, m: Map<number, 'conductor' | 'oficina'>) =>
      calcularProgreso(tarea, new Map(), new Set(cerrado ? [1] : []), m).cierre
    expect(cierre(true, new Map([[1, 'conductor']]))).toBe('conductor')
    expect(cierre(true, new Map([[1, 'oficina']]))).toBe('oficina')
    expect(cierre(true, new Map())).toBeUndefined() // cerrado antes de este control
    expect(cierre(false, new Map())).toBe('etapa')
  })
})
