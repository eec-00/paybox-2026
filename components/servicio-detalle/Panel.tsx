import type { ElementType, ReactNode } from 'react'

/** Tarjeta con título, común a todas las secciones del detalle. */
export function Panel({ titulo, icon: Icon, extra, children }: {
  titulo: string
  icon: ElementType
  /** Dato corto a la derecha del título */
  extra?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="rounded-xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
          {titulo}
        </h2>
        {extra && <span className="text-xs text-muted-foreground">{extra}</span>}
      </div>
      {children}
    </section>
  )
}

/** Etiqueta y valor. El valor nunca se corta: baja a otra línea si no entra. */
export function Dato({ label, valor, href }: { label: string; valor: string | false | null | undefined; href?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium [overflow-wrap:anywhere]">
        {!valor ? <span className="font-normal text-muted-foreground">Sin registrar</span>
          : href ? <a href={href} className="underline decoration-secondary decoration-2 underline-offset-4 hover:decoration-primary">{valor}</a>
          : valor}
      </dd>
    </div>
  )
}
