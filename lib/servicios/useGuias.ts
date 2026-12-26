'use client'

import { useMemo } from 'react'
import useSWR from 'swr'
import { createClient } from '@/lib/supabase/client'
import { fetchAllRows } from '@/lib/supabase/fetchAll'
import { COLUMNAS_GUIA, type GuiaServicio } from './guias'
import { faltaSql } from './marcas'

/** Null = todavía no existe la tabla (falta correr su migración). */
async function fetchGuias(): Promise<GuiaServicio[] | null> {
  const supabase = createClient()
  const traer = (columnas: string) => fetchAllRows<GuiaServicio>((from, to) =>
    supabase.from('servicio_guias').select(columnas).order('servicio_id').range(from, to)
      .overrideTypes<GuiaServicio[], { merge: false }>()
  )
  try {
    return await traer(COLUMNAS_GUIA)
  } catch (e) {
    if (!faltaSql(e as { code?: string })) throw e
  }
  try {
    // Mientras no exista la columna planta (falta correr su migración)
    return await traer(COLUMNAS_GUIA.replace('planta, ', ''))
  } catch (e) {
    if (faltaSql(e as { code?: string })) return null
    throw e
  }
}

/** Guías físicas registradas, por id de servicio. `disponible` es false
 * mientras no se hayan podido leer: así nada aparece «Pendiente» por error. */
export function useGuiasServicios() {
  const { data, error, mutate } = useSWR('servicios-guias', fetchGuias, { revalidateOnFocus: true })
  const guiasMap = useMemo(() => new Map((data ?? []).map((g) => [g.servicio_id, g])), [data])
  return { guiasMap, disponible: !!data, fallo: !!error && !data, refresh: () => mutate() }
}

export interface CambioGuia {
  id: number
  guias: GuiaServicio['guias']
  sin_guia: boolean
  planta: boolean
  cambiado_at: string
  cambiado_por: string | null
}

export async function cargarHistorialGuia(servicioId: number): Promise<{ cambios: CambioGuia[]; nombres: Map<string, string> }> {
  const supabase = createClient()
  const { data, error } = await supabase.from('servicio_guias_historial')
    .select('id, guias, sin_guia, planta, cambiado_at, cambiado_por')
    .eq('servicio_id', servicioId)
    .order('id', { ascending: false })
    .limit(10)
    .overrideTypes<CambioGuia[], { merge: false }>()
  if (error) throw error
  const cambios = data ?? []
  const ids = [...new Set(cambios.map((c) => c.cambiado_por).filter((x): x is string => !!x))]
  if (!ids.length) return { cambios, nombres: new Map() }
  const { data: perfiles } = await supabase.from('user_profiles').select('id, full_name').in('id', ids)
  return { cambios, nombres: new Map((perfiles ?? []).map((p) => [p.id as string, (p.full_name as string | null) ?? ''])) }
}
