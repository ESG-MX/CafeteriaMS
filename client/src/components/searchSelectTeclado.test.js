import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   SearchSelect — el cableado del teclado.

   vitest corre en `node` y no monta React, así que lo que el componente DECIDE
   al recibir una tecla se guarda leyendo su texto (igual que
   `capturaPisoCableado.test.js`). La lógica de qué fila queda marcada está en
   `utils/navegacionLista.test.js`.
───────────────────────────────────────────────────────────────────────── */

const src = readFileSync(new URL('./SearchSelect.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('SearchSelect — teclado', () => {
  it('↑ y ↓ mueven la fila marcada con la lógica probada', () => {
    expect(src).toContain("e.key === 'ArrowDown' || e.key === 'ArrowUp'")
    expect(src).toContain('siguienteActivo(act, e.key, filas.length)')
  })

  it('↓ con la lista cerrada la abre', () => {
    expect(src).toMatch(/if \(!open\) \{ setQ\(''\); setOpen\(true\); setActivo\(0\); return \}/)
  })

  it('Enter elige la fila marcada', () => {
    expect(src).toContain('if (open && filas.length) elegir(filas[act])')
  })

  it('🚨 Enter NUNCA envía el formulario que contiene al selector', () => {
    const enter = src.slice(src.indexOf("e.key === 'Enter'"), src.indexOf("e.key === 'Escape'"))
    expect(enter).toContain('e.preventDefault()')
    // preventDefault va ANTES de decidir si había algo que elegir
    expect(enter.indexOf('preventDefault')).toBeLessThan(enter.indexOf('elegir('))
  })

  it('Esc cierra la lista y Tab sale', () => {
    expect(src).toContain("e.key === 'Escape'")
    expect(src).toContain("e.key === 'Tab'")
  })

  it('la fila marcada sigue a la vista al moverse', () => {
    expect(src).toContain("scrollIntoView?.({ block: 'nearest' })")
  })

  it('el ratón y el teclado comparten la misma marca', () => {
    expect((src.match(/onMouseEnter=\{/g) || []).length).toBe(2)   // "Todos" y las coincidencias
  })

  it('el autocompletado del navegador no tapa la lista', () => {
    expect(src).toContain('autoComplete="off"')
  })

  it('al teclear para filtrar la marca vuelve a la primera coincidencia', () => {
    expect(src).toContain('setQ(e.target.value); setOpen(true); setActivo(0)')
  })

  it('el clic sigue funcionando (la API del componente no cambió)', () => {
    expect(src).toContain('onClick={() => elegir(o)}')
    expect(src).toContain('onClick={() => elegir(null)}')
    expect(src).toContain('export default function SearchSelect({')
  })
})
