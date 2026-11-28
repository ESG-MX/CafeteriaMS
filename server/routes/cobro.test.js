import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   LA CONTRASEÑA DEL LECTOR NO SE QUEDA EN LA CACHÉ DEL NAVEGADOR.

   `GET /cobro/dispositivo` es la única respuesta que trae la clave del aparato
   —hoy la cuenta `admin` del Hikvision: enrola, borra y abre la puerta—. Sin
   `Cache-Control: no-store` el navegador la guardaba en su caché HTTP, que vive
   en disco, y la revalidaba con 304 (visto en cms-pruebas el 23-sep-2026).

   Se lee el fuente, como `clients.test.js`: cargar la ruta arrastraría la base
   y el WebSocket. Quitar la línea no truena en build ni en ninguna otra prueba,
   y en pantalla no cambia nada — por eso la red es esta.
───────────────────────────────────────────────────────────────────────── */

const aquí = dirname(fileURLToPath(import.meta.url))
const route = readFileSync(join(aquí, 'cobro.js'), 'utf8')

// El cuerpo del handler, desde su declaración hasta la siguiente ruta.
const handler = (ruta) => {
  const i = route.indexOf(`router.get('${ruta}'`)
  return i < 0 ? '' : route.slice(i).split(/\nrouter\./)[0]
}

describe('GET /cobro/dispositivo no se guarda en caché', () => {
  const cuerpo = handler('/dispositivo')

  it('la ruta existe (si se renombra, esta prueba tiene que seguirla)', () => {
    expect(cuerpo).not.toBe('')
  })

  it('manda Cache-Control: no-store', () => {
    expect(cuerpo).toMatch(/res\.set\(\s*['"]Cache-Control['"]\s*,\s*['"]no-store['"]\s*\)/)
  })

  /* Antes de CUALQUIER respuesta: puesto después del primer `return res...`,
     alguna salida iría sin él. */
  it('lo manda antes de cualquier respuesta', () => {
    const cabecera = cuerpo.indexOf("res.set('Cache-Control'")
    const respuestas = [...cuerpo.matchAll(/res\.(json|status|end|send)\(/g)].map(m => m.index)
    expect(respuestas.length).toBeGreaterThan(0)
    expect(cabecera).toBeGreaterThan(-1)
    for (const r of respuestas) expect(cabecera).toBeLessThan(r)
  })
})
