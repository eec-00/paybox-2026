import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { exigirPersonal } from '@/lib/supabase/permisos'
import { hoyLima } from '@/lib/fechas'
import { guardarTokenSunat, parametrosLista, sunatFetchCon, venceToken } from '@/lib/sunat/client'

const SINGLETON_ID = '00000000-0000-0000-0000-000000000001'

// Recibe el token que manda la extensión (tools/sunat-extension) o el que se
// pega a mano. Se guarda solo si SUNAT lo acepta para consultar nuestras guías:
// SOL usa otros tokens en otras pantallas y no deben pisar al que sirve.
export async function POST(req: NextRequest) {
  const denegado = await exigirPersonal()
  if (denegado) return denegado

  try {
    const body = await req.json().catch(() => null)
    const token = typeof body?.token === 'string' ? body.token.replace(/^Bearer\s+/i, '').trim() : ''
    if (!/^[\w.~+/=-]{20,8000}$/.test(token)) return NextResponse.json({ error: 'El token no es válido' }, { status: 400 })
    if (venceToken(token) <= Date.now()) return NextResponse.json({ error: 'El token ya venció' }, { status: 422 })

    const res = await sunatFetchCon(
      token, `/v1/contribuyente/gre/comprobantes?${parametrosLista('31', hoyLima(), hoyLima())}`, { signal: AbortSignal.timeout(8000) })
    if (res.status === 401 || res.status === 403) {
      return NextResponse.json({ error: 'SUNAT no acepta este token para consultar guías' }, { status: 422 })
    }
    if (!res.ok) return NextResponse.json({ error: `SUNAT no respondió bien (código ${res.status})` }, { status: 502 })

    const vence = await guardarTokenSunat(token)
    return NextResponse.json({ ok: true, expires_at: vence.toISOString() })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Error POST /api/sunat/token:', msg)
    return NextResponse.json({ error: 'No se pudo comprobar el token con SUNAT' }, { status: 500 })
  }
}

export async function GET() {
  const denegado = await exigirPersonal()
  if (denegado) return denegado

  const { data } = await createAdminClient()
    .from('sunat_tokens')
    .select('access_token, expires_at, updated_at')
    .eq('id', SINGLETON_ID)
    .single()
  const restante = data?.access_token ? new Date(data.expires_at).getTime() - Date.now() : 0
  return NextResponse.json({
    active: restante > 0,
    minutes_left: Math.max(0, Math.floor(restante / 60_000)),
    updated_at: data?.updated_at ?? null,
  })
}
