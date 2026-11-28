// ─────────────────────────────────────────────────────────────────────────
// Autenticación HTTP Digest (RFC 2617), que es lo que pide ISAPI. `fetch` no
// la trae: son dos peticiones —el 401 con el desafío y la respuesta firmada—
// más aritmética de MD5, así que no vale una dependencia.
//
// 🚨 MD5 no es decisión nuestra: lo especifica el protocolo. No se usa para
// nada más. Verificado contra el vector del RFC 2617 §3.5 en digest.test.js.
// ─────────────────────────────────────────────────────────────────────────
const crypto = require('node:crypto')

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex')

/* Desarma el `WWW-Authenticate: Digest realm="...", nonce="...", qop="auth"`.
   Los valores pueden venir con o sin comillas según el firmware, así que se
   aceptan las dos formas. */
function parseDesafio(header) {
  const s = String(header || '')
  if (!/^\s*Digest\s/i.test(s)) return null
  const campos = {}
  // clave=valor | clave="valor con espacios, o comas"
  for (const m of s.slice(s.indexOf('Digest') + 6).matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|([^,\s]+))/g)) {
    campos[m[1]] = m[2] !== undefined ? m[2] : m[3]
  }
  return campos.nonce ? campos : null
}

/* Arma el `Authorization`. `cnonce` y `nc` entran por parámetro para poder
   verificar contra el vector del RFC, que los fija. */
function cabeceraDigest({ usuario, clave, metodo, uri, desafio, nc = 1, cnonce }) {
  const { realm = '', nonce, opaque, algorithm, qop } = desafio
  const ncHex = String(nc).padStart(8, '0')
  const cn = cnonce || crypto.randomBytes(8).toString('hex')

  const ha1 = md5(`${usuario}:${realm}:${clave}`)
  const ha2 = md5(`${metodo}:${uri}`)

  /* `qop` puede llegar como "auth" o como "auth,auth-int". Solo se implementa
     `auth`: `auth-int` exige el hash del cuerpo y ningún firmware visto lo pide.
     Sin `qop` se cae al Digest original (RFC 2069), que algunos aparatos usan. */
  const usaQop = String(qop || '').split(',').map(v => v.trim()).includes('auth')
  const respuesta = usaQop
    ? md5(`${ha1}:${nonce}:${ncHex}:${cn}:auth:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`)

  const partes = [
    `username="${usuario}"`, `realm="${realm}"`, `nonce="${nonce}"`,
    `uri="${uri}"`, `response="${respuesta}"`,
  ]
  if (algorithm) partes.push(`algorithm=${algorithm}`)
  if (usaQop) partes.push('qop=auth', `nc=${ncHex}`, `cnonce="${cn}"`)
  if (opaque) partes.push(`opaque="${opaque}"`)
  return `Digest ${partes.join(', ')}`
}

/* Una petición con Digest: se manda sin credenciales, se lee el desafío del
   401 y se repite firmada.
   ⚠️ El `uri` que se firma es la RUTA con su query, no la URL completa. */
async function pedirConDigest(url, { usuario, clave, metodo = 'GET', cuerpo, tipo, timeoutMs = 8000 } = {}) {
  const u = new URL(url)
  const uri = u.pathname + u.search
  const opciones = {
    method: metodo,
    headers: tipo ? { 'Content-Type': tipo } : {},
    body: cuerpo,
    signal: AbortSignal.timeout(timeoutMs),
    /* 🔒 Un redirect llevaría la petición (y el desafío Digest) a otro host: el lector no redirige. */
    redirect: 'error',
  }

  const primera = await fetch(url, opciones)
  if (primera.status !== 401) return primera

  const desafio = parseDesafio(primera.headers.get('www-authenticate'))
  if (!desafio) return primera   // 401 sin desafío: no hay nada que firmar

  return fetch(url, {
    ...opciones,
    // El cuerpo del primer intento ya se consumió; se vuelve a pasar tal cual.
    body: cuerpo,
    headers: {
      ...opciones.headers,
      Authorization: cabeceraDigest({ usuario, clave, metodo, uri, desafio }),
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
}

module.exports = { parseDesafio, cabeceraDigest, pedirConDigest }
