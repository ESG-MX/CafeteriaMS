import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { registrar, alPresionar, abiertos } from '../utils/escModales'

/* Esc cierra el modal de arriba. Dos cosas: la pila (pura) y que NINGÚN modal nuevo se quede sin ella. */
const esc = (extra = {}) => ({ key: 'Escape', defaultPrevented: false, isComposing: false, ...extra })

describe('la pila de modales', () => {
  let quitar = []
  beforeEach(() => { quitar.forEach(q => q()); quitar = [] })
  const abre = (f) => { const q = registrar(f); quitar.push(q); return q }

  it('Esc cierra el modal abierto', () => {
    let cerrado = 0
    abre(() => { cerrado++ })
    expect(alPresionar(esc())).toBe(true)
    expect(cerrado).toBe(1)
  })

  it('🚨 con DOS modales, Esc cierra SOLO el de arriba', () => {
    const log = []
    abre(() => log.push('abajo')); abre(() => log.push('arriba'))
    alPresionar(esc())
    expect(log).toEqual(['arriba'])
  })

  it('al salir el de arriba, el de abajo vuelve a ser el que cierra', () => {
    const log = []
    abre(() => log.push('abajo')); const arriba = abre(() => log.push('arriba'))
    arriba()
    alPresionar(esc())
    expect(log).toEqual(['abajo'])
  })

  it('sin modales abiertos Esc no hace nada', () => {
    expect(abiertos()).toBe(0)
    expect(alPresionar(esc())).toBe(false)
  })

  it('otras teclas no cierran', () => {
    let cerrado = 0
    abre(() => { cerrado++ })
    for (const key of ['Enter', 'Tab', 'a', 'Backspace']) alPresionar(esc({ key }))
    expect(cerrado).toBe(0)
  })

  it('🚨 un Esc que alguien ya atendió (la lista de SearchSelect) NO cierra el modal', () => {
    let cerrado = 0
    abre(() => { cerrado++ })
    expect(alPresionar(esc({ defaultPrevented: true }))).toBe(false)
    expect(cerrado).toBe(0)
  })

  it('no cierra mientras se compone texto con un método de entrada (IME)', () => {
    let cerrado = 0
    abre(() => { cerrado++ })
    alPresionar(esc({ isComposing: true }))
    expect(cerrado).toBe(0)
  })

  it('cerrar dos veces el mismo registro no estorba a los demás', () => {
    const q = abre(() => {}); q(); q()
    expect(abiertos()).toBe(0)
  })
})

/* La red de seguridad: un modal es un `fixed inset-0 … z-50`. Cada archivo que dibuje uno tiene que llamar al
   hook al menos una vez por modal; si no, ese modal no cierra con Esc y nadie lo notaría hasta usarlo. */
const SRC = join(import.meta.dirname, '..')
const archivos = (dir) => readdirSync(dir).flatMap(n => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? archivos(p) : /\.jsx$/.test(n) ? [p] : []
})

describe('todos los modales cierran con Esc', () => {
  const modales = archivos(SRC)
    .map(p => ({ p, src: readFileSync(p, 'utf8') }))
    .map(({ p, src }) => ({ p, src, n: (src.match(/fixed inset-0[^"`']*z-50/g) || []).length }))
    .filter(f => f.n > 0)

  it('hay modales que revisar (si no, la búsqueda está rota)', () => expect(modales.length).toBeGreaterThanOrEqual(10))

  it.each(modales.map(f => [f.p.slice(SRC.length + 1).split(String.fromCharCode(92)).join('/'), f]))('%s', (_, f) => {
    const usos = (f.src.match(/useCerrarConEsc\(/g) || []).length
    expect(usos, 'cada modal necesita su useCerrarConEsc').toBeGreaterThanOrEqual(f.n)
  })
})
