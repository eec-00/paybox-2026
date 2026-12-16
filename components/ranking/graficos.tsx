'use client'

import Link from 'next/link'
import { cn } from '@/lib/utils'

// Piezas visuales de Servicios > Ranking conductores. Estética sobria: un solo
// tono (azul marino de marca) en dos intensidades, y el dorado como único
// acento. Los colores de estado (rojo/ámbar) solo marcan lo que está mal.
export const COLORES = {
  marino: '#1a2332',
  marinoSuave: '#B9C2CF',
  dorado: '#C98A1B',
  gris: '#E4E8EC',
}

export interface Segmento { valor: number; color: string; label: string }

/** Nivel de un porcentaje: ≥80 bien, ≥60 regular, resto bajo. */
export type Nivel = 'ok' | 'reg' | 'bad' | 'na'
export function nivelDe(v: number | null): Nivel {
  if (v === null) return 'na'
  return v >= 80 ? 'ok' : v >= 60 ? 'reg' : 'bad'
}
/** Solo lo bajo se pinta; lo demás queda en el color de texto. */
export const NIVEL_TEXTO: Record<Nivel, string> = {
  ok: 'text-foreground', reg: 'text-foreground', bad: 'text-destructive-ink', na: 'text-muted-foreground',
}

export function Leyenda({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Leyenda">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: i.color }} aria-hidden /> {i.label}
        </span>
      ))}
    </div>
  )
}

/** Bloque blanco sin adornos: título, ayuda opcional y acciones. */
export function Panel({ titulo, descripcion, acciones, children, className, cuerpo }: {
  titulo: string
  descripcion?: React.ReactNode
  acciones?: React.ReactNode
  children: React.ReactNode
  className?: string
  cuerpo?: string
}) {
  return (
    <section className={cn('rounded-2xl bg-card shadow-[0_1px_2px_rgba(26,35,50,0.05),0_0_0_1px_rgba(26,35,50,0.05)]', className)}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-6 pt-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{titulo}</h2>
          {descripcion && <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{descripcion}</p>}
        </div>
        {acciones}
      </header>
      <div className={cuerpo ?? 'px-6 pb-6 pt-5'}>{children}</div>
    </section>
  )
}

/** Iniciales del conductor (Nombre Apellido → NA). */
export function Avatar({ nombre, className }: { nombre: string; className?: string }) {
  const partes = nombre.trim().split(/\s+/)
  const ini = ((partes[0]?.[0] ?? '') + (partes.length > 2 ? partes[2]?.[0] ?? '' : partes[1]?.[0] ?? '')).toUpperCase()
  return (
    <span aria-hidden className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EEF1F5] text-xs font-semibold text-primary', className)}>
      {ini || '·'}
    </span>
  )
}

/** Barra fina de porcentaje: marino; roja solo si está por debajo de 60%. */
export function Medidor({ valor, className, oscuro = false }: { valor: number | null; className?: string; oscuro?: boolean }) {
  const bajo = nivelDe(valor) === 'bad'
  return (
    <span className={cn('block h-1 w-full overflow-hidden rounded-full', oscuro ? 'bg-white/15' : 'bg-[#EEF1F5]', className)} aria-hidden>
      <span className={cn('block h-full rounded-full', bajo ? 'bg-destructive' : oscuro ? 'bg-secondary' : 'bg-primary')} style={{ width: `${valor ?? 0}%` }} />
    </span>
  )
}

export interface FilaBarra {
  nombre: string
  segmentos: Segmento[]
  /** Valor al final de la barra, ej. "18/19" o "85%" */
  valor: React.ReactNode
  /** Líneas extra en el detalle al pasar el mouse */
  detalle?: { label: string; valor: React.ReactNode }[]
  /** Pocos datos: la fila se muestra atenuada */
  atenuada?: boolean
  href?: string
  /** Contenido propio del globo al pasar el mouse (reemplaza al genérico) */
  tooltip?: React.ReactNode
}

/**
 * Ranking en barras horizontales. escala 'absoluta': el largo es relativo a la
 * fila más grande; 'porcentaje': segmentos en 0-100.
 */
export function BarrasHorizontales({ filas, escala = 'absoluta', puestos = true, vacio = 'Sin datos en este periodo.', ariaLabel }: {
  filas: FilaBarra[]
  escala?: 'absoluta' | 'porcentaje'
  puestos?: boolean
  vacio?: string
  ariaLabel: string
}) {
  if (!filas.length) return <Vacio texto={vacio} />
  const max = escala === 'porcentaje' ? 100 : Math.max(1, ...filas.map((f) => f.segmentos.reduce((s, x) => s + x.valor, 0)))

  return (
    <ol className="space-y-1" aria-label={ariaLabel}>
      {filas.map((f, i) => {
        const total = f.segmentos.reduce((s, x) => s + x.valor, 0)
        const visibles = f.segmentos.filter((s) => s.valor > 0)
        const resumen = f.segmentos.map((s) => `${s.label}: ${s.valor}`).join(', ')
        return (
          <li key={f.nombre} className={cn('group relative -mx-2 flex items-center gap-4 rounded-lg px-2 py-2 hover:bg-[#F5F7F9]', f.atenuada && 'opacity-45')}>
            {puestos && (
              <span className={cn('w-5 shrink-0 text-right text-xs tabular-nums', i === 0 ? 'font-semibold text-[#9A6A12]' : 'text-muted-foreground')}>{i + 1}</span>
            )}
            <div className="w-36 min-w-0 shrink-0 sm:w-52">
              {f.href ? (
                <Link href={f.href} className="block truncate text-sm text-foreground underline-offset-4 hover:underline" title={`Ver servicios de ${f.nombre}`}>{f.nombre}</Link>
              ) : <span className="block truncate text-sm text-foreground" title={f.nombre}>{f.nombre}</span>}
            </div>
            <div className="h-2 min-w-0 flex-1" aria-label={resumen}>
              <div className="flex h-full gap-[2px]" style={{ width: `${Math.max(total > 0 ? 1.5 : 0, (total / max) * 100)}%` }}>
                {visibles.map((s, k) => (
                  <div key={s.label} className={cn('h-full', k === 0 && 'rounded-l-full', k === visibles.length - 1 && 'rounded-r-full')}
                    style={{ flex: s.valor, background: s.color }} />
                ))}
              </div>
            </div>
            <div className="w-16 shrink-0 text-right text-sm font-medium tabular-nums text-foreground">{f.valor}</div>
            <div role="tooltip" className={cn('pointer-events-none absolute left-1/3 top-full z-20 mt-1 hidden rounded-xl bg-primary p-3 text-xs text-white shadow-[0_12px_32px_rgba(26,35,50,0.25)] group-hover:block',
              f.tooltip ? 'w-80 p-4' : 'min-w-56')}>
              {f.tooltip ?? (
                <>
                  <p className="mb-2 font-semibold">{f.nombre}</p>
                  <div className="space-y-1">
                    {f.segmentos.map((s) => (
                      <p key={s.label} className="flex justify-between gap-6">
                        <span className="inline-flex items-center gap-1.5 text-white/70"><span className="h-2 w-2 rounded-full ring-1 ring-white/30" style={{ background: s.color }} />{s.label}</span>
                        <span className="tabular-nums">{s.valor}</span>
                      </p>
                    ))}
                    {f.detalle?.map((d) => (
                      <p key={d.label} className="flex justify-between gap-6"><span className="text-white/70">{d.label}</span><span className="tabular-nums">{d.valor}</span></p>
                    ))}
                  </div>
                </>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function Vacio({ texto }: { texto: string }) {
  return <p className="py-12 text-center text-sm text-muted-foreground">{texto}</p>
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

/** Columnas por día (terminados abajo en marino, por terminar arriba en claro). */
export function ColumnasPorDia({ dias }: { dias: { fecha: string; terminados: number; porTerminar: number }[] }) {
  const max = Math.max(1, ...dias.map((d) => d.terminados + d.porTerminar))
  const cadaN = dias.length > 45 ? 7 : dias.length > 16 ? 5 : 1
  const hoy = new Date().toISOString().slice(0, 10)
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]" role="img" aria-label={`Servicios por día, máximo ${max} en un día`}>
        {dias.map((d) => {
          const total = d.terminados + d.porTerminar
          const dt = new Date(`${d.fecha}T12:00:00`)
          const esHoy = d.fecha === hoy
          return (
            <div key={d.fecha} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end">
              {total === 0 && <div className="h-[2px] w-full rounded-full bg-[#EEF1F5]" />}
              {d.porTerminar > 0 && (
                <div className="w-full rounded-t-[3px]" style={{ height: `${(d.porTerminar / max) * 100}%`, background: COLORES.marinoSuave }} />
              )}
              {d.terminados > 0 && (
                <div className={cn('w-full group-hover:opacity-80', d.porTerminar > 0 ? 'mt-[2px]' : 'rounded-t-[3px]')} style={{ height: `${(d.terminados / max) * 100}%`, background: COLORES.marino }} />
              )}
              <div role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-max -translate-x-1/2 rounded-xl bg-primary p-2.5 text-xs text-white shadow-[0_12px_32px_rgba(26,35,50,0.25)] group-hover:block">
                <p className="mb-1 font-semibold capitalize">{DIAS[dt.getDay()]} {d.fecha.slice(8, 10)}/{d.fecha.slice(5, 7)}{esHoy ? ' · hoy' : ''}</p>
                <p className="flex justify-between gap-4"><span className="text-white/70">Terminados</span><span className="tabular-nums">{d.terminados}</span></p>
                <p className="flex justify-between gap-4"><span className="text-white/70">Por terminar</span><span className="tabular-nums">{d.porTerminar}</span></p>
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex gap-[3px]" aria-hidden>
        {dias.map((d, i) => (
          <span key={d.fecha} className={cn('min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[11px] tabular-nums',
            d.fecha === hoy ? 'font-semibold text-[#9A6A12]' : 'text-muted-foreground')}>
            {i % cadaN === 0 || d.fecha === hoy ? Number(d.fecha.slice(8, 10)) : ''}
          </span>
        ))}
      </div>
    </div>
  )
}
