// ─────────────────────────────────────────────────────────────────────────
// ARMA `Instalador-Puente-CMS.exe`: un solo archivo que lleva el puente, su
// instalador Y su propio Node. Quien lo instala no necesita instalar Node, ni
// copiar siete archivos, ni saber cual version tiene la maquina.
//
// Uso:   node puente-lector/empaquetar.js [--node <ruta a node.exe>] [--sin-firma] [--sin-verificar]
// Sale en puente-lector/dist/ (ignorada por git: el .exe pesa ~25 MB).
//
// 🔧 Se usa IExpress, que VIENE CON WINDOWS: no hay que instalar nada para armarlo
// y el node.exe viaja SIN modificar, con su firma de OpenJS intacta (un
// empaquetador que reescribe el ejecutable la rompe, y un .exe sin firma de un
// publicador desconocido es justo lo que mas desconfian los antivirus).
//
// Lo que costo encontrar de IExpress (no esta documentado en ningun lado util):
//   · `iexpress /N /Q paquete.sed` termina con exit 1 si el .sed se pasa con ruta
//     absoluta. El mensaje ("Error opening the IExpress Self Extraction Directive
//     file") sale en un CUADRO DE DIALOGO, no en la consola: con la ventana oculta
//     parece un fallo mudo. Hay que correrlo DESDE la carpeta del .sed y darle
//     solo el nombre.
//   · El comando del paquete va como `cmd /c .\\instalar-puente.bat`, con `.\\`:
//     cuando el sistema tiene NoDefaultCurrentDirectoryInExePath, cmd NO busca en
//     la carpeta actual y `prueba.bat` a secas no se encuentra aunque este extraido.
//   · Y NUNCA un .bat como comando directo: wextract lo lanza con `Command.com /c`,
//     que no existe en Windows de 64 bits ("Error en la creacion del proceso
//     <Command.com /c ...\\IXP000.TMP\\prueba.bat> ... no puede encontrar el archivo").
//   · El .exe que sale pide privilegios `asInvoker`: NO eleva solo. Hay que
//     ejecutarlo con clic derecho > "Ejecutar como administrador".
// ─────────────────────────────────────────────────────────────────────────
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync, execFileSync } = require('node:child_process')

const NOMBRE_EXE = 'Instalador-Puente-CMS.exe'
/* Todo lo que el instalador necesita al lado suyo. node.exe es el que se
   empaqueta del Node de quien arma el paquete (o el de --node). */
const ARCHIVOS = ['instalar-puente.bat', 'index.js', 'isapi.js', 'digest.js', 'boveda.js', 'tarea.js', 'diagnostico.bat', 'desinstalar-puente.bat']
const COMANDO = 'cmd /c .\\instalar-puente.bat'

const sha256 = (ruta) => crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex')

/* El .sed de IExpress. Es PURO: recibe rutas y devuelve texto, para poder probar
   que lleva el comando y los archivos correctos sin ejecutar IExpress.
   Va en ASCII y con CRLF; una ruta con otros caracteres se rechaza aqui en vez de
   dejar que IExpress falle sin decir por que. */
function sedDe({ origen, salida, archivos, comando = COMANDO, titulo = 'Puente del lector CafeteriaMS' }) {
  if (!origen || !salida || !archivos?.length) throw new Error('Faltan origen, salida o archivos')
  for (const [nombre, valor] of [['origen', origen], ['salida', salida], ['titulo', titulo], ['comando', comando]])
    if (/[^\x20-\x7E]/.test(valor)) throw new Error(`"${nombre}" tiene caracteres que IExpress no lee (solo ASCII): ${valor}`)
  for (const a of archivos)
    if (!/^[\w.-]+$/.test(a)) throw new Error(`Nombre de archivo no valido para el paquete: ${a}`)

  const origenConBarra = origen.endsWith('\\') ? origen : origen + '\\'
  const lineas = [
    '[Version]', 'Class=IEXPRESS', 'SEDVersion=3',
    '[Options]',
    'PackagePurpose=InstallApp',
    'ShowInstallProgramWindow=0',
    'HideExtractAnimation=1',
    'UseLongFileName=1',
    'InsideCompressed=0',
    'CAB_FixedSize=0',
    'CAB_ResvCodeSigning=0',
    'RebootMode=N',
    'InstallPrompt=%InstallPrompt%',
    'DisplayLicense=%DisplayLicense%',
    'FinishMessage=%FinishMessage%',
    'TargetName=%TargetName%',
    'FriendlyName=%FriendlyName%',
    'AppLaunched=%AppLaunched%',
    'PostInstallCmd=%PostInstallCmd%',
    'AdminQuietInstCmd=%AdminQuietInstCmd%',
    'UserQuietInstCmd=%UserQuietInstCmd%',
    'SourceFiles=SourceFiles',
    '[Strings]',
    'InstallPrompt=', 'DisplayLicense=', 'FinishMessage=',
    `TargetName=${salida}`,
    `FriendlyName=${titulo}`,
    `AppLaunched=${comando}`,
    'PostInstallCmd=<None>',
    'AdminQuietInstCmd=', 'UserQuietInstCmd=',
    ...archivos.map((a, i) => `FILE${i}="${a}"`),
    '[SourceFiles]',
    `SourceFiles0=${origenConBarra}`,
    '[SourceFiles0]',
    ...archivos.map((_, i) => `%FILE${i}%=`),
  ]
  return lineas.join('\r\n') + '\r\n'
}

function estadoDeFirma(ruta) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `(Get-AuthenticodeSignature -LiteralPath '${ruta.replace(/'/g, "''")}').Status`], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : `no se pudo comprobar (${(r.stderr || '').trim().slice(0, 80)})`
}

function construir({ node = process.execPath, sinFirma = false, sinVerificar = false, log = console.log } = {}) {
  if (process.platform !== 'win32') throw new Error('IExpress solo existe en Windows')
  const aqui = __dirname
  const dist = path.join(aqui, 'dist')

  if (path.basename(node).toLowerCase() !== 'node.exe') throw new Error(`--node debe apuntar a un node.exe: ${node}`)
  for (const a of ARCHIVOS) if (!fs.existsSync(path.join(aqui, a))) throw new Error(`Falta ${a} en puente-lector/`)
  if (!fs.existsSync(node)) throw new Error(`No existe ${node}`)

  /* El node.exe oficial viene firmado por OpenJS. Si no lo esta, o no es el
     oficial o alguien lo toco: no se empaqueta algo asi sin que se note. */
  const firma = estadoDeFirma(node)
  log(`Node a empaquetar: ${node}`)
  log(`  version: ${execFileSync(node, ['--version'], { encoding: 'utf8' }).trim()} · ${(fs.statSync(node).size / 1048576).toFixed(1)} MB`)
  log(`  firma digital: ${firma}`)
  if (firma !== 'Valid' && !sinFirma)
    throw new Error(`El node.exe no tiene firma valida (${firma}). Usa el de nodejs.org, o --sin-firma si es a proposito.`)

  const trabajo = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-puente-'))
  try {
    const stg = path.join(trabajo, 'stg')
    fs.mkdirSync(stg)
    for (const a of ARCHIVOS) fs.copyFileSync(path.join(aqui, a), path.join(stg, a))
    fs.copyFileSync(node, path.join(stg, 'node.exe'))
    const archivos = [...ARCHIVOS, 'node.exe']

    const salida = path.join(trabajo, NOMBRE_EXE)
    fs.writeFileSync(path.join(trabajo, 'paquete.sed'), sedDe({ origen: stg, salida, archivos }), 'ascii')

    log('Armando el .exe con IExpress (la compresion de node.exe tarda ~1-2 min)...')
    const t0 = Date.now()
    const r = spawnSync('iexpress.exe', ['/N', '/Q', 'paquete.sed'], { cwd: trabajo, timeout: 20 * 60_000, windowsHide: true })
    if (r.error) throw new Error(`No se pudo ejecutar IExpress: ${r.error.message}`)
    if (r.status !== 0 || !fs.existsSync(salida))
      throw new Error(`IExpress termino con codigo ${r.status} y no genero el .exe. Suele ser la ruta del .sed (debe pasarse relativa).`)
    log(`  listo en ${Math.round((Date.now() - t0) / 1000)} s · ${(fs.statSync(salida).size / 1048576).toFixed(1)} MB`)

    if (!sinVerificar) {
      /* Que lo que se va a entregar sea LO QUE SE QUISO: se extrae el propio .exe y
         se compara cada archivo con el original. Un paquete que no extrae bien o
         que cambia un byte no se descubre hasta la maquina del cliente. */
      const ext = path.join(trabajo, 'extraido')
      fs.mkdirSync(ext)
      const x = spawnSync(salida, ['/Q', '/C', `/T:${ext}`], { timeout: 120_000, windowsHide: true })
      if (x.status !== 0) throw new Error(`El .exe no extrae (codigo ${x.status})`)
      for (const a of archivos) {
        const e = path.join(ext, a)
        if (!fs.existsSync(e)) throw new Error(`El .exe no trae ${a}`)
        if (sha256(e) !== sha256(path.join(stg, a))) throw new Error(`${a} extraido NO es identico al original`)
      }
      const firmaExt = estadoDeFirma(path.join(ext, 'node.exe'))
      log(`  verificado: ${archivos.length} archivos identicos al extraer · firma de node.exe dentro del paquete: ${firmaExt}`)
      if (firmaExt !== firma) throw new Error('La firma de node.exe cambio al empaquetar')
    }

    fs.mkdirSync(dist, { recursive: true })
    const destino = path.join(dist, NOMBRE_EXE)
    fs.copyFileSync(salida, destino)
    const hash = sha256(destino)
    fs.writeFileSync(path.join(dist, 'Instalador-Puente-CMS.sha256.txt'), `${hash} *${NOMBRE_EXE}\r\n`, 'ascii')
    const info = [
      `Instalador-Puente-CMS.exe  (armado ${new Date().toISOString()})`,
      `SHA-256 del .exe: ${hash}`,
      `Node incluido: ${execFileSync(node, ['--version'], { encoding: 'utf8' }).trim()} · firma ${firma}`,
      `Tamano: ${fs.statSync(destino).size} bytes`,
      'Archivos y SHA-256:',
      ...archivos.map(a => `  ${a.padEnd(22)} ${sha256(path.join(stg, a))}`),
      '',
      'Se ejecuta con CLIC DERECHO > "Ejecutar como administrador" (el .exe no eleva solo).',
      'Comprobar el archivo recibido:  certutil -hashfile Instalador-Puente-CMS.exe SHA256',
    ].join('\r\n') + '\r\n'
    fs.writeFileSync(path.join(dist, 'Instalador-Puente-CMS.info.txt'), info, 'ascii')
    log(`\n${destino}\nSHA-256: ${hash}`)
    return { destino, hash }
  } finally {
    fs.rmSync(trabajo, { recursive: true, force: true })
  }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const i = args.indexOf('--node')
  try {
    construir({ node: i >= 0 ? args[i + 1] : undefined, sinFirma: args.includes('--sin-firma'), sinVerificar: args.includes('--sin-verificar') })
  } catch (e) {
    console.error(`\nERROR: ${e.message}`)
    process.exit(1)
  }
}

module.exports = { sedDe, construir, ARCHIVOS, COMANDO, NOMBRE_EXE }
