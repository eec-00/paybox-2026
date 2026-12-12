import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { nombreServicioAsignado } from '@/lib/conductor/servicioAsignado'

const UNIQUE_VIOLATION = '23505'

/**
 * POST { servicioId, lat, lng, accuracy } → si el conductor todavía no marcó
 * su entrada de hoy, se la registra con la hora y ubicación del inicio del
 * servicio (origen = 'inicio_servicio', sin geocerca). Si ya tenía entrada no
 * hace nada. Se inserta con el cliente admin porque la policy del conductor
 * solo le deja crear marcas manuales: así nadie puede saltarse la geocerca
 * fingiendo una marca automática desde el celular.
 *
 * Responde { marcada: true } si creó la entrada, { marcada: false } si ya
 * existía. El portal lo llama sin esperar: un fallo nunca frena el servicio.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error } = await supabase.auth.getUser()
    if (error || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role, full_name, dni, odoo_employee_id, odoo_employee_name')
      .eq('id', user.id)
      .single()
    if (!profile || profile.role !== 'conductor') {
      return NextResponse.json({ error: 'Solo conductores' }, { status: 403 })
    }

    const body = await req.json().catch(() => ({}))
    const servicioId = Number(body.servicioId)
    const lat = Number(body.lat)
    const lng = Number(body.lng)
    const accuracy = body.accuracy == null ? null : Number(body.accuracy)
    if (!Number.isInteger(servicioId) || servicioId <= 0) {
      return NextResponse.json({ error: 'servicioId requerido' }, { status: 400 })
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ error: 'Ubicación inválida' }, { status: 400 })
    }

    const admin = createAdminClient()

    // Si ya marcó hoy (a mano o automática), no hace falta ir a Odoo.
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' })
    const { data: existente } = await admin.from('asistencias_conductor')
      .select('id').eq('conductor_id', user.id).eq('fecha', hoy).maybeSingle()
    if (existente) return NextResponse.json({ marcada: false })

    // Solo cuenta un servicio que de verdad tiene asignado.
    const asignado = await nombreServicioAsignado(
      servicioId, profile.odoo_employee_id || null, profile.odoo_employee_name || ''
    )
    if (!asignado) {
      return NextResponse.json({ error: 'Este servicio no está asignado a ti' }, { status: 403 })
    }

    const { error: insertError } = await admin.from('asistencias_conductor').insert({
      conductor_id: user.id,
      conductor_nombre: profile.full_name || profile.odoo_employee_name || null,
      conductor_dni: profile.dni || null,
      lat,
      lng,
      accuracy: Number.isFinite(accuracy) ? accuracy : null,
      origen: 'inicio_servicio',
      servicio_id: servicioId,
    })
    if (insertError) {
      // Marcó a mano justo en paralelo: ya tiene su entrada.
      if (insertError.code === UNIQUE_VIOLATION) return NextResponse.json({ marcada: false })
      throw insertError
    }
    return NextResponse.json({ marcada: true })
  } catch (err: unknown) {
    const msg = (err as { message?: string })?.message || String(err)
    console.error('[conductor/asistencia-auto]', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
