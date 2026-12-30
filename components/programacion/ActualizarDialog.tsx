'use client'

import { useState } from 'react'
import { ArrowRight, Check, Loader2, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { CampoOdoo, FilaProgramacion } from '@/lib/servicios/programacion'
import type { ResultadoCambio } from '@/lib/servicios/programacionSync'
import { cambiarEnOdoo, mensajeDe, type CambioOdoo } from '@/lib/servicios/useProgramacion'
import { fechaCorta, nombreDeCampo } from './columnas'
import { Nota } from './EnviarDialog'

const mostrar = (c: CampoOdoo, v: string | null | undefined) => (!v ? 'vacío' : c === 'fecha' ? fechaCorta(v) : v)

/** Definen el producto de la orden, y Odoo no deja cambiarlo si está confirmada */
const REABREN = new Set<CampoOdoo>(['tipo_servicio', 'tamanio', 'tipo_carga', 'destino'])

/** Confirma los cambios en servicios ya enviados y los aplica también en Odoo. */
export function ActualizarDialog({ cambios, onClose }: { cambios: CambioOdoo[]; onClose: () => void }) {
  // Se puede dejar fuera un dato puntual, como el conductor que vino con la placa
  const [fuera, setFuera] = useState<Set<string>>(new Set())
  const [resultados, setResultados] = useState<Map<number, ResultadoCambio | 'enviando'>>(new Map())
  const [fase, setFase] = useState<'confirmar' | 'enviando' | 'listo'>('confirmar')

  const elegidos = (c: CambioOdoo) => (Object.keys(c.campos) as CampoOdoo[]).filter((k) => !fuera.has(`${c.fila.id}-${k}`))
  const conCambios = cambios.filter((c) => elegidos(c).length)

  const aplicar = async () => {
    setFase('enviando')
    let limpio = true
    for (const c of conCambios) {
      setResultados((p) => new Map(p).set(c.fila.id, 'enviando'))
      let r: ResultadoCambio
      try {
        r = await cambiarEnOdoo(c.fila.id, Object.fromEntries(elegidos(c).map((k) => [k, c.campos[k] ?? null])))
      } catch (e) {
        r = { ok: false, error: `${mensajeDe(e).replace(/\.+$/, '')}. Si alcanzó a cambiar algo en Odoo, se verá en la tabla en un momento` }
      }
      if (!r.ok || r.avisos.length) limpio = false
      setResultados((p) => new Map(p).set(c.fila.id, r))
    }
    if (limpio) {
      toast.success(conCambios.length === 1 ? `${conCambios[0].fila.codigo} actualizado aquí y en Odoo` : `${conCambios.length} servicios actualizados aquí y en Odoo`)
      onClose()
    } else setFase('listo')
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && fase !== 'enviando') onClose() }}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{cambios.length === 1 ? `Cambiar ${cambios[0].fila.codigo ?? 'el servicio'}` : `Cambiar ${cambios.length} servicios`}</DialogTitle>
          <DialogDescription>Ya {cambios.length === 1 ? 'está' : 'están'} en Odoo: se corrige la misma orden, no se crea otra. El conductor verá el cambio en su app.</DialogDescription>
        </DialogHeader>
        <ul className="-mx-1 flex-1 divide-y overflow-y-auto rounded-md border text-sm" aria-live="polite">
          {cambios.map((c) => {
            const r = resultados.get(c.fila.id)
            return (
              <li key={c.fila.id} className="space-y-1.5 px-3 py-2.5">
                <p className="flex flex-wrap items-center gap-x-2">
                  {r === 'enviando' && <Loader2 className="size-4 animate-spin" />}
                  {r && r !== 'enviando' && (r.ok ? <Check className="size-4 text-success" aria-label="Actualizado" /> : <X className="size-4 text-destructive" aria-label="No se cambió" />)}
                  <span className="font-semibold">{c.fila.codigo}</span>
                  <span className="tabular-nums text-muted-foreground">{fechaCorta(c.fila.fecha)}</span>
                  <span>{c.fila.placa}</span>
                  <span className="text-muted-foreground">{c.fila.cliente}</span>
                </p>
                {(Object.keys(c.campos) as CampoOdoo[]).map((k) => {
                  const clave = `${c.fila.id}-${k}`
                  return (
                    <label key={k} className="flex items-start gap-2 text-xs">
                      <Checkbox
                        className="mt-px" checked={!fuera.has(clave)} disabled={fase !== 'confirmar'}
                        onCheckedChange={() => setFuera((p) => { const n = new Set(p); if (!n.delete(clave)) n.add(clave); return n })}
                      />
                      <span className="w-32 shrink-0 font-medium">{nombreDeCampo(k)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="text-muted-foreground line-through">{mostrar(k, c.fila[k])}</span>
                        <ArrowRight className="mx-1 inline size-3" aria-label="pasa a" />
                        <span className="font-semibold">{mostrar(k, c.campos[k])}</span>
                      </span>
                    </label>
                  )
                })}
                {!r && elegidos(c).some((k) => REABREN.has(k)) && (
                  <p className="text-xs text-muted-foreground">Si cambia el tipo de servicio o la zona, la orden se reabre y se vuelve a confirmar en Odoo. Conserva su código. Tarda unos segundos.</p>
                )}
                {r && r !== 'enviando' && (r.ok ? r.avisos.map((a) => <Nota key={a} tono="ojo">{a}</Nota>) : <Nota tono="mal">{r.error}</Nota>)}
              </li>
            )
          })}
        </ul>
        <DialogFooter>
          {fase === 'listo' ? <Button onClick={onClose}>Cerrar</Button> : (
            <>
              <Button variant="outline" onClick={onClose} disabled={fase === 'enviando'}>Cancelar</Button>
              {/* Sin foco inicial: el Enter con que se escribió la celda no debe confirmarlo */}
              <Button onClick={aplicar} disabled={fase === 'enviando' || !conCambios.length} className="gap-1.5">
                {fase === 'enviando' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}Actualizar en Odoo
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MoverDialog({ fila, onMover, onClose }: { fila: FilaProgramacion; onMover: (fecha: string) => void; onClose: () => void }) {
  const [fecha, setFecha] = useState(fila.fecha)
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onMover(fecha) }}>
          <DialogHeader>
            <DialogTitle>Cambiar de día</DialogTitle>
            <DialogDescription>{[fila.codigo, fila.placa, fila.cliente].filter(Boolean).join(' · ')}</DialogDescription>
          </DialogHeader>
          <Input type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} aria-label="Nuevo día" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={!fecha || fecha === fila.fecha}>Cambiar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
