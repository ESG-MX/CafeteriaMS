import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/* El «comodín» que sirve la app (index.html) NO debe tragarse las rutas /api que no existen. Sin esto, una
   descarga contra una ruta inexistente —un servidor que arrancó antes de que se agregara— guardaba el HTML
   de la app con extensión .xlsx y Excel decía «formato o extensión no válidos». El archivo no tenía nada. */
const fuente = readFileSync(join(import.meta.dirname, 'index.js'), 'utf8')

describe('el comodín de la app', () => {
  it('una ruta /api desconocida contesta 404 en JSON, no el index.html', () => {
    const comodin = fuente.slice(fuente.indexOf("app.get('*'"))
    const api = comodin.indexOf("req.path.startsWith('/api/')")
    const html = comodin.indexOf("sendFile(path.join(distPath, 'index.html'))")
    expect(api).toBeGreaterThan(-1)
    expect(comodin.slice(api, html)).toContain('status(404)')
    expect(api).toBeLessThan(html)          // la revisión va ANTES de servir la página
  })
})
