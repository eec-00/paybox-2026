// Programación semanal: reglas de la hoja REG_OP, lectura del Excel, edición y
// envío a Odoo (sin duplicar servicios).

import { getHitosForTask } from '@/lib/servicios/hitos'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as XLSX from 'xlsx'
import { clienteFalso, crearDb, type DbFalsa } from '@/test/supabaseFalso'
import { crearOdoo } from '@/test/odooFalso'
import {
  camionesDeOdoo, CAMPOS, CAMPOS_FLUJO, clasificar, horaDecimal, limpiarValor, lunesDe, situacion, zonaDeDistrito, type FilaProgramacion,
} from '@/lib/servicios/programacion'
import { escribirCopiado, leerPegado, leerRegOp } from '@/lib/servicios/programacionExcel'
import type { ResultadoEnvio, Revision } from '@/lib/servicios/programacionOdoo'
import type { ResultadoCambio, Sincronizada } from '@/lib/servicios/programacionSync'

let db: DbFalsa
let odoo: ReturnType<typeof crearOdoo>
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => clienteFalso(db) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => clienteFalso(db) }))
vi.mock('@/lib/odoo', () => ({
  odooAuth: async () => 1,
  odooCall: (...a: Parameters<typeof odoo.llamar>) => odoo.llamar(...a),
}))

const fila = (over: Partial<FilaProgramacion> = {}): FilaProgramacion => ({
  ...(Object.fromEntries(CAMPOS.map((c) => [c, null])) as Record<(typeof CAMPOS)[number], null>),
  id: 1, fecha: '2026-12-30', orden: 1, codigo: null, odoo_order_id: null, odoo_task_id: null,
  envio_estado: 'pendiente', envio_error: null, envio_inicio: null, odoo_cancelado: false, odoo_datos: null, updated_at: 'v1', ...over,
})
const completa = (over: Partial<FilaProgramacion> = {}) => fila({
  placa: 'AEV931', cliente: 'QUIMTIA S.A.', tipo_servicio: 'IMPORTACION', tipo_carga: 'IMO', tamanio: '40', hora_cita: '8:30',
  referencia: '4600002465 / 26078', agencia: 'BEAGLE', almacen_retiro: 'DPW Callao', destino: 'QUIMTIA S.A., Lurín', contenedor: 'TIFU7210907',
  conductor: 'Raul Pacheco Salas', ...over,
})

describe('reglas de la hoja', () => {
  it('flujo según servicio, tamaño y carga', () => {
    const flujo = (tipo_servicio: string, tamanio: string, tipo_carga: string) => {
      const c = clasificar({ tipo_servicio, tamanio, tipo_carga })
      return 'error' in c ? 'error' : c.flujo
    }
    expect(flujo('Importación', '20', 'GENERAL')).toBe('importacion')
    expect(flujo('EXPORTACION', '40', 'IMO')).toBe('exportacion')
    expect(flujo('TRASLADO', 'CARGA SUELTA', 'GENERAL')).toBe('traslado')
    expect(flujo('DESPACHO', 'itk', 'IQBF')).toBe('despacho')
    expect(flujo('IMPORTACION', 'ITK', 'IMO')).toBe('isotanque_lleno')
    expect(flujo('EXPORTACION', 'ITK', 'GENERAL')).toBe('isotanque_vacio')
    expect(flujo('IMPORTACION', 'ITK', 'GENERAL')).toBe('error')
    expect(flujo('IMPORTACION', 'CARGA SUELTA', 'GENERAL')).toBe('error')
    expect(flujo('IMPORTACION', '0', 'GENERAL')).toBe('error')
  })
  it('zona por distrito: desconocido es Provincia, vacío es null', () => {
    expect(['Lurín', 'LURIN', 'Ñaña', 'Callao', 'Huarochirí', 'Chancay', '', null].map(zonaDeDistrito))
      .toEqual(['Zona 7', 'Zona 7', 'Zona 7', 'Zona 1', 'Provincia', 'Provincia', null, null])
  })
  it('hora de cita: solo las horas van a Odoo', () => {
    expect(['8:30', '08:00', 'RETIRO', '00:00 - 12:00', '25:00', null].map(horaDecimal)).toEqual([8.5, 8, null, null, null, null])
    expect(limpiarValor('hora_cita', '08:00:00')).toBe('8:00')
    expect(limpiarValor('hora_cita', 'PRECARGA')).toBe('PRECARGA')
  })
  it('limpia lo escrito', () => {
    expect(limpiarValor('placa', ' aev-931 ')).toBe('AEV931')
    expect(limpiarValor('tipo_servicio', 'importación')).toBe('IMPORTACION')
    expect(limpiarValor('cliente', '  ')).toBeNull()
  })
  it('situación de cada fila', () => {
    expect(situacion(fila({ placa: 'AEV931', conductor: 'X' })).tipo).toBe('vacia')
    expect(situacion(fila({ placa: 'AEV931', cliente: 'NO LABORABLE', tipo_servicio: 'DESPACHO' })).tipo).toBe('no_laborable')
    expect(situacion(completa({ destino: null, conductor: null }))).toMatchObject({ tipo: 'incompleta', campos: ['destino', 'conductor'] })
    expect(situacion(completa()).tipo).toBe('lista')
    expect(situacion(completa({ envio_estado: 'enviando', envio_inicio: new Date().toISOString() })).tipo).toBe('enviando')
    expect(situacion(completa({ envio_estado: 'enviando', envio_inicio: '2026-01-01T00:00:00Z' })).tipo).toBe('lista')
  })
  it('la semana empieza el lunes', () => {
    expect(['2026-12-28', '2026-12-30', '2027-01-03', '2027-01-04'].map(lunesDe)).toEqual(['2026-12-28', '2026-12-28', '2026-12-28', '2027-01-04'])
  })
})

describe('Excel y portapapeles', () => {
  it('pega como Sheets: tabuladores, comillas y saltos dentro de la celda', () => {
    expect(leerPegado('a\t\tb\r\nc\t"uno\ndos ""x"""\td\r\n')).toEqual([['a', '', 'b'], ['c', 'uno\ndos "x"', 'd']])
    expect(leerPegado('5" x 3')).toEqual([['5" x 3']])
    expect(leerPegado('"mal" cerrada\tz')).toEqual([['"mal" cerrada', 'z']])
    expect(leerPegado('')).toEqual([['']])
    const bloque = [['a\tb', '"q"', ''], ['x', 'y\nz', '1']]
    expect(leerPegado(escribirCopiado(bloque))).toEqual(bloque)
  })
  it('lee REG_OP: fechas, horas y referencias numéricas', () => {
    const hoja = XLSX.utils.aoa_to_sheet([
      ['NRO DE COTIZACION', 'FECHA', 'PLACA CAMIÓN', 'CLIENTE', 'HORA DE CITA', 'REFERENCIA / BOOKING', 'TAMAÑO', 'CARENCIA DATOS'],
      ['', '30/12/2026', 'AEV931', 'QUIMTIA S.A.', { t: 'n', v: 8.5 / 24, z: 'h:mm' }, 460000246512, 20, '• PLACA'],
      [], // separador
      ['S04960', { t: 'n', v: 46385, z: 'd/m/yyyy' }, 'AFO752', null, 'RETIRO'],
      ['S01', '1/12/2026', 'VIEJA'],
    ])
    const libro = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(libro, hoja, 'REG_OP')
    const archivo = XLSX.write(libro, { type: 'array', bookType: 'xlsx' })
    expect(leerRegOp(XLSX, archivo, '2026-12-28')).toEqual([
      { fecha: '2026-12-30', placa: 'AEV931', cliente: 'QUIMTIA S.A.', hora_cita: '8:30', referencia: '460000246512', tamanio: '20' },
      { fecha: '2026-12-29', codigo: 'S04960', placa: 'AFO752', hora_cita: 'RETIRO' },
    ])
  })
})

describe('rutas', () => {
  let rutas: { editar: (b: unknown) => Promise<Response>; enviar: (b: unknown) => Promise<Response>; odoo: (b: unknown) => Promise<Response> }
  const T = 'programacion_servicios'
  const pedir = (b: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(b) }) as never
  const enviar = async (id = 1, acepta_duplicado = false) => (await rutas.enviar({ id, acepta_duplicado })).json() as Promise<ResultadoEnvio & { codigo?: string; duplicado?: string }>
  const guardada = (id = 1) => db.tablas[T].find((f) => f.id === id) as unknown as FilaProgramacion
  const ordenes = () => odoo.tablas['sale.order']
  const tareas = () => odoo.tablas['project.task']

  beforeEach(async () => {
    odoo = crearOdoo()
    db = crearDb({ profile: { role: 'admin' }, rpcs: [], tablas: { [T]: [completa() as never] } })
    vi.resetModules() // las listas de Odoo quedan en memoria del módulo
    const [a, b, c] = await Promise.all([import('@/app/api/servicios/programacion/route'), import('@/app/api/servicios/programacion/enviar/route'), import('@/app/api/servicios/programacion/odoo/route')])
    rutas = { editar: (x) => a.POST(pedir(x)), enviar: (x) => b.POST(pedir(x)), odoo: (x) => c.POST(pedir(x)) }
  })

  it('envía: orden confirmada, variante correcta y tarea completa', async () => {
    expect(await enviar()).toEqual({ ok: true, codigo: 'S04000', avisos: [] })
    expect(ordenes()).toMatchObject([{ partner_id: 1, client_order_ref: '4600002465 / 26078', origin: 'PayBox #1', state: 'sale', x_studio_almacn_de_retiro: 10, x_studio_almacn_de_destino: 11 }])
    const [[, , linea]] = ordenes()[0].order_line as [number, number, { product_id: number }][]
    expect(odoo.atributosDe(linea.product_id)).toEqual(['Importación', 'Contenedor 40', 'IMO', 'Zona 7'])
    expect(tareas()).toMatchObject([{
      x_studio_placa: [7, 'AEV-931'], x_studio_conductor: [5, 'Raul Pacheco Salas'], x_studio_hora_de_cita: 8.5, x_studio_agencia: 3,
      x_studio_fecha_de_la_programacin: '2026-12-30', x_studio_nmero_de_contenedor: 'TIFU7210907',
    }])
    expect(Object.values(CAMPOS_FLUJO).filter((c) => tareas()[0][c])).toEqual(['x_studio_es_import'])
    expect(guardada()).toMatchObject({ envio_estado: 'enviado', codigo: 'S04000', odoo_task_id: tareas()[0].id, envio_error: null })
  })

  it('cliente con espacio al final en Odoo', async () => {
    Object.assign(guardada(), { cliente: 'E & M S.R.L' })
    expect(await enviar()).toMatchObject({ ok: true })
    expect(ordenes()[0].partner_id).toBe(2)
  })

  it('no envía dos veces la misma fila, ni a la vez ni después', async () => {
    const [a, b] = await Promise.all([enviar(), enviar()])
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1)
    expect(await enviar()).toMatchObject({ ok: false, ocupada: true })
    expect(ordenes()).toHaveLength(1)
  })

  it('si se corta en cualquier paso, el reintento retoma la misma orden', async () => {
    for (const [clave, haceIgual] of [
      ['sale.order.create', false], ['sale.order.read', false], ['sale.order.action_confirm', false], ['sale.order.action_confirm', true], ['project.task.read', false],
    ] as const) {
      odoo.tablas['sale.order'] = []
      odoo.tablas['project.task'] = []
      db.tablas[T] = [completa() as never]
      odoo.fallar.set(clave, { veces: 1, haceIgual })
      expect(await enviar(), clave).toMatchObject({ ok: false })
      expect(guardada().envio_estado).toBe('error')
      expect(await enviar(), clave).toMatchObject({ ok: true })
      expect([ordenes().length, tareas().length], clave).toEqual([1, 1])
    }
  })

  it('si se pierde la respuesta al crear la orden, usa esa y no crea otra', async () => {
    odoo.fallar.set('sale.order.create', { veces: 1, haceIgual: true })
    expect(await enviar()).toMatchObject({ ok: true })
    expect(ordenes()).toHaveLength(1)
  })

  it('no retoma una orden a medias que quedó con otro cliente', async () => {
    ordenes().push({ id: 700, name: 'S03000', origin: 'PayBox #1', state: 'draft', partner_id: [2, 'E & M'] })
    expect(await enviar()).toMatchObject({ ok: false })
    expect(ordenes()).toHaveLength(1)
  })

  it('un envío cortado sin respuesta se puede retomar; uno en curso, no', async () => {
    Object.assign(guardada(), { envio_estado: 'enviando', envio_inicio: new Date().toISOString() })
    expect(await enviar()).toMatchObject({ ok: false, ocupada: true })
    Object.assign(guardada(), { envio_inicio: '2026-01-01T00:00:00Z' })
    expect(await enviar()).toMatchObject({ ok: true })
  })

  it('avisa si el servicio ya se envió desde la hoja, y no si salió de PayBox', async () => {
    const ajena = { id: 900, name: 'S03999 - Servicio', stage_id: [1, 'Programado'], x_studio_fecha_de_la_programacin: '2026-12-30', x_studio_placa: [7, 'x'], x_studio_almacen_de_retiro: [10, 'x'], x_studio_almacen_de_destino: [11, 'x'], x_studio_nmero_de_contenedor: false, parent_id: false }
    tareas().push(ajena)
    const { filas } = await (await rutas.enviar({ revisar: [1] })).json() as { filas: Revision[] }
    expect(filas).toEqual([{ id: 1, error: null, avisos: [], duplicado: 'S03999' }])
    expect(await enviar()).toMatchObject({ ok: false, duplicado: 'S03999' })
    expect(ordenes()).toHaveLength(0)
    expect(guardada().envio_estado).toBe('pendiente')

    // Otro contenedor = otro viaje; cancelado o ya registrado en PayBox, no cuentan
    for (const over of [{ x_studio_nmero_de_contenedor: 'OTRO123' }, { stage_id: [2, 'Cancelado'] }]) {
      Object.assign(ajena, { x_studio_nmero_de_contenedor: false, stage_id: [1, 'P'] }, over)
      expect((await (await rutas.enviar({ revisar: [1] })).json()).filas[0].duplicado).toBeNull()
    }
    Object.assign(ajena, { stage_id: [1, 'P'] })
    db.tablas[T].push(completa({ id: 2, codigo: 'S03999', envio_estado: 'enviado' }) as never)
    expect((await (await rutas.enviar({ revisar: [1] })).json()).filas[0].duplicado).toBeNull()
    db.tablas[T].pop()
    expect(await enviar(1, true)).toMatchObject({ ok: true })
  })

  it('no crea nada si algo no existe en Odoo, y lo explica', async () => {
    for (const [over, texto] of [
      [{ cliente: 'NADIE' }, 'cliente «NADIE»'], [{ placa: 'ZZZ999' }, 'placa ZZZ999'], [{ conductor: 'Nadie' }, 'conductor «Nadie»'],
      [{ almacen_retiro: 'X' }, 'almacén de retiro «X»'], [{ destino: 'Sin distrito' }, 'no tiene distrito'], [{ tamanio: null }, 'TAMAÑO'],
    ] as const) {
      db.tablas[T] = [completa(over) as never]
      const r = await enviar()
      expect(r).toMatchObject({ ok: false })
      expect((r as { error: string }).error).toContain(texto)
    }
    expect(ordenes()).toHaveLength(0)
  })

  it('carreta o agencia desconocida: se envía con aviso', async () => {
    db.tablas[T] = [completa({ placa_carreta: 'AOH993', agencia: 'NUEVA' }) as never]
    const r = await enviar()
    expect(r).toMatchObject({ ok: true })
    expect((r as { avisos: string[] }).avisos).toHaveLength(2)
  })

  it('edita, y por esta vía lo enviado solo acepta notas de la oficina', async () => {
    const editar = async (campos: unknown) => (await rutas.editar({ accion: 'editar', cambios: [{ id: 1, campos }] })).json()
    expect(await editar({ placa: 'afo-752' })).toMatchObject({ filas: [{ placa: 'AFO752' }], rechazadas: [] })
    Object.assign(guardada(), { envio_estado: 'enviado', codigo: 'S1' })
    expect(await editar({ destino: 'X' })).toMatchObject({ filas: [], rechazadas: [1] })
    expect(await editar({ zona: 'OK' })).toMatchObject({ filas: [{ zona: 'OK', envio_estado: 'enviado', codigo: 'S1' }] })
    expect((await rutas.editar({ accion: 'eliminar', id: 1 })).status).toBe(409)
    expect(guardada().destino).toBe('QUIMTIA S.A., Lurín')
  })

  describe('servicio ya enviado', () => {
    const odooRuta = async (b: unknown) => (await rutas.odoo(b)).json()
    const cambiar = (campos: unknown, id = 1) => odooRuta({ id, campos }) as Promise<ResultadoCambio>
    const traer = async () => (await odooRuta({ desde: '2026-12-28', hasta: '2027-01-03' })).cambios as Sincronizada[]
    const productoDe = () => odoo.atributosDe(odoo.tablas['sale.order.line'][0].product_id as number)
    beforeEach(async () => { await enviar(); await traer() })

    it('la primera lectura no cambia nada ni borra lo que Odoo no tiene', async () => {
      expect(guardada()).toMatchObject({ cliente: 'QUIMTIA S.A.', hora_cita: '8:30', agencia: 'BEAGLE', tipo_servicio: 'IMPORTACION', tamanio: '40', tipo_carga: 'IMO' })
      Object.assign(guardada(), { hora_cita: 'RETIRO', odoo_datos: null })
      tareas()[0].x_studio_hora_de_cita = 0
      expect(await traer()).toEqual([])
      expect(guardada().hora_cita).toBe('RETIRO')
    })

    it('cambia la misma orden y tarea en Odoo, y la fila', async () => {
      expect(await cambiar({ conductor: 'Willy Villegas Ruiz', contenedor: 'NUEVO1', hora_cita: '14:20', referencia: null, placa_carreta: 'A2P999' })).toEqual({ ok: true, avisos: [] })
      expect([ordenes().length, tareas().length]).toEqual([1, 1])
      expect(tareas()[0]).toMatchObject({ x_studio_conductor: [6, 'Willy Villegas Ruiz'], x_studio_nmero_de_contenedor: 'NUEVO1', x_studio_referenciabooking: false, x_studio_placa_carreta: [8, 'A2P999'] })
      expect(tareas()[0].x_studio_hora_de_cita).toBeCloseTo(14.333, 2)
      expect(ordenes()[0]).toMatchObject({ client_order_ref: false, x_studio_nmero_de_contenedor: 'NUEVO1' })
      expect(guardada()).toMatchObject({ conductor: 'Willy Villegas Ruiz', contenedor: 'NUEVO1', hora_cita: '14:20', referencia: null, placa_carreta: 'A2P999', envio_estado: 'enviado' })
      expect(await traer()).toEqual([])
    })

    it('destino de otra zona o tipo distinto: cambia el producto y las casillas, y avisa del precio', async () => {
      expect(await cambiar({ destino: 'E & M, Ate' })).toMatchObject({ ok: true, avisos: [expect.stringContaining('precio')] })
      expect(productoDe()).toEqual(['Importación', 'Contenedor 40', 'IMO', 'Zona 4'])
      expect(await cambiar({ tipo_servicio: 'EXPORTACION', tamanio: '20' })).toMatchObject({ ok: true })
      expect(productoDe()).toEqual(['Exportación', 'Contenedor 20', 'IMO', 'Zona 4'])
      expect(Object.values(CAMPOS_FLUJO).filter((c) => tareas()[0][c])).toEqual(['x_studio_es_export'])
      expect(await cambiar({ cliente: 'E & M S.R.L' })).toMatchObject({ ok: true })
      expect(ordenes()[0].partner_id).toBe(2)
      expect(guardada()).toMatchObject({ destino: 'E & M, Ate', tipo_servicio: 'EXPORTACION', tamanio: '20', cliente: 'E & M S.R.L' })
      expect(await traer()).toEqual([])
    })

    it('para cambiar el producto reabre la orden: mismo código, misma tarea y en su etapa', async () => {
      const [orden, tarea] = [ordenes()[0].name, tareas()[0].id]
      tareas()[0].stage_id = [3, 'En ruta']
      expect(await cambiar({ tipo_servicio: 'TRASLADO' })).toMatchObject({ ok: true })
      expect(ordenes()).toMatchObject([{ name: orden, state: 'sale' }])
      expect(tareas()).toMatchObject([{ id: tarea, stage_id: 3, x_studio_es_itk: true, x_studio_es_import: false }])
      expect(guardada()).toMatchObject({ codigo: orden, tipo_servicio: 'TRASLADO', odoo_cancelado: false })
      tareas()[0].stage_id = [3, 'En ruta']
      expect(await traer()).toEqual([])
    })

    it('si falla al reabrir, la orden vuelve a quedar confirmada como estaba', async () => {
      for (const [clave, haceIgual] of [
        ['sale.order.action_cancel', false], ['sale.order.action_cancel', true], ['sale.order.action_draft', false], ['sale.order.action_draft', true], ['sale.order.action_confirm', false], ['sale.order.line.write', false],
      ] as const) {
        tareas()[0].stage_id = [3, 'En ruta']
        odoo.fallar.set(clave, { veces: 1, haceIgual })
        const r = await rutas.odoo({ id: 1, campos: { tamanio: guardada().tamanio === '40' ? '20' : '40' } })
        expect(r.status, clave).toBe(500)
        expect((await r.json()).error, clave).toContain('sigue confirmada')
        expect([ordenes()[0].state, tareas().length], clave).toEqual(['sale', 1])
        expect([3, '3,En ruta'], clave).toContain(typeof tareas()[0].stage_id === 'number' ? tareas()[0].stage_id : String(tareas()[0].stage_id))
        tareas()[0].stage_id = [3, 'En ruta']
        await traer()
        expect(situacion(guardada()).tipo).toBe('enviada')
      }
      odoo.fallar.set('sale.order.action_confirm', { veces: 9 })
      expect((await (await rutas.odoo({ id: 1, campos: { tipo_servicio: 'DESPACHO' } })).json()).error).toContain('quedó sin confirmar')
    })

    it('facturada: no cambia cliente ni producto, pero sí lo demás', async () => {
      odoo.tablas['sale.order.line'][0].qty_invoiced = 1
      for (const campos of [{ cliente: 'E & M S.R.L' }, { destino: 'E & M, Ate' }]) {
        expect(await cambiar(campos)).toMatchObject({ ok: false, error: expect.stringContaining('facturada') })
      }
      expect(await cambiar({ conductor: 'Willy Villegas Ruiz' })).toMatchObject({ ok: true })
      expect(guardada()).toMatchObject({ cliente: 'QUIMTIA S.A.', destino: 'QUIMTIA S.A., Lurín' })
    })

    it('si algo no existe en Odoo no cambia nada en ningún lado', async () => {
      const antes = JSON.stringify([ordenes(), tareas()])
      for (const campos of [{ conductor: 'Nadie' }, { placa: 'ZZZ999' }, { destino: 'X', contenedor: 'Y' }, { conductor: null }, { tamanio: '99' }, { agencia: 'NUEVA' }]) {
        expect(await cambiar(campos)).toMatchObject({ ok: false })
      }
      expect(JSON.stringify([ordenes(), tareas()])).toBe(antes)
      expect(guardada()).toMatchObject({ conductor: 'Raul Pacheco Salas', placa: 'AEV931', contenedor: 'TIFU7210907' })
    })

    it('trae lo que se cambió en Odoo, también lo que se borró', async () => {
      Object.assign(guardada(), { observacion: 'nota' })
      Object.assign(tareas()[0], { x_studio_conductor: [6, 'Willy Villegas Ruiz'], x_studio_almacen_de_destino: [13, 'E & M, Ate'], x_studio_nmero_de_contenedor: false, x_studio_hora_de_cita: 9.25 })
      expect(await traer()).toEqual([{ codigo: 'S04000', campos: expect.arrayContaining(['conductor', 'destino', 'contenedor', 'hora_cita']), cancelada: false }])
      expect(guardada()).toMatchObject({ conductor: 'Willy Villegas Ruiz', destino: 'E & M, Ate', contenedor: null, hora_cita: '9:15', observacion: 'nota' })
      expect(await traer()).toEqual([])
    })

    it('si en Odoo acaban de cambiar el mismo dato, no lo pisa y lo muestra', async () => {
      tareas()[0].x_studio_nmero_de_contenedor = 'DE-ODOO'
      expect(await cambiar({ contenedor: 'DE-PAYBOX' })).toMatchObject({ ok: false, error: expect.stringContaining('DE-ODOO') })
      expect([tareas()[0].x_studio_nmero_de_contenedor, guardada().contenedor]).toEqual(['DE-ODOO', 'DE-ODOO'])
      expect(await cambiar({ contenedor: 'DE-PAYBOX' })).toMatchObject({ ok: true })
      // Otro dato cambiado allá no estorba: quedan los dos
      tareas()[0].x_studio_conductor = [6, 'Willy Villegas Ruiz']
      expect(await cambiar({ contenedor: 'OTRO' })).toMatchObject({ ok: true })
      expect(guardada()).toMatchObject({ contenedor: 'OTRO', conductor: 'Willy Villegas Ruiz' })
    })

    it('si falla a medias, la siguiente lectura deja la fila igual que Odoo', async () => {
      odoo.fallar.set('project.task.write', { veces: 1 })
      expect((await rutas.odoo({ id: 1, campos: { cliente: 'E & M S.R.L', contenedor: 'Z' } })).status).toBe(500)
      expect(await traer()).toEqual([{ codigo: 'S04000', campos: ['cliente'], cancelada: false }])
      expect(guardada()).toMatchObject({ cliente: 'E & M S.R.L', contenedor: 'TIFU7210907' })
    })

    it('cambia de día e intercambia con la fila libre del camión', async () => {
      db.tablas[T].push(fila({ id: 2, fecha: '2026-12-31', placa: 'AEV931', conductor: 'x' }) as never)
      expect(await cambiar({ fecha: '2026-12-31' })).toMatchObject({ ok: true })
      expect(tareas()[0].x_studio_fecha_de_la_programacin).toBe('2026-12-31')
      expect([guardada().fecha, guardada(2).fecha]).toEqual(['2026-12-31', '2026-12-30'])
      // De vuelta, pero cambiado en Odoo y viendo otra semana
      tareas()[0].x_studio_fecha_de_la_programacin = '2027-01-05'
      expect((await odooRuta({ desde: '2027-01-04', hasta: '2027-01-10' })).cambios).toMatchObject([{ campos: ['fecha'] }])
      expect(guardada().fecha).toBe('2027-01-05')
      expect(db.rpcs).toContainEqual(expect.objectContaining({ p_desde: '2027-01-05' }))
    })

    it('cancelado o eliminado en Odoo: se marca, no se edita y se puede quitar', async () => {
      ordenes()[0].state = 'cancel'
      expect(await traer()).toMatchObject([{ cancelada: true }])
      expect(situacion(guardada()).tipo).toBe('cancelada')
      expect(await cambiar({ contenedor: 'X' })).toMatchObject({ ok: false, error: expect.stringContaining('cancelada') })
      ordenes()[0].state = 'sale'
      await traer()
      expect(situacion(guardada()).tipo).toBe('enviada')
      odoo.tablas['sale.order'] = []
      expect(await traer()).toMatchObject([{ cancelada: true }])
      expect((await rutas.editar({ accion: 'eliminar', id: 1 })).status).toBe(200)
      expect(db.tablas[T]).toHaveLength(0)
    })

    it('eliminar: cancela la orden, archiva la tarea y deja el camión libre', async () => {
      const eliminar = (extra = {}) => rutas.editar({ accion: 'eliminar', id: 1, enOdoo: true, ...extra })
      const intacto = () => expect([ordenes()[0].state, tareas()[0].active, db.tablas[T].length]).toEqual(['sale', undefined, 1])

      expect((await eliminar({ enOdoo: undefined })).status).toBe(409)
      const linea = odoo.tablas['sale.order.line'][0]
      linea.qty_invoiced = 1
      expect((await (await eliminar()).json()).error).toContain('facturada')
      linea.qty_invoiced = 0
      const hito = getHitosForTask(tareas()[0] as object)[0].field
      tareas()[0][hito] = 8
      expect((await (await eliminar()).json()).error).toContain('ya empezó')
      tareas()[0][hito] = 0
      odoo.fallar.set('sale.order.action_cancel', { veces: 1 })
      expect((await (await eliminar()).json()).error).toContain('sigue vigente')
      intacto()

      const orden = ordenes()[0].name
      odoo.tablas['project.task'].push({ id: 9999, parent_id: tareas()[0].id, sale_line_id: false })
      // Se perdió la respuesta, pero Odoo sí la canceló
      odoo.fallar.set('sale.order.action_cancel', { veces: 1, haceIgual: true })
      expect(await (await eliminar()).json()).toEqual({ ok: true, avisos: [] })
      expect(ordenes()).toMatchObject([{ name: orden, state: 'cancel' }])
      expect(odoo.tablas['project.task'].map((t) => t.active)).toEqual([false, false])
      expect(db.tablas[T]).toHaveLength(1)
      expect(db.tablas[T][0]).toMatchObject({ placa: 'AEV931' })
      expect((db.tablas[T][0] as { id: number }).id).not.toBe(1)
      expect((db.tablas[T][0] as { codigo?: string }).codigo ?? null).toBeNull()
      expect(await traer()).toEqual([])
    })

    it('eliminar: si el camión tiene otro servicio ese día, no agrega fila; si no se puede archivar, avisa', async () => {
      db.tablas[T].push(completa({ id: 2, codigo: null, envio_estado: 'pendiente' }) as never)
      odoo.fallar.set('project.task.write', { veces: 1 })
      const r = await (await rutas.editar({ accion: 'eliminar', id: 1, enOdoo: true })).json()
      expect(r).toMatchObject({ ok: true, avisos: [expect.stringContaining('Archívala')] })
      expect(db.tablas[T].map((f) => (f as { id: number }).id)).toEqual([2])
    })

    it('filas de la hoja: se enlazan por código; si está en dos días, solo la del día del servicio', async () => {
      db.tablas[T] = [
        completa({ id: 1, fecha: '2026-12-29', codigo: 'S04000', envio_estado: 'enviado', contenedor: 'VIEJO' }),
        completa({ id: 2, codigo: 'S04000', envio_estado: 'enviado', contenedor: 'VIEJO' }),
      ] as never
      await traer()
      expect(guardada(2)).toMatchObject({ odoo_task_id: tareas()[0].id, contenedor: 'TIFU7210907' })
      expect(guardada(1)).toMatchObject({ odoo_task_id: null, contenedor: 'VIEJO', fecha: '2026-12-29' })
      expect(await cambiar({ contenedor: 'X' }, 1)).toMatchObject({ ok: false, error: expect.stringContaining('dos filas') })
    })

    it('permisos y campos', async () => {
      for (const campos of [{ zona: 'x' }, { codigo: 'x' }, { fecha: 'x' }, {}, null]) expect((await rutas.odoo({ id: 1, campos })).status).toBe(400)
      db.profile = { role: 'user', module_permissions: { servicios: { enabled: true, can_edit: false } } }
      expect((await rutas.odoo({ id: 1, campos: { contenedor: 'x' } })).status).toBe(403)
      expect((await rutas.odoo({ desde: '2026-12-28', hasta: '2027-01-03' })).status).toBe(200)
      db.profile = { role: 'conductor' }
      expect((await rutas.odoo({ desde: '2026-12-28', hasta: '2027-01-03' })).status).toBe(403)
    })
  })

  it('crea la semana con los camiones de Odoo; si no responde, con los guardados', async () => {
    odoo.tablas['fleet.vehicle'].push({ id: 9, license_plate: 'NUE-123', category_id: [1, 'Tractos'] }, { id: 10, license_plate: 'CAM111', category_id: [3, 'Camioneta'] }, { id: 11, license_plate: 'RIG222', category_id: false })
    db.tablas.programacion_camiones = [{ placa: 'RIG222', conductor: 'x' }, { placa: 'VENDIDO', conductor: null }]
    const crear = () => rutas.editar({ accion: 'crear_dias', desde: '2026-12-28', hasta: '2027-01-03' })
    expect((await crear()).status).toBe(200)
    expect(db.rpcs!.at(-1)).toMatchObject({ nombre: 'programacion_crear_dias', p_placas: ['AEV931', 'NUE123', 'RIG222'] })
    expect(camionesDeOdoo(null, [{ placa: 'B', conductor: 'x', activo: false }, { placa: 'A', conductor: null }]))
      .toEqual([{ placa: 'A', conductor: null, activo: true }, { placa: 'B', conductor: 'x', activo: false }])
    // Marcar y cambiar el conductor son independientes
    await rutas.editar({ accion: 'camion', placa: 'RIG222', activo: false })
    await rutas.editar({ accion: 'camion', placa: 'RIG222', conductor: 'y' })
    expect(db.tablas.programacion_camiones[0]).toMatchObject({ activo: false, conductor: 'y' })
    expect((await rutas.editar({ accion: 'camion', placa: 'RIG222' })).status).toBe(400)
  })
  it('sin respuesta de Odoo, la semana se crea igual', async () => {
    odoo.fallar.set('fleet.vehicle.search_read', { veces: 1 })
    db.tablas.programacion_camiones = [{ placa: 'RIG222', conductor: 'x' }]
    expect((await rutas.editar({ accion: 'crear_dias', desde: '2026-12-28', hasta: '2027-01-03' })).status).toBe(200)
    expect(db.rpcs!.at(-1)).toMatchObject({ p_placas: null })
  })

  it('cambia de día algo que no se envió', async () => {
    expect((await rutas.editar({ accion: 'mover', id: 1, fecha: '2027-01-02' })).status).toBe(200)
    expect(guardada()).toMatchObject({ fecha: '2027-01-02', envio_estado: 'pendiente' })
    Object.assign(guardada(), { envio_estado: 'enviado', codigo: 'S1' })
    expect((await rutas.editar({ accion: 'mover', id: 1, fecha: '2027-01-03' })).status).toBe(409)
  })

  it('corregir una fila con error la deja pendiente otra vez', async () => {
    Object.assign(guardada(), { envio_estado: 'error', envio_error: 'x' })
    await rutas.editar({ accion: 'editar', cambios: [{ id: 1, campos: { cliente: 'E & M S.R.L' } }] })
    expect(guardada()).toMatchObject({ envio_estado: 'pendiente', envio_error: null })
  })

  it('rechaza campos que no son de la hoja y a quien no puede editar', async () => {
    for (const campos of [{ codigo: 'S1' }, { envio_estado: 'enviado' }, {}, null]) {
      expect((await rutas.editar({ accion: 'editar', cambios: [{ id: 1, campos }] })).status).toBe(400)
    }
    for (const [profile, status] of [
      [{ role: 'conductor' }, 403], [{ role: 'viewer' }, 403], [{ role: 'user', module_permissions: { servicios: { enabled: true, can_edit: false } } }, 403],
    ] as const) {
      db.profile = profile
      expect((await rutas.editar({ accion: 'eliminar', id: 1 })).status).toBe(status)
      expect((await rutas.enviar({ id: 1 })).status).toBe(status)
    }
    db.user = null
    expect((await rutas.enviar({ id: 1 })).status).toBe(401)
    expect(ordenes()).toHaveLength(0)
    expect(db.tablas[T]).toHaveLength(1)
  })
})
