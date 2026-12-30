'use client'

import { useState } from 'react'
import { Check, ExternalLink, MapPin, Route } from 'lucide-react'
import { getHitosForTask, type TaskTypeFlags } from '@/lib/servicios/hitos'
import { tiemposHitos } from '@/lib/servicios/fechasHitos'
import {
  AVISOS, avisoLejos, avisosDeMarca, demoraSubida, esHitoDeAlmacen, esLlegada, lugarEsperado, textoRechazo, type Aviso, type Marca,
} from '@/lib/servicios/marcas'
import type { Zonas } from '@/lib/servicios/marcasDatos'
import { CIERRE_TEXTO, type Cierre } from '@/lib/servicios/progreso'
import type { PuntoAGuardar } from '@/components/UbicarLugarDialog'
import { formatOdooDateTime, formatOdooTime } from './formato'
import { Panel } from './Panel'

type Tarea = TaskTypeFlags & { x_studio_fecha_de_la_programacin: string | false; [campo: string]: unknown }

const ACCION = 'inline-flex min-h-9 items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-6'

/** Los hitos del servicio en orden, con su hora, sus avisos y el punto donde se marcaron. */
export function RecorridoServicio({ task, locations, registros, marcas, zonas, cierre, puedeEditar, onUbicar }: {
  task: Tarea
  locations: Record<number, { lat: number; lng: number }>
  registros: Record<number, string>
  marcas: Marca[]
  zonas: Zonas
  cierre: { por: Cierre; at: string | null } | null
  puedeEditar: boolean
  onUbicar: (punto: PuntoAGuardar) => void
}) {
  const [mapa, setMapa] = useState<string | null>(null)
  const rechazadas = marcas.filter(m => m.estado === 'rechazada')
  const hitos = getHitosForTask(task)
  const fechas = tiemposHitos(
    hitos.map(h => task[h.field] as number | false),
    task.x_studio_fecha_de_la_programacin,
    registros,
    step => hitos[step].key === 'servicio_finalizado',
  )
  const filas = hitos.map((hito, step) => {
    const valor = task[hito.field] as number | false
    const loc = locations[step]
    // La última marca válida de este hito: es la que quedó en Odoo
    const marca = marcas.filter(m => m.hito_key === hito.key && m.estado === 'ok').at(-1)
    // En Odoo un 0 es "sin marcar" o "medianoche": solo es medianoche si hay registro de la marca
    const marcado = !!valor || (marca ? marca.accion === 'marca' : !!loc)
    return { hito, step, valor, loc, marca, marcado }
  })
  const marcados = filas.filter(f => f.marcado).length

  return (
    <Panel titulo="Recorrido" icon={Route} extra={`${marcados} de ${hitos.length} hitos marcados`}>
      {cierre && (
        <p className="mb-4 text-sm text-muted-foreground">
          {CIERRE_TEXTO[cierre.por].largo}{cierre.at && ` el ${formatOdooDateTime(cierre.at)}`}
        </p>
      )}
      {rechazadas.length > 0 && (
        <div className="mb-4 space-y-1 rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive-ink">
          <p className="font-semibold">Marcas que no se guardaron en Odoo</p>
          {rechazadas.map(m => (
            <p key={m.id}>
              {m.hito_label ?? (m.accion === 'cierre' ? 'Cierre del servicio' : 'Quién hace la devolución')}
              {m.valor !== null && <span className="font-mono font-bold"> {formatOdooTime(m.valor)}</span>}
              {' '}· marcado el {formatOdooDateTime(m.capturado_at)} · {textoRechazo(m.error)}
            </p>
          ))}
        </div>
      )}
      <ol>
        {filas.map(({ hito, step, valor, loc, marca, marcado }, i) => {
          const f = fechas[step]
          const esperado = lugarEsperado(task, hito.key)
          const avisos: Aviso[] = marca
            ? avisosDeMarca(marca, esperado ?? marca.lugar_esperado, zonas.lugares, zonas.cocheras)
            : []
          // Marcas de antes de este control: solo tienen el punto del mapa
          const lejos = !marca && loc ? avisoLejos(loc, hito.key, esperado, zonas.lugares, zonas.cocheras) : null
          if (lejos) avisos.push({ tipo: 'lejos', texto: lejos })
          const demora = marca && marca.accion === 'marca' ? demoraSubida(marca) : null
          // El mapa solo donde ayuda a comprobar algo; en el resto repite el mismo punto
          const conMapa = !!loc && (esLlegada(hito.key) || avisos.some(a => a.tipo === 'lejos'))
          const conUbicar = puedeEditar && !!loc && !!esperado && esHitoDeAlmacen(hito.key)
          const abierto = conMapa && mapa === hito.key
          return (
            <li key={hito.key} className="relative flex gap-3 pb-4 last:pb-0">
              {i < filas.length - 1 && (
                <span aria-hidden className={`absolute bottom-0 left-[11px] top-6 w-0.5 ${filas[i + 1].marcado && marcado ? 'bg-primary' : 'bg-border/60'}`} />
              )}
              <span aria-hidden className={`relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${marcado ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card'}`}>
                {marcado && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex items-start justify-between gap-3">
                  <p className={`text-sm ${marcado ? 'font-medium' : 'text-muted-foreground'}`}>{hito.label}</p>
                  {marcado ? (
                    <p className="shrink-0 text-right tabular-nums">
                      <span className="text-sm font-bold">{formatOdooTime(valor)}</span>
                      {f && (
                        <span
                          className="ml-2 text-xs text-muted-foreground"
                          title={f.real ? 'Fecha real en que el conductor marcó el hito' : 'El hito no tiene ubicación registrada: la fecha se calcula desde la de programación'}
                        >
                          {f.fecha.slice(8, 10)}/{f.fecha.slice(5, 7)}{!f.real && ' (estimada)'}
                        </span>
                      )}
                    </p>
                  ) : <p className="shrink-0 text-xs leading-5 text-muted-foreground">Sin marcar</p>}
                </div>
                {(avisos.length > 0 || demora) && (
                  <div className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                    {avisos.map(a => (
                      <p key={a.tipo} className="flex items-start gap-1.5">
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold ${AVISOS[a.tipo].clase}`}>{AVISOS[a.tipo].label}</span>
                        <span className="pt-0.5">{a.texto}</span>
                      </p>
                    ))}
                    {demora && marca && <p>Llegó al sistema el {formatOdooDateTime(marca.recibido_at)} ({demora})</p>}
                  </div>
                )}
                {!loc && marcado && <p className="mt-1 text-xs text-muted-foreground">Sin ubicación registrada</p>}
                {(conMapa || conUbicar) && (
                  <div className="mt-1 flex flex-wrap gap-x-4">
                    {conMapa && (
                      <button type="button" className={ACCION} aria-expanded={abierto} onClick={() => setMapa(abierto ? null : hito.key)}>
                        <MapPin className="h-3.5 w-3.5" aria-hidden /> {abierto ? 'Ocultar mapa' : 'Ver mapa'}
                      </button>
                    )}
                    {conUbicar && (
                      <button
                        type="button"
                        className={`${ACCION} text-left`}
                        onClick={() => onUbicar({
                          nombre: esperado, lat: loc.lat, lng: loc.lng,
                          actual: zonas.lugares.find(l => l.nombre === esperado) ?? null,
                        })}
                      >
                        {zonas.lugares.some(l => l.nombre === esperado) ? 'Cambiar' : 'Guardar'} ubicación de {esperado}
                      </button>
                    )}
                  </div>
                )}
                {loc && abierto && (
                  <div className="mt-2 overflow-hidden rounded-lg border border-border/60">
                    <iframe
                      className="h-56 w-full border-0"
                      title={`Mapa de ${hito.label}`}
                      src={`https://www.google.com/maps?q=${loc.lat},${loc.lng}&z=15&output=embed`}
                    />
                    <a
                      href={`https://maps.google.com/?q=${loc.lat},${loc.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${ACCION} border-t border-border/60 px-3 py-1.5 w-full`}
                    >
                      Abrir en Google Maps <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}
