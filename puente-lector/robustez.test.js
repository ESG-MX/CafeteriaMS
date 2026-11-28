import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, copyFileSync, rmSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const puente = require('./index.js')

/* ─────────────────────────────────────────────────────────────────────────
   LO QUE NO DEBE TUMBAR AL PUENTE, Y CÓMO SE SABE QUÉ VERSIÓN ES.

   🚨 `new URL(req.url)` lanzaba con una URL mal formada ("//") dentro de una
   función async: el error salía sin atrapar y Node TERMINABA el proceso con
   código 1. Una sola petición rara de cualquier programa de la PC tumbaba el
   puente (comprobado el 1-oct-2026). El guardián lo habría levantado, pero un
   minuto sin cobrar por algo evitable no se justifica.

   La VERSIÓN es una huella de los archivos del puente, no un número escrito a mano:
   un número se olvida de subir; una huella cambia sola con el código.
───────────────────────────────────────────────────────────────────────── */
const CARPETA = fileURLToPath(new URL('.', import.meta.url))
let puerto

const cruda = (linea) => new Promise((resolve) => {
  const s = net.connect(puerto, '127.0.0.1', () =>
    s.write(`${linea}\r\nHost: 127.0.0.1\r\nOrigin: http://localhost:5173\r\nConnection: close\r\n\r\n`))
  let datos = ''
  s.on('data', d => { datos += d })
  s.on('close', () => resolve(datos))
  s.on('error', () => resolve(datos))
  setTimeout(() => { s.destroy(); resolve(datos) }, 2500)
})
const codigoDe = (respuesta) => Number((respuesta.split('\r\n')[0].match(/HTTP\/1\.1 (\d{3})/) || [])[1])
/* El cuerpo puede venir en fragmentos (Transfer-Encoding: chunked), con el tamaño en una línea
   antes y después del JSON: se toma de la primera llave a la última. */
const cuerpoDe = (respuesta) => {
  const cuerpo = respuesta.split('\r\n\r\n').slice(1).join('\r\n\r\n')
  const i = cuerpo.indexOf('{'), f = cuerpo.lastIndexOf('}')
  try { return i >= 0 && f > i ? JSON.parse(cuerpo.slice(i, f + 1)) : null } catch { return null }
}

beforeAll(async () => {
  await new Promise(r => puente.servidor.listen(0, '127.0.0.1', r))
  puerto = puente.servidor.address().port
})
afterAll(async () => { await new Promise(r => puente.servidor.close(r)) })

describe('una petición mal formada no tumba el puente', () => {
  for (const [nombre, linea] of [
    ['doble barra (la que lo mataba)', 'GET // HTTP/1.1'],
    ['dos barras con ruta', 'GET //x//y HTTP/1.1'],
    ['URL absoluta sin dominio', 'GET http:// HTTP/1.1'],
    ['solo barras', 'GET /////// HTTP/1.1'],
  ]) {
    it(`${nombre}: contesta 4xx y SIGUE VIVO`, async () => {
      const r = await cruda(linea)
      expect(codigoDe(r), `respuesta: ${JSON.stringify(r.slice(0, 80))}`).toBeGreaterThanOrEqual(400)
      expect(codigoDe(r)).toBeLessThan(500)
      // Lo que importa: tras la petición rara, el puente sigue contestando lo normal
      const despues = await cruda('GET /estado HTTP/1.1')
      expect(codigoDe(despues)).toBe(200)
    })
  }

  it('la respuesta de `//` es un 400 con JSON, no una conexión cortada', async () => {
    const r = await cruda('GET // HTTP/1.1')
    expect(codigoDe(r)).toBe(400)
    expect(cuerpoDe(r)).toEqual({ error: 'URL no válida' })
  })

  it('una ráfaga de peticiones raras no lo tumba', async () => {
    for (let i = 0; i < 20; i++) await cruda('GET // HTTP/1.1')
    expect(codigoDe(await cruda('GET /estado HTTP/1.1'))).toBe(200)
  })
})

describe('la versión del puente', () => {
  it('es una huella corta en hexadecimal', () => {
    expect(puente.VERSION).toMatch(/^[0-9a-f]{12}$/)
  })

  it('/estado la trae SIEMPRE, con o sin aparato configurado', async () => {
    const r = await cruda('GET /estado HTTP/1.1')
    const j = cuerpoDe(r)
    expect(j.version).toBe(puente.VERSION)
    expect(j).toHaveProperty('dispositivo')
  })

  it('trae también desde cuándo corre este proceso (delata reinicios del guardián)', async () => {
    const j = cuerpoDe(await cruda('GET /estado HTTP/1.1'))
    expect(Date.parse(j.arranque)).not.toBeNaN()
    expect(Date.parse(j.arranque)).toBeLessThanOrEqual(Date.now())
  })

  describe('calcularVersion', () => {
    const ARCHIVOS = puente.ARCHIVOS_DE_LA_VERSION
    const copia = () => {
      const d = mkdtempSync(join(tmpdir(), 'cms-version-'))
      for (const a of ARCHIVOS) copyFileSync(join(CARPETA, a), join(d, a))
      return d
    }

    it('es la misma para los mismos archivos', () => {
      const d = copia()
      try {
        expect(puente.calcularVersion(d)).toBe(puente.calcularVersion(d))
        expect(puente.calcularVersion(d)).toBe(puente.VERSION)        // la copia es idéntica al original
      } finally { rmSync(d, { recursive: true, force: true }) }
    })

    it('CAMBIA si cambia un solo byte de cualquiera de los archivos', () => {
      for (const a of ARCHIVOS) {
        const d = copia()
        try {
          const antes = puente.calcularVersion(d)
          writeFileSync(join(d, a), readFileSync(join(d, a), 'utf8') + ' ')
          expect(puente.calcularVersion(d), `cambiar ${a} no cambió la versión`).not.toBe(antes)
        } finally { rmSync(d, { recursive: true, force: true }) }
      }
    })

    it('CAMBIA si falta un archivo, en vez de ignorarlo', () => {
      const d = copia()
      try {
        const antes = puente.calcularVersion(d)
        rmSync(join(d, 'boveda.js'))
        expect(puente.calcularVersion(d)).not.toBe(antes)
      } finally { rmSync(d, { recursive: true, force: true }) }
    })

    it('NO cambia por archivos que no son del puente (README, pruebas, el .bat)', () => {
      const d = copia()
      try {
        const antes = puente.calcularVersion(d)
        writeFileSync(join(d, 'README.md'), 'hola')
        writeFileSync(join(d, 'index.test.js'), 'hola')
        expect(puente.calcularVersion(d)).toBe(antes)
      } finally { rmSync(d, { recursive: true, force: true }) }
    })

    // Si alguien agrega `require('./nuevo')` a index.js y se olvida de incluirlo, dos puentes
    // con código distinto tendrían la misma "versión": justo lo que esto debe evitar
    it('incluye TODOS los archivos que index.js carga (directa o indirectamente)', () => {
      const requeridos = new Set(['index.js'])
      const pendientes = ['index.js']
      while (pendientes.length) {
        const a = pendientes.pop()
        for (const m of readFileSync(join(CARPETA, a), 'utf8').matchAll(/require\('\.\/([\w-]+)(?:\.js)?'\)/g)) {
          const dep = `${m[1]}.js`
          if (!requeridos.has(dep)) { requeridos.add(dep); pendientes.push(dep) }
        }
      }
      for (const a of requeridos) expect(ARCHIVOS, `la versión no cubre ${a}`).toContain(a)
    })
  })

  describe('node index.js --version', () => {
    it('imprime la versión y SALE sin arrancar el servidor', () => {
      const t0 = Date.now()
      const r = spawnSync(process.execPath, [join(CARPETA, 'index.js'), '--version'], {
        encoding: 'utf8', timeout: 8000, env: { ...process.env, CMS_PUENTE_PUERTO: '9196' } })
      expect(r.status).toBe(0)
      expect(r.stdout.trim()).toBe(puente.VERSION)
      expect(r.stdout, 'no debe arrancar el servidor').not.toContain('escuchando')
      expect(Date.now() - t0, 'si arrancara el servidor se quedaría esperando').toBeLessThan(6000)
    })
  })
})
