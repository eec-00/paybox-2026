'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { FileSearch, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { hoyLima, sumarDias } from '@/lib/fechas'
import { TIPOS_GUIA, type GuiaServicio } from '@/lib/servicios/guias'
import {
  cruzarGre, guiasDeGre, juntarGuias, serviciosParaCruce, yaCompleta, type TareaCruce,
} from '@/lib/servicios/guiasSunat'
import { buscarGuiasSunat, type ResultadoSunat } from '@/lib/servicios/guiasSunatDatos'
import { DIAS_RECIENTES } from '@/lib/servicios/rango'

interface Props {
  tasks: TareaCruce[]
  guiasMap: Map<number, GuiaServicio>
  /** Con todo el historial cargado se pueden buscar fechas más antiguas */
  historico: boolean
  onClose: () => void
  onSaved: () => void
}

const MAX_DIAS = 31
const diaMes = (f: string) => f.slice(0, 10).split('-').reverse().slice(0, 2).join('/')

async function leerToken(): Promise<{ active: boolean; automatico: boolean }> {
  const res = await fetch('/api/sunat/token')
  if (!res.ok) throw new Error('No se pudo revisar el token')
  return res.json()
}

export function GuiasSunatDialog({ tasks, guiasMap, historico, onClose, onSaved }: Props) {
  const [desde, setDesde] = useState(() => sumarDias(hoyLima(), -6))
  const [hasta, setHasta] = useState(hoyLima)
  const [buscando, setBuscando] = useState(false)
  const [avance, setAvance] = useState({ leidas: 0, total: 0 })
  const [resultado, setResultado] = useState<ResultadoSunat | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [quitados, setQuitados] = useState<Set<number>>(new Set())
  const [elegidos, setElegidos] = useState<Record<string, number>>({})
  const [guardando, setGuardando] = useState(false)
  const abierto = useRef(true)
  useEffect(() => { abierto.current = true; return () => { abierto.current = false } }, [])

  // Al volver de la pestaña de SUNAT se revisa de nuevo solo
  const { data: token, mutate: revisarToken } = useSWR('sunat-token', leerToken, { revalidateOnFocus: true })

  const conectado = !!token && (token.active || token.automatico)
  const minimo = historico ? undefined : sumarDias(hoyLima(), -DIAS_RECIENTES)
  const errorFechas = !desde || !hasta || desde > hasta ? 'Revisa las fechas.'
    : sumarDias(desde, MAX_DIAS - 1) < hasta ? `Busca hasta ${MAX_DIAS} días a la vez.`
    : minimo && desde < minimo ? `Para buscar antes del ${diaMes(minimo)}, abre «Todo el historial» en la tabla.`
    : null

  const servicios = useMemo(() => serviciosParaCruce(tasks, guiasMap), [tasks, guiasMap])
  const porId = useMemo(() => new Map(servicios.map((s) => [s.id, s])), [servicios])

  // Una fila por servicio con lo que se le agregaría; aparte, las dudosas
  const { propuestas, dudas, alDia } = useMemo(() => {
    const grupos = new Map<number, { numeros: ReturnType<typeof guiasDeGre>; motivos: Set<string> }>()
    const dudas: { numero: string; fecha: string; placa: string; destinatario: string; remitente: string[]; motivo: string; candidatos: number[] }[] = []
    for (const gre of resultado?.gres ?? []) {
      const cruce = cruzarGre(gre, servicios)
      const elegido = elegidos[gre.greTransporte]
      const candidatos = cruce.candidatos.filter((id) => !guiasMap.get(id)?.sin_guia)
      const destino = cruce.servicioId ?? (elegido || null)
      const sinGuia = destino !== null && !!guiasMap.get(destino)?.sin_guia
      if (destino === null || sinGuia || cruce.servicioId === null) {
        dudas.push({
          numero: gre.greTransporte, fecha: gre.fecTraslado || gre.fecEmision, placa: gre.vehiculo, destinatario: gre.destinatario,
          remitente: gre.guiasRemitente, candidatos,
          motivo: sinGuia ? `${porId.get(destino!)?.codigo} está marcado «Sin guía / Otro»`
            : cruce.candidatos.length && !candidatos.length ? 'El servicio está marcado «Sin guía / Otro»' : cruce.motivo,
        })
      }
      if (destino === null || sinGuia) continue
      const g = grupos.get(destino) ?? { numeros: [], motivos: new Set<string>() }
      g.numeros.push(...guiasDeGre(gre))
      g.motivos.add(cruce.servicioId === null ? 'Elegido por ti' : cruce.motivo)
      grupos.set(destino, g)
    }
    const filas = [...grupos].map(([id, g]) => ({
      servicio: porId.get(id)!, motivo: [...g.motivos].join(', '), ...juntarGuias(guiasMap.get(id)?.guias ?? [], g.numeros),
    }))
    const propuestas = filas.filter((f) => f.agregadas.length)
      .sort((a, b) => b.servicio.codigo.localeCompare(a.servicio.codigo))
    return { propuestas, dudas, alDia: filas.length - propuestas.length }
  }, [resultado, servicios, porId, guiasMap, elegidos])

  const marcadas = propuestas.filter((p) => !quitados.has(p.servicio.id))

  const buscar = async () => {
    setBuscando(true)
    setError(null)
    setResultado(null)
    setAvance({ leidas: 0, total: 0 })
    setQuitados(new Set())
    setElegidos({})
    try {
      const r = await buscarGuiasSunat(desde, hasta, (n) => yaCompleta(n, guiasMap),
        (leidas, total) => abierto.current && setAvance({ leidas, total }), () => abierto.current)
      if (abierto.current) setResultado(r)
    } catch (e) {
      if (!abierto.current) return
      setError(e instanceof Error ? e.message : 'No se pudo consultar SUNAT')
      revisarToken()
    } finally {
      if (abierto.current) setBuscando(false)
    }
  }

  const guardar = async () => {
    setGuardando(true)
    let guardados = 0
    const fallos: string[] = []
    for (const p of marcadas) {
      const registro = guiasMap.get(p.servicio.id)
      try {
        const res = await fetch('/api/servicios/guias', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            servicio_id: p.servicio.id, guias: p.guias, sin_guia: false, planta: registro?.planta ?? false,
            nota: registro?.nota ?? '', version: registro?.updated_at ?? null,
          }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.error || 'no se pudo guardar')
        guardados++
      } catch (e) {
        fallos.push(`${p.servicio.codigo}: ${e instanceof Error ? e.message : 'no se pudo guardar'}`)
      }
    }
    if (guardados) toast.success(`Guías guardadas en ${guardados} ${guardados === 1 ? 'servicio' : 'servicios'}`)
    setError(fallos.length ? `No se guardaron ${fallos.length}. ${fallos.slice(0, 3).join(' · ')}` : null)
    onSaved()
    setGuardando(false)
  }

  const ocupado = buscando || guardando

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSearch className="h-4 w-4" />Completar guías con SUNAT</DialogTitle>
          <DialogDescription>
            Busca nuestras guías de transportista, saca de ahí el número de la guía del remitente y te propone en qué servicio va. Nada se guarda hasta que lo confirmes.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">
            Emitidas desde
            <input type="date" value={desde} min={minimo} max={hasta} disabled={ocupado} onChange={(e) => setDesde(e.target.value)}
              className="block h-9 text-sm border rounded-md px-2 bg-background text-foreground" />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            Hasta
            <input type="date" value={hasta} min={desde} max={hoyLima()} disabled={ocupado} onChange={(e) => setHasta(e.target.value)}
              className="block h-9 text-sm border rounded-md px-2 bg-background text-foreground" />
          </label>
          <Button onClick={buscar} disabled={ocupado || !!errorFechas || !conectado} className="h-9 gap-1.5">
            {buscando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}Buscar
          </Button>
        </div>
        {errorFechas && <p className="text-xs text-destructive">{errorFechas}</p>}
        {token && !conectado && (
          <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-ink">
            PayBox todavía no está conectado a SUNAT: faltan las credenciales de la empresa. El avance se ve en{' '}
            <a href="/sunat" target="_blank" rel="noopener" className="font-medium underline">SUNAT · GRE Transportistas</a>.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <div className="flex-1 min-h-0 overflow-y-auto space-y-5" aria-live="polite">
          {buscando && (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {avance.total ? `Leyendo guías: ${avance.leidas} de ${avance.total}` : 'Buscando en SUNAT...'}
            </p>
          )}

          {resultado && (
            <>
              <p className="text-xs text-muted-foreground">
                {[
                  `${resultado.gres.length} guías leídas`,
                  resultado.completas + alDia > 0 && `${resultado.completas + alDia} ya estaban al día`,
                  resultado.anuladas > 0 && `${resultado.anuladas} anuladas, no se usan`,
                  resultado.sinLeer.length > 0 && `${resultado.sinLeer.length} no se pudieron leer (${resultado.sinLeer.slice(0, 5).join(', ')})`,
                ].filter(Boolean).join(' · ')}
              </p>

              {propuestas.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No hay números nuevos para agregar en estas fechas.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="w-8 py-2 pr-3">
                        <Checkbox aria-label="Marcar todos" checked={marcadas.length === propuestas.length} disabled={ocupado}
                          onCheckedChange={(v) => setQuitados(v === true ? new Set() : new Set(propuestas.map((p) => p.servicio.id)))} />
                      </th>
                      <th className="py-2 pr-3 font-medium">Servicio</th>
                      <th className="py-2 pr-3 font-medium">Se agrega</th>
                      <th className="hidden sm:table-cell py-2 font-medium">Coincide por</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {propuestas.map(({ servicio: s, agregadas, motivo }) => (
                      <tr key={s.id} className="align-top">
                        <td className="py-2 pr-3">
                          <Checkbox aria-label={`Agregar guías a ${s.codigo}`} checked={!quitados.has(s.id)} disabled={ocupado}
                            onCheckedChange={(v) => setQuitados((prev) => {
                              const n = new Set(prev)
                              if (v === true) n.delete(s.id)
                              else n.add(s.id)
                              return n
                            })} />
                        </td>
                        <td className="py-2 pr-3">
                          <p className="font-medium">{s.codigo} <span className="font-normal text-muted-foreground">· {diaMes(s.fecha)} · {s.placa || 'sin placa'}</span></p>
                          <p className="text-xs text-muted-foreground">{s.cliente}{s.destino && `, ${s.destino}`}</p>
                          <p className="sm:hidden text-xs text-muted-foreground">Coincide por: {motivo}</p>
                        </td>
                        <td className="py-2 pr-3">
                          {agregadas.map((a) => (
                            <p key={a.numero} className="whitespace-nowrap">
                              <span className="font-mono">{a.numero}</span> <span className="text-xs text-muted-foreground">{TIPOS_GUIA[a.tipo]}</span>
                            </p>
                          ))}
                        </td>
                        <td className="hidden sm:table-cell py-2 text-xs text-muted-foreground">{motivo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {dudas.length > 0 && (
                <section>
                  <h3 className="text-sm font-medium">Por revisar ({dudas.length})</h3>
                  <p className="mb-1 text-xs text-muted-foreground">No se guardan, salvo que elijas el servicio.</p>
                  <ul className="divide-y border-t">
                    {dudas.map((d) => (
                      <li key={d.numero} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                        <div className="min-w-0 flex-1 basis-72">
                          <p><span className="font-mono">{d.numero}</span> <span className="text-muted-foreground">· {diaMes(d.fecha)} · {d.placa || 'sin placa'} · {d.destinatario}</span></p>
                          <p className="text-xs text-muted-foreground">
                            {d.remitente.length ? `Remitente ${d.remitente.join(', ')}` : 'Sin guía de remitente'}. {d.motivo}
                          </p>
                        </div>
                        {d.candidatos.length > 0 && (
                          <select aria-label={`Servicio de la guía ${d.numero}`} value={elegidos[d.numero] ?? ''} disabled={ocupado}
                            onChange={(e) => setElegidos((prev) => ({ ...prev, [d.numero]: Number(e.target.value) }))}
                            className="h-9 w-full sm:w-64 rounded-md border bg-background px-2 text-sm">
                            <option value="">Elegir servicio</option>
                            {d.candidatos.map((id) => {
                              const s = porId.get(id)!
                              return <option key={id} value={id}>{s.codigo} · {diaMes(s.fecha)} · {s.destino || s.cliente}</option>
                            })}
                          </select>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>Cerrar</Button>
          <Button onClick={guardar} disabled={ocupado || !marcadas.length} className="gap-1.5">
            {guardando && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {marcadas.length ? `Guardar en ${marcadas.length} ${marcadas.length === 1 ? 'servicio' : 'servicios'}` : 'Guardar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
