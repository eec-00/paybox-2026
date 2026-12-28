import type { ClienteCantidad } from '@/lib/servicios/rankingConductores'
import { COLORES_CLIENTE, COLOR_OTROS, type Porcion } from './graficos'

/** Un color fijo para los clientes principales del periodo: así el mismo
 * cliente se ve igual en la flota y en el perfil de cada conductor. */
export function coloresDeClientes(orden: ClienteCantidad[]): Map<string, string> {
  return new Map(orden.slice(0, COLORES_CLIENTE.length).map((c, i) => [c.cliente, COLORES_CLIENTE[i]]))
}

/** Porciones de la dona; los clientes sin color propio se juntan en «Otros». */
export function porcionesCliente(cantidades: ClienteCantidad[], colores: Map<string, string>): Porcion[] {
  const con = cantidades.filter((c) => colores.has(c.cliente))
  const sin = cantidades.filter((c) => !colores.has(c.cliente))
  const out = con.map((c) => ({ label: c.cliente, valor: c.cantidad, color: colores.get(c.cliente)! }))
  if (sin.length) {
    out.push({
      label: sin.length === 1 ? sin[0].cliente : `Otros ${sin.length} clientes`,
      valor: sin.reduce((s, c) => s + c.cantidad, 0), color: COLOR_OTROS,
    })
  }
  return out
}
