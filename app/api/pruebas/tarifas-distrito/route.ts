import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { puedeVerModulo } from '@/lib/utils/modulos'
import { REGLAS_ORDINARIAS, normalizar, productoDe } from '@/lib/pruebas/motorZonas'
import type { TarifaAprobada } from '@/lib/pruebas/pagosConductores'
import {
  COLUMNAS_TARIFA, ZONAS_TARIFA, aTarifa, leerTarifas, montoValido, type FilaTarifaDistrito,
} from '@/lib/pruebas/tarifasDistrito'

// Tarifas por destino configuradas en Paybox (módulo Pruebas · Pagos
// conductores). Solo simulación: no paga ni escribe en Odoo.
//
// POST  crea o reemplaza la tarifa de un destino (zona + distrito + producto).
//       Sin `monto` (o con el mismo importe de la zona) valida la tarifa de la
//       zona: lo puede hacer cualquiera con acceso a Pruebas, como hasta ahora.
//       Un importe distinto, un destino en Provincia o un distrito que ya tiene
//       tarifa en el Excel es una decisión de importe: solo admin/developer.
// GET   lista las tarifas configuradas.
// PATCH edita importe, vigencia o notas de una tarifa (solo admin/developer).
// DELETE la quita (solo admin/developer).

const PRODUCTOS: TarifaAprobada['producto'][] = ['GEN', 'IMO', 'DES']
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/
const RE_UUID = /^[0-9a-f-]{36}$/i

async function usuarioActual() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  const { data: profile } = await supabase
    .from('user_profiles')
    .select('role, full_name, email, module_permissions')
    .eq('id', user.id)
    .single()
  if (!puedeVerModulo(profile, 'pruebas')) {
    return { error: NextResponse.json({ error: 'Acceso denegado' }, { status: 403 }) }
  }
  const esAdmin = profile!.role === 'admin' || profile!.role === 'developer'
  return { user, nombre: (profile!.full_name || profile!.email || 'Usuario') as string, esAdmin }
}

const mensaje = (err: unknown) => (err as { message?: string })?.message || String(err)
const soloAdmin = (que: string) => NextResponse.json({ error: `Solo un administrador puede ${que}` }, { status: 403 })

/** `vigenteDesde`: ausente → undefined (no cambia), null/'' → null (siempre), fecha válida → fecha */
function leerVigencia(v: unknown): string | null | undefined | false {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  return typeof v === 'string' && RE_FECHA.test(v) ? v : false
}

function leerNotas(v: unknown): string | null | undefined {
  if (v === undefined) return undefined
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null
}

/** GET → todas las tarifas configuradas en Paybox (página Pruebas > Tarifas) */
export async function GET() {
  try {
    const u = await usuarioActual()
    if ('error' in u) return u.error
    return NextResponse.json({ tarifas: await leerTarifas(createAdminClient()), esAdmin: u.esAdmin })
  } catch (err) {
    return NextResponse.json({ error: mensaje(err) }, { status: 500 })
  }
}

/** POST { zona, distrito, producto, almacenId?, almacenNombre?, monto?, vigenteDesde?, notas? } */
export async function POST(req: NextRequest) {
  try {
    const u = await usuarioActual()
    if ('error' in u) return u.error

    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const zona = typeof body?.zona === 'string' ? body.zona.trim() : ''
    const distrito = typeof body?.distrito === 'string' ? body.distrito.trim().replace(/\s+/g, ' ').slice(0, 120) : ''
    const producto = body?.producto as TarifaAprobada['producto']
    const vigenteDesde = leerVigencia(body?.vigenteDesde)
    const notas = leerNotas(body?.notas)
    // Destino exacto (Almacén de Destino de Odoo); sin él, la tarifa es de todo el distrito
    const almacenId = Number.isInteger(body?.almacenId) && (body!.almacenId as number) > 0 ? body!.almacenId as number : 0
    const almacenNombre = almacenId && typeof body?.almacenNombre === 'string' ? body.almacenNombre.trim().slice(0, 200) || null : null
    if (!(ZONAS_TARIFA as readonly string[]).includes(zona) || !distrito || !PRODUCTOS.includes(producto) || vigenteDesde === false) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })
    }

    const clave = normalizar(distrito)
    const deZona = REGLAS_ORDINARIAS.filter(r => r.zona === zona && productoDe(r) === producto)
    const montosZona = Array.from(new Set(deZona.map(r => r.monto)))
    const montoZona = montosZona.length === 1 ? montosZona[0] : null
    const enExcel = REGLAS_ORDINARIAS.some(r => [r.distrito, ...r.alias].some(n => normalizar(n) === clave))

    let monto: number | null
    if (body?.monto === undefined || body?.monto === null || body?.monto === '') {
      monto = montoZona
      if (monto === null) return NextResponse.json({ error: `${zona} no tiene una tarifa única: indica el importe` }, { status: 400 })
    } else {
      monto = montoValido(body.monto)
      if (monto === null) return NextResponse.json({ error: 'Importe inválido' }, { status: 400 })
    }
    if (!u.esAdmin && (monto !== montoZona || (enExcel && !almacenId))) return soloAdmin('fijar un importe distinto al de la zona')
    if (enExcel && almacenId) return NextResponse.json({ error: `«${distrito}» ya tiene precio en el tarifario: se edita para todo el distrito` }, { status: 400 })

    const fila = {
      zona, distrito, distrito_clave: clave, producto, monto,
      aprobado_por: u.user.id, aprobado_por_nombre: u.nombre,
      vigente_desde: vigenteDesde ?? null, notas: notas ?? null,
      actualizado_por: null, actualizado_por_nombre: null, updated_at: null,
    }
    const tabla = () => createAdminClient().from('pruebas_tarifas_distrito')
    let { data, error } = await tabla()
      .upsert({ ...fila, almacen_id: almacenId, almacen_nombre: almacenNombre }, { onConflict: 'zona,distrito_clave,producto,almacen_id' })
      .select(COLUMNAS_TARIFA)
      .single()
    // Sin la migración 20261130000002 (columna almacen_id): tarifa de todo el distrito, como antes
    if (error && !almacenId && (error.code === '42703' || error.code === '42P10' || /almacen/.test(error.message))) {
      ({ data, error } = await tabla()
        .upsert(fila, { onConflict: 'zona,distrito_clave,producto' })
        .select('id, zona, distrito, producto, monto, aprobado_por_nombre, created_at, vigente_desde, notas, actualizado_por_nombre, updated_at')
        .single())
    }
    if (error?.code === '42703' && almacenId) {
      return NextResponse.json({ error: 'Falta aplicar la migración 20261130000002 (precio por almacén) en Supabase' }, { status: 500 })
    }
    if (error) throw error
    return NextResponse.json({ tarifa: aTarifa(data as FilaTarifaDistrito) })
  } catch (err) {
    return NextResponse.json({ error: mensaje(err) }, { status: 500 })
  }
}

/** PATCH { id, monto?, vigenteDesde?, notas? } → edita una tarifa (solo admin) */
export async function PATCH(req: NextRequest) {
  try {
    const u = await usuarioActual()
    if ('error' in u) return u.error
    if (!u.esAdmin) return soloAdmin('editar una tarifa')

    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const id = typeof body?.id === 'string' ? body.id : ''
    const vigenteDesde = leerVigencia(body?.vigenteDesde)
    const notas = leerNotas(body?.notas)
    const monto = body?.monto === undefined ? undefined : montoValido(body.monto)
    if (!RE_UUID.test(id) || vigenteDesde === false || monto === null) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })
    }

    const cambios: Record<string, unknown> = {
      actualizado_por: u.user.id, actualizado_por_nombre: u.nombre, updated_at: new Date().toISOString(),
    }
    if (monto !== undefined) cambios.monto = monto
    if (vigenteDesde !== undefined) cambios.vigente_desde = vigenteDesde
    if (notas !== undefined) cambios.notas = notas

    const { data, error } = await createAdminClient()
      .from('pruebas_tarifas_distrito')
      .update(cambios)
      .eq('id', id)
      .select('*')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Tarifa no encontrada' }, { status: 404 })
    return NextResponse.json({ tarifa: aTarifa(data as FilaTarifaDistrito) })
  } catch (err) {
    return NextResponse.json({ error: mensaje(err) }, { status: 500 })
  }
}

/** DELETE ?id= → quita una tarifa configurada (solo admin) */
export async function DELETE(req: NextRequest) {
  try {
    const u = await usuarioActual()
    if ('error' in u) return u.error
    if (!u.esAdmin) return soloAdmin('quitar una tarifa configurada')
    const id = req.nextUrl.searchParams.get('id') || ''
    if (!RE_UUID.test(id)) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })
    const { error } = await createAdminClient().from('pruebas_tarifas_distrito').delete().eq('id', id)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: mensaje(err) }, { status: 500 })
  }
}
