// ─────────────────────────────────────────────────────────────────────────
// Helpers de fecha compartidos por los servicios de reporte.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Fecha de servicio/venta → 'YYYY-MM-DD'.
 *
 * ⚠️ `mssql` devuelve las columnas SQL `DATE` (y los `CAST(x AS DATE)`) como
 * objetos `Date` de JavaScript, NO como texto. Un `String(fecha).slice(0,10)`
 * da `"Sat Jul 25"`, no `"2026-07-25"`. Eso ya rompió dos reportes:
 *   · Facturación de hospital — agrupaba por una clave que no casaba con las
 *     columnas del Excel, así que todos los conteos salían en cero;
 *   · Ventas de retail — imprimía "Sat Jul 25" en la columna de fecha.
 *
 * Se lee en UTC porque el driver entrega la fecha a medianoche UTC: usar la
 * hora local recorrería el día hacia atrás en zonas con desfase negativo
 * (México, UTC-6).
 */
const pad = n => String(n).padStart(2, '0')

const toYmd = v => {
  if (v instanceof Date)
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${String(v.getUTCDate()).padStart(2, '0')}`
  return String(v ?? '').slice(0, 10)
}

/**
 * Zona por defecto cuando la unidad no la tiene configurada (México, UTC-6).
 * ÚNICA definición: `lib/sqlDates.js` la reusa para el SQL, y los servicios la
 * reciben ya resuelta. Estaba escrita en 14 lugares.
 */
const TZ_DEFAULT = -6

/* Instante desplazado a la zona de la unidad. Base de todo lo de abajo: se lee
   con métodos getUTC*, que sobre el valor corrido dan la hora local.

   ⚠️ `base` existe por el cobro sin conexión: uno encolado se procesa horas
   después, y su día, su semana y el servicio que corría se resuelven contra
   CUÁNDO SE COBRÓ, no contra cuándo llegó al servidor. Omitido = ahora, que es
   el caso normal. */
const localNow = (offsetHours, base = Date.now()) =>
  new Date(base + (offsetHours ?? TZ_DEFAULT) * 3_600_000)

/**
 * "Hoy" en la zona horaria de la UNIDAD (no del servidor) → 'YYYY-MM-DD'.
 * Azure SQL corre en UTC; una unidad en UTC-6 cambia de día 6 h después. Sin
 * esto, un "día" para efectos de límites terminaría a las 18:00 locales.
 */
const todayInTz = (offsetHours, base) => toYmd(localNow(offsetHours, base))

// Mañana en la zona de la unidad (captura que se pasa al día siguiente).
const tomorrowInTz = (offsetHours) =>
  toYmd(new Date(localNow(offsetHours).getTime() + 86_400_000))

// Minutos transcurridos del día local — para comparar contra horas 'HH:MM'.
const minutesNow = (offsetHours) => {
  const d = localNow(offsetHours)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}

// Hora local como 'HH:MM'.
const nowHHMM = (offsetHours) => {
  const d = localNow(offsetHours)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

// Edad máxima razonable para validar una fecha de nacimiento.
const MAX_AGE = 123
const minBirthDate = (offsetHours) => {
  const d = localNow(offsetHours)
  return `${d.getUTCFullYear() - MAX_AGE}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

const isValidDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '')

/**
 * Lunes de la semana en curso, en la zona horaria de la unidad → 'YYYY-MM-DD'.
 * Se usa para el límite SEMANAL de cobro, de modo que día y semana usen el mismo
 * calendario (el de la unidad) y no el UTC del servidor.
 *
 * ⚠️ La semana arranca en LUNES, igual que hacía el `DATEDIFF(WEEK, 0, ...)` de
 * SQL Server que esto reemplaza (su fecha base, 1900-01-01, fue lunes). Si algún
 * día se quiere mover el corte —domingo, o el día de cierre de nómina del
 * cliente— es aquí, y conviene volverlo configurable por unidad como
 * `timezone_offset`.
 */
const weekStartInTz = (offsetHours, base) => {
  const local = localNow(offsetHours, base)
  const dow = local.getUTCDay()                 // 0 = domingo
  const diasDesdeLunes = (dow + 6) % 7          // lunes → 0, domingo → 6
  return toYmd(new Date(local.getTime() - diasDesdeLunes * 86_400_000))
}

module.exports = {
  toYmd, isValidDate,
  localNow, todayInTz, tomorrowInTz, weekStartInTz, minutesNow, nowHHMM,
  minBirthDate, MAX_AGE, TZ_DEFAULT,
}
