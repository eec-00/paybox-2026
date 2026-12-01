'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Info, Loader2, Pencil, Plus, RefreshCw, Route, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { REGLAS_ORDINARIAS, entradaDesdeOdoo, normalizar, productoDe, simularTarifa, type PropuestaTarifa } from '@/lib/pruebas/motorZonas'
import { servicioCodigo, toDateStr, type DevolucionPago, type ServicioPago, type TarifaAprobada } from '@/lib/pruebas/pagosConductores'
import { ZONAS_TARIFA } from '@/lib/pruebas/tarifasDistrito'
import { MotorZonasPanel } from '@/components/MotorZonasPanel'
import {
  PRODUCTOS, PRODUCTO_CORTO, TarifaDialog, fechaDMY, precioAEditar, soles, type PrecioAEditar, type Producto,
} from '@/components/TarifaDialog'

// Pruebas > Tarifas: todos los destinos con sus tres precios (tarifario Excel
// + lo configurado en Paybox), editables con un clic. Solo simulación.

interface Celda {
  monto: number | null
  /** De dónde sale el precio que se usa hoy */
  origen: 'excel' | 'editado' | 'nuevo' | null
  tarifa: TarifaAprobada | null
}

interface FilaDestino {
  key: string
  zona: string
  distrito: string
  /** Destino exacto (Almacén de Destino); null = todo el distrito */
  almacenId: number | null
  almacen: string | null
  enExcel: boolean
  celdas: Record<Producto, Celda>
}

/** Destino sin precio encontrado en los servicios del periodo */
interface RutaNueva {
  key: string
  propuesta: PropuestaTarifa
  servicios: string[]
  clientes: string[]
  ultima: string | null
}

function rutasNuevas(servicios: ServicioPago[], devoluciones: DevolucionPago[], tarifas: TarifaAprobada[]): RutaNueva[] {
  const porRuta = new Map<string, RutaNueva>()
  for (const s of servicios) {
    const p = simularTarifa(entradaDesdeOdoo(s, devoluciones), tarifas).propuesta
    if (!p) continue
    const key = `${p.zona}|${normalizar(p.distrito)}|${p.almacenId ?? 0}|${p.producto}`
    const r = porRuta.get(key) ?? { key, propuesta: p, servicios: [], clientes: [], ultima: null }
    r.servicios.push(servicioCodigo(s.name))
    if (s.cliente && !r.clientes.includes(s.cliente)) r.clientes.push(s.cliente)
    if (s.fecha && (!r.ultima || s.fecha > r.ultima)) { r.ultima = s.fecha; r.propuesta = p }
    porRuta.set(key, r)
  }
  return Array.from(porRuta.values()).sort((a, b) => b.servicios.length - a.servicios.length || a.propuesta.distrito.localeCompare(b.propuesta.distrito))
}

const ordenZona = (z: string) => (ZONAS_TARIFA as readonly string[]).indexOf(z)

function armarFilas(tarifas: TarifaAprobada[]): FilaDestino[] {
  const filas = new Map<string, FilaDestino>()
  const fila = (zona: string, distrito: string, enExcel: boolean, almacenId: number | null = null, almacen: string | null = null) => {
    const key = `${zona}|${normalizar(distrito)}|${almacenId ?? 0}`
    let f = filas.get(key)
    if (!f) {
      const vacia = (): Celda => ({ monto: null, origen: null, tarifa: null })
      f = { key, zona, distrito, almacenId, almacen, enExcel, celdas: { GEN: vacia(), IMO: vacia(), DES: vacia() } }
      filas.set(key, f)
    }
    return f
  }
  for (const r of REGLAS_ORDINARIAS) {
    const prod = productoDe(r)
    if (prod) fila(r.zona, r.distrito, true).celdas[prod] = { monto: r.monto, origen: 'excel', tarifa: null }
  }
  for (const t of tarifas) {
    const excel = REGLAS_ORDINARIAS.find(r => r.zona === t.zona && [r.distrito, ...r.alias].some(n => normalizar(n) === normalizar(t.distrito)))
    const f = t.almacenId
      ? fila(t.zona, t.distrito, false, t.almacenId, t.almacen ?? `Almacén ${t.almacenId}`)
      : fila(t.zona, excel?.distrito ?? t.distrito, !!excel)
    f.celdas[t.producto] = { monto: t.monto, origen: f.celdas[t.producto].origen === 'excel' ? 'editado' : 'nuevo', tarifa: t }
  }
  return Array.from(filas.values()).sort((a, b) => ordenZona(a.zona) - ordenZona(b.zona) || a.distrito.localeCompare(b.distrito)
    || (a.almacen ?? '').localeCompare(b.almacen ?? ''))
}

export function TarifasSection() {
  const [tarifas, setTarifas] = useState<TarifaAprobada[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [buscar, setBuscar] = useState('')
  const [zona, setZona] = useState('')
  const [editar, setEditar] = useState<PrecioAEditar | 'nueva' | null>(null)
  const [semanas, setSemanas] = useState(4)
  const [servicios, setServicios] = useState<ServicioPago[]>([])
  const [devoluciones, setDevoluciones] = useState<DevolucionPago[]>([])
  const [cargandoServ, setCargandoServ] = useState(true)
  const [errorServ, setErrorServ] = useState<string | null>(null)

  const cargarServicios = async (n: number) => {
    setCargandoServ(true)
    setErrorServ(null)
    try {
      const hoy = new Date()
      const desde = new Date(hoy)
      desde.setDate(hoy.getDate() - n * 7)
      const res = await fetch(`/api/pruebas/pagos-conductores?start=${toDateStr(desde)}&end=${toDateStr(hoy)}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudieron revisar los servicios')
      setServicios(data.servicios ?? [])
      setDevoluciones(data.devoluciones ?? [])
    } catch (e) {
      setErrorServ(e instanceof Error ? e.message : String(e))
    } finally {
      setCargandoServ(false)
    }
  }
  useEffect(() => { cargarServicios(semanas) }, [semanas])

  const nuevas = useMemo(() => rutasNuevas(servicios, devoluciones, tarifas), [servicios, devoluciones, tarifas])

  const cargar = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/pruebas/tarifas-distrito')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar las tarifas')
      setTarifas(data.tarifas ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { cargar() }, [])

  const filas = useMemo(() => {
    const q = normalizar(buscar)
    return armarFilas(tarifas).filter(f => (!zona || f.zona === zona) && (!q || normalizar(`${f.distrito} ${f.almacen ?? ''}`).includes(q)))
  }, [tarifas, buscar, zona])

  const onCambio = (guardadas: TarifaAprobada[], quitadas: string[]) =>
    setTarifas(prev => [...prev.filter(t => !quitadas.includes(t.id) && !guardadas.some(g => g.id === t.id)), ...guardadas])

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Route}
        title="Tarifas por destino"
        badge={<Badge variant="warning">Prueba</Badge>}
        description="Cuánto se paga al conductor según el destino y el tipo de servicio"
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { cargar(); cargarServicios(semanas) }} disabled={loading || cargandoServ} className="h-8 gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${loading || cargandoServ ? 'animate-spin' : ''}`} />
              Actualizar
            </Button>
            <Button size="sm" onClick={() => setEditar('nueva')} className="h-8 gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              Nueva ruta
            </Button>
          </div>
        }
      />

      <div className="rounded-xl border border-warning/40">
        <div className="flex flex-wrap items-center gap-2 border-b border-warning/30 bg-warning-soft px-4 py-3 text-warning-ink">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p className="font-semibold">
            Rutas nuevas sin precio {!cargandoServ && `(${nuevas.length})`}
          </p>
          <span className="text-sm">detectadas en los servicios de las últimas</span>
          <select value={semanas} onChange={e => setSemanas(Number(e.target.value))} className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground" aria-label="Periodo a revisar">
            {[2, 4, 8, 12].map(n => <option key={n} value={n}>{n} semanas</option>)}
          </select>
        </div>
        {cargandoServ ? (
          <p className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Revisando servicios…</p>
        ) : errorServ ? (
          <p className="px-4 py-4 text-sm text-destructive-ink">{errorServ}</p>
        ) : nuevas.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">Todos los destinos de estos servicios ya tienen precio.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Destino (entregado en)</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Tipo de servicio</TableHead>
                  <TableHead>Servicios</TableHead>
                  <TableHead className="text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {nuevas.map(r => (
                  <TableRow key={r.key}>
                    <TableCell className="min-w-[220px]">
                      <p className="font-medium">{r.propuesta.almacen ?? r.propuesta.distrito}</p>
                      <p className="text-xs text-muted-foreground">{r.propuesta.distrito} · {r.propuesta.zona}</p>
                    </TableCell>
                    <TableCell className="max-w-[220px] text-xs">{r.clientes.join(', ') || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">{PRODUCTO_CORTO[r.propuesta.producto]}</TableCell>
                    <TableCell className="text-xs">
                      <span className="font-semibold">{r.servicios.length}</span>{' '}
                      <span className="text-muted-foreground">
                        ({r.servicios.slice(0, 4).join(', ')}{r.servicios.length > 4 ? '…' : ''}){r.ultima && ` · último ${fechaDMY(r.ultima)}`}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" className="h-8 whitespace-nowrap" onClick={() => setEditar(precioAEditar(r.propuesta.zona, r.propuesta.distrito, r.propuesta.producto, tarifas, null, r.propuesta.almacenId, r.propuesta.almacen))}>
                        Poner precio{r.propuesta.monto !== null ? ` (sugerido ${soles(r.propuesta.monto)})` : ''}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          El destino sale del «Almacén de Destino» de cada servicio en Odoo. Los servicios sin almacén de destino (o sin
          distrito) no aparecen aquí: hay que completar ese dato en Odoo.
        </p>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-info/30 bg-info-soft px-4 py-3 text-sm text-info-ink">
        <Info className="h-4 w-4 shrink-0 mt-0.5" />
        <p>
          Haz clic en un precio para cambiarlo, o en <strong>Poner precio</strong> donde falta. Las rutas nuevas se guardan por
          el destino exacto donde se entregó (almacén o planta del cliente en Odoo), así una misma provincia puede tener
          precios distintos según lo lejos que quede. Cada servicio a ese destino con ese tipo de servicio usa este precio en Pagos conductores. Los precios marcados <strong>Editado</strong> reemplazan al
          tarifario; los <strong>Nuevo</strong> son destinos agregados aquí. Solo los administradores pueden cambiar precios.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Buscar destino" className="pl-8" />
        </div>
        <select value={zona} onChange={e => setZona(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Filtrar por zona">
          <option value="">Todas las zonas</option>
          {ZONAS_TARIFA.map(z => <option key={z} value={z}>{z}</option>)}
        </select>
      </div>

      {error && <p className="text-sm text-destructive-ink">{error}</p>}

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Zona</TableHead>
              <TableHead>Destino</TableHead>
              {PRODUCTOS.map(k => <TableHead key={k} className="text-right">{PRODUCTO_CORTO[k]}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {filas.map(f => (
              <TableRow key={f.key}>
                <TableCell className="whitespace-nowrap text-muted-foreground">{f.zona}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {f.almacen ? (
                    <>
                      <p className="font-medium">{f.almacen}</p>
                      <p className="text-xs text-muted-foreground">{f.distrito}</p>
                    </>
                  ) : (
                    <>
                      <p className="font-medium">{f.distrito}</p>
                      {!f.enExcel && <p className="text-xs text-muted-foreground">todo el distrito</p>}
                    </>
                  )}
                </TableCell>
                {PRODUCTOS.map(k => {
                  const c = f.celdas[k]
                  const abrir = () => setEditar(precioAEditar(f.zona, f.distrito, k, tarifas, null, f.almacenId, f.almacen))
                  return (
                    <TableCell key={k} className="text-right align-top">
                      {c.monto === null ? (
                        <button type="button" onClick={abrir} className="text-xs font-medium text-primary hover:underline">
                          + Poner precio
                        </button>
                      ) : (
                        <button type="button" onClick={abrir} className="group inline-flex flex-col items-end rounded px-1.5 py-0.5 hover:bg-muted" title="Cambiar precio">
                          <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums">
                            <Pencil className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
                            {soles(c.monto)}
                          </span>
                          {c.origen === 'editado' && <span className="text-2xs font-semibold uppercase text-warning-ink">Editado</span>}
                          {c.origen === 'nuevo' && <span className="text-2xs font-semibold uppercase text-primary">Nuevo</span>}
                          {c.tarifa?.vigenteDesde && <span className="text-2xs text-muted-foreground">desde {fechaDMY(c.tarifa.vigenteDesde)}</span>}
                        </button>
                      )}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
            {!loading && filas.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                  Ningún destino coincide. Usa <strong>Nueva ruta</strong> para agregarlo.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <p className="text-xs text-muted-foreground">
        Las rutas especiales de varios tramos (ej. Callao – Chancay – Lurín) y el contrato Crosland siguen las reglas del
        tarifario y no se editan aquí.
      </p>

      <MotorZonasPanel
        servicios={servicios}
        devoluciones={devoluciones}
        aprobadas={tarifas}
        onAprobadas={setTarifas}
      />

      <TarifaDialog editar={editar} onClose={() => setEditar(null)} onCambio={onCambio} />
    </div>
  )
}
