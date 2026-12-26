import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { puedeEditarServicios, puedeVerServicios, SIN_PERMISO_EDITAR } from '@/lib/servicios/permisos'
import { faltaSql } from '@/lib/servicios/marcas'
import { validarGuias } from '@/lib/servicios/guias'

const error400 = (error: string) => NextResponse.json({ error }, { status: 400 })

// Guarda las guías físicas de un servicio, cada una con su estado. El historial lo escribe
// la base (trigger) en cada cambio.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role, can_edit, module_permissions')
      .eq('id', user.id)
      .single()
    if (!puedeVerServicios(profile)) {
      return NextResponse.json({ error: 'Se requiere acceso al módulo de Servicios' }, { status: 403 })
    }
    if (!puedeEditarServicios(profile)) {
      return NextResponse.json({ error: SIN_PERMISO_EDITAR }, { status: 403 })
    }

    const body = await request.json().catch(() => null) ?? {}
    const { servicio_id, sin_guia, planta, version } = body
    if (!Number.isInteger(servicio_id) || servicio_id <= 0) return error400('Servicio inválido')
    if (typeof sin_guia !== 'boolean') return error400('Falta indicar si el servicio lleva guía')
    if (typeof planta !== 'boolean') return error400('Falta indicar si el servicio es de planta')
    if (planta && sin_guia) return error400('Elige solo una: «Planta» o «no lleva guía»')
    const guias = sin_guia ? [] : validarGuias(body.guias)
    if (typeof guias === 'string') return error400(guias)
    const nota = String(body.nota ?? '').trim()
    if (nota.length > 300) return error400('La nota puede tener hasta 300 caracteres')

    // `version` = updated_at que veía el usuario: si otra persona guardó
    // después, no se pisa su cambio.
    const admin = createAdminClient()
    const { data: actual, error: errorLeer } = await admin
      .from('servicio_guias').select('updated_at').eq('servicio_id', servicio_id).maybeSingle()
    if (errorLeer) throw new Error(errorLeer.message)
    if ((actual?.updated_at ?? null) !== (version ?? null)) {
      return NextResponse.json({ error: 'Otra persona acaba de cambiar estas guías. Cierra, revisa lo nuevo y vuelve a intentar.' }, { status: 409 })
    }

    const { error } = await admin.from('servicio_guias').upsert({
      servicio_id, guias, sin_guia, planta,
      nota: nota || null,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }, { onConflict: 'servicio_id' })
    if (faltaSql(error)) throw new Error('Falta actualizar la base de datos (migración de «Planta»)')
    if (error) throw new Error(error.message)

    return NextResponse.json({ ok: true })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Error POST /api/servicios/guias:', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
