const jwt = require('jsonwebtoken')
const { WebSocketServer, OPEN } = require('ws')
const { SECRET, esTokenDeSesion } = require('./middleware/auth')

/* ──────────────────────────────────────────────
   WebSocket de avisos en vivo (cobros y comandas).

   🔒 Antes cualquiera que llegara al servidor abría un socket y recibía, sin
   token, CADA cobro aprobado (nombre y número del empleado, servicio, precio) y
   cada comanda (nombre y nacimiento del paciente, dieta, comentarios) de TODAS
   las empresas. Hoy:
   · el cliente se autentica con su token de SESIÓN en el PRIMER mensaje
     ({type:'auth', token}), no en la URL (las URL quedan en bitácoras);
   · sin autenticarse a tiempo, el socket se cierra;
   · cada aviso solo llega a los sockets de la empresa a la que pertenece
     (super_admin, sin empresa en el token, recibe todos);
   · el socket se cierra cuando vence el token con el que se autenticó: el cliente
     reconecta solo (con el token ya renovado) y así una cuenta dada de baja deja
     de recibir en ≤30 min, igual que con la API.
   Un aviso cuya empresa no se puede determinar NO se manda a las cuentas de empresa
   (falla cerrado).
────────────────────────────────────────────── */
const ESPERA_AUTH_MS = 10_000
const MAX_PAYLOAD = 8 * 1024          // el cliente solo manda su token
const MAX_TIMER_MS = 2 ** 31 - 1

let wss = null

// → { empresa: Number|null, exp } si el mensaje es una autenticación válida; si no, null
function leerAuth(raw) {
  let msg
  try { msg = JSON.parse(String(raw)) } catch { return null }
  if (!msg || msg.type !== 'auth' || typeof msg.token !== 'string') return null
  let p
  try { p = jwt.verify(msg.token, SECRET, { algorithms: ['HS256'] }) } catch { return null }
  if (!esTokenDeSesion(p)) return null
  const esOperador = p.role === 'super_admin'
  if (!esOperador && !p.client_id) return null
  return { empresa: esOperador ? null : Number(p.client_id), exp: p.exp }
}

// empresaSocket null = recibe de todas (super_admin)
function puedeRecibir(empresaSocket, empresaMensaje) {
  if (empresaSocket === null) return true
  return empresaMensaje != null && Number(empresaMensaje) === Number(empresaSocket)
}

function init(server) {
  wss = new WebSocketServer({ server, maxPayload: MAX_PAYLOAD })
  wss.on('connection', (ws) => {
    ws.autenticado = false
    ws.empresa = null
    ws.on('error', () => {})

    const espera = setTimeout(() => { if (!ws.autenticado) ws.close(4401, 'auth requerida') }, ESPERA_AUTH_MS)
    let vence = null
    ws.on('close', () => { clearTimeout(espera); clearTimeout(vence) })

    ws.on('message', (raw) => {
      if (ws.autenticado) return                      // lo que mande después se ignora
      const a = leerAuth(raw)
      if (!a) return ws.close(4401, 'auth invalida')
      ws.autenticado = true
      ws.empresa = a.empresa
      clearTimeout(espera)
      const ms = Math.min(Math.max(a.exp * 1000 - Date.now(), 0), MAX_TIMER_MS)
      vence = setTimeout(() => ws.close(4401, 'sesion vencida'), ms)
      ws.send(JSON.stringify({ type: 'auth_ok' }))
    })
  })
}

/* `empresa` explícita para avisos sin cuerpo ({type:'comanda'} de la confirmación en
   lote); si no, sale del propio aviso (`data.client_id`, que traen cobros y comandas). */
function broadcast(data, empresa) {
  if (!wss) return
  const destino = empresa ?? data?.data?.client_id ?? null
  const msg = JSON.stringify(data)
  wss.clients.forEach(client => {
    if (client.readyState === OPEN && client.autenticado && puedeRecibir(client.empresa, destino))
      client.send(msg)
  })
}

module.exports = { init, broadcast, leerAuth, puedeRecibir, ESPERA_AUTH_MS }
