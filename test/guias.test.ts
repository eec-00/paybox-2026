// Control de guías físicas: qué queda pendiente, lectura de números y permisos.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clienteFalso, crearDb, type DbFalsa } from '@/test/supabaseFalso'
import { estadoGuiaDe, leerNumeros, numeroDeArchivo, numeroInvalido, type GuiaServicio } from '@/lib/servicios/guias'
import { POST } from '@/app/api/servicios/guias/route'

let db: DbFalsa
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => clienteFalso(db) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => clienteFalso(db) }))

const guia = (over: Partial<GuiaServicio> = {}): GuiaServicio => ({
  servicio_id: 1, estado: 'en_oficina', guia_manual: false, remitente: [], transportista: [], nota: null,
  updated_at: 'v1', updated_by: null, ...over,
})

describe('estadoGuiaDe', () => {
  const vacio = new Map<number, GuiaServicio>()
  it('sin registro: pendiente, salvo subtareas y cancelados', () => {
    expect(estadoGuiaDe({ id: 1, stage_id: [1, 'En Ruta'] }, vacio)).toBe('pendiente')
    expect(estadoGuiaDe({ id: 1, parent_id: [9, 'S1'] }, vacio)).toBeNull()
    expect(estadoGuiaDe({ id: 1, stage_id: [1, 'Cancelado'] }, vacio)).toBeNull()
  })
  it('lo registrado manda, también en subtareas', () => {
    expect(estadoGuiaDe({ id: 1, parent_id: [9, 'S1'] }, new Map([[1, guia()]]))).toBe('en_oficina')
  })
})

describe('números de guía', () => {
  it('ordena lo escrito a mano', () => {
    expect(leerNumeros('eg03-8686, EG03 - 8687;eg03-8686')).toEqual(['EG03-8686', 'EG03-8687'])
    expect(leerNumeros('  ')).toEqual([])
    expect(numeroInvalido(['EG03-8686', 'N°5'])).toBe('N°5')
  })
  it('lee el número del nombre del PDF', () => {
    expect(numeroDeArchivo('20523380347-31-EG03-8686.pdf')).toBe('EG03-8686')
    expect(numeroDeArchivo('GRE_TRANSPORTISTA_20523380347-G010-3198.pdf')).toBe('G010-3198')
    expect(numeroDeArchivo('escaneo.pdf')).toBeNull()
    expect(numeroDeArchivo(false)).toBeNull()
  })
})

describe('POST /api/servicios/guias', () => {
  const enviar = (body: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never)
  const valido = { servicio_id: 1, estado: 'en_oficina', guia_manual: true, remitente: 'eg03-1', transportista: '', nota: '', version: null }

  beforeEach(() => { db = crearDb({ profile: { role: 'admin' } }) })

  it('guarda con quién lo hizo', async () => {
    expect((await enviar(valido)).status).toBe(200)
    expect(db.tablas.servicio_guias).toMatchObject([
      { servicio_id: 1, estado: 'en_oficina', guia_manual: true, remitente: ['EG03-1'], transportista: [], nota: null, updated_by: 'u1' },
    ])
  })

  it('no pisa el cambio de otra persona', async () => {
    db.tablas.servicio_guias = [{ ...guia({ updated_at: 'v2' }) }]
    expect((await enviar({ ...valido, version: 'v1' })).status).toBe(409)
    expect((await enviar({ ...valido, version: 'v2' })).status).toBe(200)
  })

  it('sin sesión, conductor y solo lectura no guardan', async () => {
    db.profile = { role: 'conductor' }
    expect((await enviar(valido)).status).toBe(403)
    db.profile = { role: 'user', module_permissions: { servicios: { enabled: true, can_edit: false } } }
    expect((await enviar(valido)).status).toBe(403)
    db.user = null
    expect((await enviar(valido)).status).toBe(401)
    expect(db.tablas.servicio_guias ?? []).toEqual([])
  })

  it('rechaza datos inválidos', async () => {
    for (const mal of [{ servicio_id: 0 }, { estado: 'toString' }, { guia_manual: 'si' }, { remitente: 'N°5' }]) {
      expect((await enviar({ ...valido, ...mal })).status).toBe(400)
    }
  })
})
