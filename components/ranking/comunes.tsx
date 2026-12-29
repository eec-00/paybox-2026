'use client'

import { Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  FACTOR_LABEL, PUNTAJE_MIN_TERMINADOS, desglosePuntaje,
  type EstadoConductor, type FactorPuntaje, type RankingConductor,
} from '@/lib/servicios/rankingConductores'

// Formatos y textos que comparten las vistas de Servicios > Ranking conductores.

/** Menos que esto en la base de un porcentaje = «pocos datos» (fila atenuada, al final) */
export const MIN_BASE = 3

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const fechaCorta = (s: string) => { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}` }
/** "23 dic" */
export const diaMes = (s: string) => `${s.slice(8, 10)} ${MESES[Number(s.slice(5, 7)) - 1]}`
/** "1 dic – 31 dic 2026" */
export function rangoTexto(start: string, end: string) {
  const f = (s: string, anio: boolean) => `${Number(s.slice(8, 10))} ${MESES[Number(s.slice(5, 7)) - 1]}${anio ? ` ${s.slice(0, 4)}` : ''}`
  return start === end ? f(start, true) : `${f(start, start.slice(0, 4) !== end.slice(0, 4))} – ${f(end, true)}`
}
export const num = (n: number) => n.toLocaleString('es-PE')
export const pctTxt = (v: number | null) => (v === null ? '—' : `${v}%`)
export const pctDe = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null)
export const linkTrailers = (nombre: string) => `/servicios/trailers?conductor=${encodeURIComponent(nombre)}`

export const ESTADO: Record<EstadoConductor, { label: string; clase: string }> = {
  ok: { label: 'Correcto', clase: 'bg-success-soft text-success-ink' },
  reg: { label: 'Regular', clase: 'bg-warning-soft text-warning-ink' },
  bad: { label: 'Deficiente', clase: 'bg-destructive-soft text-destructive-ink' },
  na: { label: 'Sin terminados', clase: 'bg-muted text-muted-foreground' },
}

export function EstadoBadge({ estado }: { estado: EstadoConductor }) {
  return <span className={cn('inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', ESTADO[estado].clase)}>{ESTADO[estado].label}</span>
}

/** Ordena por un porcentaje; las filas con poca base van al final. */
export function porPct(lista: RankingConductor[], pct: (c: RankingConductor) => number | null, base: (c: RankingConductor) => number, asc = false) {
  return lista
    .filter((c) => base(c) > 0 && pct(c) !== null)
    .sort((a, b) => {
      const pocosA = base(a) < MIN_BASE ? 1 : 0, pocosB = base(b) < MIN_BASE ? 1 : 0
      if (pocosA !== pocosB) return pocosA - pocosB
      const d = (pct(a)! - pct(b)!) * (asc ? 1 : -1)
      return d || base(b) - base(a)
    })
}

/** Qué dice cada factor del puntaje, en palabras y cantidades reales. */
export function textoFactor(k: FactorPuntaje, c: RankingConductor, maxTerminados: number): { linea: string; extra?: string } {
  switch (k) {
    case 'horas': return {
      linea: `Marcó él ${num(c.horasConductor)} de ${num(c.horasEsperadas)} horas`,
      extra: `La oficina llenó ${num(c.horasOficina)} · quedaron vacías ${num(c.horasVacias)}`,
    }
    case 'fotos': return c.fotosPedidas
      ? { linea: `Subió ${num(c.fotosEnviadas)} de ${num(c.fotosPedidas)} fotos obligatorias` }
      : { linea: 'No se le pidieron fotos: no cuenta' }
    case 'volumen': return { linea: `Terminó ${num(c.terminados)} servicios · el que más tiene: ${num(maxTerminados)}` }
    case 'app': return { linea: `Usó la app en ${num(c.terminadosConApp)} de ${num(c.terminados)} servicios terminados` }
    case 'puntualidad': return c.citasMedidas
      ? { linea: `Llegó a tiempo a ${num(c.citasATiempo)} de ${num(c.citasMedidas)} citas` }
      : { linea: 'Sin citas con hora registrada: no cuenta' }
  }
}

export const CONSEJO: Record<FactorPuntaje, string> = {
  horas: 'Marcar él las horas en la app',
  fotos: 'Subir todas las fotos obligatorias',
  volumen: 'Terminar más servicios',
  app: 'Usar la app en todos sus servicios',
  puntualidad: 'Llegar a tiempo a las citas',
}

export function GloboPuntaje({ c, maxTerminados }: { c: RankingConductor; maxTerminados: number }) {
  if (c.puntaje === null) {
    return (
      <>
        <p className="font-semibold">{c.nombre}</p>
        <p className="mt-1 text-white/70">Tiene {c.terminados} servicio{c.terminados !== 1 ? 's' : ''} terminado{c.terminados !== 1 ? 's' : ''}. Se necesitan al menos {PUNTAJE_MIN_TERMINADOS} para calcular su puntaje.</p>
      </>
    )
  }
  const partes = desglosePuntaje(c.factores)
  const faltas = partes.map((p) => ({ ...p, falta: Math.round(p.maximo - p.puntos) })).filter((p) => p.falta >= 1).sort((a, b) => b.falta - a.falta)
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <p className="truncate font-semibold">{c.nombre}</p>
        <p className="shrink-0 text-white/70"><span className="font-heading text-lg font-semibold text-white">{c.puntaje}</span> de 100</p>
      </div>
      <div className="mt-3 space-y-3">
        {partes.map((p) => {
          const t = textoFactor(p.factor, c, maxTerminados)
          const sinDatos = p.nota === null
          return (
            <div key={p.factor} className={cn(sinDatos && 'opacity-50')}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{FACTOR_LABEL[p.factor]}</span>
                <span className="shrink-0 tabular-nums text-white/70">
                  {sinDatos ? '—' : <><span className="font-semibold text-white">{Math.round(p.puntos)}</span> de {Math.round(p.maximo)} pts</>}
                </span>
              </div>
              {!sinDatos && (
                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-white/15" aria-hidden>
                  <span className="block h-full rounded-full bg-secondary" style={{ width: `${p.nota}%` }} />
                </span>
              )}
              <p className="mt-1 text-white/60">{t.linea}</p>
              {t.extra && !sinDatos && <p className="text-white/60">{t.extra}</p>}
            </div>
          )
        })}
      </div>
      {faltas.length > 0 ? (
        <div className="mt-4 border-t border-white/10 pt-3">
          <p className="mb-1.5 font-medium">Para llegar a 100 le falta:</p>
          <ul className="space-y-1">
            {faltas.map((f) => (
              <li key={f.factor} className="flex justify-between gap-3 text-white/70">
                <span>{CONSEJO[f.factor]}</span>
                <span className="shrink-0 font-semibold tabular-nums text-secondary">+{f.falta}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="mt-4 border-t border-white/10 pt-3 font-medium text-secondary">Puntaje perfecto en todo.</p>}
    </>
  )
}

export function Nota({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-5 flex items-start gap-1.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> <span>{children}</span>
    </p>
  )
}
