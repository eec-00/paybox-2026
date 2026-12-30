// ============================================================================
// Programación semanal ⇄ Odoo (solo servidor): mantiene iguales los servicios
// ya enviados.
//
// - De PayBox a Odoo: se escribe primero en Odoo, sobre la misma orden, y solo
//   si lo acepta se guarda aquí.
// - De Odoo a PayBox: se compara con lo último que se leyó (`odoo_datos`) y se
//   trae lo que cambió. Si algo falla a medias en el sentido contrario, esta
//   lectura lo corrige sola.
//
// Manda la tarea (el servicio que se ve en Trailers y en la app del
// conductor); el cliente sale de la orden, y el tamaño y la carga, del producto.
// ============================================================================

import { createAdminClient } from '@/lib/supabase/admin'
import { odooAuth, odooCall } from '@/lib/odoo'
import { ALL_HITO_FIELDS, getHitosForTask, TIPO_FIELDS } from './hitos'
import { faltaSql } from './marcas'
import {
  camionesDeOdoo, CAMPOS_FLUJO, cambiosDeOdoo, cargaDeHoja, clasificar, horaDecimal, horaDeDecimal, mismoValor, normalizarPlaca, OBLIGATORIOS,
  SERVICIO_DE_FLUJO, servicioDeHoja, situacion, tamanioDeHoja, type Camion, type CampoOdoo, type DatosOdoo, type FilaProgramacion, type Flujo,
} from './programacion'
import {
  almacenDe, buscarAgencia, cargarListas, cargarVariantes, catalogos, clientesPorNombre, conductorDe, varianteDe, vehiculoDe, type Ref,
} from './programacionOdoo'
import { FALTA_SQL, TABLA } from './programacionServidor'

type Admin = ReturnType<typeof createAdminClient>
type Cambios = Partial<DatosOdoo>

interface Orden { id: number; name: string; state: string; partner_id: Ref; client_order_ref: string | false }
interface Linea { id: number; order_id: Ref; product_id: Ref; qty_invoiced: number }
type Tarea = Record<string, unknown> & { id: number; sale_line_id: Ref; stage_id: Ref }

/** Un servicio tal como está ahora en Odoo. */
interface EnOdoo {
  orden: Orden
  tarea: Tarea
  linea: Linea | null
  cancelado: boolean
  datos: Cambios
}

const FLUJOS = Object.entries(CAMPOS_FLUJO) as [Flujo, string][]
const CAMPOS_TAREA = [
  'sale_line_id', 'stage_id', 'x_studio_fecha_de_la_programacin', 'x_studio_placa', 'x_studio_placa_carreta', 'x_studio_conductor',
  'x_studio_almacen_de_retiro', 'x_studio_almacen_de_destino', 'x_studio_nmero_de_contenedor', 'x_studio_referenciabooking',
  'x_studio_hora_de_cita', 'x_studio_agencia', ...FLUJOS.map(([, c]) => c),
]

const texto = (v: unknown): string | null => (Array.isArray(v) ? String(v[1] ?? '') : typeof v === 'string' ? v : '').trim() || null

// ─── Leer de Odoo ────────────────────────────────────────────────────────────

/** Lee los servicios de esas filas. Las que no se encuentran no vienen en el resultado. */
async function leer(uid: number, filas: FilaProgramacion[]): Promise<Map<number, EnOdoo>> {
  const conOrden = filas.filter((f) => f.odoo_order_id || f.codigo)
  if (!conOrden.length) return new Map()
  // De a uno: Odoo rechaza los pedidos (429) si le llegan varios a la vez
  const listas = await cargarListas()
  const variantes = await cargarVariantes()
  const ordenes = await odooCall<Orden[]>(uid, 'sale.order', 'search_read', [[
    '|', ['id', 'in', conOrden.flatMap((f) => f.odoo_order_id ?? [])], ['name', 'in', conOrden.flatMap((f) => (f.odoo_order_id ? [] : f.codigo!))],
  ]], { fields: ['name', 'state', 'partner_id', 'client_order_ref'] })
  if (!ordenes.length) return new Map()
  const lineas = await odooCall<Linea[]>(uid, 'sale.order.line', 'search_read', [[['order_id', 'in', ordenes.map((o) => o.id)]]],
    { fields: ['order_id', 'product_id', 'qty_invoiced'], order: 'id asc' })
  // Las subtareas (devolución de vacío) también apuntan a la línea: se excluyen
  const tareas = await odooCall<Tarea[]>(uid, 'project.task', 'search_read', [[
    '|', ['id', 'in', conOrden.flatMap((f) => f.odoo_task_id ?? [])],
    '&', ['sale_line_id', 'in', lineas.map((l) => l.id)], ['parent_id', '=', false],
  ]], { fields: CAMPOS_TAREA, order: 'id asc', context: { active_test: false } })

  const porId = new Map(variantes.map((v) => [v.id, v.atributos]))
  const placas = new Map(listas.vehiculos.map((v) => [v.id, normalizarPlaca(v.license_plate || '')]))
  // El nombre de un vehículo es «Marca/Modelo/PLACA»
  const placa = (v: unknown) => (Array.isArray(v) ? placas.get(v[0]) || normalizarPlaca(String(v[1]).split('/').pop()) || null : null)

  const resultado = new Map<number, EnOdoo>()
  for (const f of conOrden) {
    const orden = ordenes.find((o) => (f.odoo_order_id ? o.id === f.odoo_order_id : o.name === f.codigo))
    if (!orden) continue
    const suyas = lineas.filter((l) => l.order_id && l.order_id[0] === orden.id)
    const linea = suyas.find((l) => l.product_id && porId.has(l.product_id[0])) ?? null
    const tarea = tareas.find((t) => t.id === f.odoo_task_id) ?? tareas.find((t) => t.sale_line_id && suyas.some((l) => l.id === (t.sale_line_id as [number, string])[0]))
    if (!tarea) continue

    const atributos = linea?.product_id ? porId.get(linea.product_id[0]) : undefined
    const activos = FLUJOS.filter(([, c]) => tarea[c] === true)
    const servicio = activos.length === 1 ? SERVICIO_DE_FLUJO[activos[0][0]] : servicioDeHoja(atributos?.['Tipo de Servicio'])
    const tamanio = tamanioDeHoja(atributos?.['Modalidad de Carga'])
    const carga = cargaDeHoja(atributos?.['Tipo de Carga'])
    const fecha = texto(tarea.x_studio_fecha_de_la_programacin)?.slice(0, 10)
    resultado.set(f.id, {
      orden, tarea, linea,
      cancelado: orden.state === 'cancel' || !!(tarea.stage_id && /cancel/i.test(tarea.stage_id[1])),
      datos: {
        // Sin fecha en Odoo, la fila se queda en su día
        ...(fecha ? { fecha } : {}),
        placa: placa(tarea.x_studio_placa),
        placa_carreta: placa(tarea.x_studio_placa_carreta),
        cliente: texto(orden.partner_id),
        conductor: texto(tarea.x_studio_conductor),
        almacen_retiro: texto(tarea.x_studio_almacen_de_retiro),
        destino: texto(tarea.x_studio_almacen_de_destino),
        contenedor: texto(tarea.x_studio_nmero_de_contenedor),
        referencia: texto(tarea.x_studio_referenciabooking) ?? texto(orden.client_order_ref),
        hora_cita: horaDeDecimal(tarea.x_studio_hora_de_cita),
        agencia: texto(tarea.x_studio_agencia),
        // Lo que no se reconoce no se toca
        ...(servicio ? { tipo_servicio: servicio } : {}),
        ...(tamanio ? { tamanio } : {}),
        ...(carga ? { tipo_carga: carga } : {}),
      },
    })
  }
  return resultado
}

// ─── Traer a la programación ─────────────────────────────────────────────────

/**
 * En la hoja, un servicio de dos días está en dos filas con el mismo código.
 * Solo una puede seguir a Odoo (la del día del servicio): si no, las dos
 * terminarían iguales.
 */
async function repetidas(admin: Admin, filas: FilaProgramacion[], enOdoo: Map<number, EnOdoo>): Promise<Set<number>> {
  const sinEnlazar = filas.filter((f) => !f.odoo_order_id && f.codigo && enOdoo.has(f.id))
  if (!sinEnlazar.length) return new Set()
  const { data, error } = await admin.from(TABLA).select('id, codigo, fecha, odoo_order_id').in('codigo', sinEnlazar.map((f) => f.codigo!))
  if (error) throw new Error(error.message)
  const todas = (data ?? []) as Pick<FilaProgramacion, 'id' | 'codigo' | 'fecha' | 'odoo_order_id'>[]
  return new Set(sinEnlazar.filter((f) => {
    const mismas = todas.filter((x) => x.codigo === f.codigo)
    if (mismas.length < 2) return false
    const delDia = mismas.filter((x) => x.fecha === enOdoo.get(f.id)!.datos.fecha)
    return mismas.some((x) => x.odoo_order_id) || Math.min(...delDia.map((x) => x.id)) !== f.id
  }).map((f) => f.id))
}

/** Al cambiar de día, intercambia lugar con la fila libre que ese camión tenía allá. */
export async function acomodarDia(admin: Admin, placa: string | null, origen: string, destino: string) {
  if (!placa) return
  const { data } = await admin.from(TABLA).select('*').eq('fecha', destino).eq('placa', placa).eq('envio_estado', 'pendiente')
  const libre = ((data ?? []) as FilaProgramacion[]).find((x) => situacion(x).tipo === 'vacia' && !x.sub_cliente && !x.observacion)
  if (libre) await admin.from(TABLA).update({ fecha: origen }).eq('id', libre.id).eq('updated_at', libre.updated_at)
}

/** Si el día todavía no existe, se crea completo: si no, quedaría con una sola fila. */
export async function asegurarDia(admin: Admin, fecha: string, usuario: string | null) {
  await crearDias(admin, fecha, fecha, usuario)
}

/** Crea los días que falten con los camiones que hay en Odoo. Devuelve cuántas filas creó. */
export async function crearDias(admin: Admin, desde: string, hasta: string, usuario: string | null): Promise<number> {
  const base = { p_desde: desde, p_hasta: hasta, p_usuario: usuario }
  const { data: guardados, error: errorCamiones } = await admin.from('programacion_camiones').select('*')
  if (errorCamiones) throw new Error(faltaSql(errorCamiones) ? FALTA_SQL : errorCamiones.message)
  // Si Odoo no responde, la semana se crea igual con los guardados
  const enOdoo = await catalogos(false).catch((e) => { console.error('Camiones de Odoo:', e instanceof Error ? e.message : e); return null })
  const placas = enOdoo && camionesDeOdoo(enOdoo, (guardados ?? []) as Camion[]).map((c) => c.placa)
  let r = await admin.rpc('programacion_crear_dias', { ...base, p_placas: placas?.length ? placas : null })
  // PGRST202: todavía no se corrió 20261230000001; la función anterior usa los guardados
  if (r.error?.code === 'PGRST202') r = await admin.rpc('programacion_crear_dias', base)
  if (r.error) throw new Error(faltaSql(r.error) || r.error.code === 'PGRST202' ? FALTA_SQL : r.error.message)
  return Number(r.data ?? 0)
}

/** Guarda en la fila lo que cambió en Odoo. Devuelve los campos que cambiaron, o null si otra persona la tocó en ese momento. */
async function traer(admin: Admin, f: FilaProgramacion, o: EnOdoo): Promise<{ fila: FilaProgramacion; cambios: Cambios } | null> {
  const cambios = cambiosDeOdoo(f, o.datos)
  const previo = f.odoo_datos
  const alDia = previo && !Object.keys(cambios).length && f.odoo_order_id === o.orden.id && f.odoo_task_id === o.tarea.id &&
    f.codigo === o.orden.name && !!f.odoo_cancelado === o.cancelado &&
    Object.entries(o.datos).every(([c, v]) => (previo[c as CampoOdoo] ?? null) === v)
  if (alDia) return { fila: f, cambios }

  if (cambios.fecha) await asegurarDia(admin, cambios.fecha, null)
  const { data, error } = await admin.from(TABLA).update({
    ...cambios, codigo: o.orden.name, odoo_order_id: o.orden.id, odoo_task_id: o.tarea.id, odoo_cancelado: o.cancelado,
    odoo_datos: { ...previo, ...o.datos }, updated_at: new Date().toISOString(),
  }).eq('id', f.id).eq('updated_at', f.updated_at).select('*').maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  if (cambios.fecha) await acomodarDia(admin, (data as FilaProgramacion).placa, f.fecha, cambios.fecha)
  return { fila: data as FilaProgramacion, cambios }
}

export interface Sincronizada { codigo: string; campos: CampoOdoo[]; cancelada: boolean }

/** Trae a la programación lo que cambió en Odoo en esos días. */
export async function sincronizar(desde: string, hasta: string): Promise<Sincronizada[]> {
  const admin = createAdminClient()
  const { data, error } = await admin.from(TABLA).select('*').gte('fecha', desde).lte('fecha', hasta).eq('envio_estado', 'enviado')
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as FilaProgramacion[]

  const uid = await odooAuth()
  // Servicios que en Odoo pasaron a estos días, pero aquí siguen en otra semana
  const delRango = await odooCall<{ id: number }[]>(uid, 'project.task', 'search_read',
    [[['x_studio_fecha_de_la_programacin', '>=', desde], ['x_studio_fecha_de_la_programacin', '<=', hasta], ['parent_id', '=', false]]], { fields: ['id'] })
  const conocidas = new Set(filas.map((f) => f.odoo_task_id))
  const otras = delRango.map((t) => t.id).filter((id) => !conocidas.has(id))
  if (otras.length) {
    const { data: mudadas, error: e } = await admin.from(TABLA).select('*').in('odoo_task_id', otras).eq('envio_estado', 'enviado')
    if (e) throw new Error(e.message)
    filas.push(...(mudadas ?? []) as FilaProgramacion[])
  }
  if (!filas.length) return []

  const enOdoo = await leer(uid, filas)
  const saltar = await repetidas(admin, filas, enOdoo)
  const resultado: Sincronizada[] = []
  const una = async (f: FilaProgramacion) => {
    const o = enOdoo.get(f.id)
    if (saltar.has(f.id)) return
    if (!o) {
      // Estaba enlazada y ya no existe: la eliminaron en Odoo
      if (!f.odoo_order_id || f.odoo_cancelado) return
      const { error: e } = await admin.from(TABLA).update({ odoo_cancelado: true, updated_at: new Date().toISOString() }).eq('id', f.id).eq('updated_at', f.updated_at)
      if (e) throw new Error(e.message)
      resultado.push({ codigo: f.codigo ?? '', campos: [], cancelada: true })
      return
    }
    const r = await traer(admin, f, o)
    const campos = r ? Object.keys(r.cambios) as CampoOdoo[] : []
    const cancelada = !!r && o.cancelado && !f.odoo_cancelado
    if (campos.length || cancelada) resultado.push({ codigo: o.orden.name, campos, cancelada })
  }
  // Las que cambian de día van al final y de a una: acomodan otras filas
  const mudan = (f: FilaProgramacion) => { const o = enOdoo.get(f.id); return !!o && 'fecha' in cambiosDeOdoo(f, o.datos) }
  const quietas = filas.filter((f) => !mudan(f))
  for (let i = 0; i < quietas.length; i += 10) await Promise.all(quietas.slice(i, i + 10).map(una))
  for (const f of filas.filter(mudan)) await una(f)
  return resultado
}

// ─── Cambiar en Odoo ─────────────────────────────────────────────────────────

export type ResultadoCambio = { ok: true; avisos: string[] } | { ok: false; error: string }

const NOMBRES = new Map<string, string>(OBLIGATORIOS)

/** Cambia un servicio ya enviado: la misma orden y tarea en Odoo, y la fila. */
export async function actualizar(id: number, pedidos: Cambios, usuario: string): Promise<ResultadoCambio> {
  const admin = createAdminClient()
  const { data, error } = await admin.from(TABLA).select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  const f = data as FilaProgramacion | null
  if (!f) return { ok: false, error: 'La fila ya no existe' }
  if (f.envio_estado !== 'enviado') return { ok: false, error: 'Este servicio todavía no terminó de enviarse a Odoo' }

  // Primero, ponerse al día con Odoo: que no se pise lo que alguien cambió allá
  const uid = await odooAuth()
  const antes = (await leer(uid, [f])).get(id)
  if (!antes) return { ok: false, error: `No se encontró ${f.codigo} en Odoo` }
  if ((await repetidas(admin, [f], new Map([[id, antes]]))).has(id)) {
    return { ok: false, error: `${f.codigo} está en dos filas. Cámbialo en la del ${antes.datos.fecha?.split('-').reverse().join('/') ?? 'día del servicio'}` }
  }
  const primeraVez = !f.odoo_datos
  const traido = await traer(admin, f, antes)
  if (!traido) return { ok: false, error: 'Alguien acaba de cambiar esta fila. Revísala y vuelve a intentarlo' }
  if (antes.cancelado) return { ok: false, error: `${antes.orden.name} está cancelada en Odoo` }
  const pisados = primeraVez ? [] : (Object.keys(pedidos) as CampoOdoo[]).filter((c) => c in traido.cambios && !mismoValor(c, traido.cambios[c]!, pedidos[c]!))
  if (pisados.length) {
    return { ok: false, error: `En Odoo acaban de poner otro valor: ${pisados.map((c) => `«${traido.cambios[c] ?? 'vacío'}»`).join(', ')}. Ya se ve en la tabla; vuelve a cambiarlo si hace falta` }
  }

  const nueva: FilaProgramacion = { ...traido.fila, ...pedidos, fecha: pedidos.fecha ?? traido.fila.fecha }
  const cambian = new Set((Object.keys(pedidos) as CampoOdoo[]).filter((c) => !mismoValor(c, pedidos[c]!, antes.datos[c] ?? null)))
  const avisos: string[] = []
  if (cambian.size) {
    const r = await escribir(uid, antes, nueva, cambian, avisos)
    if (r) return { ok: false, error: r }
  }

  // Lo que quedó de verdad en Odoo
  const ahora = (await leer(uid, [traido.fila])).get(id)
  const sinGuardar = [...cambian].filter((c) => {
    if (c === 'hora_cita' && horaDecimal(nueva.hora_cita) === null) return false
    return !ahora || !mismoValor(c, ahora.datos[c] ?? null, nueva[c])
  })
  if (sinGuardar.length) {
    return { ok: false, error: `Odoo no guardó: ${sinGuardar.map((c) => (NOMBRES.get(c) ?? c).toLowerCase().replaceAll('_', ' ')).join(', ')}. Revisa ${antes.orden.name} en Odoo` }
  }
  if (pedidos.fecha && pedidos.fecha !== traido.fila.fecha) await asegurarDia(admin, pedidos.fecha, usuario)
  const { error: errorGuardar } = await admin.from(TABLA)
    .update({ ...pedidos, odoo_cancelado: false, odoo_datos: { ...traido.fila.odoo_datos, ...ahora!.datos }, updated_at: new Date().toISOString(), updated_by: usuario }).eq('id', id)
  if (errorGuardar) throw new Error(errorGuardar.message)
  if (pedidos.fecha && pedidos.fecha !== traido.fila.fecha) await acomodarDia(admin, nueva.placa, traido.fila.fecha, pedidos.fecha)
  return { ok: true, avisos }
}

/**
 * Elimina un servicio ya enviado: cancela su orden en Odoo, archiva su tarea
 * (así sale de Trailers y de la app del conductor) y quita la fila. En Odoo no
 * se borra nada: desde allá se puede recuperar.
 */
export async function eliminarEnviado(f: FilaProgramacion, usuario: string): Promise<ResultadoCambio> {
  const admin = createAdminClient()
  const uid = await odooAuth()
  const o = (await leer(uid, [f])).get(f.id)
  if (!o) return { ok: false, error: `No se encontró ${f.codigo} en Odoo` }
  if ((await repetidas(admin, [f], new Map([[f.id, o]]))).has(f.id)) {
    return { ok: false, error: `${f.codigo} está en dos filas. Elimínalo en la del ${o.datos.fecha?.split('-').reverse().join('/') ?? 'día del servicio'}` }
  }
  const { name, id: ordenId } = o.orden
  const facturadas = await odooCall<{ id: number }[]>(uid, 'sale.order.line', 'search_read', [[['order_id', '=', ordenId], ['qty_invoiced', '>', 0]]], { fields: ['id'] })
  if (facturadas.length) return { ok: false, error: `${name} ya está facturada: tiene que verlo facturación en Odoo` }
  if (o.tarea.stage_id && /finaliz|factur/i.test(o.tarea.stage_id[1])) return { ok: false, error: `${name} ya terminó (${o.tarea.stage_id[1]}): no se puede eliminar` }
  if (await empezado(uid, o.tarea.id)) return { ok: false, error: `El conductor ya empezó ${name}. Si igual hay que eliminarlo, usa primero «Reiniciar servicio» en Trailers` }

  const avisos: string[] = []
  if (o.orden.state !== 'cancel') {
    const estado = async () => (await odooCall<{ state: string }[]>(uid, 'sale.order', 'read', [[ordenId]], { fields: ['state'] }))[0]?.state
    let fallo = 'Odoo no dejó cancelar la orden'
    try {
      await odooCall(uid, 'sale.order', 'action_cancel', [[ordenId]], { context: { disable_cancel_warning: true } })
    } catch (e) { fallo = mensaje(e) }
    // Vale lo que quedó en Odoo: pudo cancelarse aunque se perdiera la respuesta
    if (await estado() !== 'cancel') return { ok: false, error: `${fallo}. ${name} sigue vigente` }
  }
  try {
    const subtareas = await odooCall<{ id: number }[]>(uid, 'project.task', 'search_read', [[['parent_id', '=', o.tarea.id]]], { fields: ['id'] })
    await odooCall(uid, 'project.task', 'write', [[o.tarea.id, ...subtareas.map((t) => t.id)], { active: false }])
  } catch (e) {
    console.error(`${name}: no se pudo archivar la tarea:`, mensaje(e))
    avisos.push(`${name} quedó cancelado, pero su tarea sigue visible en Trailers y para el conductor. Archívala en Odoo`)
  }

  const { error } = await admin.from(TABLA).delete().eq('id', f.id)
  if (error) throw new Error(`${name} ya se canceló en Odoo, pero la fila no se pudo quitar: ${error.message}`)
  if (f.placa) await dejarLibre(admin, f, usuario)
  return { ok: true, avisos }
}

/** ¿El conductor ya marcó algún hito? */
async function empezado(uid: number, tareaId: number): Promise<boolean> {
  const campos = Object.keys(await odooCall<Record<string, unknown>>(uid, 'project.task', 'fields_get', [[...TIPO_FIELDS, ...ALL_HITO_FIELDS]], { attributes: ['type'] }))
  const [tarea] = await odooCall<Record<string, unknown>[]>(uid, 'project.task', 'read', [[tareaId]], { fields: campos })
  return !!tarea && getHitosForTask(tarea).some((h) => Number(tarea[h.field]) > 0)
}

/** Si era lo único de ese camión en el día, el camión vuelve a quedar libre en su lugar. */
async function dejarLibre(admin: Admin, f: FilaProgramacion, usuario: string) {
  const { data: otras, error } = await admin.from(TABLA).select('id').eq('fecha', f.fecha).eq('placa', f.placa!).limit(1)
  if (error || otras?.length) return
  const { data: camion } = await admin.from('programacion_camiones').select('conductor').eq('placa', f.placa!).maybeSingle()
  // Fila nueva y no la misma: la orden cancelada quedó marcada con el número de la anterior
  const { error: e } = await admin.from(TABLA).insert({ fecha: f.fecha, orden: f.orden, placa: f.placa, conductor: camion?.conductor ?? f.conductor, updated_by: usuario })
  if (e) console.error(`No se pudo dejar libre ${f.placa}:`, e.message)
}

/** Escribe en Odoo solo lo que cambia. Devuelve qué lo impide; en ese caso no escribió nada. */
async function escribir(uid: number, o: EnOdoo, f: FilaProgramacion, cambian: Set<CampoOdoo>, avisos: string[]): Promise<string | null> {
  const vacio = [...cambian].find((c) => (c === 'fecha' || NOMBRES.has(c)) && !f[c])
  if (vacio) return `${NOMBRES.get(vacio) ?? 'FECHA'} no puede quedar vacío`

  const [l, variantes] = [await cargarListas(), await cargarVariantes()]
  const orden: Record<string, unknown> = {}
  const extrasOrden: Record<string, unknown> = {}
  const tarea: Record<string, unknown> = {}
  let varianteId: number | null = null

  if (cambian.has('fecha')) tarea.x_studio_fecha_de_la_programacin = f.fecha
  if (cambian.has('placa')) {
    const v = vehiculoDe(l, f.placa)
    if (!v) return `La placa ${f.placa} no existe en Odoo`
    tarea.x_studio_placa = v.id
  }
  if (cambian.has('placa_carreta')) {
    const v = f.placa_carreta ? vehiculoDe(l, f.placa_carreta) : null
    if (f.placa_carreta && !v) return `La carreta ${f.placa_carreta} no existe en Odoo`
    tarea.x_studio_placa_carreta = v?.id ?? false
  }
  if (cambian.has('conductor')) {
    const c = conductorDe(l, f.conductor)
    if (!c) return `El conductor «${f.conductor}» no existe en Odoo. Elígelo de la lista`
    tarea.x_studio_conductor = c.id
  }
  if (cambian.has('almacen_retiro')) {
    const a = almacenDe(l, f.almacen_retiro)
    if (!a) return `El almacén de retiro «${f.almacen_retiro}» no existe en Odoo. Elígelo de la lista`
    tarea.x_studio_almacen_de_retiro = extrasOrden.x_studio_almacn_de_retiro = a.id
  }
  const destino = almacenDe(l, f.destino)
  if (cambian.has('destino')) {
    if (!destino) return `El destino «${f.destino}» no existe en Odoo. Elígelo de la lista`
    tarea.x_studio_almacen_de_destino = extrasOrden.x_studio_almacn_de_destino = destino.id
  }
  if (cambian.has('contenedor')) tarea.x_studio_nmero_de_contenedor = extrasOrden.x_studio_nmero_de_contenedor = f.contenedor ?? false
  if (cambian.has('referencia')) tarea.x_studio_referenciabooking = orden.client_order_ref = f.referencia ?? false
  // «RETIRO» y otros textos no son una hora: en Odoo queda sin hora
  if (cambian.has('hora_cita')) tarea.x_studio_hora_de_cita = horaDecimal(f.hora_cita) ?? false
  if (cambian.has('agencia')) {
    const a = f.agencia ? await buscarAgencia(uid, l.relacionAgencia, f.agencia) : null
    if (f.agencia && !a) return `La agencia «${f.agencia}» no existe en Odoo`
    tarea.x_studio_agencia = a ?? false
  }
  if (cambian.has('cliente')) {
    const c = (await clientesPorNombre(uid, [f], l)).get(f.cliente!)
    if (!c) return `El cliente «${f.cliente}» no existe en Odoo. Elígelo de la lista`
    orden.partner_id = tarea.partner_id = c
  }

  // El producto depende del servicio, el tamaño, la carga y la zona del destino
  const cambiaTipo = cambian.has('tipo_servicio') || cambian.has('tamanio') || cambian.has('tipo_carga')
  if (cambiaTipo || cambian.has('destino')) {
    const c = clasificar(f)
    if ('error' in c) return c.error
    if (!destino) return `El destino «${f.destino}» no existe en Odoo. Elígelo de la lista`
    if (!destino.zona) return `El destino «${f.destino}» no tiene distrito en Odoo, y sin eso no se sabe la zona`
    const v = varianteDe(variantes, c, destino.zona)
    if (!v) return `Odoo no tiene el producto ${c.tipoServicio} | ${c.modalidad} | ${c.tipoCarga} | ${destino.zona}`
    if (!o.linea) return `No se encontró el producto de transporte en ${o.orden.name}`
    if (!o.linea.product_id || o.linea.product_id[0] !== v.id) varianteId = v.id
    if (cambiaTipo) for (const [flujo, campo] of FLUJOS) tarea[campo] = flujo === c.flujo
  }

  if (varianteId || orden.partner_id) {
    if (o.linea && o.linea.qty_invoiced > 0) return `${o.orden.name} ya está facturada: ese cambio tiene que verlo facturación en Odoo`
    avisos.push(`Revisa el precio de ${o.orden.name} en Odoo: cambió el ${orden.partner_id ? 'cliente' : 'tipo de servicio o la zona'}`)
  }

  // La orden va primero: es la que Odoo puede rechazar (bloqueada, facturada)
  if (Object.keys(orden).length) await odooCall(uid, 'sale.order', 'write', [[o.orden.id], orden])
  if (varianteId) {
    // Lo que se haya movido al reabrir vuelve a su valor; lo pedido manda
    const { restaurar, repetida } = await cambiarProducto(uid, o, varianteId)
    for (const [campo, valor] of Object.entries(restaurar)) if (!(campo in tarea)) tarea[campo] = valor
    if (repetida) avisos.push(`Odoo creó otra tarea para ${o.orden.name} al volver a confirmarla. Elimina la repetida en Odoo`)
  }
  if (Object.keys(tarea).length) await odooCall(uid, 'project.task', 'write', [[o.tarea.id], tarea])
  if (Object.keys(extrasOrden).length) {
    // Copia de lo que ya está en la tarea, que es la que se usa: si la orden no la acepta, no se frena el cambio
    try { await odooCall(uid, 'sale.order', 'write', [[o.orden.id], extrasOrden]) } catch (e) {
      console.error(`${o.orden.name}: no se pudieron escribir los campos de la orden:`, e instanceof Error ? e.message : e)
    }
  }
  return null
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\.+$/, '')

/**
 * Cambia el producto de la línea. Odoo no lo permite en un servicio confirmado,
 * así que se hace como a mano: cancelar, pasar a borrador, cambiar y volver a
 * confirmar. La orden conserva su código, y la línea, su tarea.
 *
 * Devuelve los datos de la tarea que alguna automatización de Odoo movió en el
 * camino (por ejemplo, la etapa a «Cancelado»), con el valor que tenían.
 */
async function cambiarProducto(uid: number, o: EnOdoo, varianteId: number): Promise<{ restaurar: Record<string, unknown>; repetida: boolean }> {
  const ids = [o.orden.id]
  const escribirProducto = () => odooCall(uid, 'sale.order.line', 'write', [[o.linea!.id], { product_id: varianteId }])
  const estado = async () => (await odooCall<{ state: string }[]>(uid, 'sale.order', 'read', [ids], { fields: ['state'] }))[0]?.state
  const confirmada = (s: string | undefined) => s === 'sale' || s === 'done'

  const [linea] = await odooCall<{ product_updatable?: boolean }[]>(uid, 'sale.order.line', 'read', [[o.linea!.id]], { fields: ['product_updatable'] })
  if (linea?.product_updatable) {
    await escribirProducto()
    return { restaurar: {}, repetida: false }
  }

  try {
    // Sin ese contexto, Odoo abre una ventana de confirmación en vez de cancelar
    await odooCall(uid, 'sale.order', 'action_cancel', [ids], { context: { disable_cancel_warning: true } })
    if (await estado() !== 'cancel') throw new Error('Odoo no dejó reabrir la orden')
    await odooCall(uid, 'sale.order', 'action_draft', [ids])
    await escribirProducto()
    await odooCall(uid, 'sale.order', 'action_confirm', [ids])
    if (!confirmada(await estado())) throw new Error('Odoo no volvió a confirmar la orden')
  } catch (e) {
    // Que nunca quede cancelada o en borrador por un cambio que falló a la mitad
    let quedo: string | undefined
    try {
      quedo = await estado()
      if (quedo === 'cancel') await odooCall(uid, 'sale.order', 'action_draft', [ids])
      if (!confirmada(quedo)) await odooCall(uid, 'sale.order', 'action_confirm', [ids])
      quedo = await estado()
      const { restaurar } = await movidos(uid, o)
      if (Object.keys(restaurar).length) await odooCall(uid, 'project.task', 'write', [[o.tarea.id], restaurar])
    } catch (e2) {
      console.error(`${o.orden.name}: no se pudo dejar como estaba:`, mensaje(e2))
    }
    throw new Error(confirmada(quedo)
      ? `${mensaje(e)}. ${o.orden.name} sigue confirmada en Odoo`
      : `${mensaje(e)}. OJO: ${o.orden.name} quedó sin confirmar en Odoo; ábrela allá y confírmala`)
  }
  return movidos(uid, o)
}

/** Qué cambió en la tarea respecto de como estaba, y si la orden terminó con más de una. */
async function movidos(uid: number, o: EnOdoo): Promise<{ restaurar: Record<string, unknown>; repetida: boolean }> {
  const tareas = await odooCall<Tarea[]>(uid, 'project.task', 'search_read',
    [['|', ['id', '=', o.tarea.id], '&', ['sale_line_id', '=', o.linea!.id], ['parent_id', '=', false]]], { fields: CAMPOS_TAREA, context: { active_test: false } })
  const ahora = tareas.find((t) => t.id === o.tarea.id)
  if (!ahora) throw new Error('La tarea del servicio ya no está en Odoo')
  const crudo = (v: unknown) => (Array.isArray(v) ? v[0] : v) ?? false
  return {
    restaurar: Object.fromEntries(CAMPOS_TAREA.filter((c) => crudo(ahora[c]) !== crudo(o.tarea[c])).map((c) => [c, crudo(o.tarea[c])])),
    repetida: tareas.length > 1,
  }
}
