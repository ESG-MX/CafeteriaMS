/* Módulos de la unidad — lógica pura (sin React ni red).
   Los datos viven en shared/modulos.json, que este archivo y
   server/lib/modulos.js leen. Aquí queda solo la lectura del texto
   `clients.type` y el cálculo de qué pantallas ofrece una unidad.

   🚨 El código NO compara `type === 'hospital'`: usa tiene(tipo, M.HOSPITAL) o
   pregunta por la pantalla con ofrece(). Así una unidad que es comedor Y
   hospital funciona sin una sola regla especial.

   ⚠️ La lógica de modulosDe()/normalizarTipo() existe TAMBIÉN en el servidor
   (no se puede compartir código entre Vite y CommonJS). modulos.test.js corre
   los mismos casos por los dos lados y falla si divergen. */
import datos from '../../../shared/modulos.json'

// { COMEDOR: 'comedor', HOSPITAL: 'hospital', RETAIL: 'retail' }
export const M = Object.fromEntries(Object.keys(datos.modulos).map(m => [m.toUpperCase(), m]))
export const MODULOS = Object.keys(datos.modulos)
export const EXCLUSIVOS = datos.exclusivos
export const TRANSVERSALES = datos.transversales
export const REQUIERE = datos.requiere
export const VE_ADEMAS = datos.ve_ademas

const porNombre = (v) => String(v).trim().toLowerCase()

/* LEE un valor guardado: tolerante. Un nombre desconocido se ignora en vez de
   tumbar la sesión de una unidad entera. Sin valor devuelve [] = "no se sabe",
   NO 'comedor': el default de la columna lo pone la base, no esta función. */
export function modulosDe(valor) {
  if (valor == null) return []
  const trozos = Array.isArray(valor) ? valor : String(valor).split(',')
  const vistos = new Set(trozos.map(porNombre).filter(m => MODULOS.includes(m)))
  return MODULOS.filter(m => vistos.has(m)).sort()
}

/* ESCRIBE un valor: estricto. Devuelve el texto canónico ('comedor,hospital') o
   `null` si no es válido — nombre desconocido, vacío, o un módulo exclusivo
   (retail) combinado con otro. Quien guarda decide cómo contestar el error. */
export function normalizarTipo(valor) {
  if (valor == null) return null
  const trozos = (Array.isArray(valor) ? valor : String(valor).split(',')).map(porNombre)
  if (!trozos.length || trozos.some(t => !MODULOS.includes(t))) return null
  const unicos = [...new Set(trozos)].sort()
  if (unicos.length > 1 && unicos.some(m => EXCLUSIVOS.includes(m))) return null
  return unicos.join(',')
}

/* 🚨 Un módulo inexistente devolvía `false` en silencio y la pantalla
   simplemente no aparecía. Mismo criterio que assertFeature(): avisa. */
export function tiene(valor, modulo) {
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
export function pantallasDe(valor) {
  const ofrecidas = new Set(datos.transversales)
  for (const m of modulosDe(valor))
    for (const f of datos.modulos[m].features) ofrecidas.add(f)
  return ofrecidas
}

export const ofrece = (valor, feature) => pantallasDe(valor).has(feature)
