import { createAdminClient } from '@/lib/supabase/admin'

const GRE_BASE = 'https://api-cpe.sunat.gob.pe'
const SOL_BASE = 'https://ww1.sunat.gob.pe'
const SINGLETON_ID = '00000000-0000-0000-0000-000000000001'
const BF_SINGLETON_ID = '00000000-0000-0000-0000-000000000002'

let cachedBFSession: { value: string; expiresAt: number } | null = null

export function clearBFSessionCache() { cachedBFSession = null }

const SIN_CONEXION = 'PayBox no está conectado a SUNAT. Abre la Consulta GRE en SUNAT SOL con la extensión de PayBox.'

/** Cuándo vence el token: lo dice él mismo (JWT); si no se puede leer, 55 min */
export function venceToken(token: string): number {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    if (Number.isFinite(exp)) return exp * 1000
  } catch { /* no es un JWT legible */ }
  return Date.now() + 55 * 60_000
}

export async function guardarTokenSunat(token: string): Promise<Date> {
  const vence = new Date(venceToken(token))
  const { error } = await createAdminClient().from('sunat_tokens').upsert({
    id: SINGLETON_ID,
    access_token: token,
    refresh_token: null,
    expires_at: vence.toISOString(),
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)
  return vence
}

// Sin copia en memoria: la extensión lo cambia en cualquier momento y cada
// instancia del servidor se quedaría con el suyo.
export async function getSunatToken(): Promise<string> {
  const { data, error } = await createAdminClient()
    .from('sunat_tokens')
    .select('access_token, expires_at')
    .eq('id', SINGLETON_ID)
    .single()
  if (error || !data?.access_token || Date.now() >= new Date(data.expires_at).getTime()) throw new Error(SIN_CONEXION)
  return data.access_token
}

/** Parámetros para listar las guías emitidas por la empresa */
export function parametrosLista(codCpe: string, desde: string, hasta: string, page = 1): URLSearchParams {
  return new URLSearchParams({
    numRucEmisor: process.env.SUNAT_RUC!, numRucReceptor: '', codCpe, numSerie: '', numCpe: '',
    fecEmisionIni: desde, fecEmisionFin: hasta, codEstado: '', codSubEstado: '', rangoHoras: '',
    page: String(page), per_page: '100', tipBusqueda: '2',
  })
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
  return sunatFetchCon(await getSunatToken(), endpoint, options)
}
