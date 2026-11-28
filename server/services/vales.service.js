// ─────────────────────────────────────────────────────────────────────────
// VALES de los hospitales de formato simple (Demo Simple) — reglas de negocio.
// Ver docs/BACKLOG.md → U20 y CLAUDE.md → Vales de hospitales de formato simple.
//
// Un vale = una cabecera (`vales`: folio + firma de quien autoriza) + N comandas
// ligadas por `comandas.vale_id`. Hay dos tipos, uno por pestaña de la pantalla:
//   · PACIENTES: líneas de (comida, piso, dieta, comentario); una comanda por charola.
//     Un solo vale abarca desayunos, comidas, cenas y pisos. Cobra el SERVICIO BASE
//     de la unidad ×1 por charola, sea la comida que sea.
//   · FORÁNEOS: solo cuántos desayunos, comidas y cenas, sin personas ni piso; una
//     comanda por cantidad por comida. Cobra el servicio de su comida («Desayuno»,
//     «Comida», «Cena», por NOMBRE en la unidad) ×N.
//
// 🔑 Sin «cargo automático»: el vale NO usa `auto_charge` ni `planDeCargos`. Escribe
// su propio cargo con el precio congelado, y si el servicio no existe el vale se
// registra igual y la comanda queda «sin servicio asignar» (se factura de menos, que
// se corrige; jamás de más ni se pierde).
//
// Sin transacciones en esta capa: todo se valida ANTES de escribir; si falla a medias,
// lo que no quedó completo se deshace y lo que sí se creó se reporta (el route lo avisa
// igual a Cocina).
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/vales.repo')
const comandasRepo = require('../repositories/comandas.repo')
const comandas = require('./comandas.service')
const { todayInTz, toYmd } = require('../lib/dates')
const { M, tiene } = require('../lib/modulos')
const { esDuplicado } = require('../lib/sqlErrors')
const V = require('../lib/vales')

const { httpError } = V
const { MEALS, isValidDate, validarPiso, validarLineaDieta, MAX_COMENTARIO } = comandas

const { CONCEPTO_FORANEOS } = V
const REINTENTOS_FOLIO = 5

/* Estos vales son de las unidades de formato SIMPLE y sin censo (Demo Simple). Demo Company C
   (detallado, con censo) tiene su propio vale por paciente y no cambia. */
function exigirUnidadSimple(client) {
  if (!client) throw httpError(400, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Los vales son de unidades hospital')
  if (client.comanda_mode === 'detailed' || client.uses_census)
    throw httpError(400, 'Estos vales son del formato simple, sin censo')
}

/* Campos comunes de todo vale: quién autoriza, la fecha y la firma. */
function validarCabecera(body, hoy) {
  const autoriza = V.limpiar(body.authorized_by)
  if (!autoriza) throw httpError(400, 'Falta el nombre de quien autoriza')
  if (autoriza.length > V.MAX_AUTORIZA) throw httpError(400, 'El nombre de quien autoriza es demasiado largo')

  const fecha = isValidDate(body.service_date) ? body.service_date : hoy
  if (fecha < hoy) throw httpError(400, 'No se puede capturar para una fecha pasada')

  const firma = String(body.signature ?? '')
  const mala = V.errorDeFirma(firma)
  if (mala) throw httpError(400, mala)

  return { authorized_by: autoriza, service_date: fecha, signature: firma }
}

/* Abre la cabecera con su FOLIO: el consecutivo de la unidad, ya formateado. Si dos
   registros toman el mismo número, la restricción única rechaza a uno y se reintenta. */
async function abrirVale(client, kind, cab, user) {
  for (let intento = 0; intento < REINTENTOS_FOLIO; intento++) {
    const ultimo = await repo.ultimoFolio(client.id)
    const num = (Number(ultimo?.n) || 0) + 1
    const folio = V.formatearFolio(client, num)
    try {
      const r = await repo.insertVale({
        client_id: client.id, kind, folio_num: num, folio,
        service_date: cab.service_date, authorized_by: cab.authorized_by, signature: cab.signature,
        created_by: user.id, created_by_name: user.username,
      })
      return { id: r.lastID, folio_num: num, folio }
    } catch (e) {
      if (!esDuplicado(e)) throw e
    }
  }
  throw httpError(409, 'No se pudo asignar el folio del vale. Intenta de nuevo.')
}

/* Un servicio del catálogo de la unidad por nombre; null si no existe o falla la
   consulta (el vale no se bloquea por esto: queda sin servicio asignar). */
async function servicioPorNombre(client, nombre) {
  const n = String(nombre ?? '').trim()
  if (!n) return null
  try { return (await comandasRepo.findClientService(client.id, n)) || null } catch { return null }
}

/* Escribe el cargo de una comanda; si falla, la comanda NO se pierde. */
async function cobrar(c, svc, qty) {
  if (!svc) return
  try {
    await comandasRepo.addCharge(c.id, svc.name, svc.price, qty)
    c.charges = [{ service_name: svc.name, service_price: Number(svc.price) || 0, qty }]
  } catch { /* queda sin servicio asignar, que es un estado válido */ }
}

/* Fallo a mitad del guardado. Sin ninguna comanda creada se quita la cabecera (el
   folio vuelve a quedar libre); con alguna, NO se borra lo creado: el error dice el
   folio y cuántas quedaron, y el route las avisa a Cocina. */
async function fallar(e, vale, creadas, total) {
  if (!creadas.length) {
    try { await repo.borrarVale(vale.id) } catch { /* ya se reporta el error original */ }
    throw e
  }
  throw Object.assign(
    httpError(500, `Se registraron ${creadas.length} de ${total} comandas del vale ${vale.folio}. ` +
                   'Revisa «Vales del día» antes de volver a intentarlo.'),
    { comandas: creadas })
}

/* ═════════════ PACIENTES (pestaña 1) ═════════════ */
async function createValePacientes(user, body) {
  const client = await comandasRepo.getClient(body.client_id)
  exigirUnidadSimple(client)
  const cab = validarCabecera(body, todayInTz(client.timezone_offset))

  const lineas = Array.isArray(body.lines) ? body.lines : []
  if (!lineas.length) throw httpError(400, 'Agrega al menos una dieta')
  if (lineas.length > V.MAX_LINEAS_VALE)
    throw httpError(400, `${V.MSG_LIMITE} (máximo ${V.MAX_LINEAS_VALE} dietas por vale)`)

  const limpias = lineas.map((l, i) => {
    if (!MEALS.includes(l?.meal)) throw httpError(400, `Línea ${i + 1}: servicio no válido`)
    let floor
    try { floor = validarPiso(l?.floor) }
    catch (e) { throw httpError(e.status || 400, `Línea ${i + 1}: ${e.message}`) }
    return { meal: l.meal, floor, ...validarLineaDieta(l, i) }
  })

  // Cada dieta distinta se consulta una sola vez (no una por línea).
  const dietas = new Map()
  for (const id of new Set(limpias.map(l => l.diet_id))) {
    const d = await comandasRepo.findDiet(id, client.id)
    if (!d) throw httpError(400, `Línea ${limpias.findIndex(l => l.diet_id === id) + 1}: dieta no válida`)
    dietas.set(id, d)
  }

  // El servicio base de la unidad (el de Configuración → Facturación): UNA consulta.
  const base = await servicioPorNombre(client, client.charge_base_service)

  const vale = await abrirVale(client, 'paciente', cab, user)
  const creadas = []
  try {
    for (const l of limpias) {
      const diet = dietas.get(l.diet_id)
      const r = await comandasRepo.insertComanda({
        client_id: client.id, client_name: client.name, bed_number: l.floor,
        diet_id: diet.id, diet_name: diet.name, meal: l.meal, comments: l.comments,
        service_date: cab.service_date, created_by: user.id, created_by_name: user.username,
        patient_id: null, patient_name: null, birth_date: null, department: null, consistency: null,
        double_portion: null, double_tray: 0,
        confirmed_by: null, confirmed_by_name: null,
        vale_authorized_by: cab.authorized_by, vale_id: vale.id,
      })
      const c = {
        id: r.lastID, client_id: client.id, bed_number: l.floor,
        diet_name: diet.name, meal: l.meal, comments: l.comments,
        status: 'pendiente', service_date: cab.service_date,
        created_by_name: user.username, created_at: new Date().toISOString(),
        patient_name: null, birth_date: null, department: null, consistency: null,
        double_portion: null, double_tray: 0,
        vale_authorized_by: cab.authorized_by, vale_id: vale.id, vale_folio: vale.folio,
      }
      await cobrar(c, base, 1)
      creadas.push(c)
    }
  } catch (e) { await fallar(e, vale, creadas, limpias.length) }

  return { id: vale.id, folio: vale.folio, kind: 'paciente', service_date: cab.service_date,
           created: creadas.length, comandas: creadas }
}

/* ═════════════ FORÁNEOS (pestaña 2) ═════════════ */
async function createValeForaneos(user, body) {
  const client = await comandasRepo.getClient(body.client_id)
  exigirUnidadSimple(client)
  /* Los foráneos se cobran por COMEDOR (Desglosado y Cierre de Mes), así que solo existen en una
     unidad que tenga comedor: la dual. En un hospital sin comedor no habría reporte donde salir. */
  if (!tiene(client.type, M.COMEDOR))
    throw httpError(400, 'Los vales de foráneos son de unidades con comedor y hospital')
  const cab = validarCabecera(body, todayInTz(client.timezone_offset))

  const nota = String(body.comments ?? '').trim()
  if (nota.length > MAX_COMENTARIO)
    throw httpError(400, `La nota no puede pasar de ${MAX_COMENTARIO} caracteres`)

  const lineas = Array.isArray(body.lines) ? body.lines : []
  if (!lineas.length) throw httpError(400, 'Agrega al menos un servicio')
  if (lineas.length > V.MAX_LINEAS_VALE) throw httpError(400, V.MSG_LIMITE)
  const porComida = V.sumarForaneos(lineas, MEALS)

  // El servicio de cada comida, por NOMBRE en la unidad: una consulta por comida.
  const servicios = {}
  for (const { meal } of porComida)
    servicios[meal] = await servicioPorNombre(client, V.SERVICIO_POR_COMIDA[meal])

  const vale = await abrirVale(client, 'foraneo', cab, user)
  const creadas = []
  try {
    for (const { meal, qty } of porComida) {
      const r = await comandasRepo.insertComanda({
        client_id: client.id, client_name: client.name,
        bed_number: null, diet_id: null, diet_name: null,
        meal, service_date: cab.service_date, bulk_qty: qty, bulk_concept: CONCEPTO_FORANEOS,
        department: null, comments: nota || null,
        created_by: user.id, created_by_name: user.username,
        patient_name: null, birth_date: null, consistency: null,
        double_portion: null, double_tray: 0,
        vale_authorized_by: cab.authorized_by, vale_id: vale.id,
      })
      const c = {
        id: r.lastID, client_id: client.id, meal, service_date: cab.service_date,
        department: null, bulk_qty: qty, bulk_concept: CONCEPTO_FORANEOS, comments: nota || null,
        status: 'pendiente', created_by_name: user.username, created_at: new Date().toISOString(),
        vale_authorized_by: cab.authorized_by, vale_id: vale.id, vale_folio: vale.folio,
      }
      await cobrar(c, servicios[meal], qty)
      creadas.push(c)
    }
  } catch (e) { await fallar(e, vale, creadas, porComida.length) }

  return { id: vale.id, folio: vale.folio, kind: 'foraneo', service_date: cab.service_date,
           created: creadas.length, total: porComida.reduce((s, x) => s + x.qty, 0), comandas: creadas }
}

/* ═════════════ LECTURA ═════════════ */

/* Los vales de un día con el resumen de lo que generó, SIN la firma (ver `obtenerFirma`).
   Pacientes: `lineas` = [{ meal, piso, dieta, n }]. Foráneos: [{ meal, qty }]. */
async function listarDelDia(clientId, fecha, kind) {
  const client = await comandasRepo.getClient(clientId)
  if (!client) throw httpError(400, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Los vales son de unidades hospital')
  if (kind && !['paciente', 'foraneo'].includes(kind)) throw httpError(400, 'Tipo de vale no válido')

  const dia = isValidDate(fecha) ? fecha : todayInTz(client.timezone_offset)
  const vales = await repo.valesDelDia(client.id, dia, kind || null)
  const filas = await repo.lineasDe(vales.map(v => v.id))

  return vales.map(v => {
    const propias = filas.filter(f => f.vale_id === v.id)
    const lineas = v.kind === 'foraneo'
      ? propias.map(f => ({ meal: f.meal, qty: (Number(f.bulk_qty) || 0) * f.n }))
      : propias.map(f => ({ meal: f.meal, piso: f.bed_number, dieta: f.diet_name, n: f.n }))
    const total = lineas.reduce((s, l) => s + (l.qty ?? l.n ?? 0), 0)
    // Solo foráneos: la nota del vale se guardó en cada una de sus comandas.
    const nota = v.kind === 'foraneo' ? (propias.map(f => f.nota).find(Boolean) || null) : null
    return {
      id: v.id, kind: v.kind, folio: v.folio, service_date: toYmd(v.service_date),
      authorized_by: v.authorized_by, created_by_name: v.created_by_name, created_at: v.created_at,
      tiene_firma: Boolean(v.tiene_firma), total, lineas,
      ...(nota ? { nota } : {}),
    }
  })
}

async function obtenerFirma(clientId, id) {
  const fila = await repo.firmaDe(id, clientId)
  if (!fila || !fila.signature) throw httpError(404, 'Ese vale no tiene firma')
  return { signature: fila.signature }
}

module.exports = {
  createValePacientes, createValeForaneos, listarDelDia, obtenerFirma,
  // para las pruebas
  validarCabecera, exigirUnidadSimple, CONCEPTO_FORANEOS,
}
