'use client'

import { PageHeader } from '@/components/ui/page-header'
import { useState, useEffect, useMemo, useDeferredValue } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuCheckboxItem,
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  RefreshCw, Search, XCircle, Truck, Pencil, Info, CornerDownRight, RotateCcw, Loader2, CheckCircle2,
  Columns, Filter, ArrowUp, ArrowDown, ArrowUpDown, Download, FileSpreadsheet, CalendarRange, SlidersHorizontal, AlertTriangle, FileText, History, ClipboardCheck, FileSearch, ChevronDown, MoreHorizontal,
} from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { ServiciosEditModal } from '@/components/ServiciosEditModal'
import { FiltroBuscable, FiltroBuscableMultiple } from '@/components/FiltroBuscable'
import { ServiciosExportDialog } from '@/components/ServiciosExportDialog'
import { ServiciosResumenDialog } from '@/components/ServiciosResumenDialog'
import { GuiaServicioDialog } from '@/components/GuiaServicioDialog'
import { GuiasSunatDialog } from '@/components/GuiasSunatDialog'
import { MarcasRevisarDialog } from '@/components/MarcasRevisarDialog'
import { tipoServicioLabelFor, TIPOS_SERVICIO } from '@/lib/servicios/hitos'
import { calcularProgreso, ProgresoBadge, ultimoHitoMarcado, type ProgresoServicio } from '@/lib/servicios/progreso'
import { guardarListaNavegacion, guardarUrlLista } from '@/lib/servicios/navegacion'
import { DIAS_RECIENTES, serviciosUrl } from '@/lib/servicios/rango'
import { usePuedeEditarServicios } from '@/lib/servicios/usePuedeEditar'
import {
  EXPORT_FORMATS, buildQuimtiaRow, buildEyMRow, buildCroslandRow,
  QUIMTIA_COLUMNS, EYM_COLUMNS, CROSLAND_COLUMNS, type ExportClientFormat,
} from '@/lib/servicios/exportFormats'
import {
  ARCHIVO_REMITENTE, ARCHIVO_TRANSPORTISTA, ESTADOS_GUIA, ESTADOS_SERVICIO_KEYS, guiasDeTarea, etiquetasConteo, numeroDeArchivo, textoConteo, type GuiaServicio,
} from '@/lib/servicios/guias'
import { useGuiasServicios } from '@/lib/servicios/useGuias'
import { useServiciosLista, useProgresoServicios } from '@/lib/servicios/useServicios'
import { toast } from 'sonner'
// Solo tipos: la librería (~900 KB) se carga recién al exportar
import type ExcelJS from 'exceljs'
import { saveAs } from 'file-saver'

// Ancho de cada filtro: en móvil toda la fila; en escritorio se reparten el
// espacio para entrar en una sola franja, y pasan a otra línea si no alcanza.
const FILTRO_CLASS = 'w-full sm:w-auto sm:min-w-0 sm:max-w-52 sm:flex-[1_1_8rem]'
// Sin filtrar se ve en gris, así resaltan los filtros puestos
const claseFiltro = (valor: string) => `h-9 text-xs ${FILTRO_CLASS} ${valor === 'all' ? 'text-muted-foreground' : ''}`

const PROGRESO_LABELS: Record<string, string> = {
  sin_iniciar: '🔴 Sin iniciar',
  en_proceso: '🟡 En proceso',
  completado: '🟢 Acabada',
}

interface OdooTask {
  id: number
  name: string
  stage_id: [number, string] | false
  partner_id: [number, string] | false
  date_deadline: string | false
  // OPERATIVA TRANSPORTE
  x_studio_fecha_de_la_programacin: string | false
  x_studio_hora_de_cita: number | false
  x_studio_placa: [number, string] | false
  x_studio_placa_carreta: [number, string] | false
  x_studio_conductor: [number, string] | false
  x_studio_referenciabooking: string | false
  x_studio_agencia: string | false
  x_studio_nmero_de_contenedor: string | false
  x_studio_almacen_de_retiro: [number, string] | false
  x_studio_almacen_de_destino: [number, string] | false
  x_studio_es_importacion: boolean
  x_studio_es_import?: boolean
  x_studio_es_export?: boolean
  x_studio_es_despacho?: boolean
  x_studio_es_itk?: boolean
  x_studio_es_isotanque_lleno?: boolean
  x_studio_es_isotanque_vacio?: boolean
  x_studio_almacen_de_devolucion?: [number, string] | false
  // Presente cuando la tarea es una subtarea (ej. "Devolución de vacío",
  // "Retiro de vacío – Exportación") vinculada a un servicio principal.
  parent_id?: [number, string] | false
  [key: string]: unknown
}

/** Código del servicio (ej. "S02459") a partir de su nombre completo. Para
 * una subtarea (parent_id seteado) usa el código del servicio padre, ya que
 * su propio nombre ("Devolución de vacío", "Retiro de vacío – Exportación")
 * no lo trae. */
function servicioCodigo(t: OdooTask): string {
  const nameSource = t.parent_id ? t.parent_id[1] : t.name
  return nameSource.includes(' - ') ? nameSource.split(' - ')[0] : nameSource
}

interface OdooStage { id: number; name: string }

/** Subtarea (devolución/retiro de vacío) que Odoo creó sin conductor y nadie
 * asignó todavía — si no se marca, se pierde y el contenedor no se devuelve. */
function faltaConductor(t: OdooTask): boolean {
  if (!t.parent_id || t.x_studio_conductor) return false
  const stage = (t.stage_id ? t.stage_id[1] : '').toLowerCase()
  return !stage.includes('finaliz') && !stage.includes('cancel') && !stage.includes('cerrado')
}

function formatOdooTime(value: number | false): string {
  if (!value && value !== 0) return '—'
  if (value === 0) return '00:00'
  const hours = Math.floor(value)
  const minutes = Math.round((value - hours) * 60)
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function formatDate(value: string | false): string {
  if (!value) return '—'
  const [y, m, d] = value.split('-')
  return `${d}/${m}/${y}`
}

function m2oName(value: [number, string] | false): string {
  if (!value) return '—'
  return value[1]
}

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function todayStr(): string {
  return toDateStr(new Date())
}
/** Lunes a domingo de la semana en curso (hora local del dispositivo). */
function currentWeekRange(): { start: string; end: string } {
  const now = new Date()
  const dow = now.getDay() // 0 domingo .. 6 sábado
  const monday = new Date(now)
  monday.setDate(now.getDate() + (dow === 0 ? -6 : 1 - dow))
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return { start: toDateStr(monday), end: toDateStr(sunday) }
}
function matchesDateRange(t: OdooTask, start: string, end: string): boolean {
  const fecha = t.x_studio_fecha_de_la_programacin
  return typeof fecha === 'string' && fecha >= start && fecha <= end
}


const STAGE_DOT_COLORS: Record<string, string> = {
  'nueva solicitud': 'bg-info',
  'pre-operativo': 'bg-warning',
  'en ruta': 'bg-warning',
  'en cliente': 'bg-success',
  'cargando': 'bg-yellow-400',
  'finalizó carga': 'bg-cyan-500',
  'finalizo carga': 'bg-cyan-500',
  'servicio finalizado': 'bg-emerald-700',
  'facturación': 'bg-indigo-500',
  'facturacion': 'bg-indigo-500',
  'cerrado': 'bg-gray-400',
}

function stageDotColor(name: string): string {
  const key = name.toLowerCase().trim()
  for (const [k, v] of Object.entries(STAGE_DOT_COLORS)) {
    if (key.includes(k)) return v
  }
  if (key.includes('pendiente') || key.includes('cierre') || key.includes('devolu')) {
    return 'bg-purple-500'
  }
  return 'bg-gray-400'
}

function extractPlacaLast6(val: [number, string] | false): string {
  if (!val) return '—'
  const name = val[1]
  if (!name) return '—'
  return name.slice(-6).trim() || '—'
}

// "S01152 - Servicio de transporte (Importación, Contenedor 20, IMO, Zona 1)"
// → "IMO". El 3er dato entre paréntesis es el Tipo de Carga del producto de
// venta. Las subtareas (ej. "Devolución de vacío") no lo traen en su nombre:
// se toma del servicio padre.
function tipoCargaFor(t: OdooTask): string {
  const fromName = (name: string) => {
    const m = name.match(/\(([^()]*,[^()]*,[^()]*)\)/)
    return m?.[1].split(',')[2]?.trim() || ''
  }
  return fromName(t.name) || (Array.isArray(t.parent_id) ? fromName(t.parent_id[1]) : '')
}

const PAGE_SIZE = 50
// Referencias estables mientras no hay datos (evita recalcular memos en cada render)
const EMPTY_STAGES: OdooStage[] = []
const EMPTY_FIELDS: string[] = []
const PROGRESO_RANK: Record<string, number> = { sin_iniciar: 0, en_proceso: 1, completado: 2 }
const HIDDEN_COLUMNS_STORAGE_KEY = 'paybox_servicios_columnas_ocultas'

type ProgresoCtx = {
  progresoMap: Map<number, number>
  completadosSet: Set<number>
  /** Progreso ya calculado por id de tarea (se arma una vez por carga de datos) */
  cache?: Map<number, ProgresoServicio>
  guiasMap: Map<number, GuiaServicio>
  abrirGuia: (t: OdooTask) => void
}

/** Progreso de la tarea: del caché si está, si no se calcula. Evita
 * recalcularlo por cada fila en cada filtro, orden y render. */
function progresoDe(t: OdooTask, ctx: ProgresoCtx): ProgresoServicio {
  return ctx.cache?.get(t.id) ?? calcularProgreso(t, ctx.progresoMap, ctx.completadosSet)
}

function SortIcon({ activo, dir }: { activo: boolean; dir: 'asc' | 'desc' }) {
  if (!activo) return <ArrowUpDown className="h-3 w-3 opacity-30" />
  return dir === 'asc' ? <ArrowUp className="h-3 w-3 text-primary" /> : <ArrowDown className="h-3 w-3 text-primary" />
}

// Columnas "de datos" — ordenables y ocultables. El Código y las 3 acciones
// (editar/ver/reiniciar) quedan fijas fuera de esta lista: son la forma de
// identificar y operar cada fila, no tendría sentido poder esconderlas.
interface ColumnDef {
  key: string
  label: string
  headClass?: string
  cellClass?: string
  sortValue: (t: OdooTask, ctx: ProgresoCtx) => string | number
  render: (t: OdooTask, ctx: ProgresoCtx) => React.ReactNode
}

const COLUMNS: ColumnDef[] = [
  {
    key: 'etapa', label: 'Etapa', headClass: 'w-10 text-center', cellClass: 'text-center',
    sortValue: (t) => (t.stage_id ? t.stage_id[1] : ''),
    render: (t) => {
      const stageName = t.stage_id ? t.stage_id[1] : ''
      return stageName ? <span className={`inline-block w-3 h-3 rounded-full ${stageDotColor(stageName)}`} title={stageName} role="img" aria-label={`Etapa: ${stageName}`} /> : '—'
    },
  },
  {
    key: 'tipo', label: 'Tipo de Servicio', headClass: 'min-w-[150px]',
    sortValue: (t) => tipoServicioLabelFor(t),
    render: (t) => tipoServicioLabelFor(t),
  },
  {
    key: 'tipoCarga', label: 'Tipo de Carga', headClass: 'min-w-[100px]',
    sortValue: (t) => tipoCargaFor(t),
    render: (t) => tipoCargaFor(t) || '—',
  },
  {
    key: 'progreso', label: 'Progreso', headClass: 'min-w-[130px]',
    sortValue: (t, ctx) => {
      const p = progresoDe(t, ctx)
      return PROGRESO_RANK[p.estado] * 1000 + (p.totalHitos > 0 ? p.stepActual / p.totalHitos : 0)
    },
    render: (t, ctx) => <ProgresoBadge progreso={progresoDe(t, ctx)} />,
  },
  {
    key: 'fase', label: 'Fase', headClass: 'min-w-[160px]',
    sortValue: (t, ctx) => progresoDe(t, ctx).stepActual,
    render: (t, ctx) => ultimoHitoMarcado(t, ctx.progresoMap, ctx.completadosSet) ?? '-',
  },
  {
    key: 'cliente', label: 'Cliente', headClass: 'min-w-[180px]',
    sortValue: (t) => m2oName(t.partner_id),
    render: (t) => m2oName(t.partner_id),
  },
  {
    key: 'fecha', label: 'F. Programación', headClass: 'min-w-[110px]',
    sortValue: (t) => t.x_studio_fecha_de_la_programacin || '',
    render: (t) => formatDate(t.x_studio_fecha_de_la_programacin),
  },
  {
    key: 'horaCita', label: 'Hora Cita', headClass: 'min-w-[90px] text-center', cellClass: 'text-center',
    sortValue: (t) => (typeof t.x_studio_hora_de_cita === 'number' ? t.x_studio_hora_de_cita : -1),
    render: (t) => formatOdooTime(t.x_studio_hora_de_cita),
  },
  {
    key: 'placaCamion', label: 'Placa Camión', headClass: 'min-w-[80px]', cellClass: 'font-mono',
    sortValue: (t) => extractPlacaLast6(t.x_studio_placa),
    render: (t) => extractPlacaLast6(t.x_studio_placa),
  },
  {
    key: 'placaCarreta', label: 'Placa Carreta', headClass: 'min-w-[80px]', cellClass: 'font-mono',
    sortValue: (t) => extractPlacaLast6(t.x_studio_placa_carreta),
    render: (t) => extractPlacaLast6(t.x_studio_placa_carreta),
  },
  {
    key: 'conductor', label: 'Conductor', headClass: 'min-w-[180px]',
    sortValue: (t) => m2oName(t.x_studio_conductor),
    render: (t) => faltaConductor(t) ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-destructive-soft text-destructive-ink border border-destructive/30 text-xs font-semibold whitespace-nowrap dark:bg-red-950/50 dark:text-red-300 dark:border-red-900">
        <AlertTriangle className="h-3 w-3" />
        Falta asignar conductor
      </span>
    ) : m2oName(t.x_studio_conductor),
  },
  {
    key: 'refBooking', label: 'Ref/Booking', headClass: 'min-w-[130px]',
    sortValue: (t) => t.x_studio_referenciabooking || '',
    render: (t) => t.x_studio_referenciabooking || '—',
  },
  {
    key: 'agencia', label: 'Agencia', headClass: 'min-w-[120px]',
    sortValue: (t) => t.x_studio_agencia || '',
    render: (t) => t.x_studio_agencia || '—',
  },
  {
    key: 'contenedor', label: 'N° Contenedor', headClass: 'min-w-[140px]', cellClass: 'font-mono',
    sortValue: (t) => t.x_studio_nmero_de_contenedor || '',
    render: (t) => t.x_studio_nmero_de_contenedor || '—',
  },
  {
    key: 'almacenRetiro', label: 'Almacén Retiro', headClass: 'min-w-[200px]',
    sortValue: (t) => m2oName(t.x_studio_almacen_de_retiro),
    render: (t) => (
      <span className="line-clamp-2 leading-snug text-xs max-w-[220px] block" title={m2oName(t.x_studio_almacen_de_retiro)}>
        {m2oName(t.x_studio_almacen_de_retiro)}
      </span>
    ),
  },
  {
    key: 'almacenDestino', label: 'Almacén Destino', headClass: 'min-w-[200px]',
    sortValue: (t) => m2oName(t.x_studio_almacen_de_destino),
    render: (t) => (
      <span className="line-clamp-2 leading-snug text-xs max-w-[220px] block" title={m2oName(t.x_studio_almacen_de_destino)}>
        {m2oName(t.x_studio_almacen_de_destino)}
      </span>
    ),
  },
  {
    key: 'guia', label: 'Guías físicas', headClass: 'min-w-[150px]',
    sortValue: (t, ctx) => { const [primero] = guiasDeTarea(t, ctx.guiasMap); return primero ? ESTADOS_SERVICIO_KEYS.indexOf(primero.estado) : 99 },
    render: (t, ctx) => {
      const conteo = guiasDeTarea(t, ctx.guiasMap)
      return (
        <button type="button" onClick={() => ctx.abrirGuia(t)} title="Ver o cambiar las guías físicas"
          aria-label={`Guías físicas de ${servicioCodigo(t)}: ${textoConteo(conteo) || 'sin registrar'}`}
          className="inline-flex flex-col items-start gap-0.5 hover:opacity-80">
          {conteo.length === 0 && <span className="px-2 text-muted-foreground">—</span>}
          {etiquetasConteo(conteo).map(({ estado, texto }) => (
            <span key={estado} className={`px-2 py-0.5 rounded-full border text-xs font-medium ${ESTADOS_GUIA[estado].clase}`}>
              {texto}
            </span>
          ))}
        </button>
      )
    },
  },
  {
    key: 'guiaNumeros', label: 'N° Guías', headClass: 'min-w-[140px]', cellClass: 'font-mono',
    sortValue: (t, ctx) => numerosGuia(t, ctx.guiasMap).join(' '),
    render: (t, ctx) => {
      const numeros = numerosGuia(t, ctx.guiasMap)
      return numeros.length ? numeros.map((n, i) => <div key={i}>{n}</div>) : '—'
    },
  },
]
const COLUMNAS_GUIA_FISICA = new Set(['guia', 'guiaNumeros'])

function numerosGuia(t: OdooTask, guias: Map<number, GuiaServicio>): string[] {
  return (guias.get(t.id)?.guias ?? []).flatMap((g) => g.numero ?? [])
}

export function ServiciosSection() {
  // Por defecto solo los últimos DIAS_RECIENTES días; "Ver histórico" baja todo.
  // Filtros, orden y página viven en la URL (?cliente=…&etapa=…): sobreviven
  // al ir al detalle y volver, y el link se puede compartir con los filtros.
  const sp = useSearchParams()
  const [historico, setHistorico] = useState(sp.get('historico') === '1')

  const lista = useServiciosLista<OdooTask>(serviciosUrl(historico))
  // Solo lectura (rol viewer o sin "editar" en Servicios): sin editar/reiniciar/finalizar
  const puedeEditar = usePuedeEditarServicios()
  const progreso = useProgresoServicios()
  const { progresoMap, completadosSet, cierresMap } = progreso
  const stages: OdooStage[] = lista.data?.stages ?? EMPTY_STAGES
  const validFields = lista.data?.validFields ?? EMPTY_FIELDS
  const loading = lista.loading
  const error = lista.error
  const refrescando = lista.refreshing
  const { guiasMap, disponible: hayGuias, fallo: falloGuias, refresh: refrescarGuias } = useGuiasServicios()
  const fetchData = () => { lista.refresh(); progreso.refresh(); refrescarGuias() }

  // Orden por código de servicio, no alfabético por nombre completo: una
  // subtarea no trae el "S0XXXX" en su propio nombre, así que ordenar por
  // nombre la manda siempre al final de la lista, lejos de su servicio.
  // Este es el orden por defecto; el usuario puede cambiarlo tocando los
  // encabezados de la tabla.
  const tasks = useMemo(
    () => [...(lista.data?.tasks ?? [])].sort((a, b) => servicioCodigo(b).localeCompare(servicioCodigo(a), undefined, { numeric: true })),
    [lista.data]
  )

  const [search, setSearch] = useState(sp.get('q') ?? '')
  const [stageFilter, setStageFilter] = useState(sp.get('etapa') ?? 'all')
  const [tipoFilter, setTipoFilter] = useState(sp.get('tipo') ?? 'all')
  const [progresoFilter, setProgresoFilter] = useState(sp.get('progreso') ?? 'all')
  const [conductorFilter, setConductorFilter] = useState(sp.get('conductor') ?? 'all')
  // Uno o más clientes; en la URL se repite el parámetro (?cliente=A&cliente=B)
  const [clientesFilter, setClientesFilter] = useState<string[]>(() => sp.getAll('cliente'))
  const [fechaFilter, setFechaFilter] = useState(sp.get('fecha') ?? '')
  const [almacenDestinoFilter, setAlmacenDestinoFilter] = useState(sp.get('destino') ?? 'all')
  const [almacenRetiroFilter, setAlmacenRetiroFilter] = useState(sp.get('retiro') ?? 'all')
  const [guiaFilter, setGuiaFilter] = useState(sp.get('guia') ?? 'all')
  const [sunatOpen, setSunatOpen] = useState(false)
  const [guiaTask, setGuiaTask] = useState<OdooTask | null>(null)
  const [soloSinConductor, setSoloSinConductor] = useState(sp.get('sinconductor') === '1')
  const [page, setPage] = useState(() => Math.max(1, parseInt(sp.get('pag') ?? '1') || 1))
  const [editingTask, setEditingTask] = useState<OdooTask | null>(null)
  const [resetTask, setResetTask] = useState<OdooTask | null>(null)
  const [resetting, setResetting] = useState(false)
  const [resetConfirmCode, setResetConfirmCode] = useState('')
  const [finalizeTask, setFinalizeTask] = useState<OdooTask | null>(null)
  const [finalizing, setFinalizing] = useState(false)
  const [finalizeConfirmCode, setFinalizeConfirmCode] = useState('')

  // Móvil: los filtros ocupan mucho espacio y estorban — quedan colapsados
  // detrás de un botón "Filtros" salvo que el usuario los abra.
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)

  // Ordenar por columna (clic en el encabezado) — no se persiste, es por sesión.
  // Por defecto ordenado por fecha de programación, de más reciente a más
  // antigua — el usuario puede cambiarlo tocando cualquier encabezado.
  const [sortKey, setSortKey] = useState<string | null>(sp.get('orden') ?? 'fecha')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(sp.get('dir') === 'asc' ? 'asc' : 'desc')

  useEffect(() => {
    const p = new URLSearchParams()
    const set = (k: string, v: string, def: string) => { if (v && v !== def) p.set(k, v) }
    set('q', search.trim(), '')
    set('etapa', stageFilter, 'all')
    set('tipo', tipoFilter, 'all')
    set('progreso', progresoFilter, 'all')
    set('conductor', conductorFilter, 'all')
    clientesFilter.forEach((c) => p.append('cliente', c))
    set('fecha', fechaFilter, '')
    set('retiro', almacenRetiroFilter, 'all')
    set('destino', almacenDestinoFilter, 'all')
    set('guia', guiaFilter, 'all')
    if (soloSinConductor) p.set('sinconductor', '1')
    if (historico) p.set('historico', '1')
    set('orden', sortKey ?? '', 'fecha')
    set('dir', sortDir, 'desc')
    set('pag', String(page), '1')
    const qs = p.toString()
    window.history.replaceState(window.history.state, '', qs ? `?${qs}` : window.location.pathname)
    guardarUrlLista(qs)
  }, [search, stageFilter, tipoFilter, progresoFilter, conductorFilter, clientesFilter, fechaFilter,
      almacenRetiroFilter, almacenDestinoFilter, guiaFilter, soloSinConductor, historico, sortKey, sortDir, page])

  // Columnas ocultas — se guardan en localStorage por dispositivo, para que
  // cada quien vea la tabla como prefiere sin afectar a los demás.
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(new Set())
  const [columnsPrefsLoaded, setColumnsPrefsLoaded] = useState(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HIDDEN_COLUMNS_STORAGE_KEY)
      if (raw) setHiddenColumns(new Set(JSON.parse(raw)))
    } catch { /* localStorage no disponible o dato corrupto: se ignora */ }
    setColumnsPrefsLoaded(true)
  }, [])

  useEffect(() => {
    if (!columnsPrefsLoaded) return // evita pisar lo guardado con el estado inicial vacío
    try {
      localStorage.setItem(HIDDEN_COLUMNS_STORAGE_KEY, JSON.stringify(Array.from(hiddenColumns)))
    } catch { /* ignorar */ }
  }, [hiddenColumns, columnsPrefsLoaded])

  const toggleColumn = (key: string) => {
    setHiddenColumns((prev) => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }
  // Las columnas de guías solo aparecen cuando se pudieron leer
  const columnas = useMemo(() => COLUMNS.filter((c) => hayGuias || !COLUMNAS_GUIA_FISICA.has(c.key)), [hayGuias])
  const visibleColumns = useMemo(() => columnas.filter((c) => !hiddenColumns.has(c.key)), [columnas, hiddenColumns])

  const handleConfirmReset = async () => {
    if (!resetTask || resetConfirmCode.trim().toUpperCase() !== servicioCodigo(resetTask).toUpperCase()) return
    setResetting(true)
    try {
      const res = await fetch('/api/servicios/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: resetTask.id }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Error al reiniciar el servicio')
      toast.success('Servicio reiniciado — el conductor puede volver a marcar sus horas desde cero')
      setResetTask(null)
      fetchData()
    } catch (err: any) {
      toast.error(err.message || 'Error al reiniciar el servicio')
    } finally {
      setResetting(false)
    }
  }

  // Para cuando el conductor dejó un servicio a medias y no sabe cómo
  // cerrarlo en la app — el admin lo declara finalizado directamente.
  const handleConfirmFinalize = async () => {
    if (!finalizeTask || finalizeConfirmCode.trim().toUpperCase() !== servicioCodigo(finalizeTask).toUpperCase()) return
    setFinalizing(true)
    try {
      const res = await fetch('/api/servicios/finalizar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: finalizeTask.id }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Error al finalizar el servicio')
      toast.success('Servicio finalizado')
      setFinalizeTask(null)
      fetchData()
    } catch (err: any) {
      toast.error(err.message || 'Error al finalizar el servicio')
    } finally {
      setFinalizing(false)
    }
  }

  // Exportar Excel por cliente — cada uno tiene su propia plantilla de
  // columnas (ver lib/servicios/exportFormats). Antes de generar el archivo
  // se pregunta el rango de fechas (hoy / esta semana / personalizado);
  // además de la fecha, siempre filtra por el cliente elegido y respeta los
  // demás filtros que ya tenga puesta la tabla (conductor, etapa, etc.).
  const [exportingFormat, setExportingFormat] = useState<ExportClientFormat | null>(null)
  const [exportDialogFormat, setExportDialogFormat] = useState<ExportClientFormat | null>(null)
  const [exportRangeMode, setExportRangeMode] = useState<'hoy' | 'semana' | 'custom'>('hoy')
  const [exportStart, setExportStart] = useState(todayStr())
  const [exportEnd, setExportEnd] = useState(todayStr())
  const [customExportOpen, setCustomExportOpen] = useState(false)
  const [resumenOpen, setResumenOpen] = useState(false)
  const [marcasOpen, setMarcasOpen] = useState(false)

  const openExportDialog = (formatKey: ExportClientFormat) => {
    setExportRangeMode('hoy')
    setExportStart(todayStr())
    setExportEnd(todayStr())
    setExportDialogFormat(formatKey)
  }

  const activeExportRange = (): { start: string; end: string } => {
    if (exportRangeMode === 'hoy') { const t = todayStr(); return { start: t, end: t } }
    if (exportRangeMode === 'semana') return currentWeekRange()
    return { start: exportStart, end: exportEnd }
  }

  const handleConfirmExport = async () => {
    if (!exportDialogFormat) return
    const formatKey = exportDialogFormat
    const { start, end } = activeExportRange()
    if (!start || !end) { toast.error('Selecciona un rango de fechas válido'); return }

    setExportingFormat(formatKey)
    try {
      const format = EXPORT_FORMATS[formatKey]
      const rows = sorted.filter((t) => format.matchClient(m2oName(t.partner_id)) && matchesDateRange(t, start, end))
      if (rows.length === 0) {
        toast.error(`No hay servicios de ${format.label} en ese rango de fechas`)
        return
      }

      const ExcelJS = (await import('exceljs')).default
      const workbook = new ExcelJS.Workbook()
      const worksheet = workbook.addWorksheet(format.label)

      if (formatKey === 'quimtia') {
        worksheet.columns = QUIMTIA_COLUMNS
        rows.forEach((t) => worksheet.addRow(buildQuimtiaRow(t, ctx)))
      } else if (formatKey === 'eym') {
        worksheet.columns = EYM_COLUMNS
        rows.forEach((t) => worksheet.addRow(buildEyMRow(t, ctx)))
      } else {
        worksheet.columns = CROSLAND_COLUMNS
        rows.forEach((t, i) => worksheet.addRow(buildCroslandRow(t, ctx, i + 1)))
      }

      // Estilo de cabecera (igual al resto de exportaciones del sistema)
      const headerRow = worksheet.getRow(1)
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A2332' } }
        cell.font = { color: { argb: 'FFFFFFFF' }, bold: true, size: 11 }
        cell.alignment = { vertical: 'middle', horizontal: 'center' }
      })
      headerRow.height = 25
      worksheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return
        row.eachCell((cell) => {
          cell.alignment = { vertical: 'middle' }
          cell.border = { bottom: { style: 'thin', color: { argb: 'FFECF0F1' } } }
        })
      })

      const buffer = await workbook.xlsx.writeBuffer()
      const rango = start === end ? start.replace(/-/g, '') : `${start.replace(/-/g, '')}_a_${end.replace(/-/g, '')}`
      saveAs(new Blob([buffer]), `Servicios_${format.label.replace(/\s/g, '')}_${rango}.xlsx`)
      toast.success(`Excel de ${format.label} generado (${rows.length} servicios)`)
      setExportDialogFormat(null)
    } catch (err: any) {
      toast.error(err.message || 'Error al exportar')
    } finally {
      setExportingFormat(null)
    }
  }

  const conductorOptions = useMemo(() => {
    const names = new Set(tasks.map((t) => m2oName(t.x_studio_conductor)).filter((n) => n !== '—'))
    return Array.from(names).sort()
  }, [tasks])

  const clienteOptions = useMemo(() => {
    const names = new Set(tasks.map((t) => m2oName(t.partner_id)).filter((n) => n !== '—'))
    return Array.from(names).sort()
  }, [tasks])

  const almacenDestinoOptions = useMemo(() => {
    const names = new Set(tasks.map((t) => m2oName(t.x_studio_almacen_de_destino)).filter((n) => n !== '—'))
    return Array.from(names).sort()
  }, [tasks])

  const almacenRetiroOptions = useMemo(() => {
    const names = new Set(tasks.map((t) => m2oName(t.x_studio_almacen_de_retiro)).filter((n) => n !== '—'))
    return Array.from(names).sort()
  }, [tasks])

  // Calculados una vez por carga de datos (no por fila en cada tecla/orden)
  const progresoCache = useMemo(
    () => new Map(tasks.map((t) => [t.id, calcularProgreso(t, progresoMap, completadosSet, cierresMap)])),
    [tasks, progresoMap, completadosSet, cierresMap]
  )
  const ctx = useMemo<ProgresoCtx>(
    () => ({ progresoMap, completadosSet, cache: progresoCache, guiasMap, abrirGuia: setGuiaTask }),
    [progresoMap, completadosSet, progresoCache, guiasMap]
  )
  const textoBuscable = useMemo(() => new Map(tasks.map((t) => [t.id, [
    t.name,
    servicioCodigo(t),
    m2oName(t.partner_id),
    m2oName(t.x_studio_conductor),
    t.x_studio_nmero_de_contenedor || '',
    t.x_studio_referenciabooking || '',
    Array.isArray(t.x_studio_placa) ? t.x_studio_placa[1] : '',
    t.x_studio_agencia || '',
    ...numerosGuia(t, guiasMap),
  ].join(' ').toLowerCase()])), [tasks, guiasMap])
  // El input se actualiza al instante; el filtrado de ~1000 filas va detrás
  // sin trabar la escritura en equipos lentos.
  const searchDiferido = useDeferredValue(search)

  const filtered = useMemo(() => {
    const q = searchDiferido.toLowerCase().trim()
    return tasks.filter((t) => {
      if (soloSinConductor && !faltaConductor(t)) return false
      if (stageFilter !== 'all') {
        const stageName = t.stage_id ? t.stage_id[1] : ''
        if (stageName !== stageFilter) return false
      }
      if (tipoFilter !== 'all' && tipoServicioLabelFor(t) !== tipoFilter) return false
      if (progresoFilter !== 'all' && progresoDe(t, ctx).estado !== progresoFilter) return false
      if (conductorFilter !== 'all' && m2oName(t.x_studio_conductor) !== conductorFilter) return false
      if (clientesFilter.length > 0 && !clientesFilter.includes(m2oName(t.partner_id))) return false
      if (almacenDestinoFilter !== 'all' && m2oName(t.x_studio_almacen_de_destino) !== almacenDestinoFilter) return false
      if (almacenRetiroFilter !== 'all' && m2oName(t.x_studio_almacen_de_retiro) !== almacenRetiroFilter) return false
      if (hayGuias && guiaFilter !== 'all' && !guiasDeTarea(t, guiasMap).some((c) => c.estado === guiaFilter)) return false
      if (fechaFilter && t.x_studio_fecha_de_la_programacin !== fechaFilter) return false
      if (!q) return true
      return (textoBuscable.get(t.id) ?? '').includes(q)
    })
  }, [tasks, searchDiferido, textoBuscable, stageFilter, tipoFilter, progresoFilter, ctx, conductorFilter, clientesFilter, almacenDestinoFilter, almacenRetiroFilter, fechaFilter, soloSinConductor, hayGuias, guiaFilter, guiasMap])

  // Orden elegido por el usuario tocando un encabezado. "Código" se ordena
  // con el mismo criterio numérico que el orden por defecto de fetchData.
  const sorted = useMemo(() => {
    if (!sortKey) return filtered
    const dirMul = sortDir === 'asc' ? 1 : -1
    if (sortKey === 'codigo') {
      return [...filtered].sort((a, b) => servicioCodigo(a).localeCompare(servicioCodigo(b), undefined, { numeric: true }) * dirMul)
    }
    const col = COLUMNS.find((c) => c.key === sortKey)
    if (!col) return filtered
    return [...filtered].sort((a, b) => {
      const va = col.sortValue(a, ctx)
      const vb = col.sortValue(b, ctx)
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dirMul
      return String(va).localeCompare(String(vb), undefined, { numeric: true }) * dirMul
    })
  }, [filtered, sortKey, sortDir, ctx])

  const exportPreviewCount = useMemo(() => {
    if (!exportDialogFormat) return 0
    const { start, end } = activeExportRange()
    if (!start || !end) return 0
    const format = EXPORT_FORMATS[exportDialogFormat]
    return sorted.filter((t) => format.matchClient(m2oName(t.partner_id)) && matchesDateRange(t, start, end)).length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportDialogFormat, exportRangeMode, exportStart, exportEnd, sorted])

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  // Página fuera de rango (ej. link viejo con ?pag=9 y ahora hay 3): a la última
  useEffect(() => { if (!loading && page > totalPages) setPage(totalPages) }, [loading, page, totalPages])
  const paginated = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
    setPage(1)
  }

  const handleSearch = (val: string) => { setSearch(val); setPage(1) }
  const handleStage = (val: string) => { setStageFilter(val); setPage(1) }
  const handleTipo = (val: string) => { setTipoFilter(val); setPage(1) }
  const handleProgreso = (val: string) => { setProgresoFilter(val); setPage(1) }
  const handleConductor = (val: string) => { setConductorFilter(val); setPage(1) }
  const handleClientes = (val: string[]) => { setClientesFilter(val); setPage(1) }
  const handleFecha = (val: string) => { setFechaFilter(val); setPage(1) }
  const handleAlmacenDestino = (val: string) => { setAlmacenDestinoFilter(val); setPage(1) }
  const handleAlmacenRetiro = (val: string) => { setAlmacenRetiroFilter(val); setPage(1) }

  const handleGuia = (val: string) => { setGuiaFilter(val); setPage(1) }

  const clearFilters = () => {
    setGuiaFilter('all')
    setSearch('')
    setStageFilter('all')
    setTipoFilter('all')
    setProgresoFilter('all')
    setConductorFilter('all')
    setClientesFilter([])
    setFechaFilter('')
    setAlmacenDestinoFilter('all')
    setAlmacenRetiroFilter('all')
    setSoloSinConductor(false)
    setPage(1)
  }
  const activeFilterCount = [
    stageFilter !== 'all', tipoFilter !== 'all', progresoFilter !== 'all',
    conductorFilter !== 'all', clientesFilter.length > 0, !!fechaFilter,
    almacenDestinoFilter !== 'all', almacenRetiroFilter !== 'all', guiaFilter !== 'all', soloSinConductor,
  ].filter(Boolean).length
  const sinConductorCount = useMemo(() => tasks.filter(faltaConductor).length, [tasks])
  const hasFilters = !!search || activeFilterCount > 0

  return (
    <>
    {editingTask && (
      <ServiciosEditModal
        task={editingTask as unknown as Record<string, unknown>}
        validFields={validFields}
        stages={stages}
        onClose={() => setEditingTask(null)}
        onSaved={() => { setEditingTask(null); fetchData() }}
      />
    )}
    <AlertDialog open={!!resetTask} onOpenChange={(o) => !o && !resetting && setResetTask(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Reiniciar este servicio?</AlertDialogTitle>
          <AlertDialogDescription>
            <strong>{resetTask && servicioCodigo(resetTask)}</strong> — {resetTask?.x_studio_conductor ? m2oName(resetTask.x_studio_conductor) : 'sin conductor'}.
            Se borrarán todas las horas y ubicaciones en el mapa que el conductor ya marcó, y el servicio vuelve a la primera etapa, para que pueda empezar a marcar de cero.
            Esta acción <strong>no se puede deshacer</strong>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <label className="text-xs text-muted-foreground">
            Para confirmar, escribe el código <strong>{resetTask && servicioCodigo(resetTask)}</strong>:
          </label>
          <Input
            value={resetConfirmCode}
            onChange={(e) => setResetConfirmCode(e.target.value)}
            placeholder={resetTask ? servicioCodigo(resetTask) : ''}
            disabled={resetting}
            autoComplete="off"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={resetting}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleConfirmReset}
            disabled={resetting || !resetTask || resetConfirmCode.trim().toUpperCase() !== servicioCodigo(resetTask).toUpperCase()}
            className="bg-warning hover:bg-amber-700"
          >
            {resetting ? <span className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Reiniciando...</span> : 'Sí, reiniciar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={!!finalizeTask} onOpenChange={(o) => !o && !finalizing && setFinalizeTask(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Finalizar este servicio?</AlertDialogTitle>
          <AlertDialogDescription>
            <strong>{finalizeTask && servicioCodigo(finalizeTask)}</strong> — {finalizeTask?.x_studio_conductor ? m2oName(finalizeTask.x_studio_conductor) : 'sin conductor'}.
            Esto hará que se finalice directamente el servicio, sin pasar por el conductor: pasa a la etapa &quot;Servicio Finalizado&quot; y queda como Completado, tal cual si el conductor hubiera marcado el último hito.
            Úsalo solo cuando el conductor dejó el servicio a medias y no puede cerrarlo él mismo.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <label className="text-xs text-muted-foreground">
            Para confirmar, escribe el código <strong>{finalizeTask && servicioCodigo(finalizeTask)}</strong>:
          </label>
          <Input
            value={finalizeConfirmCode}
            onChange={(e) => setFinalizeConfirmCode(e.target.value)}
            placeholder={finalizeTask ? servicioCodigo(finalizeTask) : ''}
            disabled={finalizing}
            autoComplete="off"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={finalizing}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleConfirmFinalize}
            disabled={finalizing || !finalizeTask || finalizeConfirmCode.trim().toUpperCase() !== servicioCodigo(finalizeTask).toUpperCase()}
            className="bg-success hover:bg-emerald-700"
          >
            {finalizing ? <span className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Finalizando...</span> : 'Sí, finalizar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <ServiciosExportDialog
      open={customExportOpen}
      onOpenChange={setCustomExportOpen}
      tasks={tasks}
      stages={stages}
      progresoMap={progresoMap}
      completadosSet={completadosSet}
      guiasMap={hayGuias ? guiasMap : undefined}
      defaults={{ conductor: conductorFilter, clientes: clientesFilter, tipo: tipoFilter, etapa: stageFilter, progreso: progresoFilter }}
    />
    {guiaTask && (
      <GuiaServicioDialog
        key={guiaTask.id}
        servicio={{ id: guiaTask.id, codigo: servicioCodigo(guiaTask), cliente: m2oName(guiaTask.partner_id) }}
        registro={guiasMap.get(guiaTask.id)}
        sugeridos={{ remitente: numeroDeArchivo(guiaTask[ARCHIVO_REMITENTE]), transportista: numeroDeArchivo(guiaTask[ARCHIVO_TRANSPORTISTA]) }}
        puedeEditar={puedeEditar}
        onClose={() => { setGuiaTask(null); refrescarGuias() }}
        onSaved={() => { setGuiaTask(null); refrescarGuias() }}
      />
    )}
    {sunatOpen && (
      <GuiasSunatDialog tasks={tasks} guiasMap={guiasMap} historico={historico}
        onClose={() => setSunatOpen(false)} onSaved={refrescarGuias} />
    )}
    <ServiciosResumenDialog
      open={resumenOpen}
      onOpenChange={setResumenOpen}
      tasks={tasks}
      progresoMap={progresoMap}
      completadosSet={completadosSet}
    />
    <MarcasRevisarDialog open={marcasOpen} onOpenChange={setMarcasOpen} tasks={tasks} />
    <Dialog open={!!exportDialogFormat} onOpenChange={(o) => !o && !exportingFormat && setExportDialogFormat(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarRange className="h-4 w-4" />
            Exportar {exportDialogFormat && EXPORT_FORMATS[exportDialogFormat].label}
          </DialogTitle>
          <DialogDescription>
            Elige el rango de fechas de programación a incluir en el Excel.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="grid grid-cols-3 gap-2">
            {([
              { value: 'hoy', label: 'Hoy' },
              { value: 'semana', label: 'Esta semana' },
              { value: 'custom', label: 'Personalizado' },
            ] as const).map((opt) => (
              <button
                key={opt.value}
                onClick={() => setExportRangeMode(opt.value)}
                className={`px-3 py-2 text-sm rounded-md border transition-all font-medium ${
                  exportRangeMode === opt.value
                    ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                    : 'bg-background hover:bg-muted border-border text-foreground/80'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {exportRangeMode === 'custom' && (
            <div className="flex items-center gap-2">
              <div className="flex-1 space-y-1">
                <label className="text-xs text-muted-foreground">Desde</label>
                <input
                  type="date"
                  value={exportStart}
                  onChange={(e) => setExportStart(e.target.value)}
                  className="w-full h-9 text-sm border rounded-md px-2 bg-background"
                />
              </div>
              <div className="flex-1 space-y-1">
                <label className="text-xs text-muted-foreground">Hasta</label>
                <input
                  type="date"
                  value={exportEnd}
                  min={exportStart}
                  onChange={(e) => setExportEnd(e.target.value)}
                  className="w-full h-9 text-sm border rounded-md px-2 bg-background"
                />
              </div>
            </div>
          )}

          {exportRangeMode !== 'custom' && (
            <p className="text-xs text-muted-foreground">
              {(() => {
                const { start, end } = activeExportRange()
                return start === end ? `Fecha: ${formatDate(start)}` : `Del ${formatDate(start)} al ${formatDate(end)}`
              })()}
            </p>
          )}

          <p className="text-xs font-medium text-foreground bg-muted/40 rounded-md px-3 py-2">
            {exportPreviewCount} servicio{exportPreviewCount !== 1 ? 's' : ''} coinciden con este rango
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setExportDialogFormat(null)} disabled={!!exportingFormat}>
            Cancelar
          </Button>
          <Button onClick={handleConfirmExport} disabled={!!exportingFormat || exportPreviewCount === 0} className="gap-1.5">
            {exportingFormat ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Exportar Excel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <div className="space-y-4">
      {/* Header */}
      <PageHeader
        icon={Truck}
        title="Servicios de Transporte"
        description={
          // Qué período se está viendo: las dos opciones a la vista y la activa resaltada
          <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span role="group" aria-label="Período de los servicios" className="inline-flex rounded-lg border bg-background p-0.5 shadow-xs">
              {[
                { todo: false, label: `Últimos ${DIAS_RECIENTES} días`, title: `Solo los servicios de los últimos ${DIAS_RECIENTES} días (carga rápido)` },
                { todo: true, label: 'Todo el historial', title: 'Incluye también los servicios más antiguos (tarda más en cargar)' },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={historico === o.todo}
                  title={o.title}
                  onClick={() => { if (historico !== o.todo) { setHistorico(o.todo); setPage(1) } }}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
                    historico === o.todo ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  {o.todo ? <History className="h-3.5 w-3.5" /> : <CalendarRange className="h-3.5 w-3.5" />}
                  {o.label}
                </button>
              ))}
            </span>
            <span>{loading ? 'Cargando…' : `${sorted.length} de ${tasks.length} servicios`}</span>
          </span>
        }
        actions={
          <>
            {/* Móvil: botón para mostrar/ocultar los filtros */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              className="h-8 gap-1.5 sm:hidden"
            >
              <Filter className="h-3.5 w-3.5" />
              Filtros
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-2xs font-bold">
                  {activeFilterCount}
                </span>
              )}
            </Button>

            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5">
              <Link href="/servicios/programacion" aria-label="Programación semanal" title="Programar los servicios de la semana y enviarlos a Odoo">
                <CalendarRange className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Programación semanal</span>
              </Link>
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" disabled={!!exportingFormat}>
                  {exportingFormat ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  <span className="hidden sm:inline">Exportar</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Servicios en Excel</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => setCustomExportOpen(true)} disabled={!!exportingFormat} className="gap-2">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Personalizado (semana, conductor…)
                </DropdownMenuItem>
                {(Object.keys(EXPORT_FORMATS) as ExportClientFormat[]).map((key) => (
                  <DropdownMenuItem key={key} onClick={() => openExportDialog(key)} disabled={!!exportingFormat} className="gap-2">
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Formato {EXPORT_FORMATS[key].label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Reporte en PDF</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => setResumenOpen(true)} disabled={loading} className="gap-2">
                  <FileText className="h-3.5 w-3.5" />
                  Resumen de conductores
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" aria-label="Columnas" title="Mostrar u ocultar columnas de la tabla">
                  <Columns className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Columnas</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[70vh] overflow-y-auto">
                <DropdownMenuLabel>Mostrar/ocultar columnas</DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={(e) => { e.preventDefault(); setHiddenColumns(new Set()) }}
                  disabled={hiddenColumns.size === 0}
                  className="pl-8"
                >
                  Mostrar todas
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {columnas.map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c.key}
                    checked={!hiddenColumns.has(c.key)}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={() => toggleColumn(c.key)}
                  >
                    {c.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <Button variant="outline" size="sm" onClick={fetchData} disabled={refrescando} className="h-8 gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${refrescando ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" aria-label="Otras funciones">
                  <MoreHorizontal className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Otras funciones</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onClick={() => setMarcasOpen(true)}
                  className="gap-2"
                  title="Marcas de los conductores que no se guardaron, se saltaron, se hicieron muy seguidas o lejos del lugar"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  Marcas por revisar
                </DropdownMenuItem>
                {hayGuias && puedeEditar && (
                  <DropdownMenuItem onClick={() => setSunatOpen(true)} className="gap-2"
                    title="Busca en SUNAT los números de guía que faltan y los propone para que los confirmes">
                    <FileSearch className="h-3.5 w-3.5" />
                    Completar guías con SUNAT
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {/* Buscador y filtros en la misma franja. En móvil el buscador queda
          siempre visible y los filtros detrás del botón "Filtros". */}
      <div className="flex flex-wrap items-center gap-2 sm:bg-card/40 sm:p-2 sm:rounded-xl sm:border sm:border-border/50 sm:shadow-sm">
      <div className="flex w-full items-center gap-1.5 bg-background border rounded-md px-3 h-9 shadow-xs focus-within:border-ring sm:w-60">
        <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <input aria-label="Buscar código, cliente, conductor, contenedor"
          type="text"
          placeholder="Código, cliente, contenedor..."
          title="Buscar por código, cliente, conductor, contenedor, booking, placa, agencia o guía"
          value={search}
          onChange={(e) => handleSearch(e.target.value)}
          className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
        />
      </div>

      <div className={`${mobileFiltersOpen ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 bg-card/40 p-3 rounded-xl border border-border/50 shadow-sm sm:contents`}>
        <Select value={stageFilter} onValueChange={handleStage}>
          <SelectTrigger className={claseFiltro(stageFilter)} aria-label="Filtrar por etapa">
            <SelectValue>{stageFilter === 'all' ? 'Etapa' : stageFilter}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas las etapas</SelectItem>
            {stages.map((s) => (
              <SelectItem key={s.id} value={s.name}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={tipoFilter} onValueChange={handleTipo}>
          <SelectTrigger className={claseFiltro(tipoFilter)} aria-label="Filtrar por tipo">
            <SelectValue>{tipoFilter === 'all' ? 'Tipo' : tipoFilter}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los tipos</SelectItem>
            {Object.values(TIPOS_SERVICIO).map((t) => (
              <SelectItem key={t.key} value={t.label}>{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={progresoFilter} onValueChange={handleProgreso}>
          <SelectTrigger className={claseFiltro(progresoFilter)} aria-label="Filtrar por progreso">
            <SelectValue>{progresoFilter === 'all' ? 'Progreso' : PROGRESO_LABELS[progresoFilter] ?? progresoFilter}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todo progreso</SelectItem>
            {Object.entries(PROGRESO_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
          </SelectContent>
        </Select>

        <FiltroBuscable value={conductorFilter} onChange={handleConductor} options={conductorOptions} allLabel="Todos los conductores" etiqueta="Conductor" className={FILTRO_CLASS} />

        <FiltroBuscableMultiple values={clientesFilter} onChange={handleClientes} options={clienteOptions} allLabel="Todos los clientes" etiqueta="Cliente" plural="clientes" className={FILTRO_CLASS} />

        <input
          type="date"
          value={fechaFilter}
          onChange={(e) => handleFecha(e.target.value)}
          className="h-9 text-xs border rounded-lg px-2 bg-background text-muted-foreground focus:text-foreground outline-none w-full sm:w-auto"
          title="Por Fecha"
        />

        <FiltroBuscable value={almacenRetiroFilter} onChange={handleAlmacenRetiro} options={almacenRetiroOptions} allLabel="Todos los almacenes de retiro" etiqueta="Retiro" className={FILTRO_CLASS} />

        <FiltroBuscable value={almacenDestinoFilter} onChange={handleAlmacenDestino} options={almacenDestinoOptions} allLabel="Todos los almacenes de destino" etiqueta="Destino" className={FILTRO_CLASS} />

        {hayGuias && (
          <Select value={guiaFilter} onValueChange={handleGuia}>
            <SelectTrigger className={claseFiltro(guiaFilter)} aria-label="Estado de las guías físicas">
              <SelectValue>{guiaFilter === 'all' ? 'Guías' : ESTADOS_GUIA[guiaFilter as keyof typeof ESTADOS_GUIA]?.label ?? guiaFilter}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las guías</SelectItem>
              {ESTADOS_SERVICIO_KEYS.map((k) => (
                <SelectItem key={k} value={k}>{ESTADOS_GUIA[k].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 px-2 text-muted-foreground hover:text-destructive">
            <XCircle className="h-4 w-4 sm:mr-0 mr-1.5" />
            <span className="sm:hidden">Limpiar filtros</span>
          </Button>
        )}
      </div>
      </div>

      {/* Aviso: subtareas de devolución/retiro sin conductor responsable */}
      {!loading && sinConductorCount > 0 && (
        <div className="flex items-center justify-between gap-3 flex-wrap bg-destructive-soft border border-destructive/30 text-destructive-ink rounded-xl px-4 py-3 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200">
          <div className="flex items-center gap-2 text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>{sinConductorCount}</strong> subtarea{sinConductorCount !== 1 ? 's' : ''} de devolución/retiro de vacío sin conductor responsable asignado.
            </span>
          </div>
          <Button
            size="sm"
            variant={soloSinConductor ? 'default' : 'outline'}
            className="h-8 border-destructive/30 dark:border-red-800"
            onClick={() => { setSoloSinConductor((v) => !v); setPage(1) }}
          >
            {soloSinConductor ? 'Ver todos los servicios' : 'Ver solo estas'}
          </Button>
        </div>
      )}

      {falloGuias && (
        <p className="text-sm text-warning-ink">No se pudo cargar el estado de las guías físicas. Toca «Actualizar» para reintentar.</p>
      )}

      {/* Error */}
      {error && (
        <div className="bg-destructive/10 border border-destructive/20 text-destructive text-sm rounded-lg p-4">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center py-20 text-muted-foreground text-sm gap-2">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Cargando servicios desde Odoo...
        </div>
      )}

      {/* Table */}
      {!loading && !error && (
        <>
          {/* Stage legend */}
          {stages.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 pb-1 text-xs text-muted-foreground">
              {stages.map((s) => (
                <span key={s.id} className="flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${stageDotColor(s.name)}`} />
                  {s.name}
                </span>
              ))}
            </div>
          )}

          <div className="border rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    {puedeEditar && <TableHead className="w-10" />}
                    <TableHead className="w-10" />
                    {puedeEditar && <TableHead className="w-10" />}
                    {puedeEditar && <TableHead className="w-10" />}
                    <TableHead
                      className="whitespace-nowrap font-bold text-xs min-w-[100px] select-none transition-colors"
                      aria-sort={sortKey === 'codigo' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button type="button" onClick={() => handleSort('codigo')} className="inline-flex items-center gap-1 rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Código <SortIcon activo={sortKey === 'codigo'} dir={sortDir} /></button>
                    </TableHead>
                    {visibleColumns.map((c) => (
                      <TableHead
                        key={c.key}
                        className={`whitespace-nowrap font-bold text-xs select-none transition-colors ${c.headClass || ''}`}
                        aria-sort={sortKey === c.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button type="button" onClick={() => handleSort(c.key)} className="inline-flex items-center gap-1 rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{c.label} <SortIcon activo={sortKey === c.key} dir={sortDir} /></button>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginated.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={(puedeEditar ? 4 : 1) + 1 + visibleColumns.length} className="text-center py-12 text-muted-foreground text-sm">
                        No se encontraron servicios con los filtros aplicados
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginated.map((task) => {
                      const code = servicioCodigo(task)
                      return (
                        <TableRow key={task.id} className="hover:bg-muted/30 text-xs">
                          {puedeEditar && (
                          <TableCell className="p-1">
                            <Button aria-label="Editar"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-primary"
                              onClick={() => setEditingTask(task)}
                              title="Editar"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                          )}
                          <TableCell className="p-1">
                            <Link
                              href={`/servicios/trailers/${task.id}`}
                              onClick={() => guardarListaNavegacion(sorted.map((t) => ({ id: t.id, codigo: servicioCodigo(t) })))}
                            >
                              <Button aria-label="Ver detalle"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-primary"
                                title="Ver detalle"
                              >
                                <Info className="h-3.5 w-3.5" />
                              </Button>
                            </Link>
                          </TableCell>
                          {puedeEditar && (<>
                          <TableCell className="p-1">
                            <Button aria-label="Reiniciar servicio (borra las horas marcadas por el conductor)"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-warning-ink"
                              onClick={() => { setResetTask(task); setResetConfirmCode('') }}
                              title="Reiniciar servicio (borra las horas marcadas por el conductor)"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                          <TableCell className="p-1">
                            <Button aria-label="Finalizar servicio directamente (sin pasar por el conductor)"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-success-ink"
                              onClick={() => { setFinalizeTask(task); setFinalizeConfirmCode('') }}
                              title="Finalizar servicio directamente (sin pasar por el conductor)"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                          </>)}
                          <TableCell className="font-medium whitespace-nowrap" title={task.name}>
                            {code}
                            {task.parent_id && (
                              <div className="flex items-center gap-1 text-2xs font-normal text-warning-ink" title={`Subtarea vinculada a ${code}`}>
                                <CornerDownRight className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate max-w-[140px]">{task.name}</span>
                              </div>
                            )}
                          </TableCell>
                          {visibleColumns.map((c) => (
                            <TableCell key={c.key} className={`whitespace-nowrap ${c.cellClass || ''}`}>
                              {c.render(task, ctx)}
                            </TableCell>
                          ))}
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Mostrando {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, sorted.length)} de {sorted.length}
              </span>
              <div className="flex items-center gap-1">
                <Button aria-label="Primera página" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setPage(1)} disabled={page === 1}>«</Button>
                <Button aria-label="Página anterior" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setPage(p => p - 1)} disabled={page === 1}>‹</Button>
                <span className="px-2 font-medium">{page} / {totalPages}</span>
                <Button aria-label="Página siguiente" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setPage(p => p + 1)} disabled={page === totalPages}>›</Button>
                <Button aria-label="Última página" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setPage(totalPages)} disabled={page === totalPages}>»</Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
    </>
  )
}
