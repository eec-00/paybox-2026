// ============================================================================
// Motor de tarifa base por zona Odoo (módulo Pruebas · Pagos conductores).
//
// Fuentes (únicas):
//   · Ficha única de ejecución · Motor de tarifas · Demo 13/11/2026
//   · Reglas de liquidación de conductores · Guía piloto v1.0 · 07/11/2026
//   · Tarifario de conductores por zonas Odoo v0.9 (Excel) · 07/11/2026
//
// SOLO SIMULACIÓN: no paga, no descuenta, no escribe en Odoo ni hace Sync.
//
// Algoritmo (ficha §3):
//   A. Leer zona Odoo + cliente (partner_id) y filtrar reglas candidatas.
//   B. Contrato especial de cliente → ruta exacta → distrito físico acreditado;
//      comprobar operación + modalidad + carga + vigencia + conductor/tramo.
//   C. Una regla inequívoca → SIMULADO con rule_id, fuente e importe histórico.
//      Falta dato, conflicto o vigencia no aplicable → REQUIERE REVISIÓN sin
//      importe (nunca S/0).
//   D. «Provincia» no es Zona 0; nunca precio por nombre de depósito, GPS o
//      tarifa genérica de zona.
//
// Desde VIGENCIA_REGLAS_NOV (respuesta de Margiory, nov. 2026):
//   · Todos los distritos de una zona pagan igual por tipo de servicio, salvo
//     excepción aprobada: Ate se unifica con San Juan de Lurigancho en S/90.
//   · Distrito nuevo en una zona ya configurada: se propone la tarifa de la
//     zona; Administración la valida (tabla pruebas_tarifas_distrito) y desde
//     ahí se reutiliza para los siguientes servicios.
//   · Lo anterior a esa fecha conserva las tarifas viejas.
//
// Acreditación de tramos (guía §2–§3): con hitos operativos de la app
// (I08/I09 principal, I12 devolución, D10/D11 despacho). El cierre
// administrativo (I13/D12, «Servicio finalizado») nunca acredita un pago.
// ============================================================================

import { sumarDias } from '@/lib/fechas'
import { CROSLAND_EXCLUIDOS, CROSLAND_ODOO_IDS, esPuerto } from './adicionalesConductores'
import {
  reglasNuevas, servicioCodigo, VIGENCIA_REGLAS_NOV, type DevolucionPago, type ServicioPago, type TarifaAprobada,
} from './pagosConductores'

export const VERSION_TARIFARIO = 'Tarifario v0.9 · 07/11/2026'
/** Inicio de vigencia de las tarifas actuales: enero 2026 (confirmado por Margiory el 10/11/2026) */
export const FECHA_FUENTE = '2026-01-01'

const EXCEL = 'Excel tarifario v0.9'

export type EstadoMotor = 'simulado' | 'requiere_revision'

export type TipoServicioOdoo = 'Importación' | 'Exportación' | 'Traslado Interno' | 'Despacho'
export type ModalidadOdoo = 'Contenedor 20' | 'Contenedor 40' | 'Carga Suelta' | 'Isotanque'
export type CargaOdoo = 'General' | 'IMO' | 'IQBF'

const CONTENEDOR: ModalidadOdoo[] = ['Contenedor 20', 'Contenedor 40']
const TODAS: CargaOdoo[] = ['General', 'IMO', 'IQBF']

export interface Regla {
  id: string
  zona: string
  distrito: string
  /** Otros nombres del mismo distrito físico (no zonas ni depósitos) */
  alias: string[]
  operaciones: TipoServicioOdoo[]
  modalidades: ModalidadOdoo[]
  cargas: CargaOdoo[]
  monto: number
  fuente: string
  estadoFuente: string
  /** Alcance que el Excel marca «por confirmar»: simula, pero con alerta */
  alcancePorConfirmar: string | null
  /** Importe antes de VIGENCIA_REGLAS_NOV si cambió con la unificación de zona; null si no cambió */
  montoAnterior: number | null
}

// ── Catálogo · hoja 00_TARIFARIO_MICHAEL ────────────────────────────────

/** [fila Excel, zona, distrito, alias, general, imo/iqbf, despacho, importes antes de VIGENCIA_REGLAS_NOV si cambiaron] */
type Fila = [number, string, string, string[], number, number, number, [number, number, number]?]

const FILAS: Fila[] = [
  [6, 'Zona 1', 'Callao', [], 70, 70, 80],
  [7, 'Zona 2', 'Lima (Cercado)', ['Lima', 'Cercado de Lima'], 80, 80, 90],
  [8, 'Zona 3', 'Los Olivos', [], 80, 80, 90],
  [9, 'Zona 3', 'Puente Piedra', [], 80, 80, 90],
  [10, 'Zona 3', 'Ventanilla', [], 80, 80, 90],
  // Zona 4 unificada en S/90 (Margiory, nov. 2026): antes Ate pagaba 80/80/90
  [11, 'Zona 4', 'Ate', [], 90, 90, 100, [80, 80, 90]],
  [12, 'Zona 4', 'San Juan de Lurigancho', [], 90, 90, 100],
  [13, 'Zona 5', 'Ancón', [], 90, 90, 100],
  [14, 'Zona 6', 'Chorrillos', [], 90, 90, 100],
  [15, 'Zona 6', 'Huachipa', [], 90, 90, 100],
  [16, 'Zona 6', 'Villa el Salvador', [], 90, 90, 100],
  [17, 'Zona 7', 'Lurín', [], 100, 110, 110],
]

// 20 y 40 pies, importación y exportación pagan igual (Margiory, 10/11/2026)
const ALCANCE_CONTENEDOR = null

function claveDistrito(d: string): string {
  return normalizar(d).replace(/\(.*\)/, '').trim().replace(/ /g, '-')
}

/** Importes que Margiory confirmó el 10/11/2026 como «lo que se viene pagando» */
const CONFIRMADOS = ['San Juan de Lurigancho', 'Lurín']
const UNIFICADOS = ['Ate']

export const REGLAS_ORDINARIAS: Regla[] = FILAS.flatMap(([fila, zona, distrito, alias, general, imo, despacho, antes]) => {
  const id = `${zona.replace('Zona ', 'Z')}-${claveDistrito(distrito)}`
  const base = {
    zona, distrito, alias,
    fuente: `${EXCEL} · 00_TARIFARIO_MICHAEL fila ${fila}`,
    estadoFuente: UNIFICADOS.includes(distrito)
      ? `UNIFICADA CON SAN JUAN DE LURIGANCHO EN S/90 (MARGIORY, NOV. 2026) · ANTES S/${antes?.[0]}`
      : CONFIRMADOS.includes(distrito) ? 'HISTÓRICA · CONFIRMADA POR MARGIORY (10/11/2026)' : 'HISTÓRICA · NO APROBADA',
  }
  return [
    { ...base, id: `${id}-GEN`, operaciones: ['Importación', 'Exportación'], modalidades: CONTENEDOR, cargas: ['General'], monto: general, alcancePorConfirmar: ALCANCE_CONTENEDOR, montoAnterior: antes?.[0] ?? null },
    { ...base, id: `${id}-IMO`, operaciones: ['Importación', 'Exportación'], modalidades: CONTENEDOR, cargas: ['IMO', 'IQBF'], monto: imo, alcancePorConfirmar: ALCANCE_CONTENEDOR, montoAnterior: antes?.[1] ?? null },
    { ...base, id: `${id}-DES`, operaciones: ['Despacho'], modalidades: ['Carga Suelta'], cargas: TODAS, monto: despacho, alcancePorConfirmar: null, montoAnterior: antes?.[2] ?? null },
  ] satisfies Regla[]
})

/** Importe de la regla para la fecha del servicio: lo anterior a VIGENCIA_REGLAS_NOV conserva la tarifa vieja */
export function montoVigente(r: Regla, fecha: string | null): number {
  return r.montoAnterior !== null && !reglasNuevas(fecha) ? r.montoAnterior : r.monto
}

/** Sufijo de producto de la regla (GEN, IMO, DES) */
export function productoDe(r: Regla): TarifaAprobada['producto'] | null {
  const suf = r.id.split('-').pop()
  return suf === 'GEN' || suf === 'IMO' || suf === 'DES' ? suf : null
}

export const PRODUCTO_LABEL: Record<TarifaAprobada['producto'], string> = {
  GEN: 'contenedor carga general',
  IMO: 'contenedor IMO/IQBF',
  DES: 'despacho carga suelta',
}

// ── Catálogo · hoja 02_RUTAS_Y_EXCEPCIONES ──────────────────────────────

function itk(id: string, fila: number, operacion: TipoServicioOdoo, monto: number): Regla {
  return {
    id, zona: 'Zona 1', distrito: 'Callao', alias: [], operaciones: [operacion], modalidades: ['Isotanque'],
    cargas: TODAS, monto, fuente: `${EXCEL} · 02_RUTAS_Y_EXCEPCIONES fila ${fila}`,
    estadoFuente: 'LITERAL HISTÓRICO · NO HOMOLOGADO', alcancePorConfirmar: null, montoAnterior: null,
  }
}

export const REGLAS_ITK: Regla[] = [
  itk('ITK-01', 22, 'Importación', 70),
  itk('ITK-02', 23, 'Exportación', 60),
  itk('ITK-03', 24, 'Traslado Interno', 60),
]

export const TARIFARIO: Regla[] = [...REGLAS_ORDINARIAS, ...REGLAS_ITK]

export type ConceptoRuta = 'Contenedor general' | 'Despacho carga suelta' | 'Traslado isotanque'

export interface RutaEspecial {
  id: string
  fila: number
  ruta: string
  concepto: ConceptoRuta
  monto: number
  estadoFuente: string
  /** Solo las aprobadas por Margiory se simulan; el resto queda en revisión */
  simulable: boolean
}

const ruta = (id: string, fila: number, r: string, concepto: ConceptoRuta, monto: number, estadoFuente: string): RutaEspecial =>
  ({ id, fila, ruta: r, concepto, monto, estadoFuente, simulable: estadoFuente === APROBADA })

const NO_ACTIVAR = 'RUTA HISTÓRICA · PRUEBA / NO ACTIVAR'
const MANUAL = 'RUTA HISTÓRICA · MANUAL HASTA DEFINIR'
/** Rutas aprobadas por Margiory el 10/11/2026 (las tres «match exacto / por aprobar») */
const APROBADA = 'RUTA APROBADA POR MARGIORY (10/11/2026) · MATCH EXACTO'

export const RUTAS_ESPECIALES: RutaEspecial[] = [
  ruta('RT01', 5, 'CALLAO - CHANCAY - CALLAO', 'Contenedor general', 130, NO_ACTIVAR),
  ruta('RT02', 6, 'CALLAO - CHANCAY - CALLAO - CHANCAY', 'Contenedor general', 200, NO_ACTIVAR),
  ruta('RT03', 7, 'CALLAO - CHANCAY - LURÍN', 'Contenedor general', 180, NO_ACTIVAR),
  ruta('RT04', 8, 'CALLAO - CHANCAY - LURÍN - CHANCAY', 'Contenedor general', 250, NO_ACTIVAR),
  ruta('RT05', 9, 'CALLAO - HUACHO', 'Despacho carga suelta', 150, NO_ACTIVAR),
  ruta('RT06', 10, 'LURÍN - HUACHO', 'Despacho carga suelta', 200, NO_ACTIVAR),
  ruta('RT07', 11, 'CHILCA Y PUNTA HERMOSA', 'Contenedor general', 120, MANUAL),
  ruta('RT08', 12, 'CALLAO - MELCHORITA', 'Contenedor general', 200, APROBADA),
  ruta('RT09', 13, 'NEXA', 'Traslado isotanque', 110, MANUAL),
  ruta('RT10', 14, 'CALLAO - CHANCAY - PUCUSANA', 'Despacho carga suelta', 130, APROBADA),
  ruta('RT11', 15, 'LURÍN - CHANCAY', 'Despacho carga suelta', 180, APROBADA),
  ruta('RT12', 16, 'CIENEGUILLA', 'Despacho carga suelta', 110, MANUAL),
  ruta('RT13', 17, 'CALERA', 'Despacho carga suelta', 220, MANUAL),
]

/** CR-01..CR-04 (Excel 02 filas 18–21; guía §3.06 TDC). Zona original del Sxxxxx. */
export const REGLAS_CROSLAND = {
  'CR-01': { fila: 18, monto: 90, concepto: 'Integral A (principal + devolución)' },
  'CR-02': { fila: 19, monto: 70, concepto: 'Tramo principal A' },
  'CR-03': { fila: 20, monto: 20, concepto: 'Retorno B a depósito ordinario' },
  'CR-04': { fila: 21, monto: 30, concepto: 'Retorno B a DPW/APMT' },
} as const
export type ReglaCrosland = keyof typeof REGLAS_CROSLAND

export interface ClienteEspecial {
  clave: 'crosland'
  /** partner_id de Odoo que se pagan con este contrato (empresa, sedes y contactos) */
  odooIds: number[]
  /** partner_id que llevan el nombre pero NO entran al contrato */
  excluidos: number[]
  nombre: string
}

export const CLIENTES_ESPECIALES: ClienteEspecial[] = [
  { clave: 'crosland', nombre: 'CROSLAND', odooIds: Object.keys(CROSLAND_ODOO_IDS).map(Number), excluidos: Object.keys(CROSLAND_EXCLUIDOS).map(Number) },
]

// ── Entrada ─────────────────────────────────────────────────────────────

/** Marca de hito de la app que acredita un tramo */
export interface HitoMarca {
  /** Código de la guía (I08, I12, D10…) o clave de la app si la guía no lo codifica */
  codigo: string
  etiqueta: string
  /** 'YYYY-MM-DD HH:mm' */
  momento: string
}

export interface TramoEntrada {
  conductorId: number | null
  conductor: string | null
  /** Hito operativo que acredita el tramo; null si no está marcado */
  hito: HitoMarca | null
  /** Solo devolución: depósito físico */
  almacen?: string | null
}

export interface EntradaMotor {
  servicio: string
  taskId: number | null
  clienteId: number | null
  cliente: string | null
  zona: string | null
  tipoServicio: string | null
  modalidad: string | null
  tipoCarga: string | null
  fecha: string | null
  principal: TramoEntrada
  /** Devolución del vacío (importación); null si no hay tramo de retorno */
  retorno: TramoEntrada | null
  /** Distrito físico económico; null si no hay. `alerta` se muestra cuando la fuente aún está por confirmar */
  destino: {
    distrito: string; acreditado: boolean; fuente: string; alerta?: string
    /** Almacén de Destino de Odoo (planta o dirección de entrega del cliente): las rutas nuevas se tarifan por él */
    almacenId?: number | null; almacen?: string | null
  } | null
  /** Itinerario completo acreditado (rutas especiales); null si no hay */
  itinerario: string | null
  origen: 'odoo' | 'mock'
}

// ── Salida ──────────────────────────────────────────────────────────────

/** Línea de liquidación simulada (guía §4) */
export interface LineaMotor {
  servicio: string
  tramo: 'principal' | 'retorno'
  conductorId: number | null
  conductor: string | null
  concepto: string
  ruleId: string | null
  monto: number | null
  estado: EstadoMotor
  version: string
  hito: HitoMarca | null
  fuente: string | null
}

export interface PasoTraza {
  paso: 'A' | 'B' | 'C' | 'D'
  ok: boolean
  detalle: string
}

/**
 * Destino sin importe propio: tarifa a configurar en Paybox. Si la zona paga
 * igual en todos sus distritos se propone ese importe; si no (Provincia, zona
 * sin tarifa única) `monto` es null y se escribe a mano.
 */
export interface PropuestaTarifa {
  zona: string
  distrito: string
  producto: TarifaAprobada['producto']
  monto: number | null
  /** Reglas de la zona de donde sale el importe (vacío si no hay propuesta) */
  base: string[]
  /** Fecha del servicio que originó la propuesta: vigencia sugerida */
  fecha: string | null
  /** Destino exacto (Almacén de Destino de Odoo) al que se le pone precio; null = todo el distrito */
  almacenId: number | null
  almacen: string | null
}

export interface ResultadoMotor {
  servicio: string
  origen: EntradaMotor['origen']
  estado: EstadoMotor
  /** Suma de líneas; null si alguna requiere revisión */
  total: number | null
  lineas: LineaMotor[]
  ruleIds: string[]
  motivos: string[]
  alertas: string[]
  candidatos: string[]
  traza: PasoTraza[]
  /** Distrito nuevo: importe propuesto, aún sin validar */
  propuesta: PropuestaTarifa | null
  /** Siempre false: no hay pagos, descuentos ni sincronización */
  efectoFinanciero: false
}

// ── Utilidades ──────────────────────────────────────────────────────────

/** Mayúsculas, sin tildes, guiones con un espacio a cada lado */
export function normalizar(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim()
}

const RE_SERVICIO = /^S\d{5}$/

const CAMPOS: [keyof EntradaMotor, string][] = [
  ['clienteId', 'ID de cliente (partner_id)'],
  ['zona', 'zona Odoo'],
  ['tipoServicio', 'tipo de servicio'],
  ['modalidad', 'modalidad'],
  ['tipoCarga', 'tipo de carga'],
  ['fecha', 'fecha del servicio'],
]

export function camposNulos(e: EntradaMotor): string[] {
  const faltan = CAMPOS.filter(([k]) => e[k] === null || e[k] === '').map(([, l]) => l)
  if (e.principal.conductorId === null) faltan.push('conductor')
  return faltan
}

export function clienteEspecial(e: EntradaMotor): ClienteEspecial | null {
  return CLIENTES_ESPECIALES.find(c => e.clienteId !== null && c.odooIds.includes(e.clienteId)) ?? null
}

/** Cliente con nombre de contrato especial que no está en su lista (o excluido): se avisa, no se aplica */
function nombreEspecialFueraDeLista(e: EntradaMotor): ClienteEspecial | null {
  return CLIENTES_ESPECIALES.find(c => {
    const n = normalizar(e.cliente)
    return n.includes(normalizar(c.nombre)) || n.includes(normalizar(c.nombre).replace('OSL', 'OSSL'))
  }) ?? null
}

function coincideDistrito(r: Regla, distrito: string): boolean {
  const d = normalizar(distrito)
  return [r.distrito, ...r.alias].some(n => normalizar(n) === d)
}

function conceptoCompatible(c: ConceptoRuta, e: EntradaMotor): boolean {
  switch (c) {
    case 'Contenedor general': return CONTENEDOR.includes(e.modalidad as ModalidadOdoo) && e.tipoCarga === 'General'
    case 'Despacho carga suelta': return e.tipoServicio === 'Despacho' && e.modalidad === 'Carga Suelta'
    case 'Traslado isotanque': return e.tipoServicio === 'Traslado Interno' && e.modalidad === 'Isotanque'
  }
}

/** Sin vigencia aprobada: no se aplica antes de la fecha de la fuente (sin retroactivo) */
function fueraDeVigencia(fecha: string): string | null {
  return fecha < FECHA_FUENTE
    ? `Fecha ${fecha} anterior a la vigencia de las tarifas actuales (enero 2026): no se aplica retroactivo`
    : null
}

const ALERTA_VIGENCIA = 'Vigente desde enero 2026 (Margiory, 10/11/2026); sigue siendo simulación hasta el cierre del piloto'

/** RF guía §4: un tramo admite una sola línea por conductor */
export function lineasDuplicadas(lineas: LineaMotor[]): string[] {
  const vistas = new Set<string>()
  const dup: string[] = []
  for (const l of lineas) {
    const k = `${l.servicio}|${l.tramo}|${l.conductorId}`
    if (vistas.has(k)) dup.push(k)
    vistas.add(k)
  }
  return dup
}

// ── Motor ───────────────────────────────────────────────────────────────

class Corrida {
  traza: PasoTraza[] = []
  alertas: string[] = []
  candidatos: string[] = []
  propuesta: PropuestaTarifa | null = null
  constructor(readonly e: EntradaMotor) {}

  paso(paso: PasoTraza['paso'], ok: boolean, detalle: string) {
    this.traza.push({ paso, ok, detalle })
  }

  linea(tramo: LineaMotor['tramo'], t: TramoEntrada, concepto: string, ruleId: string | null, monto: number | null, fuente: string | null): LineaMotor {
    return {
      servicio: this.e.servicio, tramo, conductorId: t.conductorId, conductor: t.conductor, concepto, ruleId, monto,
      estado: monto === null ? 'requiere_revision' : 'simulado', version: VERSION_TARIFARIO, hito: t.hito, fuente,
    }
  }

  revision(motivos: string[], lineas?: LineaMotor[]): ResultadoMotor {
    return this.cerrar(lineas ?? [this.linea('principal', this.e.principal, 'Tarifa base', null, null, null)], motivos)
  }

  cerrar(lineas: LineaMotor[], motivos: string[] = []): ResultadoMotor {
    const dup = lineasDuplicadas(lineas)
    if (dup.length) {
      this.paso('C', false, `Líneas duplicadas: ${dup.join(', ')}`)
      lineas = lineas.map(l => ({ ...l, monto: null, estado: 'requiere_revision' }))
      motivos = [...motivos, 'Pago duplicado detectado']
    }
    const revision = motivos.length > 0 || lineas.some(l => l.estado === 'requiere_revision')
    if (!revision) this.paso('C', true, `SIMULADO: ${lineas.map(l => `${l.ruleId} S/${l.monto}`).join(' + ')}`)
    return {
      servicio: this.e.servicio, origen: this.e.origen,
      estado: revision ? 'requiere_revision' : 'simulado',
      total: revision ? null : lineas.reduce((t, l) => t + l.monto!, 0),
      lineas, ruleIds: lineas.flatMap(l => l.ruleId ? [l.ruleId] : []),
      motivos, alertas: this.alertas, candidatos: this.candidatos, traza: this.traza, propuesta: this.propuesta, efectoFinanciero: false,
    }
  }
}

/** ¿La regla cubre el producto del servicio? */
function cubre(r: Regla, e: EntradaMotor): boolean {
  return r.operaciones.includes(e.tipoServicio as TipoServicioOdoo)
    && r.modalidades.includes(e.modalidad as ModalidadOdoo)
    && r.cargas.includes(e.tipoCarga as CargaOdoo)
}

/** Clave de distrito para comparar aprobaciones (sin tildes ni mayúsculas) */
export function claveAprobacion(zona: string, distrito: string, producto: string): string {
  return `${normalizar(zona)}|${normalizar(distrito)}|${producto}`
}

/** Producto tarifario (GEN, IMO, DES) del servicio; null si no es uno de los tres */
export function productoDeEntrada(e: Pick<EntradaMotor, 'tipoServicio' | 'modalidad' | 'tipoCarga'>): TarifaAprobada['producto'] | null {
  if (e.tipoServicio === 'Despacho' && e.modalidad === 'Carga Suelta') return 'DES'
  if ((e.tipoServicio === 'Importación' || e.tipoServicio === 'Exportación') && CONTENEDOR.includes(e.modalidad as ModalidadOdoo)) {
    if (e.tipoCarga === 'General') return 'GEN'
    if (e.tipoCarga === 'IMO' || e.tipoCarga === 'IQBF') return 'IMO'
  }
  return null
}

/**
 * Tarifa configurada en Paybox para el destino y producto, vigente a la fecha
 * del servicio. Primero la del destino exacto (Almacén de Destino); si no hay,
 * la de todo el distrito.
 */
export function tarifaConfigurada(
  aprobadas: TarifaAprobada[], zona: string, distrito: string, producto: TarifaAprobada['producto'], fecha: string | null,
  almacenId: number | null = null,
): TarifaAprobada | null {
  const clave = claveAprobacion(zona, distrito, producto)
  const vigentes = aprobadas.filter(a => claveAprobacion(a.zona, a.distrito, a.producto) === clave
    && (!a.vigenteDesde || (!!fecha && fecha >= a.vigenteDesde)))
  return (almacenId ? vigentes.find(a => a.almacenId === almacenId) : undefined)
    ?? vigentes.find(a => !a.almacenId) ?? null
}

const idConfigurada = (zona: string, distrito: string, producto: string, almacenId?: number | null) =>
  `${zona === 'Provincia' ? 'PROV' : zona.replace('Zona ', 'Z')}-${claveDistrito(distrito)}${almacenId ? `-A${almacenId}` : ''}-${producto}`

const fechaCorta = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')

/** Marcas de la app que acreditan el tramo principal, en palabras del usuario */
const MARCA_TRAMO: Record<string, string> = {
  Despacho: '«Fin descarga» o «Salida destino»',
  Importación: '«Fin descarga» o «Salida del cliente»',
  Exportación: '«Entrega contenedor lleno»',
  'Traslado Interno': 'el fin de la operación en el punto B',
}

/** Motivo de revisión cuando el precio ya está pero falta el hito del conductor */
function motivoSinHito(e: EntradaMotor, precio: number, destino: string): string {
  const marca = MARCA_TRAMO[e.tipoServicio ?? ''] ?? 'el hito que acredita el tramo'
  return `Precio S/${precio} (${destino}) listo, pero no se suma: el conductor no marcó ${marca} en la app (el cierre administrativo no cuenta)`
}

/** Destino con tarifa configurada en Paybox: se usa ese importe (prima sobre el Excel) */
function simularConfigurada(c: Corrida, distrito: string, t: TarifaAprobada, excel: Regla | null): ResultadoMotor {
  const e = c.e
  const id = idConfigurada(e.zona!, distrito, t.producto, t.almacenId)
  c.candidatos = [id]
  const quien = t.actualizadoPor ?? t.aprobadoPor
  c.paso('B', true, `«${distrito}» con tarifa configurada en Paybox: S/${t.monto}${quien ? ` (${quien})` : ''}${t.vigenteDesde ? ` · vigente desde ${fechaCorta(t.vigenteDesde)}` : ''}`)
  if (!e.principal.hito) {
    c.paso('B', false, 'Tramo sin hito operativo marcado')
    return c.revision([motivoSinHito(e, t.monto, t.almacenId && t.almacen ? t.almacen : distrito)])
  }
  c.paso('B', true, `Tramo acreditado por ${e.principal.hito.codigo} ${e.principal.hito.momento}`)
  const fecha = t.actualizadoAt ?? t.aprobadoAt
  const origen = excel
    ? `TARIFA EDITADA EN PAYBOX: reemplaza S/${montoVigente(excel, e.fecha)} del Excel (${excel.id})`
    : e.zona === 'Provincia' ? 'TARIFA DE DESTINO EN PROVINCIA CONFIGURADA EN PAYBOX' : 'TARIFA DE DISTRITO CONFIGURADA EN PAYBOX'
  c.alertas.push(`${origen}${quien ? ` · ${quien}, ${fechaCorta(fecha)}` : ''}${t.notas ? ` · ${t.notas}` : ''}. ${ALERTA_VIGENCIA}`)
  const nombre = t.almacenId && t.almacen ? `${t.almacen} (${distrito})` : `${distrito}${excel ? '' : ` (${e.zona === 'Provincia' ? 'destino' : 'zona'})`}`
  return c.cerrar([c.linea('principal', e.principal, `Tarifa ${nombre}`, id, t.monto, 'Tarifa configurada en Paybox · pruebas_tarifas_distrito')])
}

/** Destino sin tarifa: queda en revisión con la propuesta para configurarla */
function proponer(c: Corrida, distrito: string, producto: TarifaAprobada['producto'], monto: number | null, base: string[], motivo: string): ResultadoMotor {
  c.propuesta = {
    zona: c.e.zona!, distrito, producto, monto, base, fecha: c.e.fecha,
    almacenId: c.e.destino?.almacenId ?? null, almacen: c.e.destino?.almacen ?? null,
  }
  if (base.length) c.candidatos = base
  return c.revision([motivo])
}

/**
 * Distrito sin importe propio en una zona ya configurada (desde VIGENCIA_REGLAS_NOV):
 * se propone la tarifa de la zona; si Administración ya la validó, se reutiliza.
 */
function simularDistritoNuevo(c: Corrida, distrito: string, aprobadas: TarifaAprobada[]): ResultadoMotor {
  const e = c.e
  const deZona = REGLAS_ORDINARIAS.filter(r => r.zona === e.zona && cubre(r, e))
  const producto = deZona.map(productoDe).find(Boolean) ?? productoDeEntrada(e)
  const montos = Array.from(new Set(deZona.map(r => montoVigente(r, e.fecha))))
  if (!producto) {
    const detalle = `${e.zona} no tiene tarifa para ${e.tipoServicio} · ${e.modalidad} · ${e.tipoCarga}`
    c.paso('B', false, detalle)
    return c.revision([`«${distrito}» no tiene importe propio en el tarifario. ${detalle}`])
  }
  const config = tarifaConfigurada(aprobadas, e.zona!, distrito, producto, e.fecha, e.destino?.almacenId)
  if (config) return simularConfigurada(c, distrito, config, null)
  if (montos.length !== 1) {
    const detalle = deZona.length === 0
      ? `${e.zona} no tiene tarifa para ${e.tipoServicio} · ${e.modalidad} · ${e.tipoCarga}`
      : `Los distritos de ${e.zona} no pagan lo mismo (${montos.map(m => `S/${m}`).join(', ')}): no se puede proponer una tarifa de zona`
    c.paso('B', false, `${detalle}; falta definir el importe`)
    return proponer(c, distrito, producto, null, [], `«${distrito}» no tiene importe propio en el tarifario. ${detalle}: hay que definir el importe a mano`)
  }
  const [monto] = montos
  c.paso('B', false, `«${distrito}» sin importe propio: tarifa de ${e.zona} propuesta S/${monto} (${deZona.map(r => r.id).join(', ')}), pendiente de validar`)
  return proponer(c, distrito, producto, monto, deZona.map(r => r.id),
    `«${distrito}» es nuevo en ${e.zona}: se propone la tarifa de la zona (S/${monto}); Administración debe validarla antes de aplicarla`)
}

export function simularTarifa(e: EntradaMotor, aprobadas: TarifaAprobada[] = []): ResultadoMotor {
  const c = new Corrida(e)

  // A · servicio, zona y cliente
  if (!RE_SERVICIO.test(e.servicio)) {
    c.paso('A', false, `Código de servicio inválido: «${e.servicio}»`)
    return c.revision(['Servicio sin código Sxxxxx'])
  }
  const nulos = camposNulos(e)
  if (nulos.length) {
    c.paso('A', false, `Campos nulos: ${nulos.join(', ')}`)
    return c.revision([`Faltan datos de Odoo: ${nulos.join(', ')}`])
  }
  c.paso('A', true, `${e.servicio} · cliente ${e.clienteId} (${e.cliente}) · ${e.zona} · ${e.fecha}`)

  // B1 · contrato especial de cliente
  const especial = clienteEspecial(e)
  if (especial) {
    c.paso('B', true, `Contrato especial ${especial.nombre} (cliente ${e.clienteId}, lista confirmada por Margiory 12/11/2026): prima sobre la tarifa de zona`)
    return simularCrosland(c)
  }
  const parecido = nombreEspecialFueraDeLista(e)
  if (parecido) {
    c.alertas.push(e.clienteId !== null && parecido.excluidos.includes(e.clienteId)
      ? `«${e.cliente}» lleva el nombre ${parecido.nombre} pero Margiory lo excluyó del contrato (12/11/2026): se calcula como cliente ordinario`
      : `«${e.cliente}» lleva el nombre ${parecido.nombre} pero no está en la lista del contrato: se calcula como cliente ordinario; confirmar con Margiory`)
  }

  // B2 · ruta exacta
  if (e.itinerario) return simularRuta(c, e.itinerario)

  // D · Provincia: solo con ruta exacta o con tarifa de destino configurada en Paybox
  if (e.zona === 'Provincia') return simularProvincia(c, aprobadas)

  // B3 · distrito físico acreditado
  c.candidatos = TARIFARIO.filter(r => r.zona === e.zona).map(r => r.id)
  if (!e.destino) {
    c.paso('B', false, 'Sin destino físico económico acreditado')
    return c.revision(['Destino físico sin acreditar (lo verifica Operaciones): la zona sola no determina el importe'])
  }
  if (!e.destino.acreditado) {
    c.paso('B', false, `Destino «${e.destino.distrito}» sin acreditar (${e.destino.fuente})`)
    return c.revision([`Destino «${e.destino.distrito}» no acreditado por Operaciones`])
  }
  const delDistrito = TARIFARIO.filter(r => coincideDistrito(r, e.destino!.distrito))
  if (delDistrito.length === 0 && reglasNuevas(e.fecha)) {
    c.paso('B', true, `Destino acreditado: ${e.destino.distrito} (${e.destino.fuente})`)
    if (e.destino.alerta) c.alertas.push(e.destino.alerta)
    return simularDistritoNuevo(c, e.destino.distrito, aprobadas)
  }
  if (delDistrito.length === 0) {
    const prod = productoDeEntrada(e)
    const config = prod ? tarifaConfigurada(aprobadas, e.zona!, e.destino.distrito, prod, e.fecha, e.destino.almacenId) : null
    if (config) {
      c.paso('B', true, `Destino acreditado: ${e.destino.distrito} (${e.destino.fuente})`)
      return simularConfigurada(c, e.destino.distrito, config, null)
    }
    c.paso('B', false, `«${e.destino.distrito}» sin importe literal en el Excel`)
    return c.revision([`«${e.destino.distrito}» no tiene importe literal en el tarifario: no se extiende la tarifa de otro distrito de la zona`])
  }
  const enZona = delDistrito.filter(r => r.zona === e.zona)
  if (enZona.length === 0) {
    c.paso('B', false, `«${e.destino.distrito}» es ${delDistrito[0].zona}; la tarea dice ${e.zona}`)
    return c.revision([`Zona de la tarea (${e.zona}) y destino (${e.destino.distrito}, ${delDistrito[0].zona}) no coinciden: no se corrige la zona por deducción`])
  }
  c.candidatos = enZona.map(r => r.id)
  c.paso('B', true, `Destino acreditado: ${e.destino.distrito} (${e.destino.fuente})`)
  if (e.destino.alerta) c.alertas.push(e.destino.alerta)

  const exactas = enZona.filter(r => cubre(r, e))
  if (exactas.length !== 1) {
    const detalle = exactas.length === 0
      ? `Ninguna regla de ${e.destino.distrito} cubre ${e.tipoServicio} · ${e.modalidad} · ${e.tipoCarga}`
      : `Reglas en conflicto: ${exactas.map(r => r.id).join(', ')}`
    c.paso('B', false, detalle)
    return c.revision([detalle])
  }
  const [regla] = exactas
  const prodRegla = productoDe(regla)
  const editada = prodRegla ? tarifaConfigurada(aprobadas.filter(a => !a.almacenId), e.zona!, e.destino.distrito, prodRegla, e.fecha) : null
  if (editada) return simularConfigurada(c, regla.distrito, editada, regla)
  c.paso('B', true, `${regla.id}: ${e.tipoServicio} · ${e.modalidad} · ${e.tipoCarga}`)

  const vig = fueraDeVigencia(e.fecha!)
  if (vig) {
    c.paso('B', false, vig)
    return c.revision([vig])
  }
  if (!e.principal.hito) {
    c.paso('B', false, 'Tramo sin hito operativo marcado')
    return c.revision([motivoSinHito(e, montoVigente(regla, e.fecha), regla.distrito)])
  }
  c.paso('B', true, `Tramo acreditado por ${e.principal.hito.codigo} ${e.principal.hito.momento}`)

  const monto = montoVigente(regla, e.fecha)
  if (regla.montoAnterior !== null && monto === regla.montoAnterior) {
    c.alertas.push(`Servicio anterior al ${VIGENCIA_REGLAS_NOV.split('-').reverse().join('/')}: conserva la tarifa anterior S/${monto} (la unificada es S/${regla.monto})`)
  } else {
    c.alertas.push(`${regla.estadoFuente}. ${ALERTA_VIGENCIA}`)
  }
  if (regla.alcancePorConfirmar) c.alertas.push(regla.alcancePorConfirmar)
  return c.cerrar([c.linea('principal', e.principal, `Tarifa ${regla.distrito}`, regla.id, monto, regla.fuente)])
}

function simularProvincia(c: Corrida, aprobadas: TarifaAprobada[]): ResultadoMotor {
  const e = c.e
  const sinTarifa = '«Provincia» no tiene tarifa ordinaria ni equivale a Zona 0: requiere ruta especial con itinerario completo acreditado o una tarifa de destino configurada'
  if (!e.destino || !e.destino.acreditado) {
    c.paso('D', false, e.destino ? `«Provincia» con destino «${e.destino.distrito}» sin acreditar` : '«Provincia» sin itinerario ni destino acreditado')
    return c.revision([sinTarifa])
  }
  c.paso('B', true, `Destino acreditado: ${e.destino.distrito} (${e.destino.fuente})`)
  if (e.destino.alerta) c.alertas.push(e.destino.alerta)
  const producto = productoDeEntrada(e)
  if (!producto) {
    c.paso('D', false, `Producto ${e.tipoServicio} · ${e.modalidad} · ${e.tipoCarga} sin tarifa por destino`)
    return c.revision([sinTarifa])
  }
  const config = tarifaConfigurada(aprobadas, 'Provincia', e.destino.distrito, producto, e.fecha, e.destino.almacenId)
  if (config) return simularConfigurada(c, e.destino.distrito, config, null)
  c.paso('D', false, `«Provincia» · ${e.destino.distrito}: destino sin tarifa configurada`)
  return proponer(c, e.destino.distrito, producto, null, [],
    `«Provincia» no equivale a Zona 0: «${e.destino.distrito}» es un destino nuevo, hay que definir su tarifa (se reutiliza en los siguientes servicios)`)
}

function simularRuta(c: Corrida, itinerario: string): ResultadoMotor {
  const e = c.e
  const r = RUTAS_ESPECIALES.find(x => normalizar(x.ruta) === normalizar(itinerario))
  c.candidatos = RUTAS_ESPECIALES.map(x => x.id)
  if (!r) {
    c.paso('B', false, `Itinerario «${itinerario}» sin coincidencia exacta`)
    return c.revision([`El itinerario «${itinerario}» no coincide exactamente con ninguna ruta especial`])
  }
  c.candidatos = [r.id]
  if (!conceptoCompatible(r.concepto, e)) {
    c.paso('B', false, `${r.id} es «${r.concepto}»; el producto es ${e.tipoServicio} · ${e.modalidad} · ${e.tipoCarga}`)
    return c.revision([`Producto distinto al de la ruta ${r.id} (${r.concepto})`])
  }
  if (!r.simulable) {
    c.paso('B', false, `${r.id}: ${r.estadoFuente}`)
    return c.revision([`Ruta ${r.id} en estado «${r.estadoFuente}»: no se simula importe`])
  }
  const vig = fueraDeVigencia(e.fecha!)
  if (vig) {
    c.paso('B', false, vig)
    return c.revision([vig])
  }
  if (!e.principal.hito) {
    c.paso('B', false, 'Ruta sin hito operativo marcado')
    return c.revision([motivoSinHito(e, r.monto, `ruta ${r.ruta}`)])
  }
  c.paso('B', true, `${r.id} ${r.ruta} · ${r.concepto}`)
  c.alertas.push(`${r.estadoFuente}. ${ALERTA_VIGENCIA}`)
  return c.cerrar([c.linea('principal', e.principal, `Ruta ${r.ruta}`, r.id, r.monto, `${EXCEL} · 02_RUTAS_Y_EXCEPCIONES fila ${r.fila}`)])
}

/** Guía §3.06: líneas por ejecutor; A integral nunca recibe otro tramo base */
function simularCrosland(c: Corrida): ResultadoMotor {
  const e = c.e
  c.candidatos = Object.keys(REGLAS_CROSLAND)
  const fuente = (id: ReglaCrosland) => `${EXCEL} · 02_RUTAS_Y_EXCEPCIONES fila ${REGLAS_CROSLAND[id].fila} · Guía v1.0 §3.06`
  const linea = (tramo: LineaMotor['tramo'], t: TramoEntrada, id: ReglaCrosland | null) =>
    c.linea(tramo, t, id ? REGLAS_CROSLAND[id].concepto : (tramo === 'principal' ? 'Crosland principal' : 'Crosland retorno'),
      id, id ? REGLAS_CROSLAND[id].monto : null, id ? fuente(id) : null)

  if (e.tipoServicio !== 'Importación') {
    c.paso('B', false, `Crosland con ${e.tipoServicio}: los repartos A/B son de importación`)
    return c.revision(['Los repartos Crosland (CR-01..CR-04) cubren importación con devolución del vacío'])
  }
  const vig = fueraDeVigencia(e.fecha!)
  if (vig) {
    c.paso('B', false, vig)
    return c.revision([vig])
  }

  const A = e.principal
  const B = e.retorno
  if (!A.hito) {
    c.paso('B', false, 'Principal sin I08/I09')
    return c.revision(['Tramo principal de A sin I08/I09 acreditado'], [linea('principal', A, null)])
  }
  c.paso('B', true, `Principal de ${A.conductor} acreditado por ${A.hito.codigo} ${A.hito.momento}`)
  if (!B || !B.hito || B.conductorId === null) {
    c.paso('B', false, 'Devolución sin I12')
    return c.revision(['Devolución sin I12 acreditado: no se sabe si es integral (CR-01) o reparto A/B'], [linea('principal', A, null)])
  }
  c.alertas.push('Excepción de cliente pendiente de vigencia y sede (Excel v0.9); B se acredita con I12 en su subtarea asignada, el EIR se adjunta solo cuando lo entregan (Rosario, 11/11)')

  if (B.conductorId === A.conductorId) {
    c.paso('B', true, `Mismo conductor devolvió (${B.hito.codigo} ${B.hito.momento}) → CR-01`)
    return c.cerrar([linea('principal', A, 'CR-01')])
  }
  const lineaA = linea('principal', A, 'CR-02')
  if (!B.almacen) {
    c.paso('B', false, `Devolución de ${B.conductor} sin depósito físico`)
    return c.revision(['Depósito de devolución de B sin registrar'], [lineaA, linea('retorno', B, null)])
  }
  const idB: ReglaCrosland = esPuerto(B.almacen) ? 'CR-04' : 'CR-03'
  c.paso('B', true, `${B.conductor} devolvió en ${B.almacen} (${B.hito.codigo} ${B.hito.momento}) → ${idB}`)
  return c.cerrar([lineaA, linea('retorno', B, idB)])
}

// ── Servicios reales de Odoo ────────────────────────────────────────────

/** Hito que acredita el tramo principal por flujo (guía §2–§3), con su código */
const HITOS_PRINCIPAL: Record<string, [string, string][]> = {
  importacion: [['salida_cliente', 'I09'], ['fin_descarga', 'I08']],
  despacho: [['salida_destino', 'D11'], ['fin_descarga', 'D10']],
  exportacion: [['entrega_contenedor_lleno', 'Entrega contenedor lleno']],
  traslado_interno: [['fin_operacion_b', 'Fin operación punto B']],
  isotanque_lleno: [['fin_descarga_entrega', 'Fin descarga/entrega']],
  isotanque_vacio: [['entrega_vacio', 'Entrega isotanque vacío']],
}

function momento(fecha: string | false, min: number): string {
  const base = fecha || '1970-01-01'
  const dia = sumarDias(base, Math.floor(min / 1440))
  const m = ((min % 1440) + 1440) % 1440
  return `${dia} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function hitoDe(s: ServicioPago, opciones: [string, string][]): HitoMarca | null {
  for (const [key, codigo] of opciones) {
    const h = s.horarios.linea.find(x => x.key === key)
    if (h && h.min !== null) return { codigo, etiqueta: h.label, momento: momento(s.fecha, h.min) }
  }
  return null
}

export const ALERTA_FUENTE_DESTINO = 'Distrito tomado del «Almacén de Destino» de Odoo: fuente por confirmar con Operaciones (ficha §2)'

/**
 * Servicio de /api/pruebas/pagos-conductores → entrada del motor. El distrito
 * sale del «Almacén de Destino» de la tarea (dirección de entrega del cliente,
 * con su distrito en Odoo), con alerta hasta que Operaciones confirme la
 * fuente. Exportación queda sin destino: falta confirmar qué campo es la planta
 * del cliente. El itinerario no es un dato estructurado en Odoo: queda null.
 */
function destinoDesdeOdoo(s: ServicioPago): EntradaMotor['destino'] {
  const a = s.almacenDestino
  if (!a || s.atributos.tipoServicio === 'Exportación') return null
  if (!a.distrito) return { distrito: a.nombre, acreditado: false, fuente: 'Almacén de Destino sin distrito en Odoo' }
  return { distrito: a.distrito, acreditado: true, fuente: `Almacén de Destino: ${a.nombre}`, alerta: ALERTA_FUENTE_DESTINO, almacenId: a.id, almacen: a.nombre }
}

export function entradaDesdeOdoo(s: ServicioPago, devoluciones: DevolucionPago[]): EntradaMotor {
  const [d] = devoluciones.filter(x => x.padreId === s.id)
  let retorno: TramoEntrada | null = null
  if (d) {
    retorno = {
      conductorId: d.conductorId, conductor: d.conductor, almacen: d.almacen,
      hito: d.devueltoMin === null ? null : { codigo: 'I12', etiqueta: 'Contenedor vacío devuelto (subtarea)', momento: momento(d.fecha, d.devueltoMin) },
    }
  } else if (s.flujo === 'importacion' && !s.devolucionOtroConductor) {
    retorno = { conductorId: s.conductorId, conductor: s.conductor, almacen: null, hito: hitoDe(s, [['contenedor_devuelto', 'I12']]) }
  }
  return {
    servicio: servicioCodigo(s.name), taskId: s.id, clienteId: s.clienteId, cliente: s.cliente,
    zona: s.atributos.zona, tipoServicio: s.atributos.tipoServicio, modalidad: s.atributos.modalidad,
    tipoCarga: s.atributos.tipoCarga, fecha: s.fecha || null,
    principal: { conductorId: s.conductorId, conductor: s.conductor, hito: hitoDe(s, HITOS_PRINCIPAL[s.flujo] ?? []) },
    retorno, destino: destinoDesdeOdoo(s), itinerario: null, origen: 'odoo',
  }
}

// ── Casos de demostración (mock controlado, NO datos reales) ────────────

/** Fecha de los casos mock: primer lunes con las reglas de VIGENCIA_REGLAS_NOV */
const FECHA_MOCK = '2026-11-23'
const I08: HitoMarca = { codigo: 'I08', etiqueta: 'Fin descarga', momento: `${FECHA_MOCK} 14:20` }
const I12: HitoMarca = { codigo: 'I12', etiqueta: 'Contenedor vacío devuelto', momento: `${FECHA_MOCK} 18:05` }
const D10: HitoMarca = { codigo: 'D10', etiqueta: 'Fin descarga', momento: `${FECHA_MOCK} 15:00` }

const A = (hito: HitoMarca | null = I08): TramoEntrada => ({ conductorId: 101, conductor: 'Conductor A (mock)', hito })
const B = (almacen: string | null, hito: HitoMarca | null = I12): TramoEntrada => ({ conductorId: 102, conductor: 'Conductor B (mock)', hito, almacen })

const mock = (over: Partial<EntradaMotor> & Pick<EntradaMotor, 'servicio'>): EntradaMotor => ({
  taskId: null, clienteId: 9001, cliente: 'CLIENTE ORDINARIO (mock)', zona: 'Zona 4',
  tipoServicio: 'Importación', modalidad: 'Contenedor 40', tipoCarga: 'General', fecha: FECHA_MOCK,
  principal: A(), retorno: null, destino: null, itinerario: null, origen: 'mock', ...over,
})

const acreditado = (distrito: string) => ({ distrito, acreditado: true, fuente: 'Caso de prueba controlado' })
const CROSLAND = { clienteId: 308, cliente: 'CROSLAND MOTOS S.A.C (mock)', zona: 'Zona 5' }

export type GrupoCaso = 'zona' | 'ruta' | 'crosland' | 'control'

export interface CasoDemo {
  /** zona: 00_TARIFARIO_MICHAEL · ruta: rutas aprobadas de 02_RUTAS_Y_EXCEPCIONES · crosland: CR-01..CR-04 · control: el motor debe frenar */
  grupo: GrupoCaso
  /** Etiqueta corta de la fila (Zona 4, RT08, CR-01, Control) */
  etiqueta: string
  /** Prueba obligatoria de la ficha de ejecución (§4) que cubre el caso */
  prueba?: 'P1' | 'P2' | 'P3'
  titulo: string
  esperado: string
  entrada: EntradaMotor
}

export const GRUPOS_CASO: Record<GrupoCaso, { titulo: string; descripcion: string }> = {
  zona: { titulo: 'Tarifario por zona', descripcion: 'Hoja 00_TARIFARIO_MICHAEL: cada distrito de las zonas 1 a 7 con contenedor carga general, contenedor IMO/IQBF y despacho de carga suelta.' },
  ruta: { titulo: 'Rutas especiales aprobadas', descripcion: 'Hoja 02_RUTAS_Y_EXCEPCIONES: las tres rutas aprobadas por Margiory (10/11/2026), con itinerario exacto. Las demás se mantienen sin activar.' },
  crosland: { titulo: 'Excepción Crosland', descripcion: 'Hoja 02_RUTAS_Y_EXCEPCIONES, CR-01 a CR-04: integral, reparto A/B y devolución en DPW/APMT.' },
  control: { titulo: 'Controles', descripcion: 'Casos en que el motor debe frenar el cálculo porque falta un dato o una decisión: nunca se paga por deducción (ficha de ejecución §3-C, §3-D y §5).' },
}

/** Pruebas obligatorias de la ficha de ejecución §4 (hoja del Excel v0.9): P1 Ate vs SJL, P2 Crosland A/B, P3 Lurín */
const PRUEBAS_FICHA: Record<string, 'P1' | 'P2' | 'P3'> = {
  S91111: 'P1', S91121: 'P1', S90003: 'P1',
  S90011: 'P2', S90012: 'P2', S90013: 'P2', S90014: 'P2',
  S91171: 'P3', S91172: 'P3', S90023: 'P3', S90024: 'P3',
}

const TIPOS_CASO = [
  { sufijo: '1', etiqueta: 'contenedor carga general', col: 4, over: {} },
  { sufijo: '2', etiqueta: 'contenedor IMO/IQBF', col: 5, over: { tipoCarga: 'IMO' } },
  { sufijo: '3', etiqueta: 'despacho carga suelta', col: 6, over: { tipoServicio: 'Despacho', modalidad: 'Carga Suelta', principal: A(D10) } },
] as const

/** Un caso por distrito y tipo de servicio: S91 + fila del Excel + tipo (S91111 = fila 11 Ate, carga general) */
const CASOS_ZONA: CasoDemo[] = FILAS.flatMap(fila => {
  const [n, zona, distrito] = fila
  return TIPOS_CASO.map(t => ({
    grupo: 'zona' as const, etiqueta: zona,
    titulo: `${distrito} · ${t.etiqueta}`,
    esperado: `SIMULADO S/${fila[t.col]}`,
    entrada: mock({ servicio: `S91${String(n).padStart(2, '0')}${t.sufijo}`, zona, destino: acreditado(distrito), ...t.over }),
  }))
})

const CASOS_BASE: CasoDemo[] = [
  ...CASOS_ZONA,
  { grupo: 'ruta', etiqueta: 'RT08', titulo: 'Callao – Melchorita · contenedor carga general', esperado: 'SIMULADO S/200',
    entrada: mock({ servicio: 'S90033', zona: 'Provincia', itinerario: 'CALLAO - MELCHORITA' }) },
  { grupo: 'ruta', etiqueta: 'RT10', titulo: 'Callao – Chancay – Pucusana · despacho carga suelta', esperado: 'SIMULADO S/130',
    entrada: mock({ servicio: 'S90037', zona: 'Provincia', tipoServicio: 'Despacho', modalidad: 'Carga Suelta', itinerario: 'CALLAO - CHANCAY - PUCUSANA', principal: A(D10) }) },
  { grupo: 'ruta', etiqueta: 'RT11', titulo: 'Lurín – Chancay · despacho carga suelta', esperado: 'SIMULADO S/180',
    entrada: mock({ servicio: 'S90038', zona: 'Provincia', tipoServicio: 'Despacho', modalidad: 'Carga Suelta', itinerario: 'LURÍN - CHANCAY', principal: A(D10) }) },
  { grupo: 'crosland', etiqueta: 'CR-01', titulo: 'A hace el integral (descarga y devolución)', esperado: 'SIMULADO A S/90',
    entrada: mock({ servicio: 'S90011', ...CROSLAND, retorno: { ...A(I12), almacen: 'Depósito ordinario' } }) },
  { grupo: 'crosland', etiqueta: 'CR-02/03', titulo: 'A principal + B devuelve en depósito ordinario', esperado: 'SIMULADO A S/70 + B S/20',
    entrada: mock({ servicio: 'S90012', ...CROSLAND, retorno: B('Depósito ordinario') }) },
  { grupo: 'crosland', etiqueta: 'CR-02/04', titulo: 'A principal + B devuelve en DPW', esperado: 'SIMULADO A S/70 + B S/30',
    entrada: mock({ servicio: 'S90013', ...CROSLAND, retorno: B('DPW Callao') }) },
  { grupo: 'crosland', etiqueta: 'CR', titulo: 'B sin I12 (devolución sin acreditar)', esperado: 'REQUIERE REVISIÓN, sin pago a A ni B',
    entrada: mock({ servicio: 'S90014', ...CROSLAND, retorno: B('DPW Callao', null) }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Zona 4 sin distrito acreditado', esperado: 'REQUIERE REVISIÓN: la zona sola no define el importe',
    entrada: mock({ servicio: 'S90003' }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Tarea en Zona 1 con destino Lurín', esperado: 'REQUIERE REVISIÓN: zona y distrito no coinciden',
    entrada: mock({ servicio: 'S90031', zona: 'Zona 1', destino: acreditado('Lurín') }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Ate · servicio anterior a la unificación de la Zona 4', esperado: 'SIMULADO S/80: conserva la tarifa anterior',
    entrada: mock({ servicio: 'S90004', fecha: '2026-11-13', destino: acreditado('Ate') }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Zona 7 · Pachacámac (distrito nuevo, sin tarifa propia)', esperado: 'REQUIERE REVISIÓN: propone S/100 de la Zona 7 hasta que Administración la valide',
    entrada: mock({ servicio: 'S90024', zona: 'Zona 7', destino: acreditado('Pachacamac') }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Lurín · servicio de diciembre 2025', esperado: 'REQUIERE REVISIÓN: antes de la vigencia (enero 2026)',
    entrada: mock({ servicio: 'S90023', zona: 'Zona 7', fecha: '2025-12-15', destino: acreditado('Lurín') }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Provincia sin ruta', esperado: 'REQUIERE REVISIÓN: Provincia no es Zona 0',
    entrada: mock({ servicio: 'S90032', zona: 'Provincia', tipoServicio: 'Despacho', modalidad: 'Carga Suelta', principal: A(D10) }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Ruta no activa · Callao – Huacho (RT05)', esperado: 'REQUIERE REVISIÓN: se mantiene sin activar',
    entrada: mock({ servicio: 'S90034', zona: 'Provincia', tipoServicio: 'Despacho', modalidad: 'Carga Suelta', itinerario: 'CALLAO - HUACHO', principal: A(D10) }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Ate sin hito operativo (solo cierre administrativo)', esperado: 'REQUIERE REVISIÓN',
    entrada: mock({ servicio: 'S90035', destino: acreditado('Ate'), principal: A(null) }) },
  { grupo: 'control', etiqueta: 'Control', titulo: 'Servicio sin variante en Odoo', esperado: 'REQUIERE REVISIÓN: campos nulos',
    entrada: mock({ servicio: 'S90036', zona: null, modalidad: null, tipoCarga: null }) },
]

export const CASOS_DEMO: CasoDemo[] = CASOS_BASE.map(c => {
  const prueba = PRUEBAS_FICHA[c.entrada.servicio]
  return prueba ? { ...c, prueba } : c
})
