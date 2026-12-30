const STAGE_DOT_COLORS: Record<string, string> = {
  'nueva solicitud': 'bg-info',
  'pre-operativo': 'bg-warning',
  'en ruta': 'bg-warning',
  'en cliente': 'bg-success',
  'cargando': 'bg-yellow-400',
  'finalizó carga': 'bg-cyan-500',
  'finalizo carga': 'bg-cyan-500',
  'servicio finalizado': 'bg-emerald-700',
  'facturación': 'bg-indigo-500',
  'facturacion': 'bg-indigo-500',
  'cerrado': 'bg-gray-400',
}

export function stageDotColor(name: string): string {
  const key = name.toLowerCase().trim()
  for (const [k, v] of Object.entries(STAGE_DOT_COLORS)) {
    if (key.includes(k)) return v
  }
  if (key.includes('pendiente') || key.includes('cierre') || key.includes('devolu')) {
    return 'bg-purple-500'
  }
  return 'bg-gray-400'
}
