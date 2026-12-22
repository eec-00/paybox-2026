'use client'

import { urlArchivo } from '@/lib/archivos'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import {
  ChevronLeft, ChevronRight, ChevronDown, ChevronUp,
  Truck, Clock, Building2, RefreshCw, PackageSearch, AlertTriangle,
  Play, CheckCircle2, SkipForward, ArrowLeft,
  FileText, Download, Loader2, AlertCircle,
  Receipt, Plus, Trash2, Camera, X, MapPin, WifiOff,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import {
  getHitosForTask, detectTipoServicio, tipoServicioLabelFor, type HitoDef,
  MODALIDAD_DEVOLUCION_FIELD, MODALIDAD_MISMO_CONDUCTOR, MODALIDAD_OTRO_CONDUCTOR,
} from '@/lib/servicios/hitos'
import { compressImage } from '@/lib/image/compress'
import { toast } from 'sonner'
import { PernocteCard } from '@/components/conductor/PernocteCard'
import { BotonesFoto } from '@/components/conductor/BotonesFoto'
import {
  encolar, listarCola, sincronizarCola, suscribirCola, esperandoSenal, fallaServidor, ponerUbicacion,
  suscribirRechazos, descartarRechazos,
  type OpCola, type OpHito, type NuevaOp, type AvisoRechazo,
} from '@/lib/servicios/colaHitos'
import { lugarEsperado, MOTIVOS_SALTO, MOTIVOS_SEGUIDA } from '@/lib/servicios/marcas'
import { anotarMarca, debePedirMotivo, motivoDeTanda, segundosDesdeAnterior } from '@/lib/servicios/ritmoMarcas'

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

interface GastoItem {
  id: string
  descripcion: string
  monto: string
  moneda: 'soles' | 'dolares'
  fotos: string[]
}

interface NewGastoForm {
  descripcion: string
  monto: string
  moneda: 'soles' | 'dolares'
  files: File[]
  previews: string[]
  uploading: boolean
}

interface GastoExistente {
  id: string
  descripcion: string
  monto: number
  moneda: 'soles' | 'dolares'
  fotos: string[]
  created_at: string
}

const EMPTY_GASTO: NewGastoForm = {
  descripcion: '',
  monto: '',
  moneda: 'soles',
  files: [],
  previews: [],
  uploading: false,
}

async function uploadGastoFoto(original: File): Promise<string> {
  const supabase = createClient()
  const file = await compressImage(original)
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const path = `gastos-conductor/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
  const { error } = await supabase.storage.from('comprobantes').upload(path, file, {
    contentType: file.type,
    upsert: false,
  })
  if (error) throw error
  const { data } = supabase.storage.from('comprobantes').getPublicUrl(path)
  return data.publicUrl
}

interface ServicioTask {
  id: number
  name: string
  stage_id: [number, string] | false
  partner_id: [number, string] | false
  x_studio_fecha_de_la_programacin?: string
  x_studio_hora_de_cita?: number | false
  x_studio_placa?: [number, string] | false
  x_studio_placa_carreta?: [number, string] | false
  x_studio_referenciabooking?: string | false
  x_studio_nmero_de_contenedor?: string | false
  x_studio_agencia?: [number, string] | false
  x_studio_almacen_de_retiro?: [number, string] | false
  x_studio_almacen_de_destino?: [number, string] | false
  x_studio_almacen_de_devolucion?: [number, string] | false
  x_studio_es_importacion?: boolean
  x_studio_es_import?: boolean
  x_studio_es_export?: boolean
  x_studio_es_despacho?: boolean
  x_studio_es_itk?: boolean
  x_studio_es_isotanque_lleno?: boolean
  x_studio_es_isotanque_vacio?: boolean
  x_studio_es_tarea_de_devolucion_de_vacio?: boolean
  x_studio_modalidad_de_devolucion?: string | false
  x_studio_es_tarea_de_retiro_de_vacio?: boolean
  x_studio_modalidad_de_retiro?: string | false
  // Presente cuando la tarea es una subtarea (ej. "Devolución de vacío"
  // vinculada a un servicio principal que terminó antes de lo previsto)
  parent_id?: [number, string] | false
  // Campos de hitos por tipo de servicio (ver lib/servicios/hitos.ts) — dinámicos
  [key: string]: unknown
}

interface Stats {
  total: number
  porEtapa: Record<string, number>
  clientes: string[]
  subtotal: number
  subPorEtapa: Record<string, number>
}

type PendingConfirm = { taskId: number; stepIndex: number; action: 'start' | 'mark' }

function getMonthStr(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}
function parseMonth(str: string): Date {
  const [y, m] = str.split('-').map(Number)
  return new Date(y, m - 1, 1)
}
function formatMonthLabel(str: string) {
  const [y, m] = str.split('-').map(Number)
  return `${MESES[m - 1]} ${y}`
}
function asOdooFloat(now: Date): number {
  return now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600
}

type GeoLocation = { lat: number; lng: number; accuracy: number }

function getLocation(): Promise<GeoLocation | null> {
  return new Promise(resolve => {
    if (!navigator.geolocation) { resolve(null); return }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 0, enableHighAccuracy: true }
    )
  })
}
function formatTime(val: string | number | false | undefined): string {
  if (val === null || val === undefined || val === false || val === '' || val === 'false') return '—'
  const num = Number(val)
  if (!isNaN(num) && !String(val).includes(':')) {
    const h = Math.floor(num)
    const m = Math.round((num - h) * 60)
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  const match = String(val).match(/(\d{2}:\d{2})/)
  return match ? match[1] : String(val)
}
function formatDate(val: string | false | undefined): string {
  if (!val || val === 'false') return '—'
  // x_studio_fecha_de_la_programacin es un campo "date" puro en Odoo
  // ("YYYY-MM-DD", sin hora). `new Date("2026-09-07")` lo interpreta como
  // medianoche UTC, y toLocaleDateString sin timeZone lo muestra en la hora
  // local del navegador — en Perú (UTC-5) eso corre el día 07 al 06. Se
  // ancla explícitamente a UTC en el parseo y en el formateo para que
  // siempre muestre la fecha tal cual la manda Odoo.
  const d = new Date(`${String(val)}T00:00:00Z`)
  if (isNaN(d.getTime())) return String(val)
  return d.toLocaleDateString('es-PE', { day: '2-digit', month: 'short', timeZone: 'UTC' })
}
function getStageStyle(stage: string) {
  const lower = stage.toLowerCase()
  if (lower.includes('hecho') || lower.includes('complet') || lower.includes('finaliz'))
    return { badge: 'bg-emerald-50 text-emerald-700 border border-emerald-200', dot: 'bg-emerald-500' }
  if (lower.includes('proceso') || lower.includes('progress') || lower.includes('en curso'))
    return { badge: 'bg-blue-50 text-blue-700 border border-blue-200', dot: 'bg-blue-500' }
  if (lower.includes('cancel'))
    return { badge: 'bg-red-50 text-red-700 border border-red-200', dot: 'bg-red-500' }
  if (lower.includes('factura'))
    return { badge: 'bg-indigo-50 text-indigo-700 border border-indigo-200', dot: 'bg-indigo-500' }
  if (lower.includes('nueva') || lower.includes('solicitud'))
    return { badge: 'bg-sky-50 text-sky-700 border border-sky-200', dot: 'bg-sky-500' }
  if (lower.includes('devolu') || lower.includes('cierre') || lower.includes('pendiente'))
    return { badge: 'bg-amber-50 text-amber-700 border border-amber-200', dot: 'bg-amber-500' }
  return { badge: 'bg-gray-100 text-gray-600 border border-gray-200', dot: 'bg-gray-400' }
}
function extractName(val: unknown): string {
  if (!val || val === false) return '—'
  if (Array.isArray(val)) return String((val as [number, string])[1] || '') || '—'
  return String(val) || '—'
}
function extractPlaca(val: unknown): string {
  const name = extractName(val)
  if (name === '—') return '—'
  return name.split('/').pop()?.trim() || name
}
function getContainer(task: ServicioTask): string {
  return task.x_studio_nmero_de_contenedor || '—'
}
function getTracto(task: ServicioTask): string {
  return extractPlaca(task.x_studio_placa)
}
function getAlmacenRetiro(task: ServicioTask): string {
  return extractName(task.x_studio_almacen_de_retiro)
}
function getAlmacenDestino(task: ServicioTask): string {
  return extractName(task.x_studio_almacen_de_destino)
}
function getAlmacenDevolucion(task: ServicioTask): string {
  return extractName(task.x_studio_almacen_de_devolucion)
}

/** Almacenes a donde tiene que ir el conductor. En importación se agrega el
 * almacén/depósito de devolución del vacío; en la subtarea "Devolución de
 * vacío" ese es su destino real, así que va primero y destacado (retiro y
 * destino ahí suelen venir vacíos porque la subtarea sale de una plantilla). */
function AlmacenesInfo({ task }: { task: ServicioTask }) {
  const tipo = detectTipoServicio(task)
  const retiro = getAlmacenRetiro(task)
  const destino = getAlmacenDestino(task)
  const devolucion = getAlmacenDevolucion(task)
  const esSubtareaDevolucion = tipo === 'devolucion_vacio'
  const row = (label: string, value: string, destacado = false) => (
    <p>
      <span className={destacado ? 'text-[#f5a623] font-semibold' : 'text-gray-400'}>{label}: </span>
      <span className="font-semibold text-[#1a2332]">{value}</span>
    </p>
  )
  return (
    <div className="flex items-start gap-3 bg-white rounded-xl px-3.5 py-2.5 border border-gray-100">
      <Building2 className="h-4 w-4 text-[#f5a623] shrink-0 mt-0.5" />
      <div className="text-xs space-y-1">
        {esSubtareaDevolucion ? (
          <>
            {row('Devolver en', devolucion === '—' ? 'Por definir — consulta con tu coordinador' : devolucion, true)}
            {retiro !== '—' && row('Retiro', retiro)}
            {destino !== '—' && row('Destino', destino)}
          </>
        ) : (
          <>
            {row('Retiro', retiro)}
            {row('Destino', destino)}
            {tipo === 'importacion' && row('Devolución', devolucion === '—' ? 'Por definir' : devolucion)}
          </>
        )}
      </div>
    </div>
  )
}

function getSteps(task: ServicioTask): HitoDef[] {
  return getHitosForTask(task)
}
function getParentLabel(task: ServicioTask): string | null {
  return Array.isArray(task.parent_id) ? task.parent_id[1] : null
}
function getTiempos(task: ServicioTask) {
  return getSteps(task).map(h => ({
    label: h.label,
    field: h.field,
    value: formatTime(task[h.field] as string | number | false | undefined),
  }))
}

/** Lo marcado en el celular que todavía no llegó al servidor se superpone a
 * lo que devuelve Odoo, para que la hora no "desaparezca" al refrescar. */
function aplicarCola(tasks: ServicioTask[], cola: OpCola[]): ServicioTask[] {
  const cambios = new Map<number, Record<string, unknown>>()
  for (const op of cola) {
    const c = cambios.get(op.taskId) ?? {}
    if (op.kind === 'hito' && !op.salto) c[op.field] = op.valor
    else if (op.kind === 'campos') Object.assign(c, op.fields)
    else continue
    cambios.set(op.taskId, c)
  }
  if (cambios.size === 0) return tasks
  return tasks.map(t => (cambios.has(t.id) ? { ...t, ...cambios.get(t.id) } : t))
}

/** Paso en que quedó cada servicio según la cola pendiente. */
function pasosDeCola(tasks: ServicioTask[], cola: OpCola[]): Record<number, number> {
  const pasos: Record<number, number> = {}
  for (const op of cola) {
    let step: number | null = null
    if (op.kind === 'progreso') step = op.step
    else if (op.kind === 'completado') {
      const t = tasks.find(x => x.id === op.taskId)
      step = t ? getSteps(t).length : 99
    }
    if (step !== null && (pasos[op.taskId] ?? -1) < step) pasos[op.taskId] = step
  }
  return pasos
}

const TEXTO_SIN_SENAL = '(Sin señal, se subirá al tener internet)'
const TEXTO_FALLA_SERVIDOR = '(Guardada en el celular, reintentando subirla)'

/** Servicio que el conductor dejó en curso en otro mes (lo manda el servidor). */
type EnCursoFuera = { id: number; name: string; fecha: string | null; step: number }

/** Lo que devuelve una carga de servicios, para decidir sin esperar al render. */
type Snapshot = { tasks: ServicioTask[]; pasos: Record<number, number>; fuera: EnCursoFuera[]; cola: OpCola[] }

/** ¿Hay OTRO servicio en curso (en este mes, en otro mes, o iniciado sin señal)?
 * Un conductor nunca debe tener dos servicios en curso a la vez. */
function otroEnCurso(taskId: number, snap: Snapshot): { id: number; nombre: string } | null {
  for (const t of snap.tasks) {
    if (t.id === taskId) continue
    const step = snap.pasos[t.id] ?? -1
    if (step >= 0 && step < getSteps(t).length) return { id: t.id, nombre: t.name }
  }
  // Terminado en el celular pero aún sin subir: el servidor todavía lo cree
  // en curso, pero ya no cuenta
  const cerrados = new Set(snap.cola.filter(o => o.kind === 'completado').map(o => o.taskId))
  const f = snap.fuera.find(e => e.id !== taskId && !cerrados.has(e.id))
  if (f) return { id: f.id, nombre: f.name }
  // Iniciado sin señal desde otro mes: está en la cola pero no en la lista
  const enLista = new Set(snap.tasks.map(t => t.id))
  const op = snap.cola.find(o => o.kind === 'progreso' && o.taskId !== taskId && !enLista.has(o.taskId) && !cerrados.has(o.taskId))
  return op ? { id: op.taskId, nombre: `servicio #${op.taskId}` } : null
}

function codigoServicio(nombre: string): string {
  return nombre.includes(' - ') ? nombre.split(' - ')[0] : nombre
}

// ─── Guias Section ───────────────────────────────────────────────────────────

interface OdooAttachment {
  id: number | string
  name: string
  mimetype: string
  file_size: number
  fieldName?: string
  hasData: boolean
}

function GuiasSection({ taskId }: { taskId: number }) {
  const [attachments, setAttachments] = useState<OdooAttachment[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<number | string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/conductor/servicios/${taskId}/attachments`)
      .then(r => r.json())
      .then(data => {
        if (cancelled) return
        if (data.error) setError(data.error)
        else setAttachments(data.attachments || [])
      })
      .catch(e => { if (!cancelled) setError(e.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [taskId])

  const handleOpen = async (att: OdooAttachment) => {
    if (!att.hasData) return
    setDownloading(att.id)
    try {
      const res = await fetch(`/api/conductor/servicios/${taskId}/attachments/${att.id}`)
      if (!res.ok) throw new Error('Error al obtener archivo')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank')
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch {
      alert('No se pudo abrir el archivo')
    } finally {
      setDownloading(null)
    }
  }

  const handleDownload = async (att: OdooAttachment) => {
    if (!att.hasData) return
    setDownloading(att.id)
    try {
      const res = await fetch(`/api/conductor/servicios/${taskId}/attachments/${att.id}`)
      if (!res.ok) throw new Error('Error al descargar archivo')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = att.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch {
      alert('No se pudo descargar el archivo')
    } finally {
      setDownloading(null)
    }
  }

  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-gray-100 px-3.5 py-3 flex items-center gap-2">
        <Loader2 className="h-3.5 w-3.5 text-gray-300 animate-spin shrink-0" />
        <span className="text-xs text-gray-400">Cargando documentos...</span>
      </div>
    )
  }

  if (error || !attachments || attachments.length === 0) return null

  return (
    <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-gray-100">
        <FileText className="h-3.5 w-3.5 text-[#f5a623]" />
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Documentos adjuntos</span>
      </div>
      <div className="divide-y divide-gray-50">
        {attachments.map(att => {
          const isPdf = att.mimetype === 'application/pdf'
          const isImage = att.mimetype.startsWith('image/')
          const isLoading = downloading === att.id
          // Strip extension from name for label, show it separately
          const label = att.name.replace(/\.[^.]+$/, '')
          const ext = att.name.match(/\.[^.]+$/)?.[0]?.toUpperCase().replace('.', '') || ''
          return (
            <div key={String(att.id)} className={`flex items-center gap-3 px-3.5 py-2.5 ${!att.hasData ? 'opacity-50' : ''}`}>
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${!att.hasData ? 'bg-gray-50' : isPdf ? 'bg-red-50' : isImage ? 'bg-blue-50' : 'bg-gray-50'}`}>
                <FileText className={`h-3.5 w-3.5 ${!att.hasData ? 'text-gray-300' : isPdf ? 'text-red-500' : isImage ? 'text-blue-500' : 'text-gray-400'}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-xs font-semibold truncate ${att.hasData ? 'text-[#1a2332]' : 'text-gray-400'}`}>{label}</p>
                <p className="text-[10px] text-gray-400">
                  {att.hasData
                    ? att.file_size > 0 ? `${ext} · ${(att.file_size / 1024).toFixed(0)} KB` : ext
                    : 'Sin archivo'
                  }
                </p>
              </div>
              {att.hasData && (
                <div className="flex gap-1.5 shrink-0">
                  <button
                    onClick={() => handleOpen(att)}
                    disabled={isLoading}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#f5a623] text-white text-[10px] font-bold disabled:opacity-50 active:scale-95 transition-transform"
                  >
                    {isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                    Ver
                  </button>
                  <button
                    onClick={() => handleDownload(att)}
                    disabled={isLoading}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 text-gray-500 text-[10px] font-bold disabled:opacity-50 active:scale-95 transition-transform"
                  >
                    <Download className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Main component ──────────────────────────────────────────────────────────

export default function ConductorServiciosPage() {
  const [currentMonth, setCurrentMonth] = useState(() => getMonthStr(new Date()))
  const [tasks, setTasks] = useState<ServicioTask[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [serviceSteps, setServiceSteps] = useState<Record<number, number>>({})
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null)
  const [saving, setSaving] = useState(false)
  const [activeServiceId, setActiveServiceId] = useState<number | null>(null)

  // Gastos flow
  const [gastosForTaskId, setGastosForTaskId] = useState<number | null>(null)
  const [gastosItems, setGastosItems] = useState<GastoItem[]>([])
  const [gastosSubmitting, setGastosSubmitting] = useState(false)
  const [addingGasto, setAddingGasto] = useState(false)
  const [newGasto, setNewGasto] = useState<NewGastoForm>(EMPTY_GASTO)
  const [servicioGastosMap, setServicioGastosMap] = useState<Record<number, GastoExistente[]>>({})
  const [loadingGastosMap, setLoadingGastosMap] = useState<Record<number, boolean>>({})

  const [enCursoFueraServidor, setEnCursoFuera] = useState<EnCursoFuera[]>([])

  const fetchServicios = useCallback(async (month: string, silent = false): Promise<Snapshot | null> => {
    if (!silent) {
      setLoading(true)
      setError(null)
    }
    try {
      const res = await fetch(`/api/conductor/servicios?month=${month}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al cargar servicios')
      const cola = await listarCola()
      const loadedTasks = aplicarCola((data.tasks || []) as ServicioTask[], cola)
      setTasks(loadedTasks)
      setStats(data.stats || null)
      const fuera = (data.enCursoFuera ?? []) as EnCursoFuera[]
      setEnCursoFuera(fuera)
      // Init step state from DB (progreso + completados) y de lo que sigue
      // en la cola del celular sin subir
      setServiceSteps(prev => {
        const next = { ...prev }
        for (const [id, step] of Object.entries(pasosDeCola(loadedTasks, cola))) {
          const numId = Number(id)
          if ((next[numId] ?? -1) < step) next[numId] = step
        }
        for (const [id, step] of Object.entries(data.servicioProgreso ?? {})) {
          const numId = Number(id)
          if ((prev[numId] ?? -1) < (step as number)) next[numId] = step as number
        }
        for (const id of (data.completedServiceIds ?? []) as number[]) {
          const t = loadedTasks.find(x => x.id === id)
          next[id] = t ? getSteps(t).length : 99
        }
        return next
      })
      const pasos: Record<number, number> = { ...(data.servicioProgreso ?? {}) }
      for (const [id, step] of Object.entries(pasosDeCola(loadedTasks, cola))) {
        if ((pasos[Number(id)] ?? -1) < step) pasos[Number(id)] = step
      }
      for (const id of (data.completedServiceIds ?? []) as number[]) {
        const t = loadedTasks.find(x => x.id === id)
        pasos[id] = t ? getSteps(t).length : 99
      }
      return { tasks: loadedTasks, pasos, fuera, cola }
    } catch (e: any) {
      if (!silent) setError(e.message)
      return null
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  const [locationBlockedFor, setLocationBlockedFor] = useState<{ taskId: number } | null>(null)
  const [locationPermState, setLocationPermState] = useState<'checking' | 'prompt' | 'denied' | null>(null)
  const permStatusRef = useRef<PermissionStatus | null>(null)

  const [conductorUserId, setConductorUserId] = useState<string | null>(null)

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => {
      if (data.user) setConductorUserId(data.user.id)
    })
  }, [])

  useEffect(() => { fetchServicios(currentMonth) }, [currentMonth, fetchServicios])

  // Id del conductor sin depender de que el getUser() del montaje ya haya
  // respondido (con mala señal podía quedar en null y el avance no se guardaba).
  const getConductorId = useCallback(async (): Promise<string | null> => {
    if (conductorUserId) return conductorUserId
    const { data } = await createClient().auth.getSession()
    const id = data.session?.user.id ?? null
    if (id) setConductorUserId(id)
    return id
  }, [conductorUserId])

  // Todo lo que el conductor marca (hora, ubicación, fotos, avance,
  // modalidad, finalizar) pasa por la cola del celular (lib/servicios/
  // colaHitos.ts): se guarda primero en el teléfono y se sube en orden, con
  // reintentos, apenas hay señal — aunque cierre la app entre medio.
  const [cola, setCola] = useState<OpCola[]>([])
  const [online, setOnline] = useState(true)
  useEffect(() => suscribirCola(setCola), [])

  const currentMonthRef = useRef(currentMonth)
  currentMonthRef.current = currentMonth

  const sincronizar = useCallback(async () => {
    const r = await sincronizarCola()
    // Se trae lo que quedó en Odoo (etapa "En Cliente", "Finalizado", etc.)
    if (r.procesadas > 0) fetchServicios(currentMonthRef.current, true)
  }, [fetchServicios])

  // Las operaciones se encolan en el mismo orden en que se piden
  const encolarRef = useRef<Promise<unknown>>(Promise.resolve())
  const encolarYSubir = useCallback((crear: (conductorId: string) => NuevaOp): Promise<OpCola | null> => {
    const p = encolarRef.current.then(async () => {
      const id = await getConductorId()
      if (!id) return null
      return encolar(crear(id))
    })
    encolarRef.current = p.catch(() => {})
    return p.then(op => { sincronizar(); return op })
  }, [getConductorId, sincronizar])

  useEffect(() => {
    setOnline(navigator.onLine)
    const alConectar = () => { setOnline(true); sincronizar() }
    const alDesconectar = () => setOnline(false)
    window.addEventListener('online', alConectar)
    window.addEventListener('offline', alDesconectar)
    sincronizar()
    return () => {
      window.removeEventListener('online', alConectar)
      window.removeEventListener('offline', alDesconectar)
    }
  }, [sincronizar])

  // navigator.onLine no siempre avisa (ej. hay "señal" pero no datos): con
  // algo pendiente se reintenta cada 20 s
  const hayPendientes = cola.length > 0
  useEffect(() => {
    if (!hayPendientes) return
    const t = setInterval(() => { sincronizar() }, 20000)
    return () => clearInterval(t)
  }, [hayPendientes, sincronizar])

  // Los de otro mes que ya se terminaron en el celular (falta subirlo) no cuentan
  const enCursoFuera = useMemo(() => {
    const cerrados = new Set(cola.filter(o => o.kind === 'completado').map(o => o.taskId))
    return enCursoFueraServidor.filter(e => !cerrados.has(e.id))
  }, [enCursoFueraServidor, cola])

  /** Por servicio: qué hitos siguen sin subirse, y el texto que lo explica. */
  const sinSubirPorTarea = useMemo(() => {
    const m = new Map<number, Map<string, string>>()
    for (const op of cola) {
      if (op.kind !== 'hito' || op.salto || !esperandoSenal(op, online)) continue
      const campos = m.get(op.taskId) ?? new Map<string, string>()
      campos.set(op.field, fallaServidor(op, online) ? TEXTO_FALLA_SERVIDOR : TEXTO_SIN_SENAL)
      m.set(op.taskId, campos)
    }
    return m
  }, [cola, online])

  // Marcas que el servidor no aceptó (ej. el servicio pasó a otro conductor)
  const [rechazos, setRechazos] = useState<AvisoRechazo[]>([])
  useEffect(() => suscribirRechazos(setRechazos), [])
  const misRechazos = rechazos.filter(r => r.conductorId === conductorUserId)

  // Al volver a la app (desbloquear el celular, cambiar de pestaña) se
  // refresca en silencio: si el avance se marcó desde otro dispositivo o
  // pestaña, esta no se queda mostrando un hito viejo.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        sincronizar()
        fetchServicios(currentMonth, true)
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [currentMonth, fetchServicios, sincronizar])

  useEffect(() => {
    if (activeServiceId === null) return
    const t = tasks.find(x => x.id === activeServiceId)
    if (!t) return
    const step = serviceSteps[activeServiceId] ?? -1
    if (step >= getSteps(t).length && servicioGastosMap[activeServiceId] === undefined) {
      fetchGastosForService(activeServiceId)
    }
  }, [activeServiceId, serviceSteps, tasks])

  // "Continuar" de un servicio en curso de otro mes: se va a ese mes y se abre
  // apenas carga
  const [abrirAlCargar, setAbrirAlCargar] = useState<number | null>(null)
  const irAServicioFuera = (e: EnCursoFuera) => {
    const mes = e.fecha?.slice(0, 7)
    if (!mes) return
    setAbrirAlCargar(e.id)
    if (mes !== currentMonth) setCurrentMonth(mes)
  }
  useEffect(() => {
    if (abrirAlCargar === null || loading) return
    if (tasks.some(t => t.id === abrirAlCargar)) {
      setActiveServiceId(abrirAlCargar)
      setAbrirAlCargar(null)
    }
  }, [abrirAlCargar, tasks, loading])

  const prevMonth = () => {
    const d = parseMonth(currentMonth)
    d.setMonth(d.getMonth() - 1)
    setCurrentMonth(getMonthStr(d))
  }
  const nextMonth = () => {
    const d = parseMonth(currentMonth)
    d.setMonth(d.getMonth() + 1)
    setCurrentMonth(getMonthStr(d))
  }
  const toggleExpand = (id: number) => {
    setExpanded(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const attachPermissionWatcher = useCallback((taskId: number, status: PermissionStatus) => {
    permStatusRef.current = status
    status.onchange = () => {
      if (status.state === 'granted') {
        permStatusRef.current = null
        setLocationBlockedFor(null)
        setLocationPermState(null)
        setPendingConfirm({ taskId, stepIndex: 0, action: 'start' })
      } else {
        setLocationPermState(status.state === 'denied' ? 'denied' : 'prompt')
      }
    }
  }, [])

  // Clean up watcher when modal closes
  useEffect(() => {
    if (!locationBlockedFor && permStatusRef.current) {
      permStatusRef.current.onchange = null
      permStatusRef.current = null
    }
  }, [locationBlockedFor])

  // Estado más reciente para revisar sin depender del render
  const snapshotLocalRef = useRef<Snapshot>({ tasks: [], pasos: {}, fuera: [], cola: [] })
  snapshotLocalRef.current = { tasks, pasos: serviceSteps, fuera: enCursoFuera, cola }

  /** Antes de iniciar se vuelve a preguntar al servidor (puede haber iniciado
   * otro servicio desde otro celular o pestaña). Sin señal se decide con lo
   * que ya se tiene en el celular. */
  const revisarOtroEnCurso = useCallback(async (taskId: number) => {
    const local = otroEnCurso(taskId, snapshotLocalRef.current)
    if (local) return local
    const fresco = await Promise.race([
      fetchServicios(currentMonthRef.current, true),
      new Promise<null>(r => setTimeout(() => r(null), 6000)),
    ])
    return fresco ? otroEnCurso(taskId, fresco) : null
  }, [fetchServicios])

  const handleStartWithLocationCheck = useCallback(async (taskId: number) => {
    const otro = await revisarOtroEnCurso(taskId)
    if (otro) {
      toast.error(`Ya tienes un servicio en curso (${codigoServicio(otro.nombre)}). Termínalo antes de iniciar otro.`)
      return
    }
    if (!navigator.geolocation) {
      setLocationBlockedFor({ taskId })
      setLocationPermState('denied')
      return
    }
    if ('permissions' in navigator) {
      const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
      if (perm.state === 'granted') {
        setPendingConfirm({ taskId, stepIndex: 0, action: 'start' })
        return
      }
      setLocationBlockedFor({ taskId })
      setLocationPermState(perm.state === 'denied' ? 'denied' : 'prompt')
      attachPermissionWatcher(taskId, perm)
      return
    }
    // No Permissions API (Firefox) — show modal, try on click
    setLocationBlockedFor({ taskId })
    setLocationPermState('prompt')
  }, [attachPermissionWatcher, revisarOtroEnCurso])

  const handleRequestLocation = useCallback(async () => {
    if (!locationBlockedFor) return
    setLocationPermState('checking')
    const taskId = locationBlockedFor.taskId

    // Re-check actual permission state first (user may have changed it in browser settings)
    if ('permissions' in navigator) {
      try {
        const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
        if (perm.state === 'granted') {
          setLocationBlockedFor(null)
          setLocationPermState(null)
          setPendingConfirm({ taskId, stepIndex: 0, action: 'start' })
          return
        }
        if (perm.state === 'denied') {
          // Re-attach watcher in case previous one was lost
          attachPermissionWatcher(taskId, perm)
          setLocationPermState('denied')
          return
        }
        // 'prompt' — fall through to native dialog
      } catch {}
    }

    navigator.geolocation.getCurrentPosition(
      () => {
        setLocationBlockedFor(null)
        setLocationPermState(null)
        setPendingConfirm({ taskId, stepIndex: 0, action: 'start' })
      },
      (err) => {
        setLocationPermState(err.code === err.PERMISSION_DENIED ? 'denied' : 'prompt')
      },
      { timeout: 15000, enableHighAccuracy: true }
    )
  }, [locationBlockedFor, attachPermissionWatcher])

  // Advance step + persist progreso/completados + finalize Odoo stage if last step
  const advanceStep = (task: ServicioTask, stepIndex: number) => {
    const taskId = task.id
    const nextStep = stepIndex + 1
    const stepsArr = getSteps(task)
    const stepsLen = stepsArr.length
    setServiceSteps(prev => ({ ...prev, [taskId]: nextStep }))

    if (nextStep >= stepsLen) {
      const codigo = task.name.includes(' - ') ? task.name.split(' - ')[0] : task.name
      encolarYSubir(conductorId => ({ kind: 'completado', taskId, conductorId, codigo, hecho: {} }))
      // Acabada en PayBox ⇒ "Servicio Finalizado" en Odoo, siempre — también
      // cuando la devolución quedó en manos de otro conductor (cola de
      // cochera): esa devolución sigue abierta en su propia subtarea.
      encolarYSubir(conductorId => ({ kind: 'finalizar', taskId, conductorId }))
    } else {
      encolarYSubir(conductorId => ({ kind: 'progreso', taskId, conductorId, step: nextStep }))
    }
  }

  // Guarda la hora y las fotos del hito en el celular AL TOQUE (antes de
  // esperar al GPS) y avanza al siguiente paso; la subida a Odoo/Supabase la
  // hace la cola (ahora mismo si hay señal, o cuando vuelva). Así, aunque el
  // conductor bloquee o cierre el celular apenas marca, la hora no se pierde.
  const performMarkStep = async (task: ServicioTask, stepIndex: number, hito: HitoDef, files: File[], motivoDado?: string) => {
    const taskId = task.id
    setSaving(true)
    let op: OpCola | null = null
    try {
      // La hora es la del momento en que marca, no la de cuando se suba
      const ahora = new Date()
      const valor = asOdooFloat(ahora)
      const marcadoEn = ahora.toISOString()
      const segundos = segundosDesdeAnterior(taskId, ahora.getTime())
      const motivo = motivoDado ?? motivoDeTanda(taskId, ahora.getTime())
      const fotos = await Promise.all(files.map(f => compressImage(f).catch(() => f)))

      op = await encolarYSubir(conductorId => ({
        kind: 'hito',
        taskId,
        conductorId,
        stepIndex,
        hitoKey: hito.key,
        hitoLabel: hito.label,
        field: hito.field,
        tipoServicio: detectTipoServicio(task),
        valor,
        marcadoEn,
        ubicacion: null,
        ubicacionPendienteHasta: new Date(Date.now() + 12000).toISOString(),
        ubicacionId: '',
        fotos,
        fotoIds: [],
        codigo: codigoServicio(task.name),
        motivo,
        lugarEsperado: lugarEsperado(task, hito.key),
        segundosDesdeAnterior: segundos,
        hecho: {},
      } satisfies Omit<OpHito, 'id' | 'creadoEn' | 'orden' | 'intentos'>))
      if (!op) throw new Error('Sin sesión')
      anotarMarca(taskId, motivo, ahora.getTime())

      setTasks(prev => prev.map(t => (t.id === taskId ? { ...t, [hito.field]: valor } : t)))
    } finally {
      setSaving(false)
    }
    advanceStepOrAskModalidad(task, stepIndex, hito)

    // El GPS funciona sin internet; cuando responde se completa la marca
    const guardada = op
    getLocation()
      .then(ubicacion => ponerUbicacion(guardada, ubicacion))
      .finally(() => { sincronizar() })
  }

  // «Saltar»: no escribe hora en Odoo, pero queda registrado con su motivo
  const performSkipStep = async (task: ServicioTask, stepIndex: number, hito: HitoDef, motivo: string) => {
    const ahora = new Date()
    setSaving(true)
    try {
      const op = await encolarYSubir(conductorId => ({
        kind: 'hito',
        salto: true,
        taskId: task.id,
        conductorId,
        stepIndex,
        hitoKey: hito.key,
        hitoLabel: hito.label,
        field: hito.field,
        tipoServicio: detectTipoServicio(task),
        valor: 0,
        marcadoEn: ahora.toISOString(),
        ubicacion: null,
        ubicacionId: '',
        fotos: [],
        fotoIds: [],
        codigo: codigoServicio(task.name),
        motivo,
        hecho: {},
      } satisfies Omit<OpHito, 'id' | 'creadoEn' | 'orden' | 'intentos'>))
      if (!op) throw new Error('Sin sesión')
    } finally {
      setSaving(false)
    }
    advanceStepOrAskModalidad(task, stepIndex, hito)
  }

  // ── Motivo: al saltar, o al marcar muy seguido ────────────────────────────
  // Elegir el motivo vale como confirmación, así no se agrega un toque más.
  const [motivoFor, setMotivoFor] = useState<{ taskId: number; stepIndex: number; action: 'mark' | 'photo' | 'skip' } | null>(null)

  const handleMarcar = (task: ServicioTask, stepIndex: number, hito: HitoDef) => {
    const conFoto = hito.foto !== 'no'
    if (debePedirMotivo(task.id, hito.key)) setMotivoFor({ taskId: task.id, stepIndex, action: conFoto ? 'photo' : 'mark' })
    else if (conFoto) handleOpenPhotoStep(task.id, stepIndex)
    else setPendingConfirm({ taskId: task.id, stepIndex, action: 'mark' })
  }

  const handleElegirMotivo = async (motivo: string) => {
    if (!motivoFor || saving) return
    const { taskId, stepIndex, action } = motivoFor
    const task = tasks.find(t => t.id === taskId)
    const hito = task ? getSteps(task)[stepIndex] : undefined
    setMotivoFor(null)
    if (!task || !hito) return
    if (action === 'photo') {
      handleOpenPhotoStep(taskId, stepIndex, motivo)
      return
    }
    try {
      if (action === 'skip') await performSkipStep(task, stepIndex, hito, motivo)
      else await performMarkStep(task, stepIndex, hito, [], motivo)
    } catch {
      alert('No se pudo guardar la marca. Inténtalo de nuevo.')
    }
  }

  // ── Modalidad de devolución (SOLO importación) ────────────────────────────
  // Al terminar "Salida de cliente" en importación se pregunta: "Mismo
  // conductor" mantiene el flujo actual (manejar hasta el almacén/depósito
  // de devolución); "Otro conductor" cambia la cola de hitos a solo dejar el
  // contenedor en la cochera de la empresa — Odoo crea automáticamente la
  // subtarea de devolución para el otro conductor al guardar este campo (ver
  // automatización "Crear subtarea de devolución de vacío"), no hace falta
  // que la app la cree.
  //
  // Exportación NO usa esta pregunta — tiene su propio mecanismo espejo,
  // "modalidad de retiro" (ver MODALIDAD_RETIRO_FIELD en hitos.ts), que
  // afecta la CABECERA del flujo (antes de cargar) en vez de la cola, y que
  // por eso no se pregunta a mitad de ruta: se decide de antemano en Odoo y
  // la app solo la valida al armar los hitos (getHitosForTask).
  //
  // OJO: no se puede usar "¿el campo ya tiene valor?" para decidir si hay que
  // preguntar — Odoo trae x_studio_modalidad_de_devolucion con el valor por
  // defecto "Mismo conductor" desde que se crea la tarea (ir.default), así
  // que el campo nunca está vacío. Pero "Otro conductor" NUNCA es un valor
  // por defecto: solo llega ahí si alguien lo eligió a propósito (el
  // despachador desde Odoo, o el conductor desde la app). Por eso, si ya
  // viene en "Otro conductor" al llegar a "Salida de cliente", ya está
  // decidido — no se vuelve a preguntar y se pasa directo a la cola de
  // cochera. Solo se pregunta cuando el valor todavía es (o sigue siendo)
  // "Mismo conductor", porque ahí no hay forma de distinguir un default sin
  // tocar de una decisión real.
  const [modalidadStepFor, setModalidadStepFor] = useState<{ taskId: number; stepIndex: number } | null>(null)
  const [modalidadSaving, setModalidadSaving] = useState(false)

  const advanceStepOrAskModalidad = (task: ServicioTask, stepIndex: number, hito: HitoDef) => {
    const tipo = detectTipoServicio(task)
    const necesitaModalidad =
      hito.key === 'salida_cliente' &&
      tipo === 'importacion' &&
      task.x_studio_modalidad_de_devolucion !== MODALIDAD_OTRO_CONDUCTOR
    if (necesitaModalidad) {
      setModalidadStepFor({ taskId: task.id, stepIndex })
      return
    }
    advanceStep(task, stepIndex)
  }

  const handleElegirModalidad = async (modalidad: typeof MODALIDAD_MISMO_CONDUCTOR | typeof MODALIDAD_OTRO_CONDUCTOR) => {
    if (!modalidadStepFor || modalidadSaving) return
    const { taskId, stepIndex } = modalidadStepFor
    const task = tasks.find(t => t.id === taskId)
    if (!task) { setModalidadStepFor(null); return }

    setModalidadSaving(true)
    try {
      // Va por la cola: sin señal se sube después (Odoo crea la subtarea de
      // devolución recién cuando le llega). Si algo falla seguimos igual:
      // mejor no trabar al conductor, se puede corregir desde Odoo.
      await encolarYSubir(conductorId => ({
        kind: 'campos', taskId, conductorId, fields: { [MODALIDAD_DEVOLUCION_FIELD]: modalidad },
      }))
    } catch {
    } finally {
      setModalidadSaving(false)
    }

    const updatedTask: ServicioTask = { ...task, x_studio_modalidad_de_devolucion: modalidad }
    setTasks(prev => prev.map(t => (t.id === taskId ? updatedTask : t)))
    setModalidadStepFor(null)
    advanceStep(updatedTask, stepIndex)
  }

  const handleConfirm = async () => {
    if (!pendingConfirm || saving) return
    const { taskId, stepIndex, action } = pendingConfirm

    if (action === 'start') {
      // Última revisión justo al confirmar (pudo cambiar mientras confirmaba)
      const otro = otroEnCurso(taskId, snapshotLocalRef.current)
      if (otro) {
        setPendingConfirm(null)
        toast.error(`Ya tienes un servicio en curso (${codigoServicio(otro.nombre)}). Termínalo antes de iniciar otro.`)
        return
      }
      setServiceSteps(prev => ({ ...prev, [taskId]: 0 }))
      setActiveServiceId(taskId)
      setPendingConfirm(null)
      encolarYSubir(conductorId => ({ kind: 'progreso', taskId, conductorId, step: 0 }))
      return
    }

    const task = tasks.find(t => t.id === taskId)
    const hito = task ? getSteps(task)[stepIndex] : undefined
    setPendingConfirm(null)
    if (!task || !hito) return

    if (action === 'mark') {
      try {
        await performMarkStep(task, stepIndex, hito, [])
      } catch {
        alert('No se pudo guardar la marca. Inténtalo de nuevo.')
      }
    }
  }

  // ── Photo capture for critical hitos ─────────────────────────────────────
  const [photoStepFor, setPhotoStepFor] = useState<{ taskId: number; stepIndex: number; motivo?: string } | null>(null)
  const [photoFiles, setPhotoFiles] = useState<File[]>([])
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([])
  const [photoSubmitting, setPhotoSubmitting] = useState(false)

  const handleOpenPhotoStep = (taskId: number, stepIndex: number, motivo?: string) => {
    setPhotoFiles([])
    setPhotoPreviews([])
    setPhotoStepFor({ taskId, stepIndex, motivo })
  }
  const handleCancelPhotoStep = () => {
    setPhotoStepFor(null)
    setPhotoFiles([])
    setPhotoPreviews([])
  }
  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const remaining = 3 - photoFiles.length
    const toAdd = files.slice(0, remaining)
    const previews = toAdd.map(f => URL.createObjectURL(f))
    setPhotoFiles(prev => [...prev, ...toAdd])
    setPhotoPreviews(prev => [...prev, ...previews])
    e.target.value = ''
  }
  const handleRemovePhotoFile = (idx: number) => {
    setPhotoFiles(prev => prev.filter((_, i) => i !== idx))
    setPhotoPreviews(prev => prev.filter((_, i) => i !== idx))
  }
  const handleConfirmPhotoStep = async (skipPhoto: boolean) => {
    if (!photoStepFor || photoSubmitting) return
    const { taskId, stepIndex, motivo } = photoStepFor
    const task = tasks.find(t => t.id === taskId)
    const hito = task ? getSteps(task)[stepIndex] : undefined
    if (!task || !hito) return
    if (hito.foto === 'si' && !skipPhoto && photoFiles.length === 0) return

    setPhotoSubmitting(true)
    try {
      await performMarkStep(task, stepIndex, hito, skipPhoto ? [] : photoFiles, motivo)
    } catch {
      alert('No se pudo guardar la marca. Inténtalo de nuevo.')
    } finally {
      setPhotoSubmitting(false)
      setPhotoStepFor(null)
      setPhotoFiles([])
      setPhotoPreviews([])
    }
  }

  const fetchGastosForService = async (taskId: number) => {
    setLoadingGastosMap(prev => ({ ...prev, [taskId]: true }))
    try {
      const supabase = createClient()
      const { data } = await supabase
        .from('gastos_conductor')
        .select('id, descripcion, monto, moneda, fotos, created_at')
        .eq('servicio_id', taskId)
        .order('created_at', { ascending: true })
      if (data) setServicioGastosMap(prev => ({ ...prev, [taskId]: data }))
    } finally {
      setLoadingGastosMap(prev => ({ ...prev, [taskId]: false }))
    }
  }

  const handleAgregarGastos = (taskId: number) => {
    setGastosItems([])
    setAddingGasto(false)
    setNewGasto(EMPTY_GASTO)
    setGastosForTaskId(taskId)
    setActiveServiceId(null)
  }

  const handleGastoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const remaining = 2 - newGasto.files.length
    const toAdd = files.slice(0, remaining)
    const previews = toAdd.map(f => URL.createObjectURL(f))
    setNewGasto(prev => ({
      ...prev,
      files: [...prev.files, ...toAdd],
      previews: [...prev.previews, ...previews],
    }))
    e.target.value = ''
  }

  const handleRemoveGastoFile = (idx: number) => {
    setNewGasto(prev => ({
      ...prev,
      files: prev.files.filter((_, i) => i !== idx),
      previews: prev.previews.filter((_, i) => i !== idx),
    }))
  }

  const handleAddGasto = async () => {
    if (!newGasto.descripcion.trim() || !newGasto.monto) return
    setNewGasto(prev => ({ ...prev, uploading: true }))
    try {
      const uploadedUrls: string[] = []
      for (const file of newGasto.files) {
        const url = await uploadGastoFoto(file)
        uploadedUrls.push(url)
      }
      setGastosItems(prev => [...prev, {
        id: crypto.randomUUID(),
        descripcion: newGasto.descripcion.trim(),
        monto: newGasto.monto,
        moneda: newGasto.moneda,
        fotos: uploadedUrls,
      }])
      setNewGasto(EMPTY_GASTO)
      setAddingGasto(false)
    } catch {
      alert('Error al subir las fotos. Inténtalo de nuevo.')
    } finally {
      setNewGasto(prev => ({ ...prev, uploading: false }))
    }
  }

  const handleRemoveGastoItem = (id: string) => {
    setGastosItems(prev => prev.filter(g => g.id !== id))
  }

  const handleSubmitGastos = async () => {
    if (!gastosForTaskId || gastosSubmitting) return
    const task = tasks.find(t => t.id === gastosForTaskId)
    if (!task) return
    if (gastosItems.length === 0) {
      const tid = gastosForTaskId
      setGastosForTaskId(null)
      setActiveServiceId(tid)
      return
    }
    setGastosSubmitting(true)
    // Los que fallan se quedan en la lista para reintentar; los guardados no,
    // o se registrarían dos veces.
    const fallidos: typeof gastosItems = []
    let ultimoError = ''
    try {
      for (const item of gastosItems) {
        try {
          const res = await fetch('/api/conductor/gastos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: item.id,
              servicioId: gastosForTaskId,
              descripcion: item.descripcion,
              monto: item.monto,
              moneda: item.moneda,
              fotos: item.fotos,
            }),
          })
          if (!res.ok) {
            const data = await res.json().catch(() => null)
            throw new Error(data?.error || 'No se pudo guardar')
          }
        } catch (err) {
          fallidos.push(item)
          ultimoError = err instanceof Error ? err.message : 'No se pudo guardar'
        }
      }
      await fetchGastosForService(gastosForTaskId).catch(() => {})
    } finally {
      setGastosSubmitting(false)
    }

    if (fallidos.length > 0) {
      setGastosItems(fallidos)
      alert(`No se guardaron ${fallidos.length} de ${gastosItems.length} gastos: ${ultimoError}`)
      return
    }

    const tid = gastosForTaskId
    setGastosForTaskId(null)
    setGastosItems([])
    setActiveServiceId(tid)
  }

  // id of the task currently in-progress, if any
  const inProgressId = Object.entries(serviceSteps).find(([id, step]) => {
    if (step < 0) return false
    const t = tasks.find(x => x.id === Number(id))
    return t ? step < getSteps(t).length : false
  })?.[0]
  const inProgressTaskId = inProgressId ? Number(inProgressId) : null

  // ── Gastos registration view ─────────────────────────────────────────────
  if (gastosForTaskId !== null) {
    const task = tasks.find(t => t.id === gastosForTaskId)
    const serviceName = task ? task.name : `Servicio #${gastosForTaskId}`

    return (
      <div className="flex flex-col" style={{ minHeight: 'calc(100dvh - 4rem)' }}>
        {/* Top bar */}
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <button
            onClick={() => { const tid = gastosForTaskId; setGastosForTaskId(null); setGastosItems([]); setAddingGasto(false); setNewGasto(EMPTY_GASTO); setActiveServiceId(tid) }}
            className="w-9 h-9 rounded-xl flex items-center justify-center bg-white border border-gray-200 hover:bg-gray-50 transition-colors"
          >
            <ArrowLeft className="h-4 w-4 text-gray-500" />
          </button>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-gray-400 font-medium">Gastos del servicio</p>
            <p className="text-sm font-bold text-[#1a2332] truncate">{serviceName}</p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 space-y-3 pb-32">
          {/* Existing gastos (read-only) */}
          {(() => {
            const existing = servicioGastosMap[gastosForTaskId] || []
            const loadingEx = loadingGastosMap[gastosForTaskId]
            if (loadingEx) return (
              <div className="text-xs text-gray-400 text-center py-2">Cargando gastos anteriores...</div>
            )
            if (existing.length === 0) return null
            return (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Ya registrados</p>
                {existing.map(g => (
                  <div key={g.id} className="bg-gray-50 rounded-xl border border-gray-100 px-3.5 py-2.5 flex gap-3 items-start">
                    {g.fotos?.length > 0 && (
                      <img src={urlArchivo(g.fotos[0])} alt="foto" className="w-10 h-10 rounded-lg object-cover border border-gray-100 shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-[#1a2332] line-clamp-1">{g.descripcion}</p>
                      <p className="text-xs font-bold text-[#f5a623] mt-0.5">
                        {g.moneda === 'soles' ? 'S/' : '$'} {g.monto.toFixed(2)}
                      </p>
                    </div>
                  </div>
                ))}
                <div className="border-t border-gray-100 pt-1" />
              </div>
            )
          })()}

          {/* Added gastos list */}
          {gastosItems.length > 0 && (
            <div className="space-y-2">
              {gastosItems.map((item, idx) => (
                <div key={item.id} className="bg-white rounded-xl border border-gray-100 px-3.5 py-3 flex gap-3 items-start">
                  {item.fotos.length > 0 && (
                    <img src={urlArchivo(item.fotos[0])} alt="foto" className="w-12 h-12 rounded-lg object-cover border border-gray-100 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-[#1a2332] line-clamp-2">{item.descripcion}</p>
                    <p className="text-sm font-bold text-[#f5a623] mt-0.5">
                      {item.moneda === 'soles' ? 'S/' : '$'} {parseFloat(item.monto).toFixed(2)}
                    </p>
                    {item.fotos.length > 1 && (
                      <p className="text-[10px] text-gray-400 mt-0.5">{item.fotos.length} fotos</p>
                    )}
                  </div>
                  <button
                    onClick={() => handleRemoveGastoItem(item.id)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-300 hover:text-red-400 hover:bg-red-50 transition-colors shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {gastosItems.length === 0 && !addingGasto && (
            <div className="bg-white rounded-2xl border border-dashed border-gray-200 py-10 text-center">
              <Receipt className="h-8 w-8 text-gray-200 mx-auto mb-2" />
              <p className="text-sm text-gray-400 font-medium">Sin gastos agregados</p>
              <p className="text-xs text-gray-300 mt-1">Agrega cada compra por separado</p>
            </div>
          )}

          {/* Add gasto form */}
          {addingGasto ? (
            <div className="bg-white rounded-2xl border border-[#f5a623]/40 shadow-sm p-4 space-y-3">
              <p className="text-xs font-bold text-[#f5a623] uppercase tracking-widest">Nuevo gasto</p>

              {/* Photos */}
              <div>
                <p className="text-[10px] text-gray-400 uppercase tracking-wide mb-1.5">Foto(s) del comprobante (máx. 2)</p>
                <div className="flex gap-2 flex-wrap">
                  {newGasto.previews.map((src, i) => (
                    <div key={i} className="relative w-16 h-16">
                      <img src={src} alt={`foto ${i+1}`} className="w-full h-full object-cover rounded-lg border border-gray-100" />
                      <button
                        onClick={() => handleRemoveGastoFile(i)}
                        className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 bg-red-500 rounded-full flex items-center justify-center"
                      >
                        <X className="h-2.5 w-2.5 text-white" />
                      </button>
                    </div>
                  ))}
                  {newGasto.previews.length < 2 && (
                    <BotonesFoto onChange={handleGastoFileChange} multiple />
                  )}
                </div>
              </div>

              {/* Description */}
              <div>
                <p className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Descripción *</p>
                <textarea
                  rows={2}
                  placeholder="Ej: Almuerzo, peaje, hotel..."
                  className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2 resize-none focus:outline-none focus:border-[#f5a623]/60 focus:ring-1 focus:ring-[#f5a623]/20"
                  value={newGasto.descripcion}
                  onChange={e => setNewGasto(prev => ({ ...prev, descripcion: e.target.value }))}
                />
              </div>

              {/* Amount */}
              <div className="flex gap-2">
                <div className="flex-1">
                  <p className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Monto *</p>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2 focus:outline-none focus:border-[#f5a623]/60 focus:ring-1 focus:ring-[#f5a623]/20"
                    value={newGasto.monto}
                    onChange={e => setNewGasto(prev => ({ ...prev, monto: e.target.value }))}
                  />
                </div>
                <div className="w-24">
                  <p className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Moneda</p>
                  <select
                    className="w-full text-sm border border-gray-200 rounded-xl px-2 py-2 focus:outline-none focus:border-[#f5a623]/60 bg-white"
                    value={newGasto.moneda}
                    onChange={e => setNewGasto(prev => ({ ...prev, moneda: e.target.value as 'soles' | 'dolares' }))}
                  >
                    <option value="soles">S/</option>
                    <option value="dolares">$</option>
                  </select>
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => { setAddingGasto(false); setNewGasto(EMPTY_GASTO) }}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-500 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleAddGasto}
                  disabled={newGasto.uploading || !newGasto.descripcion.trim() || !newGasto.monto}
                  className="flex-1 py-2.5 rounded-xl bg-[#f5a623] text-white text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform"
                >
                  {newGasto.uploading ? (
                    <span className="flex items-center justify-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Subiendo...</span>
                  ) : 'Agregar'}
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setAddingGasto(true)}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-[#f5a623]/40 text-[#f5a623] text-sm font-semibold hover:bg-[#f5a623]/10 transition-colors"
            >
              <Plus className="h-4 w-4" />
              Agregar gasto
            </button>
          )}
        </div>

        {/* Bottom bar */}
        <div className="sticky bottom-0 bg-white border-t border-gray-100 px-4 py-4">
          <button
            onClick={handleSubmitGastos}
            disabled={gastosSubmitting}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-[#1a2332] text-white text-sm font-bold disabled:opacity-60 active:scale-95 transition-transform"
          >
            {gastosSubmitting ? (
              <><Loader2 className="h-4 w-4 animate-spin" />Guardando...</>
            ) : gastosItems.length === 0 ? (
              'Terminar sin gastos'
            ) : (
              <><CheckCircle2 className="h-4 w-4" />Guardar {gastosItems.length} gasto{gastosItems.length !== 1 ? 's' : ''}</>
            )}
          </button>
        </div>
      </div>
    )
  }

  // ── Active service view ──────────────────────────────────────────────────
  if (activeServiceId !== null) {
    const task = tasks.find(t => t.id === activeServiceId)
    if (!task) {
      setActiveServiceId(null)
      return null
    }

    const steps = getSteps(task)
    const currentStep = serviceSteps[task.id] ?? 0
    const currentHito = steps[currentStep]
    // La cola de "otro conductor" termina dejando el contenedor en cochera,
    // no en "Servicio finalizado" — ver getHitosForTask. El servicio como tal
    // sigue abierto hasta que el otro conductor cierre su subtarea.
    const terminaEnCochera = steps.length > 0 && steps[steps.length - 1]?.key === 'contenedor_dejado_cochera'
    const isConfirming = pendingConfirm?.taskId === task.id
    const isPhotoStep = photoStepFor?.taskId === task.id
    const isModalidadStep = modalidadStepFor?.taskId === task.id
    const motivoAction = motivoFor?.taskId === task.id ? motivoFor.action : null
    const stage = Array.isArray(task.stage_id) ? task.stage_id[1] : 'Sin etapa'
    const client = Array.isArray(task.partner_id) ? task.partner_id[1] : '—'
    const stageStyle = getStageStyle(stage)
    const tracto = getTracto(task)
    const carreta = extractPlaca(task.x_studio_placa_carreta)
    const tiempos = getTiempos(task)
    const fecha = formatDate(task.x_studio_fecha_de_la_programacin)
    const horaCita = task.x_studio_hora_de_cita ? formatTime(task.x_studio_hora_de_cita) : null

    return (
      <div className="flex flex-col" style={{ minHeight: 'calc(100dvh - 4rem)' }}>
        {/* Top bar */}
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <button
            onClick={() => { setActiveServiceId(null); setPendingConfirm(null); setMotivoFor(null) }}
            className="w-9 h-9 rounded-xl flex items-center justify-center bg-white border border-gray-200 hover:bg-gray-50 transition-colors"
          >
            <ArrowLeft className="h-4 w-4 text-gray-500" />
          </button>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-gray-400 font-medium">Servicio activo</p>
            <p className="text-sm font-bold text-[#1a2332] truncate">{client}</p>
          </div>
          <span className={`text-[11px] px-2.5 py-1 rounded-full font-semibold whitespace-nowrap shrink-0 ${stageStyle.badge}`}>
            {stage}
          </span>
        </div>

        {/* Scrollable detail */}
        <div className="flex-1 overflow-y-auto px-4 space-y-3 pb-4">
          <RechazosAviso rechazos={misRechazos} />
          {sinSubirPorTarea.has(task.id) && (
            <div className="flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3 py-2">
              <WifiOff className="h-3.5 w-3.5 text-red-500 shrink-0 mt-0.5" />
              <p className="text-[11px] text-red-600 leading-snug">
                {[...sinSubirPorTarea.get(task.id)!.values()].includes(TEXTO_SIN_SENAL)
                  ? 'Sin señal: tus marcas (hora, ubicación y fotos) quedaron guardadas en el celular y se subirán solas al tener internet.'
                  : 'El sistema no está respondiendo: tus marcas (hora, ubicación y fotos) quedaron guardadas en el celular y se seguirá intentando subirlas.'}
              </p>
            </div>
          )}
          {/* Service name + meta */}
          <div className="bg-white rounded-2xl px-4 py-3 border border-gray-100 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] px-2 py-0.5 rounded-md font-bold tracking-wide bg-slate-100 text-slate-600 border border-slate-200">
                {tipoServicioLabelFor(task)}
              </span>
              {getParentLabel(task) && (
                <span className="text-[10px] px-2 py-0.5 rounded-md font-bold tracking-wide bg-amber-50 text-amber-700 border border-amber-200">
                  Subtarea vinculada
                </span>
              )}
            </div>
            <p className="text-xs text-gray-400">{task.name}</p>
            {getParentLabel(task) && (
              <p className="text-[11px] text-amber-600">Vinculada a: {getParentLabel(task)}</p>
            )}
            <div className="flex gap-4 flex-wrap">
              {fecha !== '—' && (
                <div>
                  <p className="text-[9px] text-gray-400 uppercase tracking-wide mb-0.5">F. Programación</p>
                  <p className="text-xs font-semibold text-[#1a2332]">{fecha}</p>
                </div>
              )}
              {horaCita && (
                <div>
                  <p className="text-[9px] text-gray-400 uppercase tracking-wide mb-0.5">Hora Cita</p>
                  <p className="text-xs font-semibold text-[#1a2332]">{horaCita}</p>
                </div>
              )}
              <div>
                <p className="text-[9px] text-gray-400 uppercase tracking-wide mb-0.5">Contenedor</p>
                <p className="text-xs font-mono font-semibold text-[#1a2332]">{getContainer(task)}</p>
              </div>
            </div>
          </div>

          {/* Vehicle */}
          {(tracto !== '—' || carreta !== '—') && (
            <div className="flex items-center gap-3 bg-white rounded-xl px-3.5 py-2.5 border border-gray-100">
              <Truck className="h-4 w-4 text-[#f5a623] shrink-0" />
              <div className="flex gap-4 text-xs">
                {tracto !== '—' && (
                  <div><span className="text-gray-400">Tracto </span><span className="font-bold text-[#1a2332]">{tracto}</span></div>
                )}
                {carreta !== '—' && (
                  <div><span className="text-gray-400">Carreta </span><span className="font-bold text-[#1a2332]">{carreta}</span></div>
                )}
              </div>
            </div>
          )}

          {/* Almacenes */}
          <AlmacenesInfo task={task} />

          {/* Tiempos */}
          <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
            <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-gray-100">
              <Clock className="h-3.5 w-3.5 text-[#f5a623]" />
              <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Tiempos operativos</span>
            </div>
            <div className="divide-y divide-gray-50">
              {tiempos.map((t, i) => (
                <div
                  key={t.label}
                  className={`px-3.5 py-2 ${i === currentStep ? 'bg-amber-50' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {i < currentStep && <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />}
                      {i === currentStep && <span className="w-1.5 h-1.5 rounded-full bg-[#f5a623] shrink-0" />}
                      {i > currentStep && <span className="w-1.5 h-1.5 rounded-full bg-gray-200 shrink-0" />}
                      <span className={`text-xs ${i === currentStep ? 'font-semibold text-[#1a2332]' : 'text-gray-400'}`}>{t.label}</span>
                    </div>
                    <span className="text-xs font-bold text-[#1a2332] tabular-nums">{t.value}</span>
                  </div>
                  {sinSubirPorTarea.get(task.id)?.has(t.field) && (
                    <p className="text-[10px] text-red-500 text-right mt-0.5">{sinSubirPorTarea.get(task.id)?.get(t.field)}</p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Pernocte */}
          <PernocteCard servicioId={task.id} conductorId={conductorUserId} enCurso={currentStep < steps.length} />

          {/* Documentos adjuntos */}
          <GuiasSection taskId={task.id} />
        </div>

        {/* Sticky workflow controls */}
        <div className="sticky bottom-0 bg-white border-t border-gray-100 px-4 py-4 space-y-2">
          {currentStep < steps.length ? (
            isModalidadStep ? (
              <ModalidadDevolucionPanel
                saving={modalidadSaving}
                onElegir={handleElegirModalidad}
              />
            ) : motivoAction ? (
              <MotivoPanel
                key={motivoAction}
                titulo={motivoAction === 'skip' ? `¿Por qué saltas "${currentHito.label}"?` : `Acabas de marcar otro paso. ¿Por qué marcas "${currentHito.label}" tan seguido?`}
                opciones={motivoAction === 'skip' ? MOTIVOS_SALTO : MOTIVOS_SEGUIDA}
                saving={saving}
                onElegir={handleElegirMotivo}
                onCancel={() => setMotivoFor(null)}
              />
            ) : isPhotoStep ? (
              <PhotoStepPanel
                hito={currentHito}
                previews={photoPreviews}
                submitting={photoSubmitting}
                onFileChange={handlePhotoFileChange}
                onRemoveFile={handleRemovePhotoFile}
                onCancel={handleCancelPhotoStep}
                onConfirm={() => handleConfirmPhotoStep(false)}
                onSkipPhoto={() => handleConfirmPhotoStep(true)}
              />
            ) : isConfirming ? (
              <ConfirmRow
                label={`¿Confirmar: ${currentHito.label}?`}
                onConfirm={handleConfirm}
                onCancel={() => setPendingConfirm(null)}
                saving={saving}
              />
            ) : (
              <div className="flex gap-2">
                <button
                  onClick={() => handleMarcar(task, currentStep, currentHito)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-[#f5a623] text-white text-sm font-bold active:scale-95 transition-transform"
                >
                  {currentHito.foto === 'no' ? <CheckCircle2 className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
                  {currentHito.label}
                </button>
                <button
                  onClick={() => setMotivoFor({ taskId: task.id, stepIndex: currentStep, action: 'skip' })}
                  className="flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl border border-gray-200 text-gray-500 text-sm font-medium active:scale-95 transition-transform"
                >
                  <SkipForward className="h-4 w-4" />
                  Saltar
                </button>
              </div>
            )
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-center gap-2 py-1 text-emerald-600">
                <CheckCircle2 className="h-4 w-4" />
                <span className="text-sm font-bold">
                  {terminaEnCochera ? 'Contenedor dejado en cochera' : 'Servicio completado'}
                </span>
              </div>
              {terminaEnCochera && (
                <p className="text-xs text-center text-gray-400 -mt-1">
                  Tu parte terminó. La devolución la completa otro conductor.
                </p>
              )}
              {(() => {
                const existing = servicioGastosMap[task.id] || []
                const loadingEx = loadingGastosMap[task.id]
                if (loadingEx) return <p className="text-xs text-center text-gray-400">Cargando gastos...</p>
                if (existing.length > 0) return (
                  <p className="text-xs text-center text-gray-400">
                    {existing.length} gasto{existing.length !== 1 ? 's' : ''} registrado{existing.length !== 1 ? 's' : ''}
                  </p>
                )
                return null
              })()}
              <button
                onClick={() => handleAgregarGastos(task.id)}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-[#f5a623]/40 text-[#f5a623] text-sm font-semibold hover:bg-[#f5a623]/10 active:scale-95 transition-transform"
              >
                <Receipt className="h-4 w-4" />
                {(servicioGastosMap[task.id]?.length ?? 0) > 0 ? 'Ver / Agregar gastos' : 'Registrar gastos'}
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── List view ────────────────────────────────────────────────────────────
  const stageEntries = stats ? Object.entries(stats.porEtapa) : []

  return (
    <div className="p-4 sm:p-6 max-w-2xl space-y-4">
      {/* Location permission modal */}
      {locationBlockedFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-6">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex flex-col items-center text-center gap-4">
              <div className="w-16 h-16 rounded-full bg-amber-50 flex items-center justify-center">
                <MapPin className="h-8 w-8 text-[#f5a623]" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#1a2332]">Ubicación requerida</h2>
                <p className="text-sm text-gray-500 mt-1">
                  Para iniciar el servicio debes permitir el acceso a tu ubicación.
                </p>
              </div>
              {locationPermState === 'denied' ? (
                <>
                  <div className="bg-red-50 rounded-xl px-4 py-3 text-xs text-red-600 text-left w-full space-y-1.5">
                    <p className="font-semibold">Permiso bloqueado</p>
                    <p>Marcaste "Nunca" o "Bloquear". Para activarlo:</p>
                    <ol className="list-decimal list-inside space-y-0.5 text-red-500">
                      <li>Abre la <strong>configuración de tu navegador</strong></li>
                      <li>Busca <strong>Privacidad → Ubicación</strong> (o el ícono 🔒 en la barra de dirección)</li>
                      <li>Permite el acceso a este sitio</li>
                      <li>Vuelve aquí y pulsa <strong>Verificar permiso</strong></li>
                    </ol>
                    <p className="text-red-400 text-[10px]">La página detectará el cambio automáticamente si lo activas sin cerrarla.</p>
                  </div>
                  <button
                    onClick={handleRequestLocation}
                    className="w-full py-3 rounded-xl bg-[#f5a623] text-white font-bold text-sm active:scale-95 transition-transform flex items-center justify-center gap-2"
                  >
                    <MapPin className="h-4 w-4" />
                    Verificar permiso
                  </button>
                </>
              ) : (
                <button
                  onClick={handleRequestLocation}
                  disabled={locationPermState === 'checking'}
                  className="w-full py-3 rounded-xl bg-[#f5a623] text-white font-bold text-sm disabled:opacity-60 active:scale-95 transition-transform flex items-center justify-center gap-2"
                >
                  {locationPermState === 'checking'
                    ? <><Loader2 className="h-4 w-4 animate-spin" />Verificando...</>
                    : <><MapPin className="h-4 w-4" />Dar acceso a ubicación</>
                  }
                </button>
              )}
              <button
                onClick={() => { setLocationBlockedFor(null); setLocationPermState(null) }}
                className="text-xs text-gray-400 hover:text-gray-600 transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Page header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#1a2332] leading-tight" style={{ fontFamily: 'Montserrat, sans-serif' }}>
            Mis Servicios
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">Servicios asignados por mes</p>
        </div>
        <button
          onClick={() => fetchServicios(currentMonth)}
          className="p-2 rounded-xl hover:bg-white border border-transparent hover:border-gray-200 transition-all duration-200"
          aria-label="Actualizar"
        >
          <RefreshCw className={`h-4 w-4 text-gray-400 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Month navigator */}
      <div className="flex items-center justify-between bg-white rounded-2xl px-4 py-3 shadow-sm border border-gray-100">
        <button onClick={prevMonth} className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-gray-50 border border-transparent hover:border-gray-200 transition-all duration-200">
          <ChevronLeft className="h-4 w-4 text-gray-400" />
        </button>
        <span className="font-bold text-[#1a2332] text-base tracking-tight" style={{ fontFamily: 'Montserrat, sans-serif' }}>
          {formatMonthLabel(currentMonth)}
        </span>
        <button onClick={nextMonth} className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-gray-50 border border-transparent hover:border-gray-200 transition-all duration-200">
          <ChevronRight className="h-4 w-4 text-gray-400" />
        </button>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex flex-col items-center justify-center gap-1">
            <p className="text-5xl font-extrabold text-[#1a2332]" style={{ fontFamily: 'Montserrat, sans-serif' }}>{stats.total}</p>
            <p className="text-xs text-gray-400 font-medium">servicios este mes</p>
            {stats.subtotal > 0 && (
              <p className="text-[11px] text-gray-400">+{stats.subtotal} subtarea{stats.subtotal === 1 ? '' : 's'}</p>
            )}
          </div>
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-2">
            {stageEntries.length === 0 ? (
              <p className="text-xs text-gray-400 text-center py-2">Sin etapas</p>
            ) : stageEntries.map(([stage, count]) => {
              const style = getStageStyle(stage)
              return (
                <div key={stage} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
                    <span className="text-[11px] text-gray-600 truncate">{stage}</span>
                  </div>
                  <span className="text-sm font-bold text-[#1a2332] tabular-nums shrink-0">{count}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <RechazosAviso rechazos={misRechazos} />

      {/* Servicio en curso de otro mes: hay que terminarlo antes de iniciar otro */}
      {inProgressTaskId === null && enCursoFuera.length > 0 && (() => {
        const e = enCursoFuera[0]
        return (
          <button
            onClick={() => irAServicioFuera(e)}
            className="w-full flex items-center gap-3 bg-[#f5a623] text-white rounded-2xl px-4 py-3 shadow-sm active:scale-95 transition-transform"
          >
            <Play className="h-5 w-5 shrink-0" />
            <div className="flex-1 min-w-0 text-left">
              <p className="text-[10px] font-semibold opacity-80 uppercase tracking-wide">
                Servicio en curso{e.fecha ? ` · ${formatMonthLabel(e.fecha.slice(0, 7))}` : ''}
              </p>
              <p className="text-sm font-bold truncate">{codigoServicio(e.name)}</p>
              <p className="text-[10px] opacity-90">Termínalo antes de iniciar otro</p>
            </div>
            <span className="text-xs font-semibold opacity-80">Continuar →</span>
          </button>
        )
      })()}

      {/* Continuar servicio rápido */}
      {inProgressTaskId !== null && (() => {
        const t = tasks.find(x => x.id === inProgressTaskId)
        if (!t) return null
        const client = Array.isArray(t.partner_id) ? t.partner_id[1] : t.name
        return (
          <button
            onClick={() => setActiveServiceId(inProgressTaskId)}
            className="w-full flex items-center gap-3 bg-[#f5a623] text-white rounded-2xl px-4 py-3 shadow-sm active:scale-95 transition-transform"
          >
            <Play className="h-5 w-5 shrink-0" />
            <div className="flex-1 min-w-0 text-left">
              <p className="text-[10px] font-semibold opacity-80 uppercase tracking-wide">Servicio en curso</p>
              <p className="text-sm font-bold truncate">{client}</p>
            </div>
            <span className="text-xs font-semibold opacity-80">Continuar →</span>
          </button>
        )
      })()}

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2.5 bg-red-50 border border-red-100 text-red-700 px-4 py-3 rounded-2xl text-sm">
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          {error}
        </div>
      )}

      {/* Loading */}
      {loading && !error && (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white rounded-2xl overflow-hidden shadow-sm border border-gray-100">
              <div className="px-4 py-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="h-3 w-14 bg-gray-100 rounded-full animate-pulse" />
                  <div className="h-3 w-8 bg-gray-100 rounded-full animate-pulse" />
                </div>
                <div className="h-4 w-48 bg-gray-100 rounded-full animate-pulse" />
                <div className="h-3 w-64 bg-gray-100 rounded-full animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Empty */}
      {!loading && !error && tasks.length === 0 && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 py-16 text-center">
          <div className="w-14 h-14 rounded-2xl bg-gray-50 border border-gray-100 flex items-center justify-center mx-auto mb-4">
            <PackageSearch className="h-7 w-7 text-gray-300" />
          </div>
          <p className="text-sm font-medium text-gray-400">Sin servicios en {formatMonthLabel(currentMonth)}</p>
          <p className="text-xs text-gray-300 mt-1">Intenta con otro mes</p>
        </div>
      )}

      {/* Service cards */}
      {!loading && tasks.map(task => {
        const stage = Array.isArray(task.stage_id) ? task.stage_id[1] : 'Sin etapa'
        const client = Array.isArray(task.partner_id) ? task.partner_id[1] : '—'
        const isExpanded = expanded.has(task.id)
        const tiempos = getTiempos(task)
        const container = getContainer(task)
        const tracto = getTracto(task)
        const carreta = extractPlaca(task.x_studio_placa_carreta)
        const booking = extractName(task.x_studio_referenciabooking)
        const agencia = extractName(task.x_studio_agencia)
        const fecha = formatDate(task.x_studio_fecha_de_la_programacin)
        const horaCita = task.x_studio_hora_de_cita ? formatTime(task.x_studio_hora_de_cita) : null
        const stageStyle = getStageStyle(stage)
        const parentLabel = getParentLabel(task)

        const taskStepsLen = getSteps(task).length
        const taskStep = serviceSteps[task.id] ?? -1
        const isInProgress = taskStep >= 0 && taskStep < taskStepsLen
        const isDone = taskStep >= taskStepsLen
        const otherInProgress = (inProgressTaskId !== null && inProgressTaskId !== task.id)
          || enCursoFuera.some(e => e.id !== task.id)

        // Confirm pending for this card's "Iniciar" button in list view
        const isConfirmingStart = pendingConfirm?.taskId === task.id && pendingConfirm?.action === 'start'

        return (
          <div key={task.id} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden transition-shadow duration-200 hover:shadow-md">
            {/* Card header */}
            <button
              onClick={() => toggleExpand(task.id)}
              className="w-full text-left px-4 py-4 flex items-start justify-between gap-3 hover:bg-gray-50/50 transition-colors duration-150"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-3 mb-1.5 flex-wrap">
                  {fecha !== '—' && (
                    <div className="flex items-center gap-3">
                      <div>
                        <p className="text-[9px] text-gray-400 uppercase tracking-wide leading-none mb-0.5">F. Programación</p>
                        <p className="text-xs font-semibold text-[#1a2332]">{fecha}</p>
                      </div>
                      {horaCita && (
                        <div>
                          <p className="text-[9px] text-gray-400 uppercase tracking-wide leading-none mb-0.5">Hora Cita</p>
                          <p className="text-xs font-semibold text-[#1a2332]">{horaCita}</p>
                        </div>
                      )}
                    </div>
                  )}
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md font-bold tracking-wide bg-slate-100 text-slate-600 border border-slate-200">
                    {tipoServicioLabelFor(task)}
                  </span>
                  {parentLabel && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md font-bold tracking-wide bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1">
                      <PackageSearch className="h-2.5 w-2.5" />
                      Subtarea vinculada
                    </span>
                  )}
                </div>
                <p className="font-bold text-[#1a2332] text-sm leading-tight truncate">{client}</p>
                <p className="text-xs text-gray-400 mt-1 truncate">{task.name}</p>
                {parentLabel && (
                  <p className="text-[11px] text-amber-600 mt-0.5 truncate">Vinculada a: {parentLabel}</p>
                )}
              </div>
              <div className="flex flex-col items-end gap-2 shrink-0">
                <span className={`text-[11px] px-2.5 py-1 rounded-full font-semibold whitespace-nowrap ${stageStyle.badge}`}>{stage}</span>
                <span className="text-gray-300">
                  {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
              </div>
            </button>

            {/* Service action buttons (outside expand, always visible) */}
            {!isDone && (
              <div className="px-4 pb-3">
                {isInProgress ? (
                  <button
                    onClick={() => setActiveServiceId(task.id)}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#f5a623] text-white text-sm font-bold active:scale-95 transition-transform"
                  >
                    <Play className="h-4 w-4" />
                    Continuar servicio
                  </button>
                ) : isConfirmingStart ? (
                  <ConfirmRow
                    label="¿Iniciar servicio?"
                    onConfirm={handleConfirm}
                    onCancel={() => setPendingConfirm(null)}
                    saving={saving}
                  />
                ) : (
                  <button
                    onClick={() => !otherInProgress && handleStartWithLocationCheck(task.id)}
                    disabled={otherInProgress}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-gray-200 text-gray-500 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition-transform"
                  >
                    <Play className="h-4 w-4" />
                    {otherInProgress ? 'Otro servicio en curso' : 'Iniciar servicio'}
                  </button>
                )}
              </div>
            )}

            {/* Expanded content */}
            {isExpanded && (
              <div className="border-t border-gray-100 bg-gray-50/50">
                <div className="px-4 py-4 space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <InfoCell label="Contenedor" value={container} mono />
                    <InfoCell label="Booking" value={booking} mono />
                    <InfoCell label="Agencia" value={agencia} />
                  </div>

                  <div className="flex items-center gap-3 bg-white rounded-xl px-3.5 py-2.5 border border-gray-100">
                    <Truck className="h-4 w-4 text-[#f5a623] shrink-0" />
                    <div className="flex gap-4 text-xs">
                      {tracto !== '—' && (
                        <div><span className="text-gray-400">Tracto </span><span className="font-bold text-[#1a2332]">{tracto}</span></div>
                      )}
                      {carreta !== '—' && (
                        <div><span className="text-gray-400">Carreta </span><span className="font-bold text-[#1a2332]">{carreta}</span></div>
                      )}
                    </div>
                  </div>

                  <AlmacenesInfo task={task} />

                  <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
                    <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-gray-100">
                      <Clock className="h-3.5 w-3.5 text-[#f5a623]" />
                      <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Tiempos operativos</span>
                    </div>
                    <div className="divide-y divide-gray-50">
                      {tiempos.map(t => (
                        <div key={t.label} className="px-3.5 py-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-gray-400">{t.label}</span>
                            <span className="text-xs font-bold text-[#1a2332] tabular-nums">{t.value}</span>
                          </div>
                          {sinSubirPorTarea.get(task.id)?.has(t.field) && (
                            <p className="text-[10px] text-red-500 text-right mt-0.5">{sinSubirPorTarea.get(task.id)?.get(t.field)}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <GuiasSection taskId={task.id} />
                </div>
              </div>
            )}
          </div>
        )
      })}

      <div className="h-4" />
    </div>
  )
}

// ─── Shared components ────────────────────────────────────────────────────────

function InfoCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="bg-white rounded-xl px-3 py-2.5 border border-gray-100">
      <p className="text-[10px] text-gray-400 font-medium uppercase tracking-wide mb-1">{label}</p>
      <p className={`text-xs font-semibold text-[#1a2332] truncate ${mono ? 'font-mono' : ''}`}>{value}</p>
    </div>
  )
}

function ModalidadDevolucionPanel({ saving, onElegir }: {
  saving: boolean
  onElegir: (modalidad: typeof MODALIDAD_MISMO_CONDUCTOR | typeof MODALIDAD_OTRO_CONDUCTOR) => void
}) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-bold text-[#1a2332]">¿Quién hace la devolución del contenedor vacío?</p>
        <p className="text-[11px] text-gray-400 mt-0.5">
          Si es otro conductor, tú solo dejas el contenedor en la cochera; Odoo crea la subtarea de devolución automáticamente.
        </p>
      </div>
      <div className="flex gap-2">
        <button
          onClick={() => onElegir(MODALIDAD_MISMO_CONDUCTOR)}
          disabled={saving}
          className="flex-1 py-3 rounded-xl border-2 border-[#f5a623] text-[#f5a623] text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform"
        >
          Yo mismo
        </button>
        <button
          onClick={() => onElegir(MODALIDAD_OTRO_CONDUCTOR)}
          disabled={saving}
          className="flex-1 py-3 rounded-xl bg-[#1a2332] text-white text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform"
        >
          Otro conductor
        </button>
      </div>
      {saving && (
        <p className="text-center text-[11px] text-gray-400 flex items-center justify-center gap-1.5">
          <Loader2 className="h-3 w-3 animate-spin" /> Guardando...
        </p>
      )}
    </div>
  )
}

/** Marcas que el servidor no aceptó: se quedan a la vista hasta que las lea. */
function RechazosAviso({ rechazos }: { rechazos: AvisoRechazo[] }) {
  if (rechazos.length === 0) return null
  const todasAnotadas = rechazos.every(r => r.registrada)
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-xs font-bold text-red-700">El sistema no aceptó estas marcas</p>
          {rechazos.map(r => (
            <p key={r.id} className="text-[11px] text-red-600 leading-snug">
              {r.codigo}: {r.que}{r.valor !== null && <span className="font-bold"> {formatTime(r.valor)}</span>}
            </p>
          ))}
          <p className="text-[11px] text-red-600 leading-snug">
            {todasAnotadas
              ? 'Puede que hayan cambiado el servicio a otro conductor. La oficina ya las puede ver; avísale a tu coordinador.'
              : 'Puede que hayan cambiado el servicio a otro conductor. Pásale estas horas a tu coordinador antes de cerrar el aviso.'}
          </p>
        </div>
      </div>
      <button
        onClick={() => descartarRechazos(rechazos.map(r => r.id))}
        className="w-full py-2 rounded-lg border border-red-200 bg-white text-red-600 text-xs font-bold active:scale-95 transition-transform"
      >
        Entendido
      </button>
    </div>
  )
}

function MotivoPanel({ titulo, opciones, saving, onElegir, onCancel }: {
  titulo: string
  opciones: string[]
  saving: boolean
  onElegir: (motivo: string) => void
  onCancel: () => void
}) {
  const [otro, setOtro] = useState<string | null>(null)
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-[#1a2332]">{titulo}</p>
      {otro === null ? (
        <>
          {opciones.map(o => (
            <button
              key={o}
              onClick={() => onElegir(o)}
              disabled={saving}
              className="w-full py-2.5 px-3 rounded-xl border border-gray-200 text-left text-sm font-medium text-[#1a2332] disabled:opacity-50 active:scale-95 transition-transform"
            >
              {o}
            </button>
          ))}
          <button
            onClick={() => setOtro('')}
            disabled={saving}
            className="w-full py-2.5 px-3 rounded-xl border border-gray-200 text-left text-sm font-medium text-gray-500 disabled:opacity-50 active:scale-95 transition-transform"
          >
            Otro motivo
          </button>
        </>
      ) : (
        <>
          <input
            autoFocus
            value={otro}
            maxLength={200}
            onChange={e => setOtro(e.target.value)}
            placeholder="Escribe el motivo"
            aria-label="Motivo"
            className="w-full py-2.5 px-3 rounded-xl border border-gray-200 text-base text-[#1a2332] outline-none focus:border-[#f5a623]"
          />
          <button
            onClick={() => onElegir(otro.trim())}
            disabled={saving || !otro.trim()}
            className="w-full py-2.5 rounded-xl bg-[#f5a623] text-white text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform"
          >
            {saving ? 'Guardando...' : 'Continuar'}
          </button>
        </>
      )}
      <button
        onClick={onCancel}
        disabled={saving}
        className="w-full py-1.5 text-center text-xs text-gray-400 disabled:opacity-50"
      >
        Cancelar
      </button>
    </div>
  )
}

function ConfirmRow({ label, onConfirm, onCancel, saving }: {
  label: string
  onConfirm: () => void
  onCancel: () => void
  saving: boolean
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-gray-500 text-center font-medium">{label}</p>
      <div className="flex gap-2">
        <button
          onClick={onConfirm}
          disabled={saving}
          className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-white text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform"
        >
          {saving ? 'Guardando...' : 'Confirmar'}
        </button>
        <button
          onClick={onCancel}
          disabled={saving}
          className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-500 text-sm font-medium disabled:opacity-50 active:scale-95 transition-transform"
        >
          Cancelar
        </button>
      </div>
    </div>
  )
}

function PhotoStepPanel({ hito, previews, submitting, onFileChange, onRemoveFile, onCancel, onConfirm, onSkipPhoto }: {
  hito: HitoDef
  previews: string[]
  submitting: boolean
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  onRemoveFile: (idx: number) => void
  onCancel: () => void
  onConfirm: () => void
  onSkipPhoto: () => void
}) {
  const isRequired = hito.foto === 'si'
  const canSkip = hito.foto === 'opcional' || hito.foto === 'condicional'
  const canConfirm = !isRequired || previews.length > 0

  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-bold text-[#1a2332]">
          {isRequired ? 'Foto obligatoria: ' : 'Foto: '}{hito.label}
        </p>
        {hito.criterio && <p className="text-[11px] text-gray-400 mt-0.5">{hito.criterio}</p>}
      </div>

      <div className="flex gap-2 flex-wrap">
        {previews.map((src, i) => (
          <div key={i} className="relative w-16 h-16">
            <img src={src} alt={`foto ${i + 1}`} className="w-full h-full object-cover rounded-lg border border-gray-100" />
            <button
              onClick={() => onRemoveFile(i)}
              className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 bg-red-500 rounded-full flex items-center justify-center"
            >
              <X className="h-2.5 w-2.5 text-white" />
            </button>
          </div>
        ))}
        {previews.length < 3 && <BotonesFoto onChange={onFileChange} multiple />}
      </div>

      <div className="flex gap-2">
        <button
          onClick={onConfirm}
          disabled={submitting || !canConfirm}
          className="flex-1 py-2.5 rounded-xl bg-[#f5a623] text-white text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform"
        >
          {submitting ? 'Guardando...' : 'Confirmar hito'}
        </button>
        <button
          onClick={onCancel}
          disabled={submitting}
          className="px-4 py-2.5 rounded-xl border border-gray-200 text-gray-500 text-sm font-medium disabled:opacity-50 active:scale-95 transition-transform"
        >
          Cancelar
        </button>
      </div>
      {canSkip && (
        <button
          onClick={onSkipPhoto}
          disabled={submitting}
          className="w-full text-center text-[11px] text-gray-400 hover:text-gray-600 disabled:opacity-50"
        >
          Continuar sin foto
        </button>
      )}
    </div>
  )
}
