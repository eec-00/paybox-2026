// Odoo en memoria para probar el envío de la programación sin tocar el real.
// Responde a odooCall(uid, modelo, metodo, args, kwargs).

type Reg = Record<string, unknown> & { id: number }

const FLUJOS = ['x_studio_es_import', 'x_studio_es_export', 'x_studio_es_itk', 'x_studio_es_despacho', 'x_studio_es_isotanque_lleno', 'x_studio_es_isotanque_vacio']

export function crearOdoo() {
  const atributos = { 'Tipo de Servicio': ['Importación', 'Exportación', 'Despacho', 'Traslado Interno'], 'Modalidad de Carga': ['Contenedor 20', 'Contenedor 40', 'Isotanque', 'Carga Suelta'], 'Tipo de Carga': ['General', 'IMO', 'IQBF'], Zona: ['Provincia', ...[1, 2, 3, 4, 5, 6, 7].map((n) => `Zona ${n}`)] }
  let id = 1000
  const valores: Reg[] = Object.entries(atributos).flatMap(([a, vs]) => vs.map((name) => ({ id: ++id, product_tmpl_id: 50, name, attribute_id: [1, a] })))
  const de = (a: string) => valores.filter((v) => (v.attribute_id as [number, string])[1] === a).map((v) => v.id)
  const variantes: Reg[] = de('Tipo de Servicio').flatMap((s) => de('Modalidad de Carga').flatMap((m) => de('Tipo de Carga').flatMap((c) => de('Zona').map((z) => ({ id: ++id, product_tmpl_id: 50, product_template_attribute_value_ids: [s, m, c, z] })))))

  const odoo = {
    tablas: {
      'res.partner': [
        { id: 1, name: 'QUIMTIA S.A.', display_name: 'QUIMTIA S.A.', is_company: true },
        { id: 2, name: 'E & M S.R.L ', display_name: 'E & M S.R.L ', is_company: true },
        { id: 10, name: 'DPW', display_name: 'DPW Callao', type: 'delivery', l10n_pe_district: [1, 'Callao'] },
        { id: 11, name: 'Lurín', display_name: 'QUIMTIA S.A., Lurín', type: 'delivery', l10n_pe_district: [2, 'LURIN'] },
        { id: 13, name: 'Ate', display_name: 'E & M, Ate', type: 'delivery', l10n_pe_district: [3, 'Ate'] },
        { id: 12, name: 'Sin distrito', display_name: 'Sin distrito', type: 'delivery', l10n_pe_district: false },
      ],
      'hr.employee': [{ id: 5, name: 'Raul Pacheco Salas' }, { id: 6, name: 'Willy Villegas Ruiz' }],
      'fleet.vehicle': [{ id: 7, license_plate: 'AEV-931', category_id: [1, 'Tractos'] }, { id: 8, license_plate: 'A2P999', category_id: [2, 'Carretas'] }],
      'x_agencia': [{ id: 3, name: 'BEAGLE', display_name: 'BEAGLE' }],
      'product.template': [{ id: 50, name: 'Servicio de transporte' }],
      'product.product': variantes,
      'product.template.attribute.value': valores,
      'sale.order': [], 'sale.order.line': [], 'project.task': [],
    } as Record<string, Reg[]>,
    llamadas: [] as string[],
    /** "modelo.metodo" → cuántas veces falla (después de `haceIgual`, si está, la escritura sí ocurrió) */
    fallar: new Map<string, { veces: number; haceIgual?: boolean }>(),
    atributosDe: (variante: number) => (variantes.find((v) => v.id === variante)!.product_template_attribute_value_ids as number[]).map((v) => valores.find((x) => x.id === v)!.name),
    async llamar(_uid: number, modelo: string, metodo: string, args: unknown[], kwargs: Record<string, unknown> = {}): Promise<unknown> {
      const clave = `${modelo}.${metodo}`
      odoo.llamadas.push(clave)
      const falla = odoo.fallar.get(clave)
      if (falla && falla.veces > 0) {
        falla.veces--
        if (falla.haceIgual) ejecutar(modelo, metodo, args, kwargs)
        throw new Error('fallo inducido')
      }
      return ejecutar(modelo, metodo, args, kwargs)
    },
  }

  const cumple = (r: Reg, [campo, op, valor]: [string, string, unknown]) => {
    const crudo = campo === 'sale_line_id.order_id' ? r.sale_order_id : r[campo]
    const v = Array.isArray(crudo) ? crudo[0] : crudo ?? false
    return op === '=' ? v === valor : op === '!=' ? v !== valor : op === '>=' ? String(v) >= String(valor) : op === '>' ? Number(v) > Number(valor) : op === '<=' ? !!v && String(v) <= String(valor) : (valor as unknown[]).includes(v)
  }
  /** Dominio de Odoo en notación prefija: sin operador, es «y» */
  const cumpleDominio = (r: Reg, dominio: unknown[]) => {
    const pendientes = [...dominio]
    const termino = (): boolean => {
      const t = pendientes.shift()
      if (t === '|' || t === '&') { const a = termino(); const b = termino(); return t === '|' ? a || b : a && b }
      return cumple(r, t as [string, string, unknown])
    }
    let ok = true
    while (pendientes.length) ok = termino() && ok
    return ok
  }
  const nombre = (modelo: string, id: unknown) => {
    const r = odoo.tablas[modelo].find((x) => x.id === id)
    return r ? [r.id, r.display_name ?? r.name ?? r.license_plate] : false
  }

  // Se guardan como id, pero Odoo los devuelve como [id, nombre]
  const RELACIONES: Record<string, string> = { partner_id: 'res.partner', product_id: 'product.product', order_id: 'sale.order', sale_line_id: 'sale.order.line', x_studio_agencia: 'x_agencia' }
  const comoOdoo = (r: Reg): Reg => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, RELACIONES[k] && typeof v === 'number' ? nombre(RELACIONES[k], v) : v])) as Reg

  function ejecutar(modelo: string, metodo: string, args: unknown[], kwargs: Record<string, unknown>): unknown {
    const tabla = (odoo.tablas[modelo] ??= [])
    if (metodo === 'fields_get') return { ...Object.fromEntries(((args[0] ?? []) as string[]).map((c) => [c, { type: 'float' }])), x_studio_agencia: { type: 'many2one', relation: 'x_agencia' } }
    if (metodo === 'search_read') {
      const filas = tabla.filter((r) => cumpleDominio(r, args[0] as unknown[]))
      return filas.slice(0, (kwargs.limit as number) ?? undefined).map(comoOdoo)
    }
    if (metodo === 'name_search') return tabla.filter((r) => String(r.display_name).includes(String(args[0]))).map((r) => [r.id, r.display_name])
    if (metodo === 'read') return tabla.filter((r) => (args[0] as number[]).includes(r.id))
    if (metodo === 'create') {
      const nuevo: Reg = { id: ++id, state: 'draft', name: `S0${4000 + tabla.length}`, ...(args[0] as object) }
      tabla.push(nuevo)
      for (const [, , linea] of (nuevo.order_line ?? []) as [number, number, object][]) odoo.tablas['sale.order.line'].push({ id: ++id, order_id: nuevo.id, qty_invoiced: 0, ...linea })
      return nuevo.id
    }
    if (metodo === 'write') {
      const [ids, vals] = args as [number[], Record<string, unknown>]
      if (modelo === 'sale.order.line' && 'product_id' in vals && tabla.some((l) => ids.includes(l.id) && odoo.tablas['sale.order'].find((o) => o.id === l.order_id)?.state === 'sale')) {
        throw new Error('No puede modificar el producto de esta línea de la orden.')
      }
      const M2O: Record<string, string> = { x_studio_placa: 'fleet.vehicle', x_studio_almacen_de_retiro: 'res.partner', x_studio_almacen_de_destino: 'res.partner', x_studio_placa_carreta: 'fleet.vehicle', x_studio_conductor: 'hr.employee' }
      for (const r of tabla.filter((x) => ids.includes(x.id))) {
        for (const [k, v] of Object.entries(vals)) r[k] = M2O[k] ? nombre(M2O[k], v) : v
      }
      return true
    }
    if (metodo === 'action_cancel' || metodo === 'action_draft') {
      for (const o of tabla.filter((x) => (args[0] as number[]).includes(x.id))) {
        if (metodo === 'action_draft') { if (o.state === 'cancel') o.state = 'draft'; continue }
        if (!(kwargs.context as { disable_cancel_warning?: boolean })?.disable_cancel_warning) return { type: 'ir.actions.act_window' }
        o.state = 'cancel'
        // Como una automatización que mueve la tarea al cancelar la orden
        for (const t of odoo.tablas['project.task']) if (t.sale_order_id === o.id) t.stage_id = [2, 'Cancelado']
      }
      return true
    }
    if (metodo === 'action_confirm') {
      for (const o of tabla.filter((x) => (args[0] as number[]).includes(x.id))) {
        o.state = 'sale'
        // Al volver a confirmar, la línea ya tiene su tarea
        if (odoo.tablas['project.task'].some((t) => t.sale_order_id === o.id)) continue
        odoo.tablas['project.task'].push({ id: ++id, name: `${o.name} - Servicio`, sale_order_id: o.id, sale_line_id: odoo.tablas['sale.order.line'].find((l) => l.order_id === o.id)?.id ?? false, stage_id: [1, 'Programado'], parent_id: false, ...Object.fromEntries(FLUJOS.map((f) => [f, false])) })
      }
      return true
    }
    throw new Error(`odooFalso no implementa ${modelo}.${metodo}`)
  }
  return odoo
}
