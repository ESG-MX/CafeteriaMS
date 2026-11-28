// Fechas en SQL — el día siempre en la zona de la unidad, nunca en UTC.
// Ver CLAUDE.md → Zona horaria. La prueba `sqlDates.test.js` vigila que no
// vuelvan a aparecer CAST(...created_at AS DATE) crudos.

// El default vive en lib/dates.js: JS y SQL tienen que responder igual.
const { TZ_DEFAULT } = require('./dates')

// Offset de la empresa unida con el alias dado.
const tz = (alias = 'c') => `ISNULL(${alias}.timezone_offset, ${TZ_DEFAULT})`

// Día local de una columna DATETIME. `col` va calificada: 'p.created_at'.
const diaLocal = (col, alias = 'c') => `CAST(DATEADD(HOUR, ${tz(alias)}, ${col}) AS DATE)`

// El timestamp corrido, sin truncar a día (para YEAR()/MONTH() o para imprimir).
const horaLocal = (col, alias = 'c') => `DATEADD(HOUR, ${tz(alias)}, ${col})`

/* CUÁNDO OCURRIÓ el cobro, que no es cuándo se escribió la fila: un cobro
   encolado sin conexión se inserta al sincronizar, horas después. Todo filtro
   o agrupación por día de `purchases` pasa por aquí. */
const momentoCobro = (alias = 'p') => `COALESCE(${alias}.captured_at, ${alias}.created_at)`

// Hoy en la zona de cada fila. Se compara contra diaLocal del mismo alias.
const hoyLocal = (alias = 'c') => diaLocal('GETDATE()', alias)

// JOIN que resuelve el offset. `tabla` es el alias de la que tiene client_id.
const joinCliente = (tabla, alias = 'c') =>
  `LEFT JOIN clients ${alias} ON ${tabla}.client_id = ${alias}.id`

module.exports = { diaLocal, horaLocal, hoyLocal, joinCliente, momentoCobro, tz, TZ_DEFAULT }
