// ─────────────────────────────────────────────────────────────────────────
// MÓDULOS DE LA UNIDAD (servidor).
//
// Los datos viven en shared/modulos.json, que este archivo y
// client/src/context/modulos.js leen. Aquí queda solo la lectura del texto
// `clients.type` y el cálculo de qué pantallas ofrece una unidad.
//
// 🚨 El código NO compara `type === 'hospital'`: usa tiene(type, M.HOSPITAL)
// o pregunta por la pantalla con ofrece(). Así una unidad que es comedor Y
// hospital funciona sin una sola regla especial.
//
// ⚠️ La lógica de modulosDe()/normalizarTipo() existe TAMBIÉN en el cliente
// (no se puede compartir código entre CommonJS y Vite). modulos.test.js corre
// los mismos casos por los dos lados y falla si divergen.
// ─────────────────────────────────────────────────────────────────────────
const datos = require('../../shared/modulos.json')

// { COMEDOR: 'comedor', HOSPITAL: 'hospital', RETAIL: 'retail' }
const M = Object.fromEntries(Object.keys(datos.modulos).map(m => [m.toUpperCase(), m]))
const MODULOS = Object.keys(datos.modulos)
const EXCLUSIVOS = datos.exclusivos

const porNombre = (v) => String(v).trim().toLowerCase()

/* LEE un valor guardado: tolerante. Un nombre desconocido se ignora en vez de
   tumbar la sesión de una unidad entera. Sin valor devuelve [] = "no se sabe",
   NO 'comedor': el default de la columna lo pone la base, no esta función. */
function modulosDe(valor) {
  if (valor == null) return []
  const trozos = Array.isArray(valor) ? valor : String(valor).split(',')
  const vistos = new Set(trozos.map(porNombre).filter(m => MODULOS.includes(m)))
  return MODULOS.filter(m => vistos.has(m)).sort()
}

/* ESCRIBE un valor: estricto. Devuelve el texto canónico ('comedor,hospital') o
   `null` si no es válido — nombre desconocido, vacío, o un módulo exclusivo
   (retail) combinado con otro. Quien guarda decide cómo contestar el error. */
function normalizarTipo(valor) {
  if (valor == null) return null
  const trozos = (Array.isArray(valor) ? valor : String(valor).split(',')).map(porNombre)
  if (!trozos.length || trozos.some(t => !MODULOS.includes(t))) return null
  const unicos = [...new Set(trozos)].sort()
  if (unicos.length > 1 && unicos.some(m => EXCLUSIVOS.includes(m))) return null
  return unicos.join(',')
}

/* 🚨 Un módulo inexistente devolvía `false` en silencio y la pantalla
   simplemente no aparecía. Mismo criterio que assertFeature(): avisa. */
function tiene(valor, modulo) {
  if (!MODULOS.includes(modulo)) {
    console.error(
      `[modulos] Módulo desconocido: ${JSON.stringify(modulo)}. ` +
      `Usa M.COMEDOR, M.HOSPITAL o M.RETAIL. Válidos: ${MODULOS.join(', ')}`
    )
    return false
  }
  return modulosDe(valor).includes(modulo)
}

/* Pantallas que OFRECE la unidad: las transversales más la unión de las de
   cada uno de sus módulos. Es lo que la unidad permite; falta cruzarlo con lo
   que el rol puede (permissions.json) y con la bandera de `requiere`. */
function pantallasDe(valor) {
  const ofrecidas = new Set(datos.transversales)
  for (const m of modulosDe(valor))
    for (const f of datos.modulos[m].features) ofrecidas.add(f)
  return ofrecidas
}

const ofrece = (valor, feature) => pantallasDe(valor).has(feature)

module.exports = {
  M, MODULOS, EXCLUSIVOS,
  TRANSVERSALES: datos.transversales,
  REQUIERE: datos.requiere,
  VE_ADEMAS: datos.ve_ademas,
  modulosDe, normalizarTipo, tiene, pantallasDe, ofrece,
}
