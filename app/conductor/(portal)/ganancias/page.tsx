'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ChevronLeft, ChevronRight, RefreshCw, Wallet, Truck, Sparkles, Clock, CheckCircle2, Trophy, Hourglass,
} from 'lucide-react'
import type { GananciasSemana, LineaGanancia } from '@/lib/pruebas/gananciasConductor'

type Respuesta = GananciasSemana & { semanaActual: boolean }

function soles(n: number): string {
  return `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

function fechaCorta(f: string | null): string {
  if (!f) return ''
  const [y, m, d] = f.split('-').map(Number)
  const dia = DIAS[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()]
  return `${dia} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}

function moverSabado(sabado: string, dias: number): string {
  const [y, m, d] = sabado.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias, 12)).toISOString().slice(0, 10)
}

function Linea({ l }: { l: LineaGanancia }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[#1a2332] leading-tight">{l.titulo}</p>
        <p className="text-[11px] text-gray-400 mt-0.5">
          {[fechaCorta(l.fecha), l.servicio].filter(Boolean).join(' · ')}
        </p>
        {l.nota && (
          <p className={`text-[11px] mt-1 ${l.estado === 'en_revision' ? 'text-amber-600' : 'text-gray-500'}`}>{l.nota}</p>
        )}
      </div>
      <div className="text-right shrink-0">
        {l.estado === 'en_revision' ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
            <Hourglass className="h-3 w-3" /> En revisión
          </span>
        ) : (
          <>
            <p className={`text-sm font-bold tabular-nums ${l.estado === 'pagado' ? 'text-gray-400 line-through' : 'text-[#1a2332]'}`}>
              {soles(l.monto ?? 0)}
            </p>
            {l.estado === 'pagado' && <p className="text-[10px] text-gray-400">Ya pagado</p>}
          </>
        )}
      </div>
    </div>
  )
}

function Seccion({ titulo, icono, total, children }: { titulo: string; icono: React.ReactNode; total?: number; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100">
        <div className="flex items-center gap-2">
          {icono}
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">{titulo}</span>
        </div>
        {total !== undefined && <span className="text-sm font-bold text-[#1a2332] tabular-nums">{soles(total)}</span>}
      </div>
      <div className="divide-y divide-gray-50">{children}</div>
    </div>
  )
}

export default function ConductorGananciasPage() {
  const [sabado, setSabado] = useState<string | null>(null)
  const [data, setData] = useState<Respuesta | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async (sab: string | null) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/conductor/ganancias${sab ? `?sabado=${sab}` : ''}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudieron cargar tus ganancias')
      setData(json)
      setSabado(json.rango.start)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { cargar(null) }, [cargar])

  const irA = (dias: number) => { if (sabado) cargar(moverSabado(sabado, dias)) }

  const pagos = data ? [...data.servicios, ...data.adicionales] : []
  const pendientesConMonto = data?.pendientes.filter(p => p.monto !== null) ?? []

  return (
    <div className="p-4 sm:p-6 max-w-2xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#1a2332]" style={{ fontFamily: 'Montserrat, sans-serif' }}>
            Mis ganancias
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">Tu pago de la semana, de sábado a viernes</p>
        </div>
        <button
          onClick={() => cargar(sabado)}
          className="p-2 rounded-xl hover:bg-white border border-transparent hover:border-gray-200 transition-all duration-200"
          aria-label="Actualizar"
        >
          <RefreshCw className={`h-4 w-4 text-gray-400 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Semana */}
      <div className="flex items-center justify-between bg-white rounded-2xl border border-gray-100 shadow-sm px-2 py-1.5">
        <button onClick={() => irA(-7)} disabled={loading || !sabado} className="p-2 rounded-xl hover:bg-gray-50 disabled:opacity-30" aria-label="Semana anterior">
          <ChevronLeft className="h-4 w-4 text-gray-500" />
        </button>
        <div className="text-center">
          <p className="text-sm font-bold text-[#1a2332] tabular-nums">
            {data ? `${fechaCorta(data.rango.start)} — ${fechaCorta(data.rango.end)}` : '…'}
          </p>
          {data?.semanaActual && <p className="text-[10px] text-[#f5a623] font-semibold uppercase tracking-wide">Semana actual</p>}
        </div>
        <button onClick={() => irA(7)} disabled={loading || !sabado || data?.semanaActual} className="p-2 rounded-xl hover:bg-gray-50 disabled:opacity-30" aria-label="Semana siguiente">
          <ChevronRight className="h-4 w-4 text-gray-500" />
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 bg-red-50 border border-red-100 text-red-700 px-4 py-3 rounded-2xl text-sm">
          {error}
        </div>
      )}

      {loading && !error && (
        <div className="space-y-3">
          {[...Array(3)].map((_, i) => <div key={i} className="bg-white rounded-2xl h-24 animate-pulse border border-gray-100 shadow-sm" />)}
        </div>
      )}

      {!loading && !error && data && (
        <>
          {/* Total */}
          <div className="rounded-2xl bg-[#1a2332] text-white p-5 shadow-sm">
            <div className="flex items-center gap-2 text-white/60">
              <Wallet className="h-4 w-4" />
              <span className="text-[11px] font-bold uppercase tracking-widest">{data.semanaActual ? 'Llevas ganado esta semana' : 'Ganaste esa semana'}</span>
            </div>
            <p className="text-3xl font-bold mt-2 tabular-nums" style={{ fontFamily: 'Montserrat, sans-serif' }}>{soles(data.total)}</p>
            <div className="grid grid-cols-2 gap-3 mt-4 text-xs">
              <div className="bg-white/5 rounded-xl px-3 py-2">
                <p className="text-white/50">Servicios</p>
                <p className="font-bold tabular-nums">{soles(data.totalServicios)}</p>
              </div>
              <div className="bg-white/5 rounded-xl px-3 py-2">
                <p className="text-white/50">Adicionales</p>
                <p className="font-bold tabular-nums">{soles(data.totalAdicionales)}</p>
              </div>
            </div>
            {data.enRevision > 0 && (
              <p className="mt-3 text-[11px] text-amber-300 flex items-center gap-1.5">
                <Hourglass className="h-3 w-3" />
                {data.enRevision} {data.enRevision === 1 ? 'monto está en revisión y todavía no se suma' : 'montos están en revisión y todavía no se suman'}
              </p>
            )}
          </div>

          {/* Lo que puede ganar todavía */}
          {pendientesConMonto.length > 0 && (
            <div className="rounded-2xl border border-[#f5a623]/30 bg-[#f5a623]/10 px-4 py-3 flex items-start gap-3">
              <Sparkles className="h-5 w-5 text-[#f5a623] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-[#1a2332]">Puedes sumar {soles(data.totalPendiente)} más</p>
                <p className="text-xs text-gray-600 mt-0.5">
                  Si completas {pendientesConMonto.length === 1 ? 'tu servicio pendiente' : `tus ${pendientesConMonto.length} servicios pendientes`} de esta semana
                  y marcas todos los pasos en la app.
                </p>
              </div>
            </div>
          )}

          {/* Bono */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 px-4 py-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-emerald-500" />
                <span className="text-sm font-semibold text-[#1a2332]">Bono de 8 servicios completos</span>
              </div>
              <span className="text-sm font-bold tabular-nums text-[#1a2332]">{data.bono.completos}/{data.bono.meta}</span>
            </div>
            <div className="h-2 rounded-full bg-gray-100 mt-2 overflow-hidden">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(data.bono.completos / data.bono.meta) * 100}%` }} />
            </div>
            <p className="text-[11px] text-gray-400 mt-1.5">
              {data.bono.completos >= data.bono.meta
                ? '¡Lo lograste! El bono ya está en tus adicionales.'
                : `Te ${data.bono.meta - data.bono.completos === 1 ? 'falta 1 servicio completo' : `faltan ${data.bono.meta - data.bono.completos} servicios completos`} (con devolución del vacío incluida).`}
            </p>
          </div>

          {pagos.length === 0 && (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 py-12 text-center">
              <CheckCircle2 className="h-8 w-8 text-gray-200 mx-auto mb-3" />
              <p className="text-sm font-medium text-gray-400">Todavía no hay servicios finalizados en esta semana</p>
            </div>
          )}

          {data.servicios.length > 0 && (
            <Seccion titulo="Servicios" icono={<Truck className="h-4 w-4 text-[#f5a623]" />} total={data.totalServicios}>
              {data.servicios.map((l, i) => <Linea key={`s${i}`} l={l} />)}
            </Seccion>
          )}

          {data.adicionales.length > 0 && (
            <Seccion titulo="Adicionales" icono={<Sparkles className="h-4 w-4 text-[#f5a623]" />} total={data.totalAdicionales}>
              {data.adicionales.map((l, i) => <Linea key={`a${i}`} l={l} />)}
            </Seccion>
          )}

          {data.pendientes.length > 0 && (
            <Seccion titulo="Por completar" icono={<Clock className="h-4 w-4 text-gray-400" />}>
              {data.pendientes.map(p => (
                <div key={p.taskId} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#1a2332] leading-tight truncate">{p.cliente ?? 'Servicio'}</p>
                    <p className="text-[11px] text-gray-400 mt-0.5">{[fechaCorta(p.fecha), p.servicio].filter(Boolean).join(' · ')}</p>
                  </div>
                  <p className="text-xs text-right shrink-0">
                    {p.monto !== null
                      ? <><span className="text-gray-400">Ganas </span><span className="font-bold text-[#1a2332] tabular-nums">{soles(p.monto)}</span></>
                      : <span className="text-gray-400">Precio por confirmar</span>}
                  </p>
                </div>
              ))}
            </Seccion>
          )}

          <p className="text-[11px] text-gray-400 leading-relaxed px-1">
            Los montos son un cálculo de tu semana según lo que marcaste en la app. El pago final lo confirma Operaciones,
            y los descuentos (adelantos o préstamos) se ven aparte en tu constancia de pago.
          </p>
        </>
      )}
    </div>
  )
}
