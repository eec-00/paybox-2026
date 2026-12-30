import { NextRequest, NextResponse } from 'next/server'
import { sumarDias } from '@/lib/fechas'
import { CAMPOS, CAMPOS_LIBRES, limpiarValor, type Campo, type DatosOdoo } from '@/lib/servicios/programacion'
import { actualizar, sincronizar } from '@/lib/servicios/programacionSync'
import { error400, error500, esFecha, esId, exigirServicios } from '@/lib/servicios/programacionServidor'

/** Solo datos que existen en Odoo. Null = hay algo que no corresponde. */
function limpiar(campos: unknown): Partial<DatosOdoo> | null {
  if (!campos || typeof campos !== 'object') return null
  const entradas = Object.entries(campos)
  const valida = ([c, v]: [string, unknown]) =>
    c === 'fecha' ? esFecha(v) : (CAMPOS as readonly string[]).includes(c) && !CAMPOS_LIBRES.has(c as Campo)
  if (!entradas.length || !entradas.every(valida)) return null
  return Object.fromEntries(entradas.map(([c, v]) => [c, c === 'fecha' ? v : limpiarValor(c as Campo, v)]))
}

// { desde, hasta } trae a la programación lo que cambió en Odoo.
// { id, campos } cambia UN servicio ya enviado, aquí y en Odoo.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null) ?? {}
    if (body.id === undefined) {
      // Traer no es editar: cualquiera que vea la programación la ve al día
      const usuario = await exigirServicios('ver')
      if (usuario instanceof NextResponse) return usuario
      if (!esFecha(body.desde) || !esFecha(body.hasta) || body.hasta < body.desde || body.hasta > sumarDias(body.desde, 31)) return error400('Fechas inválidas')
      return NextResponse.json({ cambios: await sincronizar(body.desde, body.hasta) })
    }
    const usuario = await exigirServicios('editar')
    if (usuario instanceof NextResponse) return usuario
    const campos = limpiar(body.campos)
    if (!esId(body.id) || !campos) return error400('Cambios inválidos')
    return NextResponse.json(await actualizar(body.id, campos, usuario))
  } catch (e) {
    return error500('POST /api/servicios/programacion/odoo', e)
  }
}
