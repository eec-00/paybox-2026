import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { clienteFalso, crearDb, type DbFalsa } from '@/test/supabaseFalso'

let db: DbFalsa

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => clienteFalso(db) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => clienteFalso(db) }))

const { GET, POST, PATCH, DELETE } = await import('./route')

const req = (method: string, body?: unknown, query = '') =>
  new NextRequest(`http://x/api/pruebas/tarifas-distrito${query}`, {
    method, body: body ? JSON.stringify(body) : undefined, headers: body ? { 'Content-Type': 'application/json' } : undefined,
  })
const json = async (r: Response | undefined) => ({ status: r!.status, body: await r!.json() })
const fila = () => db.tablas.pruebas_tarifas_distrito[0]!
/** Las filas reales tienen id uuid (la API lo valida) */
const UUID = '11111111-2222-3333-4444-555555555555'
const conUuid = () => { fila().id = UUID; return UUID }

beforeEach(() => {
  db = crearDb({ profile: { role: 'admin', full_name: 'Admin' }, tablas: { pruebas_tarifas_distrito: [] } })
})

describe('tarifas por destino · API', () => {
  it('POST «a todos los servicios» guarda sin fecha de vigencia', async () => {
    const r = await json(await POST(req('POST', { zona: 'Provincia', distrito: 'Santiago', producto: 'DES', monto: 150, vigenteDesde: null })))
    expect(r.status).toBe(200)
    expect(r.body.tarifa).toMatchObject({ monto: 150, vigenteDesde: null })
    expect(fila()).toMatchObject({ monto: 150, vigente_desde: null, almacen_id: 0 })
  })

  it('PATCH cambia de «desde una fecha» a «todos» y el cambio queda guardado', async () => {
    await POST(req('POST', { zona: 'Provincia', distrito: 'Santiago', producto: 'DES', monto: 1, vigenteDesde: '2026-12-01', almacenId: 55, almacenNombre: 'QUIMTIA' }))
    expect(fila()).toMatchObject({ vigente_desde: '2026-12-01', almacen_id: 55 })
    const r = await json(await PATCH(req('PATCH', { id: conUuid(), monto: 1, vigenteDesde: null, notas: 'TESTEO' })))
    expect(r.status).toBe(200)
    expect(r.body.tarifa).toMatchObject({ vigenteDesde: null, notas: 'TESTEO', almacenId: 55 })
    expect(fila()).toMatchObject({ vigente_desde: null, notas: 'TESTEO', actualizado_por_nombre: 'Admin' })
    // y GET lo devuelve igual al recargar
    const g = await json(await GET())
    expect(g.body.tarifas[0]).toMatchObject({ vigenteDesde: null, monto: 1 })
  })

  it('PATCH de «todos» a «desde una fecha» y cambio de monto', async () => {
    await POST(req('POST', { zona: 'Provincia', distrito: 'Santiago', producto: 'DES', monto: 100 }))
    const r = await json(await PATCH(req('PATCH', { id: conUuid(), monto: 120, vigenteDesde: '2026-12-05', notas: null })))
    expect(r.body.tarifa).toMatchObject({ monto: 120, vigenteDesde: '2026-12-05', notas: null })
  })

  it('POST repetido al mismo destino reemplaza (no duplica); otro almacén es otra fila', async () => {
    const base = { zona: 'Provincia', distrito: 'Santiago', producto: 'DES', almacenId: 55, almacenNombre: 'QUIMTIA' }
    await POST(req('POST', { ...base, monto: 100, vigenteDesde: '2026-12-01' }))
    await POST(req('POST', { ...base, monto: 130, vigenteDesde: null }))
    await POST(req('POST', { ...base, almacenId: 77, almacenNombre: 'OTRO', monto: 90 }))
    expect(db.tablas.pruebas_tarifas_distrito).toHaveLength(2)
    expect(fila()).toMatchObject({ monto: 130, vigente_desde: null })
  })

  it('fecha inválida o monto inválido → 400', async () => {
    expect((await POST(req('POST', { zona: 'Provincia', distrito: 'X', producto: 'DES', monto: 10, vigenteDesde: '01/12/2026' })))!.status).toBe(400)
    expect((await POST(req('POST', { zona: 'Provincia', distrito: 'X', producto: 'DES', monto: 0 })))!.status).toBe(400)
  })

  it('no admin: solo valida el precio de la zona; no edita ni quita', async () => {
    db.profile = { role: 'user', module_permissions: { pruebas: { enabled: true } } }
    expect((await POST(req('POST', { zona: 'Zona 7', distrito: 'Pachacámac', producto: 'GEN' })))!.status).toBe(200)
    expect((await POST(req('POST', { zona: 'Provincia', distrito: 'X', producto: 'DES', monto: 50 })))!.status).toBe(403)
    expect((await PATCH(req('PATCH', { id: fila().id, monto: 5 })))!.status).toBe(403)
    expect((await DELETE(req('DELETE', undefined, `?id=${'0'.repeat(36)}`)))!.status).toBe(403)
  })
})
