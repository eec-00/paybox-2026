// ============================================================================
// Control de las marcas del conductor (tabla conductor_marcas): qué marcas
// conviene revisar y por qué. Nada de esto bloquea al conductor: solo avisa a
// la oficina.
// ============================================================================

import { detectTipoServicio, type TaskTypeFlags } from './hitos'

export interface Marca {
  id: string
  conductor_id: string
  servicio_id: number
  servicio_nombre: string | null
  accion: 'marca' | 'salto' | 'modalidad' | 'cierre'
  estado: 'ok' | 'rechazada'
  error: string | null
  step_index: number | null
  hito_key: string | null
  hito_label: string | null
  valor: number | null
  capturado_at: string
  recibido_at: string
  lat: number | null
  lng: number | null
  accuracy: number | null
  sin_gps: boolean
  lugar_esperado: string | null
  segundos_desde_anterior: number | null
  motivo: string | null
}

export const COLUMNAS_MARCA =
  'id, conductor_id, servicio_id, servicio_nombre, accion, estado, error, step_index, hito_key, hito_label, valor, ' +
  'capturado_at, recibido_at, lat, lng, accuracy, sin_gps, lugar_esperado, segundos_desde_anterior, motivo'

/** Un punto con su radio: almacén (lugares_servicio) o cochera (asistencia_ubicaciones). */
export interface Zona { nombre: string; lat: number; lng: number; radio_metros: number }

// ─── Marcas seguidas ─────────────────────────────────────────────────────────

/** Dos hitos del mismo servicio con esta diferencia o menos se consideran
 * marcados de corrido: se le pregunta el motivo al conductor. */
export const SEGUNDOS_MARCA_SEGUIDA = 60

export const MOTIVOS_SEGUIDA = [
  'Lo hice antes y lo marco ahora',
  'No tenía señal o batería',
  'Pasó así de seguido',
]
export const MOTIVOS_SALTO = [
  'No aplica en este servicio',
  'Me olvidé de marcarlo a tiempo',
  'No me dejaron tomar la foto',
]

// ─── Lugar esperado ──────────────────────────────────────────────────────────

type CampoAlmacen = 'x_studio_almacen_de_retiro' | 'x_studio_almacen_de_destino' | 'x_studio_almacen_de_devolucion'

const RETIRO = new Set([
  'llegada_cola_retiro', 'ingreso_almacen_retiro', 'llegada_punto_carga', 'ingreso_punto_carga',
  'llegada_punto_a', 'ingreso_punto_a', 'inicio_operacion_a', 'fin_operacion_a',
  'llegada_retiro', 'ingreso_retiro', 'retiro_enganche', 'retiro_vacio', 'en_cola_ingreso', 'llegue_almacen',
])
const DESTINO = new Set([
  'llegada_terminal_destino', 'ingreso_terminal_destino', 'entrega_contenedor_lleno',
  'llegada_destino', 'ingreso_destino', 'inicio_descarga', 'fin_descarga',
  'llegada_punto_b', 'ingreso_punto_b', 'inicio_operacion_b', 'fin_operacion_b',
  'inicio_descarga_entrega', 'fin_descarga_entrega', 'entrega_vacio',
])
const DEVOLUCION = new Set(['llegada_devolucion', 'ingreso_devolucion', 'contenedor_devuelto'])
// En el local del cliente. En importación es el almacén de destino; en
// exportación el destino es el terminal y Odoo no dice dónde queda la planta.
const CLIENTE = new Set(['llegada_cliente', 'ingreso_cliente', 'inicio_cd', 'fin_cd'])

/** Hitos que se marcan dentro de un almacén o del cliente. Las salidas no
 * entran: es normal marcarlas ya en camino. */
export function esHitoDeAlmacen(hitoKey: string): boolean {
  return RETIRO.has(hitoKey) || DESTINO.has(hitoKey) || DEVOLUCION.has(hitoKey) || CLIENTE.has(hitoKey)
    || hitoKey === 'inicio_carga' || hitoKey === 'fin_carga'
}

/** Llegadas a un almacén, al cliente o a la cochera: donde el mapa sirve para
 * comprobar que el conductor estuvo ahí. */
export const esLlegada = (hitoKey: string): boolean => /^lleg(ada|ue)_/.test(hitoKey)

function campoAlmacen(tipo: ReturnType<typeof detectTipoServicio>, hitoKey: string): CampoAlmacen | null {
  if (DEVOLUCION.has(hitoKey)) return 'x_studio_almacen_de_devolucion'
  if (hitoKey === 'inicio_carga' || hitoKey === 'fin_carga') {
    return tipo === 'despacho' ? 'x_studio_almacen_de_retiro' : null
  }
  if (RETIRO.has(hitoKey)) return 'x_studio_almacen_de_retiro'
  if (CLIENTE.has(hitoKey)) return tipo === 'importacion' ? 'x_studio_almacen_de_destino' : null
  if (DESTINO.has(hitoKey)) return 'x_studio_almacen_de_destino'
  return null
}

/** Nombre del almacén donde debería estar el conductor al marcar ese hito. */
export function lugarEsperado(task: TaskTypeFlags, hitoKey: string): string | null {
  const campo = campoAlmacen(detectTipoServicio(task), hitoKey)
  if (!campo) return null
  const valor = (task as Record<string, unknown>)[campo]
  return Array.isArray(valor) && typeof valor[1] === 'string' && valor[1].trim() ? valor[1].trim() : null
}

export function distanciaMetros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function textoDistancia(metros: number): string {
  return metros < 1000 ? `${Math.round(metros)} m` : `${(metros / 1000).toFixed(1)} km`
}

export interface PuntoMarca { lat: number; lng: number; accuracy?: number | null }

/** Aviso si la marca se hizo fuera de lugar, o null si está bien o no se sabe.
 * Se descuenta la imprecisión del GPS para no acusar por un punto borroso. */
export function avisoLejos(
  punto: PuntoMarca, hitoKey: string, esperado: string | null, lugares: Zona[], cocheras: Zona[],
): string | null {
  if (!esHitoDeAlmacen(hitoKey)) return null
  const margen = Math.max(0, punto.accuracy ?? 0)
  const lugar = esperado ? lugares.find(l => l.nombre === esperado) : undefined
  if (lugar) {
    const d = distanciaMetros(punto, lugar)
    return d - margen > lugar.radio_metros ? `A ${textoDistancia(d)} de ${lugar.nombre}` : null
  }
  // Sin ubicación del almacén: al menos no debería estar en la cochera
  const cochera = cocheras.find(c => distanciaMetros(punto, c) <= c.radio_metros)
  return cochera ? `Marcado en ${cochera.nombre}` : null
}

// ─── Qué revisar ─────────────────────────────────────────────────────────────

export type TipoAviso = 'rechazada' | 'lejos' | 'seguida' | 'salto' | 'sin_gps'
export interface Aviso { tipo: TipoAviso; texto: string }

export const AVISOS: Record<TipoAviso, { label: string; clase: string }> = {
  rechazada: { label: 'No se guardó', clase: 'bg-red-100 text-red-700' },
  lejos: { label: 'Lejos del lugar', clase: 'bg-orange-100 text-orange-800' },
  seguida: { label: 'Marcas seguidas', clase: 'bg-amber-100 text-amber-800' },
  salto: { label: 'Saltado', clase: 'bg-purple-100 text-purple-700' },
  sin_gps: { label: 'Sin GPS', clase: 'bg-gray-100 text-gray-700' },
}

/** El error guardado viene con el código HTTP: "403 Este servicio…". */
export function textoRechazo(error: string | null): string {
  if (error?.startsWith('403')) return 'El servicio ya no estaba asignado a este conductor'
  return error?.replace(/^\d{3}\s+/, '') || 'El servidor no la aceptó'
}

export function avisosDeMarca(m: Marca, esperado: string | null, lugares: Zona[], cocheras: Zona[]): Aviso[] {
  const avisos: Aviso[] = []
  if (m.estado === 'rechazada') avisos.push({ tipo: 'rechazada', texto: textoRechazo(m.error) })
  if (m.accion === 'salto') avisos.push({ tipo: 'salto', texto: m.motivo || 'Sin motivo' })
  if (m.accion !== 'marca') return avisos

  if (m.lat !== null && m.lng !== null && m.hito_key) {
    const lejos = avisoLejos({ lat: m.lat, lng: m.lng, accuracy: m.accuracy }, m.hito_key, esperado, lugares, cocheras)
    if (lejos) avisos.push({ tipo: 'lejos', texto: lejos })
  }
  const s = m.segundos_desde_anterior
  if (s !== null && s <= SEGUNDOS_MARCA_SEGUIDA && m.hito_key !== 'servicio_finalizado') {
    avisos.push({ tipo: 'seguida', texto: `A ${s} s de la marca anterior${m.motivo ? `: ${m.motivo}` : ''}` })
  }
  if (m.sin_gps) avisos.push({ tipo: 'sin_gps', texto: 'El celular no dio la ubicación' })
  return avisos
}

/** Demora en subir, solo si vale la pena mostrarla (más de 2 minutos). */
export function demoraSubida(m: Pick<Marca, 'capturado_at' | 'recibido_at'>): string | null {
  const min = Math.round((Date.parse(m.recibido_at) - Date.parse(m.capturado_at)) / 60000)
  if (!(min > 2)) return null
  if (min < 60) return `${min} min después`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h} h ${min % 60} min después` : `${Math.floor(h / 24)} días después`
}

/** ¿El error es porque todavía no se corrió el SQL de esta función? */
export function faltaSql(error: { code?: string } | null | undefined): boolean {
  return !!error?.code && ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code)
}
