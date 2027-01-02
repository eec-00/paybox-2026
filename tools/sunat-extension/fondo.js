// Cuando la Consulta GRE de SUNAT SOL pide guías, toma el token de esa
// petición y se lo pasa a PayBox con la sesión que la persona ya tiene
// abierta. Solo mira api-cpe.sunat.gob.pe, nunca la clave SOL, y el token
// queda en memoria: se borra al cerrar Chrome.

const PAYBOX = 'https://paybox.eemersonsac.com'
const ESPERA_ERROR = 30_000

let enviando = false

async function mostrar(estado) {
  await chrome.storage.session.set({ estado: { ...estado, hora: Date.now() } })
  await chrome.action.setBadgeText({ text: estado.ok ? 'OK' : '!' })
  await chrome.action.setBadgeBackgroundColor({ color: estado.ok ? '#15803d' : '#b91c1c' })
}

async function enviar(token) {
  if (enviando) return
  enviando = true
  try {
    await chrome.storage.session.set({ token, resuelto: false, intento: Date.now() })
    const res = await fetch(`${PAYBOX}/api/sunat/token`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    const datos = await res.json().catch(() => ({}))
    if (res.ok && datos.ok) {
      await chrome.storage.session.set({ resuelto: true })
      await mostrar({ ok: true, vence: datos.expires_at })
    } else if (res.status === 422) {
      // Es de otra pantalla de SOL: no sirve y no se insiste. Si ya había
      // conexión, sigue valiendo.
      await chrome.storage.session.set({ resuelto: true })
      const { estado } = await chrome.storage.session.get('estado')
      if (!estado?.ok || Date.parse(estado.vence) < Date.now()) {
        await mostrar({ ok: false, texto: 'Esta pantalla de SUNAT no sirve para conectar. Abre la Consulta GRE.' })
      }
    } else if (res.status === 401) {
      await mostrar({ ok: false, texto: 'Inicia sesión en PayBox en este Chrome y toca «Reintentar».' })
    } else {
      await mostrar({ ok: false, texto: datos.error || `PayBox respondió con error (${res.status}).` })
    }
  } catch {
    await mostrar({ ok: false, texto: 'No se pudo llegar a PayBox. Revisa tu internet y toca «Reintentar».' })
  } finally {
    enviando = false
  }
}

async function visto(token) {
  const previo = await chrome.storage.session.get(['token', 'resuelto', 'intento'])
  if (previo.token === token && (previo.resuelto || Date.now() - previo.intento < ESPERA_ERROR)) return
  await enviar(token)
}

chrome.webRequest.onBeforeSendHeaders.addListener(
  (pedido) => {
    const valor = pedido.requestHeaders?.find((h) => h.name.toLowerCase() === 'authorization')?.value
    const token = valor?.match(/^Bearer\s+(.+)$/i)?.[1]
    if (token) visto(token)
  },
  { urls: ['https://api-cpe.sunat.gob.pe/*'] },
  ['requestHeaders', 'extraHeaders'],
)

chrome.runtime.onMessage.addListener((mensaje, _de, responder) => {
  if (mensaje !== 'reintentar') return
  chrome.storage.session.get('token').then(async ({ token }) => {
    if (token) await enviar(token)
    responder()
  })
  return true
})
