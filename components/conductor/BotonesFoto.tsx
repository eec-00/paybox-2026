'use client'

import { Camera, ImageIcon } from 'lucide-react'

/**
 * Dos casillas para agregar fotos: "Cámara" abre la cámara directo y
 * "Galería" deja elegir una foto ya tomada. Antes solo existía la de cámara
 * (capture="environment"), que en muchos celulares no deja entrar a la galería.
 */
export function BotonesFoto({ onChange, multiple = false, className = '', tono = 'ambar' }: {
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  multiple?: boolean
  className?: string
  tono?: 'ambar' | 'gris'
}) {
  const estilo = tono === 'ambar'
    ? { caja: 'border-2 border-[#f5a623]/40 hover:border-[#f5a623]', texto: 'text-[#f5a623]/70' }
    : { caja: 'border border-gray-300 hover:border-gray-400', texto: 'text-gray-400' }
  const caja = `w-16 h-16 rounded-lg border-dashed flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${estilo.caja} ${className}`
  return (
    <>
      <label className={caja}>
        <Camera className={`h-4 w-4 ${estilo.texto}`} />
        <span className={`text-[9px] font-medium ${estilo.texto}`}>Cámara</span>
        <input type="file" accept="image/*" capture="environment" className="hidden" onChange={onChange} />
      </label>
      <label className={caja}>
        <ImageIcon className={`h-4 w-4 ${estilo.texto}`} />
        <span className={`text-[9px] font-medium ${estilo.texto}`}>Galería</span>
        <input type="file" accept="image/*" multiple={multiple} className="hidden" onChange={onChange} />
      </label>
    </>
  )
}
