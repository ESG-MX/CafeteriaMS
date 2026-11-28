import { describe, it, expect, vi } from 'vitest'
import { almacenMemoria, pedirPersistencia } from './almacenLocal.js'

/* ─────────────────────────────────────────────────────────────────────────
   🚨 Un navegador BORRA SOLO los datos de un sitio cuando el disco se llena,
   salvo que el sitio haya pedido persistencia. En un kiosco eso se llevaría la
   cola de cobros — lo único que existe solo en esa máquina.

   Lo que se vigila aquí es que pedirla nunca pueda tumbar la pantalla: si algo
   falla, se sigue cobrando y solo se pierde la garantía.
───────────────────────────────────────────────────────────────────────── */

describe('pedir almacenamiento persistente', () => {
  it('si ya está concedido no se vuelve a pedir', async () => {
    const persist = vi.fn()
    expect(await pedirPersistencia({ persisted: async () => true, persist })).toBe(true)
    expect(persist).not.toHaveBeenCalled()
  })

  it('si no lo está, lo pide', async () => {
    expect(await pedirPersistencia({ persisted: async () => false, persist: async () => true })).toBe(true)
  })

  // El navegador puede negarlo: se sigue operando, solo sin garantía
  it('un rechazo se reporta como false, no truena', async () => {
    expect(await pedirPersistencia({ persisted: async () => false, persist: async () => false })).toBe(false)
  })

  /* `null` = no se sabe. Distinto de `false`, que es "el navegador dijo que
     no": con null no hay que alarmar a nadie. */
  it('sin soporte devuelve null', async () => {
    expect(await pedirPersistencia({})).toBeNull()
    expect(await pedirPersistencia(null)).toBeNull()
  })

  it('un gestor que truena no rompe el cobro', async () => {
    const roto = { persisted: () => { throw new Error('x') }, persist: () => { throw new Error('x') } }
    expect(await pedirPersistencia(roto)).toBeNull()
  })

  // Navegadores viejos tienen persist() pero no persisted()
  it('sin persisted() se pide directo', async () => {
    expect(await pedirPersistencia({ persist: async () => true })).toBe(true)
  })
})

/* El almacén de memoria es el respaldo cuando IndexedDB no está. Se prueba
   porque es el que usan las pruebas de la cola. */
describe('almacén de memoria', () => {
  it('guarda, lista, marca y quita', async () => {
    const a = almacenMemoria()
    const id = await a.agregar({ x: 1 })
    await a.marcar(id, { y: 2 })
    expect(await a.listar()).toEqual([{ id, x: 1, y: 2 }])
    await a.quitar(id)
    expect(await a.listar()).toEqual([])
  })

  // Cada lectura devuelve copias: quien las reciba no puede mutar la cola
  it('no entrega referencias a lo guardado', async () => {
    const a = almacenMemoria()
    await a.agregar({ x: 1 })
    const [fila] = await a.listar()
    fila.x = 99
    expect((await a.listar())[0].x).toBe(1)
  })
})
