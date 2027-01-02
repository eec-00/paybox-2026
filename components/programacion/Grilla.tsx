'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, MoreVertical } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { fechaUTC } from '@/lib/fechas'
import { puedeCambiar, situacion, type Campo, type FilaProgramacion, type Situacion } from '@/lib/servicios/programacion'
import { escribirCopiado, leerPegado } from '@/lib/servicios/programacionExcel'
import type { Cambio } from '@/lib/servicios/useProgramacion'
import { ANCHO_NUMERO, COLUMNAS, esEditable, FIJAS, izquierdaDe, textoDe, type ColumnaId } from './columnas'
import { EditorCelda } from './EditorCelda'
import { BarraArriba, ControlZoom, useZoom } from './ZoomYBarra'

interface Celda { fila: number; col: number }
/** `ancla` se queda donde empezó la selección; `foco` es la otra esquina. */
interface Seleccion { ancla: Celda; foco: Celda }

export interface PosicionMenu { fila: FilaProgramacion; x: number; y: number }

interface Props {
  filas: FilaProgramacion[]
  /** Cliente → color. Null = colores apagados */
  colores: Map<string, string> | null
  opciones: Partial<Record<Campo, string[]>>
  detalleOpcion: (campo: Campo, opcion: string) => string | null
  hoy: string
  puedeEditar: boolean
  onEditar: (cambios: Cambio[]) => void
  onDeshacer: () => void
  onMenu: (p: PosicionMenu) => void
}

const limitar = (n: number, max: number) => Math.max(0, Math.min(n, max))
const nombreDia = (f: string) => fechaUTC(f).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

const carenciaDe = (f: FilaProgramacion, s: Situacion) =>
  s.tipo === 'cancelada' ? 'Cancelado en Odoo. Si va otra vez, duplica la fila'
    : f.envio_estado === 'error' && f.envio_error ? f.envio_error
    : s.tipo === 'incompleta' ? s.mensaje
      : s.tipo === 'enviando' ? 'Enviando a Odoo…'
        : f.envio_estado === 'enviando' ? 'El envío se cortó: vuelve a enviarla' : ''

export function Grilla({ filas, colores, opciones, detalleOpcion, hoy, puedeEditar, onEditar, onDeshacer, onMenu }: Props) {
  const [sel, setSel] = useState<Seleccion | null>(null)
  const [editor, setEditor] = useState<{ id: number; campo: Campo; texto: string; reemplaza: boolean; celda: DOMRect; scroll: string } | null>(null)
  const caja = useRef<HTMLDivElement>(null)
  const arrastrando = useRef(false)
  const { zoom, cambiar: cambiarZoom } = useZoom(caja)
  const escala = zoom / 100
  // En el celular, tres columnas fijas taparían casi toda la pantalla
  const [fijas] = useState(() => (window.innerWidth < 768 ? 0 : FIJAS))

  const maxFila = filas.length - 1
  const maxCol = COLUMNAS.length - 1
  // Si la lista se acorta (filtro, fila eliminada), la selección no queda afuera
  const s = useMemo(() => sel && maxFila >= 0 ? {
    ancla: { fila: limitar(sel.ancla.fila, maxFila), col: sel.ancla.col },
    foco: { fila: limitar(sel.foco.fila, maxFila), col: sel.foco.col },
  } : null, [sel, maxFila])
  const rango = s && {
    f1: Math.min(s.ancla.fila, s.foco.fila), f2: Math.max(s.ancla.fila, s.foco.fila),
    c1: Math.min(s.ancla.col, s.foco.col), c2: Math.max(s.ancla.col, s.foco.col),
  }

  const opcionesSet = useMemo(() => Object.fromEntries(
    (['cliente', 'almacen_retiro', 'destino', 'conductor'] as const).map((c) => [c, new Set(opciones[c] ?? [])])
  ) as Record<string, Set<string>>, [opciones])

  const nodo = (c: Celda) => caja.current?.querySelector<HTMLElement>(`[data-f="${c.fila}"] [data-c="${c.col}"]`)

  // La celda elegida siempre visible, sin quedar bajo el encabezado o las columnas fijas
  useEffect(() => {
    if (!s || arrastrando.current) return
    const td = nodo(s.foco)
    const c = caja.current
    if (!td || !c) return
    const r = td.getBoundingClientRect()
    const v = c.getBoundingClientRect()
    const cabecera = c.querySelector('thead')?.getBoundingClientRect().height ?? 0
    const fijo = s.foco.col < fijas ? 0 : izquierdaDe(fijas) * escala
    if (r.top < v.top + cabecera) c.scrollTop -= v.top + cabecera - r.top
    else if (r.bottom > v.top + c.clientHeight) c.scrollTop += r.bottom - (v.top + c.clientHeight)
    if (s.foco.col >= fijas) {
      if (r.left < v.left + fijo) c.scrollLeft -= v.left + fijo - r.left
      else if (r.right > v.left + c.clientWidth) c.scrollLeft += r.right - (v.left + c.clientWidth)
    }
    // Solo al mover la selección: cambiar el zoom no salta de vuelta a ella
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, fijas])

  const elegir = (c: Celda, extender = false) => setSel((p) => (extender && p ? { ancla: p.ancla, foco: c } : { ancla: c, foco: c }))
  const mover = (df: number, dc: number, extender = false) => {
    if (!s) { if (maxFila >= 0) elegir({ fila: 0, col: 2 }); return }
    const base = extender ? s.foco : s.ancla
    elegir({ fila: limitar(base.fila + df, maxFila), col: limitar(base.col + dc, maxCol) }, extender)
  }

  const posicion = () => `${caja.current?.scrollTop},${caja.current?.scrollLeft}`

  const abrirEditor = (c: Celda, texto?: string) => {
    const f = filas[c.fila]
    const { id } = COLUMNAS[c.col]
    const td = nodo(c)
    if (!f || !td || !puedeEditar || !esEditable(id)) return
    if (!puedeCambiar(f, id)) {
      toast.info(f.odoo_cancelado ? `${f.codigo} está cancelado en Odoo: ese dato ya no se cambia` : 'Se está enviando a Odoo: espera un momento o vuelve a enviarla')
      return
    }
    setEditor({ id: f.id, campo: id, texto: texto ?? f[id] ?? '', reemplaza: texto !== undefined, celda: td.getBoundingClientRect(), scroll: posicion() })
  }
  const cerrarEditor = (volver: boolean) => {
    setEditor(null)
    if (volver) caja.current?.focus({ preventScroll: true })
  }
  // El editor flota sobre la celda: si la tabla se desplaza, se cierra guardando.
  // El aviso de un desplazamiento anterior puede llegar con el editor ya abierto: ese no cuenta.
  const alDesplazar = () => { if (editor && editor.scroll !== posicion()) (document.activeElement as HTMLElement | null)?.blur() }

  const celdasDelRango = (valor: (f: number, c: number) => string | null) => {
    if (!rango) return []
    const cambios: Cambio[] = []
    for (let f = rango.f1; f <= rango.f2; f++) {
      const campos: Cambio['campos'] = {}
      for (let c = rango.c1; c <= rango.c2; c++) {
        const { id } = COLUMNAS[c]
        if (esEditable(id)) campos[id] = valor(f, c)
      }
      if (Object.keys(campos).length) cambios.push({ id: filas[f].id, campos })
    }
    return cambios
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editor) return
    const ctrl = e.ctrlKey || e.metaKey
    const tecla = e.key.toLowerCase()
    if (ctrl && tecla === 'z') { e.preventDefault(); if (puedeEditar) onDeshacer(); return }
    if (ctrl && tecla === 'd') {
      e.preventDefault()
      if (!rango || !puedeEditar) return
      // Una sola fila elegida: copia la de arriba, como en la hoja
      const origen = rango.f1 === rango.f2 ? rango.f1 - 1 : rango.f1
      if (origen >= 0) onEditar(celdasDelRango((_, c) => filas[origen][COLUMNAS[c].id as Campo]))
      return
    }
    if (ctrl && tecla === 'a') { e.preventDefault(); if (maxFila >= 0) setSel({ ancla: { fila: 0, col: 0 }, foco: { fila: maxFila, col: maxCol } }); return }
    const salto = ctrl ? Infinity : 1
    const flechas: Record<string, [number, number]> = { ArrowDown: [salto, 0], ArrowUp: [-salto, 0], ArrowRight: [0, salto], ArrowLeft: [0, -salto], PageDown: [15, 0], PageUp: [-15, 0] }
    if (flechas[e.key]) { e.preventDefault(); mover(...flechas[e.key], e.shiftKey); return }
    if (e.key === 'Tab') {
      // En el borde se suelta el foco: con teclado se puede salir de la tabla
      if (!s || (e.shiftKey ? s.ancla.col === 0 : s.ancla.col === maxCol)) return
      e.preventDefault(); mover(0, e.shiftKey ? -1 : 1); return
    }
    if (!s || ctrl || e.altKey) return
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); abrirEditor(s.ancla) }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (puedeEditar) onEditar(celdasDelRango(() => null)) }
    else if (e.key === 'Escape') setSel(null)
    else if (e.key === 'Dead') abrirEditor(s.ancla, '')
    else if (e.key.length === 1) { e.preventDefault(); abrirEditor(s.ancla, e.key) }
  }

  const onCopy = (e: React.ClipboardEvent) => {
    if (editor || !rango) return
    e.preventDefault()
    const bloque: string[][] = []
    for (let f = rango.f1; f <= rango.f2; f++) {
      const fila = filas[f]
      bloque.push(COLUMNAS.slice(rango.c1, rango.c2 + 1).map((c) => textoDe(fila, c.id, carenciaDe(fila, situacion(fila)))))
    }
    e.clipboardData.setData('text/plain', escribirCopiado(bloque))
    if (e.type === 'cut' && puedeEditar) onEditar(celdasDelRango(() => null))
  }

  const onPaste = (e: React.ClipboardEvent) => {
    if (editor || !rango || !puedeEditar) return
    e.preventDefault()
    const bloque = leerPegado(e.clipboardData.getData('text/plain'))
    if (bloque.length === 1 && bloque[0].length === 1) { onEditar(celdasDelRango(() => bloque[0][0])); return }
    const entran = bloque.slice(0, filas.length - rango.f1)
    onEditar(entran.map((valores, i) => ({
      id: filas[rango.f1 + i].id,
      campos: Object.fromEntries(valores.flatMap((v, j) => {
        const id = COLUMNAS[rango.c1 + j]?.id
        return id && esEditable(id) ? [[id, v]] : []
      })),
    })).filter((c) => Object.keys(c.campos).length))
    if (entran.length < bloque.length) toast.warning(`No entraron ${bloque.length - entran.length} filas: agrega filas y vuelve a pegarlas`)
    setSel({ ancla: { fila: rango.f1, col: rango.c1 }, foco: { fila: rango.f1 + entran.length - 1, col: limitar(rango.c1 + Math.max(...entran.map((v) => v.length)) - 1, maxCol) } })
  }

  const celdaDe = (e: React.SyntheticEvent): Celda | null => {
    const t = e.target as HTMLElement
    const c = t.closest<HTMLElement>('[data-c]')?.dataset.c
    const f = t.closest<HTMLElement>('[data-f]')?.dataset.f
    return c && f ? { fila: Number(f), col: Number(c) } : null
  }
  const onMouseDown = (e: React.MouseEvent) => {
    const c = celdaDe(e)
    if (!c || e.button !== 0 || (e.target as HTMLElement).closest('a')) return
    e.preventDefault()
    caja.current?.focus({ preventScroll: true })
    elegir(c, e.shiftKey)
    if ((e.target as HTMLElement).closest('[data-flecha]')) abrirEditor(c)
    else arrastrando.current = true
  }
  useEffect(() => {
    const soltar = () => { arrastrando.current = false }
    window.addEventListener('mouseup', soltar)
    return () => window.removeEventListener('mouseup', soltar)
  }, [])

  // Estable, para que mover la selección no vuelva a dibujar todas las filas
  const menuRef = useRef(onMenu)
  useEffect(() => { menuRef.current = onMenu }, [onMenu])
  const abrirMenu = useCallback((fila: FilaProgramacion, x: number, y: number) => menuRef.current({ fila, x, y }), [])

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <BarraArriba caja={caja} />
        <ControlZoom zoom={zoom} onCambiar={cambiarZoom} />
      </div>
      <div
        ref={caja}
        tabIndex={0}
        role="grid"
        aria-label="Programación semanal"
        aria-rowcount={filas.length}
        aria-multiselectable
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onCut={onCopy}
        onPaste={onPaste}
        onMouseDown={onMouseDown}
        onMouseOver={(e) => { if (arrastrando.current && e.buttons === 1) { const c = celdaDe(e); if (c) elegir(c, true) } }}
        onDoubleClick={(e) => { const c = celdaDe(e); if (c && !(e.target as HTMLElement).closest('a')) abrirEditor(c) }}
        onScroll={alDesplazar}
        className="sin-barra-abajo relative max-h-[calc(100dvh-13rem)] min-h-64 overflow-auto rounded-lg border bg-white text-xs text-black outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <table className="border-separate border-spacing-0 select-none" style={{ tableLayout: 'fixed', width: izquierdaDe(COLUMNAS.length), zoom: escala }}>
          <colgroup>
            <col style={{ width: ANCHO_NUMERO }} />
            {COLUMNAS.map((c) => <col key={c.id} style={{ width: c.ancho }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 border-b border-r border-black/20 bg-[#e8eaed]" aria-label="Acciones de la fila" />
              {COLUMNAS.map((c, i) => (
                <th
                  key={c.id}
                  scope="col"
                  className={cn('sticky top-0 h-9 border-b border-r border-black/20 bg-[#5f6368] px-1.5 text-2xs font-bold leading-tight text-white', i < fijas ? 'z-30' : 'z-20', i === 0 && 'bg-[#fff2cc] text-black')}
                  style={i < fijas ? { left: izquierdaDe(i) } : undefined}
                >
                  {c.titulo}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <FilaGrilla
                key={f.id}
                f={f}
                i={i}
                separador={i === 0 || filas[i - 1].fecha !== f.fecha ? `${nombreDia(f.fecha)}${f.fecha === hoy ? ' · hoy' : ''}` : null}
                color={(f.cliente && colores?.get(f.cliente)) || null}
                c1={rango && i >= rango.f1 && i <= rango.f2 ? rango.c1 : -1}
                c2={rango && i >= rango.f1 && i <= rango.f2 ? rango.c2 : -1}
                fijas={fijas}
                activa={s?.ancla.fila === i ? s.ancla.col : -1}
                puedeEditar={puedeEditar}
                validas={opcionesSet}
                onMenu={abrirMenu}
              />
            ))}
          </tbody>
        </table>
        {editor && (
          <EditorCelda
            key={`${editor.id}-${editor.campo}`}
            inicial={editor.texto}
            reemplaza={editor.reemplaza}
            celda={editor.celda}
            escala={escala}
            etiqueta={COLUMNAS.find((c) => c.id === editor.campo)!.titulo}
            opciones={opciones[editor.campo] ?? null}
            detalle={(o) => detalleOpcion(editor.campo, o)}
            onCancelar={() => cerrarEditor(true)}
            onGuardar={(valor, m) => {
              onEditar([{ id: editor.id, campos: { [editor.campo]: valor } }])
              // Si salió haciendo clic en otro lado, no se le quita el foco a ese lugar
              cerrarEditor(m !== null || !document.activeElement || document.activeElement === document.body)
              if (m) mover(m === 'abajo' ? 1 : m === 'arriba' ? -1 : 0, m === 'derecha' ? 1 : m === 'izquierda' ? -1 : 0)
            }}
          />
        )}
      </div>
    </div>
  )
}

const FilaGrilla = memo(function FilaGrilla({ f, i, separador, color, c1, c2, fijas, activa, puedeEditar, validas, onMenu }: {
  f: FilaProgramacion
  i: number
  separador: string | null
  color: string | null
  c1: number
  c2: number
  fijas: number
  activa: number
  puedeEditar: boolean
  validas: Record<string, Set<string>>
  onMenu: (f: FilaProgramacion, x: number, y: number) => void
}) {
  const s = situacion(f)
  const cancelada = s.tipo === 'cancelada'
  const enviada = s.tipo === 'enviada' || cancelada
  const conError = f.envio_estado === 'error'
  const faltan = new Set<ColumnaId>(s.tipo === 'incompleta' ? s.campos : [])
  const carencia = carenciaDe(f, s)
  const fondo = cancelada ? '#f4c7c3' : color ?? (enviada ? '#e3e3e3' : conError ? '#fff2cc' : '#ffffff')

  return (
    <>
      {separador && (
        <tr id={`dia-${f.fecha}`}>
          <td colSpan={COLUMNAS.length + 1} className="h-6 bg-[#434343] p-0 text-2xs font-semibold text-white">
            <span className="sticky left-0 inline-block px-3 first-letter:uppercase">{separador}</span>
          </td>
        </tr>
      )}
      <tr data-f={i} aria-rowindex={i + 1} className="h-6" onContextMenu={puedeEditar ? (e) => { e.preventDefault(); onMenu(f, e.clientX, e.clientY) } : undefined}>
        <td className="group sticky left-0 z-10 border-b border-r border-black/15 bg-[#f1f3f4] p-0 text-center text-2xs text-black/60">
          {puedeEditar ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Acciones de la fila ${i + 1}, ${f.placa ?? 'sin placa'}`}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(f, r.left, r.bottom) }}
              // 1 px menos que la fila (su borde): si no, las filas crecen al aparecer el botón
              className="flex h-[23px] w-full items-center justify-center gap-0.5 hover:bg-black/10"
            >
              {i + 1}<MoreVertical className="size-3 opacity-40 group-hover:opacity-100" />
            </button>
          ) : i + 1}
        </td>
        {COLUMNAS.map((c, j) => {
          const texto = textoDe(f, c.id, carencia)
          // En la lista de Odoo no figura: se avisa, pero no se bloquea
          const desconocido = !enviada && !!texto && texto !== 'NO LABORABLE' && !!validas[c.id]?.size && !validas[c.id].has(texto)
          const dentro = j >= c1 && j <= c2
          return (
            <td
              key={c.id}
              data-c={j}
              role="gridcell"
              aria-selected={dentro}
              title={desconocido ? `${texto} (no está en Odoo: elígelo de la lista)` : texto || undefined}
              className={cn(
                'relative h-6 max-w-0 cursor-cell border-b border-r border-black/15 p-0',
                j < fijas && 'sticky z-10',
                activa === j && 'outline-2 -outline-offset-2 outline-[#1a73e8]',
              )}
              style={{
                backgroundColor: faltan.has(c.id) ? '#f6b26b' : fondo,
                left: j < fijas ? izquierdaDe(j) : undefined,
                backgroundImage: dentro ? 'linear-gradient(rgb(26 115 232 / .16), rgb(26 115 232 / .16))' : undefined,
              }}
            >
              <div className={cn(
                'flex h-full items-center gap-0.5 px-1.5',
                c.centrado && 'justify-center',
                enviada && c.id !== 'codigo' && c.id !== 'carencia' && 'line-through decoration-black/50',
                c.id === 'carencia' && 'text-[#b3261e]',
                desconocido && 'underline decoration-wavy decoration-[#b3261e]',
              )}>
                {c.id === 'codigo' && texto ? (
                  f.odoo_task_id
                    ? <Link href={`/servicios/trailers/${f.odoo_task_id}`} className="font-medium text-[#174ea6] hover:underline">{texto}</Link>
                    : <span className="font-medium">{texto}</span>
                ) : <span className={cn('truncate', !c.centrado && 'flex-1')}>{texto}</span>}
                {c.lista && puedeEditar && c.id !== 'codigo' && puedeCambiar(f, c.id as Campo) && (
                  <span data-flecha className="ml-auto shrink-0 cursor-pointer py-1 text-black/35 hover:text-black"><ChevronDown className="size-3" /></span>
                )}
              </div>
            </td>
          )
        })}
      </tr>
    </>
  )
})
