// Token automático de SUNAT: se renueva solo y no insiste con claves rechazadas.

import { beforeEach, describe, expect, it, vi } from 'vitest'

let fila: { access_token: string; expires_at: string } | null
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: fila, error: null }) }) }),
      upsert: async (f: typeof fila) => { fila = f; return { error: null } },
    }),
  }),
}))
vi.mock('@/lib/supabase/permisos', () => ({ exigirPersonal: async () => null }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const guardado = (access_token: string, min: number) => ({ access_token, expires_at: new Date(Date.now() + min * 60_000).toISOString() })
let pedidos: { url: string; auth: string | null; body: string }[]
let responder: (url: string, auth: string | null) => Response
const pedidosDeToken = () => pedidos.filter((p) => p.url.includes('/oauth2/token/'))

beforeEach(() => {
  vi.resetModules()
  pedidos = []
  for (const [k, v] of Object.entries({
    SUNAT_RUC: '20000000001', SUNAT_CLIENT_ID: 'cid', SUNAT_CLIENT_SECRET: 'sec', SUNAT_SOL_USER: 'CONSULTA', SUNAT_SOL_PASS: 'a&b',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, o: RequestInit = {}) => {
    const auth = new Headers(o.headers).get('Authorization')
    pedidos.push({ url, auth, body: String(o.body ?? '') })
    return responder(url, auth)
  })
})

describe('sunatFetch', () => {
  it('vencido: pide uno solo aunque haya varias consultas, y lo guarda', async () => {
    fila = guardado('viejo', -1)
    responder = (url) => url.includes('/oauth2/token/') ? json({ access_token: 'nuevo', expires_in: 3600 }) : json({})
    const { sunatFetch } = await import('@/lib/sunat/client')
    await Promise.all([sunatFetch('/a'), sunatFetch('/b')])
    expect(pedidosDeToken()).toHaveLength(1)
    expect(pedidosDeToken()[0].url).toContain('/v1/clientessol/cid/')
    expect(Object.fromEntries(new URLSearchParams(pedidosDeToken()[0].body)))
      .toMatchObject({ grant_type: 'password', username: '20000000001CONSULTA', password: 'a&b' })
    expect(pedidos.filter((p) => p.auth === 'Bearer nuevo')).toHaveLength(2)
    expect(fila?.access_token).toBe('nuevo')
  })
  it('si SUNAT rechaza el guardado, renueva y repite una vez', async () => {
    fila = guardado('viejo', 30)
    responder = (url, auth) => url.includes('/oauth2/token/') ? json({ access_token: 'nuevo' }) : json({}, auth === 'Bearer nuevo' ? 200 : 401)
    const { sunatFetch } = await import('@/lib/sunat/client')
    expect((await sunatFetch('/a')).status).toBe(200)
  })
  it('clave rechazada: no vuelve a intentar enseguida', async () => {
    fila = null
    responder = () => json({ error_description: 'clave incorrecta' }, 400)
    const { sunatFetch } = await import('@/lib/sunat/client')
    await expect(sunatFetch('/a')).rejects.toThrow('clave incorrecta')
    await expect(sunatFetch('/a')).rejects.toThrow('clave incorrecta')
    expect(pedidosDeToken()).toHaveLength(1)
  })
  it('401 (id o clave de API): cada intento es nuevo', async () => {
    fila = null
    responder = () => json({ error_description: 'cliente no autorizado' }, 401)
    const { sunatFetch } = await import('@/lib/sunat/client')
    await expect(sunatFetch('/a')).rejects.toThrow('SUNAT_CLIENT_SECRET')
    await expect(sunatFetch('/a')).rejects.toThrow('SUNAT_CLIENT_SECRET')
    expect(pedidosDeToken()).toHaveLength(2)
  })
  it('sin credenciales sigue usando el pegado', async () => {
    vi.stubEnv('SUNAT_SOL_PASS', '')
    fila = guardado('pegado', 30)
    responder = () => json({}, 401)
    const { sunatFetch } = await import('@/lib/sunat/client')
    expect((await sunatFetch('/a')).status).toBe(401)
    expect(pedidos).toHaveLength(1)
  })
})

describe('probar conexión', () => {
  it('dice qué variables faltan, sin mostrar valores', async () => {
    vi.stubEnv('SUNAT_SOL_USER', '')
    vi.stubEnv('SUNAT_SOL_PASS', ' ')
    fila = null
    const { GET } = await import('@/app/api/sunat/token/route')
    expect(await (await GET()).json()).toEqual({ active: false, automatico: false, faltan: ['SUNAT_SOL_USER', 'SUNAT_SOL_PASS'], marcaClave: null })
  })
  it('si la lista no acepta el token, lo dice y no pisa el guardado', async () => {
    fila = guardado('pegado', 30)
    responder = (url) => url.includes('/oauth2/token/') ? json({ access_token: 'nuevo' }) : json({}, 403)
    const { POST } = await import('@/app/api/sunat/probar/route')
    const r = await (await POST()).json()
    expect(r.pasos.map((p: { ok: boolean }) => p.ok)).toEqual([true, false])
    expect(fila?.access_token).toBe('pegado')
  })
  it('todo bien: lista y lee una guía', async () => {
    fila = null
    responder = (url) => url.includes('/oauth2/token/') ? json({ access_token: 'nuevo' })
      : url.includes('/descarga/xml') ? json({ xml: '' }) : json({ items: [{ numSerie: 'EG03', numCpe: 1 }] })
    const { POST } = await import('@/app/api/sunat/probar/route')
    expect(await (await POST()).json()).toMatchObject({ ok: true })
  })
})
