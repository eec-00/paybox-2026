'use client'

import { useState } from 'react'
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
  rojo: '#D63A2B',
}

/** Colores por cliente, en orden fijo (validados para daltonismo). Del 6.º en
 * adelante los clientes se juntan en «Otros», en gris. */
export const COLORES_CLIENTE = ['#2D5FAE', '#E0951A', '#0E927A', '#B4502A', '#8A5FB0']
export const COLOR_OTROS = '#AEB7C2'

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

/** Relleno de un porcentaje: marino bien, dorado regular, rojo bajo. */
export const NIVEL_COLOR: Record<Nivel, string> = {
  ok: COLORES.marino, reg: COLORES.dorado, bad: COLORES.rojo, na: COLORES.gris,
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
  /** Dato corto junto al nombre, ej. la placa */
  etiqueta?: string
  /** Contenido propio del globo al pasar el mouse (reemplaza al genérico) */
  tooltip?: React.ReactNode
}

/**
 * Ranking en barras horizontales. escala 'absoluta': el largo es relativo a la
 * fila más grande; 'porcentaje': segmentos en 0-100.
 */
export function BarrasHorizontales({ filas, escala = 'absoluta', puestos = true, vacio = 'Sin datos en este periodo.', ariaLabel, onSelect }: {
  filas: FilaBarra[]
  escala?: 'absoluta' | 'porcentaje'
  puestos?: boolean
  vacio?: string
  ariaLabel: string
  /** Toda la fila se vuelve un botón que elige ese nombre */
  onSelect?: (nombre: string) => void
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
            <div className={cn('flex w-32 min-w-0 shrink-0 items-center gap-2', onSelect ? 'sm:w-64 lg:w-80 2xl:w-96' : 'sm:w-52')}>
              {onSelect ? (
                <button type="button" onClick={() => onSelect(f.nombre)}
                  className="min-w-0 truncate text-left text-sm text-foreground after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring group-hover:underline group-hover:underline-offset-4">
                  {f.nombre}
                </button>
              ) : f.href ? (
                <Link href={f.href} className="block truncate text-sm text-foreground underline-offset-4 hover:underline" title={`Ver servicios de ${f.nombre}`}>{f.nombre}</Link>
              ) : <span className="block truncate text-sm text-foreground" title={f.nombre}>{f.nombre}</span>}
              {f.etiqueta && <span className="hidden shrink-0 rounded bg-[#EEF1F5] px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">{f.etiqueta}</span>}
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

/** Medidor circular de un porcentaje, con el número al centro. */
export function Anillo({ valor, color, oscuro = false, className }: { valor: number | null; color?: string; oscuro?: boolean; className?: string }) {
  const R = 42, largo = 2 * Math.PI * R
  const v = Math.min(100, Math.max(0, valor ?? 0))
  return (
    <span className={cn('relative block h-16 w-16 shrink-0', className)}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth="11" stroke={oscuro ? 'rgba(255,255,255,0.15)' : '#EEF1F5'} />
        {v > 0 && (
          <circle cx="50" cy="50" r={R} fill="none" strokeWidth="11" strokeLinecap={v < 100 ? 'round' : 'butt'}
            stroke={color ?? NIVEL_COLOR[nivelDe(valor)]} strokeDasharray={`${(v / 100) * largo} ${largo}`} />
        )}
      </svg>
      <span className={cn('absolute inset-0 flex items-center justify-center text-xs font-semibold tabular-nums', oscuro ? 'text-white' : 'text-foreground')}>
        {valor === null ? '—' : `${valor}%`}
      </span>
    </span>
  )
}

export interface Porcion { label: string; valor: number; color: string }

/** Dona con el total al centro y la lista de porciones (cantidad y %) al lado. */
export function Dona({ porciones, unidad, ariaLabel, vacio = 'Sin datos en este periodo.' }: { porciones: Porcion[]; unidad: string; ariaLabel: string; vacio?: string }) {
  const [activa, setActiva] = useState<number | null>(null)
  const total = porciones.reduce((s, p) => s + p.valor, 0)
  if (!total) return <Vacio texto={vacio} />
  const R = 38, largo = 2 * Math.PI * R
  const hueco = porciones.length > 1 ? 1.4 : 0
  const inicios = porciones.map((_, i) => porciones.slice(0, i).reduce((s, p) => s + p.valor, 0))
  const foco = activa === null ? null : porciones[activa]
  return (
    <div className="flex flex-col items-center gap-6">
      <div className="relative h-44 w-44">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label={`${ariaLabel}: ${porciones.map((p) => `${p.label} ${p.valor}`).join(', ')}`}>
          {porciones.map((p, i) => (
            <circle key={p.label} cx="50" cy="50" r={R} fill="none" stroke={p.color} strokeWidth={activa === i ? 17 : 14}
              strokeDasharray={`${Math.max(0.6, (p.valor / total) * largo - hueco)} ${largo}`} strokeDashoffset={-(inicios[i] / total) * largo}
              className={cn('transition-opacity', activa !== null && activa !== i && 'opacity-40')}
              onMouseEnter={() => setActiva(i)} onMouseLeave={() => setActiva(null)} />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
          <span className="font-heading text-2xl font-semibold tabular-nums text-foreground">{(foco?.valor ?? total).toLocaleString('es-PE')}</span>
          <span className="line-clamp-2 text-[11px] leading-tight text-muted-foreground">{foco ? `${Math.round((foco.valor / total) * 100)}%` : unidad}</span>
        </div>
      </div>
      <ul className="w-full space-y-0.5 text-sm">
        {porciones.map((p, i) => (
          <li key={p.label} onMouseEnter={() => setActiva(i)} onMouseLeave={() => setActiva(null)}
            className={cn('-mx-2 flex items-center gap-2 rounded-md px-2 py-1', activa === i && 'bg-[#F5F7F9]')}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-foreground" title={p.label}>{p.label}</span>
            <span className="tabular-nums text-foreground">{p.valor}</span>
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{Math.round((p.valor / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Tope «redondo» del eje y sus marcas (enteros). */
function escalaEntera(max: number): number[] {
  const paso = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((p) => max / p <= 4) ?? Math.ceil(max / 4)
  const n = Math.max(1, Math.ceil(max / paso))
  return Array.from({ length: n + 1 }, (_, i) => i * paso)
}

/** Fondo con líneas y números del eje vertical; los hijos ocupan el área del gráfico. */
function Cuadricula({ marcas, formato = String, alto, children }: { marcas: number[]; formato?: (n: number) => string; alto: string; children: React.ReactNode }) {
  const max = marcas[marcas.length - 1]
  return (
    <div className={cn('relative ml-9', alto)}>
      {marcas.map((m) => (
        <div key={m} className="absolute inset-x-0" style={{ bottom: `${(m / max) * 100}%` }} aria-hidden>
          <span className="absolute right-full top-0 mr-2 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground">{formato(m)}</span>
          <div className="h-px w-full bg-[#EEF1F5]" />
        </div>
      ))}
      {children}
    </div>
  )
}

const hoyLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Programados y terminados por día. Los terminados se dibujan hasta hoy. */
export function TendenciaDiaria({ dias }: { dias: { fecha: string; terminados: number; porTerminar: number }[] }) {
  const [activo, setActivo] = useState<number | null>(null)
  const hoy = hoyLocal()
  const marcas = escalaEntera(Math.max(1, ...dias.map((d) => d.terminados + d.porTerminar)))
  const max = marcas[marcas.length - 1]
  const x = (i: number) => (dias.length > 1 ? (i / (dias.length - 1)) * 100 : 50)
  const y = (v: number) => 100 - (v / max) * 100
  const hasta = dias.filter((d) => d.fecha <= hoy).length
  const linea = (v: number[]) => v.map((n, i) => `${i ? 'L' : 'M'}${x(i)},${y(n)}`).join(' ')
  const area = (v: number[]) => (v.length > 1 ? `${linea(v)} L${x(v.length - 1)},100 L${x(0)},100 Z` : '')
  const prog = dias.map((d) => d.terminados + d.porTerminar)
  const term = dias.slice(0, hasta).map((d) => d.terminados)
  const cadaN = dias.length > 45 ? Math.ceil(dias.length / 8) : dias.length > 16 ? 5 : 1
  const d = activo === null ? null : dias[activo]
  const mover = (e: React.PointerEvent<HTMLDivElement>) => {
    const caja = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - caja.left) / caja.width) * (dias.length - 1))
    setActivo(Math.min(dias.length - 1, Math.max(0, i)))
  }
  return (
    <div className="pt-2">
      <Cuadricula marcas={marcas} alto="h-60 xl:h-[22rem]">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img"
          aria-label={`Tendencia diaria: ${prog.reduce((a, b) => a + b, 0)} programados y ${dias.reduce((a, b) => a + b.terminados, 0)} terminados`}>
          <path d={area(prog)} fill={COLORES.marino} opacity="0.07" />
          <path d={area(term)} fill={COLORES.dorado} opacity="0.16" />
          <path d={linea(prog)} fill="none" stroke={COLORES.marino} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <path d={linea(term)} fill="none" stroke={COLORES.dorado} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="absolute inset-0 touch-pan-y" onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setActivo(null)}>
          {activo !== null && d && (
            <>
              <div className="absolute inset-y-0 w-px bg-primary/25" style={{ left: `${x(activo)}%` }} />
              {[{ v: prog[activo], c: COLORES.marino }, ...(activo < hasta ? [{ v: term[activo], c: COLORES.dorado }] : [])].map((p) => (
                <span key={p.c} className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white" style={{ left: `${x(activo)}%`, top: `${y(p.v)}%`, background: p.c }} />
              ))}
              <div role="tooltip" className="pointer-events-none absolute top-0 z-20 w-max rounded-xl bg-primary p-2.5 text-xs text-white shadow-[0_12px_32px_rgba(26,35,50,0.25)]"
                style={{ left: `${x(activo)}%`, transform: x(activo) > 50 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)' }}>
                <p className="mb-1 font-semibold capitalize">{DIAS[new Date(`${d.fecha}T12:00:00`).getDay()]} {d.fecha.slice(8, 10)}/{d.fecha.slice(5, 7)}{d.fecha === hoy ? ' · hoy' : ''}</p>
                <p className="flex justify-between gap-4"><span className="text-white/70">Programados</span><span className="tabular-nums">{d.terminados + d.porTerminar}</span></p>
                <p className="flex justify-between gap-4"><span className="text-white/70">Terminados</span><span className="tabular-nums">{d.terminados}</span></p>
              </div>
            </>
          )}
        </div>
      </Cuadricula>
      <div className="relative ml-9 mt-2 h-4 text-[11px] tabular-nums text-muted-foreground" aria-hidden>
        {dias.map((f, i) => (i % cadaN === 0 ? (
          <span key={f.fecha} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${x(i)}%` }}>
            {Number(f.fecha.slice(8, 10))}{dias.length > 31 ? `/${f.fecha.slice(5, 7)}` : ''}
          </span>
        ) : null))}
      </div>
    </div>
  )
}

/** Columnas por día: terminados abajo, por terminar encima. */
export function ColumnasPorDia({ dias }: { dias: { fecha: string; terminados: number; porTerminar: number }[] }) {
  const marcas = escalaEntera(Math.max(1, ...dias.map((d) => d.terminados + d.porTerminar)))
  const max = marcas[marcas.length - 1]
  const cadaN = dias.length > 45 ? Math.ceil(dias.length / 8) : dias.length > 16 ? 5 : 1
  const hoy = hoyLocal()
  return (
    <div className="pt-5">
      <Cuadricula marcas={marcas} alto="h-56">
        <div className="absolute inset-0 flex items-end gap-[3px]" role="img" aria-label={`Servicios por día: ${dias.filter((d) => d.terminados + d.porTerminar > 0).length} días con servicios`}>
          {dias.map((d, i) => (
            <div key={d.fecha} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              {d.porTerminar > 0 && <div className="w-full max-w-8 rounded-t-[3px]" style={{ height: `${(d.porTerminar / max) * 100}%`, background: COLORES.dorado }} />}
              {d.terminados > 0 && (
                <div className={cn('w-full max-w-8', d.porTerminar > 0 ? 'border-t-2 border-card' : 'rounded-t-[3px]')} style={{ height: `${(d.terminados / max) * 100}%`, background: COLORES.marino }} />
              )}
              <div role="tooltip" className={cn('pointer-events-none absolute top-0 z-20 hidden w-max rounded-xl bg-primary p-2.5 text-xs text-white shadow-[0_12px_32px_rgba(26,35,50,0.25)] group-hover:block',
                i > dias.length / 2 ? 'right-full mr-2' : 'left-full ml-2')}>
                <p className="mb-1 font-semibold capitalize">{DIAS[new Date(`${d.fecha}T12:00:00`).getDay()]} {d.fecha.slice(8, 10)}/{d.fecha.slice(5, 7)}{d.fecha === hoy ? ' · hoy' : ''}</p>
                <p className="flex justify-between gap-4"><span className="text-white/70">Terminados</span><span className="tabular-nums">{d.terminados}</span></p>
                <p className="flex justify-between gap-4"><span className="text-white/70">Por terminar</span><span className="tabular-nums">{d.porTerminar}</span></p>
              </div>
            </div>
          ))}
        </div>
      </Cuadricula>
      <div className="ml-9 mt-2 flex gap-[3px]" aria-hidden>
        {dias.map((d, i) => (
          <span key={d.fecha} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
            {i % cadaN === 0 ? `${Number(d.fecha.slice(8, 10))}${dias.length > 31 ? `/${d.fecha.slice(5, 7)}` : ''}` : ''}
          </span>
        ))}
      </div>
    </div>
  )
}

export interface Columna { label: string; valor: number | null; color: string; detalle?: string }

/** Pocas columnas verticales con su valor encima (0-100 % o cantidades). */
export function Columnas({ columnas, porcentaje = false, ariaLabel, alto = 'h-56' }: { alto?: string; columnas: Columna[]; porcentaje?: boolean; ariaLabel: string }) {
  const marcas = porcentaje ? [0, 25, 50, 75, 100] : escalaEntera(Math.max(1, ...columnas.map((c) => c.valor ?? 0)))
  const max = marcas[marcas.length - 1]
  const txt = (v: number | null) => (v === null ? '—' : porcentaje ? `${v}%` : v.toLocaleString('es-PE'))
  return (
    <div className="pt-5" role="img" aria-label={`${ariaLabel}: ${columnas.map((c) => `${c.label} ${txt(c.valor)}`).join(', ')}`}>
      <Cuadricula marcas={marcas} formato={(n) => (porcentaje ? `${n}%` : String(n))} alto={alto}>
        <div className="absolute inset-0 flex items-end justify-around gap-3">
          {columnas.map((c) => (
            <div key={c.label} className="group relative flex h-full w-full max-w-16 flex-col justify-end">
              <span className="mb-1 text-center text-sm font-semibold tabular-nums text-foreground">{txt(c.valor)}</span>
              <div className="w-full shrink-0 rounded-t-[4px] group-hover:opacity-85" style={{ height: `${((c.valor ?? 0) / max) * 100}%`, background: c.color }} />
              {c.detalle && (
                <div role="tooltip" className="pointer-events-none absolute bottom-6 left-1/2 z-20 hidden w-max max-w-48 -translate-x-1/2 rounded-xl bg-primary p-2.5 text-xs text-white shadow-[0_12px_32px_rgba(26,35,50,0.25)] group-hover:block">{c.detalle}</div>
              )}
            </div>
          ))}
        </div>
      </Cuadricula>
      <div className="ml-9 mt-2 flex justify-around gap-3 text-xs text-muted-foreground" aria-hidden>
        {columnas.map((c) => <span key={c.label} className="w-full max-w-24 text-center leading-tight">{c.label}</span>)}
      </div>
    </div>
  )
}

export interface EjeRadar { label: string; valor: number | null; referencia: number | null }

/** Conductor (dorado) contra el promedio (marino punteado), de 0 a 100. Un eje
 * sin datos se salta: no se dibuja como cero. */
export function Radar({ ejes, ariaLabel }: { ejes: EjeRadar[]; ariaLabel: string }) {
  const C = 100, R = 72
  const punto = (i: number, v: number): [number, number] => {
    const a = (i / ejes.length) * 2 * Math.PI - Math.PI / 2
    return [C + Math.cos(a) * R * (v / 100), C + Math.sin(a) * R * (v / 100)]
  }
  const forma = (vs: (number | null)[]) => vs.map((v, i) => (v === null ? null : punto(i, v).map((n) => n.toFixed(1)).join(','))).filter(Boolean).join(' ')
  const txt = (v: number | null) => (v === null ? 'sin datos' : `${v}%`)
  return (
    <svg viewBox="-40 6 280 176" className="mx-auto block h-72 w-full max-w-lg" role="img"
      aria-label={`${ariaLabel}: ${ejes.map((e) => `${e.label} ${txt(e.valor)}, flota ${txt(e.referencia)}`).join('; ')}`}>
      {[25, 50, 75, 100].map((n) => <polygon key={n} points={forma(ejes.map(() => n))} fill="none" stroke="#E4E8EC" strokeWidth="0.8" />)}
      {ejes.map((e, i) => { const [x, y] = punto(i, 100); return <line key={e.label} x1={C} y1={C} x2={x} y2={y} stroke="#E4E8EC" strokeWidth="0.8" /> })}
      <polygon points={forma(ejes.map((e) => e.referencia))} fill={COLORES.marino} fillOpacity="0.07" stroke={COLORES.marino} strokeWidth="1.3" strokeDasharray="4 3" />
      <polygon points={forma(ejes.map((e) => e.valor))} fill={COLORES.dorado} fillOpacity="0.2" stroke={COLORES.dorado} strokeWidth="1.6" strokeLinejoin="round" />
      {ejes.map((e, i) => {
        if (e.valor === null) return null
        const [x, y] = punto(i, e.valor)
        return <circle key={e.label} cx={x} cy={y} r="2.8" fill={COLORES.dorado} stroke="#fff" strokeWidth="1"><title>{`${e.label}: ${txt(e.valor)} · flota ${txt(e.referencia)}`}</title></circle>
      })}
      {ejes.map((e, i) => {
        const [x, y] = punto(i, 114)
        const ancla = Math.abs(x - C) < 5 ? 'middle' : x > C ? 'start' : 'end'
        const dy = y < C - R ? -5 : y > C + 40 ? 4 : 0
        return (
          <text key={e.label} x={x} y={y + dy} textAnchor={ancla} className="fill-foreground" fontSize="8">
            {e.label}
            <tspan x={x} dy="9" className="fill-muted-foreground" fontSize="7.5">{txt(e.valor)}</tspan>
          </text>
        )
      })}
    </svg>
  )
}
