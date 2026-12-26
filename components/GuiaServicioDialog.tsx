'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { FileCheck2, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  contarGuias, ESTADOS_GUIA, ESTADOS_GUIA_KEYS, limpiarNumero, MAX_GUIAS, textoConteo, TIPOS_GUIA, validarGuias,
  type EstadoGuia, type Guia, type GuiaServicio, type TipoGuia,
} from '@/lib/servicios/guias'
import { cargarHistorialGuia } from '@/lib/servicios/useGuias'

interface Props {
  servicio: { id: number; codigo: string; cliente: string }
  registro: GuiaServicio | undefined
  /** Números que se leen del nombre del PDF adjunto en Odoo */
  sugeridos: Record<TipoGuia, string | null>
  puedeEditar: boolean
  onClose: () => void
  onSaved: () => void
}

type Fila = Guia & { key: number }
const TIPOS = Object.keys(TIPOS_GUIA) as TipoGuia[]

function fechaHora(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', {
    timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

/** Con qué guías arranca la ventana: las guardadas; si no hay, las que tienen
 * PDF en Odoo; si tampoco, una en blanco. */
function guiasIniciales(registro: GuiaServicio | undefined, sugeridos: Props['sugeridos']): Guia[] {
  if (registro?.guias.length) return registro.guias
  const deOdoo = TIPOS.filter((tipo) => sugeridos[tipo])
  return (deOdoo.length ? deOdoo : [TIPOS[0]])
    .map((tipo) => ({ tipo, numero: sugeridos[tipo], estado: 'pendiente', manual: false }))
}

export function GuiaServicioDialog({ servicio, registro, sugeridos, puedeEditar, onClose, onSaved }: Props) {
  const [filas, setFilas] = useState<Fila[]>(() => guiasIniciales(registro, sugeridos).map((g, key) => ({ ...g, key })))
  const [sinGuia, setSinGuia] = useState(registro?.sin_guia ?? false)
  const [planta, setPlanta] = useState(registro?.planta ?? false)
  const [nota, setNota] = useState(registro?.nota ?? '')
  // Con la que se abrió: si la lista se refresca detrás, el servidor igual
  // detecta que otra persona guardó antes.
  const [version] = useState(registro?.updated_at ?? null)
  const [guardando, setGuardando] = useState(false)
  const { data: historial } = useSWR(
    registro ? ['guia-historial', servicio.id, registro.updated_at] as const : null,
    ([, id]) => cargarHistorialGuia(id),
  )
  const bloqueado = !puedeEditar || guardando

  const cambiar = (key: number, cambio: Partial<Guia>) =>
    setFilas((prev) => prev.map((f) => (f.key === key ? { ...f, ...cambio } : f)))
  const agregar = (tipo: TipoGuia, numero: string | null = null) =>
    setFilas((prev) => [...prev, { tipo, numero, estado: 'pendiente', manual: false, key: Math.max(-1, ...prev.map((f) => f.key)) + 1 }])
  const marcarTodas = (estado: EstadoGuia) => setFilas((prev) => prev.map((f) => ({ ...f, estado })))
  // PDF en Odoo cuyo número todavía no está en la lista
  const faltantes = TIPOS.filter((tipo) =>
    sugeridos[tipo] && !filas.some((f) => f.tipo === tipo && limpiarNumero(f.numero ?? '') === sugeridos[tipo]))

  const guardar = async () => {
    // En planta la guía llega después: una fila sin llenar no es una guía
    const llenas = planta ? filas.filter((f) => limpiarNumero(f.numero ?? '') || f.manual || f.estado !== 'pendiente') : filas
    const guias = sinGuia ? [] : validarGuias(llenas)
    if (typeof guias === 'string') { toast.error(guias); return }
    setGuardando(true)
    try {
      const res = await fetch('/api/servicios/guias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ servicio_id: servicio.id, guias, sin_guia: sinGuia, planta, nota, version }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'No se pudieron guardar las guías')
      toast.success(`Guías de ${servicio.codigo} guardadas`)
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudieron guardar las guías')
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileCheck2 className="h-4 w-4" />Guías físicas · {servicio.codigo}</DialogTitle>
          <DialogDescription>{servicio.cliente}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={sinGuia} onCheckedChange={(v) => { setSinGuia(v === true); if (v === true) setPlanta(false) }} disabled={bloqueado} />
              Este servicio no lleva guía / Otro
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={planta} onCheckedChange={(v) => { setPlanta(v === true); if (v === true) setSinGuia(false) }} disabled={bloqueado} />
              Planta
            </label>
            {planta && (
              <p className="pl-6 text-xs text-muted-foreground">No saldrá como pendiente. Puedes guardar sin guía y agregarla cuando llegue.</p>
            )}
          </div>

          {!sinGuia && (
            <div className="space-y-2">
              {filas.length > 1 && puedeEditar && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  Marcar todas:
                  {ESTADOS_GUIA_KEYS.map((k) => (
                    <button key={k} type="button" disabled={bloqueado} onClick={() => marcarTodas(k)} className="text-primary hover:underline">{ESTADOS_GUIA[k].label}</button>
                  ))}
                </div>
              )}

              {filas.map((f, i) => (
                <div key={f.key} role="group" aria-label={`Guía ${i + 1}`} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <select aria-label="Tipo de guía" value={f.tipo} disabled={bloqueado}
                      onChange={(e) => cambiar(f.key, { tipo: e.target.value as TipoGuia })}
                      className="h-9 rounded-md border bg-background px-2 text-sm">
                      {TIPOS.map((t) => <option key={t} value={t}>{TIPOS_GUIA[t]}</option>)}
                    </select>
                    <Input aria-label="Número de guía" value={f.numero ?? ''} disabled={bloqueado} autoComplete="off" placeholder="N° (ej. EG03-8686)"
                      onChange={(e) => cambiar(f.key, { numero: e.target.value })} className="h-9 flex-1 min-w-0 font-mono" />
                    {puedeEditar && (
                      <Button type="button" variant="ghost" size="icon" aria-label={`Quitar guía ${i + 1}`} title="Quitar" disabled={bloqueado}
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => setFilas((prev) => prev.filter((x) => x.key !== f.key))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={`Estado de la guía ${i + 1}`}>
                    {ESTADOS_GUIA_KEYS.map((k) => (
                      <button key={k} type="button" role="radio" aria-checked={f.estado === k} disabled={bloqueado} title={ESTADOS_GUIA[k].ayuda}
                        onClick={() => cambiar(f.key, { estado: k })}
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed ${
                          f.estado === k ? `${ESTADOS_GUIA[k].clase} ring-1 ring-current` : 'text-muted-foreground hover:bg-muted'
                        }`}>
                        {ESTADOS_GUIA[k].label}
                      </button>
                    ))}
                    <label className="ml-auto flex items-center gap-1.5 text-xs">
                      <Checkbox checked={f.manual} onCheckedChange={(v) => cambiar(f.key, { manual: v === true })} disabled={bloqueado} />
                      Guía manual
                    </label>
                  </div>
                </div>
              ))}

              {puedeEditar && filas.length < MAX_GUIAS && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" disabled={bloqueado}
                    onClick={() => agregar(filas.at(-1)?.tipo ?? TIPOS[0])}>
                    <Plus className="h-3.5 w-3.5" />Agregar guía
                  </Button>
                  {faltantes.map((tipo) => (
                    <button key={tipo} type="button" disabled={bloqueado} onClick={() => agregar(tipo, sugeridos[tipo])} className="text-xs text-primary hover:underline">
                      Agregar {sugeridos[tipo]} (PDF de Odoo)
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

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
                    {fechaHora(c.cambiado_at)} · {textoConteo(contarGuias(c)) || 'Sin guías registradas'} · {(c.cambiado_por && historial.nombres.get(c.cambiado_por)) || 'Usuario'}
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
