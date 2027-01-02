// Pide el token de SUNAT con las credenciales de la empresa (SOL > Empresas >
// Credenciales de API SUNAT), para que nadie tenga que copiarlo a mano.

const ESPERA_TRAS_RECHAZO = 10 * 60_000

interface Credenciales { clientId: string; clientSecret: string; usuario: string; clave: string }

const VARIABLES = ['SUNAT_RUC', 'SUNAT_CLIENT_ID', 'SUNAT_CLIENT_SECRET', 'SUNAT_SOL_USER', 'SUNAT_SOL_PASSWORD'] as const

/** Nombres (nunca valores) de las variables que faltan en Netlify */
export const variablesFaltantes = (): string[] => VARIABLES.filter((v) => !process.env[v]?.trim())

function credenciales(): Credenciales | null {
  if (variablesFaltantes().length) return null
  const [SUNAT_RUC, SUNAT_CLIENT_ID, SUNAT_CLIENT_SECRET, SUNAT_SOL_USER, SUNAT_SOL_PASSWORD] = VARIABLES.map((v) => process.env[v]!)
  const usuario = SUNAT_SOL_USER.trim()
  return {
    clientId: SUNAT_CLIENT_ID.trim(),
    clientSecret: SUNAT_CLIENT_SECRET.trim(),
    // SUNAT espera RUC + usuario, todo junto
    usuario: usuario.startsWith(SUNAT_RUC.trim()) ? usuario : `${SUNAT_RUC.trim()}${usuario}`,
    clave: SUNAT_SOL_PASSWORD,
  }
}

/** ¿Están cargadas todas las credenciales? */
export const hayTokenAutomatico = () => credenciales() !== null

export interface TokenNuevo { value: string; expiresAt: number }

// Si SUNAT rechaza la clave no se insiste: varios intentos seguidos podrían bloquear al usuario SOL
let rechazo: { hasta: number; mensaje: string } | null = null
let enCurso: Promise<TokenNuevo> | null = null

async function pedir(c: Credenciales): Promise<TokenNuevo> {
  const res = await fetch(`https://api-seguridad.sunat.gob.pe/v1/clientessol/${encodeURIComponent(c.clientId)}/oauth2/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'password',
      scope: 'https://api-cpe.sunat.gob.pe',
      client_id: c.clientId,
      client_secret: c.clientSecret,
      username: c.usuario,
      password: c.clave,
    }).toString(),
    signal: AbortSignal.timeout(8000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    const detalle = data.error_description ?? data.error ?? data.message ?? ''
    const mensaje = `SUNAT no entregó el token (código ${res.status}${detalle ? `: ${detalle}` : ''}). Revisa las credenciales en Netlify.`
    if (res.status >= 400 && res.status < 500) rechazo = { hasta: Date.now() + ESPERA_TRAS_RECHAZO, mensaje }
    throw new Error(mensaje)
  }
  rechazo = null
  // Un minuto de margen para no usarlo justo cuando vence
  return { value: data.access_token, expiresAt: Date.now() + ((Number(data.expires_in) || 3600) - 60) * 1000 }
}

export async function pedirTokenSunat(): Promise<TokenNuevo> {
  const c = credenciales()
  if (!c) throw new Error(`Falta en Netlify: ${variablesFaltantes().join(', ')}.`)
  if (rechazo && Date.now() < rechazo.hasta) throw new Error(rechazo.mensaje)
  enCurso ??= pedir(c).finally(() => { enCurso = null })
  return enCurso
}
