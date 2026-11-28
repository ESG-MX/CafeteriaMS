// ─────────────────────────────────────────────────────────────────────────
// CAPTURA POR PISO (formato simple): un piso + N dietas con su comentario.
//
// Toda la lógica vive AQUÍ, pura, porque vitest corre en `node` y no monta
// React: el formulario (`components/CamposPiso.jsx`) solo pinta y llama a estas
// funciones. Lo que decide el servidor está en `comandas.service.js →
// createFloorComandas`; los límites de abajo deben ser los MISMOS (hay una
// prueba de cableado que lo compara). Ver CLAUDE.md → Captura por piso.
// ─────────────────────────────────────────────────────────────────────────
import { esComandaDePiso } from './formato'

export const MAX_PISO       = 50
export const MAX_COMENTARIO = 200
export const MAX_CANTIDAD   = 30    // por vez: un 500 tecleado de más no genera 500 etiquetas
export const MAX_LINEAS     = 60    // por registro

// Mismo literal que el servidor (`PISO_VALIDO`): letras con acentos, números,
// espacios, guion, punto, coma y diagonal.
export const PISO_VALIDO = /^[\p{L}\p{N} .,\-\/]{1,50}$/u
const FUERA_DE_PISO = /[^\p{L}\p{N} .,\-\/]/gu

// Lo que se deja teclear en el campo: lo demás ni aparece.
export const limpiarPiso = (v) => String(v ?? '').replace(FUERA_DE_PISO, '').slice(0, MAX_PISO)

// Espacios de las orillas fuera y los internos colapsados (igual que el servidor).
export const normalizarPiso = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

export function pisoError(v) {
  const p = normalizarPiso(v)
  if (!p) return 'Indica el piso'
  if (!PISO_VALIDO.test(p) || !/[\p{L}\p{N}]/u.test(p))
    return `Piso inválido: letras, números, espacios, guion, punto, coma y diagonal (máx. ${MAX_PISO})`
  return null
}

// «Agregar» solo se habilita con un piso válido y una dieta elegida: sin eso no hay
// qué agregar, y un botón que responde con un error es peor que uno apagado.
export const puedeAgregar = (floor, dietaId) =>
  pisoError(floor) === null && dietaId != null && String(dietaId) !== ''

/* Alto de la zona de captura para que llene la pantalla SIN que la página se
   desplace: lo que queda de la ventana desde donde EMPIEZA la rejilla. Se mide en
   lugar de fijarse con `calc(100vh − N rem)` porque lo que hay encima (encabezado,
   título, el panel de Horarios) cambia, y un número estimado dejaba un scroll de
   página de ~3 rem (visto en pantalla, 14-oct). El margen inferior es el padding de
   `<main>` (1.5 rem) más un par de píxeles de redondeo. */
export const ALTO_MINIMO_REJILLA = 480
export const MARGEN_INFERIOR_REJILLA = 26
export const calcularAlto = (altoVentana, topDelDocumento) =>
  Math.max(ALTO_MINIMO_REJILLA, Math.round(altoVentana - topDelDocumento - MARGEN_INFERIOR_REJILLA))

export const REGISTRO_VACIO = { floor: '', lines: [] }

// Cada línea lleva un id propio: la lista se reordena y se quitan elementos del
// medio, así que el índice no sirve de llave.
let contador = 0
const idNuevo = () => `l${++contador}`

/* Agrega `cantidad` líneas INDEPENDIENTES de una dieta: cada una es una charola
   y lleva su propio comentario. Devuelve `{ lines }` o `{ error }`; nunca agrega
   a medias. */
export function agregarLineas(lines, dieta, cantidad) {
  if (!dieta || dieta.id == null) return { error: 'Selecciona una dieta' }
  const n = Number(cantidad)
  if (!Number.isInteger(n) || n < 1) return { error: 'La cantidad debe ser un número entero de 1 o más' }
  if (n > MAX_CANTIDAD) return { error: `Máximo ${MAX_CANTIDAD} por vez` }
  const caben = MAX_LINEAS - lines.length
  if (n > caben) {
    return { error: caben > 0
      ? `Solo caben ${caben} dieta(s) más en este registro (máximo ${MAX_LINEAS})`
      : `Ya tienes el máximo de ${MAX_LINEAS} dietas en este registro` }
  }
  const nuevas = Array.from({ length: n }, () => (
    { id: idNuevo(), diet_id: Number(dieta.id), diet_name: dieta.name, comments: '' }))
  return { lines: [...lines, ...nuevas] }
}

export const quitarLinea = (lines, id) => lines.filter(l => l.id !== id)

// El tope se aplica al TECLEAR: no hay forma de pasarse de 200.
export const cambiarComentario = (lines, id, texto) =>
  lines.map(l => l.id === id ? { ...l, comments: String(texto ?? '').slice(0, MAX_COMENTARIO) } : l)

// null = listo para registrar.
export function validarRegistro({ floor, lines }) {
  const e = pisoError(floor)
  if (e) return e
  if (!lines.length) return 'Agrega al menos una dieta'
  if (lines.length > MAX_LINEAS) return `Máximo ${MAX_LINEAS} dietas por registro`
  const i = lines.findIndex(l => String(l.comments ?? '').length > MAX_COMENTARIO)
  if (i >= 0) return `Línea ${i + 1}: el comentario no puede pasar de ${MAX_COMENTARIO} caracteres`
  return null
}

/* Lo que se manda a `POST /comandas/floor`. `extra` trae lo que el servicio
   necesita según la unidad (`client_id`, y `meal` + `service_date` solo cuando NO
   manda el reloj). */
export const armarPayload = ({ floor, lines }, extra = {}) => ({
  ...extra,
  floor: normalizarPiso(floor),
  lines: lines.map(l => ({ diet_id: l.diet_id, comments: String(l.comments ?? '').trim() })),
})

/* ── Panel "Comandas de hoy": una tarjeta por (turno, piso), no 40 sueltas ──
   Conserva el orden de aparición. Lo que NO es de piso (paciente, colaciones)
   sigue como fila individual. */
// Los grupos que el operador CONTRAJO (por su llave). Se guarda lo contraído y
// no lo abierto: un piso que aparece por primera vez nace desplegado.
export const alternarLlave = (conjunto, llave) => {
  const n = new Set(conjunto)
  if (n.has(llave)) n.delete(llave); else n.add(llave)
  return n
}

export function agruparPorPiso(comandas) {
  const salida = []
  const indice = new Map()
  for (const c of comandas || []) {
    if (!esComandaDePiso(c)) { salida.push({ tipo: 'fila', c }); continue }
    const llave = `${c.meal}|${normalizarPiso(c.bed_number).toLowerCase()}`
    if (!indice.has(llave)) {
      const g = { tipo: 'piso', llave: llave, piso: normalizarPiso(c.bed_number), meal: c.meal, comandas: [] }
      indice.set(llave, g)
      salida.push(g)
    }
    indice.get(llave).comandas.push(c)
  }
  for (const g of salida) if (g.tipo === 'piso') g.comandas.sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
  return salida
}

/* ── Cocina: las charolas de un mismo piso juntas, por turno ───────────────
   Solo si hay comandas de piso: en una unidad con paciente (Demo Company C) el orden
   de llegada NO se toca. Los números se comparan como números ("2" antes que "10"). */
const ORDEN_TURNO = ['desayuno', 'comida', 'cena', 'colacion_matutina', 'colacion_vespertina']
const turnoIdx = (m) => { const i = ORDEN_TURNO.indexOf(m); return i < 0 ? ORDEN_TURNO.length : i }
const colador = new Intl.Collator('es', { numeric: true, sensitivity: 'base' })

export function ordenarComandas(filas) {
  if (!filas.some(esComandaDePiso)) return filas
  return [...filas].sort((a, b) => {
    const pa = esComandaDePiso(a), pb = esComandaDePiso(b)
    if (pa !== pb) return pa ? -1 : 1
    const t = turnoIdx(a.meal) - turnoIdx(b.meal)
    if (t) return t
    if (pa) {
      const p = colador.compare(normalizarPiso(a.bed_number), normalizarPiso(b.bed_number))
      if (p) return p
    }
    return (a.id ?? 0) - (b.id ?? 0)
  })
}
