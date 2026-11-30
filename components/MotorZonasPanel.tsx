'use client'

import Link from 'next/link'
import { Fragment, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Info, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TarifaDialog, precioAEditar, type PrecioAEditar } from '@/components/TarifaDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  CASOS_DEMO, GRUPOS_CASO, VERSION_TARIFARIO, entradaDesdeOdoo, simularTarifa,
  type PropuestaTarifa, type ResultadoMotor,
} from '@/lib/pruebas/motorZonas'
import type { DevolucionPago, ServicioPago, TarifaAprobada } from '@/lib/pruebas/pagosConductores'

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

/** Destino sin precio: aviso corto con botón «Poner precio» que abre la ventana de tarifas */
export function BotonPonerPrecio({ p, onPonerPrecio }: { p: PropuestaTarifa; onPonerPrecio?: (p: PropuestaTarifa) => void }) {
  if (!onPonerPrecio) return null
  return (
    <Button
      size="sm" variant="outline" className="h-7 gap-1.5 border-primary/40 text-xs"
      onClick={e => { e.stopPropagation(); onPonerPrecio(p) }}
    >
      <Tag className="h-3.5 w-3.5" />
      Poner precio a {p.almacen ?? p.distrito}{p.monto !== null ? ` (sugerido ${soles(p.monto)})` : ''}
    </Button>
  )
}

function TablaResultados({ filas, onPonerPrecio }: { filas: Fila[]; onPonerPrecio?: (p: PropuestaTarifa) => void }) {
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
                    {r.propuesta && <BotonPonerPrecio p={r.propuesta} onPonerPrecio={onPonerPrecio} />}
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
  const [editar, setEditar] = useState<PrecioAEditar | null>(null)
  const ponerPrecio = (p: PropuestaTarifa) => setEditar(precioAEditar(p.zona, p.distrito, p.producto, aprobadas, p.fecha, p.almacenId, p.almacen))
  const onCambio = (guardadas: TarifaAprobada[], quitadas: string[]) =>
    onAprobadas([...aprobadas.filter(t => !quitadas.includes(t.id) && !guardadas.some(g => g.id === t.id)), ...guardadas])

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

          <div className="mx-4 flex flex-wrap items-center gap-2 rounded-lg border bg-background/60 px-3 py-2 text-xs">
            <Tag className="h-4 w-4 text-primary" />
            <span>
              {aprobadas.length} precio{aprobadas.length === 1 ? '' : 's'} por destino configurado{aprobadas.length === 1 ? '' : 's'} en Paybox.
            </span>
            <Link href="/pruebas/tarifas" className="ml-auto font-semibold text-primary hover:underline">Ver y editar tarifas →</Link>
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
                  ? <TablaResultados filas={reales} onPonerPrecio={ponerPrecio} />
                  : <p className="px-4 py-4 text-sm text-muted-foreground">Sin servicios en la semana.</p>}
              </>
            )}
          </div>
        </div>
      )}
      <TarifaDialog editar={editar} onClose={() => setEditar(null)} onCambio={onCambio} />
    </div>
  )
}
