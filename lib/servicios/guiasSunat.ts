// Cruza las guías de transportista de SUNAT con los servicios de Odoo, para
// proponer los números que faltan en «N° Guías». Cada guía de transportista
// trae adentro el número de la guía del remitente.

import { contenedoresDe, type GreXml } from '@/lib/sunat/greXml'
import {
  ARCHIVO_TRANSPORTISTA, limpiarNumero, MAX_GUIAS, numeroDeArchivo, type Guia, type GuiaServicio, type TipoGuia,
} from './guias'
import { separarVehiculo } from './placa'

export type GreLeida = Pick<GreXml,
  'guiasRemitente' | 'greTransporte' | 'fecEmision' | 'fecTraslado' | 'remitente' | 'destinatario' | 'contenedores' | 'vehiculo'>

type Ref = [number, string] | false
export interface TareaCruce {
  id: number
  name: string
  stage_id: Ref
  partner_id: Ref
  parent_id?: Ref
  x_studio_fecha_de_la_programacin: string | false
  x_studio_placa: Ref
  x_studio_nmero_de_contenedor: string | false
  x_studio_almacen_de_destino: Ref
  [key: string]: unknown
}

export interface ServicioCruce {
  id: number
  codigo: string
  cliente: string
  destino: string
  fecha: string
  placa: string
  contenedores: string[]
  /** Números ya conocidos: los registrados y el del PDF en Odoo */
  numeros: string[]
}

const soloLetrasYNumeros = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')
const nombre = (r: Ref | undefined) => (r ? r[1] : '')

/** Para comparar: "T103-037931" y "T103-37931" son la misma guía */
export function claveNumero(numero: string): string {
  const limpio = limpiarNumero(numero) ?? ''
  const m = limpio.match(/^(.*-)?0*(\d+)$/)
  return m ? `${m[1] ?? ''}${m[2]}` : limpio
}

/** ¿Es la misma guía? A veces la oficina anota solo el número, sin la serie. */
function mismaGuia(anotada: string, deSunat: string): boolean {
  const a = claveNumero(anotada)
  const b = claveNumero(deSunat)
  return a === b || (!a.includes('-') && a === b.split('-')[1])
}

/** Servicios con los que se puede cruzar: sin subtareas ni cancelados */
export function serviciosParaCruce(tareas: TareaCruce[], guias: Map<number, GuiaServicio>): ServicioCruce[] {
  return tareas
    .filter((t) => !t.parent_id && !nombre(t.stage_id).toLowerCase().includes('cancel') && t.x_studio_fecha_de_la_programacin)
    .map((t) => ({
      id: t.id,
      codigo: t.name.split(' - ')[0],
      cliente: nombre(t.partner_id),
      destino: nombre(t.x_studio_almacen_de_destino),
      fecha: String(t.x_studio_fecha_de_la_programacin).slice(0, 10),
      placa: soloLetrasYNumeros(separarVehiculo(t.x_studio_placa)?.placa ?? ''),
      contenedores: contenedoresDe(t.x_studio_nmero_de_contenedor || ''),
      numeros: [
        ...(guias.get(t.id)?.guias ?? []).flatMap((g) => g.numero ?? []),
        numeroDeArchivo(t[ARCHIVO_TRANSPORTISTA]) ?? [],
      ].flat(),
    }))
}

const PALABRAS_COMUNES = new Set([
  'PERU', 'SOCIEDAD', 'ANONIMA', 'CERRADA', 'COMERCIAL', 'RESPONSABILIDAD', 'LIMITADA', 'EMPRESA', 'COMPANIA', 'CORPORACION',
  'GRUPO', 'INDUSTRIA', 'INDUSTRIAS', 'INDUSTRIAL', 'SERVICIOS', 'TRANSPORTE', 'TRANSPORTES', 'DISTRIBUIDORA', 'ALMACEN',
  'PLANTA', 'LIMA', 'CALLAO', 'INTERNACIONAL', 'GENERAL', 'GENERALES', 'PRODUCTOS', 'IMPORTACIONES', 'EXPORTACIONES',
])
function palabras(texto: string): string[] {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(/[^A-Z0-9]+/)
    .filter((p) => p.length >= 4 && !PALABRAS_COMUNES.has(p))
}
function seParecen(a: string, b: string): boolean {
  const de = new Set(palabras(b))
  return palabras(a).some((p) => de.has(p))
}

const diasEntre = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400_000

export interface Cruce {
  /** El servicio propuesto, solo cuando no queda duda */
  servicioId: number | null
  motivo: string
  /** Si hay duda: los servicios entre los que una persona elige */
  candidatos: number[]
}

/** A qué servicio pertenece una guía de transportista. En orden: número ya
 * conocido, contenedor + placa + fecha, y en carga suelta placa + fecha +
 * nombre. Si calza con más de uno, no elige. */
export function cruzarGre(gre: GreLeida, servicios: ServicioCruce[]): Cruce {
  const seguro = (s: ServicioCruce, motivo: string): Cruce => ({ servicioId: s.id, motivo, candidatos: [s.id] })
  const duda = (lista: ServicioCruce[], motivo: string): Cruce => ({ servicioId: null, motivo, candidatos: lista.map((s) => s.id) })

  const porNumero = servicios.filter((s) => s.numeros.some((n) => claveNumero(n) === claveNumero(gre.greTransporte)))
  if (porNumero.length === 1) return seguro(porNumero[0], 'N° de guía')
  if (porNumero.length > 1) return duda(porNumero, 'La guía ya figura en varios servicios')

  const fecha = gre.fecTraslado || gre.fecEmision
  const placa = soloLetrasYNumeros(gre.vehiculo)
  const aDias = (s: ServicioCruce, max: number) => diasEntre(s.fecha, fecha) <= max

  const porContenedor = servicios.filter((s) => s.contenedores.some((c) => gre.contenedores.includes(c)) && aDias(s, 3))
  if (porContenedor.length) {
    const conPlaca = porContenedor.filter((s) => placa && s.placa === placa)
    if (conPlaca.length === 1) return seguro(conPlaca[0], 'Contenedor y placa')
    return duda(porContenedor, conPlaca.length ? 'Mismo contenedor y placa en varios servicios' : 'Mismo contenedor, otra placa')
  }

  // Con contenedores distintos no es el mismo servicio
  const dePlaca = servicios.filter((s) =>
    placa && s.placa === placa && aDias(s, 1) && !(s.contenedores.length && gre.contenedores.length))
  if (!dePlaca.length) return duda([], 'Ningún servicio con esa placa y fecha')
  const mismoDia = dePlaca.filter((s) => aDias(s, 0))
  const sueltos = mismoDia.filter((s) => !s.contenedores.length)
  if (!gre.contenedores.length && sueltos.length) {
    const aDestino = sueltos.filter((s) => seParecen(gre.destinatario, s.destino))
    if (aDestino.length === 1) return seguro(aDestino[0], 'Placa, fecha y destino')
    if (mismoDia.length === 1 && seParecen(`${gre.destinatario} ${gre.remitente}`, sueltos[0].cliente)) {
      return seguro(sueltos[0], 'Placa, fecha y cliente')
    }
  }
  return duda(mismoDia.length ? mismoDia : dePlaca, mismoDia.length ? 'Solo coinciden placa y fecha' : 'Misma placa, un día de diferencia')
}

/** Guías que trae una guía de transportista: ella misma y las del remitente */
export function guiasDeGre(gre: GreLeida): { tipo: TipoGuia; numero: string }[] {
  return [
    ...gre.guiasRemitente.map((numero) => ({ tipo: 'remitente' as const, numero })),
    { tipo: 'transportista' as const, numero: gre.greTransporte },
  ]
}

/** Suma las guías nuevas sin tocar las que ya están. Una fila registrada sin
 * número se completa y conserva su estado; el resto entra como pendiente. */
export function juntarGuias(actuales: Guia[], nuevas: { tipo: TipoGuia; numero: string }[]): { guias: Guia[]; agregadas: typeof nuevas } {
  const guias = [...actuales]
  const agregadas: typeof nuevas = []
  for (const n of nuevas) {
    if (guias.some((g) => g.numero && mismaGuia(g.numero, n.numero))) continue
    const vacia = guias.findIndex((g) => g.tipo === n.tipo && !g.numero && !g.manual)
    if (vacia >= 0) guias[vacia] = { ...guias[vacia], numero: n.numero }
    else if (guias.length < MAX_GUIAS) guias.push({ ...n, estado: 'pendiente', manual: false })
    else continue
    agregadas.push(n)
  }
  return { guias, agregadas }
}

/** Ya está registrada junto a una de remitente: no hace falta leerla de SUNAT */
export function yaCompleta(numero: string, guias: Map<number, GuiaServicio>): boolean {
  for (const r of guias.values()) {
    const suya = r.guias.find((g) => g.numero && claveNumero(g.numero) === claveNumero(numero))
    if (suya) return r.guias.some((g) => g !== suya && g.tipo === 'remitente' && g.numero)
  }
  return false
}
