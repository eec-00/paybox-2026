const estadoEl = document.getElementById('estado')
const boton = document.getElementById('reintentar')
const hora = (t) => new Date(t).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })

async function pintar() {
  const { estado, token, resuelto } = await chrome.storage.session.get(['estado', 'token', 'resuelto'])
  const vigente = estado?.ok && Date.parse(estado.vence) > Date.now()
  estadoEl.className = vigente ? 'ok' : estado && !estado.ok ? 'mal' : ''
  estadoEl.textContent = vigente ? `Conectado hasta las ${hora(estado.vence)}`
    : estado?.ok ? 'La conexión venció. Abre otra vez la Consulta GRE.'
    : estado ? estado.texto
    : 'Entra a SUNAT SOL y abre la Consulta GRE. La conexión se hace sola.'
  boton.hidden = !token || resuelto
}

boton.addEventListener('click', async () => {
  boton.disabled = true
  await chrome.runtime.sendMessage('reintentar')
  boton.disabled = false
})
chrome.storage.onChanged.addListener(pintar)
pintar()
