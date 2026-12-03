import { NextResponse } from 'next/server'
import { cargarDatosPago, ErrorDatosPago } from '@/lib/pruebas/datosPagoServidor'
import { createClient } from '@/lib/supabase/server'
import { puedeVerModulo } from '@/lib/utils/modulos'

/**
 * GET /api/pruebas/pagos-conductores?start=YYYY-MM-DD&end=YYYY-MM-DD
 *
 * Datos de la semana de pago para la liquidación simulada (ver
 * cargarDatosPago en lib/pruebas/datosPagoServidor.ts).
 */
export async function GET(request: Request) {
  try {
    // El permiso de ver Pruebas (panel de usuarios) también debe valer acá
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role, module_permissions')
      .eq('id', user.id)
      .single()

    if (!puedeVerModulo(profile, 'pruebas')) {
      return NextResponse.json({ error: 'Acceso denegado' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const start = searchParams.get('start') || ''
    const end = searchParams.get('end') || ''
    const fechaRe = /^\d{4}-\d{2}-\d{2}$/
    if (!fechaRe.test(start) || !fechaRe.test(end)) {
      return NextResponse.json({ error: 'Parámetros start/end inválidos (YYYY-MM-DD)' }, { status: 400 })
    }

    return NextResponse.json(await cargarDatosPago(start, end))
  } catch (error: unknown) {
    if (error instanceof ErrorDatosPago) return NextResponse.json({ error: error.message }, { status: error.status })
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Error en /api/pruebas/pagos-conductores:', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
