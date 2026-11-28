import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const puente = require('./index.js')

const leer = (f) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'latin1')

/* ─────────────────────────────────────────────────────────────────────────
   ENDURECIMIENTO DEL PUENTE (auditoría de nov-2026).
   El puente solo escucha en 127.0.0.1, pero cualquier proceso local puede hablarle.
   Lo que sigue cierra lo que no dependía de saber quién es el que llama.
   ───────────────────────────────────────────────────────────────────────── */

describe('validarEndpoint: ip y puerto no pueden cambiar el destino de la petición', () => {
  const v = puente.validarEndpoint

  it('acepta una IPv4, un nombre de host simple y el puerto vacío (= 80)', () => {
    expect(v('10.0.0.5', 80)).toEqual({ ip: '10.0.0.5', puerto: 80 })
    expect(v('lector.planta.lan', '8080')).toEqual({ ip: 'lector.planta.lan', puerto: 8080 })
    expect(v('10.0.0.5', undefined)).toEqual({ ip: '10.0.0.5', puerto: 80 })
    expect(v('10.0.0.5', '')).toEqual({ ip: '10.0.0.5', puerto: 80 })
  })

  it.each([
    ['10.0.0.5/ISAPI/otra?x=', 'ruta'],
    ['usuario@otro-host', 'credenciales en la URL'],
    ['10.0.0.5:81', 'puerto dentro de la ip'],
    ['10.0.0.5#frag', 'fragmento'],
    ['::1', 'IPv6 (la URL no lleva corchetes)'],
    ['', 'vacía'],
    ['host name', 'espacio'],
    [123, 'no es texto'],
    [null, 'nula'],
  ])('rechaza la ip %j (%s)', (ip) => {
    expect(v(ip, 80).error).toBeTruthy()
  })

  it.each([0, -1, 65536, 80.5, 'abc', '80x', {}, [80]])('rechaza el puerto %j', (puerto) => {
    expect(v('10.0.0.5', puerto).error).toBeTruthy()
  })
})

describe('anfitrionPermitido: solo el loopback (anti DNS-rebinding)', () => {
  it('acepta 127.0.0.1 y localhost, con o sin puerto', () => {
    for (const h of ['127.0.0.1:9123', '127.0.0.1', 'localhost:9123', 'LOCALHOST']) {
      expect(puente.anfitrionPermitido(h)).toBe(true)
    }
  })
  it('rechaza cualquier otro nombre o la ausencia de Host', () => {
    for (const h of ['evil.com', 'evil.com:9123', '127.0.0.1.evil.com', 'localhost.evil.com:9123', '', undefined]) {
      expect(puente.anfitrionPermitido(h)).toBe(false)
    }
  })
})

describe('el servidor aplica las dos reglas antes de tocar nada', () => {
  let puerto
  let llamadas
  beforeAll(async () => {
    llamadas = 0
    vi.stubGlobal('fetch', vi.fn(async () => { llamadas++; throw new Error('no debe llamarse') }))
    puente.usarBoveda({ leer: () => null, guardar: () => { throw new Error('no debe guardarse') } })
    await new Promise((r) => puente.servidor.listen(0, '127.0.0.1', r))
    puerto = puente.servidor.address().port
  })
  afterAll(async () => {
    vi.unstubAllGlobals()
    puente.usarBoveda(null)
    await new Promise((r) => puente.servidor.close(r))
  })

  const pedir = (ruta, { host, cuerpo, method = 'GET' } = {}) => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: puerto, path: ruta, method,
      headers: { Origin: 'http://localhost:5173', ...(host ? { Host: host } : {}), ...(cuerpo ? { 'Content-Type': 'text/plain' } : {}) },
    }, (res) => {
      let d = ''
      res.on('data', (c) => { d += c })
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d || '{}') }))
    })
    req.on('error', reject)
    if (cuerpo) req.write(cuerpo)
    req.end()
  })

  it('un Host ajeno recibe 403 aunque el Origin sea el permitido', async () => {
    const r = await pedir('/estado', { host: 'evil.com:9123' })
    expect(r.status).toBe(403)
  })

  it('POST /config con una ip que cambia la ruta da 400 y no hace ninguna petición ni guarda nada', async () => {
    const r = await pedir('/config', { method: 'POST', cuerpo: JSON.stringify({ ip: '10.0.0.5/x?', usuario: 'admin', clave: 'c' }) })
    expect(r.status).toBe(400)
    expect(llamadas).toBe(0)
  })

  it('un puerto fuera de rango da 400', async () => {
    const r = await pedir('/config', { method: 'POST', cuerpo: JSON.stringify({ ip: '10.0.0.5', puerto: 70000, usuario: 'admin' }) })
    expect(r.status).toBe(400)
    expect(llamadas).toBe(0)
  })

  it('un cuerpo que no es JSON da 400 y no 502', async () => {
    const r = await pedir('/config', { method: 'POST', cuerpo: '{no es json' })
    expect(r.status).toBe(400)
  })
})

describe('guardias por texto (no se pueden ejercitar en node)', () => {
  it('digest.js no sigue redirecciones: las dos peticiones llevan redirect: error', () => {
    const d = leer('./digest.js')
    expect(d).toMatch(/redirect: 'error'/)
    // la segunda petición reparte `...opciones`, así que hereda la opción
    expect(d).toMatch(/\.\.\.opciones/)
  })

  it('boveda.js llama a PowerShell por ruta absoluta y no por nombre', () => {
    const b = leer('./boveda.js')
    expect(b).toMatch(/spawnSync\(rutaPowerShell\(\)/)
    expect(b).not.toMatch(/spawnSync\('powershell\.exe'/)
    expect(b).toMatch(/System32/)
  })

  it('el instalador toma la propiedad de la carpeta y quita la herencia, concediendo ANTES a la cuenta de la tarea', () => {
    const bat = leer('./instalar-puente.bat')
    const iMkdir = bat.indexOf('if not exist "%DESTINO%" mkdir')
    const iOwner = bat.indexOf('/setowner "*S-1-5-32-544" /T')
    const iGrant = bat.indexOf('/grant "*S-1-5-18:(OI)(CI)F"')
    const iHerencia = bat.indexOf('/inheritance:r')
    const iCopia = bat.indexOf('copy /Y "%~dp0index.js"')
    expect(iMkdir).toBeGreaterThan(-1)
    // orden: carpeta creada → dueño → conceder → quitar herencia → recién entonces se copia el código
    expect(iOwner).toBeGreaterThan(iMkdir)
    expect(iGrant).toBeGreaterThan(iOwner)
    expect(iHerencia).toBeGreaterThan(iGrant)
    expect(iCopia).toBeGreaterThan(iHerencia)
    // la cuenta de la tarea conserva acceso: sin eso el puente moriría sin avisar
    expect(bat).toMatch(/"%USERDOMAIN%\\%USERNAME%:\(OI\)\(CI\)M"/)
    // nadie del grupo Usuarios (S-1-5-32-545) ni Todos (S-1-1-0) recibe permisos
    expect(bat).not.toMatch(/S-1-5-32-545|S-1-1-0/)
  })

  it('si no se pudo conceder, NO se quita la herencia (queda el aviso)', () => {
    const bat = leer('./instalar-puente.bat')
    expect(bat).toMatch(/if errorlevel 1 set "ACL_OK=0"/)
    expect(bat).toMatch(/if "!ACL_OK!"=="1" \(\s*icacls "%DESTINO%\\\*" \/reset/)
  })
})
