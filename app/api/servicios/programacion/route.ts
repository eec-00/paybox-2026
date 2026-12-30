import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { faltaSql } from '@/lib/servicios/marcas'
import {
  CAMPOS, CAMPOS_LIBRES, COLOR_VALIDO, estaBloqueada, limpiarValor, MAX_CAMBIOS, normalizarPlaca, seCambiaEnOdoo,
  type Campo, type FilaProgramacion,
} from '@/lib/servicios/programacion'
import { acomodarDia, asegurarDia, crearDias, eliminarEnviado } from '@/lib/servicios/programacionSync'
import { error400, error500, esFecha, esId, exigirServicios, FALTA_SQL, TABLA } from '@/lib/servicios/programacionServidor'

type Admin = ReturnType<typeof createAdminClient>
type ErrorDb = { code?: string; message: string } | null

const esCampo = (x: string): x is Campo => (CAMPOS as readonly string[]).includes(x)

/** PGRST202 = no existe la función */
function revisarError(error: ErrorDb) {
  if (error) throw new Error(faltaSql(error) || error.code === 'PGRST202' ? FALTA_SQL : error.message)
}

function limpiarCampos(campos: unknown): Partial<Record<Campo, string | null>> | null {
  if (!campos || typeof campos !== 'object') return null
  const entradas = Object.entries(campos)
  if (!entradas.length || !entradas.every(([k]) => esCampo(k))) return null
  return Object.fromEntries(entradas.map(([k, v]) => [k, limpiarValor(k as Campo, v)]))
}

/** Guarda los cambios de una fila. Devuelve la fila, o null si ya no se puede tocar. */
async function editarFila(admin: Admin, id: number, campos: Partial<Record<Campo | 'fecha', string | null>>, usuario: string) {
  const soloNotas = Object.keys(campos).every((c) => CAMPOS_LIBRES.has(c as Campo))
  const base = { ...campos, updated_at: new Date().toISOString(), updated_by: usuario }
  const consulta = soloNotas
    ? admin.from(TABLA).update(base).eq('id', id)
    // La condición va en el mismo UPDATE: si alguien la está enviando, no se toca
    : admin.from(TABLA).update({ ...base, envio_estado: 'pendiente', envio_error: null })
      .eq('id', id).in('envio_estado', ['pendiente', 'error']).is('codigo', null).is('odoo_order_id', null)
  const { data, error } = await consulta.select('*').maybeSingle()
  revisarError(error)
  return data as FilaProgramacion | null
}

export async function POST(request: NextRequest) {
  try {
    const usuario = await exigirServicios('editar')
    if (usuario instanceof NextResponse) return usuario
    const body = await request.json().catch(() => null) ?? {}
    const admin = createAdminClient()

    switch (body.accion) {
      case 'crear_dias': {
        if (!esFecha(body.desde) || !esFecha(body.hasta)) return error400('Fechas inválidas')
        return NextResponse.json({ creadas: await crearDias(admin, body.desde, body.hasta, usuario) })
      }

      case 'editar': {
        const cambios: unknown = body.cambios
        if (!Array.isArray(cambios) || !cambios.length || cambios.length > MAX_CAMBIOS) return error400(`Se pueden cambiar hasta ${MAX_CAMBIOS} filas a la vez`)
        const limpios = cambios.map((c) => ({ id: c?.id, campos: limpiarCampos(c?.campos) }))
        if (!limpios.every((c) => esId(c.id) && c.campos)) return error400('Cambios inválidos')
        const filas: FilaProgramacion[] = []
        const rechazadas: number[] = []
        for (let i = 0; i < limpios.length; i += 10) {
          await Promise.all(limpios.slice(i, i + 10).map(async ({ id, campos }) => {
            const fila = await editarFila(admin, id, campos!, usuario)
            if (fila) filas.push(fila)
            else rechazadas.push(id)
          }))
        }
        return NextResponse.json({ filas, rechazadas })
      }

      case 'agregar': {
        if (!esFecha(body.fecha) || typeof body.orden !== 'number' || !Number.isFinite(body.orden)) return error400('Fila inválida')
        const campos = body.campos === undefined ? {} : limpiarCampos(body.campos)
        if (!campos) return error400('Fila inválida')
        const { data, error } = await admin.from(TABLA)
          .insert({ ...campos, fecha: body.fecha, orden: body.orden, updated_by: usuario }).select('*').single()
        revisarError(error)
        return NextResponse.json({ fila: data })
      }

      // Cambiar de día algo que todavía no se envió; lo enviado va por /odoo
      case 'mover': {
        if (!esId(body.id) || !esFecha(body.fecha)) return error400('Fila inválida')
        const { data: antes, error } = await admin.from(TABLA).select('fecha').eq('id', body.id).maybeSingle()
        revisarError(error)
        if (antes?.fecha === body.fecha) return NextResponse.json({ ok: true })
        await asegurarDia(admin, body.fecha, usuario)
        const fila = antes && await editarFila(admin, body.id, { fecha: body.fecha }, usuario)
        if (!fila) return NextResponse.json({ error: 'La fila ya se envió a Odoo o fue eliminada' }, { status: 409 })
        await acomodarDia(admin, fila.placa, antes.fecha, body.fecha)
        return NextResponse.json({ ok: true })
      }

      case 'eliminar': {
        if (!esId(body.id)) return error400('Fila inválida')
        const { data: fila, error } = await admin.from(TABLA).select('*').eq('id', body.id).maybeSingle()
        revisarError(error)
        if (!fila) return NextResponse.json({ ok: true })
        if (seCambiaEnOdoo(fila as FilaProgramacion)) {
          // La pantalla tiene que saber que también se cancela en Odoo
          if (body.enOdoo !== true) return NextResponse.json({ error: 'Este servicio ya está en Odoo. Actualiza la página y vuelve a intentarlo' }, { status: 409 })
          const r = await eliminarEnviado(fila as FilaProgramacion, usuario)
          return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: 409 })
        }
        if (estaBloqueada(fila as FilaProgramacion) && !fila.odoo_cancelado) return NextResponse.json({ error: 'Se quedó a medio enviar: vuelve a enviarla y después elimínala' }, { status: 409 })
        const { data: borrada, error: errorBorrar } = await admin.from(TABLA).delete()
          .eq('id', body.id).eq('updated_at', fila.updated_at).select('id').maybeSingle()
        revisarError(errorBorrar)
        if (!borrada) return NextResponse.json({ error: 'Alguien acaba de cambiar esta fila. Revísala y vuelve a intentarlo' }, { status: 409 })
        return NextResponse.json({ ok: true })
      }

      case 'importar': {
        const filas: unknown = body.filas
        if (!Array.isArray(filas) || !filas.length || filas.length > 1000) return error400('Se pueden importar entre 1 y 1000 filas a la vez')
        if (!filas.every((f) => f && esFecha(f.fecha))) return error400('Hay filas sin fecha')
        const limpias = filas.map((f, i) => ({
          ...Object.fromEntries(CAMPOS.map((c) => [c, limpiarValor(c, f[c])])),
          fecha: f.fecha, orden: i + 1, codigo: String(f.codigo ?? '').trim() || null,
        }))
        const { data, error } = await admin.rpc('programacion_importar', { p_filas: limpias, p_usuario: usuario })
        revisarError(error)
        return NextResponse.json({ dias: data ?? [] })
      }

      case 'camion': {
        const placa = normalizarPlaca(body.placa)
        if (!/^[A-Z0-9]{5,8}$/.test(placa)) return error400('Placa inválida')
        // Solo lo que viene: marcar un camión no borra su conductor, ni al revés
        const cambios = {
          ...('conductor' in body ? { conductor: limpiarValor('conductor', body.conductor) } : {}),
          ...(typeof body.activo === 'boolean' ? { activo: body.activo } : {}),
        }
        if (!Object.keys(cambios).length) return error400('Nada que cambiar')
        const { error } = await admin.from('programacion_camiones')
          .upsert({ placa, ...cambios, updated_at: new Date().toISOString(), updated_by: usuario }, { onConflict: 'placa' })
        revisarError(error)
        return NextResponse.json({ ok: true })
      }

      case 'color': {
        const cliente = limpiarValor('cliente', body.cliente)
        if (!cliente) return error400('Falta el cliente')
        const color = String(body.color ?? '').toLowerCase()
        if (body.quitar !== true && !COLOR_VALIDO.test(color)) return error400('Color inválido')
        const { error } = body.quitar === true
          ? await admin.from('programacion_colores').delete().eq('cliente', cliente)
          : await admin.from('programacion_colores').upsert({ cliente, color, updated_at: new Date().toISOString(), updated_by: usuario }, { onConflict: 'cliente' })
        revisarError(error)
        return NextResponse.json({ ok: true })
      }

      default:
        return error400('Acción desconocida')
    }
  } catch (e) {
    return error500('POST /api/servicios/programacion', e)
  }
}
