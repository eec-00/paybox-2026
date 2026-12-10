'use client'

import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/page-header'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  RefreshCw, Wallet, ChevronLeft, ChevronRight, ChevronDown, AlertTriangle, Loader2, Info, ExternalLink, AlarmClock,
  Trophy, UtensilsCrossed, Moon, Undo2, MapPin, Truck, Gauge, Receipt, PackageX, CalendarClock, CalendarHeart, Sparkles, FileDown,
} from 'lucide-react'
import {
  VIGENCIA_REGLAS_NOV, rangoSemanaPago, sabadoDe, servicioCodigo,
  type AsistenciaPago, type DevolucionPago, type GastoPago, type PernoctePago, type ServicioPago, type TarifaAprobada,
} from '@/lib/pruebas/pagosConductores'
import {
  CONCEPTO_LABEL, calcularAdicionales, esFinalizado, horaLabel, totalAdicionales, type Adicional, type EstadoAdicional,
} from '@/lib/pruebas/adicionalesConductores'
import { VERSION_TARIFARIO, entradaDesdeOdoo, simularTarifa, type LineaMotor, type PropuestaTarifa } from '@/lib/pruebas/motorZonas'
import { ErrorCarga } from '@/components/ui/alert'
import { BotonPonerPrecio } from '@/components/MotorZonasPanel'
import { TarifaDialog, precioAEditar, type PrecioAEditar } from '@/components/TarifaDialog'
import { armarReporte } from '@/lib/pruebas/reporteSemanal'
import { toast } from 'sonner'

const VERSION_NUEVAS = VIGENCIA_REGLAS_NOV.split('-').reverse().join('/')

function formatFecha(value: string | false | null): string {
  if (!value) return '—'
  const [y, m, d] = value.split('-')
  return `${d}/${m}/${y}`
}

function soles(n: number): string {
  return `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const ESTADO_BADGE: Record<EstadoAdicional, { label: string; clase: string }> = {
  simulado: { label: 'Simulado', clase: 'bg-amber-100 text-amber-800' },
  requiere_revision: { label: 'Requiere revisión', clase: 'bg-red-100 text-red-800' },
  pagado: { label: 'Ya pagado', clase: 'bg-slate-200 text-slate-700' },
}

function Estado({ estado }: { estado: EstadoAdicional }) {
  const b = ESTADO_BADGE[estado]
  return <span className={`rounded-full px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide whitespace-nowrap ${b.clase}`}>{b.label}</span>
}

/** Una línea de tarifa base del motor para un conductor (principal o retorno) */
interface FilaTarifa { servicio: ServicioPago; linea: LineaMotor; motivo: string | null; propuesta: PropuestaTarifa | null }

interface ResumenConductor {
  key: string
  conductor: string
  tarifas: FilaTarifa[]
  servicios: number
  enRevision: number
  subtotal: number
  adicionales: Adicional[]
  totalAdicionales: number
}

export function PagosConductoresSection() {
  const [servicios, setServicios] = useState<ServicioPago[]>([])
  const [devoluciones, setDevoluciones] = useState<DevolucionPago[]>([])
  const [asistencias, setAsistencias] = useState<AsistenciaPago[]>([])
  const [gastos, setGastos] = useState<GastoPago[]>([])
  const [pernoctes, setPernoctes] = useState<PernoctePago[]>([])
  const [tarifasAprobadas, setTarifasAprobadas] = useState<TarifaAprobada[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sabado, setSabado] = useState(() => sabadoDe(new Date()))
  const [soloFinalizados, setSoloFinalizados] = useState(true)
  const [abiertos, setAbiertos] = useState<string[]>([])
  const [detalle, setDetalle] = useState<{ adicional: Adicional; conductor: string } | null>(null)

  const semana = useMemo(() => rangoSemanaPago(sabado), [sabado])
  const [editarPrecio, setEditarPrecio] = useState<PrecioAEditar | null>(null)
  const ponerPrecio = (p: PropuestaTarifa) => setEditarPrecio(precioAEditar(p.zona, p.distrito, p.producto, tarifasAprobadas, p.fecha, p.almacenId, p.almacen))

  const fetchData = async ({ start, end }: { start: string; end: string }) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/pruebas/pagos-conductores?start=${start}&end=${end}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al cargar servicios')
      setServicios(data.servicios ?? [])
      setDevoluciones(data.devoluciones ?? [])
      setAsistencias(data.asistencias ?? [])
      setGastos(data.gastos ?? [])
      setPernoctes(data.pernoctes ?? [])
      setTarifasAprobadas(data.tarifasAprobadas ?? [])
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
      setServicios([])
      setDevoluciones([])
      setAsistencias([])
      setGastos([])
      setPernoctes([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchData(semana) }, [semana])

  const visibles = useMemo(
    () => soloFinalizados ? servicios.filter(s => esFinalizado(s.etapa)) : servicios,
    [servicios, soloFinalizados],
  )

  const resumen = useMemo(() => {
    const porConductor = new Map<string, ResumenConductor>()
    const obtener = (id: number | null, nombre: string | null) => {
      const key = id ? String(id) : 'sin'
      let r = porConductor.get(key)
      if (!r) {
        r = { key, conductor: nombre ?? 'Sin conductor', tarifas: [], servicios: 0, enRevision: 0, subtotal: 0, adicionales: [], totalAdicionales: 0 }
        porConductor.set(key, r)
      }
      return r
    }

    // Tarifa base: una línea por tramo y conductor (A principal, B retorno Crosland)
    for (const s of visibles) {
      const res = simularTarifa(entradaDesdeOdoo(s, devoluciones), tarifasAprobadas)
      for (const linea of res.lineas) {
        const r = obtener(linea.conductorId, linea.conductor)
        const simulada = linea.estado === 'simulado' && res.estado === 'simulado'
        r.tarifas.push({ servicio: s, linea, motivo: simulada ? null : (res.motivos[0] ?? 'Requiere revisión'), propuesta: linea.tramo === 'principal' ? res.propuesta : null })
        if (linea.tramo === 'principal') r.servicios++
        if (simulada) r.subtotal += linea.monto!
        else r.enRevision++
      }
    }

    // Adicionales (guía v1.0): también para quien solo hizo devoluciones de otros
    for (const d of devoluciones) if (d.conductorId && d.conductorId !== d.padreConductorId) obtener(d.conductorId, d.conductor)
    for (const p of pernoctes) if (p.conductorId) obtener(p.conductorId, p.conductor)
    for (const r of Array.from(porConductor.values())) {
      if (r.key === 'sin') continue
      const conductorId = Number(r.key)
      r.adicionales = calcularAdicionales({
        servicios: visibles.filter(s => s.conductorId === conductorId), devoluciones, todos: servicios,
        conductorId, asistencias, gastos, pernoctes,
        tarifasBase: r.tarifas.map(t => ({
          servicioId: t.servicio.id, servicio: servicioCodigo(t.servicio.name), fecha: t.servicio.fecha || null,
          monto: t.motivo ? null : t.linea.monto,
        })),
      })
      r.totalAdicionales = totalAdicionales(r.adicionales)
      r.enRevision += r.adicionales.filter(a => a.estado === 'requiere_revision').length
    }
    return Array.from(porConductor.values()).sort((a, b) => a.conductor.localeCompare(b.conductor))
  }, [visibles, servicios, devoluciones, asistencias, gastos, pernoctes, tarifasAprobadas])

  const totalServicios = resumen.reduce((s, r) => s + r.servicios, 0)
  const totalRevision = resumen.reduce((s, r) => s + r.enRevision, 0)
  const totalSubtotal = resumen.reduce((s, r) => s + r.subtotal, 0)
  const totalAdic = resumen.reduce((s, r) => s + r.totalAdicionales, 0)

  const [descargando, setDescargando] = useState(false)
  const descargarPdfs = async () => {
    const conductores = resumen.filter(r => r.key !== 'sin')
    if (conductores.length === 0) return
    setDescargando(true)
    try {
      const { zipReportes } = await import('@/lib/pruebas/reportePdf')
      const reportes = conductores.map(r => armarReporte({
        conductorId: Number(r.key), conductor: r.conductor, rango: semana,
        tarifas: r.tarifas, adicionales: r.adicionales, servicios, devoluciones,
      }))
      const zip = await zipReportes(reportes, semana)
      const url = URL.createObjectURL(zip)
      const a = document.createElement('a')
      a.href = url
      a.download = `pagos-conductores_${semana.start}_al_${semana.end}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      toast.success(`Se descargaron ${reportes.length} PDF${reportes.length === 1 ? '' : 's'} de conductores`)
    } catch (e: unknown) {
      console.error('PDFs de pagos:', e)
      toast.error('No se pudieron generar los PDFs. Intenta de nuevo.')
    } finally {
      setDescargando(false)
    }
  }

  const moverSemana = (dias: number) => {
    const d = new Date(sabado)
    d.setDate(d.getDate() + dias)
    setSabado(d)
  }
  const toggle = (key: string) =>
    setAbiertos(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key])

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Wallet}
        title="Pagos a conductores"
        badge={<Badge variant="warning">Prueba</Badge>}
        description="Liquidación simulada · tarifa base y adicionales"
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline" size="sm" onClick={descargarPdfs} className="h-8 gap-1.5"
              disabled={loading || descargando || !resumen.some(r => r.key !== 'sin')}
              title="Un ZIP con un PDF por conductor: resumen de pagos, adicionales y estadísticas de la semana"
            >
              {descargando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
              Descargar PDFs
            </Button>
            <Button variant="outline" size="sm" onClick={() => fetchData(semana)} disabled={loading} className="h-8 gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </Button>
          </div>
        }
      />

      <div className="flex items-center gap-2 flex-wrap">
        <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => moverSemana(-7)} aria-label="Semana anterior">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <p className="text-sm font-semibold tabular-nums">
          Sábado {formatFecha(semana.start)} — Viernes {formatFecha(semana.end)}
        </p>
        <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => moverSemana(7)} aria-label="Semana siguiente">
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="sm" className="h-8" onClick={() => setSabado(sabadoDe(new Date()))}>
          Esta semana
        </Button>
        <label className="ml-2 flex items-center gap-2 text-sm cursor-pointer select-none">
          <input type="checkbox" checked={soloFinalizados} onChange={e => setSoloFinalizados(e.target.checked)} className="h-4 w-4" />
          Solo servicios finalizados
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl border bg-card/40 border-border/50 p-3">
          <p className="text-2xl font-extrabold tabular-nums">{resumen.length}</p>
          <p className="text-xs text-muted-foreground font-medium">Conductores</p>
        </div>
        <div className="rounded-xl border bg-card/40 border-border/50 p-3">
          <p className="text-2xl font-extrabold tabular-nums">{totalServicios}</p>
          <p className="text-xs text-muted-foreground font-medium">Servicios</p>
        </div>
        <div className={`rounded-xl border p-3 ${totalRevision > 0 ? 'border-red-200 bg-red-50/60' : 'bg-card/40 border-border/50'}`}>
          <p className="text-2xl font-extrabold tabular-nums">{totalRevision}</p>
          <p className="text-xs text-muted-foreground font-medium">Líneas en revisión</p>
        </div>
        <div className="rounded-xl border bg-card/40 border-border/50 p-3">
          <p className="text-2xl font-extrabold tabular-nums">{soles(totalAdic)}</p>
          <p className="text-xs text-muted-foreground font-medium">Adicionales simulados</p>
        </div>
        <div className="rounded-xl border bg-card/40 border-border/50 p-3">
          <p className="text-2xl font-extrabold tabular-nums">{soles(totalSubtotal + totalAdic)}</p>
          <p className="text-xs text-muted-foreground font-medium">Total simulado de la semana</p>
        </div>
      </div>

      {error && <ErrorCarga titulo="No se pudo cargar la semana" mensaje={error} onRetry={() => fetchData(semana)} />}

      <div className="rounded-xl border overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Conductor</TableHead>
              <TableHead className="text-right">Servicios</TableHead>
              <TableHead className="text-right">En revisión</TableHead>
              <TableHead className="text-right">Tarifa base</TableHead>
              <TableHead className="text-right">Adicionales</TableHead>
              <TableHead className="text-right">Total simulado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </TableCell>
              </TableRow>
            ) : resumen.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                  {error ? 'Sin datos: la semana no se pudo cargar.' : 'No hay servicios en esta semana.'}
                </TableCell>
              </TableRow>
            ) : (
              resumen.map(r => {
                const abierto = abiertos.includes(r.key)
                return (
                  <Fragment key={r.key}>
                    <TableRow className="cursor-pointer hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" tabIndex={0} aria-expanded={abierto} onClick={() => toggle(r.key)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(r.key) } }}>
                      <TableCell className="text-sm font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          {abierto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          {r.conductor}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.servicios}</TableCell>
                      <TableCell className={`text-right tabular-nums ${r.enRevision > 0 ? 'text-red-700 font-semibold' : 'text-muted-foreground'}`}>
                        {r.enRevision || '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.subtotal ? soles(r.subtotal) : '—'}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.totalAdicionales ? soles(r.totalAdicionales) : '—'}</TableCell>
                      <TableCell className="text-right tabular-nums font-bold">{soles(r.subtotal + r.totalAdicionales)}</TableCell>
                    </TableRow>
                    {abierto && (
                      <TableRow className="bg-muted/20 hover:bg-muted/20">
                        <TableCell colSpan={6} className="p-0">
                          <div className="space-y-3 py-3 pl-8 pr-3">
                          {r.tarifas.length > 0 && (
                            <BloqueDesglose
                              tono="servicios" titulo="Pago por servicios" subtitulo="Tarifa base de cada servicio"
                              cantidad={r.tarifas.length} total={r.subtotal}
                            >
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="pl-4">Servicio</TableHead>
                                  <TableHead>Fecha</TableHead>
                                  <TableHead>Cliente</TableHead>
                                  <TableHead>Tipo · zona</TableHead>
                                  <TableHead>Tarifa base</TableHead>
                                  <TableHead className="text-right">Monto</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {r.tarifas.map(({ servicio: s, linea, motivo, propuesta }) => (
                                  <TableRow key={`${s.id}-${linea.tramo}`} className={motivo ? 'bg-red-50/40' : undefined}>
                                    <TableCell className="pl-4 font-mono text-xs font-semibold whitespace-nowrap">
                                      {servicioCodigo(s.name)}
                                      {linea.tramo === 'retorno' && <span className="ml-1 font-sans text-2xs font-normal text-muted-foreground">(retorno)</span>}
                                    </TableCell>
                                    <TableCell className="text-xs whitespace-nowrap">{formatFecha(s.fecha)}</TableCell>
                                    <TableCell className="text-xs max-w-[200px] truncate" title={s.cliente ?? ''}>{s.cliente ?? '—'}</TableCell>
                                    <TableCell className="text-xs whitespace-nowrap">
                                      {[s.atributos.tipoServicio, s.atributos.modalidad, s.atributos.tipoCarga, s.atributos.zona].filter(Boolean).join(' · ') || '—'}
                                    </TableCell>
                                    <TableCell className="text-xs whitespace-normal min-w-[240px]">
                                      <span className="inline-flex flex-wrap items-center gap-1.5">
                                        <Estado estado={motivo ? 'requiere_revision' : 'simulado'} />
                                        {linea.ruleId && <span className="font-semibold">{linea.ruleId}</span>}
                                        <span>{linea.concepto}</span>
                                      </span>
                                      {motivo && <p className="mt-0.5 text-red-800">{motivo}</p>}
                                      {propuesta && (
                                        <div className="mt-1.5">
                                          <BotonPonerPrecio p={propuesta} onPonerPrecio={ponerPrecio} />
                                        </div>
                                      )}
                                      {linea.hito && <p className="mt-0.5 text-muted-foreground">{linea.hito.codigo} · {linea.hito.momento}</p>}
                                    </TableCell>
                                    <TableCell className="text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                                      {linea.monto !== null && !motivo ? soles(linea.monto) : '—'}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                            </BloqueDesglose>
                          )}
                          {r.adicionales.length > 0 && (
                            <BloqueDesglose
                              tono="adicionales" titulo="Adicionales" subtitulo="Cenas, bonos, gastos y demás conceptos de la semana"
                              cantidad={r.adicionales.length} total={r.totalAdicionales}
                            >
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="pl-4">Adicional</TableHead>
                                  <TableHead>Fecha</TableHead>
                                  <TableHead>Servicio</TableHead>
                                  <TableHead>Detalle</TableHead>
                                  <TableHead className="text-right">Monto</TableHead>
                                  <TableHead className="w-10" />
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {r.adicionales.map((a, i) => (
                                  <TableRow key={i} className={a.estado === 'requiere_revision' ? 'bg-red-50/40' : undefined}>
                                    <TableCell className="pl-4 text-xs font-semibold">
                                      <span className="inline-flex flex-wrap items-center gap-1.5">
                                        <span className="whitespace-nowrap">{CONCEPTO_LABEL[a.concepto]}</span>
                                        <Estado estado={a.estado} />
                                      </span>
                                    </TableCell>
                                    <TableCell className="text-xs whitespace-nowrap">{a.fecha ? formatFecha(a.fecha) : 'Semana'}</TableCell>
                                    <TableCell className="font-mono text-xs whitespace-nowrap">{a.servicio ?? '—'}</TableCell>
                                    <TableCell className="text-xs whitespace-normal min-w-[240px]">
                                      {a.detalle}
                                      {a.motivo && <p className="mt-0.5 text-red-800">{a.motivo}</p>}
                                    </TableCell>
                                    <TableCell className={`text-right text-xs font-semibold tabular-nums whitespace-nowrap ${a.estado === 'pagado' ? 'text-muted-foreground line-through' : ''}`}>
                                      {a.monto === null ? '—' : soles(a.monto)}
                                    </TableCell>
                                    <TableCell className="w-10 pr-3">
                                      <Button
                                        variant="ghost" size="icon" className="h-7 w-7"
                                        onClick={() => setDetalle({ adicional: a, conductor: r.conductor })}
                                        aria-label="Ver detalle del adicional"
                                      >
                                        <Info className="h-4 w-4 text-primary" />
                                      </Button>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                            </BloqueDesglose>
                          )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      <DetalleAdicionalDialog
        detalle={detalle}
        servicios={servicios}
        onClose={() => setDetalle(null)}
      />

      <p className="text-xs text-muted-foreground leading-relaxed">
        Tarifa base: distrito físico acreditado, ruta especial exacta o contrato Crosland (A integral S/ 90; A S/ 70 + B S/ 20,
        o S/ 30 en DPW/APMT), según el {VERSION_TARIFARIO}. Adicionales (guía v1.0): 01 Cena S/ 20 (I08/D10 después de las 19:00;
        en Crosland también por devolución propia después de las 19:00) · 02 ADHT S/ 30 (I10 desde las 17:00, cita SSEE desde las 17:00).
        Desde el {VERSION_NUEVAS}: 01 Cena S/ 20 con devolución real (I12) desde las 19:00 · 02 Cena extraordinaria S/ 30 con retiro
        real (I04) antes de las 06:00 y devolución real desde las 17:00, reemplaza a la cena · 03/04 Crosland
        nocturno S/ 30 / medianoche S/ 50 (I09 después de las 22:00 / 00:00) · 05 Crosland devolución posterior: va en la tarifa, no se paga aparte · 06 TDC fuera de
        Crosland S/ 20 (S/ 30 en APM/DPW) · 07 Retiro 03:00 S/ 20 · 09 Máquina S/ 5 por día (máx. S/ 30) · 10 Bono S/ 100 con
        8 integrales (sin ITK ni provincia) · 11 Viático (en revisión) · 12 Gastos con comprobante (dólares al TC venta SBS del día) ·
        13 No devolución (incidencia, nunca descuento). 08 Pernocte S/ 40 por noche aprobada en Pruebas {">"} Pernoctes (sin provincia, hotel ni movilidad depositada) · 14 Sábado
        fuera de horario · 15 Domingo o feriado nacional: el servicio se paga doble (se suma otra vez su tarifa base). La semana va de
        sábado a viernes; el básico mensual no se incluye.
      </p>
      <TarifaDialog
        editar={editarPrecio}
        onClose={() => setEditarPrecio(null)}
        onCambio={(guardadas, quitadas) => setTarifasAprobadas(prev => [...prev.filter(t => !quitadas.includes(t.id) && !guardadas.some(g => g.id === t.id)), ...guardadas])}
      />
    </div>
  )
}

// ── Bloques del desglose por conductor ───────────────────────────────────

// Clases completas para que Tailwind las incluya
const TONO_BLOQUE = {
  servicios: {
    icon: Truck,
    marco: 'border-sky-300 dark:border-sky-800',
    cabecera: 'bg-sky-100/80 text-sky-950 border-sky-300 dark:bg-sky-950/60 dark:text-sky-100 dark:border-sky-800',
    icono: 'bg-sky-600 text-white',
    franja: 'bg-sky-600',
  },
  adicionales: {
    icon: Sparkles,
    marco: 'border-amber-300 dark:border-amber-800',
    cabecera: 'bg-amber-100/80 text-amber-950 border-amber-300 dark:bg-amber-950/60 dark:text-amber-100 dark:border-amber-800',
    icono: 'bg-amber-500 text-white',
    franja: 'bg-amber-500',
  },
} as const

/** Recuadro con borde y cabecera de color: azul para lo que se paga por servicio, ámbar para los adicionales */
function BloqueDesglose({ tono, titulo, subtitulo, cantidad, total, children }: {
  tono: keyof typeof TONO_BLOQUE
  titulo: string
  subtitulo: string
  cantidad: number
  total: number
  children: React.ReactNode
}) {
  const t = TONO_BLOQUE[tono]
  const Icono = t.icon
  return (
    <section className={`relative overflow-hidden rounded-lg border-2 bg-background shadow-sm ${t.marco}`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${t.franja}`} aria-hidden />
      <header className={`flex items-center justify-between gap-3 border-b-2 py-2 pl-4 pr-4 ${t.cabecera}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`rounded-md p-1.5 ${t.icono}`}><Icono className="h-4 w-4" /></span>
          <div className="min-w-0">
            <p className="text-sm font-extrabold uppercase tracking-wide leading-tight">
              {titulo} <span className="font-semibold normal-case tracking-normal opacity-70">· {cantidad} {cantidad === 1 ? 'línea' : 'líneas'}</span>
            </p>
            <p className="text-2xs opacity-75 leading-tight">{subtitulo}</p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <p className="text-2xs font-semibold uppercase tracking-wide opacity-70">Subtotal</p>
          <p className="text-base font-extrabold tabular-nums leading-tight">{soles(total)}</p>
        </div>
      </header>
      <div className="pl-1.5">{children}</div>
    </section>
  )
}

// ── Detalle de un adicional (modal) ──────────────────────────────────────

interface EstiloConcepto {
  icon: typeof Info
  /** Fondo suave + texto (ícono del encabezado, distintivos) */
  soft: string
  /** Texto en el color del acento */
  text: string
  /** Borde + fondo para resaltar recuadros y filas */
  highlight: string
  /** Color sólido (punto de la línea, barra) */
  solid: string
  /** Color sólido suave (tramo de la barra antes del límite) */
  solidSoft: string
}

// Clases completas para que Tailwind las incluya
const CONCEPTO_ESTILO: Record<Adicional['concepto'], EstiloConcepto> = {
  cena: { icon: UtensilsCrossed, soft: 'bg-orange-100 text-orange-700', text: 'text-orange-700', highlight: 'border-orange-400 bg-orange-50', solid: 'bg-orange-500', solidSoft: 'bg-orange-200' },
  adht: { icon: Undo2, soft: 'bg-teal-100 text-teal-700', text: 'text-teal-700', highlight: 'border-teal-400 bg-teal-50', solid: 'bg-teal-500', solidSoft: 'bg-teal-200' },
  crosland_nocturno: { icon: Moon, soft: 'bg-indigo-100 text-indigo-700', text: 'text-indigo-700', highlight: 'border-indigo-400 bg-indigo-50', solid: 'bg-indigo-500', solidSoft: 'bg-indigo-200' },
  pernocte: { icon: Moon, soft: 'bg-indigo-100 text-indigo-700', text: 'text-indigo-700', highlight: 'border-indigo-400 bg-indigo-50', solid: 'bg-indigo-500', solidSoft: 'bg-indigo-200' },
  crosland_medianoche: { icon: Moon, soft: 'bg-violet-100 text-violet-700', text: 'text-violet-700', highlight: 'border-violet-400 bg-violet-50', solid: 'bg-violet-500', solidSoft: 'bg-violet-200' },
  tdc: { icon: Truck, soft: 'bg-teal-100 text-teal-700', text: 'text-teal-700', highlight: 'border-teal-400 bg-teal-50', solid: 'bg-teal-500', solidSoft: 'bg-teal-200' },
  retiro_0300: { icon: AlarmClock, soft: 'bg-sky-100 text-sky-700', text: 'text-sky-700', highlight: 'border-sky-400 bg-sky-50', solid: 'bg-sky-500', solidSoft: 'bg-sky-200' },
  maquina: { icon: Gauge, soft: 'bg-slate-100 text-slate-700', text: 'text-slate-700', highlight: 'border-slate-400 bg-slate-50', solid: 'bg-slate-500', solidSoft: 'bg-slate-200' },
  bono: { icon: Trophy, soft: 'bg-emerald-100 text-emerald-700', text: 'text-emerald-700', highlight: 'border-emerald-400 bg-emerald-50', solid: 'bg-emerald-500', solidSoft: 'bg-emerald-200' },
  viatico: { icon: MapPin, soft: 'bg-amber-100 text-amber-800', text: 'text-amber-800', highlight: 'border-amber-400 bg-amber-50', solid: 'bg-amber-500', solidSoft: 'bg-amber-200' },
  gasto: { icon: Receipt, soft: 'bg-cyan-100 text-cyan-700', text: 'text-cyan-700', highlight: 'border-cyan-400 bg-cyan-50', solid: 'bg-cyan-500', solidSoft: 'bg-cyan-200' },
  no_devolucion: { icon: PackageX, soft: 'bg-red-100 text-red-700', text: 'text-red-700', highlight: 'border-red-400 bg-red-50', solid: 'bg-red-500', solidSoft: 'bg-red-200' },
  sabado: { icon: CalendarClock, soft: 'bg-fuchsia-100 text-fuchsia-700', text: 'text-fuchsia-700', highlight: 'border-fuchsia-400 bg-fuchsia-50', solid: 'bg-fuchsia-500', solidSoft: 'bg-fuchsia-200' },
  domingo_feriado: { icon: CalendarHeart, soft: 'bg-rose-100 text-rose-700', text: 'text-rose-700', highlight: 'border-rose-400 bg-rose-50', solid: 'bg-rose-500', solidSoft: 'bg-rose-200' },
}

function duracion(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`
}

/** Hora del día (sin el "+1 día") y cuántos días pasaron desde la programación */
function partesHora(min: number): { hora: string; dias: number } {
  const dias = Math.floor(min / 1440)
  return { hora: horaLabel(min - dias * 1440), dias }
}

function Hora({ min, className = '', estimada = false }: { min: number | null; className?: string; estimada?: boolean }) {
  if (min === null) return <span className={`text-muted-foreground/60 ${className}`}>—</span>
  const { hora, dias } = partesHora(min)
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${className}`}>
      {hora}
      {dias !== 0 && (
        <span
          className={`rounded px-1 py-px text-2xs font-bold leading-none ${estimada ? 'border border-dashed border-foreground/30 text-foreground/50' : 'bg-foreground/10 text-foreground/70'}`}
          title={`${Math.abs(dias)} día(s) ${dias > 0 ? 'después' : 'antes'} de la programación${estimada ? ' (estimado: el hito no tiene ubicación registrada)' : ''}`}
        >
          {dias > 0 ? '+' : ''}{dias}d
        </span>
      )}
    </span>
  )
}

/** ¿El último horario del servicio tiene fecha real (registro con ubicación)? */
function finEsReal(s: ServicioPago): boolean {
  return s.horarios.linea.some(h => h.key !== 'servicio_finalizado' && h.min === s.horarios.fin && h.real)
}

/** Clave del hito que quedó como "último horario" (fin) del servicio */
function claveFin(s: ServicioPago): string | null {
  const ult = [...s.horarios.linea].reverse().find(h => h.key !== 'servicio_finalizado' && h.min !== null)
  return ult?.key ?? null
}

function esClaveDe(s: ServicioPago, claves: Set<string>) {
  const fin = claveFin(s)
  return (key: string) => claves.has(key) || (claves.has('fin') && key === fin)
}

function HoraTile({ label, value, destacado, estilo, nota }: {
  label: string; value: number | null; destacado: boolean; estilo: EstiloConcepto; nota?: string
}) {
  return (
    <div className={`rounded-lg border p-2.5 ${destacado ? `border-2 ${estilo.highlight}` : 'bg-card/40'}`}>
      <p className={`text-xs font-medium ${destacado ? `${estilo.text} font-semibold` : 'text-muted-foreground'}`}>{label}</p>
      <Hora min={value} className="text-base font-extrabold" />
      {nota && <span className="ml-1.5 text-2xs text-muted-foreground">{nota}</span>}
    </div>
  )
}

/** Franja de la jornada: de la salida al último horario, con la hora límite
 * de la regla marcada y el tramo que la supera pintado en el color del adicional. */
function BarraJornada({ servicio: s, umbral, estilo, cita }: {
  servicio: ServicioPago
  umbral?: { min: number; label: string }
  estilo: EstiloConcepto
  cita: boolean
}) {
  const marcados = s.horarios.linea.filter(h => h.min !== null && h.key !== 'servicio_finalizado').map(h => h.min!)
  if (marcados.length === 0) return null
  const inicio = Math.min(...marcados)
  const fin = Math.max(...marcados)
  const puntos = [inicio, fin, ...(umbral ? [umbral.min] : []), ...(cita && s.horaCita !== null ? [s.horaCita] : [])]
  const desde = Math.floor(Math.min(...puntos) / 60) * 60
  const hasta = Math.ceil(Math.max(...puntos) / 60) * 60
  const rango = Math.max(hasta - desde, 60)
  const pct = (m: number) => ((m - desde) / rango) * 100
  const corte = umbral ? Math.min(Math.max(umbral.min, inicio), fin) : fin
  const medianoches = Array.from({ length: Math.floor(hasta / 1440) }, (_, i) => (i + 1) * 1440).filter(m => m > desde && m < hasta)

  return (
    <div className="rounded-xl border p-3.5">
      <div className="mb-3 flex items-center justify-between text-xs">
        <p className="font-bold uppercase tracking-wider text-muted-foreground">Jornada</p>
        <p className="text-muted-foreground">Duración: <span className="font-semibold text-foreground">{duracion(fin - inicio)}</span></p>
      </div>
      <div className="relative h-14">
        {/* pista */}
        <div className="absolute inset-x-0 top-5 h-3 rounded-full bg-muted" />
        {/* tramo antes del límite */}
        <div className={`absolute top-5 h-3 rounded-l-full ${estilo.solidSoft}`} style={{ left: `${pct(inicio)}%`, width: `${pct(corte) - pct(inicio)}%` }} />
        {/* tramo que supera el límite */}
        {umbral && fin > umbral.min && (
          <div className={`absolute top-5 h-3 rounded-r-full ${estilo.solid}`} style={{ left: `${pct(corte)}%`, width: `${pct(fin) - pct(corte)}%` }} />
        )}
        {!umbral && (
          <div className={`absolute top-5 h-3 rounded-full ${estilo.solid}`} style={{ left: `${pct(inicio)}%`, width: `${Math.max(pct(fin) - pct(inicio), 1)}%` }} />
        )}
        {/* medianoches */}
        {medianoches.map(m => (
          <div key={m} className="absolute top-3 h-7 border-l border-foreground/20" style={{ left: `${pct(m)}%` }}>
            {/* Sin texto si queda pegada a la etiqueta del límite */}
            {!(umbral && Math.abs(pct(m) - pct(umbral.min)) < 15) && (
              <span className="absolute -top-3.5 -translate-x-1/2 whitespace-nowrap text-2xs text-muted-foreground">00:00</span>
            )}
          </div>
        ))}
        {/* límite de la regla */}
        {umbral && (
          <div className="absolute top-1 h-11 border-l-2 border-dashed border-foreground/60" style={{ left: `${pct(umbral.min)}%` }}>
            <span className="absolute -top-1 left-1 whitespace-nowrap rounded bg-foreground px-1 text-2xs font-bold text-background">{umbral.label}</span>
          </div>
        )}
        {/* cita */}
        {cita && s.horaCita !== null && (
          <div className="absolute top-3.5 h-0 w-0" style={{ left: `${pct(s.horaCita)}%` }}>
            <span className={`absolute -translate-x-1/2 h-2.5 w-2.5 rotate-45 ${estilo.solid}`} title="Hora de cita" />
          </div>
        )}
        {/* etiquetas inicio / fin */}
        <div className="absolute top-9 -translate-x-1/2 text-2xs font-semibold" style={{ left: `${Math.min(Math.max(pct(inicio), 6), 94)}%` }}>
          <Hora min={inicio} />
        </div>
        <div className={`absolute top-9 -translate-x-1/2 text-2xs font-extrabold ${estilo.text}`} style={{ left: `${Math.min(Math.max(pct(fin), 6), 94)}%` }}>
          <Hora min={fin} />
        </div>
      </div>
    </div>
  )
}

function LineaTiempo({ servicio, claves, umbral, estilo }: {
  servicio: ServicioPago
  claves: Set<string>
  umbral?: { min: number; label: string }
  estilo: EstiloConcepto
}) {
  const [verSinMarcar, setVerSinMarcar] = useState(false)
  const esClave = esClaveDe(servicio, claves)
  const lista = servicio.horarios.linea
  const sinMarcar = lista.filter(h => h.min === null).length
  const primeroSobreUmbral = umbral
    ? lista.find(x => x.min !== null && x.key !== 'servicio_finalizado' && x.min >= umbral.min)
    : undefined

  const filas = lista
    .map((h, i) => {
      const anterior = lista.slice(0, i).reverse().find(x => x.min !== null && x.key !== 'servicio_finalizado')
      const finalizadoAparte = h.key === 'servicio_finalizado'
      return {
        h, finalizadoAparte,
        marcado: h.min !== null,
        clave: h.min !== null && esClave(h.key),
        delta: h.min !== null && !finalizadoAparte && anterior ? h.min - anterior.min! : null,
        mostrarUmbral: primeroSobreUmbral?.key === h.key,
      }
    })
    .filter(f => f.marcado || verSinMarcar)

  // Lleva la vista a la primera hora clave al abrir
  const refClave = (el: HTMLLIElement | null) => {
    if (el && !el.dataset.visto) {
      el.dataset.visto = '1'
      el.scrollIntoView({ block: 'center' })
    }
  }
  const primeraClave = filas.find(f => f.clave)?.h.key

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Horarios marcados</p>
        {sinMarcar > 0 && (
          <button
            type="button" onClick={() => setVerSinMarcar(v => !v)}
            className="text-xs font-semibold text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {verSinMarcar ? 'Ocultar' : 'Mostrar'} {sinMarcar} sin marcar
          </button>
        )}
      </div>
      <ol>
        {filas.map(({ h, marcado, finalizadoAparte, clave, delta, mostrarUmbral }, i) => (
          <Fragment key={h.key}>
            {mostrarUmbral && umbral && (
              <li className="flex items-center gap-2 py-1.5 pl-6">
                <span className="flex-1 border-t-2 border-dashed border-foreground/30" />
                <span className="rounded bg-foreground px-1.5 py-0.5 text-2xs font-bold text-background">{umbral.label}</span>
                <span className="flex-1 border-t-2 border-dashed border-foreground/30" />
              </li>
            )}
            <li ref={h.key === primeraClave ? refClave : undefined} className="flex gap-3">
              <div className="flex w-3 flex-col items-center">
                <span className={`mt-3 shrink-0 rounded-full ${
                  clave ? `h-3.5 w-3.5 ${estilo.solid} ring-4 ring-offset-0 ring-black/5`
                    : finalizadoAparte ? 'h-2.5 w-2.5 border-2 border-muted-foreground/40 bg-background'
                    : marcado ? 'h-2.5 w-2.5 bg-emerald-500'
                    : 'h-2.5 w-2.5 border-2 border-muted-foreground/30 bg-background'
                }`} />
                {i < filas.length - 1 && <span className="w-px flex-1 bg-border" />}
              </div>
              <div className={`mb-1 flex flex-1 items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 ${clave ? `border-2 ${estilo.highlight}` : ''}`}>
                <div className="min-w-0">
                  <p className={`text-xs ${clave ? `font-bold ${estilo.text}` : marcado && !finalizadoAparte ? 'font-medium' : 'text-muted-foreground'}`}>
                    {h.label}
                  </p>
                  {finalizadoAparte && marcado && (
                    <p className="text-2xs text-muted-foreground">Se marca aparte, no cuenta para el cálculo</p>
                  )}
                  {delta !== null && delta > 0 && (
                    <p className="text-2xs text-muted-foreground">+{duracion(delta)}</p>
                  )}
                </div>
                {marcado
                  ? <Hora min={h.min} estimada={!h.real} className={`text-xs ${clave ? `font-extrabold ${estilo.text}` : finalizadoAparte ? 'text-muted-foreground' : 'font-semibold'}`} />
                  : <span className="text-xs italic text-muted-foreground/60">sin marcar</span>}
              </div>
            </li>
          </Fragment>
        ))}
      </ol>
    </div>
  )
}

function DatosServicio({ servicio: s }: { servicio: ServicioPago }) {
  const datos: [string, string | null][] = [
    ['Cliente', s.cliente],
    ['Conductor', s.conductor],
    ['Placa', s.placa],
    ['Programación', formatFecha(s.fecha)],
    ['Zona', s.atributos.zona],
    ['Tipo', [s.atributos.tipoServicio, s.atributos.modalidad, s.atributos.tipoCarga].filter(Boolean).join(' · ')],
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
      {datos.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="truncate font-semibold" title={value ?? ''}>{value || '—'}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

function DetalleAdicionalDialog({ detalle, servicios, onClose }: {
  detalle: { adicional: Adicional; conductor: string } | null
  servicios: ServicioPago[]
  onClose: () => void
}) {
  const a = detalle?.adicional
  const relacionados = a ? a.servicioIds.map(id => servicios.find(s => s.id === id)).filter((s): s is ServicioPago => !!s) : []
  const estilo = a ? CONCEPTO_ESTILO[a.concepto] : null
  const Icono = estilo?.icon ?? Info
  const unico = relacionados.length === 1 ? relacionados[0] : null
  const claves = new Set(a?.claves ?? [])
  const esClave = unico ? esClaveDe(unico, claves) : () => false
  const duracionTotal = unico && unico.horarios.inicio !== null && unico.horarios.fin !== null
    ? unico.horarios.fin - unico.horarios.inicio : null

  return (
    <Dialog open={!!detalle} onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        {a && detalle && estilo && (
          <>
            <DialogHeader className="shrink-0 border-b px-6 py-4 text-left">
              <div className="flex items-center gap-3 pr-8">
                <div className={`rounded-xl p-2.5 ${estilo.soft}`}>
                  <Icono className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <DialogTitle className="flex items-center gap-2 flex-wrap text-lg">
                    {CONCEPTO_LABEL[a.concepto]}
                    <Estado estado={a.estado} />
                  </DialogTitle>
                  <DialogDescription>
                    {detalle.conductor} · {a.fecha ? formatFecha(a.fecha) : 'Semana completa'}
                  </DialogDescription>
                </div>
                <p className={`shrink-0 text-2xl font-extrabold tabular-nums ${a.estado === 'simulado' ? estilo.text : 'text-muted-foreground'} ${a.estado === 'pagado' ? 'line-through' : ''}`}>
                  {a.monto === null ? 'Sin importe' : soles(a.monto)}
                </p>
              </div>
            </DialogHeader>

            <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:overflow-hidden">
              {/* Resumen */}
              <div className="space-y-4 p-6 md:overflow-y-auto">
                <div className={`rounded-xl border-2 p-4 ${estilo.highlight}`}>
                  <p className={`mb-1 text-xs font-bold uppercase tracking-wider ${estilo.text}`}>
                    {a.estado === 'requiere_revision' ? 'Por qué requiere revisión' : 'Por qué aplica'}
                  </p>
                  <p className="text-base font-bold leading-snug">{a.detalle}</p>
                  {a.motivo && <p className="mt-1 text-sm font-semibold text-red-800">{a.motivo}</p>}
                  {a.hitos.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Hitos: {a.hitos.join(', ')}</p>}
                  <details className="group mt-2">
                    <summary className="cursor-pointer list-none text-xs font-semibold text-muted-foreground hover:text-foreground">
                      <span className="group-open:hidden">Ver regla de la guía v1.0 ▸</span>
                      <span className="hidden group-open:inline">Ocultar regla ▾</span>
                    </summary>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{a.regla}</p>
                  </details>
                </div>

                {duracionTotal !== null && duracionTotal > 1440 && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>
                      <strong>Servicio de más de 24 h ({duracion(duracionTotal)}).</strong>{' '}
                      {unico && finEsReal(unico)
                        ? 'Según los registros de la app, el servicio pasó de un día a otro; puede que el contenedor haya pasado la noche parado. Conviene validar este adicional antes de pagarlo.'
                        : 'La fecha del último horario es estimada (el hito no tiene ubicación registrada), así que puede no ser exacta. Conviene validar este adicional antes de pagarlo.'}
                    </p>
                  </div>
                )}

                {unico && (
                  <>
                    <BarraJornada servicio={unico} umbral={a.umbral} estilo={estilo} cita={claves.has('cita')} />

                    <div className="grid grid-cols-2 gap-2">
                      {/* En Odoo 00:00 y "sin cita" se guardan igual (0): se muestra 00:00 como en la ficha del servicio */}
                      <HoraTile
                        label="Hora de cita" value={unico.horaCita ?? 0} destacado={claves.has('cita')} estilo={estilo}
                        nota={unico.horaCita === null ? 'o sin cargar en Odoo' : undefined}
                      />
                      <HoraTile label="Salida de cochera" value={unico.horarios.inicio} destacado={esClave('inicio_ruta')} estilo={estilo} />
                      <HoraTile label="Contenedor devuelto" value={unico.horarios.devolucion} destacado={esClave('contenedor_devuelto')} estilo={estilo} />
                      <HoraTile label="Último horario" value={unico.horarios.fin} destacado={claves.has('fin')} estilo={estilo} />
                    </div>

                    <div className="rounded-xl border p-4">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <p className="font-mono text-sm font-bold">{servicioCodigo(unico.name)}</p>
                          {unico.etapa && (
                            <span className={`truncate rounded-full px-2 py-0.5 text-2xs font-semibold ${esFinalizado(unico.etapa) ? 'bg-green-100 text-green-700' : 'bg-muted text-muted-foreground'}`}>
                              {unico.etapa}
                            </span>
                          )}
                        </div>
                        <a
                          href={`/servicios/trailers/${unico.id}`} target="_blank" rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold hover:bg-muted"
                        >
                          Ver servicio <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                      {a.concepto === 'tdc' && (
                        <p className="mb-2 text-xs text-muted-foreground">Servicio original del compañero, del que se hizo la devolución.</p>
                      )}
                      <DatosServicio servicio={unico} />
                    </div>
                  </>
                )}

                {relacionados.length > 1 && (
                  <p className="text-xs text-muted-foreground">
                    Se cuentan {relacionados.length} servicios. Haz clic en cualquiera para abrirlo.
                  </p>
                )}
              </div>

              {/* Horarios / servicios */}
              <div className="border-t bg-muted/20 p-6 md:overflow-y-auto md:border-t-0 md:border-l">
                {unico ? (
                  <LineaTiempo servicio={unico} claves={claves} umbral={a.umbral} estilo={estilo} />
                ) : relacionados.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Servicios que cuentan ({relacionados.length})
                    </p>
                    {relacionados.map(s => (
                      <a
                        key={s.id} href={`/servicios/trailers/${s.id}`} target="_blank" rel="noreferrer"
                        className="group flex items-center justify-between gap-3 rounded-lg border bg-background p-3 hover:border-foreground/30"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-bold">{servicioCodigo(s.name)}</p>
                          <p className="truncate text-xs text-muted-foreground">{s.cliente ?? '—'}</p>
                          <p className="mt-0.5 flex items-center gap-1 text-xs">
                            {formatFecha(s.fecha)} · {s.atributos.zona ?? '—'}
                            {s.horarios.inicio !== null && s.horarios.fin !== null && (
                              <> · <Hora min={s.horarios.inicio} /> → <Hora min={s.horarios.fin} /></>
                            )}
                          </p>
                        </div>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No se encontró el servicio en esta semana.</p>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
