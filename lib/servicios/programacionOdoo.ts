// ============================================================================
// Programación semanal → Odoo (solo servidor). Mismo resultado que el AppScript
// de la hoja (odoo.gs): orden de venta confirmada + tarea con sus campos.
//
// Contra los servicios duplicados:
// - la fila se toma antes de enviar (dos personas no la envían a la vez);
// - la orden lleva en `origin` el número de fila y su id se guarda apenas se
//   crea: si el envío se corta, el siguiente intento retoma esa orden;
// - se avisa si el servicio ya está en Odoo sin haber salido de PayBox (por
//   ejemplo, porque se envió desde la hoja).
// ============================================================================

import { createAdminClient } from '@/lib/supabase/admin'
import { odooAuth, odooCall } from '@/lib/odoo'
import {
  CAMPOS_FLUJO, clasificar, envioCortado, horaDecimal, normalizar, normalizarPlaca, situacion, zonaDeDistrito,
  type Clasificacion, type FilaProgramacion,
} from './programacion'
import { TABLA } from './programacionServidor'

const PRODUCTO = 'Servicio de transporte'
const CACHE_MS = 10 * 60_000

export type Ref = [number, string] | false

/** Recuerda el resultado unos minutos y comparte la carga entre pedidos simultáneos. */
function conCache<T>(cargar: () => Promise<T>) {
  let guardado: { valor: Promise<T>; vence: number } | null = null
  return (forzar = false): Promise<T> => {
    if (!forzar && guardado && guardado.vence > Date.now()) return guardado.valor
    const nuevo = { valor: cargar(), vence: Date.now() + CACHE_MS }
    guardado = nuevo
    nuevo.valor.catch(() => { if (guardado === nuevo) guardado = null })
    return nuevo.valor
  }
}

// ─── Listas de Odoo ──────────────────────────────────────────────────────────

interface Almacen { id: number; nombre: string; zona: string | null }
export interface Listas {
  clientes: string[]
  almacenes: Almacen[]
  conductores: { id: number; name: string }[]
  vehiculos: { id: number; license_plate: string | false; category_id?: Ref }[]
  agencias: string[]
  relacionAgencia: string | null
}

export const cargarListas = conCache<Listas>(async () => {
  const uid = await odooAuth()
  const conArchivados = { context: { active_test: false } }
  // De a una: Odoo rechaza los pedidos (429) si le llegan varios a la vez
  const clientes = await odooCall<{ name: string | false }[]>(uid, 'res.partner', 'search_read', [[['is_company', '=', true]]], { fields: ['name'], ...conArchivados })
  const almacenes = await odooCall<{ id: number; display_name: string; l10n_pe_district: Ref }[]>(uid, 'res.partner', 'search_read', [[['type', '=', 'delivery']]],
    { fields: ['display_name', 'l10n_pe_district'], order: 'active desc, id asc', ...conArchivados })
  const conductores = await odooCall<{ id: number; name: string }[]>(uid, 'hr.employee', 'search_read', [[]], { fields: ['name'], order: 'name asc' })
  const vehiculos = await odooCall<Listas['vehiculos']>(uid, 'fleet.vehicle', 'search_read', [[]], { fields: ['license_plate', 'category_id'], order: 'license_plate asc' })
  const meta = await odooCall<Record<string, { type: string; relation?: string }>>(uid, 'project.task', 'fields_get', [['x_studio_agencia']], { attributes: ['type', 'relation'] })
  const agencia = meta.x_studio_agencia
  const relacionAgencia = agencia?.type === 'many2one' && agencia.relation ? agencia.relation : null
  // Si apunta a contactos son miles: ahí se sugieren solo las ya usadas
  const agencias = relacionAgencia && relacionAgencia !== 'res.partner'
    ? (await odooCall<{ display_name: string }[]>(uid, relacionAgencia, 'search_read', [[]], { fields: ['display_name'], limit: 500 })).map((a) => a.display_name)
    : []
  return {
    clientes: clientes.map((c) => c.name).filter((n): n is string => !!n),
    almacenes: almacenes.map((a) => ({ id: a.id, nombre: a.display_name, zona: zonaDeDistrito(a.l10n_pe_district ? a.l10n_pe_district[1] : null) })),
    conductores, vehiculos, agencias, relacionAgencia,
  }
})

export interface Catalogos {
  clientes: string[]
  almacenes: { nombre: string; zona: string | null }[]
  conductores: string[]
  placas: string[]
  /** De `placas`, los que jalan carreta: los que salen en la programación */
  tractos: string[]
  carretas: string[]
  agencias: string[]
}

const ordenados = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))

export async function catalogos(forzar: boolean): Promise<Catalogos> {
  const l = await cargarListas(forzar)
  const deTipo = (sirve: (categoria: string) => boolean) => ordenados(l.vehiculos
    .filter((v) => sirve(v.category_id ? v.category_id[1] : '')).map((v) => normalizarPlaca(v.license_plate || '')))
  const placas = (carreta: boolean) => deTipo((c) => /carreta|remolque|trailer/i.test(c) === carreta)
  const tractos = deTipo((c) => /tracto/i.test(c))
  const zonas = new Map(l.almacenes.map((a) => [a.nombre, a.zona] as const).reverse())
  const carretas = placas(true)
  return {
    clientes: ordenados(l.clientes),
    almacenes: ordenados(l.almacenes.map((a) => a.nombre)).map((nombre) => ({ nombre, zona: zonas.get(nombre) ?? null })),
    conductores: ordenados(l.conductores.map((c) => c.name)),
    placas: placas(false),
    tractos,
    // Si los vehículos no tienen categoría, se ofrecen todos
    carretas: carretas.length ? carretas : placas(false),
    agencias: ordenados(l.agencias),
  }
}

// ─── Variantes del producto ──────────────────────────────────────────────────

export type Variante = { id: number; atributos: Record<string, string> }

export const cargarVariantes = conCache<Variante[]>(async () => {
  const uid = await odooAuth()
  const [producto] = await odooCall<{ id: number }[]>(uid, 'product.template', 'search_read', [[['name', '=', PRODUCTO]]], { fields: ['id'], limit: 1 })
  if (!producto) throw new Error(`No se encontró el producto «${PRODUCTO}» en Odoo`)
  const dominio = [[['product_tmpl_id', '=', producto.id]]]
  const variantes = await odooCall<{ id: number; product_template_attribute_value_ids: number[] }[]>(uid, 'product.product', 'search_read', dominio, { fields: ['product_template_attribute_value_ids'] })
  const valores = await odooCall<{ id: number; name: string; attribute_id: [number, string] }[]>(uid, 'product.template.attribute.value', 'search_read', dominio, { fields: ['name', 'attribute_id'] })
  const porId = new Map(valores.map((v) => [v.id, v]))
  return variantes.map((v) => ({
    id: v.id,
    atributos: Object.fromEntries(v.product_template_attribute_value_ids.flatMap((id) => {
      const x = porId.get(id)
      return x ? [[x.attribute_id[1], x.name]] : []
    })),
  }))
})

// ─── Revisión de una fila ────────────────────────────────────────────────────

interface Resuelta {
  clasificacion: Clasificacion
  partnerId: number
  varianteId: number
  vehiculoId: number
  carretaId: number | null
  conductorId: number
  retiroId: number
  destinoId: number
  avisos: string[]
}

export async function clientesPorNombre(uid: number, filas: Pick<FilaProgramacion, 'cliente'>[], listas: Listas): Promise<Map<string, number>> {
  const buscados = new Set(filas.map((f) => f.cliente).filter((c): c is string => !!c))
  // En Odoo hay nombres con espacios al final: se buscan tal como están allá
  const nombres = [...buscados, ...listas.clientes.filter((c) => c !== c.trim() && buscados.has(c.trim()))]
  const clientes = await odooCall<{ id: number; name: string }[]>(uid, 'res.partner', 'search_read', [[['name', 'in', nombres]]], { fields: ['name'], order: 'id desc' })
  return new Map(clientes.map((c) => [c.name.trim(), c.id]))
}

export const almacenDe = (l: Listas, nombre: string | null) => l.almacenes.find((a) => a.nombre.trim() === nombre)
export const vehiculoDe = (l: Listas, placa: string | null) => l.vehiculos.find((v) => normalizarPlaca(v.license_plate || '') === normalizarPlaca(placa))
export const conductorDe = (l: Listas, nombre: string | null) => l.conductores.find((e) => normalizar(e.name) === normalizar(nombre))
export const varianteDe = (variantes: Variante[], c: Clasificacion, zona: string) => variantes.find(({ atributos: a }) =>
  a['Tipo de Servicio'] === c.tipoServicio && a['Modalidad de Carga'] === c.modalidad && a['Tipo de Carga'] === c.tipoCarga && a['Zona'] === zona)

export const buscarAgencia = async (uid: number, relacion: string | null, nombre: string): Promise<number | null> =>
  (relacion ? await odooCall<[number, string][]>(uid, relacion, 'name_search', [nombre], { limit: 1 }) : [])[0]?.[0] ?? null

/** Traduce la fila a ids de Odoo, o dice qué corregir. No escribe nada. */
function resolver(f: FilaProgramacion, l: Listas, variantes: Variante[], clientes: Map<string, number>): Resuelta | string {
  const s = situacion({ ...f, envio_estado: 'pendiente' })
  if (s.tipo === 'incompleta') return s.mensaje
  if (s.tipo !== 'lista') return 'La fila no tiene un servicio para enviar'
  const c = clasificar(f)
  if ('error' in c) return c.error

  const partnerId = clientes.get(f.cliente!)
  if (!partnerId) return `El cliente «${f.cliente}» no existe en Odoo. Elígelo de la lista`
  const camion = vehiculoDe(l, f.placa)
  if (!camion) return `La placa ${f.placa} no existe en Odoo`
  const conductor = conductorDe(l, f.conductor)
  if (!conductor) return `El conductor «${f.conductor}» no existe en Odoo. Elígelo de la lista`
  const retiro = almacenDe(l, f.almacen_retiro)
  if (!retiro) return `El almacén de retiro «${f.almacen_retiro}» no existe en Odoo. Elígelo de la lista`
  const destino = almacenDe(l, f.destino)
  if (!destino) return `El destino «${f.destino}» no existe en Odoo. Elígelo de la lista`
  if (!destino.zona) return `El destino «${f.destino}» no tiene distrito en Odoo, y sin eso no se sabe la zona`
  const variante = varianteDe(variantes, c, destino.zona)
  if (!variante) return `Odoo no tiene el producto ${c.tipoServicio} | ${c.modalidad} | ${c.tipoCarga} | ${destino.zona}`

  const avisos: string[] = []
  const carreta = f.placa_carreta ? vehiculoDe(l, f.placa_carreta) : undefined
  if (f.placa_carreta && !carreta) avisos.push(`La carreta ${f.placa_carreta} no existe en Odoo: irá sin carreta`)
  return {
    clasificacion: c, partnerId, varianteId: variante.id, vehiculoId: camion.id, carretaId: carreta?.id ?? null,
    conductorId: conductor.id, retiroId: retiro.id, destinoId: destino.id, avisos,
  }
}

interface TareaExistente {
  id: number
  name: string
  stage_id: Ref
  x_studio_fecha_de_la_programacin: string | false
  x_studio_placa: Ref
  x_studio_almacen_de_retiro: Ref
  x_studio_almacen_de_destino: Ref
  x_studio_nmero_de_contenedor: string | false
}

/** Servicios de esos días y camiones que están en Odoo pero no salieron de PayBox. */
async function tareasAjenas(uid: number, fechas: string[], vehiculos: number[]): Promise<TareaExistente[]> {
  const tareas = await odooCall<TareaExistente[]>(uid, 'project.task', 'search_read',
    [[['x_studio_fecha_de_la_programacin', 'in', fechas], ['x_studio_placa', 'in', vehiculos], ['parent_id', '=', false]]],
    { fields: ['name', 'stage_id', 'x_studio_fecha_de_la_programacin', 'x_studio_placa', 'x_studio_almacen_de_retiro', 'x_studio_almacen_de_destino', 'x_studio_nmero_de_contenedor'] })
  const vivas = tareas.filter((t) => !(t.stage_id && /cancel/i.test(t.stage_id[1])))
  if (!vivas.length) return []
  const { data, error } = await createAdminClient().from(TABLA).select('codigo, odoo_task_id').in('fecha', fechas).not('codigo', 'is', null)
  if (error) throw new Error(error.message)
  const ids = new Set((data ?? []).map((r) => r.odoo_task_id))
  const codigos = new Set((data ?? []).map((r) => r.codigo))
  return vivas.filter((t) => !ids.has(t.id) && !codigos.has(codigoDe(t.name)))
}

const codigoDe = (nombre: string) => nombre.match(/\bS\d{4,}\b/)?.[0] ?? nombre

function duplicadoDe(f: FilaProgramacion, r: Resuelta, tareas: TareaExistente[]): string | null {
  const contenedor = normalizar(f.contenedor)
  const igual = tareas.find((t) =>
    t.x_studio_fecha_de_la_programacin === f.fecha && t.x_studio_placa && t.x_studio_placa[0] === r.vehiculoId &&
    t.x_studio_almacen_de_retiro && t.x_studio_almacen_de_retiro[0] === r.retiroId &&
    t.x_studio_almacen_de_destino && t.x_studio_almacen_de_destino[0] === r.destinoId &&
    (!contenedor || !t.x_studio_nmero_de_contenedor || normalizar(t.x_studio_nmero_de_contenedor) === contenedor))
  return igual ? codigoDe(igual.name) : null
}

export interface Revision {
  id: number
  error: string | null
  avisos: string[]
  /** Código del servicio igual que ya está en Odoo */
  duplicado: string | null
}

/** Revisa contra Odoo sin crear nada. */
export async function revisar(filas: FilaProgramacion[]): Promise<Revision[]> {
  if (!filas.length) return []
  const uid = await odooAuth()
  const [listas, variantes] = [await cargarListas(), await cargarVariantes()]
  const clientes = await clientesPorNombre(uid, filas, listas)
  const resueltas = filas.map((f) => ({ f, r: f.odoo_order_id ? null : resolver(f, listas, variantes, clientes) }))
  const buenas = resueltas.flatMap(({ f, r }) => (r && typeof r !== 'string' ? [{ f, r }] : []))
  const tareas = buenas.length
    ? await tareasAjenas(uid, [...new Set(buenas.map(({ f }) => f.fecha))], [...new Set(buenas.map(({ r }) => r.vehiculoId))])
    : []
  return resueltas.map(({ f, r }) => {
    if (r === null) return { id: f.id, error: null, avisos: [`Se completará ${f.codigo ?? 'la orden que quedó a medias'}`], duplicado: null }
    if (typeof r === 'string') return { id: f.id, error: r, avisos: [], duplicado: null }
    return { id: f.id, error: null, avisos: r.avisos, duplicado: duplicadoDe(f, r, tareas) }
  })
}

// ─── Envío ───────────────────────────────────────────────────────────────────

export type ResultadoEnvio =
  | { ok: true; codigo: string; avisos: string[] }
  | { ok: false; error: string; codigo?: string | null; duplicado?: string; ocupada?: boolean }

export const origenDe = (id: number) => `PayBox #${id}`

export async function enviar(id: number, usuario: string, aceptaDuplicado: boolean): Promise<ResultadoEnvio> {
  const admin = createAdminClient()
  const guardar = async (cambios: Partial<FilaProgramacion> & Record<string, unknown>) => {
    const { error } = await admin.from(TABLA).update({ ...cambios, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) throw new Error(error.message)
  }

  const { data, error } = await admin.from(TABLA).select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  const f = data as FilaProgramacion | null
  if (!f) return { ok: false, error: 'La fila ya no existe' }
  if (f.envio_estado === 'enviado') return { ok: false, error: `Ya se había enviado como ${f.codigo}`, codigo: f.codigo, ocupada: true }
  if (f.envio_estado === 'enviando' && !envioCortado(f, Date.now())) {
    return { ok: false, error: 'Otra persona la está enviando en este momento', ocupada: true }
  }

  // Tomar la fila: solo si nadie la cambió desde que se leyó
  const ahora = new Date().toISOString()
  const { data: tomada, error: errorTomar } = await admin.from(TABLA)
    .update({ envio_estado: 'enviando', envio_inicio: ahora, envio_error: null, updated_at: ahora, updated_by: usuario })
    .eq('id', id).eq('updated_at', f.updated_at).select('id').maybeSingle()
  if (errorTomar) throw new Error(errorTomar.message)
  if (!tomada) return { ok: false, error: 'Alguien acaba de cambiar esta fila. Revísala y vuelve a enviarla', ocupada: true }

  let codigo = f.codigo
  try {
    const uid = await odooAuth()
    // ¿Un intento alcanzó a crear la orden y se cortó antes de anotarla?
    const ordenPrevia = async () => (await odooCall<{ id: number; name: string; partner_id: Ref }[]>(uid, 'sale.order', 'search_read',
      [[['origin', '=', origenDe(id)], ['state', '!=', 'cancel']]], { fields: ['name', 'partner_id'], limit: 1 }))[0]
    let orderId = f.odoo_order_id
    const previa = orderId ? undefined : await ordenPrevia()

    const [listas, variantes] = [await cargarListas(), await cargarVariantes()]
    const r = resolver(f, listas, variantes, await clientesPorNombre(uid, [f], listas))
    if (typeof r === 'string') throw new Error(r)
    if (previa) {
      if (previa.partner_id && previa.partner_id[0] !== r.partnerId) {
        throw new Error(`Un intento anterior dejó ${previa.name} en Odoo con otro cliente. Cancélala en Odoo y vuelve a enviar`)
      }
      orderId = previa.id
    }

    if (!orderId) {
      if (!aceptaDuplicado) {
        const duplicado = duplicadoDe(f, r, await tareasAjenas(uid, [f.fecha], [r.vehiculoId]))
        if (duplicado) {
          await guardar({ envio_estado: 'pendiente', envio_inicio: null })
          return { ok: false, error: `Ya hay un servicio igual en Odoo: ${duplicado}`, duplicado }
        }
      }
      try {
        orderId = await odooCall<number>(uid, 'sale.order', 'create', [{
          partner_id: r.partnerId,
          client_order_ref: f.referencia ?? '',
          origin: origenDe(id),
          order_line: [[0, 0, { product_id: r.varianteId, product_uom_qty: 1 }]],
        }])
      } catch (e) {
        // Pudo crearse aunque se perdiera la respuesta
        orderId = (await ordenPrevia())?.id ?? null
        if (!orderId) throw e
      }
    }
    await guardar({ odoo_order_id: orderId })

    const [orden] = await odooCall<{ name: string; state: string }[]>(uid, 'sale.order', 'read', [[orderId]], { fields: ['name', 'state'] })
    if (!orden) throw new Error('La orden ya no existe en Odoo')
    codigo = orden.name
    await guardar({ codigo })
    if (orden.state === 'cancel') throw new Error(`${codigo} está cancelada en Odoo`)
    // Confirmar la orden es lo que crea la tarea (el servicio)
    if (orden.state !== 'sale' && orden.state !== 'done') await odooCall(uid, 'sale.order', 'action_confirm', [[orderId]])

    const avisos = [...r.avisos]
    try {
      await odooCall(uid, 'sale.order', 'write', [[orderId], {
        ...(f.contenedor ? { x_studio_nmero_de_contenedor: f.contenedor } : {}),
        x_studio_almacn_de_retiro: r.retiroId,
        x_studio_almacn_de_destino: r.destinoId,
      }])
    } catch (e) {
      // Los mismos datos van en la tarea, que es la que se usa
      console.error(`${codigo}: no se pudieron escribir los campos de la orden:`, e instanceof Error ? e.message : e)
    }
    const taskId = await completarTarea(uid, orderId, f, r, listas.relacionAgencia, avisos)

    await guardar({ odoo_task_id: taskId, envio_estado: 'enviado', envio_error: null, enviado_at: new Date().toISOString(), enviado_por: usuario })
    return { ok: true, codigo, avisos }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const error = codigo ? `${codigo} se creó, pero no quedó completo: ${msg}` : msg
    await guardar({ envio_estado: 'error', envio_error: error.slice(0, 1000) })
    return { ok: false, error, codigo }
  }
}

async function tareaDeOrden(uid: number, orderId: number): Promise<number> {
  const buscar = async (dominio: unknown[]) =>
    (await odooCall<{ id: number }[]>(uid, 'project.task', 'search_read', [dominio], { fields: ['id'], limit: 1, order: 'id asc' }))[0]?.id
  let id: number | undefined
  try { id = await buscar([['sale_order_id', '=', orderId]]) } catch { /* según la versión de Odoo, el campo no se puede buscar */ }
  id ??= await buscar([['sale_line_id.order_id', '=', orderId]])
  if (!id) throw new Error('Odoo no creó la tarea del servicio')
  return id
}

async function completarTarea(
  uid: number, orderId: number, f: FilaProgramacion, r: Resuelta, relacionAgencia: string | null, avisos: string[],
): Promise<number> {
  const taskId = await tareaDeOrden(uid, orderId)
  const campoFlujo = CAMPOS_FLUJO[r.clasificacion.flujo]
  const camposFlujo = Object.values(CAMPOS_FLUJO)
  const valores: Record<string, unknown> = {
    ...Object.fromEntries(camposFlujo.map((c) => [c, c === campoFlujo])),
    x_studio_placa: r.vehiculoId,
    x_studio_conductor: r.conductorId,
    x_studio_almacen_de_retiro: r.retiroId,
    x_studio_almacen_de_destino: r.destinoId,
    x_studio_fecha_de_la_programacin: f.fecha,
  }
  if (r.carretaId) valores.x_studio_placa_carreta = r.carretaId
  if (f.contenedor) valores.x_studio_nmero_de_contenedor = f.contenedor
  if (f.referencia) valores.x_studio_referenciabooking = f.referencia
  const hora = horaDecimal(f.hora_cita)
  if (hora !== null) valores.x_studio_hora_de_cita = hora
  if (f.agencia) {
    const agencia = await buscarAgencia(uid, relacionAgencia, f.agencia)
    if (agencia) valores.x_studio_agencia = agencia
    else avisos.push(`La agencia «${f.agencia}» no existe en Odoo: fue sin agencia`)
  }

  try {
    await odooCall(uid, 'project.task', 'write', [[taskId], valores])
  } catch {
    // Un campo malo tumba toda la escritura: se guarda uno por uno
    const fallidos: string[] = []
    for (const [campo, valor] of Object.entries(valores)) {
      try { await odooCall(uid, 'project.task', 'write', [[taskId], { [campo]: valor }]) } catch { fallidos.push(campo) }
    }
    if (fallidos.length) throw new Error(`Odoo no aceptó: ${fallidos.map((c) => c.replace('x_studio_', '').replaceAll('_', ' ')).join(', ')}`)
  }

  // Las automatizaciones de Odoo pueden volver a tocar las casillas
  const [tarea] = await odooCall<Record<string, unknown>[]>(uid, 'project.task', 'read', [[taskId]], { fields: camposFlujo })
  const activos = camposFlujo.filter((c) => tarea?.[c] === true)
  if (activos.length !== 1 || activos[0] !== campoFlujo) {
    throw new Error('Odoo no guardó bien el tipo de servicio de la tarea. Revísalo en Odoo')
  }
  return taskId
}
