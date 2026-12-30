import type { Vehiculo } from '@/lib/servicios/placa'

function Placa({ label, vehiculo }: { label: string; vehiculo: Vehiculo | null }) {
  return (
    <div className="min-w-0 flex-1 sm:flex-none">
      <div className="overflow-hidden rounded-lg bg-white text-center text-[#1a2332] sm:min-w-44">
        <p className="bg-[#f5a623] px-3 py-0.5 text-2xs font-semibold">{label}</p>
        <p className={`px-3 py-2 ${vehiculo ? 'font-mono text-2xl font-bold leading-8 tracking-wide [overflow-wrap:anywhere] sm:text-3xl' : 'text-sm leading-8 text-[#5F6B6D]'}`}>
          {vehiculo?.placa ?? 'Sin asignar'}
        </p>
      </div>
      {vehiculo?.modelo && <p className="mt-1.5 text-center text-xs text-white/70 [overflow-wrap:anywhere]">{vehiculo.modelo}</p>}
    </div>
  )
}

/** Lo que se busca primero al abrir un servicio: qué es, con qué placas, cuándo y quién. */
export function CabeceraServicio({ codigo, cliente, tipo, etapa, etapaColor, camion, carreta, fecha, hora, conductor }: {
  codigo: string
  cliente: string
  tipo: string
  etapa: string
  etapaColor: string
  camion: Vehiculo | null
  carreta: Vehiculo | null
  fecha: string
  hora: string
  conductor: string
}) {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-[#1a2332] p-5 text-white sm:p-7">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(245,166,35,0.16),transparent)]" />
      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{codigo}</h1>
          <p className="mt-1 text-base text-white/90">{cliente}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {etapa && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 font-semibold text-[#1a2332]">
                <span className={`h-2 w-2 rounded-full ${etapaColor}`} aria-hidden />
                {etapa}
              </span>
            )}
            <span className="rounded-full bg-white/10 px-2.5 py-1">{tipo}</span>
          </div>
        </div>
        <div className="flex shrink-0 gap-3">
          <Placa label="Camión" vehiculo={camion} />
          <Placa label="Carreta" vehiculo={carreta} />
        </div>
      </div>
      <dl className="relative mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-white/15 pt-4 sm:flex sm:gap-x-12">
        {[['Fecha', fecha], ['Hora de cita', hora], ['Conductor', conductor]].map(([label, valor]) => (
          <div key={label} className="min-w-0 last:col-span-2">
            <dt className="text-xs text-white/70">{label}</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums">{valor}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
