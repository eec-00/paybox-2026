// Token de SUNAT que manda la extensión: se guarda solo si sirve para consultar guías.

import { beforeEach, describe, expect, it, vi } from 'vitest'

let fila: { access_token: string; expires_at: string; updated_at?: string } | null
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: fila, error: null }) }) }),
      upsert: async (f: typeof fila) => { fila = f; return { error: null } },
    }),
  }),
}))
vi.mock('@/lib/supabase/permisos', () => ({ exigirPersonal: async () => null }))

import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/sunat/token/route'
import { sunatFetch } from '@/lib/sunat/client'

const jwt = (min: number) => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + min * 60 })).toString('base64url')}.firma`
const guardado = (min: number) => ({ access_token: 'anterior', expires_at: new Date(Date.now() + min * 60_000).toISOString() })
const mandar = (token: unknown) => POST(new NextRequest('http://x/api/sunat/token', { method: 'POST', body: JSON.stringify({ token }) }))
let sunat: ReturnType<typeof vi.fn>

beforeEach(() => {
  fila = guardado(10)
  vi.stubEnv('SUNAT_RUC', '20000000001')
  sunat = vi.fn(async () => new Response('{"items":[]}'))
  vi.stubGlobal('fetch', sunat)
})

describe('recibir el token', () => {
  it('lo prueba con la lista de guías y lo guarda con su vencimiento real', async () => {
    const t = jwt(30)
    expect((await mandar(`Bearer ${t}`)).status).toBe(200)
    expect(sunat.mock.calls[0][0]).toContain('/v1/contribuyente/gre/comprobantes?numRucEmisor=20000000001')
    expect(sunat.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${t}`)
    expect(fila?.access_token).toBe(t)
    expect((Date.parse(fila!.expires_at) - Date.now()) / 60_000).toBeCloseTo(30, 0)
  })
  it.each([[401, 422], [403, 422], [500, 502]])('SUNAT responde %i: no pisa el que había', async (de, a) => {
    sunat.mockResolvedValue(new Response('{}', { status: de }))
    expect((await mandar(jwt(30))).status).toBe(a)
    expect(fila?.access_token).toBe('anterior')
  })
  it('vencido o con forma rara: ni se consulta', async () => {
    expect((await mandar(jwt(-1))).status).toBe(422)
    for (const malo of [undefined, 5, 'corto', `a b${'x'.repeat(30)}`]) expect((await mandar(malo)).status).toBe(400)
    expect(sunat).not.toHaveBeenCalled()
  })
})

it('el estado no muestra el token', async () => {
  const r = await (await GET()).json()
  expect(r).toMatchObject({ active: true })
  expect(JSON.stringify(r)).not.toContain('anterior')
})
it('vencido: lo dice sin consultar a SUNAT', async () => {
  fila = guardado(-1)
  await expect(sunatFetch('/a')).rejects.toThrow('no está conectado')
  expect(sunat).not.toHaveBeenCalled()
})
