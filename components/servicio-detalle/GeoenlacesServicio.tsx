'use client'

import { useState } from 'react'
import { CheckCircle, Copy, ExternalLink, Link2, RefreshCw, Share2 } from 'lucide-react'
import { formatOdooDateTime } from './formato'
import { Panel } from './Panel'

export interface AutoGeolink {
  tipo: 'individual' | 'conjunto'
  url: string
  expiraAt: string | null
  placas: string[]
  referenciaBooking: string | null
}

const BOTON = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium transition-colors hover:bg-muted/50 sm:h-8'

export function GeoenlacesServicio({ geolinks, cargando }: { geolinks: AutoGeolink[]; cargando: boolean }) {
  const [copiado, setCopiado] = useState<string | null>(null)
  const copiar = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiado(url)
      setTimeout(() => setCopiado(null), 2000)
    } catch { /* silent */ }
  }
  const compartir = async (url: string, label: string) => {
    if (!navigator.share) return copiar(url)
    try { await navigator.share({ title: `Geoenlace ${label}`, url }) }
    catch (err) { if ((err as Error).name !== 'AbortError') copiar(url) }
  }

  return (
    <Panel titulo="Geoenlace GPS" icon={Link2}>
      {cargando ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden /> Buscando geoenlace para este vehículo...
        </p>
      ) : geolinks.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Este servicio todavía no tiene geoenlace. Se crea automáticamente 3h antes de su hora de cita, o apenas el conductor lo inicia.
        </p>
      ) : (
        <div className="space-y-6">
          {geolinks.map((g) => (
            <div key={g.url} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="font-medium">
                    {g.tipo === 'conjunto' ? `Servicio en conjunto: ${g.referenciaBooking}` : 'Automático'}
                    <span className="font-mono font-normal text-muted-foreground"> · {g.placas.join(', ')}</span>
                  </p>
                  {g.expiraAt && <p className="mt-0.5 text-xs text-success-ink">Activo hasta {formatOdooDateTime(g.expiraAt)}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => copiar(g.url)} className={BOTON}>
                    {copiado === g.url ? <CheckCircle className="h-3.5 w-3.5 text-success-ink" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                    {copiado === g.url ? 'Copiado' : 'Copiar'}
                  </button>
                  <button type="button" onClick={() => compartir(g.url, g.placas.join(', '))} className={BOTON}>
                    <Share2 className="h-3.5 w-3.5" aria-hidden /> Compartir
                  </button>
                  <a href={g.url} target="_blank" rel="noopener noreferrer" className={BOTON}>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Abrir
                  </a>
                </div>
              </div>
              <iframe
                src={g.url}
                className="h-80 w-full rounded-lg border border-border/60 sm:h-[420px]"
                loading="lazy"
                title={`Seguimiento GPS ${g.placas.join(', ')}`}
              />
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
