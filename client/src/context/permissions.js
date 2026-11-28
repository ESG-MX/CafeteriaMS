/* Permisos del cliente — lógica pura (sin React ni red).
   El catálogo y la matriz son DATOS y viven en shared/permissions.json, que
   este archivo y server/lib/permissions.js leen. Aquí queda solo lo propio del
   cliente: canSee(), que además del rol mira qué MÓDULOS tiene la unidad
   (shared/modulos.json).
   AuthContext lo re-exporta. Ver CLAUDE.md → Roles y permisos. */
import permisos from '../../../shared/permissions.json'
import { modulosDe, pantallasDe, REQUIERE, VE_ADEMAS } from './modulos'

export const F = permisos.features

// El campo `nota` de cada rol documenta el porqué; vive en el JSON.
export const PERMS = Object.fromEntries(
  Object.entries(permisos.roles).map(([rol, d]) => [rol, d.features])
)

// { SUPER_ADMIN: 'super_admin', ... } — se conserva por compatibilidad.
export const ROLES = Object.fromEntries(
  Object.keys(permisos.roles).map(r => [r.toUpperCase(), r])
)

// Qué ES la cuenta: 'operador' | 'cliente' | 'kiosco'. El servidor deriva lo mismo.
export const TIPO_CUENTA = Object.fromEntries(
  Object.entries(permisos.roles).map(([rol, d]) => [rol, d.tipo])
)
export const esKiosco  = (role) => TIPO_CUENTA[role] === 'kiosco'
export const esNominal = (role) => Boolean(TIPO_CUENTA[role]) && !esKiosco(role)
export const esDelOperador = (role) => TIPO_CUENTA[role] === 'operador'
// Banderas del rol (shared/permissions.json); el servidor lee las mismas.
export const esSoloLectura          = (role) => permisos.roles[role]?.solo_lectura === true
export const tieneEmpresasAsignadas = (role) => permisos.roles[role]?.empresas_asignadas === true

/* ¿Este rol ELIGE la empresa en la pantalla? Es una pregunta DISTINTA a "¿es
   administrador?": las pantallas comparaban `role === 'super_admin'` para las dos
   cosas, y eso es lo que hay que separar. `super_admin` elige entre TODAS; un rol de
   empresas asignadas, solo entre las suyas (y el servidor lo valida en cada petición).
   🚨 NO sirve para decidir si alguien puede ver precios, editar, etc. */
export const puedeElegirEmpresa = (role) => role === 'super_admin' || tieneEmpresasAsignadas(role)

/* ¿Este rol VE los precios en la pantalla de una unidad dual simple? Es el campo
   `precios_en_dual` de shared/permissions.json. 🚨 Un rol que no lo declare (o uno
   que no exista) da `false`: en una dual simple queda SIN precios, que es el lado
   seguro. Regla solo VISUAL; la combina con la unidad `utils/precios.js`. */
export const vePreciosEnDual = (role) => permisos.roles[role]?.precios_en_dual === true

const FEATURE_VALUES = new Set(Object.values(F))

/* 🚨 Un feature inexistente devolvía `false` en silencio y la pantalla
   simplemente no aparecía. Los features no tienen red de seguridad de build. */
function assertFeature(feature) {
  if (!FEATURE_VALUES.has(feature)) {
    console.error(
      `[permisos] Feature desconocido: ${JSON.stringify(feature)}. ` +
      `Dalo de alta en shared/permissions.json o corrige el nombre. ` +
      `Features válidos: ${[...FEATURE_VALUES].join(', ')}`
    )
    return false
  }
  return true
}

// 🚨 Recibe la SESIÓN, no el rol: pasarle el string devolvía `false` callado.
export function can(session, feature) {
  if (typeof session === 'string') {
    console.error(`[permisos] can() recibe la sesión, no el rol. Llegó "${session}" para "${feature}".`)
    return false
  }
  if (!session) return false
  if (!assertFeature(feature)) return false
  return PERMS[session.role]?.includes(feature) ?? false
}

/* Módulos con los que la sesión opera: los de la UNIDAD. Qué ve cada cuenta
   dentro de ellos lo decide su ROL (`scanner` = cobro de comedor, `cocina` =
   tablero de hospital): una unidad dual necesita una terminal de cada módulo, y
   cada una es un rol distinto, no una bandera de la cuenta. */
export function modulosDeSesion(session) {
  return modulosDe(session.client_type)
}

/* Visibilidad según los MÓDULOS de la unidad activa. Ya no hay un `if` por tipo:
   las reglas son DATOS en shared/modulos.json y esto solo las consulta.

     visible = el ROL la tiene             (permissions.json)
           Y  la unidad la OFRECE          (unión de sus módulos + transversales)
           Y  tiene la BANDERA, si la pide (`requiere`: censo, dietas)
     salvo lo que un rol ve de más         (`ve_ademas`: super_admin)

   Una unidad 'comedor,hospital' ofrece la unión de las dos, sin una regla
   escrita para ese caso. Lo que es preferencia del cliente va como bandera en
   `clients`; ver CLAUDE.md → Dónde va una regla nueva de "esto no se ve".

   🚨 Una sesión SIN tipo de unidad ve solo lo transversal. Antes veía además
   Scanner y Comandas porque esas reglas eran "esconder si es hospital": sin
   dato, nada las escondía. La unidad se elige al iniciar sesión y /auth/renew
   la relee, así que ese estado es casi inalcanzable; si ocurre, falla cerrado. */
export function canSee(session, feature) {
  if (!can(session, feature)) return false
  const modulos = modulosDeSesion(session)

  if (modulos.some(m => VE_ADEMAS[session.role]?.[m]?.includes(feature))) return true
  if (!pantallasDe(modulos).has(feature)) return false

  const bandera = REQUIERE[feature]
  return !bandera || Boolean(session[bandera])
}
