'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { fetchAllRows } from '@/lib/supabase/fetchAll'
import { faltaSql } from './marcas'
import {
  CAMPOS_LIBRES, estaBloqueada, limpiarValor, MAX_CAMBIOS,
  type Camion, type Campo, type FilaProgramacion,
} from './programacion'
import type { Catalogos } from './programacionOdoo'

export interface Cambio { id: number; campos: Partial<Record<Campo, string | null>> }

const RUTA = '/api/servicios/programacion'

async function pedir<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const datos = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(datos.error || 'No se pudo completar. Revisa tu conexión')
  return datos as T
}
export const accion = <T = { ok: true }>(body: Record<string, unknown>) => pedir<T>(RUTA, body)
export const pedirEnvio = <T>(body: Record<string, unknown>) => pedir<T>(`${RUTA}/enviar`, body)
export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e))

/** Null = todavía no existe la tabla (falta correr su migración). */
async function traerFilas([, desde, hasta]: readonly [string, string, string]): Promise<FilaProgramacion[] | null> {
  try {
    return await fetchAllRows<FilaProgramacion>((a, b) => createClient().from('programacion_servicios').select('*')
      .gte('fecha', desde).lte('fecha', hasta).order('fecha').order('orden').order('id').range(a, b))
  } catch (e) {
    if (faltaSql(e as { code?: string })) return null
    throw e
  }
}

async function traerTabla<T>(tabla: string, orden: string): Promise<T[]> {
  const { data, error } = await createClient().from(tabla).select('*').order(orden)
  if (error && !faltaSql(error)) throw error
  return (data ?? []) as T[]
}

export function useCatalogos() {
  const { data, error, mutate } = useSWR('programacion-catalogos', () => pedir<Catalogos>(`${RUTA}/catalogos`), { revalidateOnFocus: false })
  const actualizar = async () => { await mutate(pedir<Catalogos>(`${RUTA}/catalogos?actualizar=1`), { revalidate: false }) }
  return { catalogos: data, fallo: error && !data ? mensajeDe(error) : null, actualizar }
}

export const useCamiones = () => useSWR('programacion-camiones', () => traerTabla<Camion>('programacion_camiones', 'placa'), { revalidateOnFocus: false })
export const useColores = () => useSWR('programacion-colores', () => traerTabla<{ cliente: string; color: string }>('programacion_colores', 'cliente'), { revalidateOnFocus: false })

/**
 * Filas de la semana con guardado automático. Lo escrito se ve al instante y
 * se guarda en orden; mientras tanto, lo que llega del servidor (cambios de
 * otras personas) no lo pisa.
 */
export function useProgramacion(desde: string, hasta: string, camiones: Camion[] | undefined) {
  const { data, error, isLoading, mutate } = useSWR(['programacion', desde, hasta] as const, traerFilas, {
    refreshInterval: 20_000, revalidateOnFocus: true, keepPreviousData: false,
  })
  const [porGuardar, setPorGuardar] = useState<{ n: number; cambios: Cambio[] }[]>([])
  const siguiente = useRef(0)
  const cola = useRef<Promise<unknown>>(Promise.resolve())
  const historial = useRef<Cambio[][]>([])

  const filas = useMemo(() => {
    if (!data || !porGuardar.length) return data ?? []
    const encima = new Map<number, Cambio['campos']>()
    for (const { cambios } of porGuardar) for (const c of cambios) encima.set(c.id, { ...encima.get(c.id), ...c.campos })
    return data.map((f) => (encima.has(f.id) ? { ...f, ...encima.get(f.id) } : f))
  }, [data, porGuardar])
  const actuales = useRef(filas)
  useEffect(() => { actuales.current = filas }, [filas])
  // Deshacer solo alcanza a la semana que se está viendo
  useEffect(() => { historial.current = [] }, [desde])

  const guardar = useCallback((cambios: Cambio[]) => {
    const n = siguiente.current++
    setPorGuardar((p) => [...p, { n, cambios }])
    cola.current = cola.current.then(async () => {
      try {
        for (let i = 0; i < cambios.length; i += MAX_CAMBIOS) {
          const r = await accion<{ filas: FilaProgramacion[]; rechazadas: number[] }>({ accion: 'editar', cambios: cambios.slice(i, i + MAX_CAMBIOS) })
          const nuevas = new Map(r.filas.map((f) => [f.id, f]))
          await mutate((prev) => prev?.map((f) => nuevas.get(f.id) ?? f), { revalidate: r.rechazadas.length > 0 })
          if (r.rechazadas.length) toast.error('Alguna fila no se guardó: otra persona la envió a Odoo o la eliminó')
        }
      } catch (e) {
        toast.error(`No se guardó: ${mensajeDe(e)}`, { duration: 20_000, action: { label: 'Reintentar', onClick: () => guardar(cambios) } })
      } finally {
        setPorGuardar((p) => p.filter((x) => x.n !== n))
      }
    })
  }, [mutate])

  /** Aplica lo escrito o pegado. Al cambiar la placa se pone su conductor habitual. */
  const editar = useCallback((pedidos: Cambio[]) => {
    const porId = new Map(actuales.current.map((f) => [f.id, f]))
    const cambios: Cambio[] = []
    const antes: Cambio[] = []
    let bloqueadas = 0
    for (const { id, campos } of pedidos) {
      const f = porId.get(id)
      if (!f) continue
      const limpios = Object.fromEntries(Object.entries(campos)
        .map(([c, v]) => [c, limpiarValor(c as Campo, v)] as const)
        .filter(([c, v]) => v !== (f[c as Campo] ?? null))) as Cambio['campos']
      if ('placa' in limpios && !('conductor' in campos)) {
        const conductor = camiones?.find((c) => c.placa === limpios.placa)?.conductor ?? null
        if (conductor !== f.conductor) limpios.conductor = conductor
      }
      if (estaBloqueada(f)) {
        const fijos = Object.keys(limpios).filter((c) => !CAMPOS_LIBRES.has(c as Campo)) as Campo[]
        if (fijos.length) bloqueadas++
        fijos.forEach((c) => delete limpios[c])
      }
      const claves = Object.keys(limpios) as Campo[]
      if (!claves.length) continue
      cambios.push({ id, campos: limpios })
      antes.push({ id, campos: Object.fromEntries(claves.map((c) => [c, f[c]])) })
    }
    if (bloqueadas) toast.info('Ese dato ya está en Odoo: cámbialo desde Trailers. Aquí puedes seguir editando sub cliente, zona, devolución y observación.')
    if (!cambios.length) return
    historial.current = [...historial.current.slice(-49), antes]
    guardar(cambios)
  }, [camiones, guardar])

  const deshacer = useCallback(() => {
    const ultimo = historial.current.pop()
    if (ultimo) guardar(ultimo)
    else toast.info('No hay nada que deshacer')
  }, [guardar])

  const guardando = porGuardar.length > 0
  useEffect(() => {
    if (!guardando) return
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [guardando])

  return {
    filas, cargando: isLoading, faltaSql: data === null, error: error && !data ? mensajeDe(error) : null,
    guardando, editar, deshacer,
    refrescar: useCallback(() => mutate(), [mutate]),
    /** Espera a que se guarde todo lo escrito */
    esperar: useCallback(() => cola.current, []),
  }
}
