/* ─────────────────────────────────────────────────────────────────────────
   Comprobante de recepción de charolas, para imprimir o guardar como PDF.

   Se arma en HTML y se manda a la impresión del navegador — el usuario elige
   "Guardar como PDF". Sin librería: es el mismo camino que las etiquetas y los
   tickets, y una dependencia de PDF no compra nada que esto no dé.

   El constructor es PURO (sin `window`) para poder probarlo, igual que
   `ticketBuilders.js`. Lo que abre la ventana está al final.
───────────────────────────────────────────────────────────────────────── */

const MEALS = {
  desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena',
  colacion_matutina: 'Colación matutina', colacion_vespertina: 'Colación vespertina',
}

import { esc } from './html'   // el escapador compartido (también escapa la comilla simple)

/* 🔒 La firma va dentro de un <img src="…"> en un popup del MISMO origen que la app:
   un valor que rompa el atributo ejecutaría script con la sesión de quien imprime.
   Solo se usa lo que produce FirmaCanvas (PNG en base64) y, además, se escapa. La
   MISMA expresión valida el servidor al guardarla (entregas.service.js, FIRMA_PNG);
   una prueba de cableado falla si divergen. */
export const FIRMA_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
export const firmaSegura = (f) => (typeof f === 'string' && FIRMA_PNG.test(f) ? f : '')

const fecha = (d) => d
  ? new Date(String(d).slice(0, 10) + 'T00:00:00')
      .toLocaleDateString('es-MX', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
  : '—'

const hora = (d) => d ? new Date(d).toLocaleString('es-MX') : '—'

// Cuerpo de UN comprobante. Se extrae para poder apilar varios en un mismo
// documento: el navegador bloquea la segunda ventana emergente, así que bajar
// diez por separado es imposible — se imprimen todos juntos, uno por página.
function cuerpo(e, firma = '') {
  const dif = (e.received ?? 0) - (e.sent ?? 0)
  const img = firmaSegura(firma)
  return `
  <h1>Comprobante de recepción de charolas</h1>
  <p class="sub">${esc(e.__cliente || '')}</p>

  <div class="caja">
    <table>
      <tr><td class="k">Fecha del servicio</td><td>${esc(fecha(e.service_date))}</td></tr>
      <tr><td class="k">Turno</td><td>${esc(MEALS[e.meal] || e.meal)}</td></tr>
      <tr><td class="k">Área</td><td><b>${esc(e.department)}</b></td></tr>
    </table>
  </div>

  <div class="cifras">
    <div class="c"><b>${esc(e.patients ?? '—')}</b><span>Pacientes</span></div>
    <div class="c"><b>${esc(e.sent ?? 0)}</b><span>Enviadas</span></div>
    <div class="c"><b>${esc(e.received ?? 0)}</b><span>Recibidas</span></div>
  </div>

  ${dif !== 0 ? `<div class="caja"><table>
      <tr><td class="k">Diferencia</td><td class="dif">${dif > 0 ? '+' : ''}${esc(dif)} charola(s)</td></tr>
      <tr><td class="k">Motivo</td><td>${esc(e.reason || '—')}</td></tr>
    </table></div>` : ''}

  ${e.notes ? `<div class="caja">
    <div style="font-size:10px;color:#667;margin-bottom:4px">Observaciones de quien recibe</div>
    <div style="font-size:12px">${esc(e.notes)}</div>
  </div>` : ''}

  <div class="caja firma">
    ${img ? `<img src="${esc(img)}" alt="Firma">`
      : firma ? '<p style="color:#a35;font-size:11px">Firma con formato no válido: no se muestra</p>'
      : '<p style="color:#889;font-size:11px">Sin firma guardada</p>'}
    <div class="linea"></div>
    <div class="nom">${esc(e.received_by)}</div>
    <div style="font-size:10px;color:#667">Nombre y firma de quien recibe</div>
  </div>

  <div class="caja"><table>
    <tr><td class="k">Entregó (el operador)</td><td>${esc(e.delivered_by_name || '—')}</td></tr>
    ${e.signed_at ? `<tr><td class="k">Firmada</td><td>${esc(hora(e.signed_at))}</td></tr>` : ''}
    <tr><td class="k">Registrada en el sistema</td><td>${esc(hora(e.created_at))}</td></tr>
  </table></div>

  <p class="pie">CafeteriaMS · Comprobante #${esc(e.id)}</p>`
}

/** Uno o varios comprobantes en un mismo documento, uno por página. */
export function buildComprobantesHTML(entregas, { cliente = '', firmas = {} } = {}) {
  const lista = Array.isArray(entregas) ? entregas : [entregas]
  const titulo = lista.length === 1
    ? `Comprobante ${esc(lista[0].department)} — ${esc(MEALS[lista[0].meal] || lista[0].meal)}`
    : `Comprobantes de recepción (${lista.length})`
  return `<!doctype html><html><head><meta charset="utf-8">
<title>${titulo}</title>
<style>
  @page { size: letter; margin: 18mm }
  body { font-family: Arial, Helvetica, sans-serif; color: #0F172A; margin: 0 }
  h1 { font-size: 17px; margin: 0 0 2px }
  .sub { font-size: 12px; color: #667; margin: 0 0 18px }
  .caja { border: 1px solid #ccd; border-radius: 6px; padding: 14px; margin-bottom: 14px }
  table { width: 100%; border-collapse: collapse }
  td { padding: 5px 0; font-size: 12px; vertical-align: top }
  td.k { color: #667; width: 38% }
  .cifras { display: flex; gap: 10px; margin-bottom: 14px }
  .c { flex: 1; border: 1px solid #ccd; border-radius: 6px; padding: 10px; text-align: center }
  .c b { display: block; font-size: 22px }
  .c span { font-size: 10px; color: #667; text-transform: uppercase; letter-spacing: .04em }
  .dif { color: #a35; font-weight: bold }
  .firma { text-align: center; padding: 10px 0 }
  .firma img { max-height: 110px; max-width: 100% }
  .linea { border-top: 1px solid #334; width: 60%; margin: 6px auto 4px }
  .nom { font-size: 13px; font-weight: bold }
  .pie { font-size: 9px; color: #889; margin-top: 16px; text-align: center }
  /* Uno por página: cada comprobante es un documento independiente. El último
     sin salto, o el PDF sale con una hoja en blanco al final. */
  .doc { page-break-after: always }
  .doc:last-child { page-break-after: auto }
</style></head><body>
${lista.map(e => `<div class="doc">${cuerpo({ ...e, __cliente: cliente }, firmas[e.id] || '')}</div>`).join('\n')}
  <script>window.onload = function(){ window.print() }<\/script>
</body></html>`
}

// Compatibilidad: un solo comprobante.
export const buildComprobanteHTML = (e, { cliente = '', firma = '' } = {}) =>
  buildComprobantesHTML([e], { cliente, firmas: { [e.id]: firma } })

/* Abre la ventana de impresión; el usuario elige "Guardar como PDF".
   ⚠️ Se manda UNA sola ventana con todos: el navegador bloquea la segunda
   emergente, así que abrir una por comprobante hace imposible bajar varios. */
export function imprimirComprobantes(entregas, opts) {
  const w = window.open('', '_blank', 'width=820,height=1000')
  if (!w) return alert('El navegador bloqueó la ventana emergente. Permite pop-ups para generar el comprobante.')
  w.document.open(); w.document.write(buildComprobantesHTML(entregas, opts)); w.document.close()
}

export const imprimirComprobante = (e, { cliente, firma } = {}) =>
  imprimirComprobantes([e], { cliente, firmas: { [e.id]: firma } })
