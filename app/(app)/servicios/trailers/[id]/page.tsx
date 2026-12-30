'use client'

import { useConfirm } from '@/components/ui/confirm'
import { toast } from 'sonner'
import { urlArchivo } from '@/lib/archivos'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Building2, Camera, ChevronLeft, ChevronRight, Package, Pencil, RefreshCw, User } from 'lucide-react'
import { tipoServicioLabelFor } from '@/lib/servicios/hitos'
import { registrosPorStep } from '@/lib/servicios/fechasHitos'
import { vecinosDe, urlListaTrailers, type ServicioNav } from '@/lib/servicios/navegacion'
import { usePuedeEditarServicios } from '@/lib/servicios/usePuedeEditar'
import type { Marca } from '@/lib/servicios/marcas'
import { cargarMarcasDeServicio, cargarZonas, type Zonas } from '@/lib/servicios/marcasDatos'
import { finalizadoPorEtapa, type CerradoPor, type Cierre } from '@/lib/servicios/progreso'
import { separarVehiculo } from '@/lib/servicios/placa'
import { BarraEtapas } from '@/components/servicio-detalle/BarraEtapas'
import { CabeceraServicio } from '@/components/servicio-detalle/CabeceraServicio'
import { stageDotColor } from '@/components/servicio-detalle/etapaColor'
import { formatDate, formatOdooTime } from '@/components/servicio-detalle/formato'
import { GeoenlacesServicio, type AutoGeolink } from '@/components/servicio-detalle/GeoenlacesServicio'
import { Dato, Panel } from '@/components/servicio-detalle/Panel'
import { RecorridoServicio } from '@/components/servicio-detalle/RecorridoServicio'
import { ServiciosEditModal } from '@/components/ServiciosEditModal'
import { UbicarLugarDialog, type PuntoAGuardar } from '@/components/UbicarLugarDialog'

// Flecha a otro servicio de la lista filtrada; deshabilitada en los extremos.
function NavButton({ servicio, label, icon: Icon }: { servicio: ServicioNav | null; label: string; icon: React.ElementType }) {
  const cls = 'inline-flex items-center justify-center h-9 w-9 rounded-md border transition-colors'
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

function m2oName(value: [number, string] | false | undefined): string | null {
  return value ? value[1] : null
}

/** Para el enlace de llamada: Odoo guarda los teléfonos con espacios y guiones. */
const soloTelefono = (tel: string | null) => tel?.replace(/[^\d+]/g, '') ?? ''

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
      setValidFields(data.validFields ?? [])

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
  const [validFields, setValidFields] = useState<string[]>([])
  const [editando, setEditando] = useState(false)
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

  const code = task ? (task.name.includes(' - ') ? task.name.split(' - ')[0] : task.name) : `Servicio #${id}`
  const stageName = task?.stage_id ? task.stage_id[1] : ''
  const conductorName = conductor?.name || m2oName(task?.x_studio_conductor)
  const telConductor = conductor?.mobile_phone || conductor?.work_phone || null
  const telCliente = cliente?.phone || cliente?.mobile || null

  return (
    <div className="space-y-4">
      <UbicarLugarDialog
        punto={puntoAGuardar}
        onClose={() => setPuntoAGuardar(null)}
        onGuardado={lugar => setZonas(z => ({ ...z, lugares: [...z.lugares.filter(l => l.nombre !== lugar.nombre), lugar] }))}
      />
      {editando && task && (
        <ServiciosEditModal
          task={task}
          validFields={validFields}
          stages={stages}
          onClose={() => setEditando(false)}
          onSaved={() => { setEditando(false); toast.success('Cambios guardados'); fetchDetail() }}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <Link href={volverHref} className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary hover:underline">
          <ChevronLeft className="h-4 w-4" aria-hidden /> Servicios
        </Link>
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
            aria-label="Actualizar"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors hover:bg-muted/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
            <span className="hidden sm:inline">Actualizar</span>
          </button>
          {puedeEditar && (
            <button
              onClick={() => setEditando(true)}
              disabled={loading || !task || validFields.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive-soft p-4 text-sm text-destructive-ink">
          <strong>Error:</strong> {error}
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
          Cargando detalle del servicio...
        </div>
      )}

      {!loading && !error && task && (
        <>
          <CabeceraServicio
            codigo={code}
            cliente={m2oName(task.partner_id) ?? 'Sin cliente'}
            tipo={tipoServicioLabelFor(task)}
            etapa={stageName}
            etapaColor={stageDotColor(stageName)}
            camion={separarVehiculo(task.x_studio_placa)}
            carreta={separarVehiculo(task.x_studio_placa_carreta)}
            fecha={formatDate(task.x_studio_fecha_de_la_programacin)}
            hora={formatOdooTime(task.x_studio_hora_de_cita)}
            conductor={conductorName ?? 'Sin asignar'}
          />

          {stages.length > 0 && (
            <BarraEtapas
              etapas={stages}
              actualId={task.stage_id ? task.stage_id[0] : null}
              puedeEditar={puedeEditar}
              cambiando={cambiandoEtapa}
              onCambiar={cambiarEtapa}
            />
          )}

          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="min-w-0 space-y-4 lg:order-2">
              <Panel titulo="Carga y ruta" icon={Package}>
                <dl className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Dato label="N° de contenedor" valor={task.x_studio_nmero_de_contenedor} />
                    <Dato label="Ref/Booking" valor={task.x_studio_referenciabooking} />
                  </div>
                  <Dato label="Agencia" valor={task.x_studio_agencia} />
                  <Dato label="Almacén de retiro" valor={m2oName(task.x_studio_almacen_de_retiro)} />
                  <Dato label="Almacén de destino" valor={m2oName(task.x_studio_almacen_de_destino)} />
                  {task.x_studio_almacen_de_devolucion && (
                    <Dato label="Almacén de devolución" valor={m2oName(task.x_studio_almacen_de_devolucion)} />
                  )}
                </dl>
              </Panel>

              <Panel titulo="Conductor" icon={User}>
                {!conductorName ? <p className="text-sm text-muted-foreground">Sin conductor asignado.</p> : (
                  <dl className="space-y-3">
                    <Dato label="Nombre" valor={conductorName} />
                    <Dato label="Teléfono" valor={telConductor} href={`tel:${soloTelefono(telConductor)}`} />
                    {conductor?.job_title && <Dato label="Cargo" valor={conductor.job_title} />}
                    {conductor?.work_email && <Dato label="Correo" valor={conductor.work_email} href={`mailto:${conductor.work_email}`} />}
                  </dl>
                )}
              </Panel>

              <Panel titulo="Cliente" icon={Building2}>
                {!cliente ? <p className="text-sm text-muted-foreground">Sin información adicional del cliente.</p> : (
                  <dl className="space-y-3">
                    <Dato label="Nombre" valor={cliente.name} />
                    <Dato label="RUC" valor={cliente.vat} />
                    <Dato label="Teléfono" valor={telCliente} href={`tel:${soloTelefono(telCliente)}`} />
                    {cliente.email && <Dato label="Correo" valor={cliente.email} href={`mailto:${cliente.email}`} />}
                    {(cliente.street || cliente.city) && (
                      <Dato label="Dirección" valor={[cliente.street, cliente.city].filter(Boolean).join(', ')} />
                    )}
                    {cliente.website && <Dato label="Sitio web" valor={cliente.website} />}
                  </dl>
                )}
              </Panel>
            </div>

            <div className="min-w-0 space-y-4 lg:order-1 lg:col-span-2">
              <RecorridoServicio
                key={task.id}
                task={task}
                locations={locations}
                registros={registros}
                marcas={marcas}
                zonas={zonas}
                cierre={cierre}
                puedeEditar={puedeEditar}
                onUbicar={setPuntoAGuardar}
              />

              <GeoenlacesServicio geolinks={autoGeolinks} cargando={autoGeolinksLoading} />

              {hitoFotos.length > 0 && (
                <Panel titulo="Fotos" icon={Camera} extra={`${hitoFotos.length} en total`}>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {hitoFotos.map((f, i) => (
                      <a
                        key={`${f.hito_key}-${i}`}
                        href={urlArchivo(f.foto_url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="overflow-hidden rounded-lg border border-border/60 transition-opacity hover:opacity-90"
                      >
                        <img src={urlArchivo(f.foto_url)} alt={f.hito_label} loading="lazy" className="h-48 w-full bg-muted/30 object-contain sm:h-56" />
                        <p className="px-2.5 py-2 text-xs font-medium">{f.hito_label}</p>
                      </a>
                    ))}
                  </div>
                </Panel>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
