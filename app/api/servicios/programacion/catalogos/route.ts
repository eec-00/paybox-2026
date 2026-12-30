import { NextRequest, NextResponse } from 'next/server'
import { catalogos } from '@/lib/servicios/programacionOdoo'
import { error500, exigirServicios } from '@/lib/servicios/programacionServidor'

// Listas de Odoo para los desplegables. ?actualizar=1 las vuelve a leer.
export async function GET(request: NextRequest) {
  try {
    const usuario = await exigirServicios('ver')
    if (usuario instanceof NextResponse) return usuario
    return NextResponse.json(await catalogos(new URL(request.url).searchParams.get('actualizar') === '1'))
  } catch (e) {
    return error500('GET /api/servicios/programacion/catalogos', e)
  }
}
