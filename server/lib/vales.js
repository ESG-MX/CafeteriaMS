// ─────────────────────────────────────────────────────────────────────────
// Reglas PURAS de los vales (sin base de datos ni Express). Se prueban sin dobles.
// Ver docs/BACKLOG.md → U20 y CLAUDE.md → Vales de hospitales de formato simple.
// ─────────────────────────────────────────────────────────────────────────

const httpError = (status, message) => Object.assign(new Error(message), { status })

// Una firma pesa unos KB: el tope evita que un canvas mal configurado suba MB.
// Es el MISMO que usa Recepción de charolas (`entregas.service.js`).
const MAX_FIRMA = 400_000
const MAX_AUTORIZA = 255
// Sin límite VISIBLE en pantalla: solo al pasarse sale esta leyenda.
const MSG_LIMITE = 'Límite superado para esta operación'
const MAX_LINEAS_VALE = 150           // dietas por vale de pacientes
const MAX_FORANEOS_POR_COMIDA = 500   // tope técnico contra un tecleo de más
const FOLIO_DIGITOS = 5

/* Los FORÁNEOS cobran el servicio de su comida, buscado por NOMBRE en el catálogo
   de la unidad. Los PACIENTES cobran el servicio base de la unidad (el que ya se
   elige en Configuración → Facturación), sea la comida que sea. */
const SERVICIO_POR_COMIDA = { desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena' }

const limpiar = (v) => String(v ?? '').trim().replace(/\s+/g, ' ')

/* <clients.code>-V00001, o U<id>-V00001 si la unidad no tiene código: así no se
   bloquea el registro de una unidad sin código (hoy hay varias, de prueba). */
function formatearFolio(client, num) {
  const base = limpiar(client?.code) || `U${client?.id}`
  return `${base}-V${String(num).padStart(FOLIO_DIGITOS, '0')}`
}

/* Devuelve el motivo si la firma no sirve, o null si está bien. */
function errorDeFirma(firma) {
  const f = String(firma ?? '')
  if (!f) return 'Falta la firma de quien autoriza'
  if (!f.startsWith('data:image/')) return 'La firma no es válida'
  if (f.length > MAX_FIRMA) return 'La firma es demasiado grande'
  return null
}

/* Suma las cantidades de las líneas por comida. Una línea mala (comida desconocida o
   cantidad que no es un entero ≥ 1) o una comida que pasa del tope lanza el 400.
   Devuelve [{ meal, qty }] en el orden de `comidas`, solo las que tienen algo. */
function sumarForaneos(lineas, comidas) {
  const suma = {}
  lineas.forEach((l, i) => {
    if (!comidas.includes(l?.meal)) throw httpError(400, `Línea ${i + 1}: servicio no válido`)
    const qty = Number(l?.qty)
    if (!Number.isInteger(qty) || qty < 1)
      throw httpError(400, `Línea ${i + 1}: la cantidad debe ser un número entero mayor a 0`)
    suma[l.meal] = (suma[l.meal] || 0) + qty
  })
  for (const m of comidas)
    if ((suma[m] || 0) > MAX_FORANEOS_POR_COMIDA)
      throw httpError(400, `${MSG_LIMITE} (máximo ${MAX_FORANEOS_POR_COMIDA} por servicio)`)
  return comidas.filter(m => suma[m]).map(m => ({ meal: m, qty: suma[m] }))
}

/* Cómo se llama, en `comandas.bulk_concept`, la comanda por cantidad de un vale de foráneos.
   Es lo que separa a los foráneos de lo demás: los reportes de hospital los EXCLUYEN y los de
   comedor los incluyen. Una sola definición: si diverge, un reporte los pierde o los duplica. */
const CONCEPTO_FORANEOS = 'Foráneos'

module.exports = {
  httpError, limpiar, formatearFolio, errorDeFirma, sumarForaneos,
  MAX_FIRMA, MAX_AUTORIZA, MSG_LIMITE, MAX_LINEAS_VALE, MAX_FORANEOS_POR_COMIDA,
  FOLIO_DIGITOS, SERVICIO_POR_COMIDA, CONCEPTO_FORANEOS,
}
