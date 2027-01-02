'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { cn } from '@/lib/utils'

// Selector de filtro con buscador, para listas largas (cientos de clientes,
// conductores o almacenes) donde el Select común obliga a hacer scroll.
// Mismo aspecto que SelectTrigger. Dos versiones con la misma lista:
// FiltroBuscable (una opción; el valor "all" = sin filtrar) y
// FiltroBuscableMultiple (varias a la vez; lista vacía = sin filtrar).

const MAX_VISIBLES = 200

/** Minúsculas y sin tildes: "Almacén" encuentra "almacen". */
const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

interface PropsComunes {
  options: string[]
  /** Texto de la opción "todos" (sin filtro), ej. "Todos los clientes" */
  allLabel: string
  /** Texto del botón sin nada elegido, si el espacio es corto (ej. "Cliente") */
  etiqueta?: string
  className?: string
}

export function FiltroBuscable({ value, onChange, ...resto }: PropsComunes & {
  value: string
  onChange: (value: string) => void
}) {
  return (
    <ListaBuscable
      {...resto}
      seleccion={value === 'all' ? [] : [value]}
      onElegir={(v) => onChange(v ?? 'all')}
      resumen={value}
    />
  )
}

export function FiltroBuscableMultiple({ values, onChange, options, plural, ...resto }: PropsComunes & {
  values: string[]
  onChange: (values: string[]) => void
  /** Para resumir varias elegidas, ej. "clientes" → "3 clientes" */
  plural: string
}) {
  return (
    <ListaBuscable
      {...resto}
      multiple
      options={options}
      seleccion={values}
      onElegir={(v) => onChange(v === null ? [] : values.includes(v) ? values.filter((x) => x !== v) : [...values, v])}
      resumen={values.length === 1 ? values[0] : `${values.length} ${plural}`}
    />
  )
}

function ListaBuscable({ seleccion, onElegir, resumen, multiple = false, options, allLabel, etiqueta = allLabel, className }: PropsComunes & {
  seleccion: string[]
  /** null = la opción "todos" */
  onElegir: (value: string | null) => void
  /** Texto del botón cuando hay algo elegido */
  resumen: string
  multiple?: boolean
}) {
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const [activo, setActivo] = useState(0)
  // Lo que ya estaba elegido al abrir va primero, para encontrarlo y quitarlo
  // sin buscarlo. Se fija al abrir: la lista no salta mientras se va marcando.
  const [primero, setPrimero] = useState<string[]>([])
  const raiz = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const lista = useRef<HTMLUListElement>(null)
  const listaId = useId()

  const filtradas = useMemo(() => {
    const q = normalizar(texto.trim())
    const todas = primero.length ? [...primero, ...options.filter((o) => !primero.includes(o))] : options
    const base = q ? todas.filter((o) => normalizar(o).includes(q)) : todas
    return base.slice(0, MAX_VISIBLES)
  }, [options, primero, texto])
  // Índice 0 = "todos"; las opciones van de 1 en adelante
  const items = useMemo(() => [{ v: null, label: allLabel }, ...filtradas.map((o) => ({ v: o, label: o }))], [allLabel, filtradas])

  const cerrar = () => { setAbierto(false); setTexto('') }
  const abrir = () => { if (multiple) setPrimero(seleccion); setAbierto(true) }
  const elegir = (v: string | null) => {
    onElegir(v)
    // Con varias se queda abierta para seguir marcando; el texto queda
    // seleccionado, así lo próximo que se escriba reemplaza la búsqueda.
    if (multiple && v !== null) input.current?.select()
    else cerrar()
  }
  const elegido = (v: string | null) => (v === null ? seleccion.length === 0 : seleccion.includes(v))

  // Con varias ya marcadas no se resalta "todos": un Enter las borraría
  const inicial = multiple && seleccion.length > 0 ? 1 : 0

  // Cerrar al hacer clic afuera
  useEffect(() => {
    if (!abierto) return
    const onDown = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) cerrar() }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [abierto])

  useEffect(() => {
    if (!abierto) return
    input.current?.focus()
    const i = multiple ? inicial : items.findIndex((it) => elegido(it.v))
    setActivo(i >= 0 ? i : 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setActivo(texto ? 1 : inicial) }, [texto])

  // Mantener visible la opción resaltada al navegar con flechas
  useEffect(() => {
    lista.current?.querySelector<HTMLElement>(`[data-i="${activo}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activo])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActivo((i) => Math.min(i + 1, items.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[activo]) elegir(items[activo].v) }
    else if (e.key === 'Escape') { e.preventDefault(); cerrar() }
  }

  const filtrando = seleccion.length > 0

  return (
    <div ref={raiz} data-lista-abierta={abierto || undefined} className={cn('relative', className)}>
      <button
        type="button"
        role="combobox"
        aria-expanded={abierto}
        aria-controls={listaId}
        aria-haspopup="listbox"
        onClick={() => (abierto ? cerrar() : abrir())}
        className={cn(
          'border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50 flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-xs whitespace-nowrap shadow-xs outline-none transition-[color,box-shadow] focus-visible:ring-[3px]',
          !filtrando && 'text-muted-foreground'
        )}
        title={filtrando ? seleccion.join('\n') : allLabel}
      >
        <span className="truncate">{filtrando ? resumen : etiqueta}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>

      {abierto && (
        <div className="absolute left-0 top-full z-50 mt-1 w-full min-w-[16rem] max-w-[90vw] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={input}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Buscar..."
              aria-label={`Buscar en ${allLabel.toLowerCase()}`}
              aria-activedescendant={`${listaId}-${activo}`}
              className="h-9 w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul ref={lista} id={listaId} role="listbox" aria-multiselectable={multiple || undefined} className="max-h-64 overflow-y-auto p-1">
            {items.map((it, i) => (
              <li
                key={it.v ?? ''}
                id={`${listaId}-${i}`}
                data-i={i}
                role="option"
                aria-selected={elegido(it.v)}
                onMouseEnter={() => setActivo(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => elegir(it.v)}
                className={cn(
                  'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-xs',
                  i === activo && 'bg-accent text-accent-foreground',
                  i === 0 && 'font-medium'
                )}
              >
                {multiple && it.v !== null ? (
                  <span className={cn('flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border', elegido(it.v) ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/60 bg-background')}>
                    {elegido(it.v) && <Check className="size-3" />}
                  </span>
                ) : (
                  <Check className={cn('size-3.5 shrink-0', elegido(it.v) ? 'opacity-100' : 'opacity-0')} />
                )}
                <span className="truncate" title={it.label}>{it.label}</span>
              </li>
            ))}
            {filtradas.length === 0 && (
              <li className="px-2 py-3 text-center text-xs text-muted-foreground">Sin resultados para “{texto}”</li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
