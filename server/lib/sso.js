// ─────────────────────────────────────────────────────────────────────────
// SSO con Microsoft Entra ID (OpenID Connect, flujo de código de autorización).
// Sin dependencias: `fetch` es global desde Node 18 y el intercambio ocurre
// servidor-a-servidor. Ver docs/PUESTA-EN-PRODUCCION.md § 1.3.
// ─────────────────────────────────────────────────────────────────────────
const crypto = require('crypto')

const TENANT = () => process.env.AZURE_TENANT_ID
const CLIENT = () => process.env.AZURE_CLIENT_ID
const SECRETO = () => process.env.AZURE_CLIENT_SECRET

// Si falta cualquiera, el login no ofrece la opción en vez de fallar al usarla.
const configurado = () => Boolean(TENANT() && CLIENT() && SECRETO())

const base = () => `https://login.microsoftonline.com/${TENANT()}/oauth2/v2.0`

/* La URI se deriva del request para no pedir una cuarta variable: App Service
   pone x-forwarded-proto. Debe coincidir EXACTO con la registrada en Azure. */
const redirectUri = (req) =>
  process.env.AZURE_REDIRECT_URI ||
  `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}/api/auth/sso/callback`

const httpError = (status, message) => Object.assign(new Error(message), { status })

const urlAutorizacion = (req, { state, nonce }) => {
  const p = new URLSearchParams({
    client_id: CLIENT(),
    response_type: 'code',
    redirect_uri: redirectUri(req),
    response_mode: 'query',
    scope: 'openid profile email',
    state, nonce,
  })
  return `${base()}/authorize?${p}`
}

/** Cambia el código por tokens. Servidor a servidor, con el secreto. */
async function canjearCodigo(req, code) {
  const r = await fetch(`${base()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT(),
      client_secret: SECRETO(),
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(req),
      scope: 'openid profile email',
    }),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    /* El error más común en producción: el secreto caducó. Se distingue para
       que el mensaje diga qué hacer en vez de "falló el inicio de sesión". */
    const vencido = /AADSTS7000222|expired/i.test(data.error_description || '')
    throw httpError(502, vencido
      ? 'El secreto de la aplicación en Azure caducó. Renuévalo en el registro de la app.'
      : `Microsoft rechazó el inicio de sesión: ${data.error_description || data.error || r.status}`)
  }
  if (!data.id_token) throw httpError(502, 'Microsoft no devolvió identidad')
  return data.id_token
}

/**
 * Lee el id_token.
 *
 * 🚨 NO se valida la firma, y es correcto: el token llegó por comunicación
 * DIRECTA con el endpoint de Microsoft sobre TLS, iniciada por nosotros y con
 * el secreto de cliente. OIDC Core §3.1.3.7 permite usar la validación de TLS
 * en lugar de la firma justo en este caso. Sí se comprueban emisor, audiencia,
 * caducidad y nonce, que es lo que TLS no cubre.
 */
function leerIdToken(idToken, { nonce }) {
  const partes = String(idToken).split('.')
  if (partes.length !== 3) throw httpError(502, 'Identidad malformada')

  let c
  try { c = JSON.parse(Buffer.from(partes[1], 'base64url').toString()) }
  catch { throw httpError(502, 'Identidad ilegible') }

  if (c.aud !== CLIENT())            throw httpError(401, 'La identidad no es para esta aplicación')
  if (!String(c.iss || '').includes(TENANT())) throw httpError(401, 'La identidad no es de este tenant')
  if (c.exp * 1000 < Date.now())     throw httpError(401, 'La identidad ya caducó')
  // El nonce es OBLIGATORIO: si faltara, la comprobación se saltaría en silencio.
  if (!nonce || c.nonce !== nonce)   throw httpError(401, 'La respuesta no corresponde a esta solicitud')

  // Entra manda el correo en `email`, o en `preferred_username` si no hay claim.
  const correo = String(c.email || c.preferred_username || '').trim().toLowerCase()
  if (!correo) throw httpError(401, 'Microsoft no devolvió un correo para esta cuenta')

  return { correo, nombre: c.name || null }
}

const nuevoNonce = () => crypto.randomBytes(16).toString('hex')

module.exports = { configurado, urlAutorizacion, canjearCodigo, leerIdToken, nuevoNonce, redirectUri }
