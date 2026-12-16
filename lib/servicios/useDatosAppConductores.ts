'use client'

import useSWR from 'swr'
import { useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useProgresoServicios } from './useServicios'
import type { DatosApp } from './rankingConductores'

// Lo que los conductores dejaron en PayBox para un grupo de servicios: hitos
// marcados con ubicación (service_locations) y fotos por hito. Se pide en
// tandas: un .in() con miles de ids arma una URL demasiado larga.
const TANDA = 200

async function enTandas<T>(ids: number[], pedir: (ids: number[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const tandas: number[][] = []
  for (let i = 0; i < ids.length; i += TANDA) tandas.push(ids.slice(i, i + TANDA))
  const res = await Promise.all(tandas.map((t) => pedir(t)))
  const out: T[] = []
  for (const r of res) {
    if (r.error) throw new Error(r.error.message)
    out.push(...(r.data ?? []))
  }
  return out
}

async function fetchDatosApp(ids: number[]) {
  const supabase = createClient()
  const [locs, fotos] = await Promise.all([
    enTandas<{ task_id: number; step_index: number }>(ids, (t) =>
      supabase.from('service_locations').select('task_id, step_index').in('task_id', t).limit(10000)),
    enTandas<{ servicio_id: number; hito_key: string; lat: number | null }>(ids, (t) =>
      supabase.from('conductor_servicio_hito_fotos').select('servicio_id, hito_key, lat').in('servicio_id', t).limit(10000)),
  ])
  return { locs, fotos }
}

/** Marcas y fotos de la app para los servicios `ids`, más el progreso a medias. */
export function useDatosAppConductores(ids: number[]) {
  const ordenados = useMemo(() => [...ids].sort((a, b) => a - b), [ids])
  const clave = ordenados.length ? `ranking-app|${ordenados.join(',')}` : null
  const { data, error, isLoading, mutate } = useSWR(clave, () => fetchDatosApp(ordenados), { revalidateOnFocus: false })
  const { progresoMap, completadosSet, refresh: refreshProgreso } = useProgresoServicios()

  const datos = useMemo<DatosApp>(() => {
    const pasosConGps = new Map<number, Set<number>>()
    for (const l of data?.locs ?? []) {
      if (!pasosConGps.has(l.task_id)) pasosConGps.set(l.task_id, new Set())
      pasosConGps.get(l.task_id)!.add(l.step_index)
    }
    const fotos = new Map<number, { hito_key: string; gps: boolean }[]>()
    for (const f of data?.fotos ?? []) {
      if (!fotos.has(f.servicio_id)) fotos.set(f.servicio_id, [])
      fotos.get(f.servicio_id)!.push({ hito_key: f.hito_key, gps: f.lat !== null })
    }
    return { pasosConGps, fotos, progreso: progresoMap, completados: completadosSet }
  }, [data, progresoMap, completadosSet])

  return {
    datos,
    loading: !!clave && isLoading,
    error: error ? (error instanceof Error ? error.message : String(error)) : null,
    refresh: () => { mutate(); refreshProgreso() },
  }
}
