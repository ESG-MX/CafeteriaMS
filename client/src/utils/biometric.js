/**
 * Biometric utility — DigitalPersona 4500
 *
 * CAPTURA: SDK oficial @digitalpersona/fingerprint (global `Fingerprint.WebApi`)
 *   cargado como script clásico en index.html junto con websdk.client.ui.min.js.
 *   El WebSdk habla con el servicio local HID (DpHostW) en https://127.0.0.1:52181
 *   usando su propio handshake cifrado (get_connection + SRP/AES) — por eso no
 *   se puede implementar a mano con un WebSocket directo.
 *
 * MATCHING: nbis-js (NIST NBIS compilado a WebAssembly — mindtct + bozorth3).
 *   Funciona 100% en el navegador, sin dependencias nativas en el servidor.
 *   Las huellas se capturan en formato Compressed (WSQ) que es el formato de
 *   entrada que espera NBIS.
 *
 * Flujo de enrolamiento: capture() → WSQ base64 → se guarda en employees.biometric_template
 * Flujo de identificación: capture() → identifyFingerprint(wsq, templates) → employee id
 */
// El comparador NBIS (WASM ~270 KB) se carga dinámicamente — solo en las
// pantallas que usan biométrico, no en toda la app.
//
// Umbral de coincidencia bozorth. El default de nbis-js es 40 (estricto), que
// rechaza capturas válidas del mismo dedo en el lector 4500. Lo bajamos para
// tolerar la variación natural entre lecturas. Calíbralo con los puntajes que
// muestra el panel de enrolamiento (Diagnóstico).
let MATCH_THRESHOLD = 21

/* 🚨 EL FALLO DE CARGA SE MARCA, porque NO se puede reintentar.
   Cuando un `import()` dinámico falla al DESCARGAR, el navegador guarda esa
   falla en su module map y la reutiliza el resto de la vida del documento:
   volver a llamarlo devuelve el rechazo cacheado sin salir a la red. Limpiar
   nuestra promesa no alcanza —se verificó en una prueba con el chunk
   bloqueado: el reintento no generó ni una petición—, así que la única salida
   real es recargar la pestaña.
   Por eso el error va ETIQUETADO: la pantalla tiene que poder decir "recarga
   la terminal" en vez del mensaje genérico de red, que manda a revisar el
   enlace cuando el enlace no es el problema. */
const errorDeCarga = (e) => Object.assign(
  new Error('El comparador de huellas no se pudo cargar'),
  { nbisNoCargo: true, causa: e?.message })

/* Carga única del módulo parcheado y fija el umbral actual.
   La promesa rechazada NO se conserva: para un fallo de evaluación (no de
   descarga) el reintento sí sirve, y ahí sí se recupera solo. */
let _nbisPromise = null
function loadNbis() {
  if (!_nbisPromise) {
    _nbisPromise = import('../vendor/nbis-js.patched.js')
      .then(m => {
        m.setBozorthThreshold(MATCH_THRESHOLD)
        return m
      })
      .catch(e => {
        _nbisPromise = null
        throw errorDeCarga(e)
      })
  }
  return _nbisPromise
}

/* Baja el comparador ANTES de la primera huella. Sin esto, el chunk se pide en
   el primer dedo del turno: si justo ahí no hay enlace, el module map del
   navegador se envenena y el biométrico queda muerto hasta recargar.
   ⚠️ Quien la llame debe hacerlo SOLO con enlace. Precargar durante un corte
   adelanta el envenenamiento en vez de evitarlo. */
export const precargarNbis = () => loadNbis()

// Permite ajustar el umbral en caliente (lo usamos al calibrar)
export function setMatchThreshold(n) {
  MATCH_THRESHOLD = n
  // El umbral queda guardado igual; si el módulo no carga, lo dirá quien cobre.
  loadNbis().then(m => m.setBozorthThreshold(n)).catch(() => { })
}
export function getMatchThreshold() { return MATCH_THRESHOLD }

// SampleFormat.Compressed = 3 → imagen WSQ (formato de entrada de NBIS)
const SAMPLE_FORMAT_WSQ = 3

/* Cuánto se espera a que el servicio local diga qué lectores hay. Contesta en
   milisegundos (es la misma máquina); más que esto es un canal muerto. */
export const TOPE_ENUMERAR_MS = 5000

export const BIO_STATUS = {
  DISCONNECTED: 'disconnected',
  CONNECTING:   'connecting',
  READY:        'ready',
  NO_DEVICE:    'no_device',
  CAPTURING:    'capturing',
  ERROR:        'error',
}

/* 800706ba = RPC_S_SERVER_UNAVAILABLE: el navegador sigue hablando con
   DigitalPersona, pero este ya no alcanza al servicio que controla el lector
   (DpHost detenido o caído). El SDK solo lo da en el TEXTO del error
   ("StartAcquisition: 800706ba"), así que se reconoce aquí y en ningún otro
   lado. Solo este código: los demás de la familia no se midieron y se quedan
   como siempre. */
const RPC_NO_DISPONIBLE = /(^|[^0-9a-f])800706ba([^0-9a-f]|$)/i
export const esServicioCaido = (err) => RPC_NO_DISPONIBLE.test(err?.message || '')

/* Estados de los que el lector puede volver sin que el SDK lo avise: en ellos
   `connect()` vuelve a preguntar. Ver BiometricService.connect. */
const RECUPERABLES = Object.freeze([
  BIO_STATUS.DISCONNECTED, BIO_STATUS.ERROR, BIO_STATUS.NO_DEVICE,
])

// Mensajes de calidad de captura (Fingerprint.QualityCode) — guían al usuario
// para que coloque bien el dedo y el lector logre producir una muestra
export const QUALITY_HINTS = {
  0:  '',                              // Good — sin mensaje, la captura procede
  1:  'No se detecta el dedo',         // NoImage
  2:  'Presiona un poco más fuerte',   // TooLight
  3:  'Limpia el lector y reintenta',  // TooDark
  4:  'Limpia el dedo y reintenta',    // TooNoisy
  5:  'Presiona con firmeza',          // LowContrast
  6:  'Cubre más el sensor',           // NotEnoughFeatures
  7:  'Centra el dedo',                // NotCentered
  8:  'Coloca bien el dedo',           // NotAFinger
  9:  'Baja un poco el dedo',          // TooHigh
  10: 'Sube un poco el dedo',          // TooLow
  11: 'Mueve el dedo a la derecha',    // TooLeft
  12: 'Mueve el dedo a la izquierda',  // TooRight
}

// base64url (DigitalPersona) → base64 estándar (nbis-js)
function b64UrlToB64(s) {
  let out = s.replace(/-/g, '+').replace(/_/g, '/')
  while (out.length % 4) out += '='
  return out
}

// Identifica el formato real de los bytes por su firma (magic bytes)
function sniffFormat(b64) {
  let head
  try { head = atob(b64).slice(0, 8) } catch { return 'base64 inválido' }
  const b = [...head].map(c => c.charCodeAt(0))
  if (b[0] === 0xFF && b[1] === 0xA0) return 'WSQ'
  if (b[0] === 0x89 && b[1] === 0x50) return 'PNG'
  if (b[0] === 0xFF && b[1] === 0xD8) return 'JPEG'
  if (b[0] === 0xFF && b[1] === 0x4F) return 'JPEG2000'
  if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x00 && b[3] === 0x0C) return 'JPEG2000'
  if (head.startsWith('FMR') || head.startsWith('FMD')) return 'FMD'
  if (head[0] === '{' || head[0] === '[') return 'JSON'
  return `desconocido (${b.slice(0, 4).map(x => x.toString(16).padStart(2, '0')).join(' ')})`
}

// Extrae el WSQ base64 de la estructura de samples del SDK.
// `samples` llega como JSON string; cada sample puede ser un string b64url
// directo o un objeto { Header, Data } con posible JSON anidado.
// Devuelve { b64, format } — format 'WSQ' es el único válido para NBIS.
function extractSample(samplesRaw) {
  let samples = samplesRaw
  if (typeof samples === 'string') {
    try { samples = JSON.parse(samples) } catch { samples = [samples] }
  }
  if (!Array.isArray(samples) || !samples.length) return { b64: null, format: 'sin muestras' }

  let candidate = samples[0]
  // Desenvolver los niveles de { Data } / JSON anidado.
  // Formato Compressed real: [{ Header, Data }] → Data = b64url de un JSON
  // { Format, Data } → Data = b64url del WSQ → son 4 desenvolturas
  for (let depth = 0; depth < 6; depth++) {
    if (candidate && typeof candidate === 'object' && candidate.Data) {
      candidate = candidate.Data
      continue
    }
    if (typeof candidate === 'string') {
      const b64 = b64UrlToB64(candidate)
      const format = sniffFormat(b64)
      if (format === 'JSON') {
        try { candidate = JSON.parse(atob(b64)); continue } catch { /* no era JSON */ }
      }
      return { b64, format }
    }
    break
  }
  return { b64: null, format: 'estructura no reconocida' }
}

// ─────────────────────────────────────────────────────────────────────────────
// BiometricService — envuelve Fingerprint.WebApi (SDK oficial)
// ─────────────────────────────────────────────────────────────────────────────
export class BiometricService {
  constructor() {
    this._api       = null
    this._deviceId  = null
    this._status    = BIO_STATUS.DISCONNECTED
    this._listeners = new Set()
    this._qualityListeners = new Set()
    this._pending   = null   // { resolve, reject } de la captura en curso
    /* Cuántos avisos ha dado el SDK. Si cambia mientras `_enumerar` espera su
       respuesta, esa respuesta ya es vieja: manda el aviso. */
    this._avisos    = 0
  }

  get status()   { return this._status }
  get deviceId() { return this._deviceId }

  onStatusChange(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  // Notifica el código de calidad de cada intento de captura (para guiar al usuario)
  onQuality(fn) {
    this._qualityListeners.add(fn)
    return () => this._qualityListeners.delete(fn)
  }

  _emit(status) {
    this._status = status
    this._listeners.forEach(fn => fn(status))
  }

  _emitQuality(code) {
    this._qualityListeners.forEach(fn => fn(code))
  }

  async connect() {
    /* 🚨 Con la conexión ya creada NO basta con regresar: tras una falla de
       comunicación hay que VOLVER A PREGUNTAR por el lector (B11, 27-sep-2026).
       Al suspenderse el equipo muere el canal con el servicio local y el SDK
       avisa `onCommunicationFailed`. Al despertar el SDK abre un canal nuevo
       por su cuenta, pero como el lector nunca se desconectó del USB NO vuelve
       a anunciar `onDeviceConnected`: nada regresaba el estado a READY, el
       ciclo nunca armaba la captura y la terminal se quedaba en "Servicio
       biométrico desconectado" —con el servicio corriendo— hasta un F5.
       🚨 Y también en NO_DEVICE (27-sep-2026, B6b-1 prueba 3): en la espera
       moderna Windows RETIRA el lector USB para ahorrar energía (USBHUB3 196)
       y al salir lo vuelve a enumerar, pero el SDK no avisó el regreso. El
       servicio sí lo veía —`enumerateDevices()` devolvía su id— y CafeteriaMS se quedó
       en "Lector no detectado" hasta desconectar el cable. El aviso del SDK
       sigue siendo la vía normal (B9); esto es el respaldo.
       No en READY/CAPTURING/CONNECTING: ahí correría en cada ciclo. */
    if (this._api) {
      if (RECUPERABLES.includes(this._status)) await this._enumerar()
      return
    }
    if (typeof window.Fingerprint === 'undefined' || !window.Fingerprint.WebApi) {
      this._emit(BIO_STATUS.ERROR)
      throw new Error('SDK de huella no cargado — revisa los scripts /dp/ en index.html')
    }

    this._emit(BIO_STATUS.CONNECTING)
    const api = new window.Fingerprint.WebApi()
    this._api = api

    api.onDeviceConnected = (e) => {
      this._avisos++
      this._deviceId = e.deviceUid
      if (this._status !== BIO_STATUS.CAPTURING) this._emit(BIO_STATUS.READY)
    }

    api.onDeviceDisconnected = () => {
      this._avisos++
      this._deviceId = null
      this._resolvePending(null, new Error('Lector desconectado'))
      this._emit(BIO_STATUS.NO_DEVICE)
    }

    /* 🔑 El error va MARCADO (`servicioCaido`) para que el Scanner lo reconozca
       por su ORIGEN y no por el texto: ahí se calla y lo dice el panel del
       lector, que sí se actualiza al recuperarse. Por texto, "no disponible"
       también atraparía "Lector no disponible" y callaría una terminal muerta
       que se ve lista. Ver useLectorHuella.js → el catch del ciclo. */
    api.onCommunicationFailed = () => {
      this._avisos++
      this._resolvePending(null, Object.assign(
        new Error('Servicio biométrico no disponible — verifica HID Authentication Device Client'),
        { servicioCaido: true }))
      this._emit(BIO_STATUS.DISCONNECTED)
    }

    api.onErrorOccurred = (e) => {
      this._avisos++
      this._resolvePending(null, new Error(`Error del lector (0x${(e?.error ?? 0).toString(16)})`))
      this._emit(BIO_STATUS.ERROR)
    }

    // Calidad de cada intento — un código != 0 significa mala colocación
    api.onQualityReported = (e) => {
      this._emitQuality(e?.quality ?? 0)
    }

    api.onSamplesAcquired = (e) => {
      if (!this._pending) return
      const { b64, format } = extractSample(e.samples)
      api.stopAcquisition(this._deviceId).catch(() => {})
      console.debug(`[biometric] muestra capturada — formato: ${format}, bytes: ${b64 ? Math.round(b64.length * 0.75) : 0}`)
      if (b64 && format === 'WSQ') {
        this._emit(BIO_STATUS.READY)
        this._resolvePending(b64)
      } else {
        // Log de la estructura cruda para diagnosticar formatos inesperados
        console.warn('[biometric] estructura de samples no reconocida:', String(e.samples).slice(0, 500))
        this._emit(BIO_STATUS.ERROR)
        this._resolvePending(null, new Error(`El lector entregó formato ${format} — se esperaba WSQ`))
      }
    }

    await this._enumerar()
  }

  /* ⚠️ Con TOPE: si el canal está muerto la promesa del SDK puede no resolver
     nunca, y el ciclo del lector espera a `connect()` antes de rearmarse —
     colgado ahí, no vuelve a intentar jamás. Pasado el tope se queda en
     DISCONNECTED y el siguiente ciclo pregunta de nuevo.
     🚨 Si el SDK AVISÓ algo mientras se esperaba la respuesta, gana el aviso:
     es más reciente. Sin esto, un "sí hay lector" que llega después de
     `onDeviceDisconnected` dejaba READY con el lector fuera, y en READY ya no
     se vuelve a preguntar — cada intento fallaba hasta reconectar el cable.
     Preguntar en NO_DEVICE (cada ciclo con el cable fuera) lo volvía probable. */
  async _enumerar() {
    const api = this._api
    const avisosAntes = this._avisos
    let tope
    try {
      const devices = await Promise.race([
        api.enumerateDevices(),
        new Promise((_, ko) => { tope = setTimeout(() => ko(new Error('tope')), TOPE_ENUMERAR_MS) }),
      ])
      if (this._api !== api) return   // se desconectó mientras tanto
      if (this._avisos !== avisosAntes) return   // el SDK habló mientras tanto
      if (devices?.length > 0) {
        this._deviceId = devices[0]
        this._emit(BIO_STATUS.READY)
      } else {
        this._emit(BIO_STATUS.NO_DEVICE)
      }
    } catch {
      // enumerate falla si el servicio local no está corriendo
      if (this._api === api && this._avisos === avisosAntes) this._emit(BIO_STATUS.DISCONNECTED)
    } finally {
      clearTimeout(tope)
    }
  }

  _resolvePending(value, err) {
    if (!this._pending) return
    const { resolve, reject } = this._pending
    this._pending = null
    if (err) reject(err)
    else resolve(value)
  }

  /** Captura una huella y devuelve la imagen WSQ en base64 estándar */
  capture(timeoutMs = 30_000) {
    if (!this._api)     return Promise.reject(new Error('Servicio no conectado'))
    if (!this._deviceId) return Promise.reject(new Error('Lector no disponible'))
    if (this._pending)  return Promise.reject(new Error('Captura ya en progreso'))

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending = null
        this._api?.stopAcquisition(this._deviceId).catch(() => {})
        this._emit(BIO_STATUS.READY)
        reject(new Error('Tiempo de espera agotado — no se detectó el dedo'))
      }, timeoutMs)

      this._pending = {
        resolve: (wsq) => { clearTimeout(timer); resolve(wsq) },
        reject:  (err) => { clearTimeout(timer); reject(err)  },
      }

      this._emit(BIO_STATUS.CAPTURING)
      this._api.startAcquisition(SAMPLE_FORMAT_WSQ, this._deviceId)
        .catch(err => {
          clearTimeout(timer)
          this._pending = null
          /* 🚨 Con el servicio del lector caído y el canal vivo, regresar a READY
             dejaba el panel en "Coloca el dedo" y un "800706ba" rojo en cada
             intento (P9, 28-sep-2026). En DISCONNECTED lo dice el panel y
             `connect()` vuelve a preguntar hasta que el servicio regrese; no
             parpadea porque en ese estado la pregunta también falla (medido).
             Cualquier otro fallo sigue como siempre. */
          if (esServicioCaido(err)) {
            this._emit(BIO_STATUS.DISCONNECTED)
            reject(Object.assign(err, { servicioCaido: true }))
          } else {
            this._emit(BIO_STATUS.READY)
            reject(err)
          }
        })
    })
  }

  cancelCapture() {
    if (!this._pending) return
    this._resolvePending(null, new Error('Captura cancelada'))
    this._api?.stopAcquisition(this._deviceId).catch(() => {})
    this._emit(BIO_STATUS.READY)
  }

  disconnect() {
    this._resolvePending(null, new Error('Desconectado'))
    this._api?.stopAcquisition(this._deviceId).catch(() => {})
    this._api      = null
    this._deviceId = null
    this._emit(BIO_STATUS.DISCONNECTED)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton para el Scanner (1 conexión reutilizable por pestaña)
// ─────────────────────────────────────────────────────────────────────────────
let _singleton = null
export function getBiometricService() {
  if (!_singleton) _singleton = new BiometricService()
  return _singleton
}

// Una plantilla guardada puede ser una sola muestra WSQ (formato viejo) o un
// JSON array de varias muestras del mismo dedo (formato nuevo, más confiable).
// Devuelve siempre un array de muestras WSQ b64.
export function parseTemplate(stored) {
  if (!stored) return []
  if (stored[0] === '[') {
    try {
      const arr = JSON.parse(stored)
      if (Array.isArray(arr)) return arr.filter(Boolean)
    } catch { /* no era JSON — tratar como muestra única */ }
  }
  return [stored]
}

// Empaqueta una o varias muestras para guardar en biometric_template
export function packTemplate(samples) {
  return JSON.stringify(samples)
}

// ─────────────────────────────────────────────────────────────────────────────
// Identificación 1:N — compara la huella viva contra todas las plantillas
// usando NBIS (mindtct + bozorth3) en WebAssembly. Sale al primer match.
// Cada empleado puede tener varias muestras enroladas; basta que una coincida.
// templates: [{ id: number, biometric_template: string }]
// onProgress: callback opcional (revisados, total)
// Devuelve el employee id o null
// ─────────────────────────────────────────────────────────────────────────────
export async function identifyFingerprint(liveWsqB64, templates, onProgress) {
  const { checkDuplicateFingerFromBase64 } = await loadNbis()
  let checked = 0
  let failed  = 0
  let firstError = null

  for (const t of templates) {
    const samples = parseTemplate(t.biometric_template)
    if (!samples.length) continue
    let sampleFailed = false
    try {
      for (const sample of samples) {
        const isMatch = await checkDuplicateFingerFromBase64(liveWsqB64, sample)
        if (isMatch) return t.id
      }
    } catch (e) {
      sampleFailed = true
      if (!firstError) firstError = e
      console.warn(`[biometric] error comparando contra empleado ${t.id}:`, e)
    }
    if (sampleFailed) failed++
    checked++
    onProgress?.(checked, templates.length)
  }

  // Si TODAS las comparaciones fallaron, el problema es de datos, no de la huella
  if (failed > 0 && failed === checked) {
    throw new Error(`No se pudieron comparar las huellas — plantillas inválidas (re-enrolar). Detalle: ${firstError?.message || firstError}`)
  }

  return null
}

// ─────────────────────────────────────────────────────────────────────────────
// DIAGNÓSTICO — calibración del umbral con hardware real
// Devuelve los puntajes bozorth crudos para entender qué tan bien lee el lector:
//   - self:  una muestra contra sí misma (debe ser altísimo; valida el pipeline)
//   - cross: cada par de muestras distintas del mismo dedo (lo que importa para
//            elegir el umbral — son lecturas reales del mismo dedo)
// ─────────────────────────────────────────────────────────────────────────────
export async function diagnoseSamples(samples) {
  const { matchScoreFromBase64 } = await loadNbis()
  const out = { self: null, cross: [], threshold: MATCH_THRESHOLD }
  if (!samples?.length) return out
  try { out.self = await matchScoreFromBase64(samples[0], samples[0]) } catch { /* ignore */ }
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      try { out.cross.push(await matchScoreFromBase64(samples[i], samples[j])) }
      catch { out.cross.push(null) }
    }
  }
  return out
}
