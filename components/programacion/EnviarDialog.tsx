'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Loader2, Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { FilaProgramacion } from '@/lib/servicios/programacion'
import type { ResultadoEnvio, Revision } from '@/lib/servicios/programacionOdoo'
import { mensajeDe, pedirEnvio } from '@/lib/servicios/useProgramacion'
import { fechaCorta } from './columnas'

interface Props {
  /** Filas completas, listas para enviar */
  filas: FilaProgramacion[]
  incompletas: number
  onClose: () => void
  /** Después de cada envío, para refrescar la tabla */
  onEnviada: () => void
}

type Resultado = ResultadoEnvio | 'enviando'
const plural = (n: number) => `${n} servicio${n === 1 ? '' : 's'}`

export function EnviarDialog({ filas: iniciales, incompletas, onClose, onEnviada }: Props) {
  // Foto de cuando se abrió: la tabla sigue actualizándose detrás
  const [filas] = useState(iniciales)
  const [revision, setRevision] = useState<Map<number, Revision> | null>(null)
  const [errorRevision, setErrorRevision] = useState<string | null>(null)
  const [elegidas, setElegidas] = useState<Set<number>>(new Set())
  const [resultados, setResultados] = useState<Map<number, Resultado>>(new Map())
  const [fase, setFase] = useState<'revisar' | 'enviando' | 'listo'>('revisar')
  const detener = useRef(false)

  useEffect(() => {
    let vivo = true
    pedirEnvio<{ filas: Revision[] }>({ revisar: filas.map((f) => f.id) })
      .then(({ filas: r }) => {
        if (!vivo) return
        setRevision(new Map(r.map((x) => [x.id, x])))
        setElegidas(new Set(r.filter((x) => !x.error && !x.duplicado).map((x) => x.id)))
      })
      .catch((e) => { if (vivo) setErrorRevision(mensajeDe(e)) })
    return () => { vivo = false }
  }, [filas])

  const enviar = async () => {
    setFase('enviando')
    detener.current = false
    // De a uno y en orden: si algo falla, se sabe exactamente cuál fue
    for (const f of filas.filter((x) => elegidas.has(x.id))) {
      if (detener.current) break
      setResultados((p) => new Map(p).set(f.id, 'enviando'))
      let r: ResultadoEnvio
      try {
        r = await pedirEnvio<ResultadoEnvio>({ id: f.id, acepta_duplicado: !!revision?.get(f.id)?.duplicado })
      } catch (e) {
        r = { ok: false, error: `${mensajeDe(e)}. Mira la tabla antes de reintentar: puede que sí se haya enviado` }
      }
      setResultados((p) => new Map(p).set(f.id, r))
      onEnviada()
    }
    setFase('listo')
  }

  const alternar = (id: number) => setElegidas((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n })
  const enviados = [...resultados.values()].filter((r) => r !== 'enviando' && r.ok).length
  const fallidos = [...resultados.values()].filter((r) => r !== 'enviando' && !r.ok).length
  const cerrar = () => { if (fase !== 'enviando') onClose() }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) cerrar() }}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Enviar a Odoo</DialogTitle>
          <DialogDescription>
            {fase === 'listo'
              ? `${plural(enviados)} en Odoo${fallidos ? ` · ${fallidos} con problemas` : ''}`
              : 'Se crea y confirma una orden real en Odoo por cada servicio marcado. El conductor lo verá en su app.'}
            {incompletas > 0 && fase === 'revisar' && ` Además hay ${incompletas} con datos por completar, que no se envían.`}
          </DialogDescription>
        </DialogHeader>

        {errorRevision ? (
          <p className="rounded-md bg-destructive-soft p-3 text-sm text-destructive-ink">No se pudo revisar con Odoo: {errorRevision}</p>
        ) : !revision ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Revisando {plural(filas.length)} con Odoo…</p>
        ) : (
          <ul className="-mx-1 flex-1 divide-y overflow-y-auto rounded-md border text-sm" aria-live="polite">
            {filas.map((f) => {
              const r = revision.get(f.id)
              const res = resultados.get(f.id)
              return (
                <li key={f.id} className="flex items-start gap-3 px-3 py-2">
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                    {res === 'enviando' ? <Loader2 className="size-4 animate-spin" />
                      : res ? (res.ok ? <Check className="size-4 text-success" aria-label="Enviado" /> : <X className="size-4 text-destructive" aria-label="No se envió" />)
                        : <Checkbox checked={elegidas.has(f.id)} disabled={fase !== 'revisar' || !r || !!r.error} onCheckedChange={() => alternar(f.id)} aria-label={`Enviar ${f.placa} del ${fechaCorta(f.fecha)}`} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className="tabular-nums text-muted-foreground">{fechaCorta(f.fecha)}</span>
                      <span className="font-semibold">{f.placa}</span>
                      <span>{f.cliente}</span>
                      <span className="text-muted-foreground">{f.tipo_servicio}{f.referencia ? ` · ${f.referencia}` : ''}</span>
                      {res && res !== 'enviando' && res.ok && <span className="font-semibold text-success-ink">{res.codigo}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground" title={`${f.almacen_retiro} → ${f.destino}`}>{f.almacen_retiro} → {f.destino}</p>
                    {!res && r?.error && <Nota tono="mal">{r.error}</Nota>}
                    {!res && r?.duplicado && <Nota tono="ojo">Ya hay uno igual en Odoo: {r.duplicado}. Márcalo solo si es otro servicio.</Nota>}
                    {!res && r?.avisos.map((a) => <Nota key={a} tono="ojo">{a}</Nota>)}
                    {res && res !== 'enviando' && (res.ok
                      ? res.avisos.map((a) => <Nota key={a} tono="ojo">{a}</Nota>)
                      : <Nota tono="mal">{res.error}</Nota>)}
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <DialogFooter>
          {fase === 'enviando' ? (
            <>
              <p className="mr-auto self-center text-sm text-muted-foreground">{enviados + fallidos} de {elegidas.size}. No cierres esta página.</p>
              <Button variant="outline" onClick={() => { detener.current = true }}>Detener después de este</Button>
            </>
          ) : fase === 'listo' ? <Button onClick={onClose}>Cerrar</Button> : (
            <>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button onClick={enviar} disabled={!elegidas.size} className="gap-1.5"><Send className="size-4" />Enviar {plural(elegidas.size)}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function Nota({ tono, children }: { tono: 'mal' | 'ojo'; children: React.ReactNode }) {
  return (
    <p className={`mt-0.5 flex items-start gap-1 text-xs ${tono === 'mal' ? 'text-destructive-ink' : 'text-warning-ink'}`}>
      <AlertTriangle className="mt-0.5 size-3 shrink-0" />{children}
    </p>
  )
}
