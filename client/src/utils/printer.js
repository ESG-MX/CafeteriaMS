/**
 * printer.js — Módulo de impresión para CafeteriaMS
 *
 * Estrategia:
 *   1. Intenta conectar a QZ Tray (wss://localhost:8181 primero, ws://localhost:8182 como fallback)
 *   2. Si está disponible → imprime directo sin diálogo
 *   3. Si no está instalado o falla → fallback a window.print()
 */

import qz from 'qz-tray'
// Los constructores de HTML viven aparte (sin qz-tray) para poder probarlos.
// Se re-exportan para no romper a quien ya los importaba desde aquí.
import { buildTicketHTML, buildRetailTicketHTML, buildComandaTicketHTML,
         TICKET_BUILDERS, resolveTicketBuilder } from './ticketBuilders'
export { buildTicketHTML, buildRetailTicketHTML, buildComandaTicketHTML,
         TICKET_BUILDERS, resolveTicketBuilder }

// Certificado CafeteriaMS (válido hasta 2036) — en Allowed list de QZ Tray
const CERT = `-----BEGIN CERTIFICATE-----
MIIDYDCCAkigAwIBAgIUAhFTSUDc9tw2ZhZG1Nilgaj4zmMwDQYJKoZIhvcNAQEL
BQAwOTEUMBIGA1UEAwwLQ2FmZXRlcmlhTVMxFDASBgNVBAoMC0NhZmV0ZXJpYU1T
MQswCQYDVQQGEwJNWDAeFw0yNjExMjgyMTI5MzVaFw0zNjExMjUyMTI5MzVaMDkx
FDASBgNVBAMMC0NhZmV0ZXJpYU1TMRQwEgYDVQQKDAtDYWZldGVyaWFNUzELMAkG
A1UEBhMCTVgwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQC317QPTuLh
mQxhnRIfgpymC0I0m8o8wJTWduD3fjTsOG/276FkCbRTF9SW4SdsVPI7kol7bhAU
mQdypZ0WAvCzapy9EXacuRnM37TJ85mMErphFNlyuL2SZVkLJObIl6NZ0uJIjJ7j
6u3qqV4OrsFDks+bfNAcW7Tsvj+3l+WJlf14IwCRqIfznb7GVlfGgNBwx9c814KO
Upe/TyIyTUF3EI8+Rof2l4l0W3O/ozwJ18eDV8PawYvBSvPlkoZSRZUQxuQZkg6T
ZF3f9pvtxX9gEZo1EtD1Zqe2OCvSXQUlyP1I+rj1Nih3UJYX73t6KK2SCXuUt6AE
9hF7RIezlvULAgMBAAGjYDBeMB0GA1UdDgQWBBSnR/qk9jChhxdP5eSccL8TLWXe
DjAfBgNVHSMEGDAWgBSnR/qk9jChhxdP5eSccL8TLWXeDjAMBgNVHRMBAf8EAjAA
MA4GA1UdDwEB/wQEAwIHgDANBgkqhkiG9w0BAQsFAAOCAQEANioGBfXiJHvAahfF
qphGyDkVzJcnhiXwI8/h0/k1JbzWUg7BrPVfzfXVqpva7/8jalk9urA8jPi6U8cM
3oRK09A1yJanIjBZLb3ZGW8BAIksMjFiPc/XCf6kaIB85+TpwnrlpSl+ldthfl43
Ty04iAHpfPiNdeFUjXj6qzYsqIFx9b+FE6MGdo0vEvHADHd8WOEIiHnHV/NiuoUn
37XMrGO09yVrBRJ4ne3pop9pougIouCYQK26aRR/0LcJskYhTAsNye6Ga//OIrQo
UBZlbTh0g3YJFLJvxZhRVb7nlRvWQ2CBzu9u4WYIvwsI8JTD1j9awz3zQgnD3n7N
cRjZEw==
-----END CERTIFICATE-----`

// Clave privada PKCS#8 — par del certificado anterior.
// Firmamos en el browser con Web Crypto para evitar round-trip al servidor
// y cualquier problema de encoding JSON que invalide la firma.
const PRIVATE_KEY_PEM = (import.meta.env.VITE_QZ_PRIVATE_KEY || '').replace(/\\n/g, '\n')

// CryptoKey cacheado — se importa una sola vez
let _cryptoKey = null
async function _getSigningKey() {
  if (_cryptoKey) return _cryptoKey
  if (!PRIVATE_KEY_PEM) throw new Error('VITE_QZ_PRIVATE_KEY no configurada')
  const pem = PRIVATE_KEY_PEM.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '')
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0))
  _cryptoKey = await crypto.subtle.importKey(
    'pkcs8', der.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' },
    false, ['sign']
  )
  return _cryptoKey
}

// QZ Tray verifica cert contra Allowed list, luego valida la firma del job
qz.security.setCertificatePromise((resolve) => resolve(CERT))
qz.security.setSignatureAlgorithm('SHA512') // requerido desde QZ Tray 2.1
qz.security.setSignaturePromise((toSign) => async (resolve, reject) => {
  try {
    const key  = await _getSigningKey()
    const data = new TextEncoder().encode(toSign)
    const sig  = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data)
    resolve(btoa(String.fromCharCode(...new Uint8Array(sig))))
  } catch (err) {
    warn('error firmando:', err)
    reject(err)
  }
})

const log = (...args) => console.log('[QZ-Tray]', new Date().toISOString(), ...args)
const warn = (...args) => console.warn('[QZ-Tray]', new Date().toISOString(), ...args)

// Notificar al Scanner el estado de conexión
const _listeners = new Set()
export function onQZStatusChange(fn) { _listeners.add(fn); return () => _listeners.delete(fn) }
function _emit(status, detail = '') {
  log(`status → ${status}`, detail)
  _listeners.forEach(fn => fn(status, detail))
}

let _connected = false

export async function connect() {
  if (_connected && qz.websocket.isActive()) {
    log('ya conectado, reutilizando WebSocket')
    return true
  }
  _connected = false

  log('intentando conectar a QZ Tray...')
  try {
    await qz.websocket.connect({ retries: 2, delay: 1 })
    _connected = true
    _emit('connected', 'wss://localhost:8181')
    return true
  } catch (err) {
    const msg = err?.message ?? String(err)
    // "already exists" = la conexión está abierta (el diálogo aún pendiente o ya resuelto)
    if (msg.includes('already exists') || msg.includes('already open')) {
      log('conexión ya existe — reutilizando')
      _connected = true
      _emit('connected', 'wss://localhost:8181 (existente)')
      return true
    }
    warn('QZ Tray no disponible:', msg)
    _emit('unavailable', msg)
    return false
  }
}

export async function disconnect() {
  if (_connected) {
    try { await qz.websocket.disconnect() } catch { /* ignore */ }
    _connected = false
    _emit('disconnected')
  }
}

/** Verifica si QZ Tray está activo sin intentar reconectar */
export function isQZConnected() { return _connected && qz.websocket.isActive() }

// ── Impresora preferida por máquina (localStorage) ────────────────
// Evita depender de la impresora "predeterminada" de Windows: cada
// estación (cocina, POS) elige la suya y se recuerda en ESTE navegador.
const PRINTER_KEY = 'cms_printer'
export function getPreferredPrinter() {
  try { return localStorage.getItem(PRINTER_KEY) || null } catch { return null }
}
export function setPreferredPrinter(name) {
  try { name ? localStorage.setItem(PRINTER_KEY, name) : localStorage.removeItem(PRINTER_KEY) } catch { /* ignore */ }
}
/** Lista las impresoras instaladas (requiere QZ Tray). */
export async function listPrinters() {
  const ok = await connect()
  if (!ok) return []
  try { const r = await qz.printers.find(); return Array.isArray(r) ? r : [r].filter(Boolean) } catch { return [] }
}
// Resuelve qué impresora usar: la pasada explícita → la preferida → la default de Windows
async function resolvePrinter(printerName) {
  if (printerName) return printerName
  const pref = getPreferredPrinter()
  if (pref) return pref
  return await qz.printers.getDefault()
}

/**
 * Genera el HTML del ticket como string puro.
 * Se usa tanto para QZ Tray como referencia visual.
 * logoUrl: URL absoluta del logo (ej: window.location.origin + '/logo-horizontal.png')
 */

/**
 * Abre una ventana emergente con solo el HTML del ticket y lanza print().
 * Evita imprimir la página completa (donde #cms-ticket está oculto).
 */
function _printViaPopup(html) {
  const w = window.open('', '_blank', 'width=320,height=520,menubar=no,toolbar=no,location=no,status=no')
  if (!w) {
    warn('popup bloqueado — el navegador impide ventanas emergentes')
    return
  }
  w.document.open()
  w.document.write(html)
  w.document.close()
  w.addEventListener('load', () => {
    w.focus()
    w.print()
    // Cerrar la ventana después de que se cierre el diálogo de impresión
    w.addEventListener('afterprint', () => w.close())
  })
}

/**
 * Ticket de VENTA RETAIL (tiendita) — multi-producto + total + método de pago.
 * Mismo formato térmico 80mm que el ticket de comedor.
 */

/** Núcleo de impresión: intenta QZ Tray (silencioso) y cae a popup. */
async function _printHTML(html, { silent = true, printerName = null } = {}) {
  if (!silent) { _emit('fallback', 'popup'); _printViaPopup(html); return { method: 'browser' } }
  const ok = await connect()
  if (ok) {
    try {
      const printer = await resolvePrinter(printerName)
      const config = qz.configs.create(printer, {
        size: { width: 80, height: 0 }, units: 'mm',
        margins: { top: 0, right: 0, bottom: 0, left: 0 }, scaleContent: false, copies: 1,
      })
      await qz.print(config, [{ type: 'pixel', format: 'html', flavor: 'plain', data: html }])
      _emit('printed', printer)
      return { method: 'qz', printer }
    } catch (err) {
      warn('error al imprimir con QZ Tray:', err?.message ?? err)
      _emit('print-error', err?.message ?? String(err)); await disconnect()
    }
  }
  _emit('fallback', 'popup'); _printViaPopup(html); return { method: 'browser' }
}

/** Imprime el ticket de una venta retail. */
export async function printRetailTicket(data, options = {}) {
  return _printHTML(buildRetailTicketHTML(data), options)
}


/** Imprime el ticket de una comanda en la cocina. */
export async function printComandaTicket(data, options = {}) {
  return _printHTML(buildComandaTicketHTML(data), options)
}

/**
 * printTicket(data, options)
 *
 * @param {object} data           – mismos campos que buildTicketHTML
 * @param {object} [options]
 * @param {boolean} [options.silent=true]  – true = QZ Tray sin diálogo
 *                                           false = popup con diálogo del navegador
 * @param {string}  [options.printerName]  – nombre de impresora en Windows
 *                                           null = predeterminada
 */
export async function printTicket(data, { silent = true, printerName = null } = {}) {
  log(`printTicket llamado — silent=${silent}`)

  const html = buildTicketHTML(data)

  // Si silent_print está desactivado → popup con diálogo del navegador
  if (!silent) {
    log('silent=false → popup print')
    _emit('fallback', 'popup')
    _printViaPopup(html)
    return { method: 'browser' }
  }

  // ── Intentar QZ Tray ─────────────────────────────────────────
  const ok = await connect()
  if (ok) {
    try {
      const printer = await resolvePrinter(printerName)
      log(`impresora seleccionada: "${printer}"`)

      const config = qz.configs.create(printer, {
        size:         { width: 80, height: 0 },
        units:        'mm',
        margins:      { top: 0, right: 0, bottom: 0, left: 0 },
        scaleContent: false,
        copies:       1,
      })
      log('enviando job a QZ Tray...')
      await qz.print(config, [{
        type:   'pixel',
        format: 'html',
        flavor: 'plain',
        data:   html,
      }])
      log('job enviado OK')
      _emit('printed', printer)
      return { method: 'qz', printer }
    } catch (err) {
      warn('error al imprimir con QZ Tray:', err?.message ?? err, err)
      _emit('print-error', err?.message ?? String(err))
      await disconnect()
    }
  }

  // ── Fallback: popup con diálogo del navegador ────────────────
  log('fallback → popup print')
  _emit('fallback', 'popup')
  _printViaPopup(html)
  return { method: 'browser' }
}
