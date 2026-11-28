import { sinAcentos } from './texto'

// Formato de moneda del sistema (MXN, 2 decimales).
// `n || 0` a propósito: un total ausente se muestra $0.00, nunca "$NaN".
export const money = n =>
  '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/* A quién identifica una comanda. El PACIENTE manda; el PISO es el respaldo del
   formato simple, y solo se escribe si de verdad hay piso.
   Existe una sola vez porque cada pantalla lo resolvía a su manera y varias
   asumían el formato simple: en unidades con censo (Demo Company C) no hay cama, así
   que salía "Cama " suelto.
   🔑 "Piso" o "Cama" lo decide LA COMANDA, no la pantalla: en formato simple se
   captura un piso y se guarda en `bed_number`; una comanda CON paciente es de
   formato detallado (Demo Company C) y conserva "Cama". Así Demo Company C no cambia. */
/* Filas por CANTIDAD (colaciones): no tienen paciente ni cama porque no son de
   una persona. Sin esto salían como "Sin identificar" en cada pantalla que
   pinta comandas — y el nombre se resuelve AQUÍ, no en la pantalla: haberlo
   hecho solo en Cocina fue lo que dejó el dashboard mal. */
const cantidadDe = c => {
  if (!c?.bulk_qty) return ''
  // El concepto manda cuando lo hay ("12 Hermanos"); si no, se deriva del turno.
  if (c.bulk_concept) return `${c.bulk_qty} ${c.bulk_concept}`
  const colacion = String(c.meal || '').startsWith('colacion')
  return `${c.bulk_qty} ${colacion ? 'colaciones' : 'raciones'}`
}

/* Cuántas raciones es UNA fila de comanda: una por paciente o charola, pero las filas por
   CANTIDAD (colaciones, servicios por cantidad, foráneos de un vale) valen `bulk_qty`.
   Contar filas dejaba «1» donde eran 40 raciones. */
export const racionesDe = c => Number(c?.bulk_qty) > 0 ? Number(c.bulk_qty) : 1

/* Con qué se agrupa una fila en «Pedidos por dieta»: su dieta, o el concepto si es por cantidad
   (un foráneo no lleva dieta). Sin ninguno, «Sin dieta». */
export const rotuloDieta = c => c?.diet_name || c?.bulk_concept || 'Sin dieta'

/* "Piso 5", o el texto tal cual si YA dice piso ("Cuarto Piso - Traumatología"):
   el piso es texto libre y anteponerle la palabra daría "Piso Cuarto Piso…". */
export const rotuloPiso = (piso) => {
  const p = String(piso ?? '').trim()
  return /\bpiso\b/.test(sinAcentos(p)) ? p : `Piso ${p}`
}

// ¿Es una comanda del formato simple? Hay piso y NO hay paciente. Una sola
// definición: la usan la etiqueta, el panel de Comandas y el orden de Cocina.
export const esComandaDePiso = (c) =>
  !String(c?.patient_name ?? '').trim() && Boolean(String(c?.bed_number ?? '').trim())

export const nombreComensal = c =>
  cantidadDe(c)
  || c?.patient_name?.trim()
  || (c?.bed_number ? rotuloPiso(c.bed_number) : '')
  || 'Sin identificar'

// Ubicación de esa comanda: "Cama 12A · UMAE" (con paciente), "Piso 5" (formato
// simple), "UMAE" o vacío.
export const ubicacionComensal = c => {
  const lugar = c?.bed_number && (c?.patient_name?.trim() ? `Cama ${c.bed_number}` : rotuloPiso(c.bed_number))
  return [lugar, c?.department].filter(Boolean).join(' · ')
}

// Encabezado de la columna que identifica a la comanda en una tabla: "Paciente"
// (formato detallado) o "Paciente / Piso" si alguna fila viene del formato simple.
export const columnaIdentidad = rows =>
  (rows || []).some(c => !c?.patient_name?.trim() && c?.bed_number) ? 'Paciente / Piso' : 'Paciente'

/* Fecha y hora del ticket: "04/Jun/2026  13:22". Vivía dentro de `Scanner.jsx`
   con los 12 meses escritos a mano — el mismo patrón que ya trajo aquí a
   `money` desde 9 pantallas.
   ⚠️ Lee en la hora LOCAL DEL NAVEGADOR a propósito: es lo que el cajero tiene
   enfrente al entregar el ticket, no el corte contable de la unidad (ese sale
   de `momentoLocal()` con el offset de la copia). */
export function fechaTicket(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const meses = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const dos = n => String(n).padStart(2, '0')
  return `${dos(d.getDate())}/${meses[d.getMonth()]}/${d.getFullYear()}  ${dos(d.getHours())}:${dos(d.getMinutes())}`
}
