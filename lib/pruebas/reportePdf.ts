// ============================================================================
// PDFs del reporte semanal de pagos (Pruebas > Pagos conductores →
// «Descargar PDFs»): uno por conductor con su resumen de pagos, adicionales y
// estadísticas de la semana, más un resumen general, todos dentro de un ZIP.
// Se genera en el navegador con jsPDF + jspdf-autotable + JSZip.
// ============================================================================

import { jsPDF } from 'jspdf'
import autoTable, { type UserOptions } from 'jspdf-autotable'
import JSZip from 'jszip'
import { META_BONO, nombreArchivo, type ReporteConductor } from './reporteSemanal'

type RGB = [number, number, number]
const NAVY: RGB = [26, 35, 50]
const NARANJA: RGB = [245, 166, 35]
const AZUL: RGB = [2, 132, 199]
const AZUL_SUAVE: RGB = [224, 242, 254]
const AMBAR: RGB = [217, 119, 6]
const AMBAR_SUAVE: RGB = [254, 243, 199]
const GRIS: RGB = [107, 114, 128]
const GRIS_LINEA: RGB = [229, 231, 235]
const ROJO: RGB = [185, 28, 28]
const VERDE: RGB = [5, 150, 105]

const MARGEN = 14
const ANCHO = 210

/** Las fuentes estándar del PDF solo traen Latin-1: se reemplaza lo demás */
function txt(s: string | null | undefined): string {
  return (s ?? '')
    .replace(/→/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
}

function soles(n: number): string {
  return `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fecha(f: string | null): string {
  if (!f) return 'Semana'
  const [y, m, d] = f.split('-')
  return `${d}/${m}/${y}`
}

function fechaCorta(f: string | null): string {
  if (!f) return 'Semana'
  const [, m, d] = f.split('-')
  return `${d}/${m}`
}

function hora(min: number | null): string {
  if (min === null) return '-'
  const m = ((min % 1440) + 1440) % 1440
  const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  return min >= 1440 ? `${t} (+1d)` : t
}

function duracion(min: number | null): string {
  if (min === null) return '-'
  const h = Math.floor(min / 60)
  const m = min % 60
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`
}

const ESTADO: Record<string, string> = { simulado: 'Calculado', requiere_revision: 'En revisión', pagado: 'Ya pagado' }

function finalY(doc: jsPDF): number {
  return (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? MARGEN
}

/** Salta de página si lo que viene no entra */
function asegurar(doc: jsPDF, y: number, alto: number): number {
  if (y + alto > 297 - 18) { doc.addPage(); return MARGEN + 4 }
  return y
}

function tituloSeccion(doc: jsPDF, y: number, titulo: string, color: RGB, derecha?: string): number {
  y = asegurar(doc, y, 18)
  doc.setFillColor(...color)
  doc.rect(MARGEN, y, 1.6, 6, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(...NAVY)
  doc.text(txt(titulo), MARGEN + 4, y + 4.6)
  if (derecha) {
    doc.setTextColor(...color)
    doc.text(txt(derecha), ANCHO - MARGEN, y + 4.6, { align: 'right' })
  }
  return y + 9
}

function caja(doc: jsPDF, x: number, y: number, w: number, h: number, etiqueta: string, valor: string, opts: { fondo?: RGB; color?: RGB; borde?: RGB } = {}) {
  doc.setFillColor(...(opts.fondo ?? [249, 250, 251]))
  doc.setDrawColor(...(opts.borde ?? GRIS_LINEA))
  doc.setLineWidth(0.3)
  doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD')
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  doc.setTextColor(...GRIS)
  doc.text(txt(etiqueta).toUpperCase(), x + 3, y + 4.8)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(h > 14 ? 13 : 10)
  doc.setTextColor(...(opts.color ?? NAVY))
  doc.text(txt(valor), x + 3, y + h - 3.2)
}

function encabezado(doc: jsPDF, titulo: string, subtitulo: string, rango: { start: string; end: string }, logo: string | null) {
  doc.setFillColor(...NAVY)
  doc.rect(0, 0, ANCHO, 30, 'F')
  doc.setFillColor(...NARANJA)
  doc.rect(0, 30, ANCHO, 1.2, 'F')
  let x = MARGEN
  if (logo) {
    try { doc.addImage(logo, 'PNG', MARGEN, 6.5, 17, 17); x = MARGEN + 21 } catch { /* sin logo */ }
  }
  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(...NARANJA)
  doc.text('EEMERSON S.A.C. · PAYBOX', x, 10.5)
  doc.setTextColor(255, 255, 255)
  doc.setFontSize(15)
  doc.text(txt(titulo), x, 18)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(203, 213, 225)
  doc.text(txt(subtitulo), x, 24)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(203, 213, 225)
  doc.text('SEMANA DE PAGO', ANCHO - MARGEN, 12, { align: 'right' })
  doc.setFontSize(10)
  doc.setTextColor(255, 255, 255)
  doc.text(`Sáb ${fecha(rango.start)} - Vie ${fecha(rango.end)}`, ANCHO - MARGEN, 18, { align: 'right' })
}

function pies(doc: jsPDF, generado: string) {
  const paginas = doc.getNumberOfPages()
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i)
    doc.setDrawColor(...GRIS_LINEA)
    doc.setLineWidth(0.3)
    doc.line(MARGEN, 285, ANCHO - MARGEN, 285)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    doc.setTextColor(...GRIS)
    doc.text(txt(`Cálculo de Paybox según lo marcado en la app · sujeto a confirmación de Operaciones · generado el ${generado}`), MARGEN, 289.5)
    doc.text(`Página ${i} de ${paginas}`, ANCHO - MARGEN, 289.5, { align: 'right' })
  }
}

const TABLA_BASE: Partial<UserOptions> = {
  theme: 'grid',
  rowPageBreak: 'avoid',
  showFoot: 'lastPage',
  margin: { left: MARGEN, right: MARGEN, top: MARGEN + 4, bottom: 18 },
  styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 1.6, textColor: NAVY, lineColor: GRIS_LINEA, lineWidth: 0.2, overflow: 'linebreak' },
  headStyles: { fontStyle: 'bold', fontSize: 7.5, textColor: [255, 255, 255] },
}

/** PDF de un conductor (bytes) */
export function pdfConductor(r: ReporteConductor, opts: { logo: string | null; generado: string }): ArrayBuffer {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  encabezado(doc, 'Resumen semanal de pagos', r.conductor, r.rango, opts.logo)

  // Totales
  let y = 37
  const w4 = (ANCHO - 2 * MARGEN - 9) / 4
  caja(doc, MARGEN, y, w4, 17, 'Pago por servicios', soles(r.totalServicios), { fondo: AZUL_SUAVE, color: AZUL, borde: [125, 211, 252] })
  caja(doc, MARGEN + (w4 + 3), y, w4, 17, 'Adicionales', soles(r.totalAdicionales), { fondo: AMBAR_SUAVE, color: AMBAR, borde: [252, 211, 77] })
  caja(doc, MARGEN + 2 * (w4 + 3), y, w4, 17, 'Total de la semana', soles(r.total), { fondo: NAVY, color: [255, 255, 255], borde: NAVY })
  caja(doc, MARGEN + 3 * (w4 + 3), y, w4, 17, 'Líneas en revisión', String(r.enRevision), r.enRevision ? { fondo: [254, 242, 242], color: ROJO, borde: [252, 165, 165] } : {})
  if (r.enRevision) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    doc.setTextColor(...ROJO)
    doc.text('Lo que está en revisión todavía no se suma al total.', MARGEN, y + 21.5)
    y += 3
  }
  y += 23

  // Estadísticas
  const st = r.stats
  y = tituloSeccion(doc, y, 'Así fue tu semana', NARANJA)
  const w6 = (ANCHO - 2 * MARGEN - 10) / 6
  const kpis: [string, string][] = [
    ['Asignados', String(st.asignados)],
    ['Finalizados', String(st.finalizados)],
    ['Pendientes', String(st.pendientes)],
    ['Días trabajados', `${st.diasTrabajados} de 7`],
    ['Devol. de otros', String(st.devolucionesOtros)],
    ['Bono', `${st.completosBono}/${META_BONO}`],
  ]
  kpis.forEach(([k, v], i) => caja(doc, MARGEN + i * (w6 + 2), y, w6, 13, k, v))
  y += 15
  // Barra del bono
  doc.setFillColor(...GRIS_LINEA)
  doc.roundedRect(MARGEN, y, ANCHO - 2 * MARGEN, 2.2, 1.1, 1.1, 'F')
  doc.setFillColor(...VERDE)
  const avance = (ANCHO - 2 * MARGEN) * (st.completosBono / META_BONO)
  if (avance > 0) doc.roundedRect(MARGEN, y, avance, 2.2, 1.1, 1.1, 'F')
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  doc.setTextColor(...GRIS)
  doc.text(txt(st.completosBono >= META_BONO
    ? 'Bono de 8 servicios completos logrado.'
    : `Bono: ${st.completosBono} de ${META_BONO} servicios completos (con devolución del vacío incluida).`), MARGEN, y + 5.6)
  y += 9

  const w3 = (ANCHO - 2 * MARGEN - 6) / 3
  caja(doc, MARGEN, y, w3, 12, 'Salida promedio de cochera', hora(st.salidaPromedio))
  caja(doc, MARGEN + w3 + 3, y, w3, 12, 'Fin promedio de la jornada', hora(st.finPromedio))
  caja(doc, MARGEN + 2 * (w3 + 3), y, w3, 12, 'Jornada promedio', duracion(st.jornadaPromedio))
  y += 14
  if (st.jornadaMax) {
    doc.setFontSize(7)
    doc.setTextColor(...GRIS)
    doc.text(txt(`Jornada más larga: ${duracion(st.jornadaMax.min)} (${st.jornadaMax.servicio}). Horas según los hitos marcados en la app.`), MARGEN, y + 1.5)
    y += 5
  }

  // Semana día por día
  autoTable(doc, {
    ...TABLA_BASE,
    startY: y + 1,
    head: [['Día', 'Servicios', 'Pago por servicios', 'Adicionales', 'Total del día']],
    headStyles: { ...TABLA_BASE.headStyles, fillColor: NAVY },
    body: [
      ...st.dias.map(d => [
        txt(`${d.nombre} ${fechaCorta(d.fecha)}${d.especial ? ` · ${d.especial}` : ''}`),
        d.servicios ? String(d.servicios) : '-',
        d.base ? soles(d.base) : '-',
        d.adicionales ? soles(d.adicionales) : '-',
        d.base + d.adicionales ? soles(d.base + d.adicionales) : '-',
      ]),
      ...(st.adicionalesSemana ? [['De toda la semana (máquina, bono, etc.)', '', '-', soles(st.adicionalesSemana), soles(st.adicionalesSemana)]] : []),
    ],
    foot: [['Total', String(st.asignados), soles(r.totalServicios), soles(r.totalAdicionales), soles(r.total)]],
    footStyles: { fillColor: [241, 245, 249], textColor: NAVY, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'center', cellWidth: 20 }, 2: { halign: 'right', cellWidth: 32 }, 3: { halign: 'right', cellWidth: 28 }, 4: { halign: 'right', cellWidth: 28 } },
    didParseCell: h => {
      if (h.section !== 'body') return
      const d = st.dias[h.row.index]
      if (d?.especial) h.cell.styles.fillColor = [255, 241, 242]
      if (d && !d.servicios && !d.base && !d.adicionales) h.cell.styles.textColor = [156, 163, 175]
    },
  })
  y = finalY(doc) + 6

  // Mix de servicios: tipo, zona y clientes lado a lado
  const mixAlto = 12 + 5 * Math.min(Math.max(st.porTipo.length, st.porZona.length, Math.min(st.clientes.length, 6)), 6)
  y = asegurar(doc, y, mixAlto + 10)
  y = tituloSeccion(doc, y, 'Tus servicios por tipo, zona y cliente', NARANJA)
  const anchoMix = (ANCHO - 2 * MARGEN - 6) / 3
  const mix: [string, [string, number][]][] = [
    ['Tipo de servicio', st.porTipo],
    ['Zona', st.porZona],
    ['Clientes', st.clientes.slice(0, 6)],
  ]
  let yMix = y
  mix.forEach(([titulo, filas], i) => {
    autoTable(doc, {
      ...TABLA_BASE,
      startY: y,
      margin: { ...(TABLA_BASE.margin as object), left: MARGEN + i * (anchoMix + 3), right: ANCHO - MARGEN - (i + 1) * anchoMix - i * 3 },
      tableWidth: anchoMix,
      head: [[titulo, 'Cant.']],
      headStyles: { ...TABLA_BASE.headStyles, fillColor: [71, 85, 105] },
      body: filas.length ? filas.map(([k, n]) => [txt(k), String(n)]) : [['Sin servicios', '-']],
      columnStyles: { 1: { halign: 'center', cellWidth: 12 } },
      styles: { ...TABLA_BASE.styles, fontSize: 7 },
    })
    yMix = Math.max(yMix, finalY(doc))
  })
  if (st.clientes.length > 6) {
    doc.setFontSize(6.5)
    doc.setTextColor(...GRIS)
    doc.text(`y ${st.clientes.length - 6} cliente(s) más`, MARGEN + 2 * (anchoMix + 3), yMix + 3.5)
    yMix += 3
  }
  y = yMix + 7

  // Pago por servicios
  y = tituloSeccion(doc, y, 'Pago por servicios (tarifa base)', AZUL, soles(r.totalServicios))
  autoTable(doc, {
    ...TABLA_BASE,
    startY: y,
    head: [['Fecha', 'Servicio', 'Contenedor', 'Cliente · destino', 'Tipo · zona', 'Monto']],
    headStyles: { ...TABLA_BASE.headStyles, fillColor: AZUL },
    body: r.servicios.length
      ? r.servicios.map(l => [
        fechaCorta(l.fecha),
        txt(`${l.servicio}${l.retorno ? '\n(devolución)' : ''}`),
        txt(l.contenedor ?? '-'),
        txt([l.cliente, l.destino].filter(Boolean).join(' · ') || '-') + (l.nota ? `\n${txt(l.nota)}` : ''),
        txt(l.tipo),
        l.monto === null ? 'En revisión' : soles(l.monto),
      ])
      : [[{ content: 'Sin servicios finalizados en la semana', colSpan: 6, styles: { halign: 'center', textColor: GRIS } }]],
    foot: r.servicios.length ? [[{ content: 'Subtotal pago por servicios', colSpan: 5 }, soles(r.totalServicios)]] : undefined,
    footStyles: { fillColor: AZUL_SUAVE, textColor: NAVY, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 13 }, 1: { cellWidth: 20, fontStyle: 'bold' }, 2: { cellWidth: 26 }, 4: { cellWidth: 38 }, 5: { halign: 'right', cellWidth: 22 } },
    didParseCell: h => {
      if (h.section !== 'body' || h.column.index !== 5) return
      if (h.cell.raw === 'En revisión') { h.cell.styles.textColor = ROJO; h.cell.styles.fontStyle = 'bold' }
    },
  })
  y = finalY(doc) + 7

  // Adicionales
  y = tituloSeccion(doc, y, 'Adicionales', AMBAR, soles(r.totalAdicionales))
  autoTable(doc, {
    ...TABLA_BASE,
    startY: y,
    head: [['Fecha', 'Concepto', 'Servicio', 'Detalle', 'Estado', 'Monto']],
    headStyles: { ...TABLA_BASE.headStyles, fillColor: AMBAR },
    body: r.adicionales.length
      ? r.adicionales.map(a => [
        fechaCorta(a.fecha),
        txt(a.titulo),
        txt(a.servicio ?? '-'),
        txt(a.detalle) + (a.motivo ? `\n${txt(a.motivo)}` : ''),
        txt(ESTADO[a.estado] ?? a.estado),
        a.monto === null ? '-' : soles(a.monto),
      ])
      : [[{ content: 'Sin adicionales en la semana', colSpan: 6, styles: { halign: 'center', textColor: GRIS } }]],
    foot: r.adicionales.length ? [[{ content: 'Subtotal adicionales (sin lo que está en revisión ni lo ya pagado)', colSpan: 5 }, soles(r.totalAdicionales)]] : undefined,
    footStyles: { fillColor: AMBAR_SUAVE, textColor: NAVY, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 13 }, 1: { cellWidth: 32, fontStyle: 'bold' }, 2: { cellWidth: 18 }, 4: { cellWidth: 19 }, 5: { halign: 'right', cellWidth: 22 } },
    didParseCell: h => {
      if (h.section !== 'body') return
      const a = r.adicionales[h.row.index]
      if (!a) return
      if (a.estado === 'requiere_revision' && (h.column.index === 4 || h.column.index === 5)) { h.cell.styles.textColor = ROJO; h.cell.styles.fontStyle = 'bold' }
      if (a.estado === 'pagado') h.cell.styles.textColor = [156, 163, 175]
    },
  })

  pies(doc, opts.generado)
  return doc.output('arraybuffer')
}

/** PDF con todos los conductores de la semana (una fila por conductor) */
export function pdfResumenGeneral(reportes: ReporteConductor[], rango: { start: string; end: string }, opts: { logo: string | null; generado: string }): ArrayBuffer {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  encabezado(doc, 'Resumen general de pagos', `${reportes.length} conductores`, rango, opts.logo)
  const tot = (f: (r: ReporteConductor) => number) => reportes.reduce((t, r) => t + f(r), 0)
  let y = 37
  const w4 = (ANCHO - 2 * MARGEN - 9) / 4
  caja(doc, MARGEN, y, w4, 17, 'Pago por servicios', soles(tot(r => r.totalServicios)), { fondo: AZUL_SUAVE, color: AZUL, borde: [125, 211, 252] })
  caja(doc, MARGEN + (w4 + 3), y, w4, 17, 'Adicionales', soles(tot(r => r.totalAdicionales)), { fondo: AMBAR_SUAVE, color: AMBAR, borde: [252, 211, 77] })
  caja(doc, MARGEN + 2 * (w4 + 3), y, w4, 17, 'Total de la semana', soles(tot(r => r.total)), { fondo: NAVY, color: [255, 255, 255], borde: NAVY })
  caja(doc, MARGEN + 3 * (w4 + 3), y, w4, 17, 'Líneas en revisión', String(tot(r => r.enRevision)))
  y += 24
  autoTable(doc, {
    ...TABLA_BASE,
    startY: y,
    head: [['Conductor', 'Asignados', 'Finaliz.', 'Bono', 'Servicios', 'Adicionales', 'Total', 'Revisión']],
    headStyles: { ...TABLA_BASE.headStyles, fillColor: NAVY },
    body: reportes.map(r => [
      txt(r.conductor), String(r.stats.asignados), String(r.stats.finalizados), `${r.stats.completosBono}/${META_BONO}`,
      soles(r.totalServicios), soles(r.totalAdicionales), soles(r.total), r.enRevision ? String(r.enRevision) : '-',
    ]),
    foot: [['Total', String(tot(r => r.stats.asignados)), String(tot(r => r.stats.finalizados)), '',
      soles(tot(r => r.totalServicios)), soles(tot(r => r.totalAdicionales)), soles(tot(r => r.total)), String(tot(r => r.enRevision))]],
    footStyles: { fillColor: [241, 245, 249], textColor: NAVY, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' }, 2: { halign: 'center' }, 3: { halign: 'center' },
      4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' }, 7: { halign: 'center' },
    },
    didParseCell: h => {
      if (h.section === 'body' && h.column.index === 7 && h.cell.raw !== '-') { h.cell.styles.textColor = ROJO; h.cell.styles.fontStyle = 'bold' }
    },
  })
  pies(doc, opts.generado)
  return doc.output('arraybuffer')
}

async function cargarLogo(): Promise<string | null> {
  try {
    const res = await fetch('/icon-192.png')
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string>((ok, mal) => {
      const lector = new FileReader()
      lector.onload = () => ok(String(lector.result))
      lector.onerror = mal
      lector.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/** ZIP con el resumen general y un PDF por conductor */
export async function zipReportes(reportes: ReporteConductor[], rango: { start: string; end: string }): Promise<Blob> {
  const logo = await cargarLogo()
  const generado = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' })
  const zip = new JSZip()
  zip.file(`00_Resumen_general_${rango.start}.pdf`, pdfResumenGeneral(reportes, rango, { logo, generado }))
  const usados = new Set<string>()
  for (const r of reportes) {
    let nombre = nombreArchivo(r.conductor)
    if (usados.has(nombre)) nombre = `${nombre}_${r.conductorId}`
    usados.add(nombre)
    zip.file(`${nombre}_${rango.start}.pdf`, pdfConductor(r, { logo, generado }))
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
}
