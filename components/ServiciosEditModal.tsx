'use client'

import { useConfirm } from '@/components/ui/confirm'
import { useState, useEffect, useRef, useId } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import {
  Loader2, Save, Truck, Clock, User, Package,
  Calendar, Hash, Building2, MapPin, Info,
} from 'lucide-react'
import {
  getHitosForTask, tipoServicioLabelFor, detectTipoServicio,
  MODALIDAD_DEVOLUCION_FIELD, MODALIDAD_MISMO_CONDUCTOR, MODALIDAD_OTRO_CONDUCTOR,
  type HitoDef, type TaskTypeFlags,
} from '@/lib/servicios/hitos'

interface Stage { id: number; name: string }
interface Conductor { id: number; name: string }
interface Vehiculo { id: number; name: string; license_plate: string; category_id: [number, string] | false }

interface ServiciosEditModalProps {
  task: Record<string, unknown>
  validFields: string[]
  stages: Stage[]
  onClose: () => void
  onSaved: () => void
}

// Conductores y flota casi no cambian: se piden a Odoo una vez y se reusan en
// cada apertura del modal por 10 min (antes se bajaban completos cada vez).
// Si falla, no se guarda — el próximo intento vuelve a pedirlos.
const CATALOGOS_TTL_MS = 10 * 60_000
let catalogosCache: { at: number; promise: Promise<[{ empleados?: Conductor[] }, { vehiculos?: Vehiculo[] }]> } | null = null

function cargarCatalogos() {
  if (catalogosCache && Date.now() - catalogosCache.at < CATALOGOS_TTL_MS) return catalogosCache.promise
  const post = (action: string) =>
    fetch('/api/servicios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    }).then(r => {
      if (!r.ok) throw new Error(`Error al cargar ${action}`)
      return r.json()
    })
  const promise = Promise.all([post('conductores'), post('flota')])
  catalogosCache = { at: Date.now(), promise }
  promise.catch(() => { if (catalogosCache?.promise === promise) catalogosCache = null })
  return promise
}

function pick(validFields: string[], ...candidates: string[]): string {
  return candidates.find(c => validFields.includes(c)) ?? candidates[0]
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Datetime de Odoo (UTC, "2026-10-18 19:00:00") → valor de <input type="datetime-local"> en hora local */
function odooDatetimeToInput(val: unknown): string {
  if (typeof val !== 'string' || !val) return ''
  const d = new Date(`${val.replace(' ', 'T')}Z`)
  if (isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** Valor de <input type="datetime-local"> (hora local) → datetime de Odoo en UTC */
function inputToOdooDatetime(val: string): string | false {
  if (!val) return false
  const d = new Date(val)
  if (isNaN(d.getTime())) return false
  return d.toISOString().slice(0, 19).replace('T', ' ')
}

function formatOdooDatetime(val: unknown): string {
  const v = odooDatetimeToInput(val)
  if (!v) return ''
  const [fecha, hora] = v.split('T')
  const [y, m, d] = fecha.split('-')
  return `${d}/${m}/${y} ${hora}`
}

function floatToTime(val: unknown): string {
  if (typeof val !== 'number' || val === 0) return ''
  const h = Math.floor(val)
  const m = Math.round((val - h) * 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function timeToFloat(val: string): number | false {
  if (!val) return false
  const [h, m] = val.split(':').map(Number)
  if (isNaN(h) || isNaN(m)) return false
  return h + m / 60
}

function m2oId(val: unknown): number | false {
  if (Array.isArray(val) && val.length === 2) return val[0] as number
  return false
}

function m2oName(val: unknown): string {
  if (Array.isArray(val) && val.length === 2) return String(val[1])
  return '—'
}

// Detect whether a field value is many2one [id,name] or char string
function getPlacaValue(val: unknown): string {
  if (Array.isArray(val) && val.length === 2) return String(val[0]) // many2one → use id as string
  if (typeof val === 'string') return val
  return ''
}

function getPlacaDisplay(val: unknown): string {
  if (Array.isArray(val) && val.length === 2) return String(val[1])
  if (typeof val === 'string') return val
  return ''
}

const STAGE_COLORS: Record<string, string> = {
  'nueva solicitud': 'bg-info-soft text-info-ink border-info/30',
  'pre-operativo': 'bg-warning-soft text-warning-ink border-warning/40',
  'en ruta': 'bg-warning-soft text-warning-ink border-warning/40',
  'en cliente': 'bg-success-soft text-success-ink border-success/30',
  'cargando': 'bg-warning-soft text-warning-ink border-warning/40',
  'finalizó carga': 'bg-cyan-100 text-cyan-800 border-cyan-200',
  'finalizo carga': 'bg-cyan-100 text-cyan-800 border-cyan-200',
  'servicio finalizado': 'bg-success-soft text-success-ink border-success/30',
  'facturac': 'bg-indigo-100 text-indigo-800 border-indigo-200',
  'cerrado': 'bg-gray-200 text-gray-700 border-gray-300',
}

function stageColor(name: string): string {
  const k = name.toLowerCase()
  for (const [key, cls] of Object.entries(STAGE_COLORS)) {
    if (k.includes(key)) return cls
  }
  if (k.includes('pendiente') || k.includes('devolu')) return 'bg-purple-100 text-purple-800 border-purple-200'
  return 'bg-gray-100 text-gray-700 border-gray-200'
}

// ── Subcomponents ────────────────────────────────────────────────────────────

function SectionHeader({ icon: Icon, title }: { icon: React.FC<{ className?: string }>; title: string }) {
  return (
    <div className="flex items-center gap-2 mb-2">
      <div className="p-1 bg-primary/10 rounded-md">
        <Icon className="h-3.5 w-3.5 text-primary" />
      </div>
      <h3 className="text-xs font-bold text-primary uppercase tracking-wider">{title}</h3>
      <div className="flex-1 h-px bg-border" />
    </div>
  )
}

// La etiqueta se asocia sola al primer control de su grupo (input, select,
// botón del selector), para que el lector de pantalla diga qué campo es.
function FieldLabel({ children }: { children: React.ReactNode }) {
  const id = useId()
  const ref = useRef<HTMLLabelElement>(null)
  useEffect(() => {
    const ctrl = ref.current?.parentElement?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea, button, [role="combobox"]')
    if (ctrl && !ctrl.hasAttribute('aria-label') && !ctrl.hasAttribute('aria-labelledby')) {
      ctrl.setAttribute('aria-labelledby', id)
    }
  })
  return <Label ref={ref} id={id} className="text-2xs font-semibold text-muted-foreground uppercase tracking-wide">{children}</Label>
}

function ReadonlyField({ value }: { value: string }) {
  return (
    <div className="h-8 flex items-center text-xs px-3 border rounded-md bg-muted/30 text-muted-foreground truncate">
      {value || '—'}
    </div>
  )
}

// Vehicle combobox with native datalist autocomplete
function PlacaSelect({
  value,
  onChange,
  vehiculos,
  listId,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  vehiculos: Vehiculo[]
  listId: string
  placeholder: string
}) {
  return (
    <div className="relative">
      <Input
        list={listId}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-8 text-xs font-mono"
        autoComplete="off"
      />
      <datalist id={listId}>
        {vehiculos.map(v => {
          const label = v.name || v.license_plate
          return <option key={v.id} value={label} />
        })}
      </datalist>
    </div>
  )
}

// Almacén (many2one a res.partner): buscador que consulta Odoo mientras se
// escribe — son miles de contactos, no se puede bajar la lista entera.
// `value` es el [id, nombre] elegido, o false si quedó vacío.
interface Partner { id: number; name: string }

function PartnerSelect({
  value,
  onChange,
  placeholder,
  shortcut,
}: {
  value: Partner | false
  onChange: (v: Partner | false) => void
  placeholder: string
  /** Atajo opcional debajo del campo, ej. "Igual al de retiro" */
  shortcut?: { label: string; value: Partner | false }
}) {
  const [text, setText] = useState(value ? value.name : '')
  const [options, setOptions] = useState<Partner[]>([])
  const [open, setOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reqId = useRef(0)

  useEffect(() => { setText(value ? value.name : '') }, [value])

  const search = (q: string) => {
    if (timer.current) clearTimeout(timer.current)
    if (q.trim().length < 2) { setOptions([]); return }
    timer.current = setTimeout(() => {
      const id = ++reqId.current
      setSearching(true)
      fetch('/api/servicios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'partners', q }),
      })
        .then(r => r.json())
        .then(d => { if (id === reqId.current) setOptions(d.partners ?? []) })
        .catch(() => {})
        .finally(() => { if (id === reqId.current) setSearching(false) })
    }, 250)
  }

  const handleChange = (val: string) => {
    setText(val)
    setOpen(true)
    if (!val.trim()) onChange(false)
    search(val)
  }

  const elegir = (p: Partner | false) => {
    onChange(p)
    setText(p ? p.name : '')
    setOpen(false)
  }

  // Texto escrito que no corresponde a ningún almacén elegido
  const sinElegir = !!text.trim() && !(value && value.name === text)
  const puedeAtajo = shortcut?.value && !(value && shortcut.value && value.id === shortcut.value.id)

  return (
    <div className="space-y-0.5">
      <div className="relative">
        <Input
          value={text}
          onChange={e => handleChange(e.target.value)}
          onFocus={() => text.trim().length >= 2 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={placeholder}
          className={`h-9 text-xs pr-7 ${sinElegir ? 'border-amber-400' : ''}`}
          autoComplete="off"
        />
        {searching && <Loader2 className="h-3.5 w-3.5 animate-spin absolute right-2 top-2.5 text-muted-foreground" />}
        {open && text.trim().length >= 2 && (
          <div className="absolute z-50 mt-1 w-full max-h-56 overflow-y-auto rounded-md border bg-popover shadow-lg">
            {options.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">{searching ? 'Buscando...' : 'Sin resultados'}</p>
            ) : options.map(o => (
              <button
                key={o.id}
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => elegir(o)}
                className={`w-full text-left px-3 py-1.5 text-xs hover:bg-muted ${value && value.id === o.id ? 'bg-primary/10 font-semibold' : ''}`}
              >
                {o.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {sinElegir && !open && (
        <p className="text-2xs text-warning-ink">Elige un almacén de la lista para que se guarde.</p>
      )}
      {puedeAtajo && shortcut && (
        <button type="button" onClick={() => elegir(shortcut.value)} className="text-2xs text-primary hover:underline">
          {shortcut.label}
        </button>
      )}
    </div>
  )
}

function m2oPartner(val: unknown): Partner | false {
  return Array.isArray(val) && val.length === 2 ? { id: val[0] as number, name: String(val[1]) } : false
}

// ── Main component ───────────────────────────────────────────────────────────

export function ServiciosEditModal({ task, validFields, stages, onClose, onSaved }: ServiciosEditModalProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conductores, setConductores] = useState<Conductor[]>([])
  const [vehiculos, setVehiculos] = useState<Vehiculo[]>([])
  const [loadingLookups, setLoadingLookups] = useState(true)

  const F = {
    programacion: pick(validFields, 'x_studio_fecha_de_la_programacin', 'x_studio_fecha_de_la_programacion'),
    horaCita:     pick(validFields, 'x_studio_hora_de_cita'),
    placaCamion:  pick(validFields, 'x_studio_placa', 'x_studio_placa_camion', 'x_studio_placa_camin'),
    placaCarreta: pick(validFields, 'x_studio_placa_carreta'),
    conductor:    pick(validFields, 'x_studio_conductor'),
    refBooking:   pick(validFields, 'x_studio_referenciabooking', 'x_studio_referencia_booking'),
    agencia:      pick(validFields, 'x_studio_agencia'),
    nContenedor:  pick(validFields, 'x_studio_numero_de_contenedor', 'x_studio_nmero_de_contenedor'),
    almRetiro:    pick(validFields, 'x_studio_almacen_de_retiro', 'x_studio_almacn_de_retiro'),
    almDestino:   pick(validFields, 'x_studio_almacen_de_destino', 'x_studio_almacn_de_destino'),
    almDevolucion: pick(validFields, 'x_studio_almacen_de_devolucion'),
    fechaMaxDevolucion: pick(validFields, 'x_studio_fecha_maxima_de_devolucion'),
    // En la subtarea: campo relacionado (solo lectura) a la fecha del padre
    fechaMaxDevolucionPadre: pick(validFields, 'x_studio_fecha_maxima_de_devolucion_1'),
    esImport:     pick(validFields, 'x_studio_es_importacion', 'x_studio_es_importacin'),
  }

  // Hitos del tipo de servicio detectado (ver lib/servicios/hitos.ts), solo los que existen en Odoo
  const hitos: HitoDef[] = getHitosForTask(task as TaskTypeFlags)
    .filter(h => validFields.includes(h.field))

  // Whether placa fields are many2one (value is [id, name]) or char
  // Un many2one vacío llega como `false` (igual que un char vacío): solo un
  // string indica campo de texto. Antes se miraba Array.isArray, y en tareas
  // sin placa (ej. subtareas de devolución, que nacen en blanco) se mandaba
  // el nombre del vehículo como texto y Odoo rechazaba la escritura.
  const placaCamionIsM2o = typeof task[F.placaCamion] !== 'string'
  const placaCarretaIsM2o = typeof task[F.placaCarreta] !== 'string'

  // Form state
  const [stageId,      setStageId]      = useState(String(m2oId(task.stage_id) || ''))
  const [programacion, setProgramacion] = useState((task[F.programacion] as string) || '')
  const [horaCita,     setHoraCita]     = useState(floatToTime(task[F.horaCita]))
  const [placaCamion,  setPlacaCamion]  = useState(getPlacaDisplay(task[F.placaCamion]))
  const [placaCarreta, setPlacaCarreta] = useState(getPlacaDisplay(task[F.placaCarreta]))
  const [conductorId,  setConductorId]  = useState(String(m2oId(task[F.conductor]) || ''))
  const [refBooking,   setRefBooking]   = useState((task[F.refBooking] as string) || '')
  const [agencia,      setAgencia]      = useState((task[F.agencia] as string) || '')
  const [nContenedor,  setNContenedor]  = useState((task[F.nContenedor] as string) || '')
  const [esImport,     setEsImport]     = useState(Boolean(task[F.esImport]))

  // Quién devuelve el contenedor vacío — solo en el servicio de importación
  // original (no en la subtarea). Lo marca el conductor en la app al salir
  // del cliente, pero acá se puede definir o corregir antes. Con "Otro
  // conductor" Odoo crea la subtarea "Devolución de vacío" automáticamente.
  const muestraModalidad = !task.parent_id
    && detectTipoServicio(task as TaskTypeFlags) === 'importacion'
    && validFields.includes(MODALIDAD_DEVOLUCION_FIELD)
  const origModalidad = (task[MODALIDAD_DEVOLUCION_FIELD] as string) || ''
  const subtareaCreada = Boolean(task.x_studio_subtarea_de_devolucion_creada)
  const [modalidad, setModalidad] = useState(origModalidad)

  // Almacenes. El de devolución solo aplica a importación y a la subtarea de
  // devolución de vacío (es a donde el conductor lleva el contenedor vacío).
  // Igual que en Odoo, se define en el servicio original: la subtarea no
  // guarda uno propio, muestra el del padre (la API lo completa desde ahí) y
  // ahí queda de solo lectura.
  const tipoServicio = detectTipoServicio(task as TaskTypeFlags)
  const muestraDevolucion = (tipoServicio === 'importacion' || tipoServicio === 'devolucion_vacio')
    && validFields.includes(F.almDevolucion)
  const devolucionEditable = muestraDevolucion && !task.parent_id
  const [almRetiro,     setAlmRetiro]     = useState<Partner | false>(m2oPartner(task[F.almRetiro]))
  const [almDestino,    setAlmDestino]    = useState<Partner | false>(m2oPartner(task[F.almDestino]))
  const [almDevolucion, setAlmDevolucion] = useState<Partner | false>(m2oPartner(task[F.almDevolucion]))
  // Fecha máxima de devolución: igual que el almacén, se define en el
  // servicio original — la subtarea la muestra automáticamente desde el padre.
  const muestraFechaMaxDev = muestraDevolucion && validFields.includes(F.fechaMaxDevolucion)
  const [fechaMaxDev, setFechaMaxDev] = useState(odooDatetimeToInput(task[F.fechaMaxDevolucion]))
  const [tiempos, setTiempos] = useState<Record<string, string>>(() =>
    Object.fromEntries(hitos.map(h => [h.field, floatToTime(task[h.field])]))
  )
  const setTiempoField = (field: string, value: string) =>
    setTiempos(prev => ({ ...prev, [field]: value }))

  useEffect(() => {
    cargarCatalogos()
      .then(([condData, flotaData]) => {
        // Copia: el array viene del caché compartido y no se debe mutar
        const cList: Conductor[] = [...(condData.empleados ?? [])]
        const curCond = task[F.conductor]
        if (Array.isArray(curCond) && !cList.find(e => e.id === curCond[0])) {
          cList.unshift({ id: curCond[0] as number, name: curCond[1] as string })
        }
        setConductores(cList)
        setVehiculos(flotaData.vehiculos ?? [])
      })
      .catch(() => {})
      .finally(() => setLoadingLookups(false))
  }, [])

  const resolveVehicleWrite = (displayVal: string, isM2o: boolean): number | string | false => {
    if (!displayVal) return false
    const match = vehiculos.find(v => v.name === displayVal || v.license_plate === displayVal)
    if (match) return isM2o ? match.id : (match.name || match.license_plate)
    return displayVal // keep typed value if no match
  }

  // Campos que cambiaron respecto de Odoo (lo único que se guarda)
  const calcularCambios = (): Record<string, unknown> => {
    const orig = {
      stageId:      String(m2oId(task.stage_id) || ''),
      programacion: (task[F.programacion] as string) || '',
      horaCita:     floatToTime(task[F.horaCita]),
      placaCamion:  getPlacaDisplay(task[F.placaCamion]),
      placaCarreta: getPlacaDisplay(task[F.placaCarreta]),
      conductorId:  String(m2oId(task[F.conductor]) || ''),
      refBooking:   (task[F.refBooking] as string) || '',
      agencia:      (task[F.agencia] as string) || '',
      nContenedor:  (task[F.nContenedor] as string) || '',
      esImport:     Boolean(task[F.esImport]),
      tiempos: Object.fromEntries(hitos.map(h => [h.field, floatToTime(task[h.field])])) as Record<string, string>,
    }

    const fields: Record<string, unknown> = {}
    if (stageId !== orig.stageId && stageId) fields.stage_id = parseInt(stageId)
    if (programacion !== orig.programacion) fields[F.programacion] = programacion || false
    if (horaCita !== orig.horaCita) fields[F.horaCita] = timeToFloat(horaCita)
    if (placaCamion !== orig.placaCamion) fields[F.placaCamion] = resolveVehicleWrite(placaCamion, placaCamionIsM2o)
    if (placaCarreta !== orig.placaCarreta) fields[F.placaCarreta] = resolveVehicleWrite(placaCarreta, placaCarretaIsM2o)
    if (conductorId !== orig.conductorId && conductorId) fields[F.conductor] = parseInt(conductorId)
    if (refBooking !== orig.refBooking) fields[F.refBooking] = refBooking || false
    if (agencia !== orig.agencia) fields[F.agencia] = agencia || false
    if (nContenedor !== orig.nContenedor) fields[F.nContenedor] = nContenedor || false
    if (esImport !== orig.esImport) fields[F.esImport] = esImport
    const partnerId = (p: Partner | false) => (p ? p.id : false)
    if (partnerId(almRetiro) !== partnerId(m2oPartner(task[F.almRetiro]))) fields[F.almRetiro] = partnerId(almRetiro)
    if (partnerId(almDestino) !== partnerId(m2oPartner(task[F.almDestino]))) fields[F.almDestino] = partnerId(almDestino)
    if (devolucionEditable && partnerId(almDevolucion) !== partnerId(m2oPartner(task[F.almDevolucion]))) {
      fields[F.almDevolucion] = partnerId(almDevolucion)
    }
    if (devolucionEditable && muestraFechaMaxDev && fechaMaxDev !== odooDatetimeToInput(task[F.fechaMaxDevolucion])) {
      fields[F.fechaMaxDevolucion] = inputToOdooDatetime(fechaMaxDev)
    }
    if (muestraModalidad && modalidad && modalidad !== origModalidad) fields[MODALIDAD_DEVOLUCION_FIELD] = modalidad
    for (const h of hitos) {
      const val = tiempos[h.field] ?? ''
      if (val !== (orig.tiempos[h.field] ?? '')) fields[h.field] = timeToFloat(val)
    }
    return fields
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      const fields = calcularCambios()
      if (Object.keys(fields).length === 0) { onClose(); return }

      const res = await fetch('/api/servicios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, fields }),
      })
      const data = await res.json()
      if (!res.ok || !data.ok) throw new Error(data.error || 'Error al guardar')
      onSaved()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const confirmar = useConfirm()
  // Cerrar con Esc, clic afuera o «Cancelar» no tira los cambios sin avisar
  const cerrar = async () => {
    if (saving) return
    if (Object.keys(calcularCambios()).length > 0) {
      const ok = await confirmar({
        title: '¿Salir sin guardar?',
        description: 'Hay cambios en este servicio que todavía no se guardaron en Odoo.',
        confirmText: 'Salir sin guardar',
        cancelText: 'Seguir editando',
        destructive: true,
      })
      if (!ok) return
    }
    onClose()
  }

  const currentStage = stages.find(s => String(s.id) === stageId)

  return (
    <Dialog open onOpenChange={abierto => { if (!abierto) cerrar() }}>
      <DialogContent className="w-[calc(100vw-1rem)]! max-w-[calc(100vw-1rem)]! max-h-[92dvh] lg:w-[72vw]! lg:max-w-[72vw]! [&>button:last-child]:text-white overflow-hidden flex flex-col p-0 gap-0">
        <DialogTitle className="sr-only">{task.name as string}</DialogTitle>

        {/* ── Header ── */}
        <div className="bg-primary py-3 pl-5 pr-12 text-white shrink-0 flex items-center gap-3">
          <div className="p-1.5 bg-white/15 rounded-lg shrink-0">
            <Truck className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xs text-white/50 uppercase tracking-widest">Editar Servicio</p>
            <h2 className="text-sm font-semibold leading-tight truncate">{task.name as string}</h2>
          </div>
          {currentStage && (
            <span className={`text-xs font-semibold px-3 py-1 rounded-full border shrink-0 ${stageColor(currentStage.name)}`}>
              {currentStage.name}
            </span>
          )}
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4 bg-muted/20 sm:p-5">

          {/* ① PROGRAMACIÓN — banda prominente */}
          <div className="bg-background rounded-xl border p-4">
            <p className="text-2xs font-bold uppercase tracking-widest text-muted-foreground mb-3">① Programación</p>
            <div className="grid grid-cols-2 gap-3 items-end lg:grid-cols-5">
              <div className="space-y-1">
                <FieldLabel>Etapa</FieldLabel>
                <Select value={stageId} onValueChange={setStageId}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder="Etapa" />
                  </SelectTrigger>
                  <SelectContent>
                    {stages.map(s => (
                      <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <FieldLabel>Fecha Programación</FieldLabel>
                <Input type="date" value={programacion} onChange={e => setProgramacion(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <FieldLabel>Hora de Cita</FieldLabel>
                <Input type="time" value={horaCita} onChange={e => setHoraCita(e.target.value)} className="h-9 text-sm font-mono" />
              </div>
              <div className="col-span-2 space-y-1 lg:col-span-1">
                <FieldLabel>Cliente</FieldLabel>
                <ReadonlyField value={m2oName(task.partner_id)} />
              </div>
              <div className="space-y-1">
                <FieldLabel>Importación</FieldLabel>
                <div className="h-9 flex items-center gap-2 px-3 border rounded-md bg-background cursor-pointer"
                     onClick={() => setEsImport(v => !v)}>
                  <Checkbox checked={esImport} onCheckedChange={v => setEsImport(Boolean(v))} id="chk-import" />
                  <label htmlFor="chk-import" className="text-sm cursor-pointer select-none">
                    {esImport ? 'Sí' : 'No'}
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* ② VEHÍCULOS & CONDUCTOR | ③ DETALLES LOGÍSTICOS — side by side */}
          <div className="grid gap-4 lg:grid-cols-2">

            {/* Vehículos */}
            <div className="bg-background rounded-xl border p-4 space-y-3">
              <p className="text-2xs font-bold uppercase tracking-widest text-muted-foreground">② Vehículos y Conductor</p>
              <div className="space-y-1">
                <FieldLabel>Camión / Tracto</FieldLabel>
                {loadingLookups
                  ? <Input disabled placeholder="Cargando flota..." className="h-9 text-sm" />
                  : <PlacaSelect value={placaCamion} onChange={setPlacaCamion} vehiculos={vehiculos} listId="tractos-list" placeholder="Buscar placa..." />
                }
              </div>
              <div className="space-y-1">
                <FieldLabel>Carreta / Semirremolque</FieldLabel>
                {loadingLookups
                  ? <Input disabled placeholder="Cargando flota..." className="h-9 text-sm" />
                  : <PlacaSelect value={placaCarreta} onChange={setPlacaCarreta} vehiculos={vehiculos} listId="carretas-list" placeholder="Buscar placa..." />
                }
              </div>
              <div className="space-y-1">
                <FieldLabel>Conductor</FieldLabel>
                <Select value={conductorId} onValueChange={setConductorId} disabled={loadingLookups}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder={loadingLookups ? 'Cargando...' : 'Seleccionar conductor'} />
                  </SelectTrigger>
                  <SelectContent>
                    {conductores.map(c => (
                      <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {muestraModalidad && (
                <div className="space-y-1">
                  <FieldLabel>Devolución del contenedor vacío</FieldLabel>
                  <Select value={modalidad} onValueChange={setModalidad}>
                    <SelectTrigger className="h-9 text-sm">
                      <SelectValue placeholder="Sin definir (lo elige el conductor)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={MODALIDAD_MISMO_CONDUCTOR}>Lo devuelve el mismo conductor</SelectItem>
                      <SelectItem value={MODALIDAD_OTRO_CONDUCTOR}>Lo devuelve otro conductor</SelectItem>
                    </SelectContent>
                  </Select>
                  {modalidad === MODALIDAD_OTRO_CONDUCTOR && !subtareaCreada && (
                    <p className="text-xs text-muted-foreground leading-snug">
                      Al guardar se crea la subtarea &quot;Devolución de vacío&quot; con la misma fecha de este servicio, su almacén de devolución y su fecha máxima de devolución. Luego asígnale el conductor desde la tabla.
                    </p>
                  )}
                  {modalidad === MODALIDAD_MISMO_CONDUCTOR && origModalidad === MODALIDAD_OTRO_CONDUCTOR && subtareaCreada && (
                    <p className="text-xs text-warning-ink leading-snug">
                      La subtarea de devolución que ya se creó no se borra sola — elimínala en Odoo si ya no corresponde.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Detalles logísticos */}
            <div className="bg-background rounded-xl border p-4 space-y-3">
              <p className="text-2xs font-bold uppercase tracking-widest text-muted-foreground">③ Detalles Logísticos</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <FieldLabel>Referencia / Booking</FieldLabel>
                  <Input value={refBooking} onChange={e => setRefBooking(e.target.value)} className="h-9 text-sm" placeholder="Ej. 5031" />
                </div>
                <div className="space-y-1">
                  <FieldLabel>N° Contenedor</FieldLabel>
                  <Input value={nContenedor} onChange={e => setNContenedor(e.target.value.toUpperCase())} className="h-9 text-sm font-mono" placeholder="Ej. MSDU7771463" />
                </div>
              </div>
              <div className="space-y-1">
                <FieldLabel>Agencia</FieldLabel>
                <Input value={agencia} onChange={e => setAgencia(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <FieldLabel>Almacén de Retiro</FieldLabel>
                <PartnerSelect value={almRetiro} onChange={setAlmRetiro} placeholder="Buscar almacén..." />
              </div>
              {/* En la subtarea de devolución el destino es el almacén de
                  devolución (igual que en Odoo, que ahí no muestra Destino) */}
              {tipoServicio !== 'devolucion_vacio' && (
                <div className="space-y-1">
                  <FieldLabel>Almacén de Destino</FieldLabel>
                  <PartnerSelect value={almDestino} onChange={setAlmDestino} placeholder="Buscar almacén..." />
                </div>
              )}
              {muestraDevolucion && (
                <div className="space-y-1">
                  <FieldLabel>Almacén de Devolución (vacío)</FieldLabel>
                  {devolucionEditable ? (
                    <PartnerSelect
                      value={almDevolucion}
                      onChange={setAlmDevolucion}
                      placeholder="Buscar depósito..."
                      shortcut={{ label: 'Usar el mismo almacén de retiro', value: almRetiro }}
                    />
                  ) : (
                    <>
                      <ReadonlyField value={m2oName(task[F.almDevolucion])} />
                      <p className="text-2xs text-muted-foreground">Se toma del servicio original — para cambiarlo, edita ese servicio.</p>
                    </>
                  )}
                </div>
              )}
              {muestraFechaMaxDev && (
                <div className="space-y-1">
                  <FieldLabel>Fecha Máxima de Devolución</FieldLabel>
                  {devolucionEditable ? (
                    <>
                      <Input
                        type="datetime-local"
                        value={fechaMaxDev}
                        onChange={e => setFechaMaxDev(e.target.value)}
                        className="h-9 text-sm"
                      />
                      <p className="text-2xs text-muted-foreground">Si la devuelve otro conductor, la subtarea toma esta fecha automáticamente.</p>
                    </>
                  ) : (
                    <ReadonlyField value={formatOdooDatetime(task[F.fechaMaxDevolucionPadre] || task[F.fechaMaxDevolucion])} />
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ④ TIEMPOS OPERATIVOS — fondo diferenciado */}
          <div className="bg-background rounded-xl border border-info/30 dark:border-blue-900/40 p-4">
            <p className="text-2xs font-bold uppercase tracking-widest text-muted-foreground mb-3">
              ④ Tiempos Operativos · {tipoServicioLabelFor(task as TaskTypeFlags)}
            </p>
            <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-stretch">
              {hitos.map(h => (
                <div key={h.field} className="space-y-1 text-center">
                  <FieldLabel>{h.label}</FieldLabel>
                  <Input
                    type="time"
                    value={tiempos[h.field] ?? ''}
                    onChange={e => setTiempoField(h.field, e.target.value)}
                    className="h-9 text-sm font-mono text-center"
                  />
                  {h.foto !== 'no' && (
                    <p className="text-2xs text-warning-ink font-medium uppercase tracking-wide">Foto: {h.foto}</p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {error && (
            <div className="bg-destructive/10 border border-destructive/20 text-destructive text-xs rounded-lg px-3 py-2">
              {error}
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        <div className="border-t px-5 py-3 flex items-center justify-end sm:justify-between shrink-0 bg-background">
          <p className="hidden text-xs text-muted-foreground sm:block">Solo campos modificados → Odoo</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={cerrar} disabled={saving}>Cancelar</Button>
            <Button size="sm" onClick={handleSave} disabled={saving || loadingLookups} className="gap-2 min-w-[130px]">
              {saving
                ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Guardando...</>
                : <><Save className="h-3.5 w-3.5" /> Guardar en Odoo</>
              }
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
