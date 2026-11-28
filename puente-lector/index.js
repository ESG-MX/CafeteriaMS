// ─────────────────────────────────────────────────────────────────────────
// PUENTE DEL LECTOR — une la terminal biométrica con el navegador del kiosco.
//
// 🚨 NO pega a la API de CafeteriaMS y NO guarda cursor ni configuración propia: el
// navegador le dice a qué aparato hablarle y desde qué evento. Es lo que permite
// instalarlo idéntico en todas las unidades.
// ÚNICA excepción (1-oct-2026): el aparato con su contraseña se guarda CIFRADO con
// DPAPI (boveda.js) para sobrevivir a un reinicio SIN internet. El navegador sigue
// mandando la configuración y esa es la que manda; el archivo solo cubre el hueco
// en que nadie puede dársela. Ver docs/DEMO-COBRO-POR-HUELLA.md → sección 6.
// Ver COBRO-FACIAL.md → El puente es un relevo SIN ESTADO.
//
// Sin dependencias: Node 18+ trae `fetch` y `node:crypto`.
// ─────────────────────────────────────────────────────────────────────────
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const net = require('node:net')
const { eventosDesde, estadoDispositivo, horaDelLector } = require('./isapi')
const { crearBoveda } = require('./boveda')

const PUERTO = Number(process.env.CMS_PUENTE_PUERTO) || 9123

/* ── La VERSIÓN del puente ─────────────────────────────────────────────────
   Una huella corta de SUS PROPIOS archivos, calculada al arrancar. Con varias
   unidades, "¿qué puente tiene esa PC?" era ir a comparar archivos a mano; ahora
   sale en /estado (y en `node index.js --version`).
   🔑 Es una huella y NO un número escrito a mano: un número se olvida de subir (el
   mismo defecto que ya tuvieron los comentarios que dejaron de decir la verdad), y
   una huella cambia sola con cualquier cambio de código.
   Solo cuentan los archivos que hacen que el puente se comporte distinto. */
const ARCHIVOS_DE_LA_VERSION = ['index.js', 'isapi.js', 'digest.js', 'boveda.js']

function calcularVersion(carpeta = __dirname, archivos = ARCHIVOS_DE_LA_VERSION) {
  const h = crypto.createHash('sha256')
  for (const a of archivos) {
    h.update(a)
    try { h.update(fs.readFileSync(path.join(carpeta, a))) } catch { h.update('(falta)') }   // un archivo que falta CAMBIA la huella
  }
  return h.digest('hex').slice(0, 12)
}
const VERSION = calcularVersion()
const ARRANQUE = new Date().toISOString()    // desde cuándo corre este proceso: delata reinicios del guardián

/* 🚨 Solo 127.0.0.1, NUNCA 0.0.0.0. Escuchar en todas las interfaces pondría
   el lector al alcance de cualquiera en la red de la unidad. */
const INTERFAZ = '127.0.0.1'

/* Orígenes permitidos: fijos y los mismos para todas las unidades. Nada de `*`:
   dejaría que cualquier sitio abierto en el kiosco sondee el puente.
   🚨 Un origen mal escrito no se ve como tal —el puente contesta 403 y parece
   estar roto—, así que cada entrada se verifica contra el *Default domain* del
   App Service. Ver COBRO-FACIAL.md → Se construye como PRODUCTO. */
const ORIGENES = [
  'https://cafeteria.example.com',                                              // producción (el de los kioscos)
  'https://cms-pruebas-demo.azurewebsites.net',       // pruebas — verificado 20-sep-2026
  'http://localhost:5173',                                                   // `npm run dev`
]

/* 🔒 Anti DNS-rebinding: el Host tiene que ser el loopback. Una página en otro dominio cuyo
   DNS se reasigna a 127.0.0.1 llega con SU nombre en Host; no hay razón para contestar a
   nada que no se dirija a nosotros por IP o por 'localhost'. */
const ANFITRIONES = ['127.0.0.1', 'localhost']
const anfitrionPermitido = (host) => ANFITRIONES.includes(String(host || '').replace(/:[0-9]+$/, '').toLowerCase())

/* 🔒 `ip` y `puerto` se interpolan en la URL que el puente pide: sin validarlos, un valor como
   '10.0.0.5/ruta?' o 'usuario@otro' cambia el destino o la ruta. Solo IPv4 o un nombre de
   host simple; puerto entero 1-65535 (vacío = 80). Devuelve { ip, puerto } o { error }. */
const NOMBRE_HOST = /^[A-Za-z0-9]([A-Za-z0-9-]{0,62})([.][A-Za-z0-9]([A-Za-z0-9-]{0,62}))*$/
function validarEndpoint(ip, puerto) {
  if (typeof ip !== 'string' || !(net.isIPv4(ip) || (ip.length <= 253 && NOMBRE_HOST.test(ip)))) {
    return { error: 'La ip del lector no es válida (IPv4 o nombre de host, sin ruta ni puerto)' }
  }
  let p = 80
  if (puerto !== undefined && puerto !== null && puerto !== '') {
    p = (typeof puerto === 'number' || typeof puerto === 'string') ? Number(puerto) : NaN   // [80] o {} no valen
    if (!Number.isInteger(p) || p < 1 || p > 65535) return { error: 'El puerto del lector no es válido (1-65535)' }
  }
  return { ip, puerto: p }
}

/* El aparato de ESTA unidad, en memoria. Si el puente se reinicia, el navegador lo
   vuelve a mandar; y si no puede (PC reiniciada sin internet) se restaura de la
   bóveda cifrada. */
let dispositivo = null

/* La bóveda NO se crea al cargar el módulo: una prueba que importe este archivo
   leería —y escribiría— el archivo REAL de quien la corre. Solo se activa al
   arrancar el puente de verdad (abajo) o inyectándola con `usarBoveda`. */
let boveda = null
function usarBoveda(b) { boveda = b }

/* 🚨 Freno anti-bloqueo. El lector BLOQUEA su cuenta `admin` tras unos 4 intentos
   fallidos. Un aparato restaurado del archivo puede traer una contraseña VIEJA
   (cambió en el lector mientras no había internet), y el navegador sondea cada
   10 s: sin freno, el kiosco bloquearía al lector él solo en cerca de un minuto.
   Con `restaurado` y un 401, el puente deja de tocar el lector hasta que llegue
   una configuración nueva de CafeteriaMS. NO se borra el archivo: un bloqueo temporal
   también da 401 y borrarlo dejaría al kiosco sin salida.
   Solo aplica a lo restaurado: con lo que CafeteriaMS mandó se conserva el comportamiento
   de siempre (la contraseña se corrige en CafeteriaMS y el sondeo sigue). */
let restaurado = false      // el aparato salió del archivo y CafeteriaMS aún no lo confirmó
let rechazado = false       // y el lector ya dijo 401
const frenado = () => restaurado && rechazado

function restaurarDeBoveda() {
  const d = boveda?.leer()
  if (!d) return false
  dispositivo = d; restaurado = true; rechazado = false
  return true
}

/* ── El reloj del lector frente al de esta máquina ─────────────────────────
   El puente MIDE y CafeteriaMS decide qué hacer con la medición (compensa al juzgar
   qué evento es reciente). Tampoco esto se guarda: se rehace tras un reinicio.

   🚨 Medir es OPCIONAL: nunca puede hacer fallar ni retrasar un cobro. Por eso
   (1) solo se mide DESPUÉS de que `/eventos` ya trajo los eventos —con el
   lector vivo y las credenciales comprobadas, que además evita gastar intentos
   de una cuenta que el lector bloquea—, (2) un fallo devuelve null, y (3) salvo
   la primera vez, se refresca en segundo plano sin hacer esperar la respuesta.
   La primera vez SÍ se espera: el primer lote es justo el que llega con todo
   el día y hay que juzgarlo con el desfase correcto. */
const REFRESCO_RELOJ_MS = 60_000          // cada cuánto se vuelve a medir
const VIGENCIA_RELOJ_MS = 60 * 60_000     // pasada una hora sin medir, no se afirma nada
let reloj = null                          // { desfase_ms, medido_en }
let ultimoIntentoReloj = 0
let midiendoReloj = null

function medirReloj(disp) {
  if (midiendoReloj) return midiendoReloj
  midiendoReloj = horaDelLector(disp)
    .then(m => {
      /* Si mientras tanto llegó otra configuración, esta medición es de OTRO
         aparato y no se guarda. */
      if (m && dispositivo === disp) reloj = { desfase_ms: m.desfase_ms, medido_en: Date.now() }
    })
    .finally(() => { midiendoReloj = null })
  return midiendoReloj
}

const relojVigente = () =>
  (reloj && Date.now() - reloj.medido_en <= VIGENCIA_RELOJ_MS ? { desfase_ms: reloj.desfase_ms } : null)

async function relojDelLector(disp) {
  const ahora = Date.now()
  /* Se intenta como máximo cada REFRESCO_RELOJ_MS aunque falle: un lector que
     contesta eventos pero no la hora no debe sumar espera a cada sondeo. */
  if (ahora - ultimoIntentoReloj >= REFRESCO_RELOJ_MS) {
    ultimoIntentoReloj = ahora
    const medicion = medirReloj(disp)
    if (!reloj) await medicion
  }
  return relojVigente()
}

const responder = (res, codigo, datos, origen) => {
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(origen ? { 'Access-Control-Allow-Origin': origen, Vary: 'Origin' } : {}),
  })
  res.end(JSON.stringify(datos))
}

async function leerCuerpo(req, tope = 4096) {
  let datos = ''
  for await (const trozo of req) {
    datos += trozo
    if (datos.length > tope) throw new Error('cuerpo demasiado grande')
  }
  return datos
}

const servidor = http.createServer(async (req, res) => {
  /* 🚨 `new URL` LANZA con una URL mal formada (por ejemplo "//"), y esta función es async:
     el error salía como rechazo sin atrapar y Node TERMINABA el proceso (código 1). Una sola
     petición rara de cualquier programa de la PC tumbaba el puente — comprobado el 1-oct-2026.
     Ahora se contesta 400 y el puente sigue vivo. */
  let url
  try {
    url = new URL(req.url, `http://${INTERFAZ}`)
  } catch {
    return responder(res, 400, { error: 'URL no válida' })
  }
  if (!anfitrionPermitido(req.headers.host)) return responder(res, 403, { error: 'Anfitrión no permitido' })
  const origen = ORIGENES.includes(req.headers.origin) ? req.headers.origin : null

  /* Con `Content-Type: text/plain` el POST es *simple request* y no dispara
     preflight (medido en Edge el 20-sep-2026). Se contesta el OPTIONS de todos
     modos: las reglas de red local están cambiando y la respuesta ya está.
     Ver COBRO-FACIAL.md → El navegador PIDE PERMISO. */
  if (req.method === 'OPTIONS') {
    res.writeHead(origen ? 204 : 403, origen ? {
      'Access-Control-Allow-Origin': origen,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    } : {})
    return res.end()
  }

  if (!origen) return responder(res, 403, { error: 'Origen no permitido' })

  try {
    // ── El navegador dice a qué aparato hablarle ──────────────────────
    if (req.method === 'POST' && url.pathname === '/config') {
      /* 🔑 `tipo` es el fabricante/protocolo y hoy NO se usa: solo existe el
         adaptador ISAPI. Se acepta desde ya a propósito — el puente se instala
         máquina por máquina, así que cambiarle el contrato después obligaría a
         reinstalarlo en cada kiosco. Es el mismo problema que las URLs fijas de
         los kioscos, y el campo cuesta una línea hoy.
         El día del Suprema, aquí se elige el adaptador. */
      let cuerpo
      try { cuerpo = JSON.parse(await leerCuerpo(req) || '{}') } catch { return responder(res, 400, { error: 'Cuerpo no válido' }, origen) }
      const { tipo, ip, puerto, usuario, clave } = cuerpo || {}
      if (!ip || !usuario) return responder(res, 400, { error: 'Falta ip o usuario' }, origen)
      const destino = validarEndpoint(ip, puerto)
      if (destino.error) return responder(res, 400, { error: destino.error }, origen)
      dispositivo = { tipo: tipo || 'hikvision-isapi', ip: destino.ip, puerto: destino.puerto, usuario, clave: clave || '' }
      restaurado = false; rechazado = false     // lo que manda CafeteriaMS reemplaza a lo restaurado
      reloj = null; ultimoIntentoReloj = 0      // otro aparato, otra medición
      const estado = await estadoDispositivo(dispositivo)
      /* Solo se guarda lo que el lector ACEPTÓ: una contraseña mal capturada no
         pisa una buena. */
      if (estado.ok) boveda?.guardar(dispositivo)
      return responder(res, 200, { configurado: true, dispositivo: estado }, origen)
    }

    if (!dispositivo && url.pathname !== '/estado') {
      return responder(res, 409, { error: 'El puente no tiene lector configurado' }, origen)
    }

    // ── ¿Cómo está todo? ──────────────────────────────────────────────
    if (url.pathname === '/estado') {
      /* `lector: null` también aquí: que la CLAVE exista siempre es lo que deja a
         quien diagnostica saber, con un solo curl, si este puente ya mide el
         reloj del lector (un puente anterior no la trae). */
      /* `version` y `arranque` van en TODAS las respuestas de /estado, con o sin aparato. */
      const identidad = { version: VERSION, arranque: ARRANQUE }
      if (!dispositivo) return responder(res, 200, { puente: 'ok', dispositivo: null, lector: null, ...identidad }, origen)
      /* Frenado: se contesta lo ya sabido SIN tocar el lector. */
      if (frenado()) return responder(res, 200, { puente: 'ok', dispositivo: { ok: false, motivo: 'auth' }, lector: null, restaurado: true, ...identidad }, origen)
      /* `lector` es lo YA medido: /estado no le pregunta la hora al aparato. */
      const estado = await estadoDispositivo(dispositivo)
      if (restaurado && !estado.ok && estado.motivo === 'auth') rechazado = true
      /* `restaurado` deja probar, con un solo curl, que tras el reinicio el aparato
         salió del archivo y no de CafeteriaMS. */
      return responder(res, 200, { puente: 'ok', dispositivo: estado, lector: relojVigente(), ...(restaurado ? { restaurado: true } : {}), ...identidad }, origen)
    }

    // ── Los eventos desde el cursor que trae el navegador ─────────────
    if (url.pathname === '/eventos') {
      // `desde` es INCLUSIVO; el navegador manda `último visto + 1` (eventosLector.js)
      const desde = Math.max(1, Number(url.searchParams.get('desde')) || 1)
      if (frenado()) return responder(res, 401, { error: 'Credenciales rechazadas por el lector', codigo: 'auth' }, origen)
      let eventos
      try {
        eventos = await eventosDesde(dispositivo, desde)
      } catch (e) {
        if (restaurado && e?.codigo === 'auth') rechazado = true
        throw e
      }
      /* `lector: { desfase_ms } | null` — hora del lector menos la de esta
         máquina. Un cliente que no lo conozca lo ignora, y uno nuevo frente a un
         puente viejo no lo recibe y juzga como siempre (desfase 0). */
      return responder(res, 200, { eventos, lector: await relojDelLector(dispositivo) }, origen)
    }

    return responder(res, 404, { error: 'Ruta desconocida' }, origen)
  } catch (e) {
    // El motivo se distingue para mandar a revisar la máquina correcta:
    // "no alcanza al lector" y "las credenciales ya no sirven" se arreglan aparte
    const codigo = e?.codigo === 'auth' ? 401 : 502
    return responder(res, codigo, { error: e?.message || 'Fallo del lector', codigo: e?.codigo }, origen)
  }
})

/* Solo escucha si se arranca directo. Sin esto, requerirlo desde una prueba
   levantaría el servidor y dejaría el puerto ocupado. */
if (require.main === module) {
  /* `node index.js --version`: imprime la versión y sale SIN arrancar el servidor. Lo usa el
     instalador para comprobar que el puente que responde es el que acaba de instalar. */
  if (process.argv.includes('--version')) { console.log(VERSION); process.exit(0) }
  usarBoveda(crearBoveda())
  if (restaurarDeBoveda()) console.log('Aparato restaurado de la bóveda cifrada (sin necesidad de internet).')
  servidor.listen(PUERTO, INTERFAZ, () => {
    console.log(`Puente del lector escuchando en http://${INTERFAZ}:${PUERTO}`)
    console.log('Esperando que la terminal de CafeteriaMS mande la configuración del lector.')
  })
}

module.exports = { validarEndpoint, anfitrionPermitido, servidor, ORIGENES, PUERTO, INTERFAZ, usarBoveda, restaurarDeBoveda, calcularVersion, VERSION, ARCHIVOS_DE_LA_VERSION }
