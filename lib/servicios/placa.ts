// Odoo nombra los vehículos "Marca/Modelo/PLACA" (ej. "Freightliner/M2112/AFQ733").

export interface Vehiculo { placa: string; modelo: string | null }

/** Separa la placa de la marca y el modelo. null si no hay vehículo asignado. */
export function separarVehiculo(ref: [number, string] | false | null | undefined): Vehiculo | null {
  const partes = (ref ? ref[1] ?? '' : '').split('/').map((p) => p.trim()).filter(Boolean)
  const placa = partes.pop()
  return placa ? { placa, modelo: partes.join(' ') || null } : null
}
