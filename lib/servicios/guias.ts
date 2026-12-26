// Control de guías físicas: las que vuelven a oficina con el sello del cliente.

export const ESTADOS_GUIA = {
  pendiente: { label: 'Pendiente', ayuda: 'Aún no llega a oficina', clase: 'bg-warning-soft text-warning-ink border-warning/30' },
  en_oficina: { label: 'En oficina', ayuda: 'Ya llegó a oficina', clase: 'bg-info-soft text-info-ink border-info/30' },
  separada: { label: 'Separada para facturar', ayuda: 'Ya se entregó a facturación', clase: 'bg-success-soft text-success-ink border-success/30' },
  planta: { label: 'Planta', ayuda: 'La guía puede llegar después', clase: 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-200 dark:border-purple-900' },
  sin_guia: { label: 'Sin guía / Otro', ayuda: 'El servicio no lleva guía', clase: 'bg-muted text-muted-foreground border-border' },
} as const

/** Estado de un servicio en la tabla y el filtro */
export type EstadoServicio = keyof typeof ESTADOS_GUIA
/** Estado de una guía: «planta» y «sin guía» son del servicio completo */
export type EstadoGuia = Exclude<EstadoServicio, 'planta' | 'sin_guia'>
export const ESTADOS_SERVICIO_KEYS = Object.keys(ESTADOS_GUIA) as EstadoServicio[]
export const ESTADOS_GUIA_KEYS: EstadoGuia[] = ['pendiente', 'en_oficina', 'separada']

export const TIPOS_GUIA = { remitente: 'Remitente', transportista: 'Transportista' } as const
export type TipoGuia = keyof typeof TIPOS_GUIA

export interface Guia {
  tipo: TipoGuia
  numero: string | null
  estado: EstadoGuia
  manual: boolean
}

export interface GuiaServicio {
  servicio_id: number
  guias: Guia[]
  sin_guia: boolean
  /** Servicio de planta: la guía puede llegar después, no cuenta como pendiente */
  planta: boolean
  nota: string | null
  updated_at: string
  updated_by: string | null
}

export const COLUMNAS_GUIA = 'servicio_id, guias, sin_guia, planta, nota, updated_at, updated_by'

interface TareaGuia {
  id: number
  stage_id?: [number, string] | false
  parent_id?: [number, string] | false
}

/** «Planta» va con cantidad 0: es una marca del servicio, no una guía */
export type ConteoGuias = { estado: EstadoServicio; cantidad: number }[]

/** Cuántas guías hay en cada estado, en el orden del proceso. En los servicios
 * de planta va primero «Planta» y las que faltan no se cuentan. */
export function contarGuias(g: Pick<GuiaServicio, 'guias' | 'sin_guia' | 'planta'>): ConteoGuias {
  if (g.sin_guia) return [{ estado: 'sin_guia', cantidad: 1 }]
  const conteo: ConteoGuias = ESTADOS_GUIA_KEYS
    .map((estado) => ({ estado, cantidad: g.guias.filter((x) => x.estado === estado).length }))
    .filter((c) => c.cantidad > 0)
  return g.planta
    ? [{ estado: 'planta', cantidad: 0 }, ...conteo.filter((c) => c.estado !== 'pendiente')]
    : conteo
}

/** Estados de las guías de un servicio. Sin guías registradas está pendiente,
 * salvo las subtareas (devolución/retiro de vacío) y los cancelados: esos no
 * se esperan hasta que alguien los registre, para no inflar los pendientes. */
export function guiasDeTarea(t: TareaGuia, guias: Map<number, GuiaServicio>): ConteoGuias {
  const registro = guias.get(t.id)
  const conteo = registro ? contarGuias(registro) : []
  if (conteo.length) return conteo
  if (t.parent_id) return []
  if (t.stage_id && t.stage_id[1].toLowerCase().includes('cancel')) return []
  return [{ estado: 'pendiente', cantidad: 1 }]
}

export function etiquetasConteo(conteo: ConteoGuias): { estado: EstadoServicio; texto: string }[] {
  const total = conteo.reduce((n, c) => n + c.cantidad, 0)
  return conteo.map(({ estado, cantidad }) => ({
    estado,
    texto: total > 1 && cantidad > 0 ? `${cantidad} ${ESTADOS_GUIA[estado].label}` : ESTADOS_GUIA[estado].label,
  }))
}

/** "En oficina" · "1 Pendiente, 1 En oficina" (la cantidad solo si hay más de una guía) */
export function textoConteo(conteo: ConteoGuias): string {
  return etiquetasConteo(conteo).map((e) => e.texto).join(', ')
}

export const MAX_GUIAS = 40
const NUMERO_VALIDO = /^[A-Z0-9][A-Z0-9-]{0,24}$/

/** " eg03 - 8686 " → "EG03-8686" */
export function limpiarNumero(texto: string): string | null {
  return texto.trim().toUpperCase().replace(/\s*-\s*/g, '-') || null
}

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** Valida la lista de guías. Devuelve el texto del error si algo está mal. */
export function validarGuias(lista: unknown): Guia[] | string {
  if (!Array.isArray(lista)) return 'Lista de guías inválida'
  if (lista.length > MAX_GUIAS) return `Máximo ${MAX_GUIAS} guías por servicio`
  const vistas = new Set<string>()
  const guias: Guia[] = []
  for (const g of lista) {
    if (!esObjeto(g) || (g.tipo !== 'remitente' && g.tipo !== 'transportista')) return 'Tipo de guía inválido'
    if (!ESTADOS_GUIA_KEYS.includes(g.estado as EstadoGuia)) return 'Estado de guía inválido'
    if (typeof g.manual !== 'boolean') return 'Falta indicar si la guía es manual'
    if (g.numero !== null && typeof g.numero !== 'string') return 'Número de guía inválido'
    const numero = limpiarNumero(g.numero ?? '')
    if (numero) {
      if (!NUMERO_VALIDO.test(numero)) return `"${numero}" no parece un número de guía (ej. EG03-8686)`
      const clave = `${g.tipo} ${numero}`
      if (vistas.has(clave)) return `La guía ${numero} está repetida`
      vistas.add(clave)
    }
    guias.push({ tipo: g.tipo, numero, estado: g.estado as EstadoGuia, manual: g.manual })
  }
  return guias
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
