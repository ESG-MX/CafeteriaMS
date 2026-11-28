import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { nuevoFolio, huellaDe } = require('./folio.js')

/* ─────────────────────────────────────────────────────────────────────────
   FOLIO Y HUELLA DE UN ENTREGABLE.

   Un archivo que sale del servidor no se puede volver inmodificable. Lo que
   esto consigue es que el cambio sea DEMOSTRABLE: la huella queda en la
   bitácora y el archivo alterado deja de coincidir — incluido el caso de
   borrar el pie que dice quién lo generó.
───────────────────────────────────────────────────────────────────────── */

describe('folio', () => {
  it('trae la fecha, para ordenarlo por día', () => {
    expect(nuevoFolio(new Date('2026-08-09T15:00:00Z'))).toMatch(/^CMS-20260809-/)
  })

  // Se dicta por teléfono al reclamar un reporte: sin minúsculas ni ambigüedad.
  it('es corto y legible', () => {
    expect(nuevoFolio()).toMatch(/^CMS-\d{8}-[0-9A-F]{6}$/)
  })

  /* 🚨 EL FOLIO SÍ PUEDE REPETIRSE, y conviene saber con qué margen.
     El sufijo son 6 hex = 16,777,216 combinaciones. Por la paradoja del
     cumpleaños, con N folios EN EL MISMO DÍA la probabilidad de que dos choquen
     es ≈ N²/(2·16.7M):

        20 al día → 0.0012 %      100 al día → 0.03 %      1,000 al día → 3 %

     🔑 Lo que acota el riesgo es que **la fecha va dentro del folio**
     (`CMS-20260809-3F5E9A`): dos folios de días distintos no pueden chocar por
     más que coincida el sufijo. Con los pocos reportes que se descargan al día,
     el margen es enorme.
     ⚠️ Deja de serlo si las descargas crecen a miles diarios, o si alguien
     quita la fecha del formato. En ese caso se ALARGA EL SUFIJO — no se ajusta
     esta prueba.

     La prueba vieja pedía 500 sufijos distintos y tronaba sola ~1 de cada 135
     corridas: medía algo que no corresponde a ningún escenario real (500
     reportes el mismo día) y el fallo era estadísticamente CORRECTO. Lo que sí
     rompería de verdad es que el sufijo dejara de variar — un RNG muerto
     devolviendo siempre lo mismo. Eso es lo que se prueba, y no puede fallar
     por azar. */
  it('el sufijo VARÍA — un generador muerto sí lo detecta', () => {
    const dia = new Date('2026-08-09T15:00:00Z')
    const sufijos = new Set(Array.from({ length: 10 }, () => nuevoFolio(dia).split('-')[2]))
    expect(sufijos.size).toBeGreaterThan(1)
  })

  // Y que el día de verdad separe: mismo sufijo en otro día sigue siendo otro folio
  it('la fecha forma parte del folio, así que acota la colisión al día', () => {
    const a = nuevoFolio(new Date('2026-08-09T15:00:00Z'))
    const b = nuevoFolio(new Date('2026-08-10T15:00:00Z'))
    expect(a.slice(0, 12)).not.toBe(b.slice(0, 12))
  })
})

describe('huella', () => {
  const A = Buffer.from('Total: 12,450.00')
  const B = Buffer.from('Total: 12,451.00')   // un peso de diferencia

  it('el mismo contenido da la misma huella', () => {
    expect(huellaDe(A)).toBe(huellaDe(Buffer.from('Total: 12,450.00')))
  })

  /* 🚨 Lo que la hace útil: cambiar UN carácter no da algo parecido, da algo
     completamente distinto. No hay forma de alterar el archivo "un poquito". */
  it('un solo carácter distinto cambia la huella entera', () => {
    expect(huellaDe(A)).not.toBe(huellaDe(B))
  })

  it('es SHA-256 en hexadecimal', () => {
    expect(huellaDe(A)).toMatch(/^[0-9a-f]{64}$/)
  })

  // El Excel llega como ArrayBuffer desde exceljs, no como Buffer de Node.
  it('acepta lo que devuelve exceljs', () => {
    const ab = new Uint8Array([1, 2, 3]).buffer
    expect(huellaDe(ab)).toBe(huellaDe(Buffer.from([1, 2, 3])))
  })

  it('quitar contenido también la cambia', () => {
    const conPie = Buffer.from('datos\nGenerado por Pedro')
    const sinPie = Buffer.from('datos')
    expect(huellaDe(conPie)).not.toBe(huellaDe(sinPie))
  })
})
