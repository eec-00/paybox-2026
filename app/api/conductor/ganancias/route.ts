import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { cargarDatosPago, ErrorDatosPago } from '@/lib/pruebas/datosPagoServidor'
import { calcularGanancias, hoyLima, sabadoDeFecha, viernesDe } from '@/lib/pruebas/gananciasConductor'

// Hitos y etapas cambian en vivo: nunca servir cacheado
export const dynamic = 'force-dynamic'

/**
 * GET /api/conductor/ganancias?sabado=YYYY-MM-DD
 *
 * «Mis ganancias»: la semana de pago (sábado a viernes) del conductor que
 * inició sesión, calculada con el mismo motor que Pruebas > Pagos conductores.
 * Sin `sabado` devuelve la semana actual (hora de Lima). Solo devuelve lo del
 * propio conductor: nunca acepta un id de conductor por parámetro.
 */
export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role, odoo_employee_id')
      .eq('id', user.id)
      .single()

    if (!profile || (profile.role !== 'conductor' && profile.role !== 'admin')) {
      return NextResponse.json({ error: 'Acceso denegado' }, { status: 403 })
    }
    const conductorId = profile.odoo_employee_id as number | null
    if (!conductorId) {
      return NextResponse.json({ error: 'Tu usuario no está vinculado a un conductor. Avisa a Operaciones.' }, { status: 409 })
    }

    const { searchParams } = new URL(request.url)
    const param = searchParams.get('sabado') || ''
    const hoy = hoyLima()
    if (param && !/^\d{4}-\d{2}-\d{2}$/.test(param)) {
      return NextResponse.json({ error: 'Parámetro sabado inválido (YYYY-MM-DD)' }, { status: 400 })
    }
    const sabado = sabadoDeFecha(param || hoy)
    // No hay ganancias de semanas que todavía no empiezan
    if (sabado > sabadoDeFecha(hoy)) {
      return NextResponse.json({ error: 'Esa semana todavía no empieza' }, { status: 400 })
    }

    const datos = await cargarDatosPago(sabado, viernesDe(sabado))
    return NextResponse.json({ ...calcularGanancias(datos, conductorId), semanaActual: sabado === sabadoDeFecha(hoy) })
  } catch (error: unknown) {
    if (error instanceof ErrorDatosPago) return NextResponse.json({ error: error.message }, { status: error.status })
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Error en /api/conductor/ganancias:', msg)
    return NextResponse.json({ error: 'No se pudieron calcular tus ganancias. Intenta de nuevo.' }, { status: 500 })
  }
}
