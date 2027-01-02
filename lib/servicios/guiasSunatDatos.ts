// Lee de SUNAT las guías de transportista de un rango de fechas. El token
// lo manda la extensión de Chrome (tools/sunat-extension).

import type { GreLeida } from './guiasSunat'

interface FilaGre { rucEmisor?: string; codCpe?: string; numSerie: string; numCpe: string | number; [k: string]: unknown }

const POR_PAGINA = 100
const MAX_PAGINAS = 30
const A_LA_VEZ = 4

export const TOKEN_VENCIDO = 'La conexión con SUNAT venció. Abre otra vez la Consulta GRE en SUNAT SOL y vuelve a buscar.'

async function listar(desde: string, hasta: string): Promise<FilaGre[]> {
  const filas = new Map<string, FilaGre>()
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const params = new URLSearchParams({
      fechaInicio: desde, fechaFin: hasta, tipoGre: 'TRANSPORTISTA', numRegistros: String(pagina * POR_PAGINA),
    })
    const res = await fetch(`/api/sunat/gre?${params}`)
    const json = await res.json().catch(() => ({}))
    if (json.status === 401 || json.status === 403) throw new Error(TOKEN_VENCIDO)
    if (!json.ok) throw new Error(json.error || `SUNAT no respondió bien (código ${json.status ?? res.status})`)
    const items: FilaGre[] = Array.isArray(json.data?.items) ? json.data.items : Array.isArray(json.data) ? json.data : []
    for (const f of items) filas.set(`${f.numSerie}-${f.numCpe}`, f)
    if (items.length < POR_PAGINA) return [...filas.values()]
  }
  throw new Error('Son demasiadas guías. Elige menos días.')
}

/** Anuladas, dadas de baja o rechazadas: no se proponen */
const anulada = (f: FilaGre) => Object.entries(f).some(([k, v]) =>
  /estado/i.test(k) && typeof v === 'string' && /baja|anulad|rechazad/i.test(v))

// Una guía emitida no cambia: no se vuelve a bajar en la misma visita
const leidas = new Map<string, GreLeida>()

async function leer(f: FilaGre): Promise<GreLeida> {
  const numero = `${f.numSerie}-${f.numCpe}`
  const previa = leidas.get(numero)
  if (previa) return previa
  const params = new URLSearchParams({ codCpe: f.codCpe ?? '31', numSerie: f.numSerie, numCpe: String(f.numCpe), tipo: 'xml' })
  if (f.rucEmisor) params.set('rucEmisor', f.rucEmisor)
  const res = await fetch(`/api/sunat/gre/descarga?${params}`)
  const json = await res.json().catch(() => ({}))
  if (res.status === 401 || res.status === 403) throw new Error(TOKEN_VENCIDO)
  if (!json.ok || !json.parsed) throw new Error(json.error || 'No se pudo leer la guía')
  const gre: GreLeida = { ...json.parsed, greTransporte: numero }
  leidas.set(numero, gre)
  return gre
}

export interface ResultadoSunat { gres: GreLeida[]; completas: number; anuladas: number; sinLeer: string[] }

/** `omitir` evita leer las guías que ya están completas en PayBox. */
export async function buscarGuiasSunat(
  desde: string, hasta: string, omitir: (numero: string) => boolean,
  avance: (leidas: number, total: number) => void, sigue: () => boolean,
): Promise<ResultadoSunat> {
  const todas = await listar(desde, hasta)
  const vigentes = todas.filter((f) => !anulada(f))
  const porLeer = vigentes.filter((f) => !omitir(`${f.numSerie}-${f.numCpe}`))
  const gres: GreLeida[] = []
  const sinLeer: string[] = []
  let siguiente = 0
  let hechas = 0
  let corte: Error | null = null
  avance(0, porLeer.length)
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (siguiente < porLeer.length && !corte && sigue()) {
      const f = porLeer[siguiente++]
      try {
        gres.push(await leer(f))
      } catch (e) {
        if (e instanceof Error && e.message === TOKEN_VENCIDO) corte = e
        else sinLeer.push(`${f.numSerie}-${f.numCpe}`)
      }
      avance(++hechas, porLeer.length)
    }
  }))
  // Lo ya leído queda guardado en memoria: al repetir, sigue de ahí
  if (corte) throw corte
  gres.sort((a, b) => a.greTransporte.localeCompare(b.greTransporte, 'es', { numeric: true }))
  return { gres, completas: vigentes.length - porLeer.length, anuladas: todas.length - vigentes.length, sinLeer }
}
