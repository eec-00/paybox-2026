'use client'

import { useId, useState } from 'react'
import { FileSpreadsheet, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FiltroBuscable } from '@/components/FiltroBuscable'
import type { Camion } from '@/lib/servicios/programacion'
import { leerRegOp, type FilaImportada } from '@/lib/servicios/programacionExcel'
import { accion, mensajeDe } from '@/lib/servicios/useProgramacion'
import { fechaCorta } from './columnas'

/** Guarda y avisa si falla. */
function useGuardar(refrescar: () => Promise<unknown>) {
  const [ocupado, setOcupado] = useState(false)
  const guardar = async (body: Record<string, unknown>) => {
    setOcupado(true)
    try {
      await accion(body)
      await refrescar()
      return true
    } catch (e) {
      toast.error(mensajeDe(e))
      return false
    } finally {
      setOcupado(false)
    }
  }
  return { ocupado, guardar }
}

const SIN_CONDUCTOR = 'Sin conductor'

export function CamionesDialog({ camiones, conductores, refrescar, onClose }: {
  camiones: Camion[]; conductores: string[]; refrescar: () => Promise<unknown>; onClose: () => void
}) {
  const { ocupado, guardar } = useGuardar(refrescar)
  const [placa, setPlaca] = useState('')
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Camiones y conductores</DialogTitle>
          <DialogDescription>Cada semana nueva trae una fila por día para estos camiones, con su conductor habitual. Las semanas ya creadas no cambian.</DialogDescription>
        </DialogHeader>
        <ul className="min-h-72 flex-1 space-y-1 overflow-y-auto pr-1">
          {camiones.map((c) => (
            <li key={c.placa} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-sm font-semibold tabular-nums">{c.placa}</span>
              <FiltroBuscable className="flex-1" value={c.conductor ?? 'all'} allLabel={SIN_CONDUCTOR} options={conductores}
                onChange={(v) => guardar({ accion: 'camion', placa: c.placa, conductor: v === 'all' ? null : v })} />
              <Button variant="ghost" size="icon" disabled={ocupado} aria-label={`Quitar ${c.placa}`} title="Quitar de la programación"
                onClick={() => guardar({ accion: 'camion', placa: c.placa, quitar: true })}><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
        <form className="flex gap-2 border-t pt-3" onSubmit={async (e) => {
          e.preventDefault()
          if (await guardar({ accion: 'camion', placa, conductor: null })) setPlaca('')
        }}>
          <Input value={placa} onChange={(e) => setPlaca(e.target.value.toUpperCase())} placeholder="Placa nueva" aria-label="Placa nueva" />
          <Button type="submit" variant="outline" disabled={ocupado || !placa.trim() || camiones.some((c) => c.placa === placa.replace(/[\s-]/g, ''))} className="gap-1.5"><Plus className="size-4" />Agregar</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ColoresDialog({ colores, clientes, puedeEditar, refrescar, onClose }: {
  colores: { cliente: string; color: string }[]; clientes: string[]; puedeEditar: boolean; refrescar: () => Promise<unknown>; onClose: () => void
}) {
  const { ocupado, guardar } = useGuardar(refrescar)
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Colores por cliente</DialogTitle>
          <DialogDescription>Son los mismos para todos, pero cada persona decide si los ve con el botón «Colores».</DialogDescription>
        </DialogHeader>
        <ul className="min-h-72 flex-1 space-y-1 overflow-y-auto pr-1">
          {colores.map((c) => (
            <li key={c.cliente} className="flex items-center gap-3 text-sm">
              {/* Se guarda al cerrar el selector: mientras se arrastra cambia muchas veces */}
              <input type="color" key={c.color} defaultValue={c.color} disabled={!puedeEditar} aria-label={`Color de ${c.cliente}`}
                onBlur={(e) => { if (e.target.value !== c.color) guardar({ accion: 'color', cliente: c.cliente, color: e.target.value }) }}
                className="h-8 w-12 shrink-0 cursor-pointer rounded border bg-transparent p-0.5" />
              <span className="min-w-0 flex-1 truncate" title={c.cliente}>{c.cliente}</span>
              {puedeEditar && <Button variant="ghost" size="icon" disabled={ocupado} aria-label={`Quitar el color de ${c.cliente}`} onClick={() => guardar({ accion: 'color', cliente: c.cliente, quitar: true })}><Trash2 className="size-4" /></Button>}
            </li>
          ))}
        </ul>
        {puedeEditar && (
          <div className="border-t pt-3">
            <FiltroBuscable value="all" allLabel="Agregar un cliente…" options={clientes.filter((c) => !colores.some((x) => x.cliente === c))}
              onChange={(cliente) => { if (cliente !== 'all') guardar({ accion: 'color', cliente, color: '#b6d7a8' }) }} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function ImportarDialog({ desdeInicial, onListo, onClose }: { desdeInicial: string; onListo: () => void; onClose: () => void }) {
  const [desde, setDesde] = useState(desdeInicial)
  const [archivo, setArchivo] = useState<File | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [resultado, setResultado] = useState<{ importados: string[]; omitidos: string[] } | null>(null)
  const id = useId()

  const importar = async () => {
    if (!archivo) return
    setOcupado(true)
    try {
      const filas = leerRegOp(await import('xlsx'), await archivo.arrayBuffer(), desde)
      if (!filas.length) { toast.error(`El archivo no tiene filas desde el ${fechaCorta(desde)}`); return }
      const porDia = agrupar(filas)
      const importados: string[] = []
      // De a 7 días completos: un día nunca queda partido en dos pedidos
      const dias = [...porDia.entries()]
      for (let i = 0; i < dias.length; i += 7) {
        const r = await accion<{ dias: string[] }>({ accion: 'importar', filas: dias.slice(i, i + 7).flatMap(([, f]) => f) })
        importados.push(...r.dias)
      }
      setResultado({ importados: importados.sort(), omitidos: [...porDia.keys()].filter((d) => !importados.includes(d)).sort() })
      onListo()
    } catch (e) {
      toast.error(mensajeDe(e))
    } finally {
      setOcupado(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !ocupado) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Traer desde la hoja REG_OP</DialogTitle>
          <DialogDescription>En Google Sheets: Archivo → Descargar → Microsoft Excel (.xlsx). Después elige aquí ese archivo.</DialogDescription>
        </DialogHeader>
        {resultado ? (
          <div className="space-y-2 text-sm">
            <p>{resultado.importados.length ? `Listo: ${resultado.importados.map(fechaCorta).join(', ')}.` : 'No se importó ningún día.'}</p>
            {resultado.omitidos.length > 0 && <p className="rounded-md bg-warning-soft p-3 text-warning-ink">No se tocaron porque ya tenían datos en PayBox: {resultado.omitidos.map(fechaCorta).join(', ')}.</p>}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="space-y-1.5">
              <label htmlFor={`${id}-a`} className="font-medium">Archivo</label>
              <Input id={`${id}-a`} type="file" accept=".xlsx" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${id}-d`} className="font-medium">Traer desde el día</label>
              <Input id={`${id}-d`} type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="w-44" />
            </div>
            <p className="text-xs text-muted-foreground">Los días que ya tengan servicios en PayBox no se tocan. Las filas con código S… llegan como ya enviadas. Esto no envía nada a Odoo.</p>
          </div>
        )}
        <DialogFooter>
          {resultado ? <Button onClick={onClose}>Cerrar</Button> : (
            <>
              <Button variant="outline" onClick={onClose} disabled={ocupado}>Cancelar</Button>
              <Button onClick={importar} disabled={!archivo || !desde || ocupado} className="gap-1.5">
                {ocupado ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}Traer
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function agrupar(filas: FilaImportada[]) {
  const m = new Map<string, FilaImportada[]>()
  for (const f of filas) m.set(f.fecha, [...(m.get(f.fecha) ?? []), f])
  return m
}
