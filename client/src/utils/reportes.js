// Qué GRUPOS de reportes ofrece Reportes.jsx según la unidad — lógica pura.
import { M, tiene } from '../context/modulos'

/* `tipo` es el texto de clients.type ('comedor,hospital'), o `null` si todavía
   no se sabe cuál es la unidad (super_admin sin empresa elegida, o la
   configuración aún no llegó).

   ⚠️ Sin tipo se muestran TODOS: caer en comedor mostraría a un hospital los
   reportes de comedor, que en su unidad salen vacíos, y no los suyos.

   Una unidad con varios módulos ofrece los grupos de TODOS ellos, y entonces
   cada grupo lleva su encabezado para que no se mezclen. Retail no ofrece
   ninguno aquí: sus ventas se descargan desde su propia pantalla. */
export function gruposDeReportes(tipo) {
  const sinTipo = tipo == null
  const comedor  = sinTipo || tiene(tipo, M.COMEDOR)
  const hospital = sinTipo || tiene(tipo, M.HOSPITAL)
  return { comedor, hospital, encabezados: comedor && hospital }
}

/* ¿Esta unidad entrega PLACA? Las duales (comedor + hospital) y las Demo Simple (hospital de formato
   simple y sin censo). Demo Company C, comedor solo y retail no. `unidad` es la de `normalizarUnidad`;
   `null` = todavía no se sabe → no se ofrece (un default aquí mostraría la pestaña a quien no le toca).
   ⚠️ El servidor tiene la misma regla (`server/lib/placa.js`): `placaCableado.test.js` las compara. */
export function ofrecePlaca(unidad) {
  if (!unidad) return false
  const hospital = tiene(unidad.tipo, M.HOSPITAL)
  const dual = hospital && tiene(unidad.tipo, M.COMEDOR)
  const hospitalSimple = hospital && unidad.modoComanda !== 'detailed' && !unidad.usaCenso
  return dual || hospitalSimple
}

/* ── Pestañas de la pantalla Reportes ─────────────────────────────────────
   Comedor · Hospital · Placa. La PLACA es el reporte mensual con las cifras de todo lo entregado; la
   piden las unidades Demo Simple y las duales. Una unidad de un solo módulo sin placa ve solo el suyo y,
   con una sola pestaña, la pantalla no dibuja la barra. */
export function pestanasDeReportes(tipo, conPlaca = false) {
  const { comedor, hospital } = gruposDeReportes(tipo)
  // La Placa va PRIMERA: es el concentrado y la pestaña con la que abre la pantalla. Solo la ofrecen
  // las unidades que la entregan (`ofrecePlaca`), y para una unidad CONOCIDA.
  return [
    ...(conPlaca ? [{ id: 'placa', label: '📊 Placa' }] : []),
    ...(comedor  ? [{ id: 'comedor',  label: '🍽️ Comedor' }]  : []),
    ...(hospital ? [{ id: 'hospital', label: '🏥 Hospital' }] : []),
  ]
}

/* La pestaña que se ve: la elegida si existe para esta unidad; si no, la primera. Así, cambiar de
   empresa nunca deja una pestaña que no existe (p. ej. Placa en una unidad solo de comedor). */
export const pestanaActivaDeReportes = (pestanas, elegida) =>
  pestanas.length === 0 ? null : (pestanas.some(p => p.id === elegida) ? elegida : pestanas[0].id)

/* Los reportes de la PLACA. `listo: false` = todavía no se construye: la tarjeta se dibuja pero no
   descarga nada. Cuando exista, se enciende aquí y en Reportes.jsx. */
export const REPORTES_PLACA = [
  { id: 'mensual', corto: 'Mensual',          titulo: 'Reporte Mensual',          detalle: 'Dietas entregadas por día del mes (comedor y hospital), con total, costo unitario, subtotal e IVA', listo: true, descarga: 'placa' },
  { id: 'detallado', corto: 'Detallado del día', titulo: 'Reporte Detallado del Día', detalle: 'Por servicio y piso: cuántas dietas de cada tipo en un día (la solicitud de alimentos)', listo: true, descarga: 'placa-detallado', porDia: true },
]
