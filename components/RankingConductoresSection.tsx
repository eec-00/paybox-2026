'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { PageHeader } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FiltroBuscable } from '@/components/FiltroBuscable'
import {
  BarChart3, RefreshCw, Loader2, AlertTriangle, Download, ArrowUp, ArrowDown, ArrowUpDown,
  Smartphone, Camera, Clock, Info, CalendarDays, LayoutGrid, Table2, ArrowRight,
} from 'lucide-react'
import { toast } from 'sonner'
import { saveAs } from 'file-saver'
import { cn } from '@/lib/utils'
import { fechaCorte, serviciosUrl } from '@/lib/servicios/rango'
import { useServiciosLista } from '@/lib/servicios/useServicios'
import { useDatosAppConductores } from '@/lib/servicios/useDatosAppConductores'
import {
  calcularRanking, tareasDelPeriodo, esCancelado, TOLERANCIA_CITA_MIN, PESOS_PUNTAJE, FACTOR_LABEL, PUNTAJE_MIN_TERMINADOS, desglosePuntaje,
  type FactorPuntaje,
  type RankingTask, type RankingConductor, type EstadoConductor,
} from '@/lib/servicios/rankingConductores'
import {
  Avatar, BarrasHorizontales, ColumnasPorDia, Leyenda, Medidor, Panel, Vacio,
  COLORES, NIVEL_TEXTO, nivelDe, type FilaBarra,
} from '@/components/ranking/graficos'

type Periodo = 'semana' | 'semana_pasada' | 'mes' | 'mes_pasado' | 'ultimos_30' | 'personalizado'
type Pestana = 'resumen' | 'app' | 'fotos' | 'puntualidad' | 'detalle'

const PERIODOS: { value: Periodo; label: string }[] = [
  { value: 'semana', label: 'Esta semana' },
  { value: 'semana_pasada', label: 'Semana pasada' },
  { value: 'mes', label: 'Este mes' },
  { value: 'mes_pasado', label: 'Mes pasado' },
  { value: 'ultimos_30', label: 'Últimos 30 días' },
  { value: 'personalizado', label: 'Personalizado' },
]

const PESTANAS: { value: Pestana; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'resumen', label: 'Resumen', icon: LayoutGrid },
  { value: 'app', label: 'Uso de la app', icon: Smartphone },
  { value: 'fotos', label: 'Fotos', icon: Camera },
  { value: 'puntualidad', label: 'Puntualidad', icon: Clock },
  { value: 'detalle', label: 'Tabla completa', icon: Table2 },
]

/** Menos que esto en la base de un porcentaje = «pocos datos» (fila atenuada, al final) */
const MIN_BASE = 3

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function rangoDe(p: Periodo, desde: string, hasta: string): { start: string; end: string } {
  const hoy = new Date()
  if (p === 'semana' || p === 'semana_pasada') {
    const dow = hoy.getDay()
    const lunes = new Date(hoy); lunes.setDate(hoy.getDate() + (dow === 0 ? -6 : 1 - dow) - (p === 'semana_pasada' ? 7 : 0))
    const domingo = new Date(lunes); domingo.setDate(lunes.getDate() + 6)
    return { start: iso(lunes), end: iso(domingo) }
  }
  if (p === 'mes') return { start: iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), end: iso(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0)) }
  if (p === 'mes_pasado') return { start: iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), end: iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0)) }
  if (p === 'ultimos_30') { const ini = new Date(hoy); ini.setDate(hoy.getDate() - 29); return { start: iso(ini), end: iso(hoy) } }
  return { start: desde, end: hasta }
}

const fechaCorta = (s: string) => { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}` }
/** "1 dic – 31 dic 2026" */
function rangoTexto(start: string, end: string) {
  const f = (s: string, anio: boolean) => `${Number(s.slice(8, 10))} ${MESES[Number(s.slice(5, 7)) - 1]}${anio ? ` ${s.slice(0, 4)}` : ''}`
  return start === end ? f(start, true) : `${f(start, start.slice(0, 4) !== end.slice(0, 4))} – ${f(end, true)}`
}
const num = (n: number) => n.toLocaleString('es-PE')
const pctTxt = (v: number | null) => (v === null ? '—' : `${v}%`)
const pctDe = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null)
const linkTrailers = (nombre: string) => `/servicios/trailers?conductor=${encodeURIComponent(nombre)}`

const ESTADO: Record<EstadoConductor, { label: string; clase: string }> = {
  ok: { label: 'Correcto', clase: 'bg-success-soft text-success-ink' },
  reg: { label: 'Regular', clase: 'bg-warning-soft text-warning-ink' },
  bad: { label: 'Deficiente', clase: 'bg-destructive-soft text-destructive-ink' },
  na: { label: 'Sin terminados', clase: 'bg-muted text-muted-foreground' },
}

function EstadoBadge({ estado }: { estado: EstadoConductor }) {
  return <span className={cn('inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', ESTADO[estado].clase)}>{ESTADO[estado].label}</span>
}

/** Ordena por un porcentaje; las filas con poca base van al final. */
function porPct(lista: RankingConductor[], pct: (c: RankingConductor) => number | null, base: (c: RankingConductor) => number, asc = false) {
  return lista
    .filter((c) => base(c) > 0 && pct(c) !== null)
    .sort((a, b) => {
      const pocosA = base(a) < MIN_BASE ? 1 : 0, pocosB = base(b) < MIN_BASE ? 1 : 0
      if (pocosA !== pocosB) return pocosA - pocosB
      const d = (pct(a)! - pct(b)!) * (asc ? 1 : -1)
      return d || base(b) - base(a)
    })
}

/** Indicador de calidad: número grande, medidor fino y detalle. */
function Indicador({ label, valor, detalle }: { label: string; valor: number | null; detalle: string }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn('mt-2 font-heading text-4xl font-semibold tabular-nums tracking-tight', NIVEL_TEXTO[nivelDe(valor)])}>{pctTxt(valor)}</p>
      <Medidor valor={valor} className="mt-4" />
      <p className="mt-2 text-xs text-muted-foreground">{detalle}</p>
    </div>
  )
}

function CifraHero({ label, valor }: { label: string; valor: string }) {
  return (
    <div>
      <p className="font-heading text-3xl font-semibold tabular-nums tracking-tight text-white">{valor}</p>
      <p className="mt-1 text-xs text-white/60">{label}</p>
    </div>
  )
}

function Podio({ titulo, items, vacio }: { titulo: string; items: { nombre: string; valor: string }[]; vacio: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-3 text-xs font-medium text-muted-foreground">{titulo}</p>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">{vacio}</p> : (
        <ol className="space-y-3">
          {items.map((it, i) => (
            <li key={it.nombre} className="flex items-center gap-3">
              <Avatar nombre={it.nombre} className={cn('h-8 w-8 text-[11px]', i === 0 && 'bg-[#F6E9CF] text-[#7A4B05]')} />
              <Link href={linkTrailers(it.nombre)} className="min-w-0 flex-1 truncate text-sm text-foreground underline-offset-4 hover:underline">{it.nombre}</Link>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{it.valor}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Qué dice cada factor del puntaje, en palabras y cantidades reales. */
function textoFactor(k: FactorPuntaje, c: RankingConductor, maxTerminados: number): { linea: string; extra?: string } {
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

const CONSEJO: Record<FactorPuntaje, string> = {
  horas: 'Marcar él las horas en la app',
  fotos: 'Subir todas las fotos obligatorias',
  volumen: 'Terminar más servicios',
  app: 'Usar la app en todos sus servicios',
  puntualidad: 'Llegar a tiempo a las citas',
}

function GloboPuntaje({ c, maxTerminados }: { c: RankingConductor; maxTerminados: number }) {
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

const EMPTY: RankingTask[] = []

export function RankingConductoresSection() {
  const [periodo, setPeriodo] = useState<Periodo>('mes')
  const [desde, setDesde] = useState(() => rangoDe('mes', '', '').start)
  const [hasta, setHasta] = useState(() => rangoDe('mes', '', '').end)
  const [cliente, setCliente] = useState('all')
  const [incluirSubtareas, setIncluirSubtareas] = useState(true)
  const [pestana, setPestana] = useState<Pestana>('resumen')
  const [orden, setOrden] = useState<{ key: string; asc: boolean }>({ key: 'puntaje', asc: false })
  const [exportando, setExportando] = useState(false)
  const [vistaRanking, setVistaRanking] = useState<'puntaje' | 'servicios'>('puntaje')

  const { start, end } = rangoDe(periodo, desde, hasta)
  const rangoValido = !!start && !!end && start <= end
  // Lo que pasa de los últimos 45 días necesita el histórico completo (más lento)
  const historico = rangoValido && start < fechaCorte()
  const lista = useServiciosLista<RankingTask>(serviciosUrl(historico))
  const tasks = lista.data?.tasks ?? EMPTY

  const opciones = useMemo(() => ({ start, end, cliente, incluirSubtareas }), [start, end, cliente, incluirSubtareas])
  const idsPeriodo = useMemo(
    () => (rangoValido ? tareasDelPeriodo(tasks, opciones).map((t) => t.id) : []),
    [tasks, opciones, rangoValido]
  )
  const app = useDatosAppConductores(idsPeriodo)

  const clientes = useMemo(() => {
    const s = new Set<string>()
    for (const t of tasks) if (t.partner_id && !esCancelado(t)) s.add(t.partner_id[1])
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'es'))
  }, [tasks])

  const r = useMemo(() => (rangoValido ? calcularRanking(tasks, opciones, app.datos) : null), [tasks, opciones, app.datos, rangoValido])
  const conductores = useMemo(() => r?.conductores ?? [], [r])
  const conTerminados = conductores.filter((c) => c.terminados > 0)

  const ordenados = useMemo(() => {
    const col = COLUMNAS.find((c) => c.key === orden.key) ?? COLUMNAS[3]
    return [...conductores].sort((a, b) => {
      const va = col.valor(a), vb = col.valor(b)
      if (va === null && vb === null) return 0
      if (va === null) return 1
      if (vb === null) return -1
      const d = typeof va === 'string' ? va.localeCompare(vb as string, 'es') : va - (vb as number)
      return orden.asc ? d : -d
    })
  }, [conductores, orden])

  const cargando = lista.loading || !r
  const cargandoApp = app.loading

  async function exportarExcel() {
    if (!r) return
    setExportando(true)
    try {
      const ExcelJS = (await import('exceljs')).default
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet('Conductores')
      ws.addRow([`Ranking de conductores · servicios programados del ${fechaCorta(start)} al ${fechaCorta(end)}${cliente !== 'all' ? ` · Cliente: ${cliente}` : ''}`]).font = { bold: true }
      ws.addRow([])
      const encabezados = ['Conductor', 'Puntaje', 'Estado', 'Servicios', 'Terminados', 'Por terminar', '% con app', 'Horas propias', 'Horas oficina', 'Horas vacías',
        '% horas propias', 'Fotos obligatorias enviadas', 'Fotos obligatorias pedidas', '% fotos', 'Fotos extra', 'Fotos con GPS',
        'Citas medidas', 'Citas a tiempo', '% puntual', 'Atraso promedio (min)', 'Clientes']
      const h = ws.addRow(encabezados)
      h.font = { bold: true }
      h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } } })
      for (const c of r.conductores) {
        ws.addRow([c.nombre, c.puntaje, ESTADO[c.estado].label, c.total, c.terminados, c.porTerminar, c.pctApp, c.horasConductor, c.horasOficina, c.horasVacias,
          c.pctHorasPropias, c.fotosEnviadas, c.fotosPedidas, c.pctFotos, c.fotosExtra, c.fotosConGps,
          c.citasMedidas, c.citasATiempo, c.pctPuntual, c.atrasoPromedio, c.clientes])
      }
      encabezados.forEach((_, i) => { ws.getColumn(i + 1).width = i === 0 ? 34 : 14 })
      ws.views = [{ state: 'frozen', ySplit: 3, xSplit: 1 }]

      const wd = wb.addWorksheet('Por día')
      wd.addRow(['Fecha', 'Terminados', 'Por terminar', 'Total']).font = { bold: true }
      for (const d of r.porDia) wd.addRow([fechaCorta(d.fecha), d.terminados, d.porTerminar, d.terminados + d.porTerminar])
      wd.getColumn(1).width = 14

      const buf = await wb.xlsx.writeBuffer()
      saveAs(new Blob([buf]), `ranking-conductores_${start}_${end}.xlsx`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo exportar')
    } finally {
      setExportando(false)
    }
  }

  // ── Filas de cada gráfico ────────────────────────────────────────────────
  const maxTerminados = Math.max(0, ...conductores.map((c) => c.terminados))
  const filasPuntaje: FilaBarra[] = conductores.map((c) => ({
    nombre: c.nombre, href: linkTrailers(c.nombre), atenuada: c.puntaje === null,
    segmentos: [
      { valor: c.puntaje ?? 0, color: COLORES.marino, label: 'Puntaje' },
      { valor: c.puntaje === null ? 0 : 100 - c.puntaje, color: COLORES.gris, label: 'Le falta' },
    ],
    valor: c.puntaje === null ? <span className="text-muted-foreground">—</span> : c.puntaje,
    tooltip: <GloboPuntaje c={c} maxTerminados={maxTerminados} />,
  }))

  const filasServicios: FilaBarra[] = [...conductores].sort((a, b) => b.terminados - a.terminados || b.total - a.total).map((c) => ({
    nombre: c.nombre, href: linkTrailers(c.nombre),
    segmentos: [
      { valor: c.terminados, color: COLORES.marino, label: 'Terminados' },
      { valor: c.porTerminar, color: COLORES.marinoSuave, label: 'Por terminar' },
    ],
    valor: <>{c.terminados}<span className="text-muted-foreground">/{c.total}</span></>,
    detalle: [{ label: 'Total', valor: c.total }, { label: 'Clientes atendidos', valor: c.clientes }],
  }))

  const filasApp: FilaBarra[] = porPct(conTerminados, (c) => c.pctHorasPropias, (c) => c.terminados).map((c) => ({
    nombre: c.nombre, href: linkTrailers(c.nombre), atenuada: c.terminados < MIN_BASE,
    segmentos: [
      { valor: pctDe(c.horasConductor, c.horasEsperadas) ?? 0, color: COLORES.marino, label: '% marcadas por él' },
      { valor: pctDe(c.horasOficina, c.horasEsperadas) ?? 0, color: COLORES.dorado, label: '% llenadas por oficina' },
      { valor: pctDe(c.horasVacias, c.horasEsperadas) ?? 0, color: COLORES.gris, label: '% vacías' },
    ],
    valor: <span className={NIVEL_TEXTO[nivelDe(c.pctHorasPropias)]}>{pctTxt(c.pctHorasPropias)}</span>,
    detalle: [
      { label: 'Horas marcadas por él', valor: `${c.horasConductor} de ${c.horasEsperadas}` },
      { label: 'Llenadas por oficina', valor: c.horasOficina },
      { label: 'Servicios terminados', valor: c.terminados },
      { label: 'Terminados con la app', valor: `${c.terminadosConApp} (${pctTxt(c.pctApp)})` },
    ],
  }))

  const filasFotos: FilaBarra[] = porPct(conTerminados, (c) => c.pctFotos, (c) => c.fotosPedidas).map((c) => ({
    nombre: c.nombre, href: linkTrailers(c.nombre), atenuada: c.fotosPedidas < MIN_BASE,
    segmentos: [
      { valor: c.pctFotos ?? 0, color: COLORES.marino, label: '% enviadas' },
      { valor: 100 - (c.pctFotos ?? 0), color: COLORES.gris, label: '% faltan' },
    ],
    valor: <span className={NIVEL_TEXTO[nivelDe(c.pctFotos)]}>{pctTxt(c.pctFotos)}</span>,
    detalle: [
      { label: 'Obligatorias enviadas', valor: `${c.fotosEnviadas} de ${c.fotosPedidas}` },
      { label: 'Fotos extra (opcionales)', valor: c.fotosExtra },
      { label: 'Fotos con ubicación GPS', valor: `${c.fotosConGps} de ${c.fotosTotal}` },
    ],
  }))

  const filasPuntualidad: FilaBarra[] = porPct(conductores, (c) => c.pctPuntual, (c) => c.citasMedidas).map((c) => ({
    nombre: c.nombre, href: linkTrailers(c.nombre), atenuada: c.citasMedidas < MIN_BASE,
    segmentos: [
      { valor: c.pctPuntual ?? 0, color: COLORES.marino, label: '% a tiempo' },
      { valor: 100 - (c.pctPuntual ?? 0), color: COLORES.dorado, label: '% tarde' },
    ],
    valor: <span className={NIVEL_TEXTO[nivelDe(c.pctPuntual)]}>{pctTxt(c.pctPuntual)}</span>,
    detalle: [
      { label: 'Citas medidas', valor: c.citasMedidas },
      { label: 'Llegó a tiempo', valor: c.citasATiempo },
      { label: 'Atraso promedio (si llegó tarde)', valor: c.atrasoPromedio === null ? '—' : `${c.atrasoPromedio} min` },
    ],
  }))

  // Destacados del resumen
  const top = (l: RankingConductor[], f: (c: RankingConductor) => string) => l.slice(0, 3).map((c) => ({ nombre: c.nombre, valor: f(c) }))
  const confiables = (l: RankingConductor[]) => l.filter((c) => c.terminados >= MIN_BASE)
  const destApp = top(confiables(porPct(conTerminados, (c) => c.pctHorasPropias, (c) => c.terminados)), (c) => pctTxt(c.pctHorasPropias))
  const destFotos = top(porPct(conTerminados, (c) => c.pctFotos, (c) => c.fotosPedidas).filter((c) => c.fotosPedidas >= MIN_BASE), (c) => pctTxt(c.pctFotos))
  const destPuntual = top(porPct(conductores, (c) => c.pctPuntual, (c) => c.citasMedidas).filter((c) => c.citasMedidas >= MIN_BASE), (c) => pctTxt(c.pctPuntual))
  const atencion = confiables(porPct(conTerminados, (c) => c.pctHorasPropias, (c) => c.terminados, true)).filter((c) => (c.pctHorasPropias ?? 0) < 60)

  const ley2 = [{ color: COLORES.marino, label: 'Terminados' }, { color: COLORES.marinoSuave, label: 'Por terminar' }]

  const lider = conductores[0]?.puntaje !== null ? conductores[0] : undefined
  const pctTerminados = pctDe(r?.terminados ?? 0, r?.total ?? 0)

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BarChart3}
        title="Ranking conductores"
        description="Servicios, uso de la app, fotos y puntualidad de cada conductor"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => { lista.refresh(); app.refresh() }} disabled={lista.refreshing}>
              <RefreshCw className={cn('mr-2 h-4 w-4', lista.refreshing && 'animate-spin')} /> Actualizar
            </Button>
            <Button variant="outline" size="sm" onClick={exportarExcel} disabled={!r || exportando || cargandoApp}>
              {exportando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />} Exportar Excel
            </Button>
          </>
        }
      />

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={periodo} onValueChange={(v) => setPeriodo(v as Periodo)}>
          <SelectTrigger className="w-full bg-card sm:w-44" aria-label="Periodo"><SelectValue /></SelectTrigger>
          <SelectContent>{PERIODOS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
        </Select>
        {periodo === 'personalizado' && (
          <>
            <Input type="date" aria-label="Desde" value={desde} onChange={(e) => setDesde(e.target.value)} className="w-full bg-card sm:w-40" />
            <Input type="date" aria-label="Hasta" value={hasta} onChange={(e) => setHasta(e.target.value)} className="w-full bg-card sm:w-40" />
          </>
        )}
        <FiltroBuscable value={cliente} onChange={setCliente} options={clientes} allLabel="Todos los clientes" className="w-full bg-card sm:w-56" />
        <label className="flex h-9 cursor-pointer select-none items-center gap-2 px-2 text-sm text-muted-foreground hover:text-foreground">
          <input type="checkbox" checked={incluirSubtareas} onChange={(e) => setIncluirSubtareas(e.target.checked)} className="h-4 w-4 accent-primary" />
          Incluir devoluciones y retiros de vacío
        </label>
      </div>

      {!rangoValido ? (
        <Vacio texto="Elige un rango de fechas válido." />
      ) : lista.error ? (
        <div className="flex items-center gap-2 rounded-2xl bg-destructive-soft p-4 text-sm text-destructive-ink">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {lista.error}
        </div>
      ) : cargando ? (
        <div className="flex h-72 items-center justify-center gap-2 rounded-2xl bg-primary text-sm text-white/70">
          <Loader2 className="h-4 w-4 animate-spin" /> Cargando servicios de Odoo{historico ? ' (histórico, puede tardar)' : ''}…
        </div>
      ) : (
        <div className="space-y-6">
          {/* Franja principal: el único momento con peso visual */}
          <section className="relative overflow-hidden rounded-2xl bg-primary px-6 py-7 text-white sm:px-8 sm:py-8">
            <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(245,166,35,0.16),transparent)]" />
            <div className="relative grid gap-8 lg:grid-cols-[1.4fr_1fr_1fr] lg:items-end">
              <div>
                <p className="inline-flex items-center gap-2 text-sm text-white/60">
                  {cargandoApp ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Cargando datos de la app" /> : <CalendarDays className="h-3.5 w-3.5" aria-hidden />}
                  {rangoTexto(start, end)}{cliente !== 'all' ? ` · ${cliente}` : ''}
                </p>
                <p className="mt-3 font-heading text-6xl font-semibold tabular-nums tracking-tight sm:text-7xl">{num(r.total)}</p>
                <p className="mt-1 text-sm text-white/70">servicios programados</p>
                <div className="mt-6 max-w-md">
                  <div className="flex items-baseline justify-between text-xs text-white/60">
                    <span>Avance</span>
                    <span className="text-sm font-semibold tabular-nums text-white">{pctTxt(pctTerminados)} terminados</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden>
                    <div className="h-full rounded-full bg-secondary" style={{ width: `${pctTerminados ?? 0}%` }} />
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-6 lg:grid-cols-1 lg:gap-5 lg:border-l lg:border-white/10 lg:pl-8">
                <CifraHero label="terminados" valor={num(r.terminados)} />
                <CifraHero label="por terminar" valor={num(r.total - r.terminados)} />
                <CifraHero label="conductores" valor={num(conductores.length)} />
              </div>
              <div className="lg:border-l lg:border-white/10 lg:pl-8">
                <p className="text-xs text-white/60">Va adelante</p>
                {lider ? (
                  <Link href={linkTrailers(lider.nombre)} className="group mt-3 flex items-center gap-3">
                    <Avatar nombre={lider.nombre} className="h-12 w-12 bg-secondary text-sm text-primary" />
                    <span className="min-w-0">
                      <span className="block truncate font-heading text-lg font-semibold group-hover:underline group-hover:underline-offset-4">{lider.nombre}</span>
                      <span className="text-sm text-white/70"><span className="font-semibold text-secondary">{lider.puntaje}</span> puntos · {lider.terminados} terminados</span>
                    </span>
                  </Link>
                ) : <p className="mt-3 text-sm text-white/70">Todavía sin servicios.</p>}
                {r.sinConductor > 0 && (
                  <p className="mt-6 inline-flex items-center gap-1.5 text-xs text-white/60">
                    <AlertTriangle className="h-3.5 w-3.5 text-secondary" aria-hidden /> {num(r.sinConductor)} sin conductor asignado
                  </p>
                )}
              </div>
            </div>
          </section>

          {app.error && (
            <div className="flex items-center gap-2 rounded-2xl bg-warning-soft p-3 text-sm text-warning-ink">
              <AlertTriangle className="h-4 w-4 shrink-0" /> No se pudieron cargar las marcas y fotos de la app: {app.error}
            </div>
          )}

          {/* Pestañas */}
          <div role="tablist" aria-label="Vistas" className="flex gap-6 overflow-x-auto border-b border-border/60">
            {PESTANAS.map((p) => {
              const activa = pestana === p.value
              return (
                <button key={p.value} role="tab" aria-selected={activa} onClick={() => setPestana(p.value)}
                  className={cn('-mb-px shrink-0 border-b-2 pb-3 pt-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    activa ? 'border-secondary font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                  {p.label}
                </button>
              )
            })}
          </div>

          {pestana === 'resumen' && (
            <>
              <section className="grid gap-x-10 gap-y-8 rounded-2xl bg-card px-6 py-7 shadow-[0_1px_2px_rgba(26,35,50,0.05),0_0_0_1px_rgba(26,35,50,0.05)] sm:grid-cols-2 xl:grid-cols-4">
                <Indicador label="Terminados con la app" valor={pctDe(r.terminadosConApp, r.terminados)}
                  detalle={`${num(r.terminadosConApp)} de ${num(r.terminados)} los registró el conductor`} />
                <Indicador label="Horas marcadas por ellos" valor={pctDe(r.horasConductor, r.horasEsperadas)}
                  detalle={`${num(r.horasOficina)} las llenó la oficina`} />
                <Indicador label="Fotos obligatorias" valor={pctDe(r.fotosEnviadas, r.fotosPedidas)}
                  detalle={`${num(r.fotosEnviadas)} de ${num(r.fotosPedidas)} enviadas`} />
                <Indicador label="Llegó a tiempo a la cita" valor={pctDe(r.citasATiempo, r.citasMedidas)}
                  detalle={`${num(r.citasATiempo)} de ${num(r.citasMedidas)} citas`} />
              </section>

              <div className="grid items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
                <div className="space-y-6">
                  <Panel titulo={vistaRanking === 'puntaje' ? 'Ranking general' : 'Servicios por conductor'}
                    descripcion={vistaRanking === 'puntaje'
                      ? 'Puntaje de 0 a 100 que combina todo, no solo cuántos servicios terminó. Pasa el mouse sobre un conductor para ver de dónde salen sus puntos y qué le falta.'
                      : undefined}
                    acciones={
                      <div role="tablist" aria-label="Ordenar ranking por" className="inline-flex rounded-lg bg-[#EEF1F5] p-0.5 text-xs">
                        {(['puntaje', 'servicios'] as const).map((v) => (
                          <button key={v} role="tab" aria-selected={vistaRanking === v} onClick={() => setVistaRanking(v)}
                            className={cn('rounded-md px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              vistaRanking === v ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(26,35,50,0.1)]' : 'text-muted-foreground hover:text-foreground')}>
                            {v === 'puntaje' ? 'Puntaje' : 'Servicios'}
                          </button>
                        ))}
                      </div>
                    }>
                    {vistaRanking === 'puntaje' ? (
                      <>
                        <BarrasHorizontales filas={filasPuntaje} escala="porcentaje" ariaLabel="Ranking general por puntaje" vacio="No hay servicios con conductor en este periodo." />
                        <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs text-muted-foreground">
                          <span className="mr-1">Cómo se reparten los 100 puntos:</span>
                          {(Object.keys(PESOS_PUNTAJE) as FactorPuntaje[]).map((k) => (
                            <span key={k} className="rounded-full bg-[#F5F7F9] px-2.5 py-1 text-foreground">
                              {FACTOR_LABEL[k]} <span className="font-semibold">{PESOS_PUNTAJE[k]} pts</span>
                            </span>
                          ))}
                          <span className="w-full pt-1">Con menos de {PUNTAJE_MIN_TERMINADOS} servicios terminados no hay puntaje (aparece atenuado al final).</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="mb-4 flex justify-end"><Leyenda items={ley2} /></div>
                        <BarrasHorizontales filas={filasServicios} ariaLabel="Servicios por conductor" vacio="No hay servicios con conductor en este periodo." />
                      </>
                    )}
                  </Panel>
                    <Panel titulo="Por tipo de servicio">
                      <BarrasHorizontales ariaLabel="Servicios por tipo" puestos={false}
                        filas={r.porTipo.map((t) => ({
                          nombre: t.label,
                          segmentos: [{ valor: t.cantidad, color: COLORES.marino, label: 'Servicios' }],
                          valor: pctTxt(pctDe(t.cantidad, r.total)),
                          detalle: [{ label: 'Cantidad', valor: t.cantidad }],
                        }))} />
                    </Panel>
                </div>
                <div className="space-y-6">
                  <Panel titulo="Destacados">
                    <div className="space-y-7">
                      <Podio titulo="Más registran en la app" items={destApp} vacio="Pocos datos todavía" />
                      <Podio titulo="Más fotos obligatorias" items={destFotos} vacio="Pocos datos todavía" />
                      <Podio titulo="Más puntuales" items={destPuntual} vacio="Pocos datos todavía" />
                    </div>
                    {atencion.length > 0 && (
                      <button type="button" onClick={() => setPestana('app')}
                        className="mt-7 flex w-full items-center justify-between gap-3 rounded-xl bg-[#F5F7F9] px-4 py-3 text-left text-sm hover:bg-[#EEF1F5]">
                        <span><span className="font-semibold text-destructive-ink">{atencion.length}</span> conductor{atencion.length !== 1 ? 'es' : ''} necesita{atencion.length !== 1 ? 'n' : ''} apoyo con la app</span>
                        <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                      </button>
                    )}
                  </Panel>
                  <Panel titulo="Servicios por día" acciones={<Leyenda items={ley2} />}>
                    <ColumnasPorDia dias={r.porDia} />
                  </Panel>
                </div>
              </div>
            </>
          )}

          {pestana === 'app' && (
            <Panel titulo="¿Quién registra sus datos por su cuenta?"
              acciones={<Leyenda items={[{ color: COLORES.marino, label: 'Marcadas por él' }, { color: COLORES.dorado, label: 'Por la oficina' }, { color: COLORES.gris, label: 'Vacías' }]} />}
              descripcion="En sus servicios terminados: de las horas que debía marcar, cuántas marcó él desde la app, cuántas llenó la oficina en Odoo y cuántas quedaron vacías.">
              <BarrasHorizontales filas={filasApp} escala="porcentaje" ariaLabel="Horas marcadas por cada conductor" vacio="No hay servicios terminados en este periodo." />
              <Nota>Atenuados: menos de {MIN_BASE} servicios terminados, el porcentaje todavía no es representativo.</Nota>
            </Panel>
          )}

          {pestana === 'fotos' && (
            <Panel titulo="Fotos obligatorias enviadas"
              descripcion="En sus servicios terminados: de las fotos que la app pide en cada paso, cuántas subió. Pasa el mouse para ver las fotos extra y con GPS.">
              <BarrasHorizontales filas={filasFotos} escala="porcentaje" ariaLabel="Porcentaje de fotos obligatorias enviadas por conductor" vacio="No hay fotos pedidas en este periodo." />
              <Nota>Atenuados: menos de {MIN_BASE} fotos pedidas.</Nota>
            </Panel>
          )}

          {pestana === 'puntualidad' && (
            <Panel titulo="Llegada a la cita"
              acciones={<Leyenda items={[{ color: COLORES.marino, label: 'A tiempo' }, { color: COLORES.dorado, label: 'Tarde' }]} />}
              descripcion={`Hora de cita frente a la llegada al primer punto (almacén de retiro o punto de carga). A tiempo = hasta ${TOLERANCIA_CITA_MIN} min después.`}>
              <BarrasHorizontales filas={filasPuntualidad} escala="porcentaje" ariaLabel="Porcentaje de llegadas a tiempo por conductor" vacio="No hay citas con hora de llegada en este periodo." />
              <Nota>Atenuados: menos de {MIN_BASE} citas medidas.</Nota>
            </Panel>
          )}

          {pestana === 'detalle' && (
            <Panel titulo="Todos los indicadores" cuerpo="pt-4"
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
                                <Link href={linkTrailers(c.nombre)} className="font-medium text-foreground underline-offset-4 hover:underline">{c.nombre}</Link>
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
          )}
        </div>
      )}
    </div>
  )
}

function Nota({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-5 flex items-start gap-1.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> <span>{children}</span>
    </p>
  )
}
