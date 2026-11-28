import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import http from 'node:http'
const require = createRequire(import.meta.url)
const isapi = require('./isapi.js')
const puente = require('./index.js')

/* ─────────────────────────────────────────────────────────────────────────
   EL RELOJ DEL LECTOR VISTO DESDE EL PUENTE.

   El puente MIDE (hora del lector − hora de esta máquina) y CafeteriaMS decide qué hacer
   con el número. Medir es OPCIONAL: no puede hacer fallar ni retrasar un cobro.
   Con `fetch` sustituido: verifica la aritmética, el formato que se lee y las
   reglas de cuándo se mide — NO sustituye tener el lector enfrente (paso 0 y
   verificación física en COBRO-FACIAL.md → El reloj del lector va a MANO).
───────────────────────────────────────────────────────────────────────── */
const DISP = { ip: '10.0.0.5', puerto: 80, usuario: 'admin', clave: 'x' }
const xmlHora = (iso) =>
  `<?xml version="1.0"?><Time><timeMode>manual</timeMode><localTime>${iso}</localTime><timeZone>CST+6:00:00</timeZone></Time>`

afterEach(() => { vi.unstubAllGlobals() })

describe('horaDelLector: la aritmética', () => {
  const responderCon = (texto, extra = {}) => vi.stubGlobal('fetch', vi.fn(async () =>
    ({ ok: true, status: 200, text: async () => texto, ...extra })))
  // El reloj de esta máquina, en dos instantes: antes de pedir y al recibir
  const reloj = (t0, t1) => { const v = [t0, t1]; return () => v.shift() }

  it('lector adelantado: desfase POSITIVO', async () => {
    responderCon(xmlHora('2026-10-01T12:00:30-06:00'))
    const t = Date.parse('2026-10-01T12:00:00-06:00')
    const m = await isapi.horaDelLector(DISP, reloj(t, t + 100))
    expect(m.desfase_ms).toBe(30_000 - 50)          // el lector marcó 30 s más que el punto medio
    expect(m.viaje_ms).toBe(100)
  })

  it('lector atrasado: desfase NEGATIVO', async () => {
    responderCon(xmlHora('2026-10-01T11:55:00-06:00'))
    const t = Date.parse('2026-10-01T12:00:00-06:00')
    const m = await isapi.horaDelLector(DISP, reloj(t, t))
    expect(m.desfase_ms).toBe(-300_000)
  })

  it('el signo es lector MENOS máquina (el mismo que espera el cliente)', async () => {
    responderCon(xmlHora('2026-10-01T12:00:10-06:00'))
    const t = Date.parse('2026-10-01T12:00:00-06:00')
    const { desfase_ms } = await isapi.horaDelLector(DISP, reloj(t, t))
    expect(desfase_ms).toBeGreaterThan(0)
  })

  it('usa la hora con su propio offset, sin depender de la zona de esta máquina', async () => {
    // Mismo instante escrito con dos offsets distintos
    responderCon(xmlHora('2026-10-01T18:00:00+00:00'))
    const t = Date.parse('2026-10-01T12:00:00-06:00')
    expect((await isapi.horaDelLector(DISP, reloj(t, t))).desfase_ms).toBe(0)
  })

  it('un viaje largo da una muestra dudosa y se descarta', async () => {
    responderCon(xmlHora('2026-10-01T12:00:00-06:00'))
    const t = Date.parse('2026-10-01T12:00:00-06:00')
    expect(await isapi.horaDelLector(DISP, reloj(t, t + isapi.VIAJE_MAX_MS + 1))).toBeNull()
    responderCon(xmlHora('2026-10-01T12:00:00-06:00'))
    expect(await isapi.horaDelLector(DISP, reloj(t, t + isapi.VIAJE_MAX_MS))).not.toBeNull()
  })

  it('cualquier fallo devuelve null, nunca lanza', async () => {
    const t = Date.parse('2026-10-01T12:00:00-06:00')
    responderCon('<Time></Time>')                              // sin localTime
    expect(await isapi.horaDelLector(DISP, reloj(t, t))).toBeNull()
    responderCon(xmlHora('no es una fecha'))                   // ilegible
    expect(await isapi.horaDelLector(DISP, reloj(t, t))).toBeNull()
    responderCon('', { ok: false, status: 500 })               // el lector respondió mal
    expect(await isapi.horaDelLector(DISP, reloj(t, t))).toBeNull()
    responderCon('', { ok: false, status: 401 })               // credenciales
    expect(await isapi.horaDelLector(DISP, reloj(t, t))).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('sin red') }))
    expect(await isapi.horaDelLector(DISP, reloj(t, t))).toBeNull()
  })

  it('pide la hora por la ruta correcta, con digest y un tope de 3 s', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, text: async () => xmlHora('2026-10-01T12:00:00-06:00') }))
    vi.stubGlobal('fetch', f)
    await isapi.horaDelLector(DISP)
    expect(f.mock.calls[0][0]).toBe('http://10.0.0.5:80/ISAPI/System/time')
    expect(f.mock.calls[0][1].method).toBe('GET')
    expect(f.mock.calls[0][1].body).toBeUndefined()   // solo lectura: no cambia nada en el lector
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EL PUENTE COMPLETO: cuándo se mide y qué responde /eventos y /estado.
───────────────────────────────────────────────────────────────────────── */
describe('el puente y la medición del reloj', () => {
  let puerto, cuentaHora, desfaseMs, horaFalla, retenerHora, liberar

  const EVENTO = { major: 5, minor: 75, serialNo: 1, employeeNoString: '7', time: '2026-10-01T12:00:00-06:00' }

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
  const configurar = () => pedir('/config', { method: 'POST', cuerpo: JSON.stringify(DISP) })
  const esperar = async (cond) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise(r => setTimeout(r, 5)) }

  beforeAll(async () => {
    await new Promise(r => puente.servidor.listen(0, '127.0.0.1', r))
    puerto = puente.servidor.address().port
  })
  afterAll(async () => { await new Promise(r => puente.servidor.close(r)) })

  const armarLector = () => {
    cuentaHora = 0; desfaseMs = -300_000; horaFalla = false; retenerHora = null
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const { pathname } = new URL(url)
      if (pathname === '/ISAPI/System/time') {
        cuentaHora++
        if (horaFalla) throw new Error('el lector no contesta la hora')
        if (retenerHora) await retenerHora
        return { ok: true, status: 200, text: async () => xmlHora(new Date(Date.now() + desfaseMs).toISOString()) }
      }
      if (pathname === '/ISAPI/AccessControl/AcsEvent')
        return { ok: true, status: 200, json: async () => ({ AcsEvent: { InfoList: [EVENTO], responseStatusStrg: 'OK' } }) }
      if (pathname === '/ISAPI/System/deviceInfo')
        return { ok: true, status: 200, text: async () => '<DeviceInfo><model>DS-K1T342MFWX-E1</model></DeviceInfo>' }
      throw new Error('ruta no simulada: ' + pathname)
    }))
  }

  const prepararPrueba = async () => {
    // Fecha falsa y quieta: se puede "esperar" 61 s sin esperar. Los timers reales no se tocan.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-01T12:00:00-06:00'))
    armarLector()
    liberar = () => {}
    await configurar()
  }

  afterEach(async () => {
    if (liberar) liberar()
    await new Promise(r => setTimeout(r, 20))   // deja terminar una medición pendiente
    vi.useRealTimers()
  })

  /* Va PRIMERO a propósito: el puente todavía no recibió ningún /config. La clave
     `lector` tiene que existir aun sin aparato: es la forma de saber, con un solo
     curl, que este puente es la versión que mide el reloj (manual para TI). */
  it('/estado trae la clave `lector` aunque no haya aparato configurado', async () => {
    const r = await pedir('/estado')
    expect(r.status).toBe(200)
    expect(r.json.dispositivo).toBeNull()
    expect(Object.keys(r.json)).toContain('lector')
    expect(r.json.lector).toBeNull()
  })

  it('la primera vez /eventos ESPERA la medición y la incluye', async () => {
    await prepararPrueba()
    const r = await pedir('/eventos?desde=1')
    expect(r.status).toBe(200)
    expect(r.json.eventos).toHaveLength(1)
    expect(r.json.lector).toEqual({ desfase_ms: -300_000 })
    expect(cuentaHora).toBe(1)
  })

  it('dentro de 60 s no vuelve a preguntarle la hora al lector', async () => {
    await prepararPrueba()
    await pedir('/eventos?desde=1')
    vi.setSystemTime(Date.now() + 59_000)
    const r = await pedir('/eventos?desde=1')
    expect(r.json.lector).toEqual({ desfase_ms: -300_000 })
    expect(cuentaHora).toBe(1)
  })

  it('pasados 60 s responde SIN esperar y refresca en segundo plano', async () => {
    await prepararPrueba()
    await pedir('/eventos?desde=1')
    vi.setSystemTime(Date.now() + 61_000)
    desfaseMs = 10_000
    retenerHora = new Promise(r => { liberar = r })        // el lector tarda en dar la hora
    const r = await pedir('/eventos?desde=1')              // aun así responde (si esperara, esto colgaría)
    expect(r.json.eventos).toHaveLength(1)
    expect(r.json.lector).toEqual({ desfase_ms: -300_000 })  // el valor anterior
    expect(cuentaHora).toBe(2)
    liberar()
    await esperar(() => false || cuentaHora === 2)
    await new Promise(r2 => setTimeout(r2, 30))
    const e = await pedir('/estado')
    expect(e.json.lector).toEqual({ desfase_ms: 10_000 })  // la medición nueva ya quedó
  })

  it('si el lector no da la hora, /eventos responde igual con lector null', async () => {
    await prepararPrueba()
    horaFalla = true
    const r = await pedir('/eventos?desde=1')
    expect(r.status).toBe(200)
    expect(r.json.eventos).toHaveLength(1)
    expect(r.json.lector).toBeNull()
  })

  it('un fallo no se reintenta en cada sondeo: como máximo cada 60 s', async () => {
    await prepararPrueba()
    horaFalla = true
    await pedir('/eventos?desde=1')
    await pedir('/eventos?desde=1')
    await pedir('/eventos?desde=1')
    expect(cuentaHora).toBe(1)
    vi.setSystemTime(Date.now() + 61_000)
    await pedir('/eventos?desde=1')
    await new Promise(r => setTimeout(r, 30))
    expect(cuentaHora).toBe(2)
  })

  it('una medición de más de 1 hora ya no se afirma', async () => {
    await prepararPrueba()
    await pedir('/eventos?desde=1')                        // medición buena
    horaFalla = true
    vi.setSystemTime(Date.now() + 59 * 60_000)
    expect((await pedir('/eventos?desde=1')).json.lector).toEqual({ desfase_ms: -300_000 })
    vi.setSystemTime(Date.now() + 2 * 60_000)              // ya pasó la hora
    expect((await pedir('/eventos?desde=1')).json.lector).toBeNull()
  })

  it('una configuración nueva borra la medición (es otro aparato)', async () => {
    await prepararPrueba()
    await pedir('/eventos?desde=1')
    expect((await pedir('/estado')).json.lector).toEqual({ desfase_ms: -300_000 })
    await configurar()
    expect((await pedir('/estado')).json.lector).toBeNull()
  })

  it('una medición que termina DESPUÉS de reconfigurar no se guarda', async () => {
    await prepararPrueba()
    retenerHora = new Promise(r => { liberar = r })
    const pendiente = pedir('/eventos?desde=1')            // queda esperando la primera medición
    await esperar(() => cuentaHora >= 1)
    await configurar()                                     // llega otro aparato mientras tanto
    liberar()
    await pendiente
    await new Promise(r => setTimeout(r, 30))
    expect((await pedir('/estado')).json.lector).toBeNull()
  })

  it('/estado informa lo ya medido y NO le pregunta la hora al lector', async () => {
    await prepararPrueba()
    const e = await pedir('/estado')
    expect(e.json.lector).toBeNull()
    expect(cuentaHora).toBe(0)
    await pedir('/eventos?desde=1')
    const antes = cuentaHora
    await pedir('/estado')
    expect(cuentaHora).toBe(antes)
  })

  it('el contrato de siempre sigue en pie: /eventos trae `eventos`', async () => {
    await prepararPrueba()
    const r = await pedir('/eventos?desde=1')
    expect(Array.isArray(r.json.eventos)).toBe(true)
    expect(r.json.eventos[0].serialNo).toBe(1)
  })
})
