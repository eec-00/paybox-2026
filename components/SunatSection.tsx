'use client'

import { PageHeader } from '@/components/ui/page-header'
import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Loader2, CheckCircle2, XCircle, Search, ChevronLeft, ChevronRight, Key, Eye, Download, FileText, FileSpreadsheet } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { hoyLima } from '@/lib/fechas'

interface TokenStatus { active: boolean; automatico?: boolean; faltan?: string[]; marcaClave?: string | null; minutes_left?: number; updated_at?: string }
// Lo que necesita la conexión automática (lib/sunat/tokenAutomatico.ts)
const DATOS_CONEXION = [
  ['SUNAT_RUC', 'RUC de la empresa'],
  ['SUNAT_CLIENT_ID', 'Id de las credenciales de API SUNAT'],
  ['SUNAT_CLIENT_SECRET', 'Clave de las credenciales de API SUNAT'],
  ['SUNAT_SOL_USER', 'Usuario SOL'],
  ['SUNAT_SOL_PASS', 'Clave SOL'],
] as const
interface QueryResult { ok: boolean; status: number; data: unknown }
interface GreDetalle {
  serie: string; fecEmision: string; fecTraslado: string; motivo: string
  tipoServicio: string; greRemitente: string; greTransporte: string
  remitente: string; destinatario: string; peso: string; nroContenedor: string
  vehiculo: string; carreta: string; conductor: string; conductorDni: string; pagador: string
}

// Fecha de hoy en Lima (toISOString daba "mañana" después de las 7 p. m.)
const today = hoyLima

export function SunatSection() {
  const [tokenStatus, setTokenStatus] = useState<TokenStatus | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [probando, setProbando] = useState(false)
  const [horaPrueba, setHoraPrueba] = useState('')
  const [clavePegada, setClavePegada] = useState('')
  const [comparacion, setComparacion] = useState<boolean | null>(null)
  const [prueba, setPrueba] = useState<{ paso: string; ok: boolean; detalle: string }[] | null>(null)
  const [savingToken, setSavingToken] = useState(false)

  const [fechaInicio, setFechaInicio] = useState(today())
  const [fechaFin, setFechaFin] = useState(today())
  const [tipoGre, setTipoGre] = useState<'TRANSPORTISTA' | 'REMITENTE' | 'EVENTOS'>('TRANSPORTISTA')
  const [loading, setLoading] = useState(false)
  const [resultado, setResultado] = useState<QueryResult | null>(null)
  const [page, setPage] = useState(0)
  const [detalleGre, setDetalleGre] = useState<GreDetalle | null>(null)
  const [loadingDetalle, setLoadingDetalle] = useState<string | null>(null)
  const [exportingExcel, setExportingExcel] = useState(false)

  const fetchTokenStatus = useCallback(async () => {
    const res = await fetch('/api/sunat/token')
    const data = await res.json()
    setTokenStatus(data)
  }, [])

  useEffect(() => {
    fetchTokenStatus()
    const interval = setInterval(fetchTokenStatus, 60_000)
    return () => clearInterval(interval)
  }, [fetchTokenStatus])

  async function saveToken() {
    if (!tokenInput.trim()) { toast.error('Pega el Bearer token'); return }
    setSavingToken(true)
    try {
      const res = await fetch('/api/sunat/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenInput.trim() }),
      })
      const data = await res.json()
      if (data.ok) {
        toast.success('Token guardado — válido 55 minutos')
        setTokenInput('')
        fetchTokenStatus()
      } else {
        toast.error(data.error)
      }
    } finally {
      setSavingToken(false)
    }
  }

  async function probarConexion() {
    setProbando(true)
    setPrueba(null)
    try {
      const res = await fetch('/api/sunat/probar', { method: 'POST' })
      const data = await res.json()
      setPrueba(data.pasos ?? [{ paso: 'Prueba', ok: false, detalle: data.error ?? 'no se pudo hacer' }])
      fetchTokenStatus()
    } catch {
      setPrueba([{ paso: 'Prueba', ok: false, detalle: 'no se pudo hacer, intenta de nuevo' }])
    } finally {
      setHoraPrueba(new Date().toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))
      setProbando(false)
    }
  }

  // Se compara en el navegador: la clave pegada no sale de aquí
  async function compararClave() {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clavePegada.trim()))
    const marca = [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12)
    setComparacion(marca === tokenStatus?.marcaClave)
    setClavePegada('')
  }

  const rows: unknown[] = Array.isArray((resultado?.data as any)?.items)
    ? (resultado?.data as any).items
    : Array.isArray(resultado?.data)
    ? (resultado?.data as unknown[])
    : []

  const totalRegistros: number = (resultado?.data as any)?.paginacion?.totalRegistros ?? rows.length

  function buildDescargaParams(row: any, tipo: string) {
    return new URLSearchParams({
      rucEmisor: row.rucEmisor ?? '20523380347',
      codCpe: row.codCpe ?? '31',
      numSerie: row.numSerie,
      numCpe: String(row.numCpe),
      tipo,
    })
  }

  async function verXML(row: any) {
    const key = `xml-${row.numSerie}-${row.numCpe}`
    setLoadingDetalle(key)
    try {
      const res = await fetch(`/api/sunat/gre/descarga?${buildDescargaParams(row, 'xml')}`)
      const json = await res.json()
      if (json.ok && json.parsed) {
        setDetalleGre(json.parsed)
      } else {
        toast.error('No se pudo parsear el XML')
        console.log('[verXML raw]', json)
      }
    } catch {
      toast.error('Error al obtener XML')
    } finally {
      setLoadingDetalle(null)
    }
  }

  async function verPDF(row: any) {
    const key = `pdf-${row.numSerie}-${row.numCpe}`
    setLoadingDetalle(key)
    try {
      const res = await fetch(`/api/sunat/gre/descarga?${buildDescargaParams(row, 'pdf')}`)
      const json = await res.json()
      // PDF can come as base64 in encodedDocument or as data URL
      const b64 = (json.data as any)?.pdf ?? (json.data as any)?.encodedDocument ?? (json.data as any)?.documento ?? null
      if (b64) {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
        const blob = new Blob([bytes], { type: 'application/pdf' })
        window.open(URL.createObjectURL(blob), '_blank')
      } else {
        toast.error('No se obtuvo PDF')
        console.log('[verPDF raw]', json)
      }
    } catch {
      toast.error('Error al obtener PDF')
    } finally {
      setLoadingDetalle(null)
    }
  }

  async function descargarPDF(row: any) {
    const key = `dl-${row.numSerie}-${row.numCpe}`
    setLoadingDetalle(key)
    try {
      const res = await fetch(`/api/sunat/gre/descarga?${buildDescargaParams(row, 'pdf')}`)
      const json = await res.json()
      const b64 = (json.data as any)?.pdf ?? (json.data as any)?.encodedDocument ?? (json.data as any)?.documento ?? null
      if (b64) {
        const link = document.createElement('a')
        link.href = `data:application/pdf;base64,${b64}`
        link.download = `GRE-${row.numSerie}-${row.numCpe}.pdf`
        link.click()
      } else {
        toast.error('No se obtuvo PDF para descargar')
      }
    } catch {
      toast.error('Error al descargar PDF')
    } finally {
      setLoadingDetalle(null)
    }
  }

  // Modal detail labels (full set)
  const DETALLE_LABELS: [keyof GreDetalle, string][] = [
    ['serie', 'GRE'],
    ['fecEmision', 'Fecha emisión'],
    ['fecTraslado', 'Fecha traslado'],
    ['motivo', 'Motivo'],
    ['tipoServicio', 'Tipo servicio'],
    ['greRemitente', 'GRE Remitente'],
    ['greTransporte', 'GRE Transporte'],
    ['remitente', 'Remitente'],
    ['destinatario', 'Destinatario'],
    ['peso', 'Peso'],
    ['nroContenedor', 'Nro. contenedor'],
    ['vehiculo', 'Vehículo'],
    ['carreta', 'Carreta'],
    ['conductor', 'Conductor'],
    ['conductorDni', 'DNI conductor'],
    ['pagador', 'Pagador'],
  ]

  // Excel-only columns (reordered, no GRE/Motivo)
  const EXCEL_COLS: [keyof GreDetalle, string, number][] = [
    ['fecEmision',    'FECHA EMISIÓN',    14],
    ['greRemitente',  'GRE REMITENTE',    18],
    ['greTransporte', 'GRE TRANSPORTE',   18],
    ['fecTraslado',   'FECHA TRASLADO',   14],
    ['remitente',     'REMITENTE',        28],
    ['destinatario',  'DESTINATARIO',     28],
    ['peso',          'PESO',             12],
    ['nroContenedor', 'NRO. CONTENEDOR',  18],
    ['vehiculo',      'VEHÍCULO',         12],
    ['carreta',       'CARRETA',          12],
    ['conductor',     'CONDUCTOR',        28],
    ['pagador',       'PAGADOR GUIA',     18],
  ]

  function fmtDate(d: string) {
    const p = d.split('-')
    return p.length === 3 ? `${p[2]}/${p[1]}` : d
  }

  async function exportarExcel() {
    if (!rows.length) return
    setExportingExcel(true)
    try {
      const detalles: GreDetalle[] = []
      for (const row of rows) {
        const r = row as any
        try {
          const res = await fetch(`/api/sunat/gre/descarga?${buildDescargaParams(r, 'xml')}`)
          const json = await res.json()
          if (json.ok && json.parsed) detalles.push(json.parsed)
          else detalles.push({ serie: `${r.numSerie}-${r.numCpe}`, fecEmision: r.fecEmision ?? '', fecTraslado: '', motivo: '', tipoServicio: '', greRemitente: '', greTransporte: '', remitente: '', destinatario: '', peso: '', nroContenedor: '', vehiculo: '', carreta: '', conductor: '', conductorDni: '', pagador: '' })
        } catch { /* skip broken row */ }
      }
      const ExcelJS = (await import('exceljs')).default
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet('GRE')
      // Calculate column widths from actual data (auto-fit)
      const colWidths = EXCEL_COLS.map(([key, label]) => {
        const maxData = detalles.reduce((max, d) => {
          let val = d[key] || ''
          if ((key === 'fecEmision' || key === 'fecTraslado') && val) val = fmtDate(val)
          return Math.max(max, val.length)
        }, 0)
        return Math.max(label.length, maxData) + 2
      })
      ws.columns = EXCEL_COLS.map(([key, label], i) => ({ header: label, key, width: colWidths[i] }))

      const blackBorder: Partial<import('exceljs').Borders> = {
        top:    { style: 'thin', color: { argb: 'FF000000' } },
        left:   { style: 'thin', color: { argb: 'FF000000' } },
        bottom: { style: 'thin', color: { argb: 'FF000000' } },
        right:  { style: 'thin', color: { argb: 'FF000000' } },
      }

      // Style header row
      const headerRow = ws.getRow(1)
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A2332' } }
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 }
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: false }
        cell.border = { ...blackBorder, bottom: { style: 'medium', color: { argb: 'FF000000' } } }
      })
      headerRow.height = 22

      // Data rows with alternating colors + black borders
      detalles.forEach((d, i) => {
        const isEven = i % 2 === 0
        const rowData = Object.fromEntries(EXCEL_COLS.map(([k]) => {
          let val = d[k] || ''
          if ((k === 'fecEmision' || k === 'fecTraslado') && val) val = fmtDate(val)
          return [k, val]
        }))
        const row = ws.addRow(rowData)
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isEven ? 'FFF0F4FA' : 'FFFFFFFF' } }
          cell.font = { size: 10 }
          cell.alignment = { vertical: 'middle' }
          cell.border = blackBorder
        })
        row.height = 16
      })
      const buf = await wb.xlsx.writeBuffer()
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `GRE-${fechaInicio}-${fechaFin}.xlsx`
      a.click()
      URL.revokeObjectURL(a.href)
      toast.success(`${detalles.length} GRE exportadas`)
    } catch {
      toast.error('Error al exportar Excel')
    } finally {
      setExportingExcel(false)
    }
  }

  async function consultar(pageNum = 0) {
    setLoading(true)
    setResultado(null)
    setPage(pageNum)
    try {
      const params = new URLSearchParams({
        fechaInicio, fechaFin, tipoGre,
        numRegistros: String(pageNum * 100),
      })
      const res = await fetch(`/api/sunat/gre?${params}`)
      const json = await res.json()
      setResultado(json)
      if (json.ok) toast.success(`${(json.data as any)?.paginacion?.totalRegistros ?? '?'} GRE encontradas`)
      else toast.error(json.error ?? `SUNAT status ${json.status}`)
    } catch {
      toast.error('Error al consultar SUNAT')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
    {/* XML modal */}
    <Dialog open={!!detalleGre} onOpenChange={(o) => { if (!o) setDetalleGre(null) }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Detalle GRE — {detalleGre?.serie}</DialogTitle>
        </DialogHeader>
        {detalleGre && (
          <div className="overflow-auto max-h-[60vh]">
            <table className="w-full text-sm">
              <tbody>
                {DETALLE_LABELS.map(([key, label]) => (
                  <tr key={key} className="border-b last:border-0">
                    <td className="py-2 pr-4 text-muted-foreground font-medium whitespace-nowrap w-40">{label}</td>
                    <td className="py-2 font-mono">{detalleGre[key] || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
    <div className="space-y-6">
      <PageHeader icon={FileText} title="SUNAT · GRE" description="Consulta de Guías de Remisión Electrónica emitidas" />

      {/* Token */}
      <Card className={tokenStatus && !tokenStatus.active && !tokenStatus.automatico ? 'border-destructive' : ''}>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Key className="h-5 w-5 text-primary" />
              <CardTitle className="text-base">Conexión con SUNAT</CardTitle>
            </div>
            <TokenBadge status={tokenStatus} />
          </div>
          <CardDescription>
            {tokenStatus?.automatico
              ? 'PayBox entra a SUNAT con las credenciales de la empresa y renueva el token solo. No hay que pegar nada.'
              : tokenStatus && 'Para que PayBox saque el token solo, carga en Netlify los datos que faltan y vuelve a desplegar.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {!!tokenStatus?.faltan?.length && (
            <ul className="space-y-1.5 text-sm">
              {DATOS_CONEXION.map(([variable, que]) => {
                const falta = tokenStatus.faltan!.includes(variable)
                return (
                  <li key={variable} className="flex flex-wrap items-center gap-x-2">
                    {falta ? <XCircle className="h-4 w-4 shrink-0 text-destructive" /> : <CheckCircle2 className="h-4 w-4 shrink-0 text-success-ink" />}
                    <code className="text-xs">{variable}</code>
                    <span className="text-muted-foreground">{que}</span>
                    <span className={falta ? 'font-medium text-destructive' : 'text-success-ink'}>{falta ? 'Falta' : 'Cargado'}</span>
                  </li>
                )
              })}
            </ul>
          )}
          {tokenStatus?.automatico && (
            <div className="space-y-2">
              <Button onClick={probarConexion} disabled={probando} size="sm" variant="outline">
                {probando ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Probando...</> : 'Probar conexión'}
              </Button>
              {prueba && (
                <ul className="space-y-1 text-sm" aria-live="polite">
                  {prueba.map((p) => (
                    <li key={p.paso} className="flex items-start gap-2">
                      {p.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-success-ink" /> : <XCircle className="h-4 w-4 mt-0.5 shrink-0 text-destructive" />}
                      <span>{p.paso}: {p.detalle}</span>
                    </li>
                  ))}
                </ul>
              )}
              {prueba && !probando && <p className="text-xs text-muted-foreground">Probado a las {horaPrueba}</p>}
            </div>
          )}
          {tokenStatus?.marcaClave && (
            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">Comprobar la clave de API</summary>
              <div className="space-y-2 pt-3">
                <Label htmlFor="sunat-clave">Pega el client_secret que sale en SOL</Label>
                <div className="flex flex-wrap gap-2">
                  <Input id="sunat-clave" type="password" autoComplete="off" value={clavePegada} className="max-w-sm"
                    onChange={(e) => { setClavePegada(e.target.value); setComparacion(null) }} />
                  <Button onClick={compararClave} disabled={!clavePegada.trim()} variant="outline" size="sm" className="h-9">Comparar</Button>
                </div>
                <p className="text-xs text-muted-foreground">Dice si es la misma que usa PayBox ahora. No se envía ni se guarda.</p>
                {comparacion !== null && (
                  <p role="status" className={`text-sm ${comparacion ? 'text-success-ink' : 'text-destructive'}`}>
                    {comparacion ? 'Es la misma clave que usa PayBox.' : 'No es la misma. Copia la de SOL a SUNAT_CLIENT_SECRET en Netlify y vuelve a desplegar.'}
                  </p>
                )}
              </div>
            </details>
          )}
          <details>
            <summary className="cursor-pointer text-sm text-muted-foreground">Pegar un token a mano</summary>
            <div className="space-y-2 pt-3">
              <p className="text-sm text-muted-foreground">
                En SUNAT SOL → Consulta GRE → DevTools (F12) → pestaña Network → click cualquier request → copia el valor del header <code className="text-xs bg-muted px-1 rounded">Authorization</code> (empieza con eyJ...).
              </p>
              <Label htmlFor="sunat-token">Token</Label>
              <Textarea
                id="sunat-token"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="eyJraWQiOiJh... (o Bearer eyJ...)"
                className="font-mono text-xs h-20 resize-none"
              />
              <Button onClick={saveToken} disabled={savingToken} size="sm">
                {savingToken ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Guardando...</> : 'Guardar token'}
              </Button>
            </div>
          </details>
        </CardContent>
      </Card>

      {/* Consulta */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Search className="h-5 w-5 text-primary" />
            <CardTitle className="text-base">Consulta GRE Masiva</CardTitle>
          </div>
          <CardDescription>Máximo 100 registros por página.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3 items-end">
            <div className="space-y-1">
              <Label>Tipo de GRE</Label>
              <select
                value={tipoGre}
                onChange={(e) => setTipoGre(e.target.value as typeof tipoGre)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="TRANSPORTISTA">GRE - Transportista</option>
                <option value="REMITENTE">GRE - Remitente</option>
                <option value="EVENTOS">GRE - Por Eventos</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label>Fecha inicio</Label>
              <Input type="date" value={fechaInicio} onChange={(e) => setFechaInicio(e.target.value)} className="w-40" />
            </div>
            <div className="space-y-1">
              <Label>Fecha fin</Label>
              <Input type="date" value={fechaFin} onChange={(e) => setFechaFin(e.target.value)} className="w-40" />
            </div>
            <Button onClick={() => consultar(0)} disabled={loading || !(tokenStatus?.active || tokenStatus?.automatico)} size="sm">
              {loading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Consultando...</> : <><Search className="h-4 w-4 mr-2" />Consultar</>}
            </Button>
          </div>

          {resultado && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  {rows.length > 0 ? `${rows.length} filas · total ${totalRegistros} · página ${page + 1}` : 'Sin resultados'}
                </span>
                <div className="flex items-center gap-2">
                  {rows.length > 0 && (
                    <Button variant="outline" size="sm" onClick={exportarExcel} disabled={exportingExcel || !!loadingDetalle}>
                      {exportingExcel ? <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />Exportando...</> : <><FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" />Exportar a Excel</>}
                    </Button>
                  )}
                  <Badge className={resultado.ok ? 'bg-success-soft text-success-ink border-success/30' : ''} variant={resultado.ok ? 'outline' : 'destructive'}>
                    HTTP {resultado.status}
                  </Badge>
                </div>
              </div>

              {rows.length > 0 ? (
                <>
                  <div className="overflow-auto rounded-md border">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-muted/60 border-b">
                          <th className="px-3 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">XML&nbsp;&nbsp;PDF&nbsp;&nbsp;DL</th>
                          {Object.keys(rows[0] as object)
                            .filter(k => !['docGrePorEvento'].includes(k))
                            .map(k => (
                              <th key={k} className="px-3 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">{k}</th>
                            ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, i) => {
                          const r = row as any
                          const key = `${r.numSerie}-${r.numCpe}`
                          return (
                          <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                            <td className="px-2 py-2">
                              <div className="flex items-center gap-1.5">
                                <button aria-label="Ver datos XML" onClick={() => verXML(r)} disabled={!!loadingDetalle} title="Ver datos XML" className="text-muted-foreground hover:text-primary transition-colors">
                                  {loadingDetalle === `xml-${key}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                                <button aria-label="Ver PDF" onClick={() => verPDF(r)} disabled={!!loadingDetalle} title="Ver PDF" className="text-muted-foreground hover:text-info-ink transition-colors">
                                  {loadingDetalle === `pdf-${key}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                                </button>
                                <button aria-label="Descargar PDF" onClick={() => descargarPDF(r)} disabled={!!loadingDetalle} title="Descargar PDF" className="text-muted-foreground hover:text-success-ink transition-colors">
                                  {loadingDetalle === `dl-${key}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                                </button>
                              </div>
                            </td>
                            {Object.entries(r)
                              .filter(([k]) => !['docGrePorEvento'].includes(k))
                              .map(([, v], j) => (
                                <td key={j} className="px-3 py-2 font-mono whitespace-nowrap">{v === false || v == null ? '—' : String(v)}</td>
                              ))}
                          </tr>
                        )})}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button aria-label="Página anterior" variant="outline" size="sm" onClick={() => consultar(page - 1)} disabled={page === 0 || loading}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="text-sm text-muted-foreground px-1">Página {page + 1} · offset {page * 100}</span>
                    <Button aria-label="Página siguiente" variant="outline" size="sm" onClick={() => consultar(page + 1)} disabled={rows.length < 100 || loading}>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </>
              ) : (
                <pre className="bg-muted rounded-md p-3 text-xs overflow-auto max-h-64 font-mono">
                  {JSON.stringify(resultado.data, null, 2)}
                </pre>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
    </>
  )
}

function TokenBadge({ status }: { status: TokenStatus | null }) {
  if (!status) return <Badge variant="outline">Cargando...</Badge>
  if (status.active)
    return <Badge className="bg-success-soft text-success-ink border-success/30"><CheckCircle2 className="h-3 w-3 mr-1" />{status.minutes_left} min restantes</Badge>
  if (status.automatico) return <Badge variant="outline">Automático</Badge>
  return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" />Expirado</Badge>
}
