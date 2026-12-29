'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { TIPOS_SERVICIO } from '@/lib/servicios/hitos'
import type { RankingConductor, RankingResultado } from '@/lib/servicios/rankingConductores'
import { Medidor, Panel, Vacio, NIVEL_TEXTO, nivelDe } from './graficos'
import { EstadoBadge, diaMes, pctTxt } from './comunes'

const PAGINA = 100
/** Minúsculas y sin tildes, para buscar. */
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Columnas de la tabla completa, agrupadas
type Col = {
  key: string; label: string; grupo: string
  valor: (c: RankingConductor) => number | string | null
  render?: (c: RankingConductor) => React.ReactNode
  title?: string
}
const PctCelda = ({ v, extra }: { v: number | null; extra?: string }) => (
  <span className="inline-flex flex-col items-end gap-1">
    <span className={cn('font-medium', NIVEL_TEXTO[nivelDe(v)])}>{pctTxt(v)}{extra && <span className="ml-1 font-normal text-muted-foreground">{extra}</span>}</span>
    <Medidor valor={v} className="w-14" />
  </span>
)
const COLUMNAS: Col[] = [
  { key: 'nombre', grupo: '', label: 'Conductor', valor: (c) => c.nombre },
  { key: 'puntaje', grupo: '', label: 'Puntaje', valor: (c) => c.puntaje, render: (c) => (c.puntaje === null ? <span className="text-muted-foreground" title="Menos de 3 servicios terminados">—</span> : <span className="font-semibold text-foreground">{c.puntaje}</span>), title: 'Puntaje general de 0 a 100: horas propias, fotos, servicios terminados, uso de la app y puntualidad' },
  { key: 'estado', grupo: '', label: 'Estado', valor: (c) => ({ ok: 0, reg: 1, bad: 2, na: 3 }[c.estado]), render: (c) => <EstadoBadge estado={c.estado} /> },
  { key: 'total', grupo: 'Servicios', label: 'Total', valor: (c) => c.total },
  { key: 'terminados', grupo: 'Servicios', label: 'Term.', valor: (c) => c.terminados, title: 'Servicios terminados' },
  { key: 'porTerminar', grupo: 'Servicios', label: 'Pend.', valor: (c) => c.porTerminar, title: 'Servicios por terminar' },
  { key: 'clientes', grupo: 'Servicios', label: 'Clientes', valor: (c) => c.clientes },
  { key: 'pctApp', grupo: 'Uso de la app', label: 'Con app', valor: (c) => c.pctApp, render: (c) => <PctCelda v={c.pctApp} />, title: 'De sus servicios terminados, cuántos registró él en la app (al menos una hora o foto)' },
  { key: 'pctHorasPropias', grupo: 'Uso de la app', label: 'Horas propias', valor: (c) => c.pctHorasPropias, render: (c) => <PctCelda v={c.pctHorasPropias} />, title: 'Horas marcadas por el conductor desde la app (servicios terminados)' },
  { key: 'horasOficina', grupo: 'Uso de la app', label: 'Por oficina', valor: (c) => c.horasOficina, title: 'Horas que llenó la oficina en Odoo' },
  { key: 'horasVacias', grupo: 'Uso de la app', label: 'Vacías', valor: (c) => c.horasVacias, title: 'Horas que nadie llenó' },
  { key: 'pctFotos', grupo: 'Fotos', label: 'Obligatorias', valor: (c) => c.pctFotos, render: (c) => <PctCelda v={c.pctFotos} extra={c.fotosPedidas ? `${c.fotosEnviadas}/${c.fotosPedidas}` : undefined} /> },
  { key: 'fotosExtra', grupo: 'Fotos', label: 'Extra', valor: (c) => c.fotosExtra, title: 'Fotos opcionales que igual subió' },
  { key: 'pctPuntual', grupo: 'Puntualidad', label: 'A tiempo', valor: (c) => c.pctPuntual, render: (c) => (c.citasMedidas ? <PctCelda v={c.pctPuntual} extra={`${c.citasATiempo}/${c.citasMedidas}`} /> : '—') },
  { key: 'atraso', grupo: 'Puntualidad', label: 'Atraso prom.', valor: (c) => c.atrasoPromedio, render: (c) => (c.atrasoPromedio === null ? '—' : `${c.atrasoPromedio} min`), title: 'Promedio de minutos tarde, solo cuando llegó tarde' },
]
const GRUPOS = COLUMNAS.reduce<{ grupo: string; span: number }[]>((acc, c) => {
  const ult = acc[acc.length - 1]
  if (ult && ult.grupo === c.grupo) ult.span++; else acc.push({ grupo: c.grupo, span: 1 })
  return acc
}, [])
const inicioGrupo = new Set(COLUMNAS.filter((c, i) => i > 0 && c.grupo && c.grupo !== COLUMNAS[i - 1].grupo).map((c) => c.key))


type Modo = 'servicios' | 'indicadores'

export function VistaTabla({ r, conductor, onConductor }: { r: RankingResultado; conductor: string | null; onConductor: (nombre: string) => void }) {
  const [modo, setModo] = useState<Modo>('servicios')
  const cambio = (
    <div role="group" aria-label="Qué mostrar" className="inline-flex rounded-lg bg-[#EEF1F5] p-0.5 text-xs">
      {([['servicios', 'Servicios'], ['indicadores', 'Indicadores por conductor']] as const).map(([v, label]) => (
        <button key={v} type="button" aria-pressed={modo === v} onClick={() => setModo(v)}
          className={cn('rounded-md px-3 py-1.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            modo === v ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(26,35,50,0.1)]' : 'text-muted-foreground hover:text-foreground')}>
          {label}
        </button>
      ))}
    </div>
  )
  return modo === 'servicios'
    ? <TablaServicios key={conductor ?? ''} r={r} conductor={conductor} onConductor={onConductor} cambio={cambio} />
    : <TablaIndicadores r={r} conductor={conductor} onConductor={onConductor} cambio={cambio} />
}

/** A / F / P: marino = sí, rojo = no, gris = todavía no se puede medir. */
function Marca({ letra, valor, si, no, falta }: { letra: string; valor: boolean | null; si: string; no: string; falta: string }) {
  const texto = valor === null ? falta : valor ? si : no
  return (
    <span title={texto} className={cn('inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-semibold',
      valor === null ? 'bg-[#EEF1F5] text-muted-foreground' : valor ? 'bg-primary text-white' : 'bg-destructive-soft text-destructive-ink')}>
      <span aria-hidden>{letra}</span><span className="sr-only">{texto}</span>
    </span>
  )
}

function TablaServicios({ r, conductor, onConductor, cambio }: { r: RankingResultado; conductor: string | null; onConductor: (n: string) => void; cambio: React.ReactNode }) {
  const [texto, setTexto] = useState('')
  const [limite, setLimite] = useState(PAGINA)
  const filas = useMemo(() => {
    const q = normalizar(texto.trim())
    return r.servicios.filter((s) => (!conductor || s.conductor === conductor)
      && (!q || normalizar(`${s.codigo} ${s.conductor ?? ''} ${s.placa ?? ''} ${s.cliente ?? ''}`).includes(q)))
  }, [r, conductor, texto])

  return (
    <Panel titulo={conductor ? `Servicios de ${conductor}` : 'Servicios del periodo'} acciones={cambio} cuerpo="pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-4">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={texto} onChange={(e) => { setTexto(e.target.value); setLimite(PAGINA) }} placeholder="Código, placa, conductor o cliente" aria-label="Buscar servicio" className="pl-9" />
        </div>
        <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">{filas.length} servicio{filas.length !== 1 && 's'}</span>
      </div>
      {filas.length === 0 ? <Vacio texto="Ningún servicio coincide." /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/60 text-left text-muted-foreground">
                {['Fecha', 'Servicio', 'Conductor', 'Tracto', 'Cliente', 'Tipo', 'Estado'].map((h) => <th key={h} className="whitespace-nowrap px-3 pb-3 font-medium first:pl-6">{h}</th>)}
                <th className="whitespace-nowrap px-3 pb-3 pr-6 text-center font-medium">App, foto, puntual</th>
              </tr>
            </thead>
            <tbody>
              {filas.slice(0, limite).map((s) => (
                <tr key={s.id} className="border-b border-border/30 last:border-0 hover:bg-[#F5F7F9]">
                  <td className="whitespace-nowrap py-2.5 pl-6 pr-3 tabular-nums text-muted-foreground">{diaMes(s.fecha)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5"><Link href={`/servicios/trailers/${s.id}`} className="tabular-nums text-foreground underline-offset-4 hover:underline">{s.codigo}</Link></td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {s.conductor
                      ? <button type="button" onClick={() => onConductor(s.conductor!)} className="font-medium text-foreground underline-offset-4 hover:underline">{s.conductor}</button>
                      : <span className="text-warning-ink">Sin asignar</span>}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs">{s.placa ?? '—'}</td>
                  <td className="max-w-64 truncate px-3 py-2.5" title={s.cliente ?? undefined}>{s.cliente ?? '—'}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{TIPOS_SERVICIO[s.tipo].label}</td>
                  <td className="px-3 py-2.5">
                    <span className={cn('inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', s.terminado ? 'bg-success-soft text-success-ink' : 'bg-warning-soft text-warning-ink')}>
                      {s.terminado ? 'Terminado' : 'Por terminar'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 pr-6 text-center">
                    <span className="inline-flex gap-1">
                      <Marca letra="A" valor={s.conApp} si="Registró en la app" no="No usó la app" falta="Todavía sin registros en la app" />
                      <Marca letra="F" valor={s.fotosCompletas} si={`Fotos completas (${s.fotosEnviadas} de ${s.fotosPedidas})`} no={`Faltan fotos (${s.fotosEnviadas} de ${s.fotosPedidas})`} falta={s.terminado ? 'No se pedían fotos' : 'Se mide al terminar'} />
                      <Marca letra="P" valor={s.aTiempo} si="Llegó a tiempo a la cita" no="Llegó tarde a la cita" falta="Sin hora de cita o de llegada" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs text-muted-foreground">
        <span>A: registró en la app. F: fotos obligatorias completas. P: puntual. En rojo, no cumplió; en gris, no se puede medir.</span>
        {filas.length > limite && <Button variant="outline" size="sm" onClick={() => setLimite((l) => l + PAGINA)}>Mostrar más ({filas.length - limite})</Button>}
      </div>
    </Panel>
  )
}

function TablaIndicadores({ r, conductor, onConductor, cambio }: { r: RankingResultado; conductor: string | null; onConductor: (n: string) => void; cambio: React.ReactNode }) {
  const [orden, setOrden] = useState<{ key: string; asc: boolean }>({ key: 'puntaje', asc: false })
  const ordenados = useMemo(() => {
    const col = COLUMNAS.find((c) => c.key === orden.key) ?? COLUMNAS[0]
    return r.conductores.filter((c) => !conductor || c.nombre === conductor).sort((a, b) => {
      const va = col.valor(a), vb = col.valor(b)
      if (va === null && vb === null) return 0
      if (va === null) return 1
      if (vb === null) return -1
      const d = typeof va === 'string' ? va.localeCompare(vb as string, 'es') : va - (vb as number)
      return orden.asc ? d : -d
    })
  }, [r, conductor, orden])

  return (
    <Panel titulo="Indicadores por conductor" acciones={cambio} cuerpo="pt-4"
      descripcion="Haz clic en un encabezado para ordenar; pasa el mouse sobre él para ver qué mide.">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {GRUPOS.map((g, i) => (
                <th key={i} colSpan={g.span} className={cn('px-3 pb-1 text-left font-medium', i === 0 && 'sticky left-0 bg-card pl-6')}>{g.grupo}</th>
              ))}
            </tr>
            <tr className="border-b border-border/60">
              {COLUMNAS.map((col) => {
                const activo = orden.key === col.key
                const Icono = activo ? (orden.asc ? ArrowUp : ArrowDown) : ArrowUpDown
                const izq = col.key === 'nombre' || col.key === 'estado'
                return (
                  <th key={col.key} aria-sort={activo ? (orden.asc ? 'ascending' : 'descending') : 'none'}
                    className={cn('whitespace-nowrap px-3 pb-3 pt-1 font-medium text-muted-foreground', izq ? 'text-left' : 'text-right',
                      inicioGrupo.has(col.key) && 'pl-6', col.key === 'nombre' && 'sticky left-0 z-10 bg-card pl-6')}>
                    <button type="button" title={col.title} onClick={() => setOrden((o) => ({ key: col.key, asc: o.key === col.key ? !o.asc : col.key === 'nombre' }))}
                      className={cn('inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', activo && 'text-foreground')}>
                      {col.label} <Icono className={cn('h-3 w-3', !activo && 'opacity-30')} aria-hidden />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {ordenados.map((c) => (
              <tr key={c.nombre} className="group border-b border-border/30 last:border-0 hover:bg-[#F5F7F9]">
                {COLUMNAS.map((col) => {
                  const izq = col.key === 'nombre' || col.key === 'estado'
                  return (
                    <td key={col.key} className={cn('whitespace-nowrap px-3 py-3 tabular-nums', izq ? 'text-left' : 'text-right',
                      inicioGrupo.has(col.key) && 'pl-6',
                      col.key === 'nombre' && 'sticky left-0 z-10 bg-card pl-6 group-hover:bg-[#F5F7F9]')}>
                      {col.key === 'nombre' ? (
                        <button type="button" onClick={() => onConductor(c.nombre)} className="font-medium text-foreground underline-offset-4 hover:underline">{c.nombre}</button>
                      ) : col.render ? col.render(c) : (col.valor(c) ?? '—')}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><EstadoBadge estado="ok" /> ≥ 80% con app, ≥ 80% horas propias y ≥ 85% fotos</span>
        <span className="inline-flex items-center gap-1.5"><EstadoBadge estado="reg" /> ≥ 60% con app</span>
        <span className="inline-flex items-center gap-1.5"><EstadoBadge estado="bad" /> el resto</span>
      </p>
    </Panel>
  )
}
