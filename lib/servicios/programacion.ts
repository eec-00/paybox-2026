// ============================================================================
// Programación semanal: reglas compartidas por la pantalla y el servidor.
// Salen del AppScript de la hoja REG_OP (odoo.gs, conductores.gs), para que un
// servicio enviado desde PayBox quede en Odoo igual que uno enviado desde ahí.
// ============================================================================

import { fechaUTC, sumarDias } from '@/lib/fechas'

export const CAMPOS = [
  'placa', 'placa_carreta', 'cliente', 'sub_cliente', 'tipo_servicio', 'tipo_carga', 'hora_cita', 'referencia',
  'tamanio', 'agencia', 'almacen_retiro', 'destino', 'zona', 'contenedor', 'detalle_devolucion', 'conductor', 'observacion',
] as const
export type Campo = (typeof CAMPOS)[number]
export type Valores = Record<Campo, string | null>

export type EnvioEstado = 'pendiente' | 'enviando' | 'enviado' | 'error'
export interface FilaProgramacion extends Valores {
  id: number
  fecha: string
  orden: number
  codigo: string | null
  odoo_order_id: number | null
  odoo_task_id: number | null
  envio_estado: EnvioEstado
  envio_error: string | null
  envio_inicio: string | null
  updated_at: string
}
export interface Camion { placa: string; conductor: string | null }

export const NO_LABORABLE = 'NO LABORABLE'
export const TIPOS_SERVICIO = ['IMPORTACION', 'EXPORTACION', 'TRASLADO', 'DESPACHO']
export const TIPOS_CARGA = ['GENERAL', 'IMO', 'IQBF']
export const TAMANIOS = ['20', '40', 'ITK', 'CARGA SUELTA']

/** Notas de la oficina: no van a Odoo, así que se editan aunque ya se haya enviado. */
export const CAMPOS_LIBRES: ReadonlySet<Campo> = new Set(['sub_cliente', 'zona', 'detalle_devolucion', 'observacion'])

export const MAX_TEXTO = 1000
export const MAX_CAMBIOS = 400
/** Pasado este tiempo, un envío «en curso» se da por cortado y se puede retomar. */
export const ENVIO_CORTADO_MS = 2 * 60_000

// ─── Texto ───────────────────────────────────────────────────────────────────

/** Mayúsculas, sin tildes ni espacios de más: para comparar. */
export const normalizar = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim().replace(/\s+/g, ' ')

export const normalizarPlaca = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[\s-]/g, '')

/** Cómo se guarda lo escrito en una celda. Vacío = null. */
export function limpiarValor(campo: Campo, valor: unknown): string | null {
  const t = String(valor ?? '').trim().slice(0, MAX_TEXTO)
  if (!t) return null
  if (campo === 'placa' || campo === 'placa_carreta') return normalizarPlaca(t) || null
  if (campo === 'tipo_servicio' || campo === 'tipo_carga' || campo === 'tamanio') return normalizar(t)
  if (campo === 'hora_cita') {
    // La hoja muestra las horas como 8:00; al copiar pueden venir con segundos
    const m = t.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
    return m && horaDecimal(`${m[1]}:${m[2]}`) !== null ? `${Number(m[1])}:${m[2]}` : t
  }
  return t
}

/** "8:30" → 8.5. Null si no es una hora ("RETIRO", "PRECARGA"…): no va a Odoo. */
export function horaDecimal(texto: string | null): number | null {
  const m = texto?.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return Number(m[1]) + Number(m[2]) / 60
}

// ─── Semana ──────────────────────────────────────────────────────────────────

/** Lunes de la semana de una fecha YYYY-MM-DD. */
export const lunesDe = (fecha: string) => sumarDias(fecha, -((fechaUTC(fecha).getUTCDay() + 6) % 7))
export const diasDeSemana = (lunes: string) => Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i))

// ─── Qué falta ───────────────────────────────────────────────────────────────

const OBLIGATORIOS: [Campo, string][] = [
  ['placa', 'PLACA'], ['cliente', 'CLIENTE'], ['tipo_servicio', 'TIPO DE SERVICIO'], ['tipo_carga', 'TIPO DE CARGA'],
  ['tamanio', 'TAMAÑO'], ['almacen_retiro', 'ALMACEN DE RETIRO'], ['destino', 'DESTINO'], ['conductor', 'CONDUCTOR'],
]
// Placa y conductor no cuentan: se llenan solos al crear la semana
const DE_OPERACION: Campo[] = ['cliente', 'tipo_servicio', 'tipo_carga', 'tamanio', 'almacen_retiro', 'destino']

export type Situacion =
  | { tipo: 'vacia' | 'no_laborable' | 'enviada' | 'enviando' | 'lista' }
  /** `campos`: celdas por corregir */
  | { tipo: 'incompleta'; campos: Campo[]; mensaje: string }

export function envioCortado(f: Pick<FilaProgramacion, 'envio_estado' | 'envio_inicio'>, ahora: number): boolean {
  return f.envio_estado === 'enviando' && (!f.envio_inicio || ahora - new Date(f.envio_inicio).getTime() > ENVIO_CORTADO_MS)
}

/** Ya existe en Odoo (o está yéndose): solo se tocan las notas de la oficina. */
export const estaBloqueada = (f: Pick<FilaProgramacion, 'codigo' | 'odoo_order_id' | 'envio_estado'>) =>
  !!f.codigo || !!f.odoo_order_id || f.envio_estado === 'enviado' || f.envio_estado === 'enviando'

export function situacion(f: FilaProgramacion, ahora = Date.now()): Situacion {
  if (f.envio_estado === 'enviado') return { tipo: 'enviada' }
  if (f.envio_estado === 'enviando' && !envioCortado(f, ahora)) return { tipo: 'enviando' }
  if (normalizar(f.cliente) === NO_LABORABLE) return { tipo: 'no_laborable' }
  if (DE_OPERACION.every((c) => !f[c])) return { tipo: 'vacia' }
  const faltan = OBLIGATORIOS.filter(([c]) => !f[c])
  if (faltan.length) return { tipo: 'incompleta', campos: faltan.map(([c]) => c), mensaje: `Falta: ${faltan.map(([, n]) => n).join(', ')}` }
  const c = clasificar(f)
  if ('error' in c) return { tipo: 'incompleta', campos: c.campos, mensaje: c.error }
  return { tipo: 'lista' }
}

// ─── Valores de Odoo ─────────────────────────────────────────────────────────

const MAP_SERVICIO: Record<string, string> = {
  IMPORTACION: 'Importación', EXPORTACION: 'Exportación', TRASLADO: 'Traslado Interno', 'TRASLADO INTERNO': 'Traslado Interno', DESPACHO: 'Despacho',
}
const MAP_MODALIDAD: Record<string, string> = { '20': 'Contenedor 20', '40': 'Contenedor 40', ITK: 'Isotanque', 'CARGA SUELTA': 'Carga Suelta' }
const MAP_CARGA: Record<string, string> = { GENERAL: 'General', IMO: 'IMO', IQBF: 'IQBF' }

/** Casillas de flujo en project.task: siempre una sola en true. */
export const CAMPOS_FLUJO = {
  importacion: 'x_studio_es_import',
  exportacion: 'x_studio_es_export',
  traslado: 'x_studio_es_itk', // se llama «itk», pero es «Es Traslado Interno»
  despacho: 'x_studio_es_despacho',
  isotanque_lleno: 'x_studio_es_isotanque_lleno',
  isotanque_vacio: 'x_studio_es_isotanque_vacio',
} as const
export type Flujo = keyof typeof CAMPOS_FLUJO

export interface Clasificacion { tipoServicio: string; modalidad: string; tipoCarga: string; flujo: Flujo }

export function clasificar(f: Pick<Valores, 'tipo_servicio' | 'tipo_carga' | 'tamanio'>): Clasificacion | { error: string; campos: Campo[] } {
  const tipoServicio = MAP_SERVICIO[normalizar(f.tipo_servicio)]
  if (!tipoServicio) return { error: `Tipo de servicio desconocido: «${f.tipo_servicio}»`, campos: ['tipo_servicio'] }
  const modalidad = MAP_MODALIDAD[normalizar(f.tamanio)]
  if (!modalidad) return { error: `Tamaño desconocido: «${f.tamanio}». Usa 20, 40, ITK o CARGA SUELTA`, campos: ['tamanio'] }
  const tipoCarga = MAP_CARGA[normalizar(f.tipo_carga)]
  if (!tipoCarga) return { error: `Tipo de carga desconocido: «${f.tipo_carga}». Usa GENERAL, IMO o IQBF`, campos: ['tipo_carga'] }

  const listo = (flujo: Flujo) => ({ tipoServicio, modalidad, tipoCarga, flujo })
  if (tipoServicio === 'Despacho') return listo('despacho')
  if (tipoServicio === 'Traslado Interno') return listo('traslado')
  if (modalidad === 'Isotanque') {
    if (tipoServicio === 'Importación' && tipoCarga === 'IMO') return listo('isotanque_lleno')
    if (tipoServicio === 'Exportación' && tipoCarga === 'General') return listo('isotanque_vacio')
  } else if (modalidad !== 'Carga Suelta') {
    return listo(tipoServicio === 'Importación' ? 'importacion' : 'exportacion')
  }
  return { error: `Combinación no válida: ${tipoServicio} + ${modalidad} + ${tipoCarga}`, campos: ['tipo_servicio', 'tipo_carga', 'tamanio'] }
}

// ─── Zona del destino ────────────────────────────────────────────────────────

// Hoja MASTER_DISTRITOS_ZONAS. 0 = Provincia.
const ZONA_POR_DISTRITO: Record<string, number> = Object.fromEntries(Object.entries({
  0: ['Huarochirí', 'Punta Hermosa'],
  1: ['Bellavista', 'Callao', 'Carmen de la Legua Reynoso', 'La Perla', 'La Punta'],
  2: ['Breña', 'Lima', 'San Miguel'],
  3: ['Comas', 'Independencia', 'Jesús María', 'La Victoria', 'Lince', 'Los Olivos', 'Magdalena', 'Miraflores', 'Pueblo Libre',
    'Puente Piedra', 'Rímac', 'San Borja', 'San Isidro', 'San Martín de Porres', 'Surquillo', 'Ventanilla'],
  4: ['Ate', 'Barranco', 'El Agustino', 'San Juan de Lurigancho', 'San Luis', 'Santa Anita', 'Santiago de Surco', 'Surco'],
  5: ['Ancón', 'La Molina', 'San Juan de Miraflores', 'Santa Rosa'],
  6: ['Chorrillos', 'Huachipa', 'Santa Clara', 'Villa María del Triunfo', 'Villa el Salvador'],
  7: ['Chaclacayo', 'Huaycán', 'Lurín', 'Pachacamac', 'Ñaña'],
}).flatMap(([zona, distritos]) => distritos.map((d) => [normalizar(d), Number(zona)])))

/** Zona como se llama en Odoo. Distrito que no está en la lista = Provincia;
 * sin distrito = null (hay que ponerlo en Odoo antes de enviar). */
export function zonaDeDistrito(distrito: string | null): string | null {
  if (!normalizar(distrito)) return null
  const n = ZONA_POR_DISTRITO[normalizar(distrito)] ?? 0
  return n === 0 ? 'Provincia' : `Zona ${n}`
}

// ─── Color ───────────────────────────────────────────────────────────────────

export const COLOR_VALIDO = /^#[0-9a-f]{6}$/
