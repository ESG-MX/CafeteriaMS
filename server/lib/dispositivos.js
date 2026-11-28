// ─────────────────────────────────────────────────────────────────────────
// APARATOS DE COBRO — validación. Pura: no toca la base ni conoce Express.
//
// Lo que se captura aquí acaba dentro de `http://<ip>:<puerto>/ISAPI/...` en la
// máquina del kiosco, y un dato malo NO falla donde se escribe: falla a media
// hora de servicio, con la pantalla diciendo "el puente no alcanza el lector".
// Ver COBRO-FACIAL.md → Pero NO va en columnas de.
// ─────────────────────────────────────────────────────────────────────────

const httpError = (status, message) => Object.assign(new Error(message), { status })

/* Fabricantes con adaptador en el puente. Es un REGISTRO, no texto libre: el
   puente elige su adaptador con esto, y un tipo inventado deja a la unidad sin
   cobrar sin decir por qué. El día del Suprema entra otro renglón. */
const TIPOS = Object.freeze(['hikvision-isapi'])

const MINOR_ROSTRO = 75

/* Qué eventos cuentan como cobro en ESE aparato. Llega como texto porque se
   teclea ('75', '75,38') y se guarda igual.
   🚨 Vacío NO es "ninguno": es el default. Una lista vacía dejaría a la unidad
   con el aparato configurado y sin cobrar nunca, que es el fallo más caro de
   diagnosticar — todo se ve bien. */
function normalizarMinors(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === '')
    return String(MINOR_ROSTRO)
  const nums = String(valor).split(',').map(v => v.trim()).filter(Boolean)
  const malos = nums.filter(v => !/^\d+$/.test(v))
  if (malos.length)
    throw httpError(400,
      `Los tipos de evento deben ser números separados por coma (75 = rostro, 38 = huella). No se entiende: ${malos.join(', ')}`)
  if (!nums.length) return String(MINOR_ROSTRO)
  return [...new Set(nums.map(Number))].join(',')
}

/* 🚨 La IP va SIN esquema ni ruta: el puente arma la URL, así que un
   `http://192.168.1.50` produciría `http://http://192.168.1.50` y el fallo se
   leería como "el lector no contesta". Se rechaza con el motivo en vez de
   limpiarlo callando: quien lo tecleó debe saber qué se guardó. */
function normalizarIp(valor) {
  const ip = String(valor ?? '').trim()
  if (!ip) throw httpError(400, 'La dirección del lector es requerida')
  if (/^[a-z]+:\/\//i.test(ip))
    throw httpError(400, 'Escribe solo la dirección, sin http:// — el puente arma la URL')
  if (ip.includes('/'))
    throw httpError(400, 'Escribe solo la dirección, sin rutas ni barras')
  if (/\s/.test(ip)) throw httpError(400, 'La dirección no puede llevar espacios')
  if (ip.includes(':'))
    throw httpError(400, 'El puerto va en su propio campo, no pegado a la dirección')
  return ip
}

function normalizarPuerto(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return 80
  const n = Number(valor)
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    throw httpError(400, 'El puerto debe ser un número entre 1 y 65535')
  return n
}

/* Devuelve el aparato normalizado o lanza con el motivo.
   🚨 `clave` ausente o vacía NO borra la guardada: se conserva. Es la misma
   lección que costó encontrar con `external_employee_id` —una celda vacía se
   llevaba la correspondencia en silencio— y aquí el efecto sería peor: el
   kiosco deja de autenticarse y nadie relaciona una cosa con la otra. Para
   quitar el aparato se da de baja, que es un acto explícito. */
function normalizarDispositivo(datos = {}) {
  const tipo = String(datos.tipo ?? TIPOS[0]).trim()
  if (!TIPOS.includes(tipo))
    throw httpError(400, `Tipo de aparato desconocido: ${tipo}. Hoy solo existe ${TIPOS.join(', ')}`)

  const usuario = String(datos.usuario ?? '').trim()
  if (!usuario) throw httpError(400, 'El usuario del lector es requerido')

  const limpio = {
    tipo,
    ip: normalizarIp(datos.ip),
    puerto: normalizarPuerto(datos.puerto),
    usuario,
    minors: normalizarMinors(datos.minors),
  }
  const clave = datos.clave == null ? '' : String(datos.clave)
  if (clave !== '') limpio.clave = clave
  return limpio
}

/* Lo que puede ver la PANTALLA de configuración: todo menos la contraseña.
   🚨 Devolverla la pondría en cada carga de Configuración y en el historial del
   navegador de quien la abra. Solo el kiosco la recibe, y en memoria. */
const paraPantalla = (fila) => fila && ({
  id: fila.id, tipo: fila.tipo, ip: fila.ip, puerto: fila.puerto,
  usuario: fila.usuario, minors: fila.minors,
  tiene_clave: !!(fila.clave && String(fila.clave).length),
})

module.exports = { normalizarDispositivo, normalizarMinors, normalizarIp, normalizarPuerto, paraPantalla, TIPOS }
