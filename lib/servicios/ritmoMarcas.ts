// Última marca de cada servicio, guardada en el celular, para saber si el
// conductor está marcando varios hitos de corrido y preguntarle el motivo una
// sola vez por tanda.

import { SEGUNDOS_MARCA_SEGUIDA } from './marcas'

const CLAVE = 'paybox_ultimas_marcas'
const MAX_SERVICIOS = 20

interface Ultima { at: number; motivo?: string }

function leer(): Record<string, Ultima> {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/** Segundos desde la marca anterior del servicio, o null si es la primera. Si
 * el reloj del celular se atrasó entre medio tampoco se sabe. */
export function segundosDesdeAnterior(taskId: number, ahora = Date.now()): number | null {
  const u = leer()[taskId]
  if (!u) return null
  const s = Math.round((ahora - u.at) / 1000)
  return s >= 0 ? s : null
}

function esSeguida(taskId: number, ahora: number): boolean {
  const s = segundosDesdeAnterior(taskId, ahora)
  return s !== null && s <= SEGUNDOS_MARCA_SEGUIDA
}

/** Motivo que ya dio en esta tanda de marcas seguidas. */
export function motivoDeTanda(taskId: number, ahora = Date.now()): string | null {
  return esSeguida(taskId, ahora) ? leer()[taskId]?.motivo ?? null : null
}

/** ¿Hay que preguntarle por qué marca tan seguido? El cierre no cuenta: es
 * normal hacerlo apenas termina el último hito. */
export function debePedirMotivo(taskId: number, hitoKey: string, ahora = Date.now()): boolean {
  return hitoKey !== 'servicio_finalizado' && esSeguida(taskId, ahora) && !motivoDeTanda(taskId, ahora)
}

export function anotarMarca(taskId: number, motivo: string | null, ahora = Date.now()) {
  try {
    const todas = leer()
    todas[taskId] = motivo ? { at: ahora, motivo } : { at: ahora }
    const recientes = Object.entries(todas).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SERVICIOS)
    localStorage.setItem(CLAVE, JSON.stringify(Object.fromEntries(recientes)))
  } catch {
    // sin localStorage no se pregunta el motivo; la marca se guarda igual
  }
}
