'use client'

import { useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, BarChart3, Download, LayoutGrid, Loader2, RefreshCw, Table2, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { saveAs } from 'file-saver'
import { PageHeader } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FiltroBuscable } from '@/components/FiltroBuscable'
import { cn } from '@/lib/utils'
import { TIPOS_SERVICIO } from '@/lib/servicios/hitos'
import { fechaCorte, serviciosUrl } from '@/lib/servicios/rango'
import { useServiciosLista } from '@/lib/servicios/useServicios'
import { useDatosAppConductores } from '@/lib/servicios/useDatosAppConductores'
import {
  calcularRanking, contarPorCliente, esCancelado, porServicios, tareasDelPeriodo, type RankingTask,
} from '@/lib/servicios/rankingConductores'
import { Vacio } from '@/components/ranking/graficos'
import { ESTADO, fechaCorta, rangoTexto } from '@/components/ranking/comunes'
import { coloresDeClientes } from '@/components/ranking/clientes'
import { VistaFlota } from '@/components/ranking/VistaFlota'
import { VistaConductor } from '@/components/ranking/VistaConductor'
import { VistaTabla } from '@/components/ranking/VistaTabla'

type Periodo = 'semana' | 'semana_pasada' | 'mes' | 'mes_pasado' | 'ultimos_30' | 'personalizado'
type Vista = 'flota' | 'conductor' | 'tabla'

const PERIODOS: { value: Periodo; label: string }[] = [
  { value: 'semana', label: 'Esta semana' },
  { value: 'semana_pasada', label: 'Semana pasada' },
  { value: 'mes', label: 'Este mes' },
  { value: 'mes_pasado', label: 'Mes pasado' },
  { value: 'ultimos_30', label: 'Últimos 30 días' },
  { value: 'personalizado', label: 'Personalizado' },
]

const VISTAS: { value: Vista; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'flota', label: 'Total flota', icon: LayoutGrid },
  { value: 'conductor', label: 'Por conductor', icon: UserRound },
  { value: 'tabla', label: 'Tabla', icon: Table2 },
]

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

const EMPTY: RankingTask[] = []

export function RankingConductoresSection() {
  // La vista y el conductor van en la URL: «atrás» vuelve a la flota y el
  // perfil de un conductor se puede compartir por enlace.
  const sp = useSearchParams()
  const conductor = sp.get('conductor')
  const vista: Vista = sp.get('vista') === 'tabla' ? 'tabla' : conductor ? 'conductor' : 'flota'
  function ir(v: Vista, nombre: string | null) {
    const p = new URLSearchParams()
    if (nombre) p.set('conductor', nombre)
    if (v === 'tabla') p.set('vista', 'tabla')
    const qs = p.toString()
    window.history.pushState(null, '', qs ? `?${qs}` : window.location.pathname)
    if (v !== vista) window.scrollTo({ top: 0 })
  }

  const [periodo, setPeriodo] = useState<Periodo>('mes')
  const [desde, setDesde] = useState(() => rangoDe('mes', '', '').start)
  const [hasta, setHasta] = useState(() => rangoDe('mes', '', '').end)
  const [cliente, setCliente] = useState('all')
  const [incluirSubtareas, setIncluirSubtareas] = useState(true)
  const [exportando, setExportando] = useState(false)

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
  const nombres = useMemo(() => (r?.conductores ?? []).map((c) => c.nombre).sort((a, b) => a.localeCompare(b, 'es')), [r])
  // Sin el filtro de cliente: así cada cliente conserva su color al filtrar
  const colorCliente = useMemo(
    () => coloresDeClientes(rangoValido ? contarPorCliente(calcularRanking(tasks, { start, end, incluirSubtareas }).servicios) : []),
    [tasks, start, end, incluirSubtareas, rangoValido]
  )

  const cargando = lista.loading || !r
  const cargandoApp = app.loading

  function elegirVista(v: Vista) {
    if (v === 'conductor') {
      const primero = conductor ?? [...(r?.conductores ?? [])].sort(porServicios)[0]?.nombre
      if (primero) ir('conductor', primero)
    } else ir(v, v === 'tabla' ? conductor : null)
  }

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

      const wv = wb.addWorksheet('Servicios')
      wv.addRow(['Fecha', 'Servicio', 'Conductor', 'Tracto', 'Cliente', 'Tipo', 'Estado', 'Usó la app', 'Fotos completas', 'Puntual']).font = { bold: true }
      const siNo = (v: boolean | null) => (v === null ? '' : v ? 'Sí' : 'No')
      for (const s of r.servicios) {
        wv.addRow([fechaCorta(s.fecha), s.codigo, s.conductor ?? 'Sin asignar', s.placa ?? '', s.cliente ?? '', TIPOS_SERVICIO[s.tipo].label,
          s.terminado ? 'Terminado' : 'Por terminar', siNo(s.conApp), siNo(s.fotosCompletas), siNo(s.aTiempo)])
      }
      ;[12, 12, 34, 10, 34, 30, 14, 12, 16, 10].forEach((w, i) => { wv.getColumn(i + 1).width = w })
      wv.views = [{ state: 'frozen', ySplit: 1 }]

      const buf = await wb.xlsx.writeBuffer()
      saveAs(new Blob([buf]), `ranking-conductores_${start}_${end}.xlsx`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo exportar')
    } finally {
      setExportando(false)
    }
  }

  const periodoTexto = rangoValido ? `${rangoTexto(start, end)}${cliente !== 'all' ? ` · ${cliente}` : ''}` : ''

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BarChart3}
        title="Ranking conductores"
        description="Servicios, uso de la app, fotos y puntualidad de la flota y de cada conductor"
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

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label="Vista" className="flex w-full rounded-lg bg-[#E4E8EC] p-0.5 text-sm sm:w-auto">
          {VISTAS.map((v) => (
            <button key={v.value} type="button" aria-pressed={vista === v.value} disabled={cargando || !rangoValido} onClick={() => elegirVista(v.value)}
              className={cn('inline-flex h-8 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none',
                vista === v.value ? 'bg-primary text-white' : 'text-muted-foreground hover:text-foreground')}>
              <v.icon className={cn('hidden h-4 w-4 sm:block', vista === v.value && 'text-secondary')} aria-hidden /> {v.label}
            </button>
          ))}
        </div>
        <FiltroBuscable value={conductor ?? 'all'} onChange={(v) => ir(vista === 'tabla' ? 'tabla' : v === 'all' ? 'flota' : 'conductor', v === 'all' ? null : v)}
          options={nombres} allLabel="Todos los conductores" className="w-full bg-card sm:w-56" />
        <Select value={periodo} onValueChange={(v) => setPeriodo(v as Periodo)}>
          <SelectTrigger className="w-full bg-card sm:w-36" aria-label="Periodo"><SelectValue /></SelectTrigger>
          <SelectContent>{PERIODOS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
        </Select>
        {periodo === 'personalizado' && (
          <>
            <Input type="date" aria-label="Desde" value={desde} onChange={(e) => setDesde(e.target.value)} className="w-full bg-card sm:w-40" />
            <Input type="date" aria-label="Hasta" value={hasta} onChange={(e) => setHasta(e.target.value)} className="w-full bg-card sm:w-40" />
          </>
        )}
        <FiltroBuscable value={cliente} onChange={setCliente} options={clientes} allLabel="Todos los clientes" className="w-full bg-card sm:w-48" />
        <label title="Devoluciones y retiros de contenedor vacío" className="flex h-9 cursor-pointer select-none items-center gap-2 px-2 text-sm text-muted-foreground hover:text-foreground">
          <input type="checkbox" checked={incluirSubtareas} onChange={(e) => setIncluirSubtareas(e.target.checked)} className="h-4 w-4 accent-primary" />
          Incluir vacíos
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
        <>
          {app.error && (
            <div className="flex items-center gap-2 rounded-2xl bg-warning-soft p-3 text-sm text-warning-ink">
              <AlertTriangle className="h-4 w-4 shrink-0" /> No se pudieron cargar las marcas y fotos de la app: {app.error}
            </div>
          )}
          {vista === 'tabla' ? (
            <VistaTabla r={r} conductor={conductor} onConductor={(n) => ir('conductor', n)} />
          ) : vista === 'conductor' && conductor ? (
            <VistaConductor nombre={conductor} r={r} start={start} end={end} periodo={periodoTexto} colorCliente={colorCliente}
              onVolver={() => ir('flota', null)} onVerTabla={() => ir('tabla', conductor)} />
          ) : (
            <VistaFlota r={r} periodo={periodoTexto} cargandoApp={cargandoApp} colorCliente={colorCliente} onConductor={(n) => ir('conductor', n)} />
          )}
        </>
      )}
    </div>
  )
}
