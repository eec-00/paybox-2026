'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Minus, Plus } from 'lucide-react'

const CLAVE_ZOOM = 'programacion-zoom'
const MIN = 50
const MAX = 150
const PASO = 10
const ajustar = (z: number) => Math.max(MIN, Math.min(MAX, Math.round(z / PASO) * PASO))

/** Tamaño de la tabla en %, como en Excel: botones, Ctrl + rueda, y se recuerda en el equipo. */
export function useZoom(caja: RefObject<HTMLDivElement | null>) {
  const [zoom, setZoom] = useState(() => {
    try { return ajustar(Number(localStorage.getItem(CLAVE_ZOOM)) || 100) } catch { return 100 }
  })
  const cambiar = useCallback((z: number) => {
    setZoom(ajustar(z))
    try { localStorage.setItem(CLAVE_ZOOM, String(ajustar(z))) } catch { /* solo no se recuerda */ }
  }, [])

  // Lo que se estaba viendo sigue a la vista con el nuevo tamaño
  const previo = useRef(zoom)
  useEffect(() => {
    const c = caja.current
    if (c && previo.current !== zoom) {
      const k = zoom / previo.current
      c.scrollTo(c.scrollLeft * k, c.scrollTop * k)
    }
    previo.current = zoom
  }, [zoom, caja])

  useEffect(() => {
    const c = caja.current
    if (!c) return
    let acumulado = 0
    const conRueda = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault() // que no agrande toda la página
      acumulado += e.deltaY
      // Un panel táctil manda muchos avisos pequeños; una rueda, uno grande
      if (Math.abs(acumulado) < 40) return
      cambiar(previo.current - Math.sign(acumulado) * PASO)
      acumulado = 0
    }
    c.addEventListener('wheel', conRueda, { passive: false })
    return () => c.removeEventListener('wheel', conRueda)
  }, [caja, cambiar])

  return { zoom, cambiar }
}

export function ControlZoom({ zoom, onCambiar }: { zoom: number; onCambiar: (z: number) => void }) {
  const boton = 'flex size-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-40'
  return (
    <div role="group" aria-label="Zoom de la tabla" className="flex shrink-0 items-center gap-0.5 text-xs">
      <button type="button" className={boton} aria-label="Alejar" disabled={zoom <= MIN} onClick={() => onCambiar(zoom - PASO)}><Minus className="size-3.5" /></button>
      <input
        type="range" min={MIN} max={MAX} step={PASO} value={zoom} aria-label="Zoom" aria-valuetext={`${zoom}%`}
        onChange={(e) => onCambiar(Number(e.target.value))} className="hidden w-24 cursor-pointer accent-primary sm:block"
      />
      <button type="button" className={boton} aria-label="Acercar" disabled={zoom >= MAX} onClick={() => onCambiar(zoom + PASO)}><Plus className="size-3.5" /></button>
      <button type="button" className="h-7 w-11 rounded-md text-right font-medium tabular-nums hover:bg-muted" title="Volver a 100%" onClick={() => onCambiar(100)}>{zoom}%</button>
    </div>
  )
}

/** Barra para ir a los lados, encima de la tabla: la de abajo obligaba a bajar hasta el final. */
export function BarraArriba({ caja }: { caja: RefObject<HTMLDivElement | null> }) {
  const barra = useRef<HTMLDivElement>(null)
  // Cuántas veces más ancha es la tabla que lo que se ve
  const [razon, setRazon] = useState(1)
  // Última posición puesta por código: ese aviso no debe volver a mover la tabla
  const puesta = useRef(0)

  useEffect(() => {
    const c = caja.current
    if (!c) return
    const medir = () => setRazon(c.scrollWidth / c.clientWidth)
    const seguir = () => {
      const b = barra.current
      const max = c.scrollWidth - c.clientWidth
      if (!b || max <= 0) return
      b.scrollLeft = (c.scrollLeft / max) * (b.scrollWidth - b.clientWidth)
      puesta.current = b.scrollLeft
    }
    const alCambiar = new ResizeObserver(() => { medir(); seguir() })
    alCambiar.observe(c)
    if (c.firstElementChild) alCambiar.observe(c.firstElementChild)
    c.addEventListener('scroll', seguir, { passive: true })
    return () => { alCambiar.disconnect(); c.removeEventListener('scroll', seguir) }
  }, [caja, razon])

  const alMover = () => {
    const [b, c] = [barra.current, caja.current]
    if (!b || !c || Math.abs(b.scrollLeft - puesta.current) < 1) return
    puesta.current = b.scrollLeft
    c.scrollLeft = (b.scrollLeft / (b.scrollWidth - b.clientWidth)) * (c.scrollWidth - c.clientWidth)
  }

  return (
    <div ref={barra} onScroll={alMover} aria-hidden tabIndex={-1} className="barra-arriba min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
      <div className="h-px" style={{ width: `${razon * 100}%` }} />
    </div>
  )
}
