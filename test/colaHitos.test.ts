// Cola offline de marcas del conductor: sin señal se guarda, con señal se sube
// en orden, con la hora del momento de la marca y sin duplicar.
// (En node no hay IndexedDB: se prueba con el respaldo en memoria, que usa
// la misma lógica de envío.)

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Llamada = { tipo: string; datos: unknown }
let llamadas: Llamada[] = []
let sinSenal = false
let fallaUbicacionUnaVez = false

const UID = 'conductor-1'

function respuestaPg(tipo: string, datos: unknown) {
  if (sinSenal) return Promise.resolve({ error: { message: 'TypeError: Failed to fetch', code: '' } })
  if (tipo === 'service_locations' && fallaUbicacionUnaVez) {
    fallaUbicacionUnaVez = false
    return Promise.resolve({ error: { message: 'Failed to fetch', code: '' } })
  }
  llamadas.push({ tipo, datos })
  return Promise.resolve({ error: null })
}

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: UID } } } }) },
    from: (tabla: string) => ({
      insert: (d: unknown) => respuestaPg(tabla, d),
      upsert: (d: unknown) => respuestaPg(tabla, d),
      delete: () => ({ eq: () => ({ eq: () => respuestaPg(`${tabla}:delete`, null) }) }),
    }),
    storage: {
      from: () => ({
        upload: (path: string) => respuestaPg('storage', path),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x/${path}` } }),
      }),
    },
  }),
}))

globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
  if (sinSenal) throw new TypeError('Failed to fetch')
  llamadas.push({ tipo: 'odoo', datos: JSON.parse(String(init?.body)) })
  return new Response(JSON.stringify({ ok: true }), { status: 200 })
}) as typeof fetch

let cola: typeof import('@/lib/servicios/colaHitos')

function hito() {
  return {
    kind: 'hito' as const,
    taskId: 7,
    conductorId: UID,
    stepIndex: 2,
    hitoKey: 'llegada_cliente',
    hitoLabel: 'Llegada a cliente',
    field: 'x_studio_llegada_a_cliente',
    tipoServicio: 'importacion',
    valor: 14.5,
    marcadoEn: '2026-12-12T19:30:00.000Z',
    ubicacion: { lat: -12, lng: -77, accuracy: 10 },
    ubicacionId: '',
    fotos: [new File(['x'], 'foto.jpg', { type: 'image/jpeg' })],
    fotoIds: [],
    hecho: {},
  }
}

beforeEach(async () => {
  llamadas = []
  sinSenal = false
  fallaUbicacionUnaVez = false
  // Módulo nuevo en cada prueba: cola vacía (en node vive en memoria)
  vi.resetModules()
  cola = await import('@/lib/servicios/colaHitos')
})

describe('cola de marcas', () => {
  it('sin señal guarda todo y lo sube después, en orden y con la hora de la marca', async () => {
    sinSenal = true
    await cola.encolar(hito())
    await cola.encolar({ kind: 'progreso', taskId: 7, conductorId: UID, step: 3 })

    let r = await cola.sincronizarCola()
    expect(r).toEqual({ procesadas: 0, pendientes: 2 })
    const pend = await cola.listarCola()
    expect(pend).toHaveLength(2)
    expect(pend[0].intentos).toBe(1)
    expect(cola.esperandoSenal(pend[0], true)).toBe(true)
    expect(llamadas).toHaveLength(0)

    sinSenal = false
    r = await cola.sincronizarCola()
    expect(r).toEqual({ procesadas: 2, pendientes: 0 })
    expect(llamadas.map(l => l.tipo)).toEqual([
      'odoo', 'service_locations', 'storage', 'conductor_servicio_hito_fotos', 'conductor_servicios_progreso',
    ])
    expect(llamadas[0].datos).toEqual({ id: 7, fields: { x_studio_llegada_a_cliente: 14.5 } })
    expect(llamadas[1].datos).toMatchObject({ created_at: '2026-12-12T19:30:00.000Z', lat: -12 })
    const fotos = llamadas[3].datos as { created_at: string; foto_url: string }[]
    expect(fotos[0].created_at).toBe('2026-12-12T19:30:00.000Z')
    expect(fotos[0].foto_url).toContain('hitos-servicio/7/llegada_cliente-')
    expect(await cola.listarCola()).toHaveLength(0)
  })

  it('si se corta a la mitad no repite lo que ya subió', async () => {
    fallaUbicacionUnaVez = true
    await cola.encolar(hito())
    let r = await cola.sincronizarCola()
    expect(r.pendientes).toBe(1)
    expect(llamadas.map(l => l.tipo)).toEqual(['odoo'])

    r = await cola.sincronizarCola()
    expect(r.procesadas).toBe(1)
    // Odoo no se vuelve a escribir: sigue con la ubicación y las fotos
    expect(llamadas.map(l => l.tipo)).toEqual(['odoo', 'service_locations', 'storage', 'conductor_servicio_hito_fotos'])
  })

  it('las marcas de otro conductor no se suben con esta sesión', async () => {
    await cola.encolar({ kind: 'progreso', taskId: 9, conductorId: 'otro', step: 1 })
    const r = await cola.sincronizarCola()
    expect(r).toEqual({ procesadas: 0, pendientes: 1 })
    expect(llamadas).toHaveLength(0)
  })

  it('la marca queda guardada al toque y espera al GPS antes de subirse', async () => {
    const op = await cola.encolar({ ...hito(), fotos: [], ubicacion: null, ubicacionPendienteHasta: new Date(Date.now() + 60000).toISOString() })
    await cola.encolar({ kind: 'progreso', taskId: 7, conductorId: UID, step: 3 })
    let r = await cola.sincronizarCola()
    expect(r).toEqual({ procesadas: 0, pendientes: 2 })
    expect(llamadas).toHaveLength(0)
    // no cuenta como "sin señal"
    expect(cola.esperandoSenal((await cola.listarCola())[0], true)).toBe(false)

    await cola.ponerUbicacion(op, { lat: -12.1, lng: -77.1, accuracy: 5 })
    r = await cola.sincronizarCola()
    expect(r).toEqual({ procesadas: 2, pendientes: 0 })
    expect(llamadas.map(l => l.tipo)).toEqual(['odoo', 'service_locations', 'conductor_servicios_progreso'])
    expect(llamadas[1].datos).toMatchObject({ lat: -12.1 })
  })

  it('si el GPS nunca responde (app cerrada), se sube igual sin ubicación', async () => {
    await cola.encolar({ ...hito(), fotos: [], ubicacion: null, ubicacionPendienteHasta: new Date(Date.now() - 1000).toISOString() })
    const r = await cola.sincronizarCola()
    expect(r.procesadas).toBe(1)
    expect(llamadas.map(l => l.tipo)).toEqual(['odoo'])
  })
})
