import { describe, expect, it } from 'vitest'
import { separarVehiculo } from '@/lib/servicios/placa'

describe('separarVehiculo', () => {
  it('separa la placa de la marca y el modelo', () => {
    expect(separarVehiculo([1, 'Freightliner/M2112/AFQ733'])).toEqual({ placa: 'AFQ733', modelo: 'Freightliner M2112' })
  })
  it('conserva el nombre completo cuando no trae barras', () => {
    expect(separarVehiculo([1, 'AFQ-733'])).toEqual({ placa: 'AFQ-733', modelo: null })
  })
  it('sin vehículo devuelve null', () => {
    expect(separarVehiculo(false)).toBeNull()
    expect(separarVehiculo(undefined)).toBeNull()
    expect(separarVehiculo([1, ''])).toBeNull()
  })
})
