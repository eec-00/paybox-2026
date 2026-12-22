// Lecturas de las marcas de los conductores para la oficina.

import { createClient } from '@/lib/supabase/client'
import { fetchAllRows } from '@/lib/supabase/fetchAll'
import { COLUMNAS_MARCA, faltaSql, type Marca, type Zona } from './marcas'

export interface Zonas { lugares: Zona[]; cocheras: Zona[] }

/** Almacenes ubicados y cocheras (las mismas zonas de la asistencia). */
export async function cargarZonas(): Promise<Zonas> {
  const supabase = createClient()
  const [lugares, cocheras] = await Promise.all([
    supabase.from('lugares_servicio').select('nombre, lat, lng, radio_metros'),
    supabase.from('asistencia_ubicaciones').select('nombre, lat, lng, radio_metros').eq('activo', true),
  ])
  return { lugares: lugares.data ?? [], cocheras: cocheras.data ?? [] }
}

/** Marcas vigentes de un servicio. Vacío si todavía no existe la tabla. */
export async function cargarMarcasDeServicio(servicioId: number): Promise<Marca[]> {
  const { data, error } = await createClient().from('conductor_marcas')
    .select(COLUMNAS_MARCA)
    .eq('servicio_id', servicioId)
    .is('anulada_at', null)
    .order('capturado_at', { ascending: true })
    .overrideTypes<Marca[], { merge: false }>()
  if (error && !faltaSql(error)) console.error('Error cargando marcas del servicio:', error.message)
  return data ?? []
}

/** Marcas vigentes hechas entre dos fechas (YYYY-MM-DD, hora de Perú). */
export async function cargarMarcasPorFecha(desde: string, hasta: string): Promise<Marca[]> {
  const supabase = createClient()
  return fetchAllRows<Marca>((from, to) =>
    supabase.from('conductor_marcas')
      .select(COLUMNAS_MARCA)
      .gte('capturado_at', `${desde}T00:00:00-05:00`)
      .lte('capturado_at', `${hasta}T23:59:59.999-05:00`)
      .is('anulada_at', null)
      .order('capturado_at', { ascending: false }).order('id')
      .range(from, to)
      .overrideTypes<Marca[], { merge: false }>()
  )
}

export async function cargarNombresConductores(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const { data } = await createClient().from('user_profiles').select('id, full_name').in('id', ids)
  return new Map((data ?? []).map((p) => [p.id as string, (p.full_name as string | null) ?? '']))
}
