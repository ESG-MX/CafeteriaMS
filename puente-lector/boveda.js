// ─────────────────────────────────────────────────────────────────────────
// BÓVEDA — guarda el aparato (con su contraseña) CIFRADO con DPAPI de Windows,
// para que un reinicio de la PC SIN internet no deje el cobro detenido.
//
// 🚨 Antes el puente guardaba la contraseña solo en memoria y la pedía a CafeteriaMS por
// internet en cada arranque: con la PC reiniciada y sin enlace no había de dónde
// sacarla (estado `sin-clave`). Decisión de Juan (1-oct-2026): guardarla
// cifrada en el disco del kiosco. Ver docs/DEMO-COBRO-POR-HUELLA.md → sección 6.
//
// 🔑 DPAPI `CurrentUser`: el archivo solo lo abre la MISMA cuenta de Windows en
// la MISMA máquina. Como lo escribe y lo lee el propio puente —que corre siempre
// bajo la cuenta de la tarea de arranque—, no hay desajuste de usuario posible.
// ⚠️ Cubre disco robado y otro usuario de Windows. NO cubre un proceso que corra
// con la misma cuenta: no es lo mismo que "nunca en disco".
//
// Sin dependencias: PowerShell 5.1 viene con Windows. Todo lo que cruza hacia
// PowerShell va en base64 (solo ASCII) por STDIN: ni el secreto aparece en la
// línea de comandos —que otros procesos pueden ver— ni los acentos se corrompen
// con la página de códigos de la consola.
//
// 🚨 Cualquier fallo devuelve null / false y avisa SIN el secreto: la bóveda es
// una ayuda, nunca puede impedir que el puente arranque ni que cobre.
// ─────────────────────────────────────────────────────────────────────────
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const VERSION = 1

/* %LOCALAPPDATA% y no ProgramData: un usuario estándar normalmente no puede
   escribir en ProgramData (inferencia, sin medir) y es justo la carpeta de quien
   lo cifra. */
function rutaDeArchivo(env = process.env, casa = os.homedir()) {
  const base = env.LOCALAPPDATA || path.join(casa, 'AppData', 'Local')
  return path.join(base, 'CafeteriaMS', 'puente-lector', 'dispositivo.dpapi')
}

/* El script se manda con -EncodedCommand (UTF-16LE en base64) para no depender de
   comillas ni de la política de ejecución. Lee base64 por stdin y escribe base64. */
function scriptDe(modo) {
  const operacion = modo === 'proteger'
    ? '[Security.Cryptography.ProtectedData]::Protect($b,$null,"CurrentUser")'
    : '[Security.Cryptography.ProtectedData]::Unprotect($b,$null,"CurrentUser")'
  return [
    '$ErrorActionPreference="Stop"',
    'Add-Type -AssemblyName System.Security',
    '$b=[Convert]::FromBase64String(([Console]::In.ReadToEnd()).Trim())',
    `$r=${operacion}`,
    '[Console]::Out.Write([Convert]::ToBase64String($r))',
  ].join(';')
}

/* 🔒 Ruta absoluta: con el nombre a secas Windows busca primero en el directorio actual y en el
   PATH, y un powershell.exe plantado ahí leería el secreto en claro. */
function rutaPowerShell() {
  const raiz = process.env.SystemRoot || process.env.windir || 'C:/Windows'
  return path.join(raiz, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function pasarPorDpapi(modo, base64) {
  if (process.platform !== 'win32') throw new Error('DPAPI solo existe en Windows')
  const r = spawnSync(rutaPowerShell(),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(scriptDe(modo), 'utf16le').toString('base64')],
    { input: base64, encoding: 'utf8', timeout: 15_000, windowsHide: true })
  if (r.error) throw new Error(`No se pudo ejecutar PowerShell: ${r.error.code || r.error.message}`)
  /* Ni stdout ni stderr se copian al error: podrían traer el secreto. */
  if (r.status !== 0) throw new Error(`PowerShell terminó con código ${r.status}`)
  return r.stdout.trim()
}

/* Texto → base64 del blob cifrado, y al revés. Son lo único que toca DPAPI y por
   eso es lo que se sustituye en las pruebas. */
const cifrarConDpapi = (texto) => pasarPorDpapi('proteger', Buffer.from(texto, 'utf8').toString('base64'))
const descifrarConDpapi = (b64) => Buffer.from(pasarPorDpapi('desproteger', b64), 'base64').toString('utf8')

const CAMPOS = ['tipo', 'ip', 'puerto', 'usuario', 'clave']
const soloAparato = (d) => Object.fromEntries(CAMPOS.map(c => [c, d[c]]))

function crearBoveda({
  ruta = rutaDeArchivo(),
  cifrar = cifrarConDpapi,
  descifrar = descifrarConDpapi,
  sistema = fs,
  aviso = (m) => console.warn(`[boveda] ${m}`),
} = {}) {
  /* Lo último que quedó en el archivo, para no cifrar (≈300 ms de PowerShell) y
     reescribir lo mismo cada vez que CafeteriaMS reenvía la configuración. */
  let ultimo = null

  function leer() {
    let crudo
    try {
      crudo = sistema.readFileSync(ruta, 'utf8')
    } catch (e) {
      if (e?.code !== 'ENOENT') aviso(`no se pudo leer el archivo (${e?.code || 'error'})`)
      return null                                  // sin archivo: lo normal en un kiosco nuevo
    }
    try {
      const envoltura = JSON.parse(crudo)
      if (envoltura?.v !== VERSION || typeof envoltura.datos !== 'string')
        throw new Error('formato desconocido')
      const d = JSON.parse(descifrar(envoltura.datos))
      if (!d || typeof d.ip !== 'string' || !d.ip || typeof d.usuario !== 'string' || !d.usuario)
        throw new Error('faltan datos del aparato')
      const aparato = soloAparato({
        tipo: d.tipo || 'hikvision-isapi', puerto: d.puerto || 80, clave: d.clave || '', ip: d.ip, usuario: d.usuario,
      })
      ultimo = JSON.stringify(aparato)
      return aparato
    } catch (e) {
      /* Archivo dañado, de otro usuario o de otra máquina, o PowerShell bloqueado.
         Solo el motivo: nunca el contenido. */
      aviso(`se ignora el archivo guardado (${e?.message || 'error'})`)
      return null
    }
  }

  function guardar(disp) {
    try {
      const aparato = soloAparato(disp)
      const serializado = JSON.stringify(aparato)
      if (serializado === ultimo) return true      // nada cambió
      const datos = cifrar(serializado)
      sistema.mkdirSync(path.dirname(ruta), { recursive: true })
      const temporal = `${ruta}.${process.pid}.tmp`
      sistema.writeFileSync(temporal, JSON.stringify({ v: VERSION, datos }), 'utf8')
      sistema.renameSync(temporal, ruta)           // atómico: nunca queda un archivo a medias
      ultimo = serializado
      return true
    } catch (e) {
      aviso(`no se pudo guardar el aparato (${e?.message || 'error'}); tras un reinicio sin internet habrá que esperar el enlace`)
      return false
    }
  }

  return { leer, guardar, ruta }
}

module.exports = { crearBoveda, rutaDeArchivo, scriptDe, VERSION }
