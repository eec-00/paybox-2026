'use client'

import Image from 'next/image'
import Link from 'next/link'
import { ArrowLeft, Home, Truck } from 'lucide-react'

// Página 404 de toda la app. Misma estética que la franja principal de
// Ranking conductores: azul marino de marca y el dorado como único acento.
export default function NotFound() {
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#1a2332] px-6 py-16 text-white">
      <div aria-hidden className="pointer-events-none absolute -right-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-[radial-gradient(closest-side,rgba(245,166,35,0.14),transparent)]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 -left-40 h-[30rem] w-[30rem] rounded-full bg-[radial-gradient(closest-side,rgba(45,108,181,0.18),transparent)]" />

      <div className="relative w-full max-w-xl text-center">
        <div className="mx-auto mb-10 flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
          <Image src="/logo.png" alt="Eemerson SAC" width={36} height={36} className="object-contain" priority />
        </div>

        <p className="font-heading text-[7rem] font-semibold leading-none tracking-tight tabular-nums sm:text-[9rem]">
          4<span className="text-[#f5a623]">0</span>4
        </p>

        {/* La ruta: el camión se salió del camino */}
        <div className="relative mx-auto mt-8 h-12 max-w-sm" aria-hidden>
          <svg viewBox="0 0 320 48" className="absolute inset-0 h-full w-full" fill="none">
            <path d="M4 36 C 80 36, 110 36, 170 36 S 250 14, 300 10" stroke="rgba(255,255,255,0.22)" strokeWidth="2" strokeDasharray="6 8" strokeLinecap="round" />
            <circle cx="4" cy="36" r="4" fill="rgba(255,255,255,0.35)" />
            <circle cx="300" cy="10" r="5" fill="#f5a623" />
            <circle cx="300" cy="10" r="10" stroke="#f5a623" strokeOpacity="0.35" strokeWidth="2" />
          </svg>
          <span className="absolute left-[46%] top-[42%] flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 -rotate-6 items-center justify-center rounded-full bg-white text-[#1a2332] shadow-[0_6px_16px_rgba(0,0,0,0.3)] motion-safe:animate-[bounce_2.4s_ease-in-out_infinite]">
            <Truck className="h-4 w-4" />
          </span>
        </div>

        <h1 className="mt-8 font-heading text-2xl font-semibold sm:text-3xl">Esta ruta no existe</h1>
        <p className="mx-auto mt-3 max-w-md text-balance text-sm leading-relaxed text-white/70 sm:text-base">
          La página que buscas no está o cambió de lugar. Revisa el enlace o vuelve al inicio para seguir trabajando.
        </p>

        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href="/"
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#f5a623] px-6 text-sm font-semibold text-[#1a2332] shadow-[0_6px_20px_rgba(245,166,35,0.25)] transition-colors hover:bg-[#fdb44b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a2332]">
            <Home className="h-4 w-4" /> Ir al inicio
          </Link>
          <button type="button" onClick={() => window.history.back()}
            className="inline-flex h-11 items-center gap-2 rounded-xl px-6 text-sm font-medium text-white/80 ring-1 ring-white/20 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <ArrowLeft className="h-4 w-4" /> Volver atrás
          </button>
        </div>

        <p className="mt-14 text-xs text-white/40">PayBox · Eemerson SAC</p>
      </div>
    </main>
  )
}
