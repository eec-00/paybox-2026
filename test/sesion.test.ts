// El proxy reenvía las cookies de sesión para que Safari no las borre a los 7 días.

import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateSession } from '@/lib/supabase/middleware'
import { RUTA_RENOVAR_SESION } from '@/lib/supabase/cookiesSesion'

type Cookie = { name: string; value: string; options?: object }
let conSesion = true
let refresco: Cookie[] | null = null

vi.mock('@supabase/ssr', () => ({
  createServerClient: (_u: string, _k: string, o: { cookies: { setAll: (c: Cookie[]) => void } }) => ({
    auth: {
      getClaims: async () => {
        if (refresco) o.cookies.setAll(refresco)
        return conSesion ? { data: { claims: { sub: 'u1' } }, error: null } : { data: null, error: null }
      },
    },
  }),
}))

const HTML = { accept: 'text/html,application/xhtml+xml' }
const COOKIES = 'sb-abc-auth-token.0=uno; sb-abc-auth-token.1=dos; otra=x'

const pedir = (ruta: string, headers: Record<string, string>, method = 'GET') =>
  updateSession(new NextRequest(`https://paybox.test${ruta}`, { method, headers: { cookie: COOKIES, ...headers } }))

beforeEach(() => { conSesion = true; refresco = null })

describe('cookies de sesión', () => {
  it('al abrir una página reenvía solo las de sesión, duraderas y legibles por el navegador', async () => {
    const res = await pedir('/oficina/marcar?m=1', HTML)
    expect(res.cookies.getAll().map(c => [c.name, c.value])).toEqual([
      ['sb-abc-auth-token.0', 'uno'], ['sb-abc-auth-token.1', 'dos'],
    ])
    for (const c of res.cookies.getAll()) {
      expect(c.maxAge).toBe(60 * 60 * 24 * 400)
      expect(c.httpOnly).toBeFalsy()
    }
  })

  it('las reenvía cuando el navegador avisa que refrescó', async () => {
    expect((await pedir(RUTA_RENOVAR_SESION, { accept: '*/*' }, 'POST')).cookies.getAll()).toHaveLength(2)
  })

  it('no las reenvía en las demás peticiones', async () => {
    expect((await pedir('/api/oficina/estado', { accept: '*/*' })).cookies.getAll()).toHaveLength(0)
  })

  it('si Supabase acaba de refrescar, no pisa las nuevas con las anteriores', async () => {
    refresco = [{ name: 'sb-abc-auth-token.0', value: 'nuevo', options: {} }]
    const res = await pedir('/dashboard', HTML)
    expect(res.cookies.getAll().map(c => c.value)).toEqual(['nuevo'])
  })

  it('sin sesión válida manda al login y no reenvía nada', async () => {
    conSesion = false
    const res = await pedir('/oficina/marcar?m=1', HTML)
    expect(res.headers.get('location')).toContain('/login?next=')
    expect(res.cookies.getAll()).toHaveLength(0)
  })
})
