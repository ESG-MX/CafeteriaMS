import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import http from 'node:http'
const require = createRequire(import.meta.url)
const puente = require('./index.js')

/* ─────────────────────────────────────────────────────────────────────────
   EL PUENTE Y SU BÓVEDA: restaurar el aparato tras un reinicio sin internet, y
   NO bloquear la cuenta `admin` del lector si la contraseña restaurada es vieja.

   El lector va con `fetch` sustituido. Estas pruebas verifican las reglas del
   puente; NO sustituyen reiniciar la PC de verdad (docs/DEMO-COBRO-POR-HUELLA.md
   §6.6-G).

   🚨 El estado del puente (aparato, `restaurado`, `rechazado`) vive en el módulo,
   así que cada prueba lo deja preparado con su propia configuración.
───────────────────────────────────────────────────────────────────────── */
const DISP = { tipo: 'hikvision-isapi', ip: '10.0.0.5', puerto: 80, usuario: 'admin', clave: 'vigente' }
const EVENTO = { major: 5, minor: 38, serialNo: 1, employeeNoString: '7', time: '2026-10-01T12:00:00-06:00' }

let puerto
let llamadasAlLector
let respuestaLector       // 'ok' | 'auth' | 'caido'

const pedir = (ruta, { method = 'GET', cuerpo } = {}) => new Promise((resolve, reject) => {
  const req = http.request({
    host: '127.0.0.1', port: puerto, path: ruta, method,
    headers: { Origin: 'http://localhost:5173', ...(cuerpo ? { 'Content-Type': 'text/plain' } : {}) },
  }, (res) => {
    let d = ''
    res.on('data', c => { d += c })
    res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d || '{}') }))
  })
  req.on('error', reject)
  if (cuerpo) req.write(cuerpo)
  req.end()
})
const configurar = (disp = DISP) => pedir('/config', { method: 'POST', cuerpo: JSON.stringify(disp) })

const boveda = (guardado = null) => ({ leer: vi.fn(() => guardado), guardar: vi.fn(() => true) })

const armarLector = (modo = 'ok') => {
  llamadasAlLector = 0
  respuestaLector = modo
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    llamadasAlLector++
    const { pathname } = new URL(url)
    if (respuestaLector === 'caido') throw new Error('sin ruta al lector')
    if (respuestaLector === 'auth') return { ok: false, status: 401, headers: { get: () => null } }
    if (pathname === '/ISAPI/System/deviceInfo')
      return { ok: true, status: 200, text: async () => '<DeviceInfo><model>DS-K1T342MFWX-E1</model></DeviceInfo>' }
    if (pathname === '/ISAPI/System/time')
      return { ok: true, status: 200, text: async () => `<Time><localTime>${new Date().toISOString()}</localTime></Time>` }
    if (pathname === '/ISAPI/AccessControl/AcsEvent')
      return { ok: true, status: 200, json: async () => ({ AcsEvent: { InfoList: [EVENTO], responseStatusStrg: 'OK' } }) }
    throw new Error('ruta no simulada: ' + pathname)
  }))
}

beforeAll(async () => {
  await new Promise(r => puente.servidor.listen(0, '127.0.0.1', r))
  puerto = puente.servidor.address().port
})
afterAll(async () => { await new Promise(r => puente.servidor.close(r)) })
afterEach(() => { vi.unstubAllGlobals(); puente.usarBoveda(null) })

/* Va PRIMERO: el puente todavía no tiene ningún aparato. */
describe('arranque sin archivo', () => {
  it('sin bóveda o sin archivo no restaura nada y el puente queda como siempre', async () => {
    puente.usarBoveda(boveda(null))
    expect(puente.restaurarDeBoveda()).toBe(false)
    const e = await pedir('/estado')
    expect(e.json.dispositivo).toBeNull()
    expect(e.json).not.toHaveProperty('restaurado')
  })

  it('sin bóveda (null) POST /config funciona igual: es el modo de las pruebas y el de antes', async () => {
    armarLector('ok')
    puente.usarBoveda(null)
    const r = await configurar()
    expect(r.status).toBe(200)
    expect(r.json.dispositivo.ok).toBe(true)
  })
})

describe('qué se guarda y cuándo', () => {
  it('guarda el aparato COMPLETO cuando el lector lo aceptó', async () => {
    armarLector('ok')
    const b = boveda(); puente.usarBoveda(b)
    await configurar()
    expect(b.guardar).toHaveBeenCalledTimes(1)
    expect(b.guardar).toHaveBeenCalledWith(DISP)
  })

  it('NO guarda una contraseña que el lector rechazó (no pisa una buena)', async () => {
    armarLector('auth')
    const b = boveda(); puente.usarBoveda(b)
    const r = await configurar({ ...DISP, clave: 'mal-capturada' })
    expect(r.json.dispositivo).toEqual({ ok: false, motivo: 'auth' })
    expect(b.guardar).not.toHaveBeenCalled()
  })

  it('NO guarda si el lector no se alcanza (no se sabe si la contraseña sirve)', async () => {
    armarLector('caido')
    const b = boveda(); puente.usarBoveda(b)
    await configurar()
    expect(b.guardar).not.toHaveBeenCalled()
  })

  it('un fallo al guardar no impide configurar: la respuesta es la de siempre', async () => {
    armarLector('ok')
    const b = boveda(); b.guardar = vi.fn(() => false); puente.usarBoveda(b)
    const r = await configurar()
    expect(r.status).toBe(200)
    expect(r.json.dispositivo.ok).toBe(true)
  })
})

describe('restaurar tras un reinicio', () => {
  it('el aparato sale del archivo y /estado lo declara con `restaurado: true`', async () => {
    armarLector('ok')
    puente.usarBoveda(boveda(DISP))
    expect(puente.restaurarDeBoveda()).toBe(true)
    const e = await pedir('/estado')
    expect(e.json.restaurado).toBe(true)
    expect(e.json.dispositivo.ok).toBe(true)
    expect(e.json.dispositivo.modelo).toBe('DS-K1T342MFWX-E1')
  })

  it('con el aparato restaurado /eventos ya cobra, sin que nadie mande configuración', async () => {
    armarLector('ok')
    puente.usarBoveda(boveda(DISP)); puente.restaurarDeBoveda()
    const r = await pedir('/eventos?desde=1')
    expect(r.status).toBe(200)
    expect(r.json.eventos).toHaveLength(1)
  })

  it('cuando CafeteriaMS manda la configuración deja de ser "restaurado"', async () => {
    armarLector('ok')
    puente.usarBoveda(boveda(DISP)); puente.restaurarDeBoveda()
    await configurar()
    const e = await pedir('/estado')
    expect(e.json).not.toHaveProperty('restaurado')
  })
})

describe('🚨 el freno anti-bloqueo: una contraseña vieja restaurada NO debe bloquear al lector', () => {
  const restaurarVieja = () => {
    armarLector('auth')
    puente.usarBoveda(boveda({ ...DISP, clave: 'vieja' }))
    puente.restaurarDeBoveda()
  }

  it('tras el PRIMER 401 el puente deja de tocar el lector', async () => {
    restaurarVieja()
    const primero = await pedir('/estado')
    expect(primero.json.dispositivo).toEqual({ ok: false, motivo: 'auth' })
    const tras = llamadasAlLector
    expect(tras).toBeGreaterThan(0)                         // esa primera sí fue al lector

    // El navegador sondea cada 10 s: 30 sondeos ≈ 5 min sin ni UNA petición más al lector
    for (let i = 0; i < 15; i++) {
      await pedir('/estado')
      await pedir('/eventos?desde=1')
    }
    expect(llamadasAlLector).toBe(tras)
  })

  it('mientras está frenado /estado sigue diciendo `auth` y `restaurado` (para que CafeteriaMS lo muestre)', async () => {
    restaurarVieja()
    await pedir('/estado')
    const e = await pedir('/estado')
    expect(e.status).toBe(200)
    expect(e.json).toMatchObject({ puente: 'ok', dispositivo: { ok: false, motivo: 'auth' }, restaurado: true })
  })

  it('y /eventos contesta 401 con código `auth`, que es lo que el navegador entiende', async () => {
    restaurarVieja()
    await pedir('/estado')
    const r = await pedir('/eventos?desde=1')
    expect(r.status).toBe(401)
    expect(r.json.codigo).toBe('auth')
  })

  it('también se frena si el 401 llega primero por /eventos', async () => {
    restaurarVieja()
    const r = await pedir('/eventos?desde=1')
    expect(r.status).toBe(401)
    const tras = llamadasAlLector
    await pedir('/eventos?desde=1')
    await pedir('/estado')
    expect(llamadasAlLector).toBe(tras)
  })

  it('NO se borra ni se reescribe el archivo: un bloqueo temporal también da 401', async () => {
    armarLector('auth')
    const b = boveda({ ...DISP, clave: 'vieja' })
    puente.usarBoveda(b); puente.restaurarDeBoveda()
    await pedir('/estado'); await pedir('/estado')
    expect(b.guardar).not.toHaveBeenCalled()
  })

  it('una configuración NUEVA de CafeteriaMS levanta el freno y vuelve a funcionar', async () => {
    restaurarVieja()
    await pedir('/estado')
    expect((await pedir('/eventos?desde=1')).status).toBe(401)

    armarLector('ok')                                       // CafeteriaMS trae la contraseña vigente
    const r = await configurar()
    expect(r.json.dispositivo.ok).toBe(true)
    expect(llamadasAlLector).toBeGreaterThan(0)
    expect((await pedir('/eventos?desde=1')).status).toBe(200)
    expect(await pedir('/estado')).toMatchObject({ json: { dispositivo: { ok: true } } })
  })

  it('el freno NO aplica a un aparato que mandó CafeteriaMS: ahí la contraseña se corrige en CafeteriaMS y el sondeo sigue', async () => {
    armarLector('auth')
    puente.usarBoveda(null)
    await configurar({ ...DISP, clave: 'mal-en-cms' })      // viene de CafeteriaMS, no del archivo
    const antes = llamadasAlLector
    await pedir('/estado'); await pedir('/estado')
    expect(llamadasAlLector).toBeGreaterThan(antes)         // cada sondeo SÍ va al lector, como hoy
  })

  it('una restauración sana y luego un 5xx del lector NO frena (solo el 401 frena)', async () => {
    armarLector('ok')
    puente.usarBoveda(boveda(DISP)); puente.restaurarDeBoveda()
    respuestaLector = 'caido'
    await pedir('/estado')
    const antes = llamadasAlLector
    respuestaLector = 'ok'
    const e = await pedir('/estado')
    expect(llamadasAlLector).toBeGreaterThan(antes)
    expect(e.json.dispositivo.ok).toBe(true)
  })
})
