// ─────────────────────────────────────────────────────────────────────────
// HORARIOS DE COBRO — validación. Pura: no toca la base ni conoce Express.
//
// 🚨 Un horario con fin <= inicio NO cubre ninguna hora: la consulta del cobro
// es un rango simple (`start_time <= ? AND end_time >= ?`), así que ese renglón
// nunca coincide, a ninguna hora, y no avisa. En Demo Company A quedó "Comida Sores"
// de 14:00 a 04:00 los lunes, martes y miércoles: esos tres días el servicio
// simplemente no existía, y costó una tarde encontrarlo.
// ─────────────────────────────────────────────────────────────────────────

const httpError = (status, message) => Object.assign(new Error(message), { status })

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const esHora = (v) => HHMM.test(String(v ?? ''))
const aMinutos = (v) => {
  const [h, m] = String(v).split(':').map(Number)
  return h * 60 + m
}

/* Devuelve el horario normalizado o lanza con el motivo. El mensaje explica la
   CONSECUENCIA, no solo la regla: quien lo lea tiene que entender por qué no
   se puede, o va a pensar que es un capricho de la pantalla. */
function validarHorario({ service_type_id, day_of_week, start_time, end_time }) {
  if (service_type_id == null || day_of_week == null || !start_time || !end_time)
    throw httpError(400, 'Todos los campos son requeridos')

  const dia = Number(day_of_week)
  if (!Number.isInteger(dia) || dia < 0 || dia > 6)
    throw httpError(400, 'Día inválido (0 = domingo … 6 = sábado)')

  for (const [campo, v] of [['inicio', start_time], ['fin', end_time]])
    if (!esHora(v)) throw httpError(400, `Hora de ${campo} inválida (formato HH:MM, de 00:00 a 23:59)`)

  if (aMinutos(end_time) <= aMinutos(start_time))
    throw httpError(400,
      `El servicio empieza a las ${start_time} pero termina a las ${end_time}, antes de empezar. ` +
      'Con ese horario no se podrá cobrar. ' +
      'Si el servicio cruza la medianoche, pártelo en dos renglones.')

  return { service_type_id: Number(service_type_id), day_of_week: dia, start_time, end_time }
}

module.exports = { validarHorario, esHora, aMinutos }
