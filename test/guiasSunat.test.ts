// Completar «N° Guías» con SUNAT: lectura del XML y cruce con los servicios.

import { describe, expect, it } from 'vitest'
import { contenedoresDe, parseGreXml } from '@/lib/sunat/greXml'
import {
  claveNumero, cruzarGre, juntarGuias, serviciosParaCruce, yaCompleta, type GreLeida, type TareaCruce,
} from '@/lib/servicios/guiasSunat'
import type { Guia, GuiaServicio } from '@/lib/servicios/guias'

const ref = (id: string, tipo: string) =>
  `<cac:AdditionalDocumentReference><cbc:ID>${id}</cbc:ID><cbc:DocumentTypeCode listName="x">${tipo}</cbc:DocumentTypeCode></cac:AdditionalDocumentReference>`
const xml = `<?xml version="1.0"?><DespatchAdvice>
<ext:UBLExtensions><x>firma MSCU9999999</x></ext:UBLExtensions>
<cbc:ID>EG03-9722</cbc:ID><cbc:IssueDate>2026-12-29</cbc:IssueDate>
<cbc:Note><![CDATA[IMPORTACION según contenedor: MSCU1234567]]></cbc:Note>
${ref('T036-21855', '09')}${ref('F001-55', '01')}${ref('T036-21856', '09')}
<cac:Shipment><cbc:ID>1</cbc:ID><cac:ShipmentStage><cac:TransitPeriod><cbc:StartDate>2026-12-30</cbc:StartDate></cac:TransitPeriod></cac:ShipmentStage>
<cac:TransportHandlingUnit><cbc:ID>-</cbc:ID><cac:TransportEquipment><cbc:ID>ATV751</cbc:ID></cac:TransportEquipment></cac:TransportHandlingUnit></cac:Shipment>
</DespatchAdvice>`

const gre = (o: Partial<GreLeida> = {}): GreLeida => ({
  greTransporte: 'EG03-9722', guiasRemitente: ['T036-21855'], fecEmision: '2026-12-29', fecTraslado: '2026-12-30',
  remitente: 'QUIMTIA S.A.', destinatario: 'REDONDOS S.A.', contenedores: [], vehiculo: 'ATV-751', ...o,
})
const tarea = (id: number, o: Partial<TareaCruce> = {}): TareaCruce => ({
  id, name: `S0${id} - Servicio de transporte`, stage_id: [1, 'En Ruta'], partner_id: [1, 'Quimtia S.A.'], parent_id: false,
  x_studio_fecha_de_la_programacin: '2026-12-30', x_studio_placa: [1, 'Volvo/FH/ATV751'], x_studio_nmero_de_contenedor: false,
  x_studio_almacen_de_destino: [1, 'REDONDOS - Huacho'], ...o,
})
const guia = (o: Partial<Guia> = {}): Guia => ({ tipo: 'remitente', numero: null, estado: 'pendiente', manual: false, ...o })
const registro = (servicio_id: number, guias: Guia[]): GuiaServicio =>
  ({ servicio_id, guias, sin_guia: false, planta: false, nota: null, updated_at: 'v1', updated_by: null })
const cruzar = (g: GreLeida, tareas: TareaCruce[], guias = new Map<number, GuiaServicio>()) => cruzarGre(g, serviciosParaCruce(tareas, guias))

describe('XML de la guía', () => {
  it('saca todas las guías del remitente y deja fuera otros documentos', () => {
    expect(parseGreXml(xml)).toMatchObject({
      greTransporte: 'EG03-9722', guiasRemitente: ['T036-21855', 'T036-21856'], fecTraslado: '2026-12-30',
      contenedores: ['MSCU1234567'], vehiculo: 'ATV-751',
    })
  })
  it('contenedores con espacios o guion', () => {
    expect(contenedoresDe('mscu 123456-7 / TGHU7654321')).toEqual(['MSCU1234567', 'TGHU7654321'])
  })
})

describe('cruce con el servicio', () => {
  it('manda el número del PDF de Odoo', () => {
    const t = tarea(2, { x_studio_placa: false, x_studio_gua_de_remisin_transportista_filename: '20523380347-31-EG03-09722.pdf' })
    expect(cruzar(gre(), [tarea(1), t])).toMatchObject({ servicioId: 2, motivo: 'N° de guía' })
  })
  it('contenedor + placa; con otra placa queda en duda', () => {
    const c = gre({ contenedores: ['MSCU1234567'] })
    const con = { x_studio_nmero_de_contenedor: 'MSCU 123456-7' }
    expect(cruzar(c, [tarea(1, con), tarea(2)])).toMatchObject({ servicioId: 1 })
    expect(cruzar(c, [tarea(1, { ...con, x_studio_placa: [2, 'X/Y/AAA111'] })])).toMatchObject({ servicioId: null, candidatos: [1] })
    expect(cruzar(c, [tarea(1, { ...con, x_studio_fecha_de_la_programacin: '2026-12-10' })]).candidatos).toEqual([])
    expect(cruzar(c, [tarea(1, { x_studio_nmero_de_contenedor: 'TGHU7654321' })]).candidatos).toEqual([])
  })
  it('carga suelta: elige por destino solo si es uno', () => {
    const otro = tarea(2, { x_studio_almacen_de_destino: [2, 'San Fernando - Chorrillos'] })
    expect(cruzar(gre(), [tarea(1), otro]).servicioId).toBe(1)
    expect(cruzar(gre(), [tarea(1), tarea(2)])).toMatchObject({ servicioId: null, candidatos: [1, 2] })
    expect(cruzar(gre({ destinatario: 'OTRA EMPRESA' }), [otro])).toMatchObject({ servicioId: 2, motivo: 'Placa, fecha y cliente' })
    expect(cruzar(gre({ destinatario: 'OTRA', remitente: 'OTRA' }), [otro]).servicioId).toBeNull()
  })
  it('un día de diferencia es duda; subtareas y cancelados no entran', () => {
    expect(cruzar(gre(), [tarea(1, { x_studio_fecha_de_la_programacin: '2026-12-29' })])).toMatchObject({ servicioId: null, candidatos: [1] })
    expect(cruzar(gre(), [tarea(1, { parent_id: [9, 'S9'] }), tarea(2, { stage_id: [3, 'Cancelado'] })]).candidatos).toEqual([])
  })
})

describe('juntar con lo ya registrado', () => {
  it('no repite guías aunque estén escritas distinto', () => {
    expect(claveNumero('t103-037931')).toBe('T103-37931')
    const actuales = [guia({ numero: 'T103-037931', estado: 'en_oficina' }), guia({ numero: '1273718' })]
    const r = juntarGuias(actuales, [{ tipo: 'remitente', numero: 'T103-37931' }, { tipo: 'remitente', numero: 'T001-1273718' }])
    expect(r).toEqual({ guias: actuales, agregadas: [] })
  })
  it('completa la fila sin número conservando su estado y agrega el resto', () => {
    const r = juntarGuias([guia({ estado: 'en_oficina' })], [{ tipo: 'remitente', numero: 'T1-1' }, { tipo: 'transportista', numero: 'EG03-1' }])
    expect(r.guias).toEqual([guia({ numero: 'T1-1', estado: 'en_oficina' }), guia({ tipo: 'transportista', numero: 'EG03-1' })])
  })
  it('solo salta las que ya tienen la del remitente', () => {
    const t = guia({ tipo: 'transportista', numero: 'EG03-9722' })
    expect(yaCompleta('EG03-9722', new Map([[1, registro(1, [t])]]))).toBe(false)
    expect(yaCompleta('EG03-9722', new Map([[1, registro(1, [t, guia({ numero: 'T1-1' })])]]))).toBe(true)
  })
})
