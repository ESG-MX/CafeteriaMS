/* Semana LUNES a DOMINGO — periodo del entregable semanal del cliente.
   El corte en lunes es el mismo de `weekStartInTz` (límite semanal de cobro):
   dos calendarios distintos en el mismo sistema es una discrepancia esperando.
   Ver CLAUDE.md → Reportes Excel. */

// Fecha LOCAL, no UTC: toISOString correría el día en México (UTC-6).
export const ymdLocal = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * Semana que CONTIENE a `ymd` (o a hoy si viene vacío), desplazada `offset`
 * semanas. Devuelve { from: lunes, to: domingo }.
 */
export function weekRange(ymd, offset = 0) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(ymd || '')
    ? new Date(ymd + 'T00:00:00')
    : new Date()
  base.setDate(base.getDate() + offset * 7)
  const dow = base.getDay()                     // 0 = domingo
  const lunes = new Date(base)
  lunes.setDate(base.getDate() - ((dow + 6) % 7))
  const domingo = new Date(lunes)
  domingo.setDate(lunes.getDate() + 6)
  return { from: ymdLocal(lunes), to: ymdLocal(domingo) }
}

/**
 * Semanas de un mes, RECORTADAS a sus límites. Dos modos, por unidad:
 *
 *  'lunes' (default) — lunes a domingo, cortadas en el cierre de mes.
 *  'mes'   — bloques 1-7, 8-14, 15-21 y **22-fin**: el último absorbe el resto
 *            en vez de generar una quinta semana corta. Es el formato del
 *            entregable de Demo Company C (columnas I, Q, Y, AJ de su conciliación).
 *
 * 🚨 En los dos modos la suma de las semanas da EXACTAMENTE el mes. Es lo que
 * hace verificable la conciliación: el cliente concilia semanal y factura
 * mensual, y si un día cae en dos documentos aparece una diferencia que nadie
 * logra explicar en el cierre.
 *
 * Devuelve [{ n, from, to, parcial }]; `parcial` marca las que no son de 7 días.
 */
export function weeksOfMonth(year, month, mode = 'lunes') {
  const primero = ymdLocal(new Date(year, month - 1, 1))
  const ultimo  = ymdLocal(new Date(year, month, 0))
  const dias    = new Date(year, month, 0).getDate()
  const dosD    = n => String(n).padStart(2, '0')
  const out = []

  if (mode === 'mes') {
    for (let d = 1; d <= dias; d += 7) {
      // El bloque que arrancaría después del 22 se funde con el anterior.
      const fin = (d + 13 > dias) ? dias : d + 6
      out.push({
        n: out.length + 1,
        from: `${year}-${dosD(month)}-${dosD(d)}`,
        to:   `${year}-${dosD(month)}-${dosD(fin)}`,
        parcial: fin - d + 1 !== 7,
      })
      if (fin === dias) break
    }
    return out
  }

  let cursor = new Date(year, month - 1, 1)
  while (ymdLocal(cursor) <= ultimo) {
    const { from, to } = weekRange(ymdLocal(cursor))
    const desde = from < primero ? primero : from
    const hasta = to   > ultimo  ? ultimo  : to
    out.push({ n: out.length + 1, from: desde, to: hasta, parcial: desde !== from || hasta !== to })
    const sig = new Date(hasta + 'T00:00:00')
    sig.setDate(sig.getDate() + 1)
    cursor = sig
  }
  return out
}
