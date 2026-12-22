'use client'

import { PageHeader } from '@/components/ui/page-header'
import { useConfirm } from '@/components/ui/confirm'
import { toast } from 'sonner'
import { urlArchivo } from '@/lib/archivos'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import {
  ChevronLeft, ChevronRight, RefreshCw, Truck, User, Phone, Mail, Briefcase,
  Calendar, Clock, Building2, Package, Hash, FileText, MapPin,
  IdCard, Globe, MapPinned, Camera, Link2, Copy, ExternalLink, Share2, CheckCircle,
} from 'lucide-react'
import { getHitosForTask, tipoServicioLabelFor } from '@/lib/servicios/hitos'
import { registrosPorStep, tiemposHitos } from '@/lib/servicios/fechasHitos'
import { vecinosDe, urlListaTrailers, type ServicioNav } from '@/lib/servicios/navegacion'
import { usePuedeEditarServicios } from '@/lib/servicios/usePuedeEditar'
import { AVISOS, avisoLejos, avisosDeMarca, demoraSubida, esHitoDeAlmacen, lugarEsperado, textoRechazo, type Aviso, type Marca } from '@/lib/servicios/marcas'
import { cargarMarcasDeServicio, cargarZonas, type Zonas } from '@/lib/servicios/marcasDatos'
import { CIERRE_TEXTO, finalizadoPorEtapa, type CerradoPor, type Cierre } from '@/lib/servicios/progreso'
import { UbicarLugarDialog, type PuntoAGuardar } from '@/components/UbicarLugarDialog'

// Flecha a otro servicio de la lista filtrada; deshabilitada en los extremos.
function NavButton({ servicio, label, icon: Icon }: { servicio: ServicioNav | null; label: string; icon: React.ElementType }) {
  const cls = 'inline-flex items-center justify-center h-8 w-8 rounded-md border transition-colors'
  if (!servicio) {
    return (
      <span className={`${cls} opacity-40 cursor-not-allowed`} title={label} aria-disabled="true">
        <Icon className="h-4 w-4" />
      </span>
    )
  }
  return (
    <Link href={`/servicios/trailers/${servicio.id}`} className={`${cls} hover:bg-muted/50`} title={`${label}: ${servicio.codigo}`} aria-label={label}>
      <Icon className="h-4 w-4" />
    </Link>
  )
}

interface OdooTaskDetail {
  id: number
  name: string
  stage_id: [number, string] | false
  partner_id: [number, string] | false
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
  x_studio_almacen_de_devolucion?: [number, string] | false
  x_studio_es_importacion: boolean
  x_studio_es_import?: boolean
  x_studio_es_export?: boolean
  x_studio_es_despacho?: boolean
  x_studio_es_itk?: boolean
  x_studio_es_isotanque_lleno?: boolean
  x_studio_es_isotanque_vacio?: boolean
  [key: string]: unknown
}

interface HitoFoto {
  hito_key: string
  hito_label: string
  foto_url: string
  created_at: string
}

interface Conductor {
  id: number
  name: string
  work_phone?: string | false
  mobile_phone?: string | false
  job_title?: string | false
  work_email?: string | false
}

interface Cliente {
  id: number
  name: string
  email?: string | false
  phone?: string | false
  mobile?: string | false
  vat?: string | false
  street?: string | false
  city?: string | false
  website?: string | false
}

interface LocationPoint { lat: number; lng: number }

interface AutoGeolink {
  tipo: 'individual' | 'conjunto'
  url: string
  expiraAt: string | null
  placas: string[]
  referenciaBooking: string | null
}

function formatOdooDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' })
}

function formatOdooTime(value: number | false | undefined): string {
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

function m2oName(value: [number, string] | false | undefined): string {
  if (!value) return '—'
  return value[1]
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

function InfoField({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
      <div className="min-w-0">
        <p className="text-2xs text-muted-foreground uppercase tracking-wide">{label}</p>
        <p className="text-sm font-medium truncate">{value}</p>
      </div>
    </div>
  )
}

export default function ServicioDetailPage() {
  const params = useParams()
  const id = params?.id as string

  const [task, setTask] = useState<OdooTaskDetail | null>(null)
  const [conductor, setConductor] = useState<Conductor | null>(null)
  const [cliente, setCliente] = useState<Cliente | null>(null)
  const [locations, setLocations] = useState<Record<number, LocationPoint>>({})
  const [registros, setRegistros] = useState<Record<number, string>>({})
  const [hitoFotos, setHitoFotos] = useState<HitoFoto[]>([])
  const [marcas, setMarcas] = useState<Marca[]>([])
  const [zonas, setZonas] = useState<Zonas>({ lugares: [], cocheras: [] })
  const [cierre, setCierre] = useState<{ por: Cierre; at: string | null } | null>(null)
  const [puntoAGuardar, setPuntoAGuardar] = useState<PuntoAGuardar | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [autoGeolinks, setAutoGeolinks] = useState<AutoGeolink[]>([])
  const [autoGeolinksLoading, setAutoGeolinksLoading] = useState(true)

  const fetchDetail = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/servicios?id=${id}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al cargar el servicio')
      setTask(data.task)
      setConductor(data.conductor)
      setCliente(data.cliente)
      setStages(data.stages ?? [])

      const supabase = createClient()
      const [{ data: locs }, { data: fotos }, marcasServicio, zonasActuales, { data: cierres }] = await Promise.all([
        supabase.from('service_locations').select('step_index, lat, lng, created_at').eq('task_id', id),
        supabase.from('conductor_servicio_hito_fotos')
          .select('hito_key, hito_label, foto_url, created_at')
          .eq('servicio_id', id)
          .order('created_at', { ascending: true }),
        cargarMarcasDeServicio(Number(id)),
        cargarZonas(),
        supabase.from('conductor_servicios_completados').select('cerrado_por, completado_at').eq('servicio_id', id)
          .order('completado_at', { ascending: true }),
      ])
      setMarcas(marcasServicio)
      setZonas(zonasActuales)
      const filas = (cierres ?? []) as { cerrado_por: CerradoPor | null; completado_at: string | null }[]
      const fila = filas.find(c => c.cerrado_por === 'conductor') ?? filas.find(c => c.cerrado_por)
      if (fila?.cerrado_por) setCierre({ por: fila.cerrado_por, at: fila.completado_at })
      else setCierre(cierres?.length === 0 && data.task && finalizadoPorEtapa(data.task) ? { por: 'etapa', at: null } : null)
      if (locs) {
        // Ordenadas por fecha: si un hito se marcó más de una vez, queda la última
        const ordenadas = [...locs].sort((x, y) => x.created_at.localeCompare(y.created_at))
        const map: Record<number, LocationPoint> = {}
        for (const l of ordenadas) map[l.step_index] = { lat: l.lat, lng: l.lng }
        setLocations(map)
        setRegistros(registrosPorStep(locs))
      }
      setHitoFotos(fotos ?? [])
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { if (id) fetchDetail() }, [id])

  // Cambio manual de etapa, igual que la barra de etapas de Odoo
  const [stages, setStages] = useState<{ id: number; name: string }[]>([])
  const [cambiandoEtapa, setCambiandoEtapa] = useState(false)
  const puedeEditar = usePuedeEditarServicios()
  // Volver a la tabla con los mismos filtros con que se dejó (sessionStorage:
  // se lee después de montar para no desalinear el render del servidor)
  const [volverHref, setVolverHref] = useState('/servicios/trailers')
  useEffect(() => { setVolverHref(urlListaTrailers()) }, [])
  const confirmar = useConfirm()
  const cambiarEtapa = async (stage: { id: number; name: string }) => {
    if (!task) return
    const codigo = task.name.includes(' - ') ? task.name.split(' - ')[0] : task.name
    if (!(await confirmar({ title: `¿Pasar ${codigo} a «${stage.name}»?`, description: 'El cambio se guarda en Odoo y lo verán todos los que siguen este servicio.', confirmText: 'Cambiar etapa' }))) return
    setCambiandoEtapa(true)
    try {
      const res = await fetch('/api/servicios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, fields: { stage_id: stage.id } }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'No se pudo cambiar la etapa')
      setTask((prev) => prev ? { ...prev, stage_id: [stage.id, stage.name] } : prev)
    } catch (e: unknown) {
      toast.error('No se pudo cambiar la etapa', { description: e instanceof Error ? e.message : String(e) })
    } finally {
      setCambiandoEtapa(false)
    }
  }

  const [vecinos, setVecinos] = useState<ReturnType<typeof vecinosDe>>(null)
  useEffect(() => { setVecinos(id ? vecinosDe(Number(id)) : null) }, [id])

  // Geoenlaces que la automatización vinculó específicamente a ESTE servicio
  // (individual y/o "en conjunto" — ver app/api/automatizacion/geoenlaces-auto).
  // Solo se muestran los vinculados a este servicio: un geoenlace que un usuario
  // creó a mano para el mismo camión es independiente y nunca se asigna acá.
  useEffect(() => {
    if (!id) return
    let cancelled = false
    setAutoGeolinksLoading(true)
    fetch(`/api/servicios/${id}/geoenlace-automatico`)
      .then((res) => res.json())
      .then((data) => { if (!cancelled) setAutoGeolinks(data.success ? data.geolinks : []) })
      .catch(() => { if (!cancelled) setAutoGeolinks([]) })
      .finally(() => { if (!cancelled) setAutoGeolinksLoading(false) })
    return () => { cancelled = true }
  }, [id])

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* silent */ }
  }
  const shareLink = async (url: string, label: string) => {
    if (navigator.share) {
      try { await navigator.share({ title: `Geoenlace ${label}`, url }) }
      catch (err) { if ((err as Error).name !== 'AbortError') copyLink(url) }
    } else {
      copyLink(url)
    }
  }

  const code = task ? (task.name.includes(' - ') ? task.name.split(' - ')[0] : task.name) : `Servicio #${id}`
  const stageName = task?.stage_id ? task.stage_id[1] : ''
  const conductorName = conductor?.name || m2oName(task?.x_studio_conductor)

  const rechazadas = marcas.filter(m => m.estado === 'rechazada')

  return (
    <div className="space-y-4">
      <UbicarLugarDialog
        punto={puntoAGuardar}
        onClose={() => setPuntoAGuardar(null)}
        onGuardado={lugar => setZonas(z => ({ ...z, lugares: [...z.lugares.filter(l => l.nombre !== lugar.nombre), lugar] }))}
      />
      {/* Breadcrumb */}
      <div className="flex items-center gap-1.5 text-sm flex-wrap">
        <Link href={volverHref} className="text-primary hover:underline font-medium">
          Servicios
        </Link>
        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">{loading ? '...' : `Servicio ${code}`}</span>
        {conductorName !== '—' && (
          <>
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">{conductorName}</span>
          </>
        )}
      </div>

      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader
          icon={Truck}
          title={loading ? 'Cargando…' : `Servicio ${code}`}
          description={stageName && (
            <span className="flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${stageDotColor(stageName)}`} aria-hidden />
              Etapa: {stageName}
            </span>
          )}
        />
        <div className="flex items-center gap-1.5">
        {vecinos && (
          <>
            <NavButton servicio={vecinos.anterior} label="Servicio anterior" icon={ChevronLeft} />
            <NavButton servicio={vecinos.siguiente} label="Servicio siguiente" icon={ChevronRight} />
          </>
        )}
        <button
          onClick={fetchDetail}
          disabled={loading}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium hover:bg-muted/50 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
        </div>
      </div>

      {task && stages.length > 0 && (
        <div className="flex overflow-x-auto rounded-lg border bg-card">
          {stages.map((s, i) => {
            const actual = task.stage_id && task.stage_id[0] === s.id
            return (
              <button
                key={s.id}
                type="button"
                disabled={!!actual || cambiandoEtapa || !puedeEditar}
                onClick={() => cambiarEtapa(s)}
                className={`relative shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${i > 0 ? 'border-l' : ''} ${
                  actual ? 'bg-primary text-primary-foreground' : puedeEditar ? 'hover:bg-muted/60 disabled:opacity-50' : 'cursor-default'
                }`}
                title={actual ? 'Etapa actual' : puedeEditar ? `Pasar a "${s.name}"` : s.name}
              >
                <span className={`w-2 h-2 rounded-full ${stageDotColor(s.name)}`} />
                {s.name}
              </button>
            )
          })}
        </div>
      )}

      {error && (
        <div className="bg-destructive/10 border border-destructive/20 text-destructive text-sm rounded-lg p-4">
          <strong>Error:</strong> {error}
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center py-20 text-muted-foreground text-sm gap-2">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Cargando detalle del servicio...
        </div>
      )}

      {!loading && !error && task && (
        <div className="space-y-4">
          {/* General info */}
          <div className="bg-card border rounded-xl shadow-sm p-4">
            <h3 className="text-sm font-bold mb-3 text-muted-foreground uppercase tracking-wide">Información General</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              <InfoField icon={User} label="Cliente" value={m2oName(task.partner_id)} />
              <InfoField icon={Calendar} label="F. Programación" value={formatDate(task.x_studio_fecha_de_la_programacin)} />
              <InfoField icon={Clock} label="Hora Cita" value={formatOdooTime(task.x_studio_hora_de_cita)} />
              <InfoField icon={Truck} label="Placa Camión" value={m2oName(task.x_studio_placa)} />
              <InfoField icon={Truck} label="Placa Carreta" value={m2oName(task.x_studio_placa_carreta)} />
              <InfoField icon={FileText} label="Ref/Booking" value={task.x_studio_referenciabooking || '—'} />
              <InfoField icon={Building2} label="Agencia" value={task.x_studio_agencia || '—'} />
              <InfoField icon={Hash} label="N° Contenedor" value={task.x_studio_nmero_de_contenedor || '—'} />
              <InfoField icon={Package} label="Almacén Retiro" value={m2oName(task.x_studio_almacen_de_retiro)} />
              <InfoField icon={Package} label="Almacén Destino" value={m2oName(task.x_studio_almacen_de_destino)} />
              <InfoField icon={FileText} label="Tipo de Servicio" value={tipoServicioLabelFor(task)} />
            </div>
          </div>

          {/* Geoenlace GPS */}
          <div className="bg-card border rounded-xl shadow-sm p-4 space-y-4">
            <h3 className="text-sm font-bold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5" />
              Geoenlace GPS
            </h3>

            {autoGeolinksLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Buscando geoenlace para este vehículo...
              </div>
            ) : autoGeolinks.length > 0 ? (
              autoGeolinks.map((g) => (
                <div key={g.url} className="space-y-2.5 pb-4 last:pb-0 border-b last:border-b-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 border rounded text-xs font-medium ${g.tipo === 'conjunto' ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/30 dark:text-indigo-400' : 'bg-primary/10 text-primary border-primary/20'}`}>
                        {g.tipo === 'conjunto' ? `SERVICIO EN CONJUNTO — ${g.referenciaBooking}` : 'Automático'}
                      </span>
                      {g.placas.map((p) => (
                        <span key={p} className="inline-flex items-center gap-1 px-2 py-0.5 bg-muted text-muted-foreground border rounded text-xs">
                          <Truck className="h-2.5 w-2.5" />
                          {p}
                        </span>
                      ))}
                      {g.expiraAt && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-success-soft dark:bg-emerald-950/30 text-success-ink dark:text-emerald-400 border border-success/30 dark:border-emerald-800 rounded text-xs">
                          <span className="h-1.5 w-1.5 rounded-full bg-success inline-block" />
                          Activo hasta {formatOdooDateTime(g.expiraAt)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button aria-label="Copiar enlace"
                        onClick={() => copyLink(g.url)}
                        title="Copiar enlace"
                        className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-md border hover:bg-muted/50 transition-colors"
                      >
                        {copied ? <CheckCircle className="h-3.5 w-3.5 text-success-ink" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                      <a
                        href={g.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir en pestaña nueva"
                        className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-md border hover:bg-muted/50 transition-colors"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      <button aria-label="Compartir"
                        onClick={() => shareLink(g.url, g.placas.join(', '))}
                        title="Compartir"
                        className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-md border hover:bg-muted/50 transition-colors"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="rounded-lg overflow-hidden border">
                    <iframe
                      key={g.url}
                      src={g.url}
                      className="w-full h-[420px] border-0"
                      loading="lazy"
                      title={`Seguimiento GPS ${g.placas.join(', ')}`}
                    />
                  </div>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                Este servicio todavía no tiene geoenlace. Se crea automáticamente 3h antes de su hora de cita, o apenas el conductor lo inicia.
              </p>
            )}
          </div>

          {/* Cliente */}
          <div className="bg-card border rounded-xl shadow-sm p-4">
            <h3 className="text-sm font-bold mb-3 text-muted-foreground uppercase tracking-wide">Cliente</h3>
            {!cliente ? (
              <p className="text-sm text-muted-foreground">Sin información adicional del cliente.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                <InfoField icon={User} label="Nombre" value={cliente.name || '—'} />
                <InfoField icon={Mail} label="Correo" value={cliente.email || '—'} />
                <InfoField icon={Phone} label="Teléfono" value={cliente.phone || cliente.mobile || '—'} />
                <InfoField icon={IdCard} label="RUC/VAT" value={cliente.vat || '—'} />
                <InfoField icon={MapPinned} label="Dirección" value={cliente.street || '—'} />
                <InfoField icon={Building2} label="Ciudad" value={cliente.city || '—'} />
                <InfoField icon={Globe} label="Sitio Web" value={cliente.website || '—'} />
              </div>
            )}
          </div>

          {/* Conductor */}
          <div className="bg-card border rounded-xl shadow-sm p-4">
            <h3 className="text-sm font-bold mb-3 text-muted-foreground uppercase tracking-wide">Conductor</h3>
            {conductorName === '—' ? (
              <p className="text-sm text-muted-foreground">Sin conductor asignado.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <InfoField icon={User} label="Nombre" value={conductorName} />
                <InfoField icon={Briefcase} label="Cargo" value={conductor?.job_title || '—'} />
                <InfoField icon={Phone} label="Teléfono" value={conductor?.mobile_phone || conductor?.work_phone || '—'} />
                <InfoField icon={Mail} label="Correo" value={conductor?.work_email || '—'} />
              </div>
            )}
          </div>

          {/* Tiempos operativos */}
          <div className="bg-card border rounded-xl shadow-sm p-4">
            <h3 className="text-sm font-bold mb-3 text-muted-foreground uppercase tracking-wide">
              Tiempos Operativos · {tipoServicioLabelFor(task)}
            </h3>
            {cierre && (
              <p className="mb-3 text-xs text-muted-foreground">
                {CIERRE_TEXTO[cierre.por].largo}{cierre.at && ` el ${formatOdooDateTime(cierre.at)}`}
              </p>
            )}
            {rechazadas.length > 0 && (
              <div className="mb-3 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive space-y-1">
                <p className="font-semibold">Marcas que no se guardaron en Odoo</p>
                {rechazadas.map(m => (
                  <p key={m.id}>
                    {m.hito_label ?? (m.accion === 'cierre' ? 'Cierre del servicio' : 'Quién hace la devolución')}
                    {m.valor !== null && <span className="font-mono font-bold"> {formatOdooTime(m.valor)}</span>}
                    {' '}· marcado el {formatOdooDateTime(m.capturado_at)} · {textoRechazo(m.error)}
                  </p>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(() => {
                const hitos = getHitosForTask(task)
                const fechas = tiemposHitos(
                  hitos.map(h => task[h.field] as number | false),
                  task.x_studio_fecha_de_la_programacin,
                  registros,
                  step => hitos[step].key === 'servicio_finalizado',
                )
                return hitos.map((hito, step) => {
                const time = formatOdooTime(task[hito.field] as number | false)
                const loc = locations[step]
                const f = fechas[step]
                // La última marca válida de este hito: es la que quedó en Odoo
                const marca = marcas.filter(m => m.hito_key === hito.key && m.estado === 'ok').at(-1)
                const esperado = lugarEsperado(task, hito.key)
                const avisos: Aviso[] = marca
                  ? avisosDeMarca(marca, esperado ?? marca.lugar_esperado, zonas.lugares, zonas.cocheras)
                  : []
                // Marcas de antes de este control: solo tienen el punto del mapa
                const lejos = !marca && loc ? avisoLejos(loc, hito.key, esperado, zonas.lugares, zonas.cocheras) : null
                if (lejos) avisos.push({ tipo: 'lejos', texto: lejos })
                const demora = marca && marca.accion === 'marca' ? demoraSubida(marca) : null
                return (
                  <div key={hito.key} className="border rounded-lg overflow-hidden">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-muted/40">
                      <span className="text-xs font-medium">{hito.label}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {f && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-2xs font-semibold tabular-nums ${f.real ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground italic'}`}
                            title={f.real
                              ? 'Fecha real en que el conductor marcó el hito'
                              : 'Fecha estimada: el hito no tiene ubicación registrada, se calcula desde la fecha de programación'}
                          >
                            {f.fecha.slice(8, 10)}/{f.fecha.slice(5, 7)}
                          </span>
                        )}
                        <span className="text-xs font-mono font-bold">{time}</span>
                      </span>
                    </div>
                    {loc ? (
                      <a
                        href={`https://maps.google.com/?q=${loc.lat},${loc.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir en Google Maps"
                      >
                        <iframe
                          className="w-full h-32 border-0"
                          loading="lazy"
                          src={`https://www.google.com/maps?q=${loc.lat},${loc.lng}&z=15&output=embed`}
                        />
                      </a>
                    ) : (
                      <div className="flex items-center justify-center h-16 text-xs text-muted-foreground gap-1.5">
                        <MapPin className="h-3.5 w-3.5" />
                        Sin ubicación registrada
                      </div>
                    )}
                    {(avisos.length > 0 || demora) && (
                      <div className="space-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
                        {avisos.map(a => (
                          <p key={a.tipo} className="flex items-start gap-1.5">
                            <span className={`shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold ${AVISOS[a.tipo].clase}`}>{AVISOS[a.tipo].label}</span>
                            <span>{a.texto}</span>
                          </p>
                        ))}
                        {demora && marca && <p>Llegó al sistema el {formatOdooDateTime(marca.recibido_at)} ({demora})</p>}
                      </div>
                    )}
                    {puedeEditar && loc && esperado && esHitoDeAlmacen(hito.key) && (
                      <button
                        type="button"
                        onClick={() => setPuntoAGuardar({
                          nombre: esperado, lat: loc.lat, lng: loc.lng,
                          actual: zonas.lugares.find(l => l.nombre === esperado) ?? null,
                        })}
                        className="w-full border-t px-3 py-1.5 text-left text-2xs font-medium text-primary hover:bg-muted/50"
                      >
                        {zonas.lugares.some(l => l.nombre === esperado) ? 'Cambiar' : 'Guardar'} ubicación de {esperado}
                      </button>
                    )}
                  </div>
                )
                })
              })()}
            </div>
          </div>

          {/* Fotos de hitos */}
          {hitoFotos.length > 0 && (
            <div className="bg-card border rounded-xl shadow-sm p-4">
              <h3 className="text-sm font-bold mb-3 text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                <Camera className="h-3.5 w-3.5" />
                Evidencia Fotográfica ({hitoFotos.length})
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {hitoFotos.map((f, i) => (
                  <a
                    key={`${f.hito_key}-${i}`}
                    href={urlArchivo(f.foto_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="border rounded-lg overflow-hidden hover:opacity-90 transition-opacity"
                  >
                    <img src={urlArchivo(f.foto_url)} alt={f.hito_label} className="w-full h-64 object-contain bg-muted/30" />
                    <p className="text-xs font-medium px-2 py-1.5 bg-muted/40 truncate" title={f.hito_label}>
                      {f.hito_label}
                    </p>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
