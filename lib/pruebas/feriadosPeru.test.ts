import { describe, expect, it } from 'vitest'
import { esDomingo, feriadoPeru, feriadosDelAnio } from './feriadosPeru'

describe('feriadosPeru', () => {
  it('16 feriados nacionales por año', () => {
    expect(feriadosDelAnio(2026).size).toBe(16)
    expect(feriadosDelAnio(2027).size).toBe(16)
  })

  it('fijos', () => {
    expect(feriadoPeru('2026-12-08')).toBe('Inmaculada Concepción')
    expect(feriadoPeru('2026-07-28')).toBe('Fiestas Patrias')
    expect(feriadoPeru('2026-06-07')).toMatch(/Arica/)
    expect(feriadoPeru('2026-12-09')).toMatch(/Ayacucho/)
    expect(feriadoPeru('2026-07-23')).toMatch(/Fuerza Aérea/)
  })

  it('Semana Santa según la Pascua', () => {
    // Pascua 2026: 5 de abril · 2027: 28 de marzo
    expect(feriadoPeru('2026-04-02')).toBe('Jueves Santo')
    expect(feriadoPeru('2026-04-03')).toBe('Viernes Santo')
    expect(feriadoPeru('2027-03-25')).toBe('Jueves Santo')
    expect(feriadoPeru('2027-03-26')).toBe('Viernes Santo')
  })

  it('día normal y entradas vacías', () => {
    expect(feriadoPeru('2026-12-10')).toBeNull()
    expect(feriadoPeru(false)).toBeNull()
    expect(feriadoPeru(null)).toBeNull()
  })

  it('domingo', () => {
    expect(esDomingo('2026-12-06')).toBe(true)
    expect(esDomingo('2026-12-07')).toBe(false)
  })
})
