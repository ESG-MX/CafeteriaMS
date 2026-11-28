/* Copia local: lo que la terminal necesita para decidir un cobro sin red.
   Ver CLAUDE.md → Copia local del kiosco.

   🔑 Trae el RESULTADO de las reglas, no las reglas. Copiar `elegirServicio`
   al navegador crearía dos autoridades sobre quién come, y divergirían en
   silencio. Lo único que no se resuelve aquí es el límite diario: eso lo marca
   la central al sincronizar.

   ⚠️ No es el "padrón" — esa palabra es el censo de pacientes del hospital. */
import { diasSinEnlace } from '../../../shared/offline.json'

const CLAVE = 'cms_copia_cobro'
const CLAVE_BIO = 'cms_plantillas_bio'

const almacen = (s) => s ?? (typeof localStorage !== 'undefined' ? localStorage : null)

// Falla suave: localStorage truena en modo privado y la terminal debe abrir igual.
export function guardar(copia, storage) {
  try {
    almacen(storage)?.setItem(CLAVE, JSON.stringify({ ...copia, guardada_en: new Date().toISOString() }))
    return true
  } catch { return false }
}

/* 🚨 Todo lo guardado se lee ACOTADO A LA UNIDAD: `super_admin` cambia de
   empresa en el Scanner y la copia de la anterior aprobaría a quien no es, con
   los precios de otro contrato. Lo guardado antes de la regla no trae
   `client_id` y tampoco se usa. */
function leerDeUnidad(clave, clientId, storage) {
  try {
    const v = almacen(storage)?.getItem(clave)
    if (!v) return null
    const guardado = JSON.parse(v)
    return Number(guardado?.client_id) === Number(clientId) ? guardado : null
  } catch { return null }
}

export const leer = (clientId, storage) => leerDeUnidad(CLAVE, clientId, storage)

export function borrar(storage) {
  try { almacen(storage)?.removeItem(CLAVE) } catch { /* nada que borrar */ }
}

/* Plantillas biométricas: llave propia, no dentro de la copia — pesan mucho
   más y la copia se reemplaza entera cada media hora. Se guardan porque el
   Scanner las pedía a la red en cada huella. */
export function guardarPlantillas(clientId, lista, storage) {
  try {
    almacen(storage)?.setItem(CLAVE_BIO, JSON.stringify({
      client_id: Number(clientId), guardadas_en: Date.now(), lista,
    }))
    return true
  } catch { return false }   // sin cuota: se sigue pidiendo a la red
}

export const leerPlantillas = (clientId, storage) => leerDeUnidad(CLAVE_BIO, clientId, storage)

/* De dónde sale el listado de huellas para identificar.
   🚨 Sin enlace NO se intenta la red: la terminal ya sabe que no hay, y
   descargar hasta que falle dejaba a quien está formado esperando lo que la red
   tardara en rendirse — 20 s medidos en B6b, 45 s en B5 (27-sep-2026), y se
   repetía cada 5 min durante todo el corte. Con enlace, red primero como
   siempre: así un enrolamiento nuevo entra pronto.
   'ninguna' = sin red y sin guardadas: no hay contra qué identificar. */
export function fuenteDePlantillas({ hayEnlace, guardadas }) {
  if (hayEnlace) return 'red'
  return guardadas ? 'guardadas' : 'ninguna'
}

/* Pasado el tope, alguien dado de baja seguiría comiendo. Se avisa, no se
   bloquea. 🔑 El número sale de shared/offline.json, el mismo que usa la
   gracia de renovación del servidor. */
export const DIAS_FRESCA = diasSinEnlace

export function antiguedadDias(copia, ahora = Date.now()) {
  const t = Date.parse(copia?.generada_en ?? '')
  return isNaN(t) ? Infinity : (ahora - t) / 86_400_000
}

export const estaFresca = (copia, ahora) => antiguedadDias(copia, ahora) <= DIAS_FRESCA

/* Las plantillas envejecen por la MISMA razón que la copia: pasado el tope, el
   dedo de alguien dado de baja sigue abriendo el cobro. Igual que la copia, se
   AVISA y no se bloquea — sin plantillas no hay cobro biométrico posible, y
   dejar a la unidad sin cobrar por un dato viejo es peor que el riesgo.
   ⚠️ `guardadas_en` es epoch en ms (lo escribe `guardarPlantillas`), no el ISO
   de `generada_en`: por eso no puede reusar `antiguedadDias` tal cual. */
export function antiguedadPlantillasDias(guardadas, ahora = Date.now()) {
  const t = Number(guardadas?.guardadas_en)
  return Number.isFinite(t) && t > 0 ? (ahora - t) / 86_400_000 : Infinity
}

export const plantillasFrescas = (guardadas, ahora) =>
  antiguedadPlantillasDias(guardadas, ahora) <= DIAS_FRESCA

// ── Búsqueda ─────────────────────────────────────────────────────────────
// Las tarjetas traen ceros a la izquierda y el número se teclea.
const normNumero = (v) => String(v ?? '').trim().replace(/^0+(?=\d)/, '')

export const buscarEmpleado = (copia, numero) => {
  const n = normNumero(numero)
  if (!n) return null
  return (copia?.empleados || []).find(e => normNumero(e.numero) === n) || null
}

// El cobro biométrico llega con el id: la huella ya se identificó en el navegador.
export const buscarPorId = (copia, id) =>
  (copia?.empleados || []).find(e => e.id === Number(id)) || null

/* FACIAL: el lector identifica la cara y emite SU consecutivo, que no es el
   número de empleado.
   🚨 NO se normalizan los ceros de más como en `normNumero`: aquel es un número
   que alguien TECLEA y puede traer ceros de la tarjeta; esto es una llave que
   emite una máquina, y colapsar "05" con "5" casaría a dos personas distintas.
   ⚠️ Sí se ignoran las mayúsculas: la colación de Azure SQL es CI, así que la
   central aprobaría un "a1" que un cotejo sensible aquí rechazaría — y el
   kiosco tiene que decidir IGUAL que ella. */
const llaveFacial = (v) => String(v ?? '').trim().toUpperCase()

export const buscarPorFacial = (copia, facialId) => {
  const f = llaveFacial(facialId)
  if (!f) return null
  return (copia?.empleados || []).find(e => llaveFacial(e.facial) === f) || null
}

/* Con qué se busca al empleado según el método. Vive aquí —y no en el hook—
   porque es una regla: lo que entrega el aparato NO puede caer al número de
   empleado — son dos numeraciones distintas que pueden coincidir.
   ⚠️ La LLAVE del método es `external_device` (quién hace el cotejo); el campo
   se sigue llamando `facialId` porque nombra el identificador que hoy entrega
   el lector. Si algún día el mismo aparato identifica por huella, es ese campo
   el que conviene renombrar, no este método. */
export const llavesDeCobro = (method, identifier) =>
  method === 'external_device' ? { facialId: identifier } : { numero: identifier }

/* 🚨 El MISMO texto que el servidor (server/services/cobro.service.js). Hay
   prueba de cableado: si divergen, la misma situación se explica de dos formas
   distintas según si había enlace. */
export const SIN_CORRESPONDENCIA_FACIAL = 'Persona reconocida por el lector, sin empleado asignado en CafeteriaMS'

/* Día y hora EN LA UNIDAD, con el offset que viene en la copia — de eso
   depende qué servicio corre. Espejo de `localNow()` del servidor. */
const dosDigitos = (n) => String(n).padStart(2, '0')

export function momentoLocal(copia, ahora = Date.now()) {
  const offset = copia?.timezone_offset ?? 0
  const d = new Date(ahora + offset * 3_600_000)
  return {
    dia: d.getUTCDay(),
    hora: `${dosDigitos(d.getUTCHours())}:${dosDigitos(d.getUTCMinutes())}`,
  }
}

// Mismo rango que la consulta del servidor: inicio <= hora <= fin.
export function serviciosEnHorario(copia, { dia, hora }) {
  return (copia?.horarios || [])
    .filter(h => h.dia === dia && h.inicio <= hora && hora <= h.fin)
    .map(h => h.servicio)
}

/* 🚨 Espejo de `elegirServicio()` del servidor, en el mismo orden: primero lo
   autorizado a nombre propio, luego lo abierto que no tenga bloqueado. El
   orden importa donde dos servicios comparten franja — es lo que falló con
   Sores en Demo Company A. Hay prueba de cableado contra el servidor. */
export function elegirServicio(copia, empleadoId, candidatos) {
  const acc = copia?.acceso?.[empleadoId] || copia?.acceso?.[String(empleadoId)] || {}
  const propios    = acc.propios || []
  const bloqueados = acc.bloqueados || []
  const abiertos   = copia?.abiertos || []

  return candidatos.find(id => propios.includes(id))
      ?? candidatos.find(id => abiertos.includes(id) && !bloqueados.includes(id))
      ?? null
}

/* Devuelve la misma forma que la central para que la pantalla no distinga de
   dónde vino. ⚠️ Los mensajes de rechazo son LOS MISMOS a propósito: quien
   está en la fila no tiene por qué notar que la red se cayó. */
export function resolverCobro(copia, { numero, empleadoId, facialId, dia, hora }) {
  if (!copia) return { status: 'rejected', reason: 'La terminal no tiene copia local para operar sin red' }

  /* Cada método trae su propia llave y NO se mezclan: un facial sin
     correspondencia no se busca por número (le cobraría a otra persona), y por
     eso también lleva su propio motivo de rechazo. */
  const empleado = empleadoId ? buscarPorId(copia, empleadoId)
    : facialId ? buscarPorFacial(copia, facialId)
      : buscarEmpleado(copia, numero)
  if (!empleado) return {
    status: 'rejected',
    reason: facialId ? SIN_CORRESPONDENCIA_FACIAL
      : 'Número de empleado no encontrado en esta empresa',
  }

  const candidatos = serviciosEnHorario(copia, { dia, hora })
  if (!candidatos.length) return { status: 'rejected', reason: 'No hay servicio disponible en este horario' }

  const servicioId = elegirServicio(copia, empleado.id, candidatos)
  if (!servicioId) return { status: 'rejected', reason: 'Servicio no autorizado para este empleado' }

  const servicio = (copia.servicios || []).find(s => s.id === servicioId)
  if (!servicio) return { status: 'rejected', reason: 'Servicio no válido' }

  return {
    status: 'approved',
    employee_id: empleado.id,
    employee_name: empleado.nombre,
    employee_number: empleado.numero,
    service_type_id: servicio.id,
    service_name: servicio.nombre,
    price: servicio.precio,
    // 🚨 Lo decidió la terminal: el límite no se pudo consultar. Hay que pintarlo.
    local: true,
  }
}
