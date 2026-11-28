// ─────────────────────────────────────────────────────────────────────────
// IP de origen de una petición.
//
// 🚨 Azure App Service escribe el PUERTO en X-Forwarded-For
// (`187.190.164.48:11474`), y el navegador usa uno distinto en cada conexión.
// Sin quitarlo, dos peticiones de la MISMA máquina parecen dos orígenes: la
// detección de sesión concurrente avisaba en cada renovación —cada 5 min— y
// llenaba la bitácora de falsos positivos.
// ─────────────────────────────────────────────────────────────────────────

/** Quita el puerto si lo trae. Deja intacta una IPv6 sin corchetes. */
function sinPuerto(valor) {
  const v = String(valor ?? '').trim()
  if (!v) return null
  const ipv6 = v.match(/^\[(.+)\]:\d+$/)          // [::1]:443
  if (ipv6) return ipv6[1]
  const ipv4 = v.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/)
  if (ipv4) return ipv4[1]
  return v                                         // IPv6 suelta u otra forma
}

/** Primera IP de la cadena de proxies, ya normalizada. */
const ipDe = (req) =>
  sinPuerto(String(req?.headers?.['x-forwarded-for'] ?? '').split(',')[0]) ||
  sinPuerto(req?.socket?.remoteAddress) ||
  sinPuerto(req?.ip) ||
  null

module.exports = { ipDe, sinPuerto }
