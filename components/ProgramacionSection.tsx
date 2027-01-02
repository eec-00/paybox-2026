'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, CalendarPlus, CalendarRange, Check, ChevronLeft, ChevronRight, CopyPlus, FileSpreadsheet, Loader2, MoreHorizontal, Palette, Plus, RefreshCw, Search, Send, Trash2, Truck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { ActualizarDialog, MoverDialog } from '@/components/programacion/ActualizarDialog'
import { nombreDeCampo } from '@/components/programacion/columnas'
import { CamionesDialog, ColoresDialog, ImportarDialog } from '@/components/programacion/AjustesDialogs'
import { EnviarDialog } from '@/components/programacion/EnviarDialog'
import { Grilla, type PosicionMenu } from '@/components/programacion/Grilla'
import { fechaUTC, hoyLima, sumarDias } from '@/lib/fechas'
import {
  camionesDeOdoo, CAMPOS, CAMPOS_LIBRES, diasDeSemana, estaBloqueada, lunesDe, seCambiaEnOdoo, NO_LABORABLE, normalizar, situacion, TAMANIOS, TIPOS_CARGA, TIPOS_SERVICIO,
  type Campo, type FilaProgramacion, type Situacion,
} from '@/lib/servicios/programacion'
import { accion, mensajeDe, useCamiones, useCatalogos, useColores, useProgramacion, useSincronizarOdoo, type CambioOdoo } from '@/lib/servicios/useProgramacion'
import { usePuedeEditarServicios } from '@/lib/servicios/usePuedeEditar'
import { cn } from '@/lib/utils'

const VISTAS: { id: string; label: string; ver: (t: Situacion['tipo'], f: FilaProgramacion) => boolean }[] = [
  { id: 'todas', label: 'Todas las filas', ver: () => true },
  { id: 'con_servicio', label: 'Solo con servicio', ver: (t) => t !== 'vacia' && t !== 'no_laborable' },
  { id: 'libres', label: 'Camiones libres', ver: (t) => t === 'vacia' },
  { id: 'listas', label: 'Listas para enviar', ver: (t) => t === 'lista' },
  { id: 'por_completar', label: 'Con datos por completar', ver: (t, f) => t === 'incompleta' || f.envio_estado === 'error' },
  { id: 'enviadas', label: 'Ya enviadas', ver: (t) => t === 'enviada' },
  { id: 'canceladas', label: 'Canceladas en Odoo', ver: (t) => t === 'cancelada' },
]

const CLAVE_COLORES = 'programacion-colores'
const dia = (f: string, opciones: Intl.DateTimeFormatOptions) => fechaUTC(f).toLocaleDateString('es-PE', { ...opciones, timeZone: 'UTC' }).replace('.', '')

export function ProgramacionSection() {
  const puedeEditar = usePuedeEditarServicios()
  const confirmar = useConfirm()
  const [hoy] = useState(hoyLima)
  const [lunes, setLunes] = useState(() => lunesDe(hoy))
  const [diaElegido, setDiaElegido] = useState<string | null>(null)
  const [vista, setVista] = useState('todas')
  const [busqueda, setBusqueda] = useState('')
  // Apagados hasta que cada persona los active; se recuerda en su equipo
  const [verColores, setVerColores] = useState(false)
  const [menu, setMenu] = useState<PosicionMenu | null>(null)
  const [ventana, setVentana] = useState<'camiones' | 'colores' | 'importar' | null>(null)
  const [paraEnviar, setParaEnviar] = useState<{ filas: FilaProgramacion[]; incompletas: number } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [paraCambiar, setParaCambiar] = useState<CambioOdoo[] | null>(null)
  const [paraMover, setParaMover] = useState<FilaProgramacion | null>(null)

  useEffect(() => {
    try { setVerColores(localStorage.getItem(CLAVE_COLORES) === '1') } catch { /* sin almacenamiento: quedan apagados */ }
  }, [])
  const alternarColores = () => {
    const nuevo = !verColores
    setVerColores(nuevo)
    try { localStorage.setItem(CLAVE_COLORES, nuevo ? '1' : '0') } catch { /* solo no se recuerda */ }
  }

  const { data: camiones, mutate: refrescarCamiones } = useCamiones()
  const { data: colores, mutate: refrescarColores } = useColores()
  const { catalogos, fallo: falloCatalogos, actualizar } = useCatalogos()
  // La lista es la de Odoo; PayBox solo recuerda el conductor habitual y cuáles no salen
  const flota = useMemo(() => camionesDeOdoo(catalogos, camiones ?? []), [catalogos, camiones])
  const salen = flota.filter((c) => c.activo).length
  const dias = useMemo(() => diasDeSemana(lunes), [lunes])
  const { filas, cargando, faltaSql, error, guardando, editar, deshacer, refrescar, esperar } = useProgramacion(dias[0], dias[6], camiones, setParaCambiar)
  const { sincronizando, fallo: falloOdoo, sincronizar } = useSincronizarOdoo(dias[0], dias[6], !cargando && !faltaSql && !error && !paraEnviar && !paraCambiar && (!!catalogos || !!falloCatalogos), (cambios) => {
    refrescar()
    const lineas = cambios.slice(0, 4).map((c) => `${c.codigo}: ${c.cancelada ? 'cancelado' : c.campos.map((x) => nombreDeCampo(x).toLowerCase()).join(', ')}`)
    toast.info(cambios.length === 1 ? 'Un servicio cambió en Odoo' : `${cambios.length} servicios cambiaron en Odoo`, {
      description: <span className="whitespace-pre-line">{[...lineas, ...(cambios.length > 4 ? [`y ${cambios.length - 4} más`] : [])].join('\n')}</span>, duration: 12_000,
    })
  })

  const mapaColores = useMemo(() => (verColores ? new Map((colores ?? []).map((c) => [c.cliente, c.color])) : null), [verColores, colores])

  const opciones = useMemo<Partial<Record<Campo, string[]>>>(() => {
    const usadas = (c: Campo) => filas.map((f) => f[c]).filter((v): v is string => !!v)
    const unir = (...listas: (string[] | undefined)[]) => [...new Set(listas.flatMap((l) => l ?? []))]
    const almacenes = catalogos?.almacenes.map((a) => a.nombre) ?? []
    return {
      placa: unir(flota.map((c) => c.placa), catalogos?.placas),
      placa_carreta: catalogos?.carretas ?? [],
      cliente: [NO_LABORABLE, ...(catalogos?.clientes ?? [])],
      tipo_servicio: TIPOS_SERVICIO, tipo_carga: TIPOS_CARGA, tamanio: TAMANIOS,
      agencia: unir(catalogos?.agencias, usadas('agencia')).sort((a, b) => a.localeCompare(b, 'es')),
      almacen_retiro: almacenes, destino: almacenes,
      conductor: catalogos?.conductores ?? [],
    }
  }, [catalogos, flota, filas])
  const zonas = useMemo(() => new Map(catalogos?.almacenes.map((a) => [a.nombre, a.zona])), [catalogos])
  const detalleOpcion = useCallback((campo: Campo, opcion: string) => {
    if (campo === 'destino') return zonas.get(opcion) ?? 'sin zona'
    if (campo === 'placa') return camiones?.find((c) => c.placa === opcion)?.conductor ?? null
    return null
  }, [zonas, camiones])

  const conSituacion = useMemo(() => filas.map((f) => ({ f, tipo: situacion(f).tipo })), [filas])
  const delDia = useMemo(() => conSituacion.filter(({ f }) => !diaElegido || f.fecha === diaElegido), [conSituacion, diaElegido])
  const visibles = useMemo(() => {
    const q = normalizar(busqueda)
    const { ver } = VISTAS.find((v) => v.id === vista)!
    return delDia.filter(({ f, tipo }) => ver(tipo, f) && (!q || normalizar([f.codigo, ...CAMPOS.map((c) => f[c])].join(' ')).includes(q))).map(({ f }) => f)
  }, [delDia, vista, busqueda])

  const cuenta = (tipo: Situacion['tipo'], fecha?: string) => (fecha ? conSituacion.filter((x) => x.f.fecha === fecha) : delDia).filter((x) => x.tipo === tipo).length
  const listas = cuenta('lista')
  const sinFilas = dias.filter((d) => !filas.some((f) => f.fecha === d))

  // Al abrir la semana actual, ir directo al día de hoy
  const cargada = !cargando && filas.length > 0
  useEffect(() => {
    if (!cargada || lunes !== lunesDe(hoy)) return
    // Se mueve solo la tabla, no la página
    const fila = document.getElementById(`dia-${hoy}`)
    const tabla = fila?.closest<HTMLElement>('[role="grid"]')
    // Medido en pantalla, porque la tabla puede estar con zoom
    const cabecera = tabla?.querySelector('th')?.getBoundingClientRect()
    if (fila && tabla && cabecera) tabla.scrollTop += fila.getBoundingClientRect().top - cabecera.bottom
  }, [cargada, lunes, hoy])

  const hacer = async (tarea: () => Promise<unknown>) => {
    setOcupado(true)
    try {
      await tarea()
      await refrescar()
    } catch (e) {
      toast.error(mensajeDe(e))
    } finally {
      setOcupado(false)
    }
  }

  const irASemana = (l: string) => { setLunes(l); setDiaElegido(null) }
  const crearDias = () => hacer(async () => {
    const { creadas } = await accion<{ creadas: number }>({ accion: 'crear_dias', desde: dias[0], hasta: dias[6] })
    toast.success(creadas ? `Se crearon ${creadas} filas` : 'No había días por crear')
  })

  const agregar = (f: FilaProgramacion, campos: Partial<Record<Campo, string | null>>) => hacer(async () => {
    await esperar()
    const delMismoDia = filas.filter((x) => x.fecha === f.fecha)
    const sig = delMismoDia[delMismoDia.findIndex((x) => x.id === f.id) + 1]
    await accion({ accion: 'agregar', fecha: f.fecha, orden: sig ? (f.orden + sig.orden) / 2 : f.orden + 1, ...(Object.keys(campos).length ? { campos } : {}) })
  })
  // El contenedor y las notas son propios de cada servicio
  const copiaDe = (f: FilaProgramacion) =>
    Object.fromEntries(CAMPOS.filter((c) => c !== 'contenedor' && (c === 'sub_cliente' || !CAMPOS_LIBRES.has(c))).map((c) => [c, f[c]]))
  const eliminar = async (f: FilaProgramacion) => {
    if (seCambiaEnOdoo(f)) {
      const ok = await confirmar({
        title: `¿Eliminar ${f.codigo ?? 'el servicio'}?`, requireText: f.codigo ?? 'ELIMINAR', confirmText: 'Eliminar servicio', destructive: true,
        description: `${f.placa ?? 'Sin placa'} · ${f.cliente ?? 'sin cliente'}. La orden se cancela en Odoo, y el servicio sale de aquí, de Trailers y de la app del conductor.`,
      })
      if (ok) await hacer(async () => {
        await esperar()
        const { avisos } = await accion<{ avisos: string[] }>({ accion: 'eliminar', id: f.id, enOdoo: true })
        toast.success(`${f.codigo ?? 'Servicio'} eliminado y cancelado en Odoo`)
        for (const a of avisos) toast.warning(a, { duration: 20_000 })
      })
      return
    }
    const ok = situacion(f).tipo === 'vacia' || await confirmar({
      title: '¿Eliminar esta fila?', description: `${f.placa ?? 'Sin placa'} · ${f.cliente ?? 'sin cliente'}. No se puede deshacer.`, confirmText: 'Eliminar', destructive: true,
    })
    if (ok) hacer(() => accion({ accion: 'eliminar', id: f.id }))
  }

  const mover = (f: FilaProgramacion, fecha: string) => {
    setParaMover(null)
    if (fecha === f.fecha) return
    if (seCambiaEnOdoo(f)) setParaCambiar([{ fila: f, campos: { fecha } }])
    else hacer(async () => {
      await esperar()
      await accion({ accion: 'mover', id: f.id, fecha })
      toast.success(`${f.placa ?? 'La fila'} pasó al ${dia(fecha, { weekday: 'long', day: 'numeric', month: 'long' })}`)
    })
  }

  const abrirEnvio = async () => {
    setOcupado(true)
    await esperar()
    setOcupado(false)
    setParaEnviar({ filas: delDia.filter((x) => x.tipo === 'lista').map((x) => x.f), incompletas: cuenta('incompleta') })
  }

  return (
    <div className="space-y-3">
      <PageHeader
        icon={CalendarRange}
        title="Programación semanal"
        description={cargando ? 'Cargando…' : `${cuenta('enviada')} en Odoo · ${listas} por enviar · ${cuenta('incompleta')} por completar · ${cuenta('vacia')} libres`}
        actions={puedeEditar && !faltaSql && (
          <>
            <Button
              variant="ghost" size="sm" className={cn('h-8 gap-1 px-2 text-xs font-normal', falloOdoo ? 'text-destructive-ink' : 'text-muted-foreground')}
              onClick={() => sincronizar()} disabled={sincronizando}
              title={falloOdoo ?? 'Lo que se cambia en Odoo aparece aquí solo, cada minuto. Clic para traerlo ahora.'}
            >
              <RefreshCw className={cn('size-3.5', sincronizando && 'animate-spin')} />{falloOdoo ? 'Sin conexión con Odoo' : 'Al día con Odoo'}
            </Button>
            <span className="mr-1 flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
              {guardando ? <><Loader2 className="size-3.5 animate-spin" />Guardando…</> : <><Check className="size-3.5" />Guardado</>}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="gap-1.5"><MoreHorizontal className="size-4" />Más</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setVentana('importar')}><FileSpreadsheet />Traer desde la hoja REG_OP</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setVentana('camiones')}><Truck />Camiones y conductores</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setVentana('colores')}><Palette />Colores por cliente</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => toast.promise(actualizar(), { loading: 'Leyendo clientes y almacenes de Odoo…', success: 'Listas actualizadas', error: mensajeDe })}>
                  <RefreshCw />Actualizar listas de Odoo
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" onClick={abrirEnvio} disabled={!listas || ocupado} className="gap-1.5"><Send className="size-4" />Enviar a Odoo{listas ? ` (${listas})` : ''}</Button>
          </>
        )}
      />

      {faltaSql ? (
        <p className="rounded-lg border bg-warning-soft p-4 text-sm text-warning-ink">Falta actualizar la base de datos para usar este módulo (migración de Programación semanal).</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center">
              <Button variant="outline" size="icon" className="size-8 rounded-r-none" aria-label="Semana anterior" onClick={() => irASemana(sumarDias(lunes, -7))}><ChevronLeft className="size-4" /></Button>
              <span className="flex h-8 min-w-36 items-center justify-center border-y px-2 text-xs font-semibold tabular-nums">
                {dia(dias[0], { day: 'numeric', month: 'short' })} – {dia(dias[6], { day: 'numeric', month: 'short', year: 'numeric' })}
              </span>
              <Button variant="outline" size="icon" className="size-8 rounded-l-none" aria-label="Semana siguiente" onClick={() => irASemana(sumarDias(lunes, 7))}><ChevronRight className="size-4" /></Button>
            </div>
            {lunes !== lunesDe(hoy) && <Button variant="ghost" size="sm" onClick={() => irASemana(lunesDe(hoy))}>Esta semana</Button>}

            <div className="flex max-w-full gap-1 overflow-x-auto" role="group" aria-label="Día">
              {[null, ...dias].map((d) => (
                <button
                  key={d ?? 'semana'}
                  type="button"
                  aria-pressed={diaElegido === d}
                  onClick={() => setDiaElegido(d)}
                  className={cn(
                    'h-8 shrink-0 rounded-md border px-2.5 text-xs font-medium first-letter:uppercase',
                    diaElegido === d ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
                    d === hoy && diaElegido !== d && 'border-secondary',
                  )}
                >
                  {d ? `${dia(d, { weekday: 'short' })} ${dia(d, { day: 'numeric' })}` : 'Semana'}
                  {d && cuenta('lista', d) > 0 && <span className="ml-1 opacity-70" title="Por enviar">·{cuenta('lista', d)}</span>}
                </button>
              ))}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={verColores}
                onClick={alternarColores}
                title="Pinta cada fila con el color de su cliente. Solo cambia lo que ves tú."
                className={cn('flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium', verColores ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted')}
              >
                <Palette className="size-3.5" />Colores
              </button>
              <select aria-label="Qué filas ver" value={vista} onChange={(e) => setVista(e.target.value)} className="h-8 rounded-md border bg-card px-2 text-xs">
                {VISTAS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar…" aria-label="Buscar en la programación" className="h-8 w-40 pl-7 text-xs" />
              </div>
            </div>
          </div>

          {falloCatalogos && <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning-ink">No se pudieron leer las listas de Odoo ({falloCatalogos}). Puedes escribir igual; se revisa todo antes de enviar.</p>}

          {error ? (
            <div className="rounded-lg border bg-card p-8 text-center text-sm">
              <p className="mb-3">No se pudo cargar la programación: {error}</p>
              <Button variant="outline" size="sm" onClick={() => refrescar()}>Reintentar</Button>
            </div>
          ) : cargando ? (
            <div className="h-96 animate-pulse rounded-lg border bg-muted" aria-busy="true" />
          ) : (
            <>
              {sinFilas.length > 0 && (
                <div className={cn('flex flex-wrap items-center justify-center gap-3 rounded-lg border bg-card text-sm', filas.length ? 'px-3 py-2' : 'flex-col p-10')}>
                  <p>{filas.length ? `Sin filas todavía: ${sinFilas.map((d) => `${dia(d, { weekday: 'short' })} ${dia(d, { day: 'numeric' })}`).join(', ')}.` : 'Esta semana todavía no está creada.'}</p>
                  {puedeEditar && (
                    <Button size="sm" onClick={crearDias} disabled={ocupado || !salen} className="gap-1.5">
                      {ocupado ? <Loader2 className="size-4 animate-spin" /> : <CalendarPlus className="size-4" />}{filas.length ? 'Crear esos días' : 'Crear semana'}
                    </Button>
                  )}
                  {!filas.length && <p className="text-xs text-muted-foreground">Una fila por camión y día, con su conductor habitual ({salen} camiones).</p>}
                </div>
              )}
              {filas.length > 0 && (visibles.length ? (
                <Grilla
                  // Al cambiar de semana, la selección y el desplazamiento empiezan de cero
                  key={lunes}
                  filas={visibles}
                  colores={mapaColores}
                  opciones={opciones}
                  detalleOpcion={detalleOpcion}
                  hoy={hoy}
                  puedeEditar={puedeEditar}
                  onEditar={editar}
                  onDeshacer={deshacer}
                  onMenu={setMenu}
                />
              ) : <p className="rounded-lg border bg-card p-10 text-center text-sm text-muted-foreground">Ninguna fila coincide con lo que buscas.</p>)}
              {filas.length > 0 && puedeEditar && (
                <p className="hidden text-xs text-muted-foreground md:block">
                  Se usa como la hoja: escribe encima de una celda, muévete con las flechas, copia y pega (también desde Google Sheets), Ctrl+D copia la de arriba, Ctrl+Z deshace y Ctrl + rueda del mouse acerca o aleja.
                </p>
              )}
            </>
          )}
        </>
      )}

      {menu && (
        <DropdownMenu open onOpenChange={(o) => { if (!o) setMenu(null) }}>
          <DropdownMenuTrigger asChild><span aria-hidden className="fixed size-0" style={{ left: menu.x, top: menu.y }} /></DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onClick={() => agregar(menu.fila, { placa: menu.fila.placa, conductor: menu.fila.conductor })}>
              <Plus />Otro servicio para {menu.fila.placa ?? 'este camión'}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => agregar(menu.fila, copiaDe(menu.fila))}><CopyPlus />Duplicar con sus datos</DropdownMenuItem>
            <DropdownMenuItem onClick={() => agregar(menu.fila, {})}><Plus />Fila vacía debajo</DropdownMenuItem>
            <DropdownMenuItem disabled={estaBloqueada(menu.fila) && !seCambiaEnOdoo(menu.fila)} onClick={() => setParaMover(menu.fila)}><CalendarClock />Cambiar de día…</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" disabled={estaBloqueada(menu.fila) && !seCambiaEnOdoo(menu.fila) && !menu.fila.odoo_cancelado} onClick={() => eliminar(menu.fila)}><Trash2 />{seCambiaEnOdoo(menu.fila) ? 'Eliminar servicio…' : 'Eliminar fila'}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {paraEnviar && <EnviarDialog {...paraEnviar} onClose={() => setParaEnviar(null)} onEnviada={refrescar} />}
      {paraMover && <MoverDialog fila={paraMover} onMover={(fecha) => mover(paraMover, fecha)} onClose={() => setParaMover(null)} />}
      {paraCambiar && <ActualizarDialog cambios={paraCambiar} onClose={() => { setParaCambiar(null); refrescar() }} />}
      {ventana === 'camiones' && <CamionesDialog camiones={flota} fallo={falloCatalogos} conductores={catalogos?.conductores ?? []} refrescar={() => refrescarCamiones()} onClose={() => setVentana(null)} />}
      {ventana === 'colores' && <ColoresDialog colores={colores ?? []} clientes={opciones.cliente ?? []} puedeEditar={puedeEditar} refrescar={() => refrescarColores()} onClose={() => setVentana(null)} />}
      {ventana === 'importar' && <ImportarDialog desdeInicial={lunes} onListo={refrescar} onClose={() => setVentana(null)} />}
    </div>
  )
}
