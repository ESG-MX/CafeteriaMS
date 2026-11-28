/* Lógica PURA de la pantalla de Vales de los hospitales de formato simple (Demo Simple).
   Sin React ni red: vitest corre en `node` y no monta componentes, así que todo lo que
   decide vive aquí y se prueba. Los componentes solo pintan.
   Diseño y decisiones: docs/BACKLOG.md → U20 y CLAUDE.md → Vales con folio y firma.

   Los límites y la leyenda son los MISMOS que los del servidor (`server/lib/vales.js`);
   una prueba de cableado los compara: si divergen, la pantalla dejaría pasar lo que el
   servidor rechaza, o rechazaría lo que el servidor acepta. */
import { normalizarPiso, pisoError, MAX_COMENTARIO } from './capturaPiso'
import { M, tiene } from '../context/modulos'
import { normalizarUnidad } from './unidad'

export const MAX_LINEAS_VALE = 150           // dietas por vale de pacientes
export const MAX_FORANEOS_POR_COMIDA = 500   // tope técnico contra un tecleo de más
export const MAX_AUTORIZA = 255
// Mismo concepto que `server/lib/vales.js`: lo que separa los foráneos del resto (una prueba compara los dos).
export const CONCEPTO_FORANEOS = 'Foráneos'
// Sin límite VISIBLE: solo al pasarse sale esta leyenda.
export const MSG_LIMITE = 'Límite superado para esta operación'

export const COMIDAS = [
  { key: 'desayuno', label: 'Desayuno', plural: 'Desayunos', icon: '🌅' },
  { key: 'comida',   label: 'Comida',   plural: 'Comidas',   icon: '🍽️' },
  { key: 'cena',     label: 'Cena',     plural: 'Cenas',     icon: '🌙' },
]
const COMIDA = Object.fromEntries(COMIDAS.map(c => [c.key, c]))
export const etiquetaComida = (k) => COMIDA[k]?.label ?? k
export const pluralComida   = (k) => COMIDA[k]?.plural ?? k
// «1 desayuno», «2 desayunos»: el resumen de la firma no debe decir «1 desayunos».
export const cantidadComida = (k, n) => `${n} ${(Number(n) === 1 ? etiquetaComida(k) : pluralComida(k)).toLowerCase()}`

const limpiar = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

// «Hoy» en la hora LOCAL del navegador (la pantalla trabaja con la fecha que se ve).
export const hoyLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/* ── Pestañas ──────────────────────────────────────────────────────────────
   La regla es el FORMATO de la unidad (igual que Configuración → Facturación y la
   captura por piso): simple y sin censo → vales por piso y de foráneos; detallado o con
   censo → el vale de siempre (Demo Company C, que NO cambia).
   `unidad` en null = todavía no se sabe: se devuelve null y la pantalla espera. */
export const esFormatoSimple = (unidad) =>
  !!unidad && unidad.modoComanda !== 'detailed' && !unidad.usaCenso

/* Unidad DUAL en el sentido de esta pantalla: comedor + hospital en formato simple y sin censo
   (Demo Simple). Colaciones y Servicios por cantidad son de Demo Company C y ahí no se ofrecen.
   Una dual con formato detallado o con censo NO entra: conserva todo. */
export const esDualSimple = (unidad) =>
  !!unidad && tiene(unidad.tipo, M.COMEDOR) && tiene(unidad.tipo, M.HOSPITAL) && esFormatoSimple(unidad)

/* ¿El ticket de cobro IMPRESO lleva el precio? No, en la dual simple (petición del cliente). Recibe la
   fila CRUDA de `clients` —de `/clients/:id` o del bloque `unidad` de la copia local— para que con red y
   sin red decida la MISMA regla. Devuelve true/false; quien no tenga la fila aún (null) decide su default. */
export const ocultaPrecioDeTicket = (fila) => esDualSimple(normalizarUnidad(fila))

export function pestanasDeVales(unidad) {
  if (!unidad) return null
  const comunes = esDualSimple(unidad) ? [] : [
    { id: 'colaciones', label: '🥤 Colaciones' },
    { id: 'servicios',  label: '👥 Servicios' },
  ]
  if (!esFormatoSimple(unidad)) return [{ id: 'vales', label: '📄 Vales' }, ...comunes]
  /* Los foráneos se cobran por COMEDOR: solo hay pestaña en una unidad que lo tenga (la dual). */
  const foraneos = tiene(unidad.tipo, M.COMEDOR) ? [{ id: 'foraneos', label: '🧑‍⚕️ Personal Foráneos' }] : []
  return [{ id: 'pacientes', label: '📄 Pacientes' }, ...foraneos, ...comunes]
}

/* La pestaña que se ve: la elegida si existe en esta unidad; si no, la primera. Así
   cambiar de unidad (o que llegue la config) nunca deja una pestaña que no existe. */
export const pestanaActiva = (pestanas, elegida) =>
  !pestanas ? null : (pestanas.some(p => p.id === elegida) ? elegida : pestanas[0].id)

/* ── Vale de PACIENTES: líneas de (comida, piso, dieta, comentario) ───────── */
// Cada línea lleva un id propio: la lista se quita desde el medio, así que el índice
// no sirve de llave.
let contador = 0
const idNuevo = () => `v${++contador}`

export const errorDeLimite = () => `${MSG_LIMITE} (máximo ${MAX_LINEAS_VALE} dietas por vale)`

/* Agrega `cantidad` líneas INDEPENDIENTES de una dieta, en esa comida y ese piso: cada
   una es una charola y lleva su propio comentario. Devuelve `{ lines }` o `{ error }`;
   nunca agrega a medias. */
export function agregarLineasVale(lines, { meal, floor, dieta, cantidad }) {
  if (!COMIDA[meal]) return { error: 'Elige el servicio' }
  const ep = pisoError(floor)
  if (ep) return { error: ep }
  if (!dieta || dieta.id == null) return { error: 'Selecciona una dieta' }
  const n = Number(cantidad)
  if (!Number.isInteger(n) || n < 1) return { error: 'La cantidad debe ser un número entero de 1 o más' }
  if (lines.length + n > MAX_LINEAS_VALE) return { error: errorDeLimite() }
  const piso = normalizarPiso(floor)
  const nuevas = Array.from({ length: n }, () => (
    { id: idNuevo(), meal, floor: piso, diet_id: Number(dieta.id), diet_name: dieta.name, comments: '' }))
  return { lines: [...lines, ...nuevas] }
}

/* ── Vale de FORÁNEOS: cuántos desayunos, comidas y cenas (sin personas ni piso) ── */
export function agregarForanea(lines, meal, cantidad) {
  if (!COMIDA[meal]) return { error: 'Elige el servicio' }
  const n = Number(cantidad)
  if (!Number.isInteger(n) || n < 1) return { error: 'La cantidad debe ser un número entero de 1 o más' }
  const previo = lines.find(l => l.meal === meal)
  const suma = (previo?.qty || 0) + n
  if (suma > MAX_FORANEOS_POR_COMIDA)
    return { error: `${MSG_LIMITE} (máximo ${MAX_FORANEOS_POR_COMIDA} por servicio)` }
  // Una línea por comida: agregar otra vez la misma comida SUMA, no repite renglón.
  const otras = lines.filter(l => l.meal !== meal)
  const nueva = { id: previo?.id ?? idNuevo(), meal, qty: suma }
  const orden = COMIDAS.map(c => c.key)
  return { lines: [...otras, nueva].sort((a, b) => orden.indexOf(a.meal) - orden.indexOf(b.meal)) }
}

export const totalForaneos = (lines) => lines.reduce((s, l) => s + (Number(l.qty) || 0), 0)

/* ── Validación antes de abrir la firma ───────────────────────────────────── */
/* `tipo` = 'paciente' | 'foraneo'. Devuelve el motivo, o null si está listo para firmar.
   El servidor vuelve a validar todo: esto solo evita un viaje por algo que ya se ve. */
export function validarVale(tipo, { authorized_by, service_date, lines, comments }, hoy = hoyLocal()) {
  const quien = limpiar(authorized_by)
  if (!quien) return 'Indica quién autoriza el vale'
  if (quien.length > MAX_AUTORIZA) return 'El nombre de quien autoriza es demasiado largo'
  if (service_date && service_date < hoy) return 'La fecha no puede ser anterior a hoy'
  if (!lines.length) return tipo === 'foraneo' ? 'Agrega al menos un servicio' : 'Agrega al menos una dieta'
  if (lines.length > MAX_LINEAS_VALE) return errorDeLimite()
  if (tipo === 'foraneo') {
    if (String(comments ?? '').length > MAX_COMENTARIO) return `La nota no puede pasar de ${MAX_COMENTARIO} caracteres`
  } else {
    const i = lines.findIndex(l => String(l.comments ?? '').length > MAX_COMENTARIO)
    if (i >= 0) return `Línea ${i + 1}: el comentario no puede pasar de ${MAX_COMENTARIO} caracteres`
  }
  return null
}

export const errorDeFirma = (firma) => (firma ? null : 'Falta la firma de quien autoriza')

/* Lo que se manda a `POST /api/vales/pacientes` y `/foraneos`. `extra` trae `client_id`. */
export const armarPayloadPacientes = ({ authorized_by, service_date, lines }, firma, extra = {}) => ({
  ...extra,
  authorized_by: limpiar(authorized_by),
  service_date,
  signature: firma,
  lines: lines.map(l => ({
    meal: l.meal, floor: l.floor, diet_id: l.diet_id, comments: String(l.comments ?? '').trim(),
  })),
})

export const armarPayloadForaneos = ({ authorized_by, service_date, lines, comments }, firma, extra = {}) => ({
  ...extra,
  authorized_by: limpiar(authorized_by),
  service_date,
  signature: firma,
  comments: String(comments ?? '').trim(),
  lines: lines.map(l => ({ meal: l.meal, qty: Number(l.qty) })),
})

/* ── «Vales del día»: servicio → piso → dieta (pacientes), o por servicio (foráneos) ── */
const colador = new Intl.Collator('es', { numeric: true, sensitivity: 'base' })

/* `vales` = la respuesta de `GET /api/vales?kind=paciente`: cada vale trae `lineas` =
   [{ meal, piso, dieta, n }]. Devuelve el total y, por servicio (en su orden natural,
   solo los que tienen algo), sus pisos y las dietas de cada piso con cuántas. El mismo
   piso escrito distinto («5», «5 », «5») se junta; los pisos van en orden numérico. */
export function agruparPacientes(vales) {
  const porComida = new Map()
  for (const v of vales || []) {
    for (const l of v.lineas || []) {
      const n = Number(l.n) || 0
      if (!n) continue
      const pisos = porComida.get(l.meal) ?? new Map()
      porComida.set(l.meal, pisos)
      const nombre = normalizarPiso(l.piso)
      const llave = nombre.toLowerCase()
      const piso = pisos.get(llave) ?? { piso: nombre, total: 0, dietas: new Map() }
      pisos.set(llave, piso)
      piso.total += n
      piso.dietas.set(l.dieta, (piso.dietas.get(l.dieta) || 0) + n)
    }
  }
  const servicios = COMIDAS.filter(c => porComida.has(c.key)).map(c => {
    const pisos = [...porComida.get(c.key).values()]
      .sort((a, b) => colador.compare(a.piso, b.piso))
      .map(p => ({
        piso: p.piso, total: p.total,
        dietas: [...p.dietas].map(([dieta, n]) => ({ dieta, n }))
          .sort((a, b) => (b.n - a.n) || colador.compare(a.dieta ?? '', b.dieta ?? '')),
      }))
    return { meal: c.key, label: c.label, plural: c.plural, total: pisos.reduce((s, p) => s + p.total, 0), pisos }
  })
  return { total: servicios.reduce((s, x) => s + x.total, 0), servicios }
}

/* `vales` = `GET /api/vales?kind=foraneo`: cada vale trae `lineas` = [{ meal, qty }]. */
export function agruparForaneos(vales) {
  const porComida = new Map()
  for (const v of vales || [])
    for (const l of v.lineas || [])
      porComida.set(l.meal, (porComida.get(l.meal) || 0) + (Number(l.qty) || 0))
  const servicios = COMIDAS.filter(c => porComida.get(c.key)).map(c =>
    ({ meal: c.key, label: c.label, plural: c.plural, total: porComida.get(c.key) }))
  return { total: servicios.reduce((s, x) => s + x.total, 0), servicios }
}

/* ── Panel «Comandas del Día» (pantalla Comandas): los foráneos en UNA tarjeta, con sus vales dentro ──────
   Cada vale de foráneos son N comandas por cantidad (una por comida). En el panel de Comandas salían como filas
   sueltas, distintas a las tarjetas de piso: aquí van en una sola tarjeta «Personal Foráneos» con el total de
   raciones de TODOS los vales y, dentro, cada vale (folio y su total) con sus servicios, como «Vales del día».
   Recibe las comandas del día (`GET /comandas`); null si no hay foráneos. */
export const esForanea = (c) => c?.bulk_concept === CONCEPTO_FORANEOS

export function agruparForaneosDelDia(comandas) {
  const porVale = new Map()
  for (const c of comandas || []) {
    if (!esForanea(c)) continue
    const llave = `vale|${c.vale_id ?? `sin-vale-${c.id}`}`
    if (!porVale.has(llave)) porVale.set(llave, { llave, folio: c.vale_folio || '—', nota: '', porComida: new Map() })
    const g = porVale.get(llave)
    // La nota del vale viaja en el comentario de sus comandas (es la misma en todas): se toma la primera con texto.
    if (!g.nota) g.nota = String(c.comments ?? '').trim()
    g.porComida.set(c.meal, (g.porComida.get(c.meal) || 0) + (Number(c.bulk_qty) || 1))
  }
  if (!porVale.size) return null
  const vales = [...porVale.values()].map(g => {
    const servicios = COMIDAS.filter(m => g.porComida.get(m.key))
      .map(m => ({ meal: m.key, label: m.label, total: g.porComida.get(m.key) }))
    return { llave: g.llave, folio: g.folio, total: servicios.reduce((s, x) => s + x.total, 0), servicios, ...(g.nota ? { nota: g.nota } : {}) }
  })
  return { llave: 'foraneos', total: vales.reduce((s, x) => s + x.total, 0), vales }
}

/* ── Panel «Comandas del Día»: los vales de PACIENTES en UNA tarjeta «Vales Pacientes» ───────────────────
   Las charolas que nacieron de un vale de pacientes (tienen `vale_id` y NO son de foráneos) se separan de las de
   comanda normal y se juntan en una sola tarjeta: total de dietas y, dentro, cada vale (folio y su total) →
   servicio → piso → dieta con cuántas, como «Vales del día». Recibe las comandas del día; null si no hay. */
export const esDePacienteVale = (c) => c?.vale_id != null && !esForanea(c)

export function agruparValesPacientes(comandas) {
  const porVale = new Map()
  for (const c of comandas || []) {
    if (!esDePacienteVale(c)) continue
    const llave = `vale|${c.vale_id}`
    if (!porVale.has(llave)) porVale.set(llave, { llave, folio: c.vale_folio || '—', total: 0, porComida: new Map() })
    const v = porVale.get(llave)
    v.total += 1
    const piso = normalizarPiso(c.bed_number) || 'Sin piso'
    const pisos = v.porComida.get(c.meal) || v.porComida.set(c.meal, new Map()).get(c.meal)
    const p = pisos.get(piso.toLowerCase()) || pisos.set(piso.toLowerCase(), { piso, total: 0, dietas: new Map() }).get(piso.toLowerCase())
    p.total += 1
    const dieta = c.diet_name || 'Sin dieta'
    p.dietas.set(dieta, (p.dietas.get(dieta) || 0) + 1)
  }
  if (!porVale.size) return null
  const vales = [...porVale.values()].map(v => ({
    llave: v.llave, folio: v.folio, total: v.total,
    servicios: COMIDAS.filter(m => v.porComida.has(m.key)).map(m => {
      const pisos = [...v.porComida.get(m.key).values()].map(p => ({
        llave: `${v.llave}|${m.key}|${p.piso.toLowerCase()}`, piso: p.piso, total: p.total,
        dietas: [...p.dietas].map(([dieta, n]) => ({ dieta, total: n })),
      }))
      return { meal: m.key, label: m.label, total: pisos.reduce((s, x) => s + x.total, 0), pisos }
    }),
  }))
  return { llave: 'vales-pacientes', total: vales.reduce((s, x) => s + x.total, 0), vales }
}

// Los folios del día, del más reciente al más antiguo (el servidor ya los manda así).
export const foliosDelDia = (vales) =>
  (vales || []).map(v => ({ id: v.id, folio: v.folio, autoriza: v.authorized_by, total: v.total, hora: v.created_at, ...(v.nota ? { nota: v.nota } : {}) }))
