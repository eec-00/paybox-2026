import { describe, expect, it } from 'vitest'
import { calcularAdicionales, integralidad, totalAdicionales, type Adicional } from './adicionalesConductores'
import { VIGENCIA_REGLAS_NOV } from './pagosConductores'
import type { AsistenciaPago, DevolucionPago, GastoPago, ServicioPago } from './pagosConductores'

const H = (h: number, m = 0) => h * 60 + m

const IMPORT_KEYS = ['inicio_ruta', 'salida_almacen_retiro', 'ingreso_cliente', 'inicio_descarga', 'fin_descarga', 'salida_cliente',
  'llegada_devolucion', 'ingreso_devolucion', 'contenedor_devuelto', 'servicio_finalizado']
const DESPACHO_KEYS = ['inicio_ruta', 'salida_origen', 'llegada_destino', 'ingreso_destino', 'fin_descarga', 'salida_destino', 'servicio_finalizado']

let id = 0
function servicio(over: Partial<ServicioPago> & { horas?: Record<string, number | null> } = {}): ServicioPago {
  const { horas = {}, ...rest } = over
  const flujo = rest.flujo ?? 'importacion'
  const keys = flujo === 'despacho' ? DESPACHO_KEYS : IMPORT_KEYS
  id++
  return {
    id, name: `S0${String(1000 + id)} - Servicio`, fecha: '2026-11-10', etapa: 'Servicio Finalizado', cliente: 'CLIENTE',
    clienteId: 1, conductorId: 1, conductor: 'A', placa: null, horaCita: null, flujo, devolucionOtroConductor: false,
    atributos: { tipoServicio: flujo === 'despacho' ? 'Despacho' : 'Importación', modalidad: 'Contenedor 40', tipoCarga: 'General', zona: 'Zona 3' },
    horarios: { inicio: null, fin: null, devolucion: null, linea: keys.map(key => ({ key, label: key, min: horas[key] ?? null, real: true })) },
    ...rest,
  }
}

const completo = (extra: Record<string, number | null> = {}) => ({
  inicio_ruta: H(6), ingreso_cliente: H(9), inicio_descarga: H(10), fin_descarga: H(12), salida_cliente: H(12, 30),
  llegada_devolucion: H(14), ingreso_devolucion: H(14, 20), contenedor_devuelto: H(15), ...extra,
})

function calc(servicios: ServicioPago[], o: { devoluciones?: DevolucionPago[]; asistencias?: AsistenciaPago[]; gastos?: GastoPago[]; conductorId?: number } = {}) {
  return calcularAdicionales({
    servicios, devoluciones: o.devoluciones ?? [], todos: servicios, conductorId: o.conductorId ?? 1,
    asistencias: o.asistencias ?? [], gastos: o.gastos ?? [],
  })
}
const de = (lista: Adicional[], c: Adicional['concepto']) => lista.filter(a => a.concepto === c)

describe('01 · Cena', () => {
  it('I08 después de las 19:00 → S/20 simulado', () => {
    const [c] = de(calc([servicio({ horas: completo({ fin_descarga: H(19, 30) }) })]), 'cena')
    expect(c).toMatchObject({ estado: 'simulado', monto: 20, hitos: ['I08'] })
  })

  it('I08 antes de las 19:00 pero siguió trabajando → revisión', () => {
    const [c] = de(calc([servicio({ horas: completo({ fin_descarga: H(18), contenedor_devuelto: H(20) }) })]), 'cena')
    expect(c).toMatchObject({ estado: 'requiere_revision', monto: null })
  })

  it('todo antes de las 19:00 → no hay cena', () => {
    expect(de(calc([servicio({ horas: completo() })]), 'cena')).toHaveLength(0)
  })

  it('el cierre administrativo tarde no activa la cena', () => {
    expect(de(calc([servicio({ horas: completo({ servicio_finalizado: H(23) }) })]), 'cena')).toHaveLength(0)
  })

  it('despacho usa D10', () => {
    const [c] = de(calc([servicio({ flujo: 'despacho', horas: { fin_descarga: H(20) } })]), 'cena')
    expect(c).toMatchObject({ estado: 'simulado', hitos: ['D10'] })
  })

  it('segunda cena del mismo día queda en revisión', () => {
    const lista = de(calc([servicio({ horas: completo({ fin_descarga: H(20) }) }), servicio({ horas: completo({ fin_descarga: H(21) }) })]), 'cena')
    expect(lista.map(c => c.estado)).toEqual(['simulado', 'requiere_revision'])
  })
})

describe('02 · ADHT (regla de Margiory, confirmada 12/11)', () => {
  const tarde = { llegada_devolucion: H(18), ingreso_devolucion: H(18, 40), contenedor_devuelto: H(19, 30) }

  it('I10 antes de las 17:00 → no hay ADHT', () => {
    expect(de(calc([servicio({ horas: completo() })]), 'adht')).toHaveLength(0)
  })

  it('I10 ≥ 17:00 sin hora de cita → revisión, pide la cita', () => {
    const [a] = de(calc([servicio({ horas: completo(tarde) })]), 'adht')
    expect(a).toMatchObject({ estado: 'requiere_revision', monto: null })
    expect(a.motivo).toMatch(/cita de devolución/)
  })

  it('devolución con otro conductor → no es SSEE, no hay ADHT', () => {
    expect(de(calc([servicio({ citaDevolucion: H(18, 30), devolucionOtroConductor: true, horas: completo(tarde) })]), 'adht')).toHaveLength(0)
  })

  it('cita SSEE 18:30 e ingreso 18:40 → S/30', () => {
    const [a] = de(calc([servicio({ citaDevolucion: H(18, 30), horas: completo(tarde) })]), 'adht')
    expect(a).toMatchObject({ estado: 'simulado', monto: 30 })
  })

  it('ingresó antes de la cita → no corresponde (lo cubre la máquina)', () => {
    const horas = completo({ ...tarde, ingreso_devolucion: H(18) })
    expect(de(calc([servicio({ citaDevolucion: H(18, 30), horas })]), 'adht')).toHaveLength(0)
  })

  it('cita antes de las 17:00 → no corresponde', () => {
    expect(de(calc([servicio({ citaDevolucion: H(16), horas: completo(tarde) })]), 'adht')).toHaveLength(0)
  })

  it('Crosland: el ADHT reemplaza a la cena', () => {
    const lista = calc([servicio({ cliente: 'CROSLAND MOTOS', clienteId: 308, citaDevolucion: H(18, 30),
      horas: completo({ ...tarde, fin_descarga: H(17), salida_cliente: H(17, 20) }) })])
    expect(lista.filter(a => a.estado === 'simulado' && a.concepto !== 'maquina').map(a => [a.concepto, a.monto])).toEqual([['adht', 30]])
  })
})

describe('03/04/05 · Crosland', () => {
  const crosland = (horas: Record<string, number | null>, over: Partial<ServicioPago> = {}) =>
    servicio({ cliente: 'CROSLAND MOTOS', clienteId: 308, horas: completo(horas), ...over })

  it('decide I09: descarga antes de las 22:00 pero salida 22:15 → S/30', () => {
    const [n] = de(calc([crosland({ fin_descarga: H(21, 40), salida_cliente: H(22, 15) })]), 'crosland_nocturno')
    expect(n).toMatchObject({ estado: 'simulado', monto: 30, hitos: ['I06', 'I09'] })
  })

  it('I09 antes de las 22:00 → no hay nocturno aunque I08 sea tarde', () => {
    expect(de(calc([crosland({ fin_descarga: H(21, 50), salida_cliente: H(21, 58) })]), 'crosland_nocturno')).toHaveLength(0)
  })

  it('caso Margiory: I07 21:50, I08 00:30, I09 00:45 → S/50 que sustituye S/30', () => {
    const lista = calc([crosland({ inicio_descarga: H(21, 50), fin_descarga: H(24, 30), salida_cliente: H(24, 45) })])
    expect(de(lista, 'crosland_medianoche')[0]).toMatchObject({ estado: 'simulado', monto: 50 })
    expect(de(lista, 'crosland_nocturno')).toHaveLength(0)
    expect(de(lista, 'cena')[0]).toMatchObject({ monto: 20 })
  })

  it('Rosario 12/11: I08 21:30 → I12 23:20, la devolución va en la tarifa: solo cena S/20 (I10 14:00, sin ADHT)', () => {
    const lista = calc([crosland({ fin_descarga: H(21, 30), contenedor_devuelto: H(23, 20) })])
    expect(lista.filter(a => a.estado === 'simulado' && a.concepto !== 'maquina').map(a => [a.concepto, a.monto])).toEqual([['cena', 20]])
    expect(de(lista, 'adht')).toHaveLength(0)
  })

  it('Rosario 12/11: descarga 18:00 y devuelve después de las 19:00 → cena S/20, sin noche', () => {
    const lista = calc([crosland({ fin_descarga: H(18), salida_cliente: H(18, 20), contenedor_devuelto: H(20, 10) })])
    expect(de(lista, 'cena')[0]).toMatchObject({ estado: 'simulado', monto: 20, hitos: ['I08', 'I12'] })
    expect(de(lista, 'crosland_nocturno')).toHaveLength(0)
  })

  it('Margiory 12/11: medianoche decide I09 — descarga 23:50 y salida 00:10 → S/50', () => {
    const [m] = de(calc([crosland({ fin_descarga: H(23, 50), salida_cliente: H(24, 10) })]), 'crosland_medianoche')
    expect(m).toMatchObject({ estado: 'simulado', monto: 50, hitos: ['I06', 'I09'] })
  })

  it('amanecida no suma la noche (Rosario 12/11)', () => {
    const lista = calc([crosland({ fin_descarga: H(24, 30), salida_cliente: H(24, 45) })])
    expect(lista.filter(a => a.estado === 'simulado' && a.concepto !== 'maquina').map(a => a.concepto).sort()).toEqual(['cena', 'crosland_medianoche'])
  })

  it('Crosland Técnica (804) no es Crosland aunque lleve el nombre', () => {
    expect(de(calc([crosland({ fin_descarga: H(22), salida_cliente: H(22, 30) }, { clienteId: 804, cliente: 'CROSLAND TECNICA S.A.' })]), 'crosland_nocturno')).toHaveLength(0)
  })

  it('sin I06 → revisión', () => {
    const [n] = de(calc([crosland({ ingreso_cliente: null, fin_descarga: H(22), salida_cliente: H(22, 30) })]), 'crosland_nocturno')
    expect(n.estado).toBe('requiere_revision')
  })
})

describe('06 · TDC fuera de Crosland', () => {
  const devB = (almacen: string, devueltoMin: number | null) => {
    const padre = servicio({ conductorId: 1, devolucionOtroConductor: true })
    const d: DevolucionPago = {
      id: 99, name: 'Dev', etapa: 'Servicio Finalizado', conductorId: 2, conductor: 'B', almacen, fecha: '2026-11-10',
      padreId: padre.id, padreName: padre.name, padreConductorId: 1, padreConductor: 'A', devueltoMin,
    }
    return de(calcularAdicionales({ servicios: [], devoluciones: [d], todos: [padre], conductorId: 2, asistencias: [], gastos: [] }), 'tdc')[0]
  }

  it('B devuelve en DPW o APM → S/30', () => {
    expect(devB('DPW', H(16))).toMatchObject({ estado: 'simulado', monto: 30 })
    expect(devB('APMT CALLAO', H(16))).toMatchObject({ estado: 'simulado', monto: 30 })
    expect(devB('APM TERMINALS CALLAO', H(16))).toMatchObject({ estado: 'simulado', monto: 30 })
    expect(devB('DP World Callao', H(16))).toMatchObject({ estado: 'simulado', monto: 30 })
  })

  it('B devuelve en cualquier otro almacén → S/20', () => {
    expect(devB('NEPTUNIA', H(16))).toMatchObject({ estado: 'simulado', monto: 20 })
  })

  it('sin I12 en la subtarea → revisión', () => {
    expect(devB('DPW', null)).toMatchObject({ estado: 'requiere_revision', monto: null })
  })

  it('Crosland no genera TDC aquí (va en la tarifa base)', () => {
    const padre = servicio({ cliente: 'CROSLAND', clienteId: 308, devolucionOtroConductor: true })
    const d: DevolucionPago = {
      id: 98, name: 'Dev', etapa: 'Servicio Finalizado', conductorId: 2, conductor: 'B', almacen: 'DPW', fecha: '2026-11-10',
      padreId: padre.id, padreName: padre.name, padreConductorId: 1, padreConductor: 'A', devueltoMin: H(16),
    }
    expect(calcularAdicionales({ servicios: [], devoluciones: [d], todos: [padre], conductorId: 2, asistencias: [], gastos: [] })).toEqual([])
  })
})

describe('07 · Retiro 03:00', () => {
  it('cita 03:00 con I01 → S/20', () => {
    expect(de(calc([servicio({ horaCita: H(3), horas: completo({ inicio_ruta: H(2, 20) }) })]), 'retiro_0300')[0])
      .toMatchObject({ estado: 'simulado', monto: 20 })
  })
  it('cita 03:30 no aplica', () => {
    expect(de(calc([servicio({ horaCita: H(3, 30), horas: completo() })]), 'retiro_0300')).toHaveLength(0)
  })
  it('I01 sin ubicación registrada → revisión (la salida se comprueba, no se asume)', () => {
    const s = servicio({ horaCita: H(3), horas: completo({ inicio_ruta: H(2, 20) }) })
    s.horarios.linea = s.horarios.linea.map(h => h.key === 'inicio_ruta' ? { ...h, real: false } : h)
    const [r] = de(calc([s]), 'retiro_0300')
    expect(r.estado).toBe('requiere_revision')
    expect(r.detalle).toMatch(/I01 02:20 \(sin ubicación\)/)
  })
  it('sin I01 → revisión', () => {
    expect(de(calc([servicio({ horaCita: H(3), horas: completo({ inicio_ruta: null }) })]), 'retiro_0300')[0].estado).toBe('requiere_revision')
  })
})

describe('09 · Máquina', () => {
  const dias = ['2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']
  it('S/5 por día con asistencia + servicio, máximo S/30', () => {
    const servicios = dias.map(fecha => servicio({ fecha, horas: completo() }))
    const asistencias = dias.map(fecha => ({ conductorId: 1, fecha, salida: true }))
    expect(de(calc(servicios, { asistencias }), 'maquina')[0]).toMatchObject({ estado: 'simulado', monto: 30 })
  })
  it('día sin servicio no cuenta; la salida no es obligatoria', () => {
    const servicios = [servicio({ fecha: '2026-11-10', horas: completo() }), servicio({ fecha: '2026-11-11', horas: completo() })]
    const asistencias = [
      { conductorId: 1, fecha: '2026-11-09', salida: true },
      { conductorId: 1, fecha: '2026-11-10', salida: true },
      { conductorId: 1, fecha: '2026-11-11', salida: false },
    ]
    const [m] = de(calc(servicios, { asistencias }), 'maquina')
    expect(m).toMatchObject({ estado: 'simulado', monto: 10 })
  })
  it('sin entrada pero inició el servicio → el inicio cuenta como entrada', () => {
    const servicios = [servicio({ fecha: '2026-11-10', horas: { inicio_ruta: H(6) } }), servicio({ fecha: '2026-11-11', horas: completo() })]
    const [m] = de(calc(servicios), 'maquina')
    expect(m).toMatchObject({ estado: 'simulado', monto: 10 })
    expect(m.detalle).toMatch(/inicio del servicio: 2026-11-10, 2026-11-11/)
  })
  it('sin entrada y sin iniciar el servicio (o solo cierre administrativo) → no hay máquina', () => {
    const servicios = [servicio({ fecha: '2026-11-10' }), servicio({ fecha: '2026-11-11', horas: { servicio_finalizado: H(20) } })]
    expect(de(calc(servicios), 'maquina')).toHaveLength(0)
  })
})

describe('10 · Bono', () => {
  it('8 integrales → S/100', () => {
    expect(de(calc(Array.from({ length: 8 }, () => servicio({ horas: completo() }))), 'bono')[0]).toMatchObject({ estado: 'simulado', monto: 100 })
  })
  it('7 integrales + 1 con devolución por tercero → no acumula, sin bono', () => {
    const lista = [...Array.from({ length: 7 }, () => servicio({ horas: completo() })), servicio({ devolucionOtroConductor: true, horas: completo() })]
    expect(de(calc(lista), 'bono')).toHaveLength(0)
  })
  it('8 integrales + 1 devolución por tercero → S/100, la excluida no suma', () => {
    const lista = [...Array.from({ length: 8 }, () => servicio({ horas: completo() })), servicio({ devolucionOtroConductor: true, horas: completo() })]
    expect(de(calc(lista), 'bono')[0]).toMatchObject({ estado: 'simulado', monto: 100, servicioIds: expect.any(Array) })
    expect(de(calc(lista), 'bono')[0].servicioIds).toHaveLength(8)
  })
  it('sin I12 propio no es integral', () => {
    expect(integralidad(servicio({ horas: completo({ contenedor_devuelto: null }) }))).toBe('no')
  })
  it('isotanque lleno/vacío completo cuenta; ITK y provincia no (Rosario 12/11)', () => {
    const iso = (flujo: ServicioPago['flujo']) => {
      const s = servicio({ flujo })
      s.horarios.linea = [{ key: 'retiro', label: 'r', min: H(8), real: true }, { key: 'entrega', label: 'e', min: H(12), real: true }]
      return s
    }
    expect(integralidad(iso('isotanque_lleno'))).toBe('integral')
    expect(integralidad(iso('isotanque_vacio'))).toBe('integral')
    expect(integralidad(iso('traslado_interno'))).toBe('excluido')
    const prov = servicio({ flujo: 'despacho', atributos: { tipoServicio: 'Despacho', modalidad: 'Carga Suelta', tipoCarga: 'General', zona: 'Provincia' } })
    prov.horarios.linea = prov.horarios.linea.map(h => ({ ...h, min: H(10) }))
    expect(integralidad(prov)).toBe('excluido')
  })

  it('despacho exige el flujo completo (D11 solo no basta)', () => {
    expect(integralidad(servicio({ flujo: 'despacho', horas: { salida_destino: H(15) } }))).toBe('no')
  })
})

describe('11 · Viático', () => {
  it('provincia → revisión, nunca simulado', () => {
    const [v] = de(calc([servicio({ flujo: 'despacho', atributos: { tipoServicio: 'Despacho', modalidad: 'Carga Suelta', tipoCarga: 'General', zona: 'Provincia' } })]), 'viatico')
    expect(v).toMatchObject({ estado: 'requiere_revision', monto: null })
  })
})

describe('12 · Gastos', () => {
  const gasto = (over: Partial<GastoPago>): GastoPago => ({
    id: 'g', servicioId: 0, servicio: 'S01001 - x', conductorId: 1, conductor: 'A', descripcion: 'Peaje', monto: 12.5,
    moneda: 'soles', estado: 'pendiente', fotos: 1, fecha: '2026-11-10', ...over,
  })
  it('pendiente con comprobante → simulado; pagado → no suma; sin foto → revisión', () => {
    const lista = calc([], { gastos: [gasto({ id: '1' }), gasto({ id: '2', estado: 'pagado' }), gasto({ id: '3', fotos: 0 })] })
    expect(de(lista, 'gasto').map(g => g.estado)).toEqual(['simulado', 'pagado', 'requiere_revision'])
    expect(totalAdicionales(lista)).toBe(12.5)
  })
  it('dólares sin tipo de cambio publicado → revisión', () => {
    expect(de(calc([], { gastos: [gasto({ moneda: 'dolares', tipoCambio: null })] }), 'gasto')[0].estado).toBe('requiere_revision')
  })
  it('dólares con TC SBS → simulado en soles', () => {
    const [g] = de(calc([], { gastos: [gasto({ moneda: 'dolares', monto: 12.5, tipoCambio: { valor: 3.414, fecha: '2026-11-10' } })] }), 'gasto')
    expect(g).toMatchObject({ estado: 'simulado', monto: 42.68 })
    expect(g.detalle).toMatch(/TC venta SBS 3\.414 \(10\/11\) = S\/ 42\.68/)
  })
})

describe('13 · No devolución', () => {
  it('importación cerrada sin I12 → incidencia sin monto', () => {
    const [n] = de(calc([servicio({ horas: completo({ contenedor_devuelto: null }) })]), 'no_devolucion')
    expect(n).toMatchObject({ estado: 'requiere_revision', monto: null })
  })
  it('con I12 no hay incidencia', () => {
    expect(de(calc([servicio({ horas: completo() })]), 'no_devolucion')).toHaveLength(0)
  })
})

describe('total', () => {
  it('solo suma lo simulado; nunca hay montos negativos (sin descuentos)', () => {
    const lista = calc([servicio({ cliente: 'CROSLAND', clienteId: 308, horas: completo({ fin_descarga: H(24, 30), contenedor_devuelto: null }) })])
    expect(lista.every(a => a.monto === null || a.monto > 0)).toBe(true)
    expect(totalAdicionales(lista)).toBe(lista.filter(a => a.estado === 'simulado').reduce((t, a) => t + a.monto!, 0))
  })
})

// ── Reglas desde la vigencia de noviembre (respuesta de Margiory) ───────

describe('Reglas nuevas (desde VIGENCIA_REGLAS_NOV)', () => {
  const NUEVA = '2026-11-23'
  const nuevo = (horas: Record<string, number | null>, over: Partial<ServicioPago> = {}) =>
    servicio({ fecha: NUEVA, horas: completo(horas), ...over })

  it('la vigencia es posterior a los casos con reglas viejas', () => {
    expect(VIGENCIA_REGLAS_NOV > '2026-11-10').toBe(true)
    expect(NUEVA >= VIGENCIA_REGLAS_NOV).toBe(true)
  })

  describe('01 · Cena por devolución efectiva (I12 desde las 19:00)', () => {
    it('I08 tarde ya no basta: decide I12', () => {
      expect(de(calc([nuevo({ fin_descarga: H(19, 30), contenedor_devuelto: H(18, 50) })]), 'cena')).toHaveLength(0)
    })

    it('I12 a las 19:00 en punto → S/20', () => {
      const [c] = de(calc([nuevo({ contenedor_devuelto: H(19) })]), 'cena')
      expect(c).toMatchObject({ estado: 'simulado', monto: 20, hitos: ['I12'] })
    })

    it('sin I12 pero llegó al depósito después de las 19:00 → revisión', () => {
      const [c] = de(calc([nuevo({ llegada_devolucion: H(19, 30), ingreso_devolucion: null, contenedor_devuelto: null })]), 'cena')
      expect(c).toMatchObject({ estado: 'requiere_revision', monto: null })
    })

    describe('devolución por otro conductor (Margiory, 18/11)', () => {
      const padre = nuevo({ fin_descarga: H(19, 30), contenedor_devuelto: null }, { devolucionOtroConductor: true })
      const d: DevolucionPago = {
        id: 97, name: 'Dev', etapa: 'Servicio Finalizado', conductorId: 2, conductor: 'B', almacen: 'NEPTUNIA', fecha: NUEVA,
        padreId: padre.id, padreName: padre.name, padreConductorId: 1, padreConductor: 'A', devueltoMin: H(20),
      }
      const deB = (propios: ServicioPago[]) => calcularAdicionales({
        servicios: propios, devoluciones: [d], todos: [padre, ...propios], conductorId: 2, asistencias: [], gastos: [],
      })

      it('A no cobra cena aunque descargue tarde', () => {
        expect(de(calc([padre], { devoluciones: [d] }), 'cena')).toHaveLength(0)
      })

      it('B trabajó ese día en otro servicio → cena S/20 + TDC', () => {
        const b = deB([nuevo({}, { conductorId: 2, conductor: 'B' })])
        expect(de(b, 'cena')[0]).toMatchObject({ estado: 'simulado', monto: 20 })
        expect(de(b, 'tdc')[0]).toMatchObject({ estado: 'simulado', monto: 20 })
      })

      it('B solo hizo la devolución ese día → revisión', () => {
        expect(de(deB([]), 'cena')[0]).toMatchObject({ estado: 'requiere_revision', monto: null })
      })

      it('B ya tiene cena por su propio servicio → una sola cena', () => {
        const b = deB([nuevo({ contenedor_devuelto: H(19, 30) }, { conductorId: 2, conductor: 'B' })])
        expect(de(b, 'cena').map(c => c.estado)).toEqual(['simulado', 'requiere_revision'])
      })

      it('B devuelve antes de las 19:00 → no hay cena', () => {
        const b = calcularAdicionales({
          servicios: [], devoluciones: [{ ...d, devueltoMin: H(18) }], todos: [padre], conductorId: 2, asistencias: [], gastos: [],
        })
        expect(de(b, 'cena')).toHaveLength(0)
      })
    })

    it('despacho: D10 desde las 19:00', () => {
      const [c] = de(calc([servicio({ fecha: NUEVA, flujo: 'despacho', horas: { fin_descarga: H(19) } })]), 'cena')
      expect(c).toMatchObject({ estado: 'simulado', hitos: ['D10'] })
    })
  })

  describe('02 · Cena extraordinaria ADHT (retiro < 06:00, devolución tardía)', () => {
    it('retiro 05:30 y devolución 19:40 → S/30 que reemplaza la cena (cualquier cliente)', () => {
      const lista = calc([nuevo({ salida_almacen_retiro: H(5, 30), contenedor_devuelto: H(19, 40) })])
      expect(lista.filter(a => a.estado === 'simulado' && a.concepto !== 'maquina').map(a => [a.concepto, a.monto])).toEqual([['adht', 30]])
    })

    it('ya no depende de la cita de devolución', () => {
      const [a] = de(calc([nuevo({ salida_almacen_retiro: H(5), contenedor_devuelto: H(20) }, { citaDevolucion: H(10) })]), 'adht')
      expect(a).toMatchObject({ estado: 'simulado', monto: 30, hitos: ['I04', 'I12'] })
    })

    it('retiro a las 06:00 o después → solo cena', () => {
      const lista = calc([nuevo({ salida_almacen_retiro: H(6), contenedor_devuelto: H(20) })])
      expect(de(lista, 'adht')).toHaveLength(0)
      expect(de(lista, 'cena')[0]).toMatchObject({ estado: 'simulado', monto: 20 })
    })

    it('opción A: retiro 05:00 y devolución 17:00 en punto → S/30, sin cena', () => {
      const lista = calc([nuevo({ salida_almacen_retiro: H(5), contenedor_devuelto: H(17) })])
      expect(lista.filter(a => a.estado === 'simulado' && a.concepto !== 'maquina').map(a => [a.concepto, a.monto])).toEqual([['adht', 30]])
    })

    it('devolución 16:59 → no hay ADHT', () => {
      expect(de(calc([nuevo({ salida_almacen_retiro: H(5), contenedor_devuelto: H(16, 59) })]), 'adht')).toHaveLength(0)
    })

    it('devolución tardía sin I04 → revisión', () => {
      const [a] = de(calc([nuevo({ salida_almacen_retiro: null, contenedor_devuelto: H(20) })]), 'adht')
      expect(a).toMatchObject({ estado: 'requiere_revision' })
    })

    it('devolución antes de las 17:00 → no hay ADHT', () => {
      expect(de(calc([nuevo({ salida_almacen_retiro: H(5) })]), 'adht')).toHaveLength(0)
    })

    it('devolución por otro conductor → no hay ADHT', () => {
      const s = nuevo({ salida_almacen_retiro: H(5), contenedor_devuelto: H(20) }, { devolucionOtroConductor: true })
      expect(de(calc([s]), 'adht')).toHaveLength(0)
    })
  })
})

describe('14 · Sábado fuera de horario (Rosario, 01/12/2026)', () => {
  const SAB = '2026-11-21'
  const sab = (extra: Record<string, number | null>, over: Partial<ServicioPago> = {}) =>
    servicio({ fecha: SAB, horas: completo(extra), ...over })

  it('termina antes de las 14:00 → nada', () => {
    expect(de(calc([sab({ llegada_devolucion: H(12), ingreso_devolucion: H(12, 30), contenedor_devuelto: H(13, 50) })]), 'sabado')).toHaveLength(0)
  })

  it('pasa de las 14:00 y termina antes de las 19:00 → S/20', () => {
    const [s] = de(calc([sab({ contenedor_devuelto: H(15) })]), 'sabado')
    expect(s).toMatchObject({ estado: 'simulado', monto: 20, fecha: SAB })
  })

  it('desde las 19:00 → S/30 y reemplaza a la cena de ese día', () => {
    const lista = calc([sab({ llegada_devolucion: H(19), ingreso_devolucion: H(19, 20), contenedor_devuelto: H(20) })])
    expect(de(lista, 'sabado')[0]).toMatchObject({ estado: 'simulado', monto: 30 })
    expect(de(lista, 'cena')).toHaveLength(0)
    expect(totalAdicionales(lista.filter(a => a.concepto !== 'maquina'))).toBe(30)
  })

  it('pasa de las 22:00 → noche con cena, queda en revisión', () => {
    const [s] = de(calc([sab({ llegada_devolucion: H(21), ingreso_devolucion: H(22), contenedor_devuelto: H(22, 30) })]), 'sabado')
    expect(s).toMatchObject({ estado: 'requiere_revision', monto: null })
  })

  it('cuenta el último servicio del día, uno solo por sábado', () => {
    const lista = de(calc([sab({}), sab({ contenedor_devuelto: H(18) })]), 'sabado')
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({ monto: 20 })
    expect(lista[0].servicioIds).toHaveLength(2)
  })

  it('el cierre «Servicio finalizado» tarde no cuenta', () => {
    expect(de(calc([sab({ llegada_devolucion: H(12), ingreso_devolucion: H(12, 30), contenedor_devuelto: H(13), servicio_finalizado: H(21) })]), 'sabado')).toHaveLength(0)
  })

  it('un día que no es sábado no aplica', () => {
    expect(de(calc([servicio({ fecha: '2026-11-23', horas: completo({ contenedor_devuelto: H(18) }) })]), 'sabado')).toHaveLength(0)
  })

  it('antes de la vigencia de las reglas nuevas no aplica', () => {
    expect(de(calc([servicio({ fecha: '2026-11-07', horas: completo({ contenedor_devuelto: H(18) }) })]), 'sabado')).toHaveLength(0)
  })

  it('la devolución de vacío de otro conductor también marca su hora de fin', () => {
    const padre = servicio({ fecha: SAB, conductorId: 2, conductor: 'B', devolucionOtroConductor: true, horas: completo({ contenedor_devuelto: null }) })
    const propio = sab({ llegada_devolucion: H(11), ingreso_devolucion: H(11, 30), contenedor_devuelto: H(12) })
    const dev: DevolucionPago = {
      id: 900, name: 'Devolución', etapa: null, conductorId: 1, conductor: 'A', almacen: 'Depósito', fecha: SAB, devueltoMin: H(16),
      padreId: padre.id, padreName: padre.name, padreConductorId: 2, padreConductor: 'B',
    }
    const [s] = de(calcularAdicionales({
      servicios: [propio], devoluciones: [dev], todos: [propio, padre], conductorId: 1, asistencias: [], gastos: [],
    }), 'sabado')
    expect(s).toMatchObject({ estado: 'simulado', monto: 20 })
  })

  it('con cena extraordinaria (ADHT) el mismo sábado queda en revisión', () => {
    const lista = calc([sab({ salida_almacen_retiro: H(5), llegada_devolucion: H(17), ingreso_devolucion: H(17, 30), contenedor_devuelto: H(18) })])
    expect(de(lista, 'adht')[0]).toMatchObject({ estado: 'simulado' })
    expect(de(lista, 'sabado')[0]).toMatchObject({ estado: 'requiere_revision', monto: null })
  })
})
