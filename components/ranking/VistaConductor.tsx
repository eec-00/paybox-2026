'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Truck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  contarPorCliente, desglosePuntaje, placasDe, porServicios, serviciosPorDia, FACTOR_LABEL, PUNTAJE_MIN_TERMINADOS,
  type RankingResultado,
} from '@/lib/servicios/rankingConductores'
import { Anillo, Avatar, Columnas, ColumnasPorDia, Dona, Leyenda, Medidor, Panel, Radar, Vacio, COLORES } from './graficos'
import { CONSEJO, EstadoBadge, linkTrailers, num, pctDe, textoFactor } from './comunes'
import { porcionesCliente } from './clientes'

function Indicador({ label, valor, cifra, detalle }: { label: string; valor: number | null; cifra: string; detalle: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-card p-4 shadow-[0_1px_2px_rgba(26,35,50,0.05),0_0_0_1px_rgba(26,35,50,0.05)]">
      <Anillo valor={valor} />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="font-heading text-xl font-semibold tabular-nums tracking-tight text-foreground sm:text-2xl">{cifra}</p>
        <p className="text-xs leading-tight text-muted-foreground">{detalle}</p>
      </div>
    </div>
  )
}

export function VistaConductor({ nombre, r, start, end, periodo, colorCliente, onVolver, onVerTabla }: {
  nombre: string
  r: RankingResultado
  start: string
  end: string
  periodo: string
  colorCliente: Map<string, string>
  onVolver: () => void
  onVerTabla: () => void
}) {
  const c = r.conductores.find((x) => x.nombre === nombre)
  const suyos = useMemo(() => r.servicios.filter((s) => s.conductor === nombre), [r, nombre])
  const placas = useMemo(() => placasDe(suyos), [suyos])
  const dias = useMemo(() => serviciosPorDia(suyos, start, end), [suyos, start, end])
  const orden = useMemo(() => [...r.conductores].sort(porServicios), [r])

  const n = r.conductores.length
  const puesto = orden.findIndex((x) => x.nombre === nombre) + 1
  const conPuntaje = r.conductores.filter((x) => x.puntaje !== null)
  const puestoPuntaje = conPuntaje.findIndex((x) => x.nombre === nombre) + 1
  const maxTerminados = Math.max(0, ...r.conductores.map((x) => x.terminados))
  const promTerminados = n ? r.conductores.reduce((s, x) => s + x.terminados, 0) / n : 0
  const promTotal = n ? Math.round((r.conductores.reduce((s, x) => s + x.total, 0) / n) * 10) / 10 : 0

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-primary px-6 py-6 text-white sm:px-8 sm:py-7">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(245,166,35,0.16),transparent)]" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4 sm:gap-5">
            <Avatar nombre={nombre} className="h-14 w-14 rounded-2xl bg-secondary text-lg text-primary sm:h-16 sm:w-16 sm:text-xl" />
            <div className="min-w-0">
              <h2 className="font-heading text-xl font-semibold tracking-tight text-balance sm:text-2xl">{nombre}</h2>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                {puesto > 0 && <span className="rounded-full bg-secondary px-2.5 py-1 font-semibold text-primary">N.º {puesto} de {n} en servicios</span>}
                {puestoPuntaje > 0 && <span className="rounded-full bg-white/10 px-2.5 py-1 text-white">N.º {puestoPuntaje} en puntaje</span>}
                {placas.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-white" title={placas.length > 1 ? `Tractos del periodo: ${placas.join(', ')}` : 'Tracto del periodo'}>
                    <Truck className="h-3.5 w-3.5 text-secondary" aria-hidden /><span className="font-mono">{placas[0]}</span>{placas.length > 1 && ` y ${placas.length - 1} más`}
                  </span>
                )}
                <span className="text-white/60">{periodo}</span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={onVolver} className="bg-white/10 text-white hover:bg-white/20 hover:text-white">
              <ArrowLeft className="mr-2 h-4 w-4" /> Volver a total flota
            </Button>
          </div>
        </div>
      </section>

      {!c ? <Panel titulo="Sin servicios"><Vacio texto={`${nombre} no tiene servicios con estos filtros.`} /></Panel> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Indicador label="Terminados" valor={pctDe(c.terminados, c.total)} cifra={`${c.terminados}/${c.total}`} detalle="servicios del periodo" />
            <Indicador label="Puntualidad" valor={c.pctPuntual} cifra={`${c.citasATiempo}/${c.citasMedidas}`}
              detalle={!c.citasMedidas ? 'sin citas con hora' : c.atrasoPromedio !== null ? `citas · tarde ${c.atrasoPromedio} min en promedio` : 'citas a tiempo'} />
            <Indicador label="Fotos obligatorias" valor={c.pctFotos} cifra={`${c.fotosEnviadas}/${c.fotosPedidas}`} detalle={c.fotosExtra ? `enviadas, y ${c.fotosExtra} extra` : 'enviadas'} />
            <Indicador label="Uso de la app" valor={c.pctApp} cifra={`${c.terminadosConApp}/${c.terminados}`} detalle="terminados con la app" />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel titulo="Frente al promedio de la flota"
              acciones={<Leyenda items={[{ color: COLORES.dorado, label: 'Este conductor' }, { color: COLORES.marino, label: 'Promedio flota' }]} />}>
              <Radar ariaLabel="Conductor frente al promedio de la flota" ejes={[
                { label: 'Servicios', valor: c.factores.volumen, referencia: pctDe(promTerminados, maxTerminados) },
                { label: 'App', valor: c.pctApp, referencia: pctDe(r.terminadosConApp, r.terminados) },
                { label: 'Horas propias', valor: c.pctHorasPropias, referencia: pctDe(r.horasConductor, r.horasEsperadas) },
                { label: 'Fotos', valor: c.pctFotos, referencia: pctDe(r.fotosEnviadas, r.fotosPedidas) },
                { label: 'Puntualidad', valor: c.pctPuntual, referencia: pctDe(r.citasATiempo, r.citasMedidas) },
              ]} />
              <p className="mt-2 text-xs text-muted-foreground">Servicios: 100% es quien más terminó en el periodo ({num(maxTerminados)}).</p>
            </Panel>

            <Panel titulo="Sus servicios por cliente">
              <Dona porciones={porcionesCliente(contarPorCliente(suyos), colorCliente)} unidad="servicios" ariaLabel="Sus servicios por cliente" />
            </Panel>

            <Panel titulo="Su actividad diaria" acciones={<Leyenda items={[{ color: COLORES.marino, label: 'Terminados' }, { color: COLORES.dorado, label: 'Por terminar' }]} />}>
              <ColumnasPorDia dias={dias} />
            </Panel>

            <Panel titulo="Total de servicios, comparado">
              <Columnas ariaLabel="Servicios totales" columnas={[
                { label: 'Este conductor', valor: c.total, color: COLORES.dorado },
                { label: 'Promedio flota', valor: promTotal, color: COLORES.marinoSuave },
                { label: 'El que más tiene', valor: orden[0].total, color: COLORES.marino, detalle: orden[0].nombre },
              ]} />
            </Panel>
          </div>

          <Panel titulo="De dónde sale su puntaje" acciones={<EstadoBadge estado={c.estado} />}
            descripcion={c.puntaje === null ? undefined : 'Cada factor aporta puntos hasta su máximo; lo que no se puede medir no cuenta.'}>
            {c.puntaje === null ? (
              <p className="text-sm text-muted-foreground">Tiene {c.terminados} servicio{c.terminados !== 1 && 's'} terminado{c.terminados !== 1 && 's'}. Se necesitan al menos {PUNTAJE_MIN_TERMINADOS} para calcularlo.</p>
            ) : (
              <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[auto_1fr]">
                <div>
                  <p className="font-heading text-6xl font-semibold tabular-nums tracking-tight text-foreground">{c.puntaje}</p>
                  <p className="mt-1 text-sm text-muted-foreground">de 100 puntos</p>
                </div>
                <ul className="grid gap-x-10 gap-y-5 md:grid-cols-2">
                  {desglosePuntaje(c.factores).map((p) => {
                    const t = textoFactor(p.factor, c, maxTerminados)
                    const falta = Math.round(p.maximo - p.puntos)
                    return (
                      <li key={p.factor}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="font-medium text-foreground">{FACTOR_LABEL[p.factor]}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {p.nota === null ? '—' : <><span className="font-semibold text-foreground">{Math.round(p.puntos)}</span> de {Math.round(p.maximo)}</>}
                          </span>
                        </div>
                        <Medidor valor={p.nota} className="mt-2" />
                        <p className="mt-1.5 text-xs text-muted-foreground">{t.linea}{t.extra && `. ${t.extra}`}</p>
                        {falta >= 1 && <p className="mt-0.5 text-xs text-warning-ink">{CONSEJO[p.factor]}: +{falta}</p>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </Panel>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={onVerTabla}>Ver sus {c.total} servicios en la tabla <ArrowRight className="ml-2 h-4 w-4" /></Button>
            <Button variant="ghost" size="sm" asChild><Link href={linkTrailers(nombre)}>Abrir en Trailers</Link></Button>
          </div>
        </>
      )}
    </div>
  )
}
