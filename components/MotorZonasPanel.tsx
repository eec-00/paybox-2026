'use client'

import { toast } from 'sonner'
import { useConfirm } from '@/components/ui/confirm'
import { Fragment, useMemo, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Info, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  CASOS_DEMO, GRUPOS_CASO, PRODUCTO_LABEL, REGLAS_ORDINARIAS, VERSION_TARIFARIO, entradaDesdeOdoo, simularTarifa,
  type PropuestaTarifa, type ResultadoMotor,
} from '@/lib/pruebas/motorZonas'
import type { DevolucionPago, ServicioPago, TarifaAprobada } from '@/lib/pruebas/pagosConductores'
import { ZONAS_TARIFA } from '@/lib/pruebas/tarifasDistrito'

type Producto = TarifaAprobada['producto']

/** Datos para crear o reemplazar una tarifa por destino */
export interface NuevaTarifa {
  zona: string
  distrito: string
  producto: Producto
  monto: number
  vigenteDesde: string | null
  notas?: string | null
}

const fechaDMY = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
const hoyLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' })
const SELECT = 'h-8 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Importe escrito → número válido (> 0) o null */
function leerMonto(v: string): number | null {
  const n = Number(v.replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

/** Distritos del Excel (para sugerir al escribir el destino) */
const DISTRITOS_EXCEL = Array.from(new Set(REGLAS_ORDINARIAS.map(r => r.distrito)))

function soles(n: number): string {
  return `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function EstadoBadge({ r }: { r: ResultadoMotor }) {
  if (r.estado === 'requiere_revision') {
    return <span className="rounded-full bg-destructive-soft px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-destructive-ink">Requiere revisión</span>
  }
  return <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-warning-ink">Simulado</span>
}

interface Fila {
  key: string
  etiqueta: string | null
  /** Prueba obligatoria de la ficha (P1–P3) */
  prueba?: string
  titulo: string
  esperado: string | null
  r: ResultadoMotor
}

/** Destino sin tarifa: importe propuesto (o vacío) para guardarlo y reutilizarlo (solo servicios reales) */
export function PropuestaBox({ p, onGuardar }: { p: PropuestaTarifa; onGuardar?: (t: NuevaTarifa) => Promise<void> }) {
  const [monto, setMonto] = useState(p.monto === null ? '' : String(p.monto))
  const [desde, setDesde] = useState(p.fecha ?? '')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valor = leerMonto(monto)
  const guardar = async () => {
    if (!onGuardar || valor === null) return
    setEnviando(true)
    setError(null)
    try {
      await onGuardar({ zona: p.zona, distrito: p.distrito, producto: p.producto, monto: valor, vigenteDesde: desde || null })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setEnviando(false) }
  }
  return (
    <div className="rounded border border-warning/40 bg-warning-soft px-3 py-2 text-warning-ink" onClick={e => e.stopPropagation()}>
      {p.monto !== null ? (
        <p>
          <span className="font-semibold">Tarifa de zona propuesta:</span> {soles(p.monto)} para «{p.distrito}» ({p.zona} ·{' '}
          {PRODUCTO_LABEL[p.producto]}), igual que {p.base.join(', ')}. Puedes validarla tal cual o poner otro importe.
        </p>
      ) : (
        <p>
          <span className="font-semibold">Destino sin tarifa:</span> «{p.distrito}» ({p.zona} · {PRODUCTO_LABEL[p.producto]}) no tiene
          importe en el tarifario. Define cuánto se paga.
        </p>
      )}
      <p className="mt-0.5">Una vez guardada se usa para los siguientes servicios a ese destino con el mismo tipo de servicio, y se puede editar después.</p>
      {onGuardar && (
        <div className="mt-1.5 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold">Importe (S/)</span>
            <Input type="number" inputMode="decimal" min="0" step="0.01" value={monto} onChange={e => setMonto(e.target.value)} className="h-8 w-28 bg-background text-xs" />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold">Vigente desde</span>
            <Input type="date" value={desde} onChange={e => setDesde(e.target.value)} className="h-8 w-40 bg-background text-xs" />
          </label>
          <Button size="sm" className="h-8 gap-1.5" onClick={guardar} disabled={enviando || valor === null}>
            {enviando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {valor === null ? 'Guardar tarifa' : p.monto === valor ? `Validar ${soles(valor)}` : `Guardar ${soles(valor)}`}
          </Button>
          {error && <span className="text-destructive-ink">{error}</span>}
        </div>
      )}
    </div>
  )
}

/** Alta manual de una tarifa: destino que aún no llegó o reemplazo de un importe del Excel */
function FormNuevaTarifa({ onGuardar, onCerrar }: { onGuardar: (t: NuevaTarifa) => Promise<void>; onCerrar: () => void }) {
  const [zona, setZona] = useState<string>('Provincia')
  const [distrito, setDistrito] = useState('')
  const [producto, setProducto] = useState<Producto>('GEN')
  const [monto, setMonto] = useState('')
  const [desde, setDesde] = useState(hoyLima())
  const [notas, setNotas] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valor = leerMonto(monto)
  const excel = REGLAS_ORDINARIAS.find(r => r.zona === zona && r.distrito.toLowerCase() === distrito.trim().toLowerCase() && r.id.endsWith(`-${producto}`))
  const guardar = async () => {
    if (valor === null || !distrito.trim()) return
    setEnviando(true)
    setError(null)
    try {
      await onGuardar({ zona, distrito: distrito.trim(), producto, monto: valor, vigenteDesde: desde || null, notas: notas.trim() || null })
      onCerrar()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setEnviando(false) }
  }
  return (
    <div className="mt-2 space-y-2 rounded border border-border bg-background/60 p-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">
          <span className="font-semibold">Zona</span>
          <select value={zona} onChange={e => setZona(e.target.value)} className={SELECT}>
            {ZONAS_TARIFA.map(z => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="font-semibold">Distrito / destino</span>
          <Input list="distritos-excel" value={distrito} onChange={e => setDistrito(e.target.value)} placeholder="ej. Huaral" className="h-8 w-44 text-xs" />
          <datalist id="distritos-excel">{DISTRITOS_EXCEL.map(d => <option key={d} value={d} />)}</datalist>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="font-semibold">Tipo de servicio</span>
          <select value={producto} onChange={e => setProducto(e.target.value as Producto)} className={SELECT}>
            {(Object.keys(PRODUCTO_LABEL) as Producto[]).map(k => <option key={k} value={k}>{PRODUCTO_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="font-semibold">Importe (S/)</span>
          <Input type="number" inputMode="decimal" min="0" step="0.01" value={monto} onChange={e => setMonto(e.target.value)} className="h-8 w-28 text-xs" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="font-semibold">Vigente desde</span>
          <Input type="date" value={desde} onChange={e => setDesde(e.target.value)} className="h-8 w-40 text-xs" />
        </label>
      </div>
      <label className="flex flex-col gap-0.5">
        <span className="font-semibold">Nota (opcional)</span>
        <Input value={notas} onChange={e => setNotas(e.target.value)} maxLength={300} placeholder="ej. acordado con Margiory el 30/11" className="h-8 text-xs" />
      </label>
      {excel && (
        <p className="text-warning-ink">
          {excel.distrito} ya tiene {soles(excel.monto)} en el Excel ({excel.id}): esta tarifa lo reemplaza para los servicios desde la fecha indicada.
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button size="sm" className="h-8 gap-1.5" onClick={guardar} disabled={enviando || valor === null || !distrito.trim()}>
          {enviando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          Guardar tarifa
        </Button>
        <Button size="sm" variant="ghost" className="h-8" onClick={onCerrar}>Cancelar</Button>
        {error && <span className="text-destructive-ink">{error}</span>}
      </div>
    </div>
  )
}

/** Una tarifa configurada, con edición en línea de importe, vigencia y nota */
function FilaTarifa({ t, onEditar, onQuitar }: {
  t: TarifaAprobada
  onEditar: (id: string, cambios: { monto: number; vigenteDesde: string | null; notas: string | null }) => Promise<void>
  onQuitar: (t: TarifaAprobada) => void
}) {
  const [editando, setEditando] = useState(false)
  const [monto, setMonto] = useState(String(t.monto))
  const [desde, setDesde] = useState(t.vigenteDesde ?? '')
  const [notas, setNotas] = useState(t.notas ?? '')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valor = leerMonto(monto)
  const abrir = () => { setMonto(String(t.monto)); setDesde(t.vigenteDesde ?? ''); setNotas(t.notas ?? ''); setError(null); setEditando(true) }
  const guardar = async () => {
    if (valor === null) return
    setEnviando(true)
    setError(null)
    try {
      await onEditar(t.id, { monto: valor, vigenteDesde: desde || null, notas: notas.trim() || null })
      setEditando(false)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setEnviando(false) }
  }
  const excel = REGLAS_ORDINARIAS.some(r => r.zona === t.zona && r.distrito.toLowerCase() === t.distrito.toLowerCase())
  return (
    <li className="rounded border border-border/50 bg-background/60 px-2 py-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t.distrito}</span>
        <span className="text-muted-foreground">{t.zona} · {PRODUCTO_LABEL[t.producto]}</span>
        <span className="font-semibold">{soles(t.monto)}</span>
        {excel && <span className="rounded bg-warning-soft px-1.5 text-warning-ink">reemplaza al Excel</span>}
        <span className="text-muted-foreground">
          {t.vigenteDesde ? `desde ${fechaDMY(t.vigenteDesde)} · ` : ''}
          {t.actualizadoPor && t.actualizadoAt
            ? `editada por ${t.actualizadoPor} el ${fechaDMY(t.actualizadoAt)}`
            : `guardada por ${t.aprobadoPor ?? '—'} el ${fechaDMY(t.aprobadoAt)}`}
        </span>
        {t.notas && !editando && <span className="italic text-muted-foreground">«{t.notas}»</span>}
        <span className="ml-auto flex items-center gap-2">
          <button type="button" onClick={() => editando ? setEditando(false) : abrir()} className="text-muted-foreground hover:text-foreground" aria-label={editando ? 'Cancelar edición' : `Editar tarifa de ${t.distrito}`}>
            {editando ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
          </button>
          <button type="button" onClick={() => onQuitar(t)} className="text-muted-foreground hover:text-destructive-ink" aria-label={`Quitar tarifa de ${t.distrito}`}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>
      {editando && (
        <div className="mt-1.5 flex flex-wrap items-end gap-2 pb-1">
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold">Importe (S/)</span>
            <Input type="number" inputMode="decimal" min="0" step="0.01" value={monto} onChange={e => setMonto(e.target.value)} className="h-8 w-28 text-xs" />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold">Vigente desde</span>
            <Input type="date" value={desde} onChange={e => setDesde(e.target.value)} className="h-8 w-40 text-xs" />
          </label>
          <label className="flex min-w-[200px] flex-1 flex-col gap-0.5">
            <span className="font-semibold">Nota</span>
            <Input value={notas} onChange={e => setNotas(e.target.value)} maxLength={300} className="h-8 text-xs" />
          </label>
          <Button size="sm" className="h-8 gap-1.5" onClick={guardar} disabled={enviando || valor === null}>
            {enviando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            Guardar
          </Button>
          {error && <span className="text-destructive-ink">{error}</span>}
        </div>
      )}
    </li>
  )
}

function TablaResultados({ filas, onGuardar }: { filas: Fila[]; onGuardar?: (t: NuevaTarifa) => Promise<void> }) {
  const [abiertos, setAbiertos] = useState<string[]>([])
  const toggle = (k: string) => setAbiertos(p => p.includes(k) ? p.filter(x => x !== k) : [...p, k])

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8" />
          <TableHead>Servicio</TableHead>
          <TableHead>Caso</TableHead>
          <TableHead>Resultado</TableHead>
          <TableHead className="text-right">Importe</TableHead>
          <TableHead>Regla</TableHead>
          <TableHead>Motivo / alerta</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {filas.map(({ key, etiqueta, prueba, titulo, esperado, r }) => {
          const abierto = abiertos.includes(key)
          return (
            <Fragment key={key}>
              <TableRow className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" tabIndex={0} aria-expanded={abierto} onClick={() => toggle(key)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(key) } }}>
                <TableCell>
                  {abierto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </TableCell>
                <TableCell className="font-medium whitespace-nowrap">
                  {prueba && <span className="mr-1 rounded bg-primary px-1.5 py-0.5 text-xs font-bold text-primary-foreground" title="Prueba obligatoria de la ficha de ejecución">{prueba}</span>}
                  {etiqueta && <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 text-xs font-bold">{etiqueta}</span>}
                  {r.servicio}
                  {r.origen === 'mock' && <span className="ml-1.5 text-xs text-muted-foreground">(mock)</span>}
                </TableCell>
                <TableCell className="text-sm whitespace-normal min-w-[220px]">
                  {titulo}
                  {esperado && <p className="text-xs text-muted-foreground">Esperado: {esperado}</p>}
                </TableCell>
                <TableCell><EstadoBadge r={r} /></TableCell>
                <TableCell className="text-right tabular-nums whitespace-nowrap">
                  {r.total === null ? '—' : soles(r.total)}
                </TableCell>
                <TableCell className="text-xs whitespace-nowrap">{r.ruleIds.length ? r.ruleIds.join(' + ') : '—'}</TableCell>
                <TableCell className="text-xs whitespace-normal min-w-[260px] max-w-[420px]">
                  {r.motivos.length > 0
                    ? <span className="text-destructive-ink">{r.motivos[0]}</span>
                    : r.alertas.length > 0
                      ? <span className="text-warning-ink">{r.alertas[0]}{r.alertas.length > 1 && ` (+${r.alertas.length - 1} alertas)`}</span>
                      : '—'}
                </TableCell>
              </TableRow>
              {abierto && (
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableCell />
                  <TableCell colSpan={6} className="py-3 text-xs space-y-2 whitespace-normal">
                    <div>
                      <p className="font-semibold mb-1">Líneas de liquidación (simuladas)</p>
                      <ul className="space-y-1">
                        {r.lineas.map(l => (
                          <li key={`${l.tramo}-${l.conductorId}`} className="rounded border border-border/50 bg-background/60 px-2 py-1">
                            <span className="font-medium">{l.servicio} · {l.tramo === 'principal' ? 'Principal' : 'Retorno'} · {l.conductor ?? 'sin conductor'}</span>
                            {' · '}{l.concepto}{' · '}
                            <span className="font-semibold">{l.monto === null ? 'sin importe' : soles(l.monto)}</span>
                            <br />
                            <span className="text-muted-foreground">
                              Regla: {l.ruleId ?? '—'} · Hito: {l.hito ? `${l.hito.codigo} ${l.hito.etiqueta} · ${l.hito.momento}` : 'sin hito operativo'}
                              {' · '}Versión: {l.version}{l.fuente ? ` · Fuente: ${l.fuente}` : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {r.propuesta && <PropuestaBox key={`${r.propuesta.zona}|${r.propuesta.distrito}|${r.propuesta.producto}`} p={r.propuesta} onGuardar={onGuardar} />}
                    {r.candidatos.length > 0 && <p><span className="font-semibold">Reglas candidatas:</span> {r.candidatos.join(', ')}</p>}
                    {r.motivos.length > 0 && <p><span className="font-semibold">Requiere revisión porque:</span> {r.motivos.join(' · ')}</p>}
                    {r.alertas.length > 0 && <p><span className="font-semibold">Alertas:</span> {r.alertas.join(' · ')}</p>}
                    <div>
                      <p className="font-semibold mb-1">Traza del motor (ficha §3, pasos A–D)</p>
                      <ol className="space-y-0.5">
                        {r.traza.map((t, i) => (
                          <li key={i} className={t.ok ? '' : 'text-destructive-ink'}>
                            <span className="font-mono">{t.paso}</span> {t.ok ? '✓' : '✗'} {t.detalle}
                          </li>
                        ))}
                      </ol>
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          )
        })}
      </TableBody>
    </Table>
  )
}

/** Guarda (crea o reemplaza) una tarifa por destino, con confirmación; la usa también la tabla de conductores */
export function useGuardarTarifa(aprobadas: TarifaAprobada[], onAprobadas: (t: TarifaAprobada[]) => void) {
  const confirmar = useConfirm()
  return async (t: NuevaTarifa) => {
    const existente = aprobadas.find(a => a.zona === t.zona && a.producto === t.producto && a.distrito.toLowerCase() === t.distrito.toLowerCase())
    const ok = await confirmar({
      title: `¿Guardar ${soles(t.monto)} para ${t.distrito}?`,
      description: `${t.zona} · ${PRODUCTO_LABEL[t.producto]}${t.vigenteDesde ? ` · desde el ${fechaDMY(t.vigenteDesde)}` : ''}. Se usará en los próximos servicios a ese destino con el mismo tipo de servicio.${existente ? ` Reemplaza la tarifa actual de ${soles(existente.monto)}.` : ''}`,
      confirmText: `Guardar ${soles(t.monto)}`,
    })
    if (!ok) return
    const res = await fetch('/api/pruebas/tarifas-distrito', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar la tarifa')
    const nueva = data.tarifa as TarifaAprobada
    onAprobadas([...aprobadas.filter(a => a.id !== nueva.id), nueva])
    toast.success(`Tarifa guardada: ${nueva.distrito} · ${soles(nueva.monto)}`)
  }

}

interface PanelProps {
  servicios: ServicioPago[]
  devoluciones: DevolucionPago[]
  /** Tarifas de distritos nuevos ya validadas (tabla pruebas_tarifas_distrito) */
  aprobadas: TarifaAprobada[]
  onAprobadas: (t: TarifaAprobada[]) => void
}

export function MotorZonasPanel({ servicios, devoluciones, aprobadas, onAprobadas }: PanelProps) {
  const [abierto, setAbierto] = useState(true)
  const [verSemana, setVerSemana] = useState(false)
  const [errorQuitar, setErrorQuitar] = useState<string | null>(null)

  const [agregando, setAgregando] = useState(false)

  const confirmar = useConfirm()
  const guardarNueva = useGuardarTarifa(aprobadas, onAprobadas)

  const editar = async (id: string, cambios: { monto: number; vigenteDesde: string | null; notas: string | null }) => {
    const res = await fetch('/api/pruebas/tarifas-distrito', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...cambios }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'No se pudo editar la tarifa')
    const t = data.tarifa as TarifaAprobada
    onAprobadas(aprobadas.map(a => a.id === t.id ? t : a))
    toast.success(`Tarifa actualizada: ${t.distrito} · ${soles(t.monto)}`)
  }

  const quitar = async (t: TarifaAprobada) => {
    if (!(await confirmar({ title: `¿Quitar la tarifa de ${t.distrito}?`, description: `${t.zona} · ${PRODUCTO_LABEL[t.producto]} · ${soles(t.monto)}. Sus servicios vuelven a quedar en «Requiere revisión» (o al importe del Excel, si lo tenía).`, confirmText: 'Quitar tarifa', destructive: true }))) return
    setErrorQuitar(null)
    const res = await fetch(`/api/pruebas/tarifas-distrito?id=${t.id}`, { method: 'DELETE' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setErrorQuitar(data.error || 'No se pudo quitar la tarifa'); return }
    onAprobadas(aprobadas.filter(a => a.id !== t.id))
  }

  const demo = useMemo(() => (Object.keys(GRUPOS_CASO) as (keyof typeof GRUPOS_CASO)[]).map(grupo => ({
    grupo,
    filas: CASOS_DEMO.filter(c => c.grupo === grupo).map((c): Fila => ({
      key: c.entrada.servicio, etiqueta: c.etiqueta, prueba: c.prueba, titulo: c.titulo, esperado: c.esperado, r: simularTarifa(c.entrada),
    })),
  })), [])

  const reales: Fila[] = useMemo(() => servicios.map(s => {
    const a = s.atributos
    return {
      key: `odoo-${s.id}`, etiqueta: null, esperado: null, r: simularTarifa(entradaDesdeOdoo(s, devoluciones), aprobadas),
      titulo: `${s.cliente ?? 'Sin cliente'} · ${[a.zona, a.tipoServicio, a.modalidad, a.tipoCarga].filter(Boolean).join(' · ') || 'sin variante'}`,
    }
  }), [servicios, devoluciones, aprobadas])

  const simulados = reales.filter(f => f.r.estado === 'simulado').length

  return (
    <div className="rounded-xl border border-primary/30">
      <button
        type="button"
        onClick={() => setAbierto(v => !v)}
        aria-expanded={abierto}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold"
      >
        <ChevronDown className={`h-4 w-4 transition-transform ${abierto ? '' : '-rotate-90'}`} />
        Motor de tarifas · casos de prueba
        <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-warning-ink">Simulación</span>
      </button>
      {abierto && (
        <div className="border-t border-primary/20 space-y-3 pb-3">
          <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-lg border border-info/30 bg-info-soft px-3 py-2 text-xs text-info-ink">
            <Info className="h-4 w-4 shrink-0" />
            <p>
              <strong>No es monto de pago.</strong> Importes históricos del {VERSION_TARIFARIO}, vigentes desde enero 2026
              según Margiory; se simulan hasta el cierre del piloto (Rosario contrasta liquidaciones). No paga, no descuenta
              ni escribe en Odoo. «Requiere revisión» significa que falta un dato o una decisión, no S/ 0.
            </p>
          </div>

          {demo.map(({ grupo, filas }) => (
            <div key={grupo} className="overflow-x-auto">
              <p className="px-4 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {GRUPOS_CASO[grupo].titulo} · {filas.length} casos (datos mock)
              </p>
              <p className="px-4 pb-2 text-xs text-muted-foreground">{GRUPOS_CASO[grupo].descripcion}</p>
              <TablaResultados filas={filas} />
            </div>
          ))}

          <div className="px-4 text-xs">
            <div className="flex flex-wrap items-center gap-2 pb-1">
              <p className="font-semibold uppercase tracking-wider text-muted-foreground">
                Tarifas por destino configuradas ({aprobadas.length})
              </p>
              {!agregando && (
                <Button size="sm" variant="outline" className="ml-auto h-7 gap-1.5 text-xs" onClick={() => setAgregando(true)}>
                  <Plus className="h-3.5 w-3.5" /> Agregar tarifa
                </Button>
              )}
            </div>
            <p className="pb-1 text-muted-foreground">
              Importes definidos en Paybox para destinos que no están en el Excel (distritos nuevos, destinos en Provincia) o
              para reemplazar el importe del Excel. Cada servicio que llegue a ese destino con el mismo tipo de servicio usa
              esta tarifa desde su fecha de vigencia. Editar o quitar una tarifa es solo para administradores.
            </p>
            {agregando && <FormNuevaTarifa onGuardar={guardarNueva} onCerrar={() => setAgregando(false)} />}
            {aprobadas.length === 0
              ? <p className="text-muted-foreground">Ninguna todavía. Cuando un servicio real llega a un destino sin tarifa, su detalle permite definirla; también puedes agregarla antes con «Agregar tarifa».</p>
              : (
                <ul className="mt-2 space-y-1">
                  {[...aprobadas].sort((a, b) => a.zona.localeCompare(b.zona) || a.distrito.localeCompare(b.distrito) || a.producto.localeCompare(b.producto)).map(t => (
                    <FilaTarifa key={`${t.id}-${t.actualizadoAt ?? ''}-${t.monto}`} t={t} onEditar={editar} onQuitar={quitar} />
                  ))}
                </ul>
              )}
            {errorQuitar && <p className="mt-1 text-destructive-ink">{errorQuitar}</p>}
          </div>

          <div className="overflow-x-auto">
            <button
              type="button"
              onClick={() => setVerSemana(v => !v)}
              aria-expanded={verSemana}
              className="flex items-center gap-1.5 px-4 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${verSemana ? '' : '-rotate-90'}`} />
              Servicios reales de la semana ({reales.length}) · {simulados} simulados
            </button>
            {verSemana && (
              <>
                <p className="px-4 pb-1 text-xs text-muted-foreground">
                  El distrito sale del «Almacén de Destino» de cada servicio en Odoo (dirección de entrega del cliente), con
                  alerta hasta que Operaciones confirme esa fuente. Si el destino no tiene tarifa (distrito nuevo o Provincia), el
                  detalle del servicio permite definirla y queda guardada para los siguientes. Exportación queda en revisión:
                  falta el dato de la planta del cliente. Los tramos se acreditan con hitos de la app
                  (I08/I09, I12, D10/D11), nunca con el cierre administrativo.
                </p>
                {reales.length > 0
                  ? <TablaResultados filas={reales} onGuardar={guardarNueva} />
                  : <p className="px-4 py-4 text-sm text-muted-foreground">Sin servicios en la semana.</p>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
