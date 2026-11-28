// ─────────────────────────────────────────────────────────────────────────
// CUENTAS NOMINALES — quién lleva nombre y correo.
//
// Módulo PURO (sin req/res ni SQL) para poder probarlo. El tipo de cuenta se
// deriva del rol y vive en shared/permissions.json. Ver CLAUDE.md → Cuentas.
// ─────────────────────────────────────────────────────────────────────────
const { esKiosco, esNominal, esDelOperador } = require('./permissions')

const httpError = (status, message) => Object.assign(new Error(message), { status })

// Igual que en el censo: colapsa espacios internos. "Juan  Pérez" → "Juan Pérez".
const limpiarNombre = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

// Deliberadamente laxo: solo descarta lo que claramente no es un correo. Una
// validación estricta rechaza direcciones válidas y no evita una mal escrita.
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * Normaliza y valida los datos nominales de una cuenta.
 * Devuelve `{ full_name, email }` listos para guardar (NULL cuando no aplica).
 */
function normalizarCuenta({ role, full_name, email }) {
  /* Un KIOSCO no es una persona: se fuerzan a NULL en vez de validarse. No es
     un descarte silencioso de lo que el admin quiso — el formulario ni siquiera
     ofrece los campos para estos roles; esto es la red del lado del servidor. */
  if (esKiosco(role)) return { full_name: null, email: null }

  const nombre = limpiarNombre(full_name)
  if (esNominal(role) && nombre.length < 3)
    throw httpError(400, 'El nombre de la persona es requerido (mínimo 3 caracteres)')

  const correo = String(email ?? '').trim().toLowerCase()
  if (correo && !CORREO.test(correo))
    throw httpError(400, 'El correo no tiene un formato válido')

  return { full_name: nombre || null, email: correo || null }
}

module.exports = { normalizarCuenta, limpiarNombre, esKiosco, esNominal, esDelOperador }
