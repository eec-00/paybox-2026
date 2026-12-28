'use client'

import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, CalendarDays, Loader2, Route, Truck, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  contarPorCliente, placasDe, porServicios, FACTOR_LABEL, PESOS_PUNTAJE, PUNTAJE_MIN_TERMINADOS, TOLERANCIA_CITA_MIN,
  type FactorPuntaje, type RankingConductor, type RankingResultado,
} from '@/lib/servicios/rankingConductores'
import {
  Anillo, Avatar, BarrasHorizontales, Columnas, Dona, Leyenda, Panel, TendenciaDiaria,
  COLORES, NIVEL_COLOR, NIVEL_TEXTO, nivelDe, type FilaBarra,
} from './graficos'
import { GloboPuntaje, MIN_BASE, Nota, num, pctDe, pctTxt, porPct } from './comunes'
import { porcionesCliente } from './clientes'

type Metrica = 'servicios' | 'puntaje' | 'app' | 'fotos' | 'puntualidad'

const METRICAS: Record<Metrica, { label: string; titulo: string; ayuda: string; leyenda?: { color: string; label: string }[] }> = {
  servicios: {
    label: 'Servicios', titulo: 'Servicios de cada conductor',
    ayuda: 'Todos los servicios del periodo, terminados y por terminar.',
    leyenda: [{ color: COLORES.marino, label: 'Terminados' }, { color: COLORES.dorado, label: 'Por terminar' }],
  },
  puntaje: {
    label: 'Puntaje', titulo: 'Puntaje general',
    ayuda: 'De 0 a 100, combina todo y no solo cuántos servicios hizo. Pasa el mouse para ver de dónde salen los puntos.',
  },
  app: {
    label: 'Uso de la app', titulo: 'Quién registra sus horas por su cuenta',
    ayuda: 'En sus servicios terminados: horas que marcó él, que llenó la oficina en Odoo y que quedaron vacías.',
    leyenda: [{ color: COLORES.marino, label: 'Marcadas por él' }, { color: COLORES.dorado, label: 'Por la oficina' }, { color: COLORES.gris, label: 'Vacías' }],
  },
  fotos: {
    label: 'Fotos', titulo: 'Fotos obligatorias enviadas',
    ayuda: 'En sus servicios terminados: de las fotos que pide la app en cada paso, cuántas subió.',
    leyenda: [{ color: COLORES.marino, label: 'Enviadas' }, { color: COLORES.gris, label: 'Faltan' }],
  },
  puntualidad: {
    label: 'Puntualidad', titulo: 'Llegada a la cita',
    ayuda: `Hora de cita frente a la llegada al primer punto. A tiempo = hasta ${TOLERANCIA_CITA_MIN} min después.`,
    leyenda: [{ color: COLORES.marino, label: 'A tiempo' }, { color: COLORES.dorado, label: 'Tarde' }],
  },
}

function Cifra({ icono: Icono, valor, label, dorado }: { icono: React.ComponentType<{ className?: string }>; valor: string; label: string; dorado?: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <span className={cn('hidden h-12 w-12 shrink-0 items-center justify-center rounded-xl sm:flex', dorado ? 'bg-secondary/15 text-secondary' : 'bg-white/10 text-white/80')} aria-hidden>
        <Icono className="h-5 w-5" />
      </span>
      <div>
        <p className={cn('font-heading text-3xl font-semibold leading-none tabular-nums tracking-tight sm:text-4xl', dorado ? 'text-secondary' : 'text-white')}>{valor}</p>
        <p className="mt-1.5 text-xs text-white/60">{label}</p>
      </div>
    </div>
  )
}

function Podio({ titulo, items, onConductor }: { titulo: string; items: { nombre: string; valor: string }[]; onConductor: (n: string) => void }) {
  return (
    <div className="min-w-0">
      <p className="mb-3 text-xs font-medium text-muted-foreground">{titulo}</p>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">Pocos datos todavía</p> : (
        <ol className="space-y-3">
          {items.map((it, i) => (
            <li key={it.nombre} className="flex items-center gap-3">
              <Avatar nombre={it.nombre} className={cn('h-8 w-8 text-[11px]', i === 0 && 'bg-[#F6E9CF] text-[#7A4B05]')} />
              <button type="button" onClick={() => onConductor(it.nombre)} className="min-w-0 flex-1 text-left text-sm leading-tight text-foreground underline-offset-4 hover:underline">{it.nombre}</button>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{it.valor}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Filas del ranking según lo que se esté comparando. */
function filasDe(metrica: Metrica, conductores: RankingConductor[], placas: Map<string, string>): FilaBarra[] {
  const conTerminados = conductores.filter((c) => c.terminados > 0)
  const base = (c: RankingConductor) => ({ nombre: c.nombre, etiqueta: placas.get(c.nombre) })
  const pct = (v: number | null) => <span className={NIVEL_TEXTO[nivelDe(v)]}>{pctTxt(v)}</span>
  switch (metrica) {
    case 'servicios':
      return [...conductores].sort(porServicios).map((c) => ({
        ...base(c),
        segmentos: [
          { valor: c.terminados, color: COLORES.marino, label: 'Terminados' },
          { valor: c.porTerminar, color: COLORES.dorado, label: 'Por terminar' },
        ],
        valor: <>{c.terminados}<span className="text-muted-foreground">/{c.total}</span></>,
        detalle: [{ label: 'Total', valor: c.total }, { label: 'Clientes atendidos', valor: c.clientes }, { label: 'Puntaje', valor: c.puntaje ?? '—' }],
      }))
    case 'puntaje': {
      const maxTerminados = Math.max(0, ...conductores.map((c) => c.terminados))
      return conductores.map((c) => ({
        ...base(c), atenuada: c.puntaje === null,
        segmentos: [
          { valor: c.puntaje ?? 0, color: COLORES.marino, label: 'Puntaje' },
          { valor: c.puntaje === null ? 0 : 100 - c.puntaje, color: COLORES.gris, label: 'Le falta' },
        ],
        valor: c.puntaje === null ? <span className="text-muted-foreground">—</span> : c.puntaje,
        tooltip: <GloboPuntaje c={c} maxTerminados={maxTerminados} />,
      }))
    }
    case 'app':
      return porPct(conTerminados, (c) => c.pctHorasPropias, (c) => c.terminados).map((c) => ({
        ...base(c), atenuada: c.terminados < MIN_BASE,
        segmentos: [
          { valor: pctDe(c.horasConductor, c.horasEsperadas) ?? 0, color: COLORES.marino, label: '% marcadas por él' },
          { valor: pctDe(c.horasOficina, c.horasEsperadas) ?? 0, color: COLORES.dorado, label: '% llenadas por oficina' },
          { valor: pctDe(c.horasVacias, c.horasEsperadas) ?? 0, color: COLORES.gris, label: '% vacías' },
        ],
        valor: pct(c.pctHorasPropias),
        detalle: [
          { label: 'Horas marcadas por él', valor: `${c.horasConductor} de ${c.horasEsperadas}` },
          { label: 'Llenadas por oficina', valor: c.horasOficina },
          { label: 'Terminados con la app', valor: `${c.terminadosConApp} de ${c.terminados} (${pctTxt(c.pctApp)})` },
        ],
      }))
    case 'fotos':
      return porPct(conTerminados, (c) => c.pctFotos, (c) => c.fotosPedidas).map((c) => ({
        ...base(c), atenuada: c.fotosPedidas < MIN_BASE,
        segmentos: [
          { valor: c.pctFotos ?? 0, color: COLORES.marino, label: '% enviadas' },
          { valor: 100 - (c.pctFotos ?? 0), color: COLORES.gris, label: '% faltan' },
        ],
        valor: pct(c.pctFotos),
        detalle: [
          { label: 'Obligatorias enviadas', valor: `${c.fotosEnviadas} de ${c.fotosPedidas}` },
          { label: 'Fotos extra (opcionales)', valor: c.fotosExtra },
          { label: 'Fotos con ubicación GPS', valor: `${c.fotosConGps} de ${c.fotosTotal}` },
        ],
      }))
    case 'puntualidad':
      return porPct(conductores, (c) => c.pctPuntual, (c) => c.citasMedidas).map((c) => ({
        ...base(c), atenuada: c.citasMedidas < MIN_BASE,
        segmentos: [
          { valor: c.pctPuntual ?? 0, color: COLORES.marino, label: '% a tiempo' },
          { valor: 100 - (c.pctPuntual ?? 0), color: COLORES.dorado, label: '% tarde' },
        ],
        valor: pct(c.pctPuntual),
        detalle: [
          { label: 'Citas medidas', valor: c.citasMedidas },
          { label: 'Llegó a tiempo', valor: c.citasATiempo },
          { label: 'Atraso promedio (si llegó tarde)', valor: c.atrasoPromedio === null ? '—' : `${c.atrasoPromedio} min` },
        ],
      }))
  }
}

export function VistaFlota({ r, periodo, cargandoApp, colorCliente, onConductor }: {
  r: RankingResultado
  periodo: string
  cargandoApp: boolean
  colorCliente: Map<string, string>
  onConductor: (nombre: string) => void
}) {
  const [metrica, setMetrica] = useState<Metrica>('servicios')
  const panelRanking = useRef<HTMLDivElement>(null)
  const { conductores } = r

  const placas = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of r.conductores) {
      const [p] = placasDe(r.servicios.filter((s) => s.conductor === c.nombre))
      if (p) m.set(c.nombre, p)
    }
    return m
  }, [r])
  const filas = useMemo(() => filasDe(metrica, r.conductores, placas), [metrica, r, placas])
  const clientes = useMemo(() => porcionesCliente(contarPorCliente(r.servicios), colorCliente), [r, colorCliente])

  const lider = conductores[0]?.puntaje != null ? conductores[0] : undefined
  const pApp = pctDe(r.terminadosConApp, r.terminados)
  const pHoras = pctDe(r.horasConductor, r.horasEsperadas)
  const pFotos = pctDe(r.fotosEnviadas, r.fotosPedidas)
  const pPuntual = pctDe(r.citasATiempo, r.citasMedidas)
  const col = (label: string, valor: number | null, detalle: string) => ({ label, valor, detalle, color: NIVEL_COLOR[nivelDe(valor)] })

  const conTerminados = conductores.filter((c) => c.terminados >= MIN_BASE)
  const top = (l: RankingConductor[], f: (c: RankingConductor) => number | null) => l.slice(0, 3).map((c) => ({ nombre: c.nombre, valor: pctTxt(f(c)) }))
  const destApp = top(porPct(conTerminados, (c) => c.pctHorasPropias, (c) => c.terminados), (c) => c.pctHorasPropias)
  const destFotos = top(porPct(conductores, (c) => c.pctFotos, (c) => c.fotosPedidas).filter((c) => c.fotosPedidas >= MIN_BASE), (c) => c.pctFotos)
  const destPuntual = top(porPct(conductores, (c) => c.pctPuntual, (c) => c.citasMedidas).filter((c) => c.citasMedidas >= MIN_BASE), (c) => c.pctPuntual)
  const atencion = conTerminados.filter((c) => (c.pctHorasPropias ?? 0) < 60).length

  const info = METRICAS[metrica]

  return (
    <div className="space-y-6">
      {/* Franja principal */}
      <section className="relative overflow-hidden rounded-2xl bg-primary px-6 py-6 text-white sm:px-8 sm:py-7">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(245,166,35,0.16),transparent)]" />
        <div className="relative grid grid-cols-2 items-center gap-x-5 gap-y-6 lg:grid-cols-4">
          <Cifra icono={Truck} valor={num(r.total)} label="servicios programados" />
          <div className="flex items-center gap-4">
            <Anillo valor={pctDe(r.terminados, r.total)} color="var(--secondary)" oscuro className="h-14 w-14" />
            <div>
              <p className="font-heading text-3xl font-semibold leading-none tabular-nums tracking-tight sm:text-4xl">{num(r.terminados)}</p>
              <p className="mt-1.5 text-xs text-white/60">terminados</p>
            </div>
          </div>
          <Cifra icono={Route} valor={num(r.total - r.terminados)} label="por terminar" dorado />
          <Cifra icono={Users} valor={num(conductores.length)} label="conductores con servicios" />
        </div>
        <div className="relative mt-6 flex flex-wrap items-center gap-x-8 gap-y-2 border-t border-white/10 pt-4 text-sm text-white/70">
          <span className="inline-flex items-center gap-2">
            {cargandoApp ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Cargando datos de la app" /> : <CalendarDays className="h-3.5 w-3.5" aria-hidden />}
            {periodo}
          </span>
          {lider && !cargandoApp && (
            <span>Mejor puntaje:{' '}
              <button type="button" onClick={() => onConductor(lider.nombre)} className="font-semibold text-white underline-offset-4 hover:underline">{lider.nombre}</button>
              {' '}<span className="font-semibold text-secondary">{lider.puntaje}</span>
            </span>
          )}
          {r.sinConductor > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-secondary" aria-hidden /> {num(r.sinConductor)} sin conductor asignado
            </span>
          )}
        </div>
      </section>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-12">
        <Panel titulo="Por cliente" className="xl:col-span-4">
          <Dona porciones={clientes} unidad="servicios" ariaLabel="Servicios por cliente" />
        </Panel>
        <Panel titulo="Tendencia diaria" className="order-first md:order-none md:col-span-2 md:row-start-1 xl:col-span-5 xl:row-auto"
          acciones={<Leyenda items={[{ color: COLORES.marino, label: 'Programados' }, { color: COLORES.dorado, label: 'Terminados' }]} />}>
          <TendenciaDiaria dias={r.porDia} />
        </Panel>
        <Panel titulo="Indicadores de la flota" className="xl:col-span-3">
          <Columnas porcentaje alto="h-56 xl:h-72" ariaLabel="Indicadores de la flota" columnas={[
            col('App', pApp, `${num(r.terminadosConApp)} de ${num(r.terminados)} terminados los registró el conductor`),
            col('Horas', pHoras, `${num(r.horasConductor)} de ${num(r.horasEsperadas)} horas las marcó el conductor; ${num(r.horasOficina)} la oficina`),
            col('Fotos', pFotos, `${num(r.fotosEnviadas)} de ${num(r.fotosPedidas)} fotos obligatorias enviadas`),
            col('Puntual', pPuntual, `Llegó a tiempo a ${num(r.citasATiempo)} de ${num(r.citasMedidas)} citas`),
          ]} />
          <div className="mt-5"><Leyenda items={[{ color: COLORES.marino, label: '80% o más' }, { color: COLORES.dorado, label: '60 a 79%' }, { color: COLORES.rojo, label: 'Menos de 60%' }]} /></div>
        </Panel>
      </div>

      <div ref={panelRanking} className="scroll-mt-24">
        <Panel titulo={info.titulo} descripcion={`${info.ayuda} Haz clic en un conductor para ver su perfil.`}
          acciones={
            <div role="group" aria-label="Comparar por" className="flex max-w-full overflow-x-auto rounded-lg bg-[#EEF1F5] p-0.5 text-xs">
              {(Object.keys(METRICAS) as Metrica[]).map((m) => (
                <button key={m} type="button" aria-pressed={metrica === m} onClick={() => setMetrica(m)}
                  className={cn('shrink-0 rounded-md px-3 py-1.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    metrica === m ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(26,35,50,0.1)]' : 'text-muted-foreground hover:text-foreground')}>
                  {METRICAS[m].label}
                </button>
              ))}
            </div>
          }>
          {info.leyenda && <div className="mb-3 flex justify-end"><Leyenda items={info.leyenda} /></div>}
          <BarrasHorizontales filas={filas} escala={metrica === 'servicios' ? 'absoluta' : 'porcentaje'} ariaLabel={info.titulo} onSelect={onConductor} />
          {metrica === 'puntaje' ? (
            <div className="mt-6 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="mr-1">Cómo se reparten los 100 puntos:</span>
              {(Object.keys(PESOS_PUNTAJE) as FactorPuntaje[]).map((k) => (
                <span key={k} className="rounded-full bg-[#F5F7F9] px-2.5 py-1 text-foreground">{FACTOR_LABEL[k]} <span className="font-semibold">{PESOS_PUNTAJE[k]}</span></span>
              ))}
              <span className="w-full pt-1">Con menos de {PUNTAJE_MIN_TERMINADOS} servicios terminados no hay puntaje: aparece atenuado al final.</span>
            </div>
          ) : metrica !== 'servicios' && (
            <Nota>Atenuados: menos de {MIN_BASE} {metrica === 'app' ? 'servicios terminados' : metrica === 'fotos' ? 'fotos pedidas' : 'citas medidas'}, el porcentaje todavía no es representativo.</Nota>
          )}
        </Panel>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Panel titulo="Destacados">
          <div className="grid gap-8 md:grid-cols-3">
            <Podio titulo="Más registran en la app" items={destApp} onConductor={onConductor} />
            <Podio titulo="Más fotos obligatorias" items={destFotos} onConductor={onConductor} />
            <Podio titulo="Más puntuales" items={destPuntual} onConductor={onConductor} />
          </div>
          {atencion > 0 && (
            <button type="button" onClick={() => { setMetrica('app'); panelRanking.current?.scrollIntoView({ behavior: 'smooth' }) }}
              className="mt-7 flex w-full items-center justify-between gap-3 rounded-xl bg-[#F5F7F9] px-4 py-3 text-left text-sm hover:bg-[#EEF1F5]">
              <span><span className="font-semibold text-destructive-ink">{atencion}</span> conductor{atencion !== 1 ? 'es' : ''} necesita{atencion !== 1 ? 'n' : ''} apoyo con la app</span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden />
            </button>
          )}
        </Panel>
        <Panel titulo="Por tipo de servicio">
          <BarrasHorizontales ariaLabel="Servicios por tipo" puestos={false}
            filas={r.porTipo.map((t) => ({
              nombre: t.label,
              segmentos: [{ valor: t.cantidad, color: COLORES.marino, label: 'Servicios' }],
              valor: pctTxt(pctDe(t.cantidad, r.total)),
            }))} />
        </Panel>
      </div>
    </div>
  )
}
