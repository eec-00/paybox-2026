// Acceso y tabla de la programación semanal (solo servidor).

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { puedeEditarServicios, puedeVerServicios, SIN_PERMISO_EDITAR } from './permisos'

export const TABLA = 'programacion_servicios'
export const FALTA_SQL = 'Falta actualizar la base de datos (migración de Programación semanal)'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
export const esFecha = (x: unknown): x is string => typeof x === 'string' && FECHA.test(x) && !Number.isNaN(Date.parse(x))
export const esId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0

export const error400 = (error: string) => NextResponse.json({ error }, { status: 400 })

export function error500(donde: string, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  console.error(`Error ${donde}:`, msg)
  return NextResponse.json({ error: msg }, { status: 500 })
}

/** Id del usuario si puede ver (o editar) Servicios; si no, la respuesta de error. */
export async function exigirServicios(accion: 'ver' | 'editar'): Promise<string | NextResponse> {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { data: profile } = await supabase
    .from('user_profiles').select('role, can_edit, module_permissions').eq('id', user.id).single()
  if (!puedeVerServicios(profile)) return NextResponse.json({ error: 'Se requiere acceso al módulo de Servicios' }, { status: 403 })
  if (accion === 'editar' && !puedeEditarServicios(profile)) return NextResponse.json({ error: SIN_PERMISO_EDITAR }, { status: 403 })
  return user.id
}
