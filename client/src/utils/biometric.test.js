import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { BiometricService, BIO_STATUS, TOPE_ENUMERAR_MS, esServicioCaido } from './biometric'

/* B11 (27-sep-2026): tras suspender el equipo, la huella no cobraba hasta un F5.
   El SDK real no corre en node; este doble reproduce lo que se midió en el
   kiosco: el canal muere (`onCommunicationFailed`), el SDK abre uno nuevo solo,
   y como el lector nunca salió del USB no vuelve a llegar `onDeviceConnected`. */
let creadas, respuesta, arranque
class WebApiFalsa {
  constructor() { creadas.push(this); this.enumeraciones = 0 }
  enumerateDevices() { this.enumeraciones++; return respuesta() }
  startAcquisition() { return arranque() }
  stopAcquisition() { return Promise.resolve() }
}

beforeEach(() => {
  creadas = []
  respuesta = () => Promise.resolve(['lector-1'])
  arranque = () => Promise.resolve()
  globalThis.window = { Fingerprint: { WebApi: WebApiFalsa } }
})
afterEach(() => { delete globalThis.window; vi.useRealTimers() })

const conectado = async () => {
  const svc = new BiometricService()
  await svc.connect()
  expect(svc.status).toBe(BIO_STATUS.READY)
  return svc
}

describe('BiometricService.connect — recuperarse de una falla de comunicación (B11)', () => {
  it('tras onCommunicationFailed, el siguiente connect vuelve a READY sin crear otra conexión', async () => {
    const svc = await conectado()
    creadas[0].onCommunicationFailed()
    expect(svc.status).toBe(BIO_STATUS.DISCONNECTED)

    await svc.connect()   // lo que hace el ciclo del lector cada 2.5 s

    expect(svc.status).toBe(BIO_STATUS.READY)
    expect(svc.deviceId).toBe('lector-1')
    expect(creadas).toHaveLength(1)   // se reusa el canal que el SDK ya repuso
  })

  it('con el servicio todavía caído se queda en DISCONNECTED y no truena', async () => {
    const svc = await conectado()
    creadas[0].onCommunicationFailed()
    respuesta = () => Promise.reject(new Error('sin servicio'))

    await expect(svc.connect()).resolves.toBeUndefined()
    expect(svc.status).toBe(BIO_STATUS.DISCONNECTED)

    respuesta = () => Promise.resolve(['lector-1'])   // el servicio volvió
    await svc.connect()
    expect(svc.status).toBe(BIO_STATUS.READY)
  })

  it('un canal que no contesta NO cuelga al ciclo: pasado el tope sigue en DISCONNECTED', async () => {
    vi.useFakeTimers()
    const svc = await conectado()
    creadas[0].onCommunicationFailed()
    respuesta = () => new Promise(() => { })   // nunca resuelve

    const intento = svc.connect()
    await vi.advanceTimersByTimeAsync(TOPE_ENUMERAR_MS)
    await expect(intento).resolves.toBeUndefined()
    expect(svc.status).toBe(BIO_STATUS.DISCONNECTED)
  })

  it('también sale de ERROR', async () => {
    const svc = await conectado()
    creadas[0].onErrorOccurred({ error: 1 })
    expect(svc.status).toBe(BIO_STATUS.ERROR)
    await svc.connect()
    expect(svc.status).toBe(BIO_STATUS.READY)
  })

  it('en READY no vuelve a preguntar: el ciclo llama connect() antes de CADA captura', async () => {
    const svc = await conectado()
    await svc.connect()
    await svc.connect()
    expect(creadas[0].enumeraciones).toBe(1)
  })

  /* Cambió el 27-sep-2026: antes se fijaba que en NO_DEVICE NO se preguntara,
     porque de ahí sacaba el aviso del SDK (B9). En la espera moderna Windows
     retiró el lector y el SDK nunca avisó el regreso: hace falta preguntar. */
  it('sin lector (NO_DEVICE) pregunta en cada ciclo y sale cuando el servicio lo vuelve a ver', async () => {
    respuesta = () => Promise.resolve([])
    const svc = new BiometricService()
    await svc.connect()
    expect(svc.status).toBe(BIO_STATUS.NO_DEVICE)
    await svc.connect()                       // cable todavía fuera
    expect(svc.status).toBe(BIO_STATUS.NO_DEVICE)
    respuesta = () => Promise.resolve(['lector-1'])
    await svc.connect()
    expect(svc.status).toBe(BIO_STATUS.READY)
    expect(creadas[0].enumeraciones).toBe(3)
    expect(creadas).toHaveLength(1)
  })

  /* El caso real (B6b-1, prueba 3): Windows retira el lector en la espera
     moderna, llega onDeviceDisconnected, y al volver NO llega onDeviceConnected. */
  it('lector retirado por Windows y sin aviso de regreso: vuelve a READY solo', async () => {
    const svc = await conectado()
    creadas[0].onDeviceDisconnected()
    expect(svc.status).toBe(BIO_STATUS.NO_DEVICE)
    await svc.connect()
    expect(svc.status).toBe(BIO_STATUS.READY)
    expect(svc.deviceId).toBe('lector-1')
  })

  /* 🚨 La carrera: una respuesta "sí hay lector" que llega DESPUÉS de que el
     SDK avisó la desconexión no debe pisar el aviso — dejaría READY con el
     cable fuera, y en READY ya no se vuelve a preguntar. */
  it('si el SDK avisa mientras se pregunta, gana el aviso', async () => {
    respuesta = () => Promise.resolve([])
    const svc = new BiometricService()
    await svc.connect()
    let contestar
    respuesta = () => new Promise(ok => { contestar = ok })
    const intento = svc.connect()
    creadas[0].onDeviceConnected({ deviceUid: 'lector-1' })
    creadas[0].onDeviceDisconnected()        // se cayó otra vez antes de la respuesta
    contestar(['lector-1'])                  // respuesta vieja
    await intento
    expect(svc.status).toBe(BIO_STATUS.NO_DEVICE)
    expect(svc.deviceId).toBe(null)
  })

  it('y un fallo viejo de la pregunta tampoco pisa un aviso de reconexión', async () => {
    const svc = await conectado()
    creadas[0].onCommunicationFailed()
    let fallar
    respuesta = () => new Promise((_, ko) => { fallar = ko })
    const intento = svc.connect()
    creadas[0].onDeviceConnected({ deviceUid: 'lector-1' })
    fallar(new Error('canal viejo'))
    await intento
    expect(svc.status).toBe(BIO_STATUS.READY)
  })

  /* La marca es lo que el Scanner usa para callar la tarjeta roja: el panel
     del lector ya dice "Servicio biométrico desconectado" y, a diferencia de la
     tarjeta, se actualiza solo al recuperarse. */
  it('la captura que corta una falla de comunicación sale marcada como servicioCaido', async () => {
    const svc = await conectado()
    const captura = svc.capture(60_000)
    creadas[0].onCommunicationFailed()
    await expect(captura).rejects.toMatchObject({ servicioCaido: true })
  })

  /* 🚨 Y SOLO esa. "Lector no disponible" no debe marcarse: callarla dejaría
     una terminal muerta con el panel diciendo "Coloca el dedo". */
  it('los demás errores del lector NO llevan la marca', async () => {
    const svc = await conectado()
    svc._deviceId = null
    await expect(svc.capture(60_000)).rejects.not.toHaveProperty('servicioCaido')

    const svc2 = await conectado()
    const captura = svc2.capture(60_000)
    creadas[1].onErrorOccurred({ error: 1 })
    await expect(captura).rejects.not.toHaveProperty('servicioCaido')
  })

  it('una respuesta que llega tarde no revive un servicio ya desconectado a mano', async () => {
    const svc = await conectado()
    creadas[0].onCommunicationFailed()
    let contestar
    respuesta = () => new Promise(ok => { contestar = ok })
    const intento = svc.connect()
    svc.disconnect()
    contestar(['lector-1'])
    await intento
    expect(svc.status).toBe(BIO_STATUS.DISCONNECTED)
  })
})

/* P9 (28-sep-2026): con DpHost detenido y el canal del navegador vivo, el SDK
   responde "StartAcquisition: 800706ba" a cada intento. Antes capture()
   regresaba a READY: panel en "Coloca el dedo" y un código rojo que nadie
   entiende. Y en ese estado la pregunta por el lector TAMBIÉN falla (medido),
   que es lo que permite pasar a DISCONNECTED sin que el panel parpadee. */
describe('servicio del lector caído con el canal vivo (800706ba)', () => {
  const caido = (metodo) => () => Promise.reject(new Error(`${metodo}: 800706ba`))

  it('la captura pasa a DISCONNECTED y el error sale marcado servicioCaido', async () => {
    const svc = await conectado()
    arranque = caido('StartAcquisition')
    await expect(svc.capture(60_000)).rejects.toMatchObject({
      servicioCaido: true, message: 'StartAcquisition: 800706ba',
    })
    expect(svc.status).toBe(BIO_STATUS.DISCONNECTED)
  })

  it('mientras el servicio siga caído, connect() lo deja FIJO en DISCONNECTED (sin parpadeo)', async () => {
    const svc = await conectado()
    arranque = caido('StartAcquisition')
    await svc.capture(60_000).catch(() => {})
    respuesta = caido('EnumerateDevices')
    for (let i = 0; i < 3; i++) {
      await svc.connect()
      expect(svc.status).toBe(BIO_STATUS.DISCONNECTED)
    }
  })

  it('al volver el servicio, connect() regresa a READY y se puede capturar otra vez', async () => {
    const svc = await conectado()
    arranque = caido('StartAcquisition')
    await svc.capture(60_000).catch(() => {})
    respuesta = () => Promise.resolve(['lector-1'])
    arranque = () => Promise.resolve()
    await svc.connect()
    expect(svc.status).toBe(BIO_STATUS.READY)
    svc.capture(60_000).catch(() => {})
    expect(svc.status).toBe(BIO_STATUS.CAPTURING)
    svc.cancelCapture()
  })

  it('cualquier OTRO fallo al arrancar sigue como siempre: READY y sin marca', async () => {
    const svc = await conectado()
    arranque = () => Promise.reject(new Error('StartAcquisition: 80004005'))
    const e = await svc.capture(60_000).catch(x => x)
    expect(e).not.toHaveProperty('servicioCaido')
    expect(svc.status).toBe(BIO_STATUS.READY)
  })
})

describe('esServicioCaido — solo el código medido', () => {
  it('reconoce 800706ba, sin importar mayúsculas ni el método', () => {
    expect(esServicioCaido(new Error('StartAcquisition: 800706ba'))).toBe(true)
    expect(esServicioCaido(new Error('EnumerateDevices: 800706BA'))).toBe(true)
  })
  it('no reconoce otros códigos, mensajes propios ni valores vacíos', () => {
    for (const m of ['StartAcquisition: 800706be', 'StartAcquisition: 80004005',
                     'Lector no disponible', 'Servicio biométrico no disponible — verifica HID',
                     'StartAcquisition: 1800706ba', 'StartAcquisition: 800706ba1'])
      expect(esServicioCaido(new Error(m)), m).toBe(false)
    expect(esServicioCaido(null)).toBe(false)
    expect(esServicioCaido({})).toBe(false)
  })
})
