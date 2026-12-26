// Control de guías físicas: qué queda pendiente, lectura de números y permisos.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clienteFalso, crearDb, type DbFalsa } from '@/test/supabaseFalso'
import {
  guiasDeTarea, numeroDeArchivo, textoConteo, validarGuias, type Guia, type GuiaServicio,
} from '@/lib/servicios/guias'
import { POST } from '@/app/api/servicios/guias/route'

let db: DbFalsa
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => clienteFalso(db) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => clienteFalso(db) }))

const guia = (over: Partial<Guia> = {}): Guia => ({ tipo: 'remitente', numero: null, estado: 'pendiente', manual: false, ...over })
const registro = (over: Partial<GuiaServicio> = {}): GuiaServicio => ({
  servicio_id: 1, guias: [], sin_guia: false, planta: false, nota: null, updated_at: 'v1', updated_by: null, ...over,
})
const texto = (t: Parameters<typeof guiasDeTarea>[0], r?: GuiaServicio) => textoConteo(guiasDeTarea(t, new Map(r ? [[1, r]] : [])))

describe('estado de las guías de un servicio', () => {
  it('sin registro: pendiente, salvo subtareas y cancelados', () => {
    expect(texto({ id: 1, stage_id: [1, 'En Ruta'] })).toBe('Pendiente')
    expect(texto({ id: 1, parent_id: [9, 'S1'] })).toBe('')
    expect(texto({ id: 1, stage_id: [1, 'Cancelado'] })).toBe('')
  })
  it('cada guía cuenta con su estado', () => {
    const r = registro({ guias: [guia({ estado: 'en_oficina' }), guia(), guia({ estado: 'en_oficina' })] })
    expect(texto({ id: 1 }, r)).toBe('1 Pendiente, 2 En oficina')
    expect(texto({ id: 1, parent_id: [9, 'S1'] }, registro({ guias: [guia({ estado: 'separada' })] }))).toBe('Separada para facturar')
  })
  it('planta nunca sale pendiente, tenga o no guías', () => {
    expect(texto({ id: 1 }, registro({ planta: true }))).toBe('Planta')
    expect(texto({ id: 1 }, registro({ planta: true, guias: [guia({ numero: 'A-1' })] }))).toBe('Planta')
    expect(texto({ id: 1 }, registro({ planta: true, guias: [guia(), guia({ estado: 'en_oficina' })] }))).toBe('Planta, En oficina')
    expect(texto({ id: 1 }, registro({ planta: true, guias: [guia({ estado: 'separada' }), guia({ estado: 'separada' })] }))).toBe('Planta, 2 Separada para facturar')
  })
  it('sin guía y solo nota', () => {
    expect(texto({ id: 1 }, registro({ sin_guia: true }))).toBe('Sin guía / Otro')
    expect(texto({ id: 1 }, registro({ nota: 'x' }))).toBe('Pendiente')
  })
})

describe('números de guía', () => {
  it('limpia lo escrito a mano y no acepta repetidos', () => {
    expect(validarGuias([guia({ numero: ' eg03 - 8686 ' }), guia({ numero: '' })])).toMatchObject([{ numero: 'EG03-8686' }, { numero: null }])
    expect(validarGuias([guia({ numero: 'A-1' }), guia({ numero: 'a-1' })])).toBe('La guía A-1 está repetida')
    expect(validarGuias([guia({ numero: 'A-1' }), guia({ numero: 'A-1', tipo: 'transportista' })])).toHaveLength(2)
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
  const valido = { servicio_id: 1, guias: [guia({ numero: 'eg03-1', estado: 'en_oficina', manual: true }), guia()], sin_guia: false, planta: false, nota: '', version: null }

  beforeEach(() => { db = crearDb({ profile: { role: 'admin' } }) })

  it('guarda con quién lo hizo', async () => {
    expect((await enviar(valido)).status).toBe(200)
    expect(db.tablas.servicio_guias).toMatchObject([
      { servicio_id: 1, sin_guia: false, guias: [guia({ numero: 'EG03-1', estado: 'en_oficina', manual: true }), guia()], nota: null, updated_by: 'u1' },
    ])
  })

  it('«sin guía» descarta la lista', async () => {
    expect((await enviar({ ...valido, sin_guia: true })).status).toBe(200)
    expect(db.tablas.servicio_guias).toMatchObject([{ sin_guia: true, guias: [] }])
  })

  it('planta se guarda con o sin guías, pero no junto a «sin guía»', async () => {
    expect((await enviar({ ...valido, planta: true, guias: [] })).status).toBe(200)
    expect(db.tablas.servicio_guias).toMatchObject([{ planta: true, sin_guia: false, guias: [] }])
    expect((await enviar({ ...valido, planta: true, sin_guia: true })).status).toBe(400)
  })

  it('no pisa el cambio de otra persona', async () => {
    db.tablas.servicio_guias = [{ ...registro({ updated_at: 'v2' }) }]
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
    for (const mal of [
      { servicio_id: 0 }, { sin_guia: 'si' }, { planta: 'si' }, { guias: null }, { guias: [null] }, { guias: [{ ...guia(), estado: 'sin_guia' }] },
      { guias: [{ ...guia(), tipo: 'otro' }] }, { guias: [{ ...guia(), manual: 1 }] }, { guias: [guia({ numero: 'N°5' })] },
    ]) {
      expect((await enviar({ ...valido, ...mal })).status).toBe(400)
    }
  })
})
