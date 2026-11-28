/* Rangos rápidos de fecha, compartidos por las pantallas de consulta.

   ⚠️ Fecha LOCAL del navegador: `toISOString()` daría UTC y en México
   adelantaría el día a partir de las 18:00 — "Hoy" traería lo de mañana. */

export const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const hace = (n, base = new Date()) => {
  const d = new Date(base)
  d.setDate(d.getDate() - n)
  return d
}

export const RANGOS = [
  { id: 'hoy',  label: 'Hoy',             calc: () => ({ from: ymd(new Date()), to: ymd(new Date()) }) },
  { id: 'ayer', label: 'Ayer',            calc: () => ({ from: ymd(hace(1)),    to: ymd(hace(1)) }) },
  { id: '7d',   label: 'Últimos 7 días',  calc: () => ({ from: ymd(hace(6)),    to: ymd(new Date()) }) },
  { id: '30d',  label: 'Últimos 30 días', calc: () => ({ from: ymd(hace(29)),   to: ymd(new Date()) }) },
  // El día 1 del mes en curso, no "hace 30 días"
  { id: 'mes',  label: 'Este mes',        calc: () => ({ from: ymd(new Date()).slice(0, 7) + '-01', to: ymd(new Date()) }) },
]

export const rangoDe = (id) => RANGOS.find(r => r.id === id)?.calc() ?? null

// Etiqueta legible de un rango ya resuelto, para encabezados.
export const fmtRango = (from, to) => {
  const f = (s) => {
    const v = String(s ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
    return new Date(v + 'T00:00:00').toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })
  }
  const a = f(from), b = f(to)
  if (!a || !b) return ''
  return a === b ? a : `${a} – ${b}`
}
