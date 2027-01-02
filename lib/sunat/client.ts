import { createAdminClient } from '@/lib/supabase/admin'
import { hayTokenAutomatico, pedirTokenSunat, type TokenNuevo } from './tokenAutomatico'

const GRE_BASE = 'https://api-cpe.sunat.gob.pe'
const SOL_BASE = 'https://ww1.sunat.gob.pe'
const SINGLETON_ID = '00000000-0000-0000-0000-000000000001'
const BF_SINGLETON_ID = '00000000-0000-0000-0000-000000000002'

let cachedToken: { value: string; expiresAt: number } | null = null
let cachedBFSession: { value: string; expiresAt: number } | null = null

export function clearBFSessionCache() { cachedBFSession = null }

export function clearSunatTokenCache() { cachedToken = null }

export async function guardarTokenSunat(token: TokenNuevo): Promise<void> {
  const { error } = await createAdminClient().from('sunat_tokens').upsert({
    id: SINGLETON_ID,
    access_token: token.value,
    refresh_token: null,
    expires_at: new Date(token.expiresAt).toISOString(),
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)
  cachedToken = token
}

/** Token vigente: el guardado y, si venció, uno nuevo con las credenciales de
 * la empresa. `rechazado` es el que SUNAT acaba de negar: no se vuelve a usar. */
export async function getSunatToken(rechazado?: string): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt && cachedToken.value !== rechazado) {
    return cachedToken.value
  }

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('sunat_tokens')
    .select('access_token, expires_at')
    .eq('id', SINGLETON_ID)
    .single()

  const expiresAt = data ? new Date(data.expires_at).getTime() : 0
  if (!error && data?.access_token && Date.now() < expiresAt && data.access_token !== rechazado) {
    cachedToken = { value: data.access_token, expiresAt }
    return data.access_token
  }

  if (!hayTokenAutomatico()) {
    throw new Error('El token de SUNAT venció y faltan las credenciales para renovarlo solo.')
  }
  const nuevo = await pedirTokenSunat()
  await guardarTokenSunat(nuevo)
  return nuevo.value
}

export async function getBFSession(): Promise<string> {
  if (cachedBFSession && Date.now() < cachedBFSession.expiresAt) {
    return cachedBFSession.value
  }

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('sunat_tokens')
    .select('access_token, expires_at')
    .eq('id', BF_SINGLETON_ID)
    .single()

  if (error || !data?.access_token) {
    throw new Error('Sesión SUNAT BF no configurada. Ve a /sunat/grebf y pega el valor de la cookie ITCONSULTACBFSESSION.')
  }

  const expiresAt = new Date(data.expires_at).getTime()
  if (Date.now() >= expiresAt) {
    throw new Error('Sesión SUNAT BF expirada. Vuelve a pegar la cookie ITCONSULTACBFSESSION.')
  }

  cachedBFSession = { value: data.access_token, expiresAt }
  return data.access_token
}

export async function sunatSolBFFetch(path: string, body: URLSearchParams): Promise<Response> {
  const cookieString = await getBFSession()
  console.log('[sunatSolBFFetch] cookie preview:', cookieString.slice(0, 80))
  return fetch(`${SOL_BASE}${path}`, {
    method: 'POST',
    headers: {
      Cookie: cookieString,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: '*/*',
      'Accept-Language': 'es-PE,es;q=0.9',
      Origin: SOL_BASE,
      Referer: `${SOL_BASE}/cl-at-itconsultacbf/consultagre.do`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
    },
    body: body.toString(),
  })
}

/** Consulta a SUNAT con un token dado */
export function sunatFetchCon(token: string, endpoint: string, options: RequestInit = {}): Promise<Response> {
  return fetch(`${GRE_BASE}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
      'Accept-Encoding': 'gzip, deflate, br',
      'Accept-Language': 'es-PE,es;q=0.9',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
      Origin: 'https://e-factura.sunat.gob.pe',
      Referer: 'https://e-factura.sunat.gob.pe/',
      ...(options.headers ?? {}),
    },
  })
}

export async function sunatFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  const token = await getSunatToken()
  const res = await sunatFetchCon(token, endpoint, options)
  if ((res.status !== 401 && res.status !== 403) || !hayTokenAutomatico()) return res
  // Lo rechazó: puede haber vencido antes de tiempo. Se intenta una vez con otro.
  return sunatFetchCon(await getSunatToken(token), endpoint, options)
}
