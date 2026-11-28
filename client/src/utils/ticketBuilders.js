// Constructores de ticket — SOLO arman HTML a partir de datos.
// Se separaron de printer.js: ese módulo importa qz-tray (librería del
// navegador) y eso impedía probarlos. Aquí no hay window, DOM ni red.
// Ver CLAUDE.md → Personalización por cliente.
//
// 🚨 Todo dato que venga de una persona o de un catálogo (nombres, comentarios,
// piso, productos) pasa por `esc` antes de ir en la plantilla: el ticket se
// escribe con `document.write` en una ventana del mismo origen que la app, y un
// comentario con HTML se ejecutaría ahí. Ver html.js y docs/BACKLOG.md → U17.
import { esc } from './html'

/* Referencia de un cobro que aún no llegó a la central. Lleva la unidad delante
   para que dos cajas sin conexión no produzcan la misma, y un trozo de la clave
   de idempotencia, que es lo que permite casarlo con la fila cuando suba.
   Corta a propósito: se dicta por teléfono y se lee de un papel térmico. */
export const folioLocal = (clientId, clave) =>
  `L${clientId ?? '?'}-${String(clave ?? '').replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase() || '??????'}`

/* 🚨 El folio que se VE en pantalla, con el mismo criterio que el que se
   IMPRIME (`buildTicketHTML`, abajo). Estaban escritos por separado y solo el
   impreso contemplaba el cobro sin conexión: en pantalla salía "#undefined".
   ⚠️ En una unidad con `print_ticket = 0` —Demo Company A— la vista en pantalla es el
   ÚNICO ticket que existe, así que ahí el defecto se llevaba la referencia
   local entera: el respaldo de un cobro que solo vive en esa máquina.
   🔑 Viven JUNTOS para que no puedan volver a divergir. Al tocar uno, el otro
   está a diez líneas. */
export const folioVisible = (result, clientId) =>
  result?.purchase_id ? `#${result.purchase_id}`
    : (result?.local ? folioLocal(clientId, result?.clave) : '—')

/* `ocultarPrecio` (dual simple): el ticket no imprime la fila «Precio». SOLO con `true` exacto: cualquier otro valor
   (ausente, false) conserva el precio de siempre, así los demás clientes no cambian. El cobro no se toca. */
export function buildTicketHTML({ clientName, employeeName, employeeNumber, serviceName, price, timestamp, purchaseId, logoUrl, folio, ocultarPrecio }) {
  const months = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
  const d = new Date(timestamp)
  const fecha = `${String(d.getDate()).padStart(2,'0')}/${months[d.getMonth()]}/${d.getFullYear()}  ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: 80mm auto; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 9pt;
    font-weight: bold;
    color: #000;
    width: 72mm;
    padding: 2mm 2mm 0 2mm;
    -webkit-font-smoothing: none;
    /* display:table fuerza a QZ Tray a medir la altura exacta del contenido
       evitando que tome la altura de página predeterminada (carta/A4)     */
    display: table;
  }
  .center { text-align: center; }
  .row    { display: flex; justify-content: space-between; margin: 1px 0; }
  /* Separador con borde CSS — nunca se parte por ancho */
  .sep    { border-top: 1px dashed #000; margin: 3px 0; }
  .sep-solid { border-top: 2px solid #000; margin: 3px 0; }
  .price  { font-size: 12pt; }
  .big    { font-size: 10pt; letter-spacing: 1px; }
  .logo   { width: 14mm; height: 14mm; object-fit: contain; display: table; margin: 0 auto 1px; }
</style>
</head>
<body>
  <div class="center">
    ${logoUrl ? `<img src="${esc(logoUrl)}" style="width:40mm;display:table;margin:0 auto 2px;" alt="CafeteriaMS">` : '<div class="big">CAFETERIAMS</div>'}
    <div style="font-size:7pt;letter-spacing:2px;">CAFETERIA MANAGEMENT SYSTEM</div>
  </div>

  <div class="sep-solid"></div>

  <div style="margin: 3px 0">
    <div class="row"><span>Empresa:</span><span>${esc(clientName)}</span></div>
    <div class="row"><span>Empleado:</span><span>${esc(employeeName || '—')}</span></div>
    <div class="row"><span>No. Emp:</span><span>${esc(employeeNumber)}</span></div>
  </div>

  <div class="sep"></div>

  <div class="row"><span>Servicio:</span><span>${esc(serviceName)}</span></div>
  ${ocultarPrecio === true ? '' : `<div class="row price"><span>Precio:</span><span>$${Number(price).toFixed(2)}</span></div>`}

  <div class="sep"></div>

  <div style="margin: 2px 0">
    <div class="row"><span>Fecha:</span><span>${fecha}</span></div>
    <div class="row"><span>Folio:</span><span>${esc(purchaseId ? '#' + purchaseId : (folio || '—'))}</span></div>
  </div>
  ${purchaseId ? '' : '<div class="center" style="margin:2px 0"><small>Cobro sin conexion &middot; pendiente de envio</small></div>'}

  <div class="sep-solid"></div>

  <div class="center" style="margin: 2px 0 6mm;">
    <div class="big">¡Buen provecho!</div>
  </div>
</body>
</html>`
}

export function buildRetailTicketHTML({ clientName, items = [], total, payment, orderId, timestamp, logoUrl }) {
  const months = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
  const d = new Date(timestamp)
  const fecha = `${String(d.getDate()).padStart(2,'0')}/${months[d.getMonth()]}/${d.getFullYear()}  ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  const money = n => `$${Number(n || 0).toFixed(2)}`

  const lines = items.map(it => `
    <div class="row"><span>${esc(`${it.quantity} x ${it.name}`)}</span><span>${money(it.unit_price * it.quantity)}</span></div>
  `).join('')

  // Desglose de IVA (precios con IVA incluido): iva = sub - sub/(1+tasa)
  let ivaAmt = 0
  items.forEach(it => {
    const sub  = it.unit_price * it.quantity
    const rate = Number(it.tax_rate) || 0
    if (rate > 0) ivaAmt += sub - sub / (1 + rate / 100)
  })
  const subtotal = (total || 0) - ivaAmt

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: 80mm auto; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 9pt; font-weight: bold; color: #000;
    width: 72mm; padding: 2mm 2mm 0 2mm;
    -webkit-font-smoothing: none; display: table;
  }
  .center { text-align: center; }
  .row    { display: flex; justify-content: space-between; margin: 1px 0; }
  .sep    { border-top: 1px dashed #000; margin: 3px 0; }
  .sep-solid { border-top: 2px solid #000; margin: 3px 0; }
  .total  { font-size: 12pt; }
  .big    { font-size: 10pt; letter-spacing: 1px; }
</style>
</head>
<body>
  <div class="center">
    ${logoUrl ? `<img src="${esc(logoUrl)}" style="width:40mm;display:table;margin:0 auto 2px;" alt="CafeteriaMS">` : '<div class="big">CAFETERIAMS</div>'}
    <div style="font-size:7pt;letter-spacing:2px;">TICKET DE VENTA</div>
  </div>

  <div class="sep-solid"></div>

  <div class="row"><span>Tienda:</span><span>${esc(clientName)}</span></div>

  <div class="sep"></div>

  ${lines}

  <div class="sep"></div>

  ${ivaAmt > 0.004 ? `
  <div class="row"><span>Subtotal:</span><span>${money(subtotal)}</span></div>
  <div class="row"><span>IVA:</span><span>${money(ivaAmt)}</span></div>` : ''}
  <div class="row total"><span>TOTAL:</span><span>${money(total)}</span></div>
  <div class="row"><span>Pago:</span><span>${esc((payment || '').toUpperCase())}</span></div>

  <div class="sep"></div>

  <div style="margin: 2px 0">
    <div class="row"><span>Fecha:</span><span>${fecha}</span></div>
    <div class="row"><span>Folio:</span><span>#${esc(orderId)}</span></div>
  </div>

  <div class="sep-solid"></div>

  <div class="center" style="margin: 2px 0 6mm;">
    <div class="big">¡Gracias por su compra!</div>
  </div>
</body>
</html>`
}

/**
 * Ticket de COMANDA (cocina de hospital). Pensado para que la estación de
 * cocina lo imprima al llegar la comanda. Resalta piso (o cama), servicio y dieta.
 */
const MEAL_LABEL = { desayuno: 'DESAYUNO', comida: 'COMIDA', cena: 'CENA' }

// ── "Shell" compartido del ticket de comanda ──────────────────────────────
// Toda la parte común (encabezado, servicio, dieta, notas, pie) vive aquí.
// Cada BUILDER solo aporta su `mainBlock` (el bloque que cambia por formato).
function comandaTicketShell(data, mainBlock) {
  const { clientName, dietName, meal, comments, serviceDate, orderId, createdBy, timestamp, logoUrl,
          consistency, doublePortion, doubleTray } = data
  const months = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
  const d = new Date(timestamp)
  const hora = `${String(d.getDate()).padStart(2,'0')}/${months[d.getMonth()]} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`

  // "fruta,proteina" → "Fruta, Proteína"; agrega Charola si aplica
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1)
  const portions = (Array.isArray(doublePortion) ? doublePortion : String(doublePortion || '').split(','))
    .map(x => x.trim()).filter(Boolean).map(x => cap(x === 'proteina' ? 'proteína' : x))
  if (doubleTray === true || doubleTray === 1 || doubleTray === '1') portions.push('Charola')
  const dobleLine = portions.length ? portions.join(', ') : ''

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: 80mm auto; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 9pt; font-weight: bold; color: #000;
    width: 72mm; padding: 2mm 2mm 0 2mm;
    -webkit-font-smoothing: none; display: table;
  }
  .center { text-align: center; }
  .row    { display: flex; justify-content: space-between; margin: 1px 0; }
  .sep    { border-top: 1px dashed #000; margin: 3px 0; }
  .sep-solid { border-top: 2px solid #000; margin: 3px 0; }
  .meal   { font-size: 14pt; letter-spacing: 2px; }
  .bed    { font-size: 22pt; line-height: 1.1; }
  .diet   { font-size: 12pt; }
  .lbl    { font-size: 7pt; font-weight: normal; }
  .note   { font-size: 10pt; border: 1.5px solid #000; padding: 2mm; margin-top: 2px; }
</style>
</head>
<body>
  <div class="center">
    ${logoUrl ? `<img src="${esc(logoUrl)}" style="width:34mm;display:table;margin:0 auto 1px;" alt="CafeteriaMS">` : ''}
    <div style="font-size:7pt;letter-spacing:2px;">COMANDA DE COCINA</div>
    <div style="font-size:8pt;">${esc(clientName)}</div>
  </div>

  <div class="sep-solid"></div>

  <div class="center meal">${MEAL_LABEL[meal] || (meal || '').toUpperCase()}</div>

  <div class="sep"></div>

  ${mainBlock}

  <div class="sep"></div>

  <div class="center">
    <div class="lbl">DIETA</div>
    <div class="diet">${esc(dietName || '—')}</div>
  </div>

  ${consistency ? `<div class="row"><span>Consistencia:</span><span>${esc(consistency)}</span></div>` : ''}
  ${dobleLine ? `<div class="row"><span>Doble:</span><span>${esc(dobleLine)}</span></div>` : ''}

  ${comments ? `<div class="note"><span class="lbl">NOTAS:</span><br>${esc(comments)}</div>` : ''}

  <div class="sep"></div>

  <div class="row"><span>Fecha serv.:</span><span>${esc(serviceDate || '—')}</span></div>
  <div class="row"><span>Folio:</span><span>#${esc(orderId)}</span></div>
  <div class="row"><span>Capturó:</span><span>${esc(createdBy || '—')}</span></div>
  <div class="row"><span>Impreso:</span><span>${hora}</span></div>

  <div class="sep-solid"></div>
  <div style="height:6mm;"></div>
</body>
</html>`
}

// ── Registro de BUILDERS de ticket (estrategias por formato) ───────────────
// Agregar un formato nuevo = agregar una entrada aquí + su label en
// client/src/config/ticketTemplates.js. Se elige por cliente (ticket_template).
/* El formato "bed" es el de formato SIMPLE: hoy se captura un PISO (hasta 50
   caracteres, p. ej. "Cuarto Piso - Traumatología"). El tamaño baja con el largo
   porque a 22 pt caben ~15 caracteres en 72 mm. La llave `bed` se conserva: es lo
   que está guardado en `clients.ticket_template`. */
const tamanoDelPiso = (texto) => {
  const n = String(texto ?? '').length
  return n <= 10 ? 22 : n <= 24 ? 14 : 11
}
const buildBedTicket = (data) => comandaTicketShell(data, `
  <div class="center">
    <div class="lbl">PISO</div>
    <div class="bed" style="font-size:${tamanoDelPiso(data.bedNumber)}pt;">${esc(data.bedNumber)}</div>
  </div>`)

const buildPatientTicket = (data) => comandaTicketShell(data, `
  <div class="center">
    <div class="lbl">PACIENTE</div>
    <div class="bed" style="font-size:16pt;">${esc(data.patientName)}</div>
  </div>
  ${data.bedNumber ? `<div class="row"><span>Cama:</span><span>${esc(data.bedNumber)}</span></div>` : ''}
  ${data.department ? `<div class="row"><span>Área:</span><span>${esc(data.department)}</span></div>` : ''}`)

export const TICKET_BUILDERS = { bed: buildBedTicket, patient: buildPatientTicket }

// Elige el builder: la plantilla explícita del cliente manda; si es 'auto'/
// vacía/desconocida, se deriva del contenido (hay paciente → detallado).
export function resolveTicketBuilder(template, data) {
  if (TICKET_BUILDERS[template]) return TICKET_BUILDERS[template]
  return data.patientName && String(data.patientName).trim() ? TICKET_BUILDERS.patient : TICKET_BUILDERS.bed
}

/** Fachada retrocompatible: arma el HTML según la plantilla del ticket. */
export function buildComandaTicketHTML(data) {
  return resolveTicketBuilder(data.ticketTemplate, data)(data)
}
