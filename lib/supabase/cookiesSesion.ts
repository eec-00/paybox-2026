import type { NextRequest } from 'next/server'

// Ruta a la que avisa el navegador cuando refresca la sesión con JavaScript,
// para que el servidor vuelva a emitir las cookies.
export const RUTA_RENOVAR_SESION = '/api/sesion/renovar'

// Sin httpOnly: el cliente de Supabase del navegador necesita leerlas.
export const OPCIONES_COOKIE_SESION = {
  path: '/',
  sameSite: 'lax',
  httpOnly: false,
  maxAge: 60 * 60 * 24 * 400, // 400 días (máximo permitido por los browsers)
} as const

// Supabase parte la sesión en trozos (.0, .1, …) cuando no entra en una cookie.
const COOKIE_SESION = /^sb-[a-z0-9]+-auth-token(\.\d+)?$/

export function cookiesDeSesion<T extends { name: string }>(cookies: T[]): T[] {
  return cookies.filter(({ name }) => COOKIE_SESION.test(name))
}

/**
 * Solo al abrir una página o cuando el navegador avisa que refrescó. En el
 * resto de peticiones, que van en paralelo, una respuesta lenta podría pisar
 * una sesión recién refrescada con la anterior.
 */
export function debeRenovarCookies(request: NextRequest): boolean {
  if (request.nextUrl.pathname === RUTA_RENOVAR_SESION) return true
  return request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html')
}
