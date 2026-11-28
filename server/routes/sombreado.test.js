import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   NADA DEL QUERY PUEDE TAPAR UN MÓDULO IMPORTADO.

   🚨 Todos los routes empiezan igual: `const service = require('../services/…')`.
   Si un handler hace `const { service } = req.query`, esa variable TAPA el
   módulo dentro de la función y `service.loQueSea` truena — pero solo cuando
   alguien llama a ese endpoint, y el mensaje es un 500 genérico.

   Pasó de verdad (sep-2026, `/purchases/consumo/detalle`): el filtro por
   servicio se llamaba `service` y el detalle salía vacío. Desde el navegador
   se veía como "0 registros", que es lo peor: parece un dato, no una falla.

   No hay compilador ni linter que lo atrape — ESLint está inservible por el
   ruido de los vendored. Esta prueba sí.
───────────────────────────────────────────────────────────────────────── */

const DIR = import.meta.dirname

const rutas = readdirSync(DIR)
  .filter(f => f.endsWith('.js') && !f.endsWith('.test.js'))

// `const X = require(...)` en el nivel superior del archivo
const importes = (src) => [
  ...src.matchAll(/^const\s+(\w+)\s*=\s*require\(/gm),
].map(m => m[1])

// `const { a, b } = req.query` / `req.body` / `req.params`
const destructurados = (src) => {
  const nombres = []
  for (const m of src.matchAll(/const\s*\{([^}]*)\}\s*=\s*req\.(query|body|params)/g)) {
    for (const parte of m[1].split(',')) {
      // `service: servicio` renombra y NO tapa nada: cuenta el alias
      const n = parte.includes(':') ? parte.split(':')[1] : parte
      const limpio = n.replace(/=.*$/, '').trim()
      if (limpio) nombres.push({ nombre: limpio, fuente: m[2] })
    }
  }
  return nombres
}

describe('un handler no puede tapar un módulo importado', () => {
  it('hay routes que revisar', () => {
    expect(rutas.length).toBeGreaterThan(10)
  })

  it.each(rutas)('%s', (archivo) => {
    const src = readFileSync(join(DIR, archivo), 'utf8')
    const modulos = new Set(importes(src))
    const choques = destructurados(src)
      .filter(d => modulos.has(d.nombre))
      .map(d => `"${d.nombre}" viene de req.${d.fuente} y tapa el módulo del mismo nombre`)

    expect(choques, `En ${archivo}:\n${choques.join('\n')}\nRenómbralo al destructurar: const { ${choques[0]?.split('"')[1]}: otroNombre } = req.query`)
      .toEqual([])
  })
})
