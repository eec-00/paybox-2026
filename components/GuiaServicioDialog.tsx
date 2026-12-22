'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { FileCheck2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  ESTADOS_GUIA, ESTADOS_GUIA_KEYS, leerNumeros, numeroInvalido, type EstadoGuia, type GuiaServicio,
} from '@/lib/servicios/guias'
import { cargarHistorialGuia } from '@/lib/servicios/useGuias'

interface Props {
  servicio: { id: number; codigo: string; cliente: string }
  guia: GuiaServicio | undefined
  /** Números que se leen del nombre del PDF adjunto en Odoo */
  sugeridos: { remitente: string | null; transportista: string | null }
  puedeEditar: boolean
  onClose: () => void
  onSaved: () => void
}

function fechaHora(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', {
    timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function CampoNumeros({ id, label, value, onChange, sugerido, disabled }: {
  id: string; label: string; value: string; onChange: (v: string) => void; sugerido: string | null; disabled: boolean
}) {
  const falta = sugerido && !leerNumeros(value).includes(sugerido)
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} autoComplete="off" placeholder="Ej. EG03-8686" className="font-mono" />
      {falta && !disabled && (
        <button type="button" className="text-xs text-primary hover:underline"
          onClick={() => onChange([...leerNumeros(value), sugerido].join(', '))}>
          Usar {sugerido} (PDF de Odoo)
        </button>
      )}
    </div>
  )
}

export function GuiaServicioDialog({ servicio, guia, sugeridos, puedeEditar, onClose, onSaved }: Props) {
  const [estado, setEstado] = useState<EstadoGuia>(guia?.estado ?? 'pendiente')
  const [manual, setManual] = useState(guia?.guia_manual ?? false)
  const [remitente, setRemitente] = useState((guia?.remitente ?? []).join(', '))
  const [transportista, setTransportista] = useState((guia?.transportista ?? []).join(', '))
  const [nota, setNota] = useState(guia?.nota ?? '')
  // Con la que se abrió: si la lista se refresca detrás, el servidor igual
  // detecta que otra persona guardó antes.
  const [version] = useState(guia?.updated_at ?? null)
  const [guardando, setGuardando] = useState(false)
  const { data: historial } = useSWR(guia ? ['guia-historial', servicio.id, guia.updated_at] as const : null, ([, id]) => cargarHistorialGuia(id))
  const bloqueado = !puedeEditar || guardando

  const guardar = async () => {
    const invalido = numeroInvalido([...leerNumeros(remitente), ...leerNumeros(transportista)])
    if (invalido) { toast.error(`"${invalido}" no parece un número de guía (ej. EG03-8686)`); return }
    setGuardando(true)
    try {
      const res = await fetch('/api/servicios/guias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ servicio_id: servicio.id, estado, guia_manual: manual, remitente, transportista, nota, version }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'No se pudo guardar la guía')
      toast.success(`Guía de ${servicio.codigo} guardada`)
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar la guía')
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileCheck2 className="h-4 w-4" />Guía física · {servicio.codigo}</DialogTitle>
          <DialogDescription>{servicio.cliente}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Estado de la guía">
            {ESTADOS_GUIA_KEYS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={estado === k} disabled={bloqueado} onClick={() => setEstado(k)}
                className={`rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed ${
                  estado === k ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'border-border hover:bg-muted'
                }`}>
                <span className="block text-sm font-medium">{ESTADOS_GUIA[k].label}</span>
                <span className="block text-xs text-muted-foreground">{ESTADOS_GUIA[k].ayuda}</span>
              </button>
            ))}
          </div>

          <CampoNumeros id="guia-remitente" label="N° guía remitente" value={remitente} onChange={setRemitente} sugerido={sugeridos.remitente} disabled={bloqueado} />
          <CampoNumeros id="guia-transportista" label="N° guía transportista" value={transportista} onChange={setTransportista} sugerido={sugeridos.transportista} disabled={bloqueado} />
          <p className="text-xs text-muted-foreground">Si hay más de una guía, sepáralas con coma.</p>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={manual} onCheckedChange={(v) => setManual(v === true)} disabled={bloqueado} />
            Se usó guía manual
          </label>

          <div className="space-y-1">
            <label htmlFor="guia-nota" className="text-xs text-muted-foreground">Nota (opcional)</label>
            <Input id="guia-nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} disabled={bloqueado} autoComplete="off" />
          </div>

          {historial && historial.cambios.length > 0 && (
            <div className="border-t pt-3">
              <p className="text-xs font-medium mb-1">Últimos cambios</p>
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {historial.cambios.map((c) => (
                  <li key={c.id}>
                    {fechaHora(c.cambiado_at)} · {ESTADOS_GUIA[c.estado]?.label ?? c.estado} · {(c.cambiado_por && historial.nombres.get(c.cambiado_por)) || 'Usuario'}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>{puedeEditar ? 'Cancelar' : 'Cerrar'}</Button>
          {puedeEditar && (
            <Button onClick={guardar} disabled={guardando} className="gap-1.5">
              {guardando && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Guardar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
