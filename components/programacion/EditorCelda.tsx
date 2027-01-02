'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { normalizar } from '@/lib/servicios/programacion'

const MAX_OPCIONES = 60
const ALTO_LISTA = 240

interface Props {
  inicial: string
  /** Empezó escribiendo encima: reemplaza lo que había */
  reemplaza: boolean
  /** Null = texto libre */
  opciones: string[] | null
  detalle?: (opcion: string) => string | null
  celda: DOMRect
  /** Zoom de la tabla (1 = 100%) */
  escala: number
  etiqueta: string
  /** `mover`: hacia dónde va la selección después de guardar */
  onGuardar: (valor: string, mover: 'abajo' | 'arriba' | 'derecha' | 'izquierda' | null) => void
  onCancelar: () => void
}

/** Editor sobre la celda. Con lista, escribir filtra y Enter toma la resaltada. */
export function EditorCelda({ inicial, reemplaza, opciones, detalle, celda, escala, etiqueta, onGuardar, onCancelar }: Props) {
  const [texto, setTexto] = useState(inicial)
  const [tocado, setTocado] = useState(reemplaza)
  const [resaltada, setResaltada] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const lista = useRef<HTMLUListElement>(null)
  const listo = useRef(false)

  useEffect(() => {
    input.current?.focus()
    if (!reemplaza) input.current?.select()
  }, [reemplaza])

  const filtradas = useMemo(() => {
    if (!opciones) return []
    // Recién abierta muestra todo; al escribir, primero las que empiezan igual
    const q = tocado ? normalizar(texto) : ''
    if (!q) return opciones.slice(0, MAX_OPCIONES)
    const con = opciones.filter((o) => normalizar(o).includes(q))
    return [...con.filter((o) => normalizar(o).startsWith(q)), ...con.filter((o) => !normalizar(o).startsWith(q))].slice(0, MAX_OPCIONES)
  }, [opciones, texto, tocado])

  // Escribiendo, la primera coincidencia queda lista para Enter
  const activa = resaltada >= 0 ? resaltada : tocado && texto.trim() && filtradas.length ? 0 : -1
  useEffect(() => {
    lista.current?.children[activa]?.scrollIntoView({ block: 'nearest' })
  }, [activa])

  const guardar = (valor: string, mover: Parameters<Props['onGuardar']>[1]) => {
    if (listo.current) return
    listo.current = true
    onGuardar(valor, mover)
  }
  const elegido = () => filtradas[activa] ?? texto

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); listo.current = true; onCancelar() }
    else if (e.key === 'Enter') { e.preventDefault(); guardar(elegido(), e.shiftKey ? 'arriba' : 'abajo') }
    else if (e.key === 'Tab') { e.preventDefault(); guardar(elegido(), e.shiftKey ? 'izquierda' : 'derecha') }
    else if (opciones && e.key === 'ArrowDown') { e.preventDefault(); setResaltada(Math.min(activa + 1, filtradas.length - 1)) }
    else if (opciones && e.key === 'ArrowUp') { e.preventDefault(); setResaltada(Math.max(activa - 1, 0)) }
  }

  const arriba = celda.bottom + ALTO_LISTA > window.innerHeight && celda.top > ALTO_LISTA
  return (
    <div className="fixed z-50 text-xs" style={{ left: celda.left, top: celda.top, width: Math.max(celda.width, opciones ? 220 : 160) }}>
      <input
        ref={input}
        value={texto}
        aria-label={etiqueta}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => { setTexto(e.target.value); setTocado(true); setResaltada(-1) }}
        onKeyDown={onKeyDown}
        // Al salir haciendo clic en otra celda se guarda lo escrito, sin elegir por la persona
        onBlur={() => guardar(texto, null)}
        className="w-full border-2 border-ring bg-white px-1.5 text-black shadow-lg outline-none"
        // Alejado, la celda es muy baja: el editor se queda en un tamaño que se lee
        style={{ height: Math.max(celda.height + 2, 26), fontSize: 12 * Math.max(escala, 1) }}
      />
      {opciones && filtradas.length > 0 && (
        <ul
          ref={lista}
          role="listbox"
          className={cn('absolute left-0 w-full min-w-56 overflow-y-auto rounded-md border bg-popover py-1 text-popover-foreground shadow-xl', arriba ? 'bottom-full mb-0.5' : 'top-full mt-0.5')}
          style={{ maxHeight: ALTO_LISTA }}
        >
          {filtradas.map((o, i) => (
            <li
              key={o}
              role="option"
              aria-selected={i === activa}
              onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); guardar(o, null) }}
              onMouseMove={() => { if (i !== activa) setResaltada(i) }}
              className={cn('cursor-pointer px-2 py-1.5', i === activa && 'bg-accent text-accent-foreground')}
            >
              {o}
              {detalle?.(o) && <span className="ml-1.5 opacity-70">· {detalle(o)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
