// Cliente de Odoo: qué pasa cuando responde una página HTML en vez de datos.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const html = (status: number) => new Response(`<html><head><title>${status}</title></head><body>x</body></html>`, { status })
const datos = (result: unknown) => new Response(JSON.stringify({ result }))

describe('odooCall', () => {
  const pedido = vi.fn()
  let odooCall: typeof import('@/lib/odoo').odooCall
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', pedido.mockReset())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ;({ odooCall } = await import('@/lib/odoo'))
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
  const llamar = async (metodo: string) => {
    const r = odooCall(1, 'sale.order', metodo, []).catch((e: Error) => e.message)
    await vi.runAllTimersAsync()
    return r
  }

  it('saturado (429): reintenta también las escrituras, porque no se procesaron', async () => {
    pedido.mockResolvedValueOnce(html(429)).mockResolvedValueOnce(html(429)).mockResolvedValueOnce(datos(7))
    expect(await llamar('create')).toBe(7)
    expect(pedido).toHaveBeenCalledTimes(3)
  })
  it('caído (502) o sin conexión: reintenta lecturas', async () => {
    pedido.mockResolvedValueOnce(html(502)).mockRejectedValueOnce(new Error('fetch failed')).mockResolvedValueOnce(datos([1]))
    expect(await llamar('search_read')).toEqual([1])
  })
  it('caído (502): NO repite una escritura, que pudo haberse hecho', async () => {
    pedido.mockResolvedValue(html(502))
    expect(await llamar('create')).toContain('código 502')
    expect(pedido).toHaveBeenCalledTimes(1)
  })
  it('si sigue sin responder, lo dice en claro', async () => {
    pedido.mockImplementation(async () => html(429))
    expect(await llamar('read')).toBe('Odoo está recibiendo demasiados pedidos (código 429). Espera un minuto y vuelve a intentarlo')
    expect(pedido).toHaveBeenCalledTimes(4)
  })
  it('un error de Odoo no se reintenta', async () => {
    pedido.mockImplementation(async () => new Response(JSON.stringify({ error: { data: { message: 'Sin permiso' } } })))
    expect(await llamar('read')).toBe('Sin permiso')
    expect(pedido).toHaveBeenCalledTimes(1)
  })
})
