import { exigirPersonal } from '@/lib/supabase/permisos'
import { NextRequest, NextResponse } from 'next/server'
import { sunatFetch } from '@/lib/sunat/client'
import { parseGreXml } from '@/lib/sunat/greXml'

// GET /api/sunat/gre/descarga?rucEmisor=...&codCpe=...&numSerie=...&numCpe=...&tipo=xml|pdf
export async function GET(req: NextRequest) {
  const denegado = await exigirPersonal()
  if (denegado) return denegado

  const { searchParams } = new URL(req.url)
  const rucEmisor = searchParams.get('rucEmisor') ?? process.env.SUNAT_RUC!
  const codCpe = searchParams.get('codCpe') ?? '31'
  const numSerie = searchParams.get('numSerie')
  const numCpe = searchParams.get('numCpe')
  const tipo = searchParams.get('tipo') ?? 'xml'

  if (!numSerie || !numCpe) {
    return NextResponse.json({ error: 'numSerie y numCpe requeridos' }, { status: 400 })
  }

  const key = `${rucEmisor}-${codCpe}-${numSerie}-${numCpe}`
  const endpoint = `/v1/contribuyente/gre/comprobantes/${key}/descarga/${tipo}`

  try {
    const res = await sunatFetch(endpoint)
    const text = await res.text()
    console.log(`[gre/descarga] ${tipo} status:`, res.status, text.slice(0, 200))

    if (!res.ok) return NextResponse.json({ error: text, status: res.status }, { status: res.status })

    let parsed: unknown
    try { parsed = JSON.parse(text) } catch { parsed = { raw: text } }

    // Try to extract base64 XML and parse it
    if (tipo === 'xml') {
      const jsonData = parsed as any
      const b64 = jsonData?.xml ?? jsonData?.encodedDocument ?? jsonData?.documento ?? jsonData?.content ?? null
      if (b64) {
        const xmlStr = Buffer.from(b64, 'base64').toString('utf-8')
        const gre = parseGreXml(xmlStr)
        return NextResponse.json({ ok: true, parsed: gre, rawXml: xmlStr })
      }
      // If response is already XML
      if (text.startsWith('<?xml') || text.startsWith('<')) {
        const gre = parseGreXml(text)
        return NextResponse.json({ ok: true, parsed: gre, raw: text.slice(0, 2000) })
      }
    }

    return NextResponse.json({ ok: true, data: parsed })
  } catch (error: any) {
    console.error('[gre/descarga]', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
