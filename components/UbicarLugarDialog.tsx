'use client'

import { useEffect, useState } from 'react'
import { Loader2, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { distanciaMetros, textoDistancia, type Zona } from '@/lib/servicios/marcas'

export interface PuntoAGuardar { nombre: string; lat: number; lng: number; actual: Zona | null }

const RADIOS = [300, 500, 1000, 2000, 5000]
const RADIO_INICIAL = 1000

interface Props {
  punto: PuntoAGuardar | null
  onClose: () => void
  onGuardado: (lugar: Zona) => void
}

/** Guarda el punto de una marca como la ubicación de un almacén. */
export function UbicarLugarDialog({ punto, onClose, onGuardado }: Props) {
  const [radio, setRadio] = useState(RADIO_INICIAL)
  const [guardando, setGuardando] = useState(false)
  useEffect(() => { setRadio(punto?.actual?.radio_metros ?? RADIO_INICIAL) }, [punto])

  const guardar = async () => {
    if (!punto) return
    setGuardando(true)
    try {
      const res = await fetch('/api/servicios/lugares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: punto.nombre, lat: punto.lat, lng: punto.lng, radio_metros: radio }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar la ubicación')
      onGuardado(data.lugar)
      toast.success(`Ubicación de ${punto.nombre} guardada`)
      onClose()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar la ubicación')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open={!!punto} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        {punto && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <MapPin className="h-4 w-4" />
                Ubicación de {punto.nombre}
              </DialogTitle>
              <DialogDescription>
                Este punto quedará como la ubicación del almacén en todos los servicios. Revisa en el mapa que la marca se haya hecho en el lugar correcto.
              </DialogDescription>
            </DialogHeader>
            <iframe
              title={`Mapa de ${punto.nombre}`}
              className="w-full h-56 border rounded-lg"
              src={`https://www.google.com/maps?q=${punto.lat},${punto.lng}&z=16&output=embed`}
            />
            {punto.actual && (
              <p className="text-xs text-muted-foreground">
                Ya tiene una ubicación guardada, a {textoDistancia(distanciaMetros(punto, punto.actual))} de este punto. Si continúas, se reemplaza.
              </p>
            )}
            <label className="space-y-1 text-xs text-muted-foreground">
              Avisar si una marca se hace a más de
              <select
                value={radio}
                onChange={(e) => setRadio(Number(e.target.value))}
                className="w-full h-9 text-sm border rounded-md px-2 bg-background text-foreground"
              >
                {[...new Set([...RADIOS, radio])].sort((a, b) => a - b).map((r) => (
                  <option key={r} value={r}>{textoDistancia(r)}</option>
                ))}
              </select>
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={guardando}>Cancelar</Button>
              <Button onClick={guardar} disabled={guardando} className="gap-1.5">
                {guardando && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Guardar ubicación
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
