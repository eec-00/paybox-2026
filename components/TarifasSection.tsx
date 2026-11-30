'use client'

import { useEffect, useMemo, useState } from 'react'
import { Info, Pencil, Plus, RefreshCw, Route, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { REGLAS_ORDINARIAS, normalizar, productoDe } from '@/lib/pruebas/motorZonas'
import type { TarifaAprobada } from '@/lib/pruebas/pagosConductores'
import { ZONAS_TARIFA } from '@/lib/pruebas/tarifasDistrito'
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
  enExcel: boolean
  celdas: Record<Producto, Celda>
}

const ordenZona = (z: string) => (ZONAS_TARIFA as readonly string[]).indexOf(z)

function armarFilas(tarifas: TarifaAprobada[]): FilaDestino[] {
  const filas = new Map<string, FilaDestino>()
  const fila = (zona: string, distrito: string, enExcel: boolean) => {
    const key = `${zona}|${normalizar(distrito)}`
    let f = filas.get(key)
    if (!f) {
      const vacia = (): Celda => ({ monto: null, origen: null, tarifa: null })
      f = { key, zona, distrito, enExcel, celdas: { GEN: vacia(), IMO: vacia(), DES: vacia() } }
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
    const f = fila(t.zona, excel?.distrito ?? t.distrito, !!excel)
    f.celdas[t.producto] = { monto: t.monto, origen: f.celdas[t.producto].origen === 'excel' ? 'editado' : 'nuevo', tarifa: t }
  }
  return Array.from(filas.values()).sort((a, b) => ordenZona(a.zona) - ordenZona(b.zona) || a.distrito.localeCompare(b.distrito))
}

export function TarifasSection() {
  const [tarifas, setTarifas] = useState<TarifaAprobada[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [buscar, setBuscar] = useState('')
  const [zona, setZona] = useState('')
  const [editar, setEditar] = useState<PrecioAEditar | 'nueva' | null>(null)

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
    return armarFilas(tarifas).filter(f => (!zona || f.zona === zona) && (!q || normalizar(f.distrito).includes(q)))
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
            <Button variant="outline" size="sm" onClick={cargar} disabled={loading} className="h-8 gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </Button>
            <Button size="sm" onClick={() => setEditar('nueva')} className="h-8 gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              Nueva ruta
            </Button>
          </div>
        }
      />

      <div className="flex items-start gap-2.5 rounded-xl border border-info/30 bg-info-soft px-4 py-3 text-sm text-info-ink">
        <Info className="h-4 w-4 shrink-0 mt-0.5" />
        <p>
          Haz clic en un precio para cambiarlo, o en <strong>Poner precio</strong> donde falta. Cada servicio a ese destino con
          ese tipo de servicio usa este precio en Pagos conductores. Los precios marcados <strong>Editado</strong> reemplazan al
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
                <TableCell className="font-medium whitespace-nowrap">{f.distrito}</TableCell>
                {PRODUCTOS.map(k => {
                  const c = f.celdas[k]
                  const abrir = () => setEditar(precioAEditar(f.zona, f.distrito, k, tarifas))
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

      <TarifaDialog editar={editar} onClose={() => setEditar(null)} onCambio={onCambio} />
    </div>
  )
}
