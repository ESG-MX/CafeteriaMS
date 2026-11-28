// Genera una hoja de etiquetas (15 por página, cuadrícula 3×5 en tamaño carta),
// calcada al formato Word de Demo Company C. Para imprimir en impresora NORMAL a color
// o guardar PDF (no es ticket térmico).
//
// Hay DOS variantes de etiqueta, y la que toca la decide la comanda:
//   · con PACIENTE (formato detallado, Demo Company C): nombre, nacimiento, área,
//     dieta y consistencia.
//   · con PISO y sin paciente (formato simple): el piso, la dieta y, si lo hay,
//     el comentario. Mismo encabezado en las dos.
// 🚨 Todo dato que se imprime pasa por `esc`: la hoja se escribe con
// `document.write` en una ventana del mismo origen que la app (ver html.js).
import { esc } from './html'
import { rotuloPiso, esComandaDePiso } from './formato'

const MEAL_LABEL = { desayuno: 'DESAYUNO', comida: 'COMIDA', cena: 'CENA' }

function edad(birth) {
  if (!birth) return ''
  const b = new Date(String(birth).slice(0, 10) + 'T00:00:00')
  if (isNaN(b)) return ''
  const now = new Date()
  let a = now.getFullYear() - b.getFullYear()
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a--
  return a >= 0 ? `${a} años` : ''
}

// Formato simple: hay piso y NO hay paciente (la definición vive en formato.js).
export const esEtiquetaDePiso = esComandaDePiso

const encabezado = (c) => `
    <div class="hdr">
      <span class="meal">${esc(MEAL_LABEL[c.meal] || (c.meal || '').toUpperCase())}</span>
      <span class="folio">#${esc(c.id)}</span>
    </div>`

function labelPisoHTML(c) {
  return `
  <div class="label">${encabezado(c)}
    <div class="piso">${esc(rotuloPiso(c.bed_number))}</div>
    <div class="diet dietpiso">${esc(c.diet_name || '—')}</div>
    ${c.comments ? `<div class="coment"><b>COMENTARIO:</b> ${esc(c.comments)}</div>` : ''}
    <div class="foot">${esc(String(c.service_date).slice(0, 10))}</div>
  </div>`
}

function labelPacienteHTML(c) {
  const porciones = (c.double_portion || '').split(',').filter(Boolean)
    .map(p => p === 'proteina' ? 'proteína' : p).join(', ')
  const dobles = [
    porciones ? `Doble charola: ${porciones}` : '',
    (c.double_tray === 1 || c.double_tray === true) ? 'DOBLE CHAROLA' : '',
  ].filter(Boolean).join(' · ')
  const birth = c.birth_date ? String(c.birth_date).slice(0, 10) : ''

  return `
  <div class="label">${encabezado(c)}
    <div class="pac">${esc(c.patient_name || '—')}</div>
    <div class="rowline"><span>Nac.:</span> <b>${esc(birth || '—')}</b>${edad(c.birth_date) ? ` &nbsp; (${esc(edad(c.birth_date))})` : ''}</div>
    <div class="rowline"><span>Área:</span> <b>${esc(c.department || '—')}</b></div>
    <div class="diet">${esc(c.diet_name || '—')}</div>
    <div class="rowline"><span>Consistencia:</span> <b>${esc(c.consistency || '—')}</b></div>
    ${dobles ? `<div class="dobles">${esc(dobles)}</div>` : ''}
    ${c.comments ? `<div class="notes"><b>Obs.:</b> ${esc(c.comments)}</div>` : ''}
    <div class="foot">${esc(String(c.service_date).slice(0, 10))}</div>
  </div>`
}

const labelHTML = (c) => esEtiquetaDePiso(c) ? labelPisoHTML(c) : labelPacienteHTML(c)

/* Estilos de la etiqueta de PISO (clases .piso y .dietpiso, más abajo): el PISO manda —es a
   dónde va la charola—, grande y en negrita; la dieta va más chica pero también en negrita;
   el comentario abajo, con «COMENTARIO:» en mayúsculas y negrita. Se invirtió el 14-oct a
   petición del cliente (antes la dieta era lo grande). Este comentario vive aquí y NO dentro
   del CSS: lo que va en la hoja se imprime y las pruebas leen su texto. */

export function buildLabelsHTML(comandas, clientName = '') {
  const labels = comandas.map(labelHTML).join('')
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Etiquetas ${esc(clientName)}</title>
<style>
  @page { size: letter portrait; margin: 6mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; }
  /* 3 columnas × 5 filas = 15 etiquetas por hoja (formato Word Demo Company C) */
  .sheet { display: grid; grid-template-columns: 1fr 1fr 1fr; grid-auto-rows: 49mm; gap: 3mm; }
  .label {
    border: 1px solid #0F172A; border-radius: 3px; padding: 1.5mm 2.5mm;
    display: flex; flex-direction: column; overflow: hidden; page-break-inside: avoid;
  }
  .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #6366F1; padding-bottom: 1px; margin-bottom: 2px; }
  .meal { font-size: 9pt; font-weight: bold; letter-spacing: 0.5px; color: #0F172A; }
  .folio { font-size: 7pt; color: #888; }
  .pac { font-size: 11pt; font-weight: bold; margin: 1px 0 2px; line-height: 1.1; }
  .rowline { font-size: 7.5pt; margin: 0.5px 0; }
  .rowline span { color: #666; }
  .diet { font-size: 9pt; font-weight: bold; color: #0F172A; margin: 2px 0 1px; }
  /* etiqueta de piso (ver el comentario de JS de arriba) */
  .piso { font-size: 12pt; font-weight: bold; color: #0F172A; margin: 3px 0 2px; line-height: 1.15; word-break: break-word; }
  .dietpiso { font-size: 8.5pt; font-weight: bold; color: #111; margin: 1px 0 1px; line-height: 1.15; word-break: break-word; }
  .coment { font-size: 8pt; margin-top: 2px; line-height: 1.2; word-break: break-word; }
  .dobles { font-size: 7.5pt; font-weight: bold; color: #b45309; margin-top: 1px; }
  .notes { font-size: 7pt; border: 1px solid #ddd; border-radius: 2px; padding: 1px 3px; margin-top: 1px; }
  .foot { margin-top: auto; font-size: 6.5pt; color: #999; text-align: right; }
</style></head>
<body><div class="sheet">${labels}</div>
<script>window.onload = function(){ setTimeout(function(){ window.print() }, 200) }</script>
</body></html>`
}

// Abre una ventana con las etiquetas y lanza el diálogo de impresión (elige
// la impresora a color o "Guardar como PDF").
export function printLabels(comandas, clientName = '') {
  if (!comandas || comandas.length === 0) return
  const w = window.open('', '_blank', 'width=820,height=1000')
  if (!w) return alert('El navegador bloqueó la ventana emergente. Permite pop-ups para imprimir etiquetas.')
  w.document.open(); w.document.write(buildLabelsHTML(comandas, clientName)); w.document.close()
}
