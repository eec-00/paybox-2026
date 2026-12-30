'use client'

import { useEffect, useRef } from 'react'
import { stageDotColor } from './etapaColor'

interface Etapa { id: number; name: string }

/** Etapas de Odoo. En pantallas chicas se desliza y abre centrada en la actual. */
export function BarraEtapas({ etapas, actualId, puedeEditar, cambiando, onCambiar }: {
  etapas: Etapa[]
  actualId: number | null
  puedeEditar: boolean
  cambiando: boolean
  onCambiar: (etapa: Etapa) => void
}) {
  const barra = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const caja = barra.current
    const actual = caja?.querySelector<HTMLElement>('[aria-current]')
    if (caja && actual) caja.scrollLeft = actual.offsetLeft - (caja.clientWidth - actual.offsetWidth) / 2
  }, [actualId, etapas])

  return (
    <div ref={barra} className="relative flex overflow-x-auto rounded-lg border border-border/60 bg-card" role="group" aria-label="Etapa del servicio">
      {etapas.map((s, i) => {
        const actual = actualId === s.id
        return (
          <button
            key={s.id}
            type="button"
            aria-current={actual ? 'step' : undefined}
            disabled={actual || cambiando || !puedeEditar}
            onClick={() => onCambiar(s)}
            className={`flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-xs font-medium transition-colors sm:min-h-9 ${i > 0 ? 'border-l border-border/60' : ''} ${
              actual ? 'bg-primary text-primary-foreground' : puedeEditar ? 'hover:bg-muted/60 disabled:opacity-50' : 'cursor-default'
            }`}
            title={actual ? 'Etapa actual' : puedeEditar ? `Pasar a "${s.name}"` : s.name}
          >
            <span className={`h-2 w-2 rounded-full ${stageDotColor(s.name)}`} aria-hidden />
            {s.name}
          </button>
        )
      })}
    </div>
  )
}
