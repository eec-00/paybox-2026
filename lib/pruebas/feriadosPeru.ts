// ============================================================================
// Feriados nacionales del Perú (calendario oficial, 16 fechas al año).
//
// Fijos: D. Leg. 713 y sus modificatorias, más los añadidos por la Ley 31788
// (7 de junio, 6 de agosto y 9 de diciembre, 2022) y la Ley 31950 (23 de
// julio, 2023). Jueves y Viernes Santo dependen de la Pascua y se calculan.
//
// Los «días no laborables» que decreta el Ejecutivo para el sector público
// NO son feriados y no están acá.
// ============================================================================

const FIJOS: Record<string, string> = {
  '01-01': 'Año Nuevo',
  '05-01': 'Día del Trabajo',
  '06-07': 'Batalla de Arica y Día de la Bandera',
  '06-29': 'San Pedro y San Pablo',
  '07-23': 'Día de la Fuerza Aérea del Perú',
  '07-28': 'Fiestas Patrias',
  '07-29': 'Fiestas Patrias',
  '08-06': 'Batalla de Junín',
  '08-30': 'Santa Rosa de Lima',
  '10-08': 'Combate de Angamos',
  '11-01': 'Día de Todos los Santos',
  '12-08': 'Inmaculada Concepción',
  '12-09': 'Batalla de Ayacucho',
  '12-25': 'Navidad',
}

/** Domingo de Pascua (calendario gregoriano, algoritmo de Meeus/Jones/Butcher) */
function pascua(anio: number): Date {
  const a = anio % 19
  const b = Math.floor(anio / 100)
  const c = anio % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31)
  const dia = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(Date.UTC(anio, mes - 1, dia, 12))
}

function isoMenos(d: Date, dias: number): string {
  return new Date(d.getTime() - dias * 86_400_000).toISOString().slice(0, 10)
}

const cache = new Map<number, Map<string, string>>()

/** Feriados de un año: fecha YYYY-MM-DD → nombre */
export function feriadosDelAnio(anio: number): Map<string, string> {
  let m = cache.get(anio)
  if (m) return m
  m = new Map(Object.entries(FIJOS).map(([md, nombre]) => [`${anio}-${md}`, nombre]))
  const p = pascua(anio)
  m.set(isoMenos(p, 3), 'Jueves Santo')
  m.set(isoMenos(p, 2), 'Viernes Santo')
  m = new Map(Array.from(m.entries()).sort(([a], [b]) => a.localeCompare(b)))
  cache.set(anio, m)
  return m
}

/** Nombre del feriado nacional de esa fecha (YYYY-MM-DD), o null si no es feriado */
export function feriadoPeru(fecha: string | false | null | undefined): string | null {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null
  return feriadosDelAnio(Number(fecha.slice(0, 4))).get(fecha) ?? null
}

/** ¿La fecha (YYYY-MM-DD) cae domingo? */
export function esDomingo(fecha: string | false | null | undefined): boolean {
  if (!fecha) return false
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() === 0
}
