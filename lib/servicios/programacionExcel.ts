// Lectura de la hoja REG_OP descargada como Excel, y del texto que se copia y
// pega entre la hoja y PayBox.

import type * as XLSXTipo from 'xlsx'
import { normalizar, type Campo } from './programacion'

export type FilaImportada = Partial<Record<Campo, string>> & { fecha: string; codigo?: string }

const HOJA = 'REG_OP'
const ENCABEZADOS: Record<string, Campo | 'codigo' | 'fecha'> = {
  'NRO DE COTIZACION': 'codigo', FECHA: 'fecha', 'PLACA CAMION': 'placa', 'PLACA CARRETA': 'placa_carreta', CLIENTE: 'cliente',
  'SUB CLIENTE': 'sub_cliente', 'TIPO DE SERVICIO': 'tipo_servicio', 'TIPO DE CARGA': 'tipo_carga', 'HORA DE CITA': 'hora_cita',
  'REFERENCIA / BOOKING': 'referencia', TAMANO: 'tamanio', AGENCIA: 'agencia', 'ALMACEN DE RETIRO': 'almacen_retiro', DESTINO: 'destino',
  ZONA: 'zona', CONTENEDOR: 'contenedor', 'HORA / DETALLE DE LA DEVOLUCION': 'detalle_devolucion', CONDUCTOR: 'conductor', OBSERVACION: 'observacion',
}

const dos = (n: number) => String(n).padStart(2, '0')

function leerFecha(XLSX: typeof XLSXTipo, v: unknown): string | null {
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v)
    return d ? `${d.y}-${dos(d.m)}-${dos(d.d)}` : null
  }
  const m = String(v ?? '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  return m ? `${m[3]}-${dos(Number(m[2]))}-${dos(Number(m[1]))}` : null
}

function leerTexto(campo: string, crudo: unknown, visto: unknown): string {
  if (typeof crudo !== 'number') return String(crudo ?? '').trim()
  if (campo === 'hora_cita' && crudo >= 0 && crudo < 1) {
    const min = Math.round(crudo * 24 * 60)
    return `${Math.floor(min / 60)}:${dos(min % 60)}`
  }
  // Fechas sueltas en ZONA u OBSERVACION: como se ven. El resto son números
  // (referencias), que el formato podría redondear.
  const t = String(visto ?? '').trim()
  return /\d[/:-]\d/.test(t) ? t : String(crudo)
}

/** Filas de REG_OP desde una fecha (YYYY-MM-DD), en el orden de la hoja. */
export function leerRegOp(XLSX: typeof XLSXTipo, archivo: ArrayBuffer, desde: string): FilaImportada[] {
  const libro = XLSX.read(archivo, { type: 'array', sheets: HOJA })
  const hoja = libro.Sheets[HOJA]
  if (!hoja) throw new Error(`El archivo no tiene la hoja ${HOJA}`)
  const leer = (raw: boolean) => XLSX.utils.sheet_to_json<unknown[]>(hoja, { header: 1, raw, defval: null, blankrows: true })
  const crudas = leer(true)
  const vistas = leer(false)
  const columnas = (crudas[0] ?? []).map((h) => ENCABEZADOS[normalizar(String(h ?? ''))])
  if (!columnas.includes('fecha') || !columnas.includes('placa')) throw new Error(`La hoja ${HOJA} no tiene las columnas FECHA y PLACA CAMIÓN en la primera fila`)
  const iFecha = columnas.indexOf('fecha')

  return crudas.slice(1).flatMap((fila, i) => {
    const fecha = leerFecha(XLSX, fila[iFecha])
    if (!fecha || fecha < desde) return []
    const datos: FilaImportada = { fecha }
    columnas.forEach((campo, c) => {
      if (!campo || campo === 'fecha') return
      const t = leerTexto(campo, fila[c], vistas[i + 1]?.[c])
      if (t) datos[campo] = t
    })
    return [datos]
  })
}

// ─── Portapapeles (celdas separadas por tabulador, como Excel y Sheets) ──────

export function leerPegado(texto: string): string[][] {
  const t = texto.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  // Una celda entre comillas puede traer saltos de línea; "" es una comilla
  const celda = /(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))(\t|\n|$)/y
  const filas: string[][] = [[]]
  for (let m = celda.exec(t); m; m = celda.exec(t)) {
    filas[filas.length - 1].push(m[1] !== undefined ? m[1].replaceAll('""', '"') : m[2])
    if (!m[3]) break
    if (m[3] === '\n') filas.push([])
  }
  return filas
}

export const escribirCopiado = (filas: string[][]) =>
  filas.map((f) => f.map((c) => (/[\t\n"]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join('\t')).join('\n')
