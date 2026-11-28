// ─────────────────────────────────────────────────────────────────────────
// PERMISOS DEL SERVIDOR — el control real.
//
// El catálogo y la matriz son DATOS y viven en shared/permissions.json, que
// este archivo y client/src/context/permissions.js leen. Aquí queda solo la
// lógica propia del servidor: can() y el middleware requireFeature().
//
// ⚠️ `can()` en React decide qué se DIBUJA; esto decide qué se PUEDE. Un
// usuario puede llamar la API sin pasar por el navegador, así que el control
// de seguridad es este archivo, no el del cliente.
//
// Aquí se usa solo `can()` (rol), no `canSee()` (rol + tipo de unidad). El
// tipo de unidad da FORMA a la UI, pero la regla de negocio ya la exige cada
// módulo por su cuenta (p. ej. comandas valida que el cliente sea hospital).
// Duplicar esa validación aquí sería una segunda fuente de verdad sin ganancia.
// ─────────────────────────────────────────────────────────────────────────

const permisos = require('../../shared/permissions.json')

// Catálogo de features: { DASHBOARD: 'dashboard', ... }
const F = permisos.features

// Matriz rol → features. El campo `nota` de cada rol documenta el POR QUÉ y
// se queda en el JSON, junto al dato que explica.
const PERMS = Object.fromEntries(
  Object.entries(permisos.roles).map(([rol, d]) => [rol, d.features])
)

/* Qué ES la cuenta: 'operador' | 'cliente' | 'kiosco'. Ver `_tipos_de_cuenta` en
   el JSON. Se deriva del rol a propósito — no es columna de `users`. */
const TIPO_CUENTA = Object.fromEntries(
  Object.entries(permisos.roles).map(([rol, d]) => [rol, d.tipo])
)

// Un kiosco es una terminal compartida: no lleva nombre ni correo.
const esKiosco   = (role) => TIPO_CUENTA[role] === 'kiosco'
// Persona: se le exige nombre. Es lo que firma un comprobante o una recepción.
const esNominal  = (role) => Boolean(TIPO_CUENTA[role]) && !esKiosco(role)
// Cuenta del tenant M365: la única a la que tiene sentido pedirle correo.
const esDelOperador  = (role) => TIPO_CUENTA[role] === 'operador'

/* Banderas del rol (shared/permissions.json), no listas de nombres.
   · solo_lectura        — el middleware `auth` rechaza todo lo que no sea lectura.
   · empresas_asignadas  — opera VARIAS empresas, una a la vez (tabla user_clients). */
const esSoloLectura          = (role) => permisos.roles[role]?.solo_lectura === true
const tieneEmpresasAsignadas = (role) => permisos.roles[role]?.empresas_asignadas === true

/* Recibe el USUARIO (req.user), no el rol. Pasarle el string devolvía `false`
   en silencio y la pantalla decía "sin permiso" a quien sí lo tenía — pasó con
   PUT /clients/:id/settings. Ahora avisa en vez de negar callado. */
function can(user, feature) {
  if (typeof user === 'string') {
    console.error(`[permisos] can() recibe req.user, no el rol. Llegó "${user}" para "${feature}".`)
    return false
  }
  if (!user?.role) return false
  return PERMS[user.role]?.includes(feature) ?? false
}

/* ──────────────────────────────────────────────────────────────────────
   Middleware: exige AL MENOS UNO de los features indicados.

   Varias rutas sirven a más de una pantalla y por tanto a más de un rol:
   `/comandas` alimenta Comandas (captura) y Cocina (producción), y
   `/products` alimenta Productos (catálogo) y POS (venta). Por eso acepta
   una lista: basta con tener uno.
────────────────────────────────────────────────────────────────────── */
function requireFeature(...features) {
  return (req, res, next) => {
    if (features.some(f => can(req.user, f))) return next()
    res.status(403).json({ error: 'No tienes acceso a esta sección' })
  }
}

module.exports = {
  F, PERMS, can, requireFeature,
  TIPO_CUENTA, esKiosco, esNominal, esDelOperador,
  esSoloLectura, tieneEmpresasAsignadas,
}
