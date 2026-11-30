import type { TarifaAprobada } from './pagosConductores'

/** Columnas que se leen de public.pruebas_tarifas_distrito */
export const COLUMNAS_TARIFA = 'id, zona, distrito, producto, monto, aprobado_por_nombre, created_at, vigente_desde, notas, actualizado_por_nombre, updated_at, almacen_id, almacen_nombre'
/** Columnas de antes de la migración 20261130000002 (sin almacén) */
const COLUMNAS_TARIFA_SIN_ALMACEN = 'id, zona, distrito, producto, monto, aprobado_por_nombre, created_at, vigente_desde, notas, actualizado_por_nombre, updated_at'
/** Columnas de antes de la migración 20261130000001 (por si aún no se aplicó) */
export const COLUMNAS_TARIFA_BASE = 'id, zona, distrito, producto, monto, aprobado_por_nombre, created_at'

/** Zonas en las que se puede configurar una tarifa por destino */
export const ZONAS_TARIFA = ['Zona 1', 'Zona 2', 'Zona 3', 'Zona 4', 'Zona 5', 'Zona 6', 'Zona 7', 'Provincia'] as const

/** Importe máximo aceptado por destino (evita errores de tipeo tipo S/ 10000) */
export const MONTO_MAXIMO = 5000

export interface FilaTarifaDistrito {
  id: string
  zona: string
  distrito: string
  producto: TarifaAprobada['producto']
  monto: number | string
  aprobado_por_nombre: string | null
  created_at: string
  vigente_desde?: string | null
  notas?: string | null
  actualizado_por_nombre?: string | null
  updated_at?: string | null
  almacen_id?: number | null
  almacen_nombre?: string | null
}

export function aTarifa(f: FilaTarifaDistrito): TarifaAprobada {
  return {
    id: f.id, zona: f.zona, distrito: f.distrito, producto: f.producto, monto: Number(f.monto),
    aprobadoPor: f.aprobado_por_nombre, aprobadoAt: f.created_at,
    vigenteDesde: f.vigente_desde ?? null, notas: f.notas ?? null,
    actualizadoPor: f.actualizado_por_nombre ?? null, actualizadoAt: f.updated_at ?? null,
    almacenId: f.almacen_id || null, almacen: f.almacen_nombre ?? null,
  }
}

/** Monto válido: número > 0, hasta MONTO_MAXIMO, con 2 decimales como máximo */
export function montoValido(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > MONTO_MAXIMO) return null
  return Math.round(n * 100) / 100
}

interface ClienteLectura {
  from: (t: string) => { select: (c: string) => PromiseLike<{ data: unknown; error: { message: string } | null }> }
}

/** Lee las tarifas configuradas; si la migración nueva aún no está aplicada, cae a las columnas base */
export async function leerTarifas(admin: ClienteLectura): Promise<TarifaAprobada[]> {
  let { data, error } = await admin.from('pruebas_tarifas_distrito').select(COLUMNAS_TARIFA)
  if (error) ({ data, error } = await admin.from('pruebas_tarifas_distrito').select(COLUMNAS_TARIFA_SIN_ALMACEN))
  if (error) ({ data, error } = await admin.from('pruebas_tarifas_distrito').select(COLUMNAS_TARIFA_BASE))
  if (error) {
    console.error('pruebas_tarifas_distrito:', error.message)
    return []
  }
  return ((data ?? []) as FilaTarifaDistrito[]).map(aTarifa)
}
