'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { ClipboardCheck, Loader2 } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import type { TaskTypeFlags } from '@/lib/servicios/hitos'
import {
  AVISOS, avisosDeMarca, demoraSubida, faltaSql, lugarEsperado,
  type Aviso, type Marca, type TipoAviso,
} from '@/lib/servicios/marcas'
import { cargarMarcasPorFecha, cargarNombresConductores, cargarZonas, type Zonas } from '@/lib/servicios/marcasDatos'

type TareaRevisar = TaskTypeFlags & { id: number; name: string }

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  tasks: TareaRevisar[]
}

const TIPOS = Object.keys(AVISOS) as TipoAviso[]
const ACCION_TEXTO: Record<string, string> = { modalidad: 'Quién hace la devolución', cierre: 'Cierre del servicio' }

function fechaLima(diasAtras: number): string {
  return new Date(Date.now() - diasAtras * 86400_000).toLocaleDateString('en-CA', { timeZone: 'America/Lima' })
}
function fechaHora(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', {
    timeZone: 'America/Lima', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

interface Datos { marcas: Marca[]; zonas: Zonas; nombres: Map<string, string> }

async function cargarDatos(desde: string, hasta: string): Promise<Datos> {
  const [marcas, zonas] = await Promise.all([cargarMarcasPorFecha(desde, hasta), cargarZonas()])
  const nombres = await cargarNombresConductores([...new Set(marcas.map((m) => m.conductor_id))])
  return { marcas, zonas, nombres }
}

export function MarcasRevisarDialog({ open, onOpenChange, tasks }: Props) {
  const [desde, setDesde] = useState(() => fechaLima(6))
  const [hasta, setHasta] = useState(() => fechaLima(0))
  const [tipo, setTipo] = useState<TipoAviso | 'todos'>('todos')
  const rangoValido = !!desde && !!hasta && desde <= hasta
  const { data: datos, error: fallo, isLoading: cargando } = useSWR(
    open && rangoValido ? ['marcas-por-revisar', desde, hasta] as const : null,
    ([, d, h]) => cargarDatos(d, h),
  )
  const error = !fallo ? null
    : faltaSql(fallo) ? 'Falta crear la tabla de marcas en la base de datos.'
    : fallo.message || 'No se pudieron cargar las marcas'

  const conAviso = useMemo(() => {
    if (!datos) return []
    const porId = new Map(tasks.map((t) => [t.id, t]))
    return datos.marcas
      .map((m) => {
        const t = porId.get(m.servicio_id)
        // Manda el almacén que tiene hoy el servicio, por si lo corrigieron
        const esperado = (t && m.hito_key ? lugarEsperado(t, m.hito_key) : null) ?? m.lugar_esperado
        return { m, avisos: avisosDeMarca(m, esperado, datos.zonas.lugares, datos.zonas.cocheras) }
      })
      .filter((x) => x.avisos.length > 0)
  }, [datos, tasks])

  const conteo = useMemo(() => {
    const c = Object.fromEntries(TIPOS.map((t) => [t, 0])) as Record<TipoAviso, number>
    conAviso.forEach((x) => x.avisos.forEach((a) => { c[a.tipo]++ }))
    return c
  }, [conAviso])

  // Agrupadas por servicio y conductor, lo más reciente primero
  const grupos = useMemo(() => {
    const g = new Map<string, { m: Marca; avisos: Aviso[] }[]>()
    for (const x of conAviso) {
      if (tipo !== 'todos' && !x.avisos.some((a) => a.tipo === tipo)) continue
      const clave = `${x.m.servicio_id}|${x.m.conductor_id}`
      g.set(clave, [...(g.get(clave) ?? []), x])
    }
    return [...g.values()]
  }, [conAviso, tipo])

  const chip = (activo: boolean) =>
    `h-7 px-2.5 text-xs rounded-full border font-medium transition-colors ${activo ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted'}`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4" />
            Marcas por revisar
          </DialogTitle>
          <DialogDescription>
            Marcas de los conductores que conviene verificar. Son avisos: no significan por sí solos que la hora esté mal.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <label className="flex-1 space-y-1 text-xs text-muted-foreground">
            Desde
            <input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)}
              className="w-full h-9 text-sm border rounded-md px-2 bg-background text-foreground" />
          </label>
          <label className="flex-1 space-y-1 text-xs text-muted-foreground">
            Hasta
            <input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)}
              className="w-full h-9 text-sm border rounded-md px-2 bg-background text-foreground" />
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button className={chip(tipo === 'todos')} onClick={() => setTipo('todos')}>Todas ({conAviso.length})</button>
          {TIPOS.map((t) => (
            <button key={t} className={chip(tipo === t)} onClick={() => setTipo(t)}>{AVISOS[t].label} ({conteo[t]})</button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-3">
          {cargando ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando marcas...
            </p>
          ) : error ? (
            <p className="py-10 text-center text-sm text-destructive">{error}</p>
          ) : grupos.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No hay marcas por revisar en estas fechas.</p>
          ) : grupos.map((g) => {
            const { servicio_id, conductor_id, servicio_nombre } = g[0].m
            return (
              <div key={`${servicio_id}|${conductor_id}`} className="border rounded-lg overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-muted/40 text-xs">
                  <Link href={`/servicios/trailers/${servicio_id}`} className="font-semibold text-primary hover:underline">
                    {servicio_nombre || tasks.find((t) => t.id === servicio_id)?.name || `Servicio #${servicio_id}`}
                  </Link>
                  <span className="text-muted-foreground truncate">{datos?.nombres.get(conductor_id) || 'Conductor sin nombre'}</span>
                </div>
                <ul className="divide-y">
                  {g.map(({ m, avisos }) => {
                    const demora = demoraSubida(m)
                    return (
                      <li key={m.id} className="px-3 py-2 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium">{m.hito_label ?? ACCION_TEXTO[m.accion]}</span>
                          <span className="tabular-nums text-muted-foreground shrink-0">{fechaHora(m.capturado_at)}</span>
                        </div>
                        {avisos.map((a) => (
                          <p key={a.tipo} className="flex items-start gap-1.5 text-xs text-muted-foreground">
                            <span className={`shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold ${AVISOS[a.tipo].clase}`}>{AVISOS[a.tipo].label}</span>
                            <span>{a.texto}</span>
                          </p>
                        ))}
                        {demora && <p className="text-2xs text-muted-foreground">Llegó al sistema {demora}</p>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
