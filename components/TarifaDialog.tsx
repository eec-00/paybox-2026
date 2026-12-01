'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { REGLAS_ORDINARIAS, claveAprobacion, normalizar, productoDe } from '@/lib/pruebas/motorZonas'
import type { TarifaAprobada } from '@/lib/pruebas/pagosConductores'
import { ZONAS_TARIFA } from '@/lib/pruebas/tarifasDistrito'

// Ventana para poner o cambiar el precio de un destino (módulo Pruebas).
// La usan la página Pruebas > Tarifas y el botón «Poner precio» de Pagos
// conductores. Solo simulación: no paga ni escribe en Odoo.

export type Producto = TarifaAprobada['producto']
export const PRODUCTOS: Producto[] = ['GEN', 'IMO', 'DES']

/** Nombre corto y claro de cada tipo de servicio */
export const PRODUCTO_CORTO: Record<Producto, string> = {
  GEN: 'Contenedor (carga general)',
  IMO: 'Contenedor (IMO / IQBF)',
  DES: 'Despacho (carga suelta)',
}

export function soles(n: number): string {
  return `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export const fechaDMY = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
const hoyLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' })

function leerMonto(v: string): number | null {
  const n = Number(v.replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

async function llamar(url: string, method: string, body?: unknown): Promise<{ tarifa?: TarifaAprobada }> {
  const res = await fetch(url, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'No se pudo guardar')
  return data
}

/** Precio que se abre para editar (un destino y un tipo de servicio) */
export interface PrecioAEditar {
  zona: string
  distrito: string
  producto: Producto
  /** Tarifa ya guardada en Paybox para este destino y tipo (se edita); null si no hay */
  actual: TarifaAprobada | null
  /** Precio del tarifario Excel, si el destino ya lo tenía */
  excel: number | null
  /** Precio sugerido (el de la zona) cuando no hay ninguno */
  sugerido: number | null
  /** Fecha del servicio que originó el pedido (para «solo desde esta fecha») */
  fechaServicio?: string | null
  /** Destino exacto (Almacén de Destino de Odoo); null = todo el distrito */
  almacenId?: number | null
  almacen?: string | null
}

type Alcance = 'todos' | 'desde'

interface Props {
  /** Un precio concreto, o 'nueva' para agregar una ruta con sus tres precios */
  editar: PrecioAEditar | 'nueva' | null
  onClose: () => void
  /** Tarifas tras guardar o quitar: (guardadas o actualizadas, ids quitados) */
  onCambio: (guardadas: TarifaAprobada[], quitadas: string[]) => void
}

export function TarifaDialog({ editar, onClose, onCambio }: Props) {
  const nueva = editar === 'nueva'
  const p = editar && editar !== 'nueva' ? editar : null

  const [zona, setZona] = useState('Provincia')
  const [distrito, setDistrito] = useState('')
  const [montos, setMontos] = useState<Record<Producto, string>>({ GEN: '', IMO: '', DES: '' })
  const [alcance, setAlcance] = useState<Alcance>('todos')
  const [desde, setDesde] = useState(hoyLima())
  const [nota, setNota] = useState('')
  const [soloAlmacen, setSoloAlmacen] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!editar) return
    setError(null)
    if (editar === 'nueva') {
      setZona('Provincia'); setDistrito(''); setMontos({ GEN: '', IMO: '', DES: '' })
      setAlcance('todos'); setDesde(hoyLima()); setNota('')
      return
    }
    const inicial = editar.actual?.monto ?? editar.sugerido ?? editar.excel
    setMontos({ GEN: '', IMO: '', DES: '', [editar.producto]: inicial === null ? '' : String(inicial) })
    // Precio ya guardado: se abre con lo que tiene (todos o desde su fecha).
    // Reemplazar un precio del tarifario rige desde hoy (no toca lo ya liquidado);
    // un destino que no tenía precio aplica a todos sus servicios.
    const vig = editar.actual?.vigenteDesde ?? null
    if (editar.actual) setAlcance(vig ? 'desde' : 'todos')
    else setAlcance(editar.excel !== null ? 'desde' : 'todos')
    setDesde(vig ?? (editar.excel !== null && !editar.actual ? hoyLima() : editar.fechaServicio ?? hoyLima()))
    setNota(editar.actual?.notas ?? '')
    setSoloAlmacen(true)
  }, [editar])

  const vigenteDesde = alcance === 'desde' ? desde || null : null
  const productos = nueva ? PRODUCTOS : p ? [p.producto] : []
  const validos = productos.filter(k => leerMonto(montos[k]) !== null)
  const puedeGuardar = !enviando && validos.length > 0 && (!nueva || distrito.trim().length > 0)
    && productos.every(k => montos[k].trim() === '' || leerMonto(montos[k]) !== null)

  const guardar = async () => {
    setEnviando(true)
    setError(null)
    try {
      const guardadas: TarifaAprobada[] = []
      if (p?.actual) {
        const r = await llamar('/api/pruebas/tarifas-distrito', 'PATCH', {
          id: p.actual.id, monto: leerMonto(montos[p.producto]), vigenteDesde, notas: nota.trim() || null,
        })
        guardadas.push(r.tarifa!)
      } else {
        const destino = nueva ? distrito.trim() : p!.distrito
        for (const k of validos) {
          const r = await llamar('/api/pruebas/tarifas-distrito', 'POST', {
            zona: nueva ? zona : p!.zona, distrito: destino, producto: k, monto: leerMonto(montos[k]), vigenteDesde, notas: nota.trim() || null,
            ...(p?.almacenId && soloAlmacen ? { almacenId: p.almacenId, almacenNombre: p.almacen } : {}),
          })
          guardadas.push(r.tarifa!)
        }
      }
      onCambio(guardadas, [])
      toast.success(guardadas.length === 1 ? `Precio guardado: ${guardadas[0].distrito} · ${soles(guardadas[0].monto)}` : `Ruta guardada con ${guardadas.length} precios`)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setEnviando(false)
    }
  }

  const quitar = async () => {
    if (!p?.actual) return
    setEnviando(true)
    setError(null)
    try {
      await llamar(`/api/pruebas/tarifas-distrito?id=${p.actual.id}`, 'DELETE')
      onCambio([], [p.actual.id])
      toast.success(p.excel !== null ? `${p.distrito} vuelve al precio del tarifario (${soles(p.excel)})` : `Precio quitado: ${p.distrito}`)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Dialog open={editar !== null} onOpenChange={o => { if (!o && !enviando) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{nueva ? 'Nueva ruta' : p?.actual || p?.excel !== null ? 'Cambiar precio' : 'Poner precio'}</DialogTitle>
          <DialogDescription>
            {nueva
              ? 'Destino que todavía no tiene precio. Llena solo los tipos de servicio que apliquen.'
              : p && <>{p.almacen && (p.actual?.almacenId || (p.almacenId && !p.actual)) ? `${p.almacen} · ` : ''}{p.distrito} · {p.zona} · {PRODUCTO_CORTO[p.producto]}</>}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {nueva && (
            <div className="grid grid-cols-[110px_1fr] gap-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Zona</span>
                <select value={zona} onChange={e => setZona(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {ZONAS_TARIFA.map(z => <option key={z} value={z}>{z}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Destino (distrito)</span>
                <Input value={distrito} onChange={e => setDistrito(e.target.value)} placeholder="ej. Huaral" autoFocus />
              </label>
            </div>
          )}

          {p && (p.excel !== null || p.actual || p.sugerido !== null) && (
            <div className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground space-y-0.5">
              {p.actual && <p>Precio actual: <span className="font-semibold text-foreground">{soles(p.actual.monto)}</span></p>}
              {p.excel !== null && <p>Precio del tarifario: <span className="font-semibold text-foreground">{soles(p.excel)}</span></p>}
              {!p.actual && p.excel === null && p.sugerido !== null && (
                <p>Sugerido: <span className="font-semibold text-foreground">{soles(p.sugerido)}</span>, lo que pagan los otros distritos de la {p.zona}.</p>
              )}
            </div>
          )}

          {p?.almacenId && !p.actual && p.excel === null && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs font-medium text-muted-foreground">¿Para qué destino es este precio?</legend>
              <label className="flex items-start gap-2">
                <input type="radio" name="destino" className="mt-1" checked={soloAlmacen} onChange={() => setSoloAlmacen(true)} />
                <span>Solo para <strong>{p.almacen}</strong></span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="destino" className="mt-1" checked={!soloAlmacen} onChange={() => setSoloAlmacen(false)} />
                <span>Para cualquier destino en <strong>{p.distrito}</strong></span>
              </label>
            </fieldset>
          )}

          <div className="space-y-2">
            {productos.map(k => (
              <label key={k} className="flex items-center gap-3">
                <span className="flex-1">{nueva ? PRODUCTO_CORTO[k] : 'Precio a pagar al conductor'}</span>
                <span className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">S/</span>
                  <Input
                    type="number" inputMode="decimal" min="0" step="0.01" value={montos[k]} placeholder={nueva ? '—' : ''}
                    onChange={e => setMontos(m => ({ ...m, [k]: e.target.value }))}
                    autoFocus={!nueva} className="w-32 pl-8 text-right tabular-nums"
                  />
                </span>
              </label>
            ))}
          </div>

          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">¿A qué servicios aplica?</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="alcance" checked={alcance === 'todos'} onChange={() => setAlcance('todos')} />
              A todos los servicios a este destino
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <input type="radio" name="alcance" checked={alcance === 'desde'} onChange={() => setAlcance('desde')} />
              Solo a servicios desde el
              <Input type="date" value={desde} onChange={e => { setDesde(e.target.value); setAlcance('desde') }} className="h-8 w-40" />
            </label>
          </fieldset>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Nota (opcional)</span>
            <Input value={nota} onChange={e => setNota(e.target.value)} maxLength={300} placeholder="ej. acordado con Margiory" />
          </label>

          {error && <p className="text-sm text-destructive-ink">{error}</p>}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {p?.actual ? (
            <Button variant="ghost" className="text-destructive-ink" onClick={quitar} disabled={enviando}>
              {p.excel !== null ? 'Volver al del tarifario' : 'Quitar precio'}
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={enviando}>Cancelar</Button>
            <Button onClick={guardar} disabled={!puedeGuardar}>
              {enviando && <Loader2 className="h-4 w-4 animate-spin" />}
              Guardar
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Arma el precio a editar de un destino: tarifa guardada en Paybox, precio del Excel y sugerido de la zona */
export function precioAEditar(
  zona: string, distrito: string, producto: Producto, aprobadas: TarifaAprobada[], fechaServicio?: string | null,
  almacenId: number | null = null, almacen: string | null = null,
): PrecioAEditar {
  const clave = claveAprobacion(zona, distrito, producto)
  const actual = aprobadas.find(a => claveAprobacion(a.zona, a.distrito, a.producto) === clave && (a.almacenId || null) === (almacenId || null)) ?? null
  const d = normalizar(distrito)
  const excel = REGLAS_ORDINARIAS.find(r => r.zona === zona && productoDe(r) === producto && [r.distrito, ...r.alias].some(n => normalizar(n) === d))
  const deZona = Array.from(new Set(REGLAS_ORDINARIAS.filter(r => r.zona === zona && productoDe(r) === producto).map(r => r.monto)))
  return { zona, distrito, producto, actual, excel: excel?.monto ?? null, sugerido: deZona.length === 1 ? deZona[0] : null, fechaServicio, almacenId, almacen }
}
