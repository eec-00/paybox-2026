import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { puedeEditarServicios, puedeVerServicios, SIN_PERMISO_EDITAR } from '@/lib/servicios/permisos'

const RADIO_MIN = 100
const RADIO_MAX = 20000

// Guarda dónde queda un almacén (se toma de una marca hecha en el lugar), para
// avisar cuando otra marca se hace lejos de ahí.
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

    const body = await request.json().catch(() => ({}))
    const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : ''
    const { lat, lng, radio_metros: radio } = body
    if (!nombre || nombre.length > 300) return NextResponse.json({ error: 'Nombre del lugar requerido' }, { status: 400 })
    if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ error: 'Ubicación inválida' }, { status: 400 })
    }
    if (!Number.isInteger(radio) || radio < RADIO_MIN || radio > RADIO_MAX) {
      return NextResponse.json({ error: `El radio debe estar entre ${RADIO_MIN} y ${RADIO_MAX} metros` }, { status: 400 })
    }

    const lugar = { nombre, lat, lng, radio_metros: radio }
    const { error } = await createAdminClient().from('lugares_servicio')
      .upsert({ ...lugar, updated_at: new Date().toISOString(), updated_by: user.id })
    if (error) throw new Error(error.message)

    return NextResponse.json({ ok: true, lugar })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Error POST /api/servicios/lugares:', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
