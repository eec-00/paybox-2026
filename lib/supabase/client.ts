import { createBrowserClient } from '@supabase/ssr'
import { RUTA_RENOVAR_SESION } from './cookiesSesion'

let escuchandoRefresco = false

export function createClient() {
  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: true,
        persistSession: true,
        autoRefreshToken: true,
      },
      // PWA fix: sin maxAge las cookies son "session cookies" y se borran
      // al cerrar la PWA en iOS Safari y Android Chrome.
      cookieOptions: {
        maxAge: 60 * 60 * 24 * 400, // 400 días (máximo permitido por los browsers)
        sameSite: 'lax',
      },
    }
  )

  // Al refrescar, el navegador reescribe las cookies con JavaScript y Safari
  // las borraría a los 7 días sin uso: se le pide al servidor que las reenvíe.
  if (typeof window !== 'undefined' && !escuchandoRefresco) {
    escuchandoRefresco = true
    supabase.auth.onAuthStateChange((evento) => {
      if (evento === 'TOKEN_REFRESHED') {
        fetch(RUTA_RENOVAR_SESION, { method: 'POST' }).catch(() => {})
      }
    })
  }

  return supabase
}
