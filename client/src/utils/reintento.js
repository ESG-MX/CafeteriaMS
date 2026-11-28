// ─────────────────────────────────────────────────────────────────────────
// REINTENTOS con espera exponencial.
//
// 🚨 Existe por la renovación del token. `renovar()` se tragaba el fallo con un
// `.catch(() => {})` y no reintentaba: en un corte de red la renovación se
// perdía, el token seguía envejeciendo y a los 30 min la sesión moría. Con la
// red de vuelta, el cajero acababa en el Login en vez de cobrando.
// Reintentando, CUALQUIER parpadeo de conexión refresca el token antes de que
// caduque.
// ─────────────────────────────────────────────────────────────────────────

/* Espera del intento N (0 = el primero tras fallar).
   ⚠️ El jitter no es adorno: las tres unidades comparten operador, y sin él
   todos los kioscos reintentarían en el MISMO instante al caerse el enlace,
   volviendo a tirar la red justo cuando se recupera.
   Se inyecta para poder probarlo — con `Math.random` no habría aserción. */
export function esperaDe(intento, { base = 1000, tope = 30000, jitter = Math.random } = {}) {
  const n = Number.isFinite(intento) && intento > 0 ? Math.floor(intento) : 0
  const exp = Math.min(tope, base * Math.pow(2, n))
  // ±20 % alrededor de la espera calculada
  return Math.round(exp * (0.8 + 0.4 * jitter()))
}
