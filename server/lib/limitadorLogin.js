const { rateLimit, ipKeyGenerator } = require('express-rate-limit')

/* 🚨 La llave del limitador es la IP de quien llama, y `keyGenerator` la RECIBE la
   petición, no una IP: la librería lo invoca como keyGenerator(req, res). Se había
   puesto `keyGenerator: ipKeyGenerator` a secas; ese ayudante espera la IP como
   primer argumento y, si no es una IPv6 en texto, la devuelve tal cual — o sea, el
   OBJETO de la petición. Cada petición tenía entonces su propia llave, el contador
   nunca pasaba de 1 y el tope de 10 intentos / 15 min no se aplicaba jamás (y cada
   intento retenía su petición en memoria hasta que vencía la ventana).
   `ipKeyGenerator(req.ip)` además agrupa las IPv6 por subred. `req.ip` sale de
   `trust proxy` (index.js), no del X-Forwarded-For crudo. */
const claveDeIp = (req) => ipKeyGenerator(req.ip)

/* Limitador general por IP: CUENTA TODAS las peticiones (el de login solo cuenta las
   fallidas). Para rutas de /api/auth que no son el login: renovar sesión, segundo
   factor y canje del ticket de SSO. Sin tope, un cliente con un token a medias podía
   golpearlas sin freno (cada una toca la base y, en MFA, bcrypt). */
function crearLimitador({ max, windowMs = 15 * 60 * 1000, mensaje, ...opciones }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders:   false,
    message:         { error: mensaje || 'Demasiadas solicitudes. Espera unos minutos e intenta de nuevo.' },
    keyGenerator:    claveDeIp,
    ...opciones,
  })
}

function crearLoginLimiter(opciones = {}) {
  return rateLimit({
    windowMs:              15 * 60 * 1000,
    max:                   10,
    standardHeaders:       true,
    legacyHeaders:         false,
    message:               { error: 'Demasiados intentos. Espera 15 minutos e intenta de nuevo.' },
    skipSuccessfulRequests: true,
    keyGenerator:          claveDeIp,
    ...opciones,
  })
}

module.exports = { crearLoginLimiter, crearLimitador, claveDeIp }
