// Control de guías físicas: las que vuelven a oficina con el sello del cliente.

export const ESTADOS_GUIA = {
  pendiente: { label: 'Pendiente', ayuda: 'Aún no llega a oficina', clase: 'bg-warning-soft text-warning-ink border-warning/30' },
  en_oficina: { label: 'En oficina', ayuda: 'Ya llegó a oficina', clase: 'bg-info-soft text-info-ink border-info/30' },
  separada: { label: 'Separada para facturar', ayuda: 'Ya se entregó a facturación', clase: 'bg-success-soft text-success-ink border-success/30' },
  sin_guia: { label: 'Sin guía / Otro', ayuda: 'El servicio no lleva guía', clase: 'bg-muted text-muted-foreground border-border' },
} as const

export type EstadoGuia = keyof typeof ESTADOS_GUIA
export const ESTADOS_GUIA_KEYS = Object.keys(ESTADOS_GUIA) as EstadoGuia[]

export function esEstadoGuia(v: unknown): v is EstadoGuia {
  return typeof v === 'string' && Object.hasOwn(ESTADOS_GUIA, v)
}

export interface GuiaServicio {
  servicio_id: number
  estado: EstadoGuia
  guia_manual: boolean
  remitente: string[]
  transportista: string[]
  nota: string | null
  updated_at: string
  updated_by: string | null
}

export const COLUMNAS_GUIA = 'servicio_id, estado, guia_manual, remitente, transportista, nota, updated_at, updated_by'

interface TareaGuia {
  id: number
  stage_id?: [number, string] | false
  parent_id?: [number, string] | false
}

/** Estado de la guía de un servicio. Sin registro está pendiente, salvo las
 * subtareas (devolución/retiro de vacío) y los cancelados: esos no se esperan
 * hasta que alguien los registre, para no inflar la lista de pendientes. */
export function estadoGuiaDe(t: TareaGuia, guias: Map<number, GuiaServicio>): EstadoGuia | null {
  const guia = guias.get(t.id)
  if (guia) return guia.estado
  if (t.parent_id) return null
  if (t.stage_id && t.stage_id[1].toLowerCase().includes('cancel')) return null
  return 'pendiente'
}

export const MAX_GUIAS = 20
const NUMERO_VALIDO = /^[A-Z0-9][A-Z0-9-]{0,24}$/

/** "eg03-8686, EG03 - 8687" → ["EG03-8686", "EG03-8687"], sin repetidos. */
export function leerNumeros(texto: string): string[] {
  const partes = texto.toUpperCase().replace(/\s*-\s*/g, '-').split(/[\s,;/]+/).filter(Boolean)
  return [...new Set(partes)]
}

export function numeroInvalido(numeros: string[]): string | null {
  return numeros.find((n) => !NUMERO_VALIDO.test(n)) ?? null
}

/** Serie-correlativo a partir del nombre del PDF adjunto en Odoo:
 * "20523380347-31-EG03-8686.pdf", "GRE_TRANSPORTISTA_20523380347-G010-3198.pdf",
 * "V001-9325.pdf". Null si el nombre no lo trae. */
export function numeroDeArchivo(filename: unknown): string | null {
  if (typeof filename !== 'string') return null
  const m = filename.replace(/\.[a-z0-9]+$/i, '').match(/([A-Z][A-Z0-9]{3})-(\d{1,8})$/i)
  return m ? `${m[1].toUpperCase()}-${m[2]}` : null
}

/** Campos de Odoo con el nombre del PDF de cada guía */
export const ARCHIVO_REMITENTE = 'x_studio_gua_de_remisin_remitente_filename'
export const ARCHIVO_TRANSPORTISTA = 'x_studio_gua_de_remisin_transportista_filename'
