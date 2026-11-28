// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de recepción de charolas (Frente 3).
//
// El encargado de área del HOSPITAL firma en el dispositivo del repartidor de
// el operador: no recibe cuenta de CafeteriaMS. Una firma es EVIDENCIA, no autenticación —
// lo que la sostiene es la cadena (sello del servidor + las comandas exactas
// de esa entrega + nombre + firma + la cuenta del operador que capturó).
// Ver CLAUDE.md → Recepción de charolas.
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/entregas.repo')
const comandasRepo = require('../repositories/comandas.repo')
const { areaVaDoble } = require('../lib/cargos')
const { fechaValida, desfaseGrande } = require('../lib/capturaOffline')
const { M, tiene } = require('../lib/modulos')

const httpError = (status, message) => Object.assign(new Error(message), { status })

// Una firma pesa unos KB; el tope evita que un canvas mal configurado suba MB.
const MAX_FIRMA = 400_000
/* 🔒 La firma SOLO puede ser lo que produce FirmaCanvas: un PNG en base64
   (toDataURL('image/png')). Antes se guardaba cualquier texto, y el comprobante
   lo metía sin escapar en un <img src="…"> dentro de un popup del mismo origen: una
   firma como  x" onerror="…  era XSS almacenado para quien imprimiera el comprobante.
   La MISMA expresión vive en client/src/utils/comprobanteEntrega.js (FIRMA_PNG);
   una prueba de cableado falla si divergen. */
const FIRMA_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
// Diferencia entre el reloj del dispositivo y el del servidor a partir de la
// cual la entrega se marca como subida a destiempo.
const DESFASE_AVISO_MIN = 60

/**
 * Las TRES cifras del área+turno. De aquí salen las DOS comparaciones, y cada
 * una apunta a un responsable distinto:
 *   enviadas < pacientes → ¿faltó capturar?      (censo/captura)
 *   recibidas < enviadas → ¿se perdió al llevar? (traslado)
 */
async function resumen(clientId, { date, meal, department }) {
  if (!date || !meal || !department)
    throw httpError(400, 'Fecha, turno y área son requeridos')

  /* Pediatría manda dos charolas por paciente —una al acompañante— sin que
     nadie lo marque. Sin esto, TODAS sus entregas saldrían como si faltara la
     mitad, y el encargado firmaría una diferencia que no existe. */
  const client = await comandasRepo.getClient(clientId)
  const doble = areaVaDoble(client, department)

  const [patients, sent, ya] = await Promise.all([
    repo.contarPacientes(clientId, date, department),
    repo.contarEnviadas(clientId, date, meal, department, doble),
    repo.buscar(clientId, date, meal, department),
  ])
  return { date, meal, department, patients, sent, doble, recibida: ya || null }
}

async function registrar(user, clientId, body) {
  const client = await comandasRepo.getClient(clientId)
  if (!client) throw httpError(400, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'La recepción de charolas es de unidades hospital')

  const { date, meal, department } = body
  const { patients, sent, recibida } = await resumen(clientId, body)
  if (recibida) throw httpError(409, 'Esta área ya tiene firma de recibido para ese turno')
  if (!sent) throw httpError(400, 'No hay charolas enviadas para esa área y turno')

  const quien = String(body.received_by ?? '').trim().replace(/\s+/g, ' ')
  if (quien.length < 3) throw httpError(400, 'Falta el nombre de quien recibe')

  const firma = String(body.signature ?? '')
  if (!firma) throw httpError(400, 'Falta la firma')
  if (firma.length > MAX_FIRMA) throw httpError(400, 'La firma es demasiado grande')
  if (!FIRMA_PNG.test(firma)) throw httpError(400, 'La firma no tiene un formato válido')

  /* 🚨 La cantidad NO se pre-confirma: la pantalla obliga a elegir entre
     "recibí todas" y "hubo diferencia", y solo la segunda manda un número.
     Un campo prellenado se acepta sin contar y el dato nace inservible. */
  const received = body.received === undefined || body.received === null
    ? sent
    : Number(body.received)
  if (!Number.isInteger(received) || received < 0 || received > sent + 50)
    throw httpError(400, 'Cantidad recibida no válida')

  // Si no cuadra, el motivo es obligatorio: es lo que vuelve accionable la cifra.
  const reason = String(body.reason ?? '').trim() || null
  if (received !== sent && !reason)
    throw httpError(400, 'Indica el motivo de la diferencia')

  /* Observaciones de quien recibe. Siempre opcional y APARTE del motivo: si
     compartieran campo, un "todo bien" quedaría registrado como explicación de
     una diferencia. Se recorta en vez de rechazar: perder la firma completa por
     una nota larga sería el peor intercambio posible. */
  const notes = String(body.notes ?? '').trim().slice(0, 500) || null

  const r = await repo.insertar({
    client_id: clientId, service_date: date, meal, department,
    patients, sent, received, reason, notes,
    received_by: quien, signature: firma,
    delivered_by: user.id, delivered_by_name: user.full_name || user.username,
    signed_at: fechaValida(body.signed_at),
  })

  return {
    id: r.lastID, date, meal, department,
    patients, sent, received, reason, notes, received_by: quien,
    diferencia: received - sent,
    // Solo informativo: con captura sin conexión el reloj del aparato manda.
    desfasada: desfaseGrande(body.signed_at, DESFASE_AVISO_MIN),
  }
}

const listar = (clientId, date) => repo.listar(clientId, date)

/* Historial por rango. Sin fechas, el MES EN CURSO — igual que el historial de
   comandas: devolver todo el histórico es una bajada interminable.
   El resumen es lo que vuelve accionable el dato: sin él habría que sumar las
   diferencias a mano y nadie lo haría. */
async function historial(clientId, filtros = {}) {
  const hoy = new Date()
  const ymd = (d) => d.toISOString().slice(0, 10)
  const from = filtros.from || ymd(new Date(hoy.getFullYear(), hoy.getMonth(), 1))
  const to   = filtros.to   || ymd(hoy)

  const rows = await repo.historial(clientId, { ...filtros, from, to })
  const conDiferencia = rows.filter(r => r.received !== r.sent)
  return {
    from, to, rows,
    resumen: {
      entregas: rows.length,
      con_diferencia: conDiferencia.length,
      // Negativo = faltaron charolas; positivo = llegaron de más.
      diferencia: conDiferencia.reduce((s, r) => s + (r.received - r.sent), 0),
    },
  }
}

/** La imagen de la firma de una entrega. Acotada a la unidad: un id de otra
 *  empresa simplemente no existe desde aquí. */
async function firma(clientId, id) {
  const r = await repo.firmaDe(clientId, id)
  if (!r) throw httpError(404, 'Entrega no encontrada')
  if (!r.signature) throw httpError(404, 'Esa entrega no tiene firma guardada')
  return { signature: r.signature }
}

module.exports = { resumen, registrar, listar, historial, firma, MAX_FIRMA, FIRMA_PNG, DESFASE_AVISO_MIN }
