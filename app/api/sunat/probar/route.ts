import { NextResponse } from 'next/server'
import { exigirPersonal } from '@/lib/supabase/permisos'
import { hoyLima, sumarDias } from '@/lib/fechas'
import { guardarTokenSunat, sunatFetchCon } from '@/lib/sunat/client'
import { pedirTokenSunat } from '@/lib/sunat/tokenAutomatico'

interface Paso { paso: string; ok: boolean; detalle: string }

// Prueba la conexión automática por partes: que SUNAT entregue el token, que
// lo acepte en la lista de guías y que deje bajar una. Solo lee. El token se
// guarda únicamente si la lista lo acepta, para no pisar uno que sí sirve.
export async function POST() {
  const denegado = await exigirPersonal()
  if (denegado) return denegado

  const pasos: Paso[] = []
  let paso = 'Token'
  try {
    const token = await pedirTokenSunat()
    pasos.push({ paso, ok: true, detalle: 'SUNAT lo entregó' })

    paso = 'Lista de guías'
    const params = new URLSearchParams({
      numRucEmisor: process.env.SUNAT_RUC!, numRucReceptor: '', codCpe: '31', numSerie: '', numCpe: '',
      fecEmisionIni: sumarDias(hoyLima(), -14), fecEmisionFin: hoyLima(), codEstado: '', codSubEstado: '',
      rangoHoras: '', page: '1', per_page: '100', tipBusqueda: '2',
    })
    const lista = await sunatFetchCon(token.value, `/v1/contribuyente/gre/comprobantes?${params}`, { signal: AbortSignal.timeout(8000) })
    if (!lista.ok) {
      const rechazo = lista.status === 401 || lista.status === 403
      pasos.push({ paso, ok: false, detalle: rechazo
        ? `SUNAT no acepta este token para consultar guías (código ${lista.status})`
        : `SUNAT respondió con error (código ${lista.status})` })
      return NextResponse.json({ ok: false, pasos })
    }
    const data = await lista.json()
    const guias = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : []
    await guardarTokenSunat(token)
    pasos.push({ paso, ok: true, detalle: guias.length ? 'aceptó la consulta' : 'aceptó la consulta, pero no hay guías en los últimos 14 días' })

    if (guias.length) {
      paso = 'Datos de una guía'
      const g = guias[0]
      const xml = await sunatFetchCon(token.value,
        `/v1/contribuyente/gre/comprobantes/${g.rucEmisor ?? process.env.SUNAT_RUC}-${g.codCpe ?? '31'}-${g.numSerie}-${g.numCpe}/descarga/xml`,
        { signal: AbortSignal.timeout(8000) })
      pasos.push({ paso, ok: xml.ok, detalle: xml.ok ? `se pudo leer la ${g.numSerie}-${g.numCpe}` : `SUNAT no la entregó (código ${xml.status})` })
    }
    return NextResponse.json({ ok: pasos.every((p) => p.ok), pasos })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('[sunat/probar]', paso, msg)
    pasos.push({ paso, ok: false, detalle: msg })
    return NextResponse.json({ ok: false, pasos })
  }
}
