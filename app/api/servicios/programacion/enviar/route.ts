import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { faltaSql } from '@/lib/servicios/marcas'
import { MAX_CAMBIOS, type FilaProgramacion } from '@/lib/servicios/programacion'
import { enviar, revisar } from '@/lib/servicios/programacionOdoo'
import { error400, error500, exigirServicios, FALTA_SQL, TABLA } from '@/lib/servicios/programacionServidor'

const esId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0

// { revisar: [ids] } comprueba contra Odoo sin crear nada.
// { id } envía UNA fila: la pantalla las manda de a una, así cada pedido es
// corto y se ve el avance.
export async function POST(request: NextRequest) {
  try {
    const usuario = await exigirServicios('editar')
    if (usuario instanceof NextResponse) return usuario
    const body = await request.json().catch(() => null) ?? {}

    if (Array.isArray(body.revisar)) {
      if (!body.revisar.every(esId) || body.revisar.length > MAX_CAMBIOS) return error400('Filas inválidas')
      const { data, error } = await createAdminClient().from(TABLA).select('*').in('id', body.revisar)
      if (error) throw new Error(faltaSql(error) ? FALTA_SQL : error.message)
      return NextResponse.json({ filas: await revisar((data ?? []) as FilaProgramacion[]) })
    }

    if (!esId(body.id)) return error400('Fila inválida')
    return NextResponse.json(await enviar(body.id, usuario, body.acepta_duplicado === true))
  } catch (e) {
    return error500('POST /api/servicios/programacion/enviar', e)
  }
}
