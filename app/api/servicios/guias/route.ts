import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { puedeEditarServicios, puedeVerServicios, SIN_PERMISO_EDITAR } from '@/lib/servicios/permisos'
import { esEstadoGuia, leerNumeros, MAX_GUIAS, numeroInvalido } from '@/lib/servicios/guias'

const error400 = (error: string) => NextResponse.json({ error }, { status: 400 })

// Guarda el estado de la guía física de un servicio. El historial lo escribe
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
    const { servicio_id, estado, guia_manual, version } = body
    if (!Number.isInteger(servicio_id) || servicio_id <= 0) return error400('Servicio inválido')
    if (!esEstadoGuia(estado)) return error400('Estado de guía inválido')
    if (typeof guia_manual !== 'boolean') return error400('Falta indicar si la guía es manual')

    const remitente = leerNumeros(String(body.remitente ?? ''))
    const transportista = leerNumeros(String(body.transportista ?? ''))
    if (remitente.length > MAX_GUIAS || transportista.length > MAX_GUIAS) {
      return error400(`Máximo ${MAX_GUIAS} números de guía por servicio`)
    }
    const invalido = numeroInvalido([...remitente, ...transportista])
    if (invalido) return error400(`"${invalido}" no parece un número de guía (ej. EG03-8686)`)
    const nota = String(body.nota ?? '').trim()
    if (nota.length > 300) return error400('La nota puede tener hasta 300 caracteres')

    // `version` = updated_at que veía el usuario: si otra persona guardó
    // después, no se pisa su cambio.
    const admin = createAdminClient()
    const { data: actual, error: errorLeer } = await admin
      .from('servicio_guias').select('updated_at').eq('servicio_id', servicio_id).maybeSingle()
    if (errorLeer) throw new Error(errorLeer.message)
    if ((actual?.updated_at ?? null) !== (version ?? null)) {
      return NextResponse.json({ error: 'Otra persona acaba de cambiar esta guía. Cierra, revisa lo nuevo y vuelve a intentar.' }, { status: 409 })
    }

    const { error } = await admin.from('servicio_guias').upsert({
      servicio_id, estado, guia_manual, remitente, transportista,
      nota: nota || null,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }, { onConflict: 'servicio_id' })
    if (error) throw new Error(error.message)

    return NextResponse.json({ ok: true })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Error POST /api/servicios/guias:', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
