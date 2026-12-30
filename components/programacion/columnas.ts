import type { Campo, FilaProgramacion } from '@/lib/servicios/programacion'

// Mismo orden que la hoja REG_OP: así un bloque copiado de una cae igual en la otra.
export type ColumnaId = Campo | 'codigo' | 'fecha' | 'carencia'
export interface Columna {
  id: ColumnaId
  titulo: string
  ancho: number
  /** Tiene lista para elegir */
  lista?: boolean
  centrado?: boolean
}

export const COLUMNAS: Columna[] = [
  { id: 'codigo', titulo: 'NRO DE COTIZACION', ancho: 92 },
  { id: 'fecha', titulo: 'FECHA', ancho: 84 },
  { id: 'placa', titulo: 'PLACA CAMIÓN', ancho: 84, lista: true },
  { id: 'placa_carreta', titulo: 'PLACA CARRETA', ancho: 96, lista: true },
  { id: 'cliente', titulo: 'CLIENTE', ancho: 190, lista: true },
  { id: 'sub_cliente', titulo: 'SUB CLIENTE', ancho: 150 },
  { id: 'tipo_servicio', titulo: 'TIPO DE SERVICIO', ancho: 126, lista: true },
  { id: 'tipo_carga', titulo: 'TIPO DE CARGA', ancho: 96, lista: true },
  { id: 'hora_cita', titulo: 'HORA DE CITA', ancho: 90, centrado: true },
  { id: 'referencia', titulo: 'REFERENCIA / BOOKING', ancho: 156, centrado: true },
  { id: 'tamanio', titulo: 'TAMAÑO', ancho: 110, lista: true },
  { id: 'agencia', titulo: 'AGENCIA', ancho: 110, lista: true },
  { id: 'almacen_retiro', titulo: 'ALMACEN DE RETIRO', ancho: 260, lista: true },
  { id: 'destino', titulo: 'DESTINO', ancho: 260, lista: true },
  { id: 'zona', titulo: 'ZONA', ancho: 100 },
  { id: 'contenedor', titulo: 'CONTENEDOR', ancho: 122 },
  { id: 'detalle_devolucion', titulo: 'HORA / DETALLE DE LA DEVOLUCION', ancho: 170 },
  { id: 'conductor', titulo: 'CONDUCTOR', ancho: 230, lista: true },
  { id: 'carencia', titulo: 'CARENCIA DATOS', ancho: 250 },
  { id: 'observacion', titulo: 'OBSERVACION', ancho: 320 },
]

export const nombreDeCampo = (id: ColumnaId) => COLUMNAS.find((c) => c.id === id)!.titulo

export const ANCHO_NUMERO = 44
/** Quedan a la vista al desplazarse a la derecha: cotización, fecha y placa. */
export const FIJAS = 3
export const izquierdaDe = (col: number) => ANCHO_NUMERO + COLUMNAS.slice(0, col).reduce((s, c) => s + c.ancho, 0)
export const esEditable = (id: ColumnaId): id is Campo => id !== 'codigo' && id !== 'fecha' && id !== 'carencia'

export const fechaCorta = (f: string) => f.split('-').reverse().join('/')

/** Texto de una celda. `carencia` se calcula aparte: depende de la situación. */
export function textoDe(f: FilaProgramacion, id: ColumnaId, carencia: string): string {
  if (id === 'carencia') return carencia
  if (id === 'fecha') return fechaCorta(f.fecha)
  return f[id] ?? ''
}
