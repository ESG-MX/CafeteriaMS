// ─────────────────────────────────────────────────────────────────────────
const { mensajeSeguro } = require('../lib/errorSeguro')
// SERVICIO del censo de pacientes — reglas de negocio del dominio.
// No conoce Express (req/res). Recibe datos simples, aplica reglas, usa el
// repositorio para persistir y devuelve resultados (o lanza errores tipados).
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/patients.repo')
const { readRows, writeRows } = require('../lib/excel')
const { todayInTz, isValidDate, minBirthDate, MAX_AGE } = require('../lib/dates')
const comandas = require('./comandas.service')   // ventanas de servicio
const { M, tiene } = require('../lib/modulos')

const httpError = (status, message) => Object.assign(new Error(message), { status })

const pad = n => String(n).padStart(2, '0')

// La unidad debe ser hospital Y llevar censo. Se valida en el servidor aunque
// `canSee` ya lo esconda: la UI decide qué se dibuja, no qué se puede.
async function requireCensusClient(clientId) {
  const client = await repo.getClient(clientId)
  if (!client) throw httpError(404, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Esta empresa no es de tipo hospital')
  if (!client.uses_census) throw httpError(400, 'Esta unidad no lleva censo de pacientes')
  return client
}

/* A YYYY-MM-DD desde texto normalizado, Date de Excel o DD/MM/AAAA tecleado.
   ⚠️ El Date se lee en UTC: en local el día se recorre en México (UTC-6). */
function toYmd(v) {
  if (!v) return null
  if (v instanceof Date)
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
  const s = String(v).trim()
  if (isValidDate(s)) return s
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`
  return null
}

/* Valida y normaliza lo que llega del formulario o del Excel.
   Los TRES obligatorios del censo son nombre, fecha de nacimiento y área — así
   los pidió el cliente. NO hay cama: no es requisito de la información que
   comparten. */
function cleanPatient(body, client) {
  /* Se colapsan los espacios internos: "Juan  Pérez" y "Juan Pérez" son la
     misma persona, y sin esto la carga masiva creaba un duplicado. El casado
     además ignora acentos y mayúsculas (ver SIN_ACENTOS en patients.repo.js). */
  const name = String(body.name ?? '').trim().replace(/\s+/g, ' ')
  if (!name) throw httpError(400, 'Nombre del paciente requerido')
  if (name.length > 255) throw httpError(400, 'El nombre es demasiado largo')

  const today = todayInTz(client.timezone_offset)
  const birth = toYmd(body.birth_date)
  if (!birth) throw httpError(400, 'Fecha de nacimiento requerida (AAAA-MM-DD o DD/MM/AAAA)')
  if (birth > today) throw httpError(400, 'La fecha de nacimiento no puede ser futura')
  if (birth < minBirthDate(client.timezone_offset))
    throw httpError(400, `La edad no puede superar los ${MAX_AGE} años`)

  const department = String(body.department ?? '').trim()
  if (!department) throw httpError(400, 'Área requerida')

  // Baja programada: solo a futuro. Una fecha pasada dejaría al paciente sin
  // comandas de inmediato y sin que nadie lo haya decidido explícitamente.
  const discharge = toYmd(body.discharge_date)
  if (body.discharge_date && !discharge) throw httpError(400, 'Fecha de baja inválida')
  if (discharge && discharge < today) throw httpError(400, 'La baja programada no puede ser en el pasado')

  /* Hora de salida (opcional). Con ella el paciente SÍ recibe las comidas de ese
     día cuyo servicio empieza antes de que se vaya; sin ella no recibe ninguna,
     que es como se comportaba antes. Sola, sin fecha, no significa nada. */
  const dTime = String(body.discharge_time ?? '').trim()
  if (dTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(dTime))
    throw httpError(400, 'Hora de salida inválida (formato HH:MM)')
  if (dTime && !discharge)
    throw httpError(400, 'La hora de salida necesita una fecha de baja programada')

  return {
    name, birth_date: birth, department,
    discharge_date: discharge,
    discharge_time: dTime || null,
    notes: String(body.notes ?? '').trim() || null,
  }
}

async function listPatients(clientId, opts) {
  await requireCensusClient(clientId)
  return repo.list(clientId, opts)
}

/* Alta. Si el paciente YA existe (mismo nombre + fecha de nacimiento) se
   REACTIVA en vez de duplicar — decisión del cliente para los reingresos.
   Devuelve `readmitted: true` para que la pantalla lo diga en vez de fingir
   que creó un registro nuevo. */
async function createPatient(user, clientId, body) {
  const client = await requireCensusClient(clientId)
  const data = cleanPatient(body, client)
  const today = todayInTz(client.timezone_offset)
  const admitted = isValidDate(body.admitted_at) ? body.admitted_at : today

  const existing = await repo.findExisting(clientId, data.name, data.birth_date)
  if (existing) {
    if (existing.active)
      throw httpError(409, `${data.name} ya está en el censo (activo desde su ingreso)`)
    await repo.readmit(clientId, existing.id, { ...data, admitted_at: admitted })
    return { ...(await repo.getById(clientId, existing.id)), readmitted: true }
  }

  const r = await repo.insert({
    ...data, client_id: clientId, admitted_at: admitted,
    created_by: user.id, created_by_name: user.username,
  })
  return { ...(await repo.getById(clientId, r.lastID)), readmitted: false }
}

async function updatePatient(clientId, id, body) {
  const client = await requireCensusClient(clientId)
  const actual = await repo.getById(clientId, id)
  if (!actual) throw httpError(404, 'Paciente no encontrado')
  await repo.update(clientId, id, cleanPatient(body, client))
  return repo.getById(clientId, id)
}

/* Reingreso explícito (botón "Reactivar"). Apunta al id, así que no hay forma
   de fallar el casado; el camino por `createPatient` depende de teclear la
   identidad idéntica y una letra distinta crearía un duplicado. */
async function readmitPatient(clientId, id, body) {
  const client = await requireCensusClient(clientId)
  const actual = await repo.getById(clientId, id)
  if (!actual) throw httpError(404, 'Paciente no encontrado')
  if (actual.active) throw httpError(409, `${actual.name} ya está internado`)

  // ⚠️ Se descarta la baja programada del internamiento ANTERIOR antes de
  // validar: ya está en el pasado y haría fallar la regla de "solo a futuro".
  // Si el reingreso trae una nueva, llega por `body`.
  const { discharge_date: _delAnterior, ...previo } = actual
  const data = cleanPatient({ ...previo, ...body }, client)
  const admitted = toYmd(body.admitted_at) || todayInTz(client.timezone_offset)
  await repo.readmit(clientId, id, { ...data, admitted_at: admitted })
  return { ...(await repo.getById(clientId, id)), readmitted: true }
}

// Baja (egreso). Conserva la fila: el histórico de comandas se sostiene en ella.
async function dischargePatient(clientId, id, when) {
  const client = await requireCensusClient(clientId)
  const actual = await repo.getById(clientId, id)
  if (!actual) throw httpError(404, 'Paciente no encontrado')
  if (!actual.active) throw httpError(400, 'El paciente ya está dado de baja')
  await repo.discharge(clientId, id, isValidDate(when) ? when : todayInTz(client.timezone_offset))
  return repo.getById(clientId, id)
}

/* Decide si un paciente con baja programada ESE día todavía alcanza la comida
   que se está capturando: la alcanza si el servicio empieza antes de su hora de
   salida. Uno que se va a las 11:00 come el desayuno (07:00) pero no la comida
   (13:00). Sin `meal` no se puede decidir, así que salen todos — que es lo que
   ya hacía `activeOn`. */
async function filtroDeSalida(clientId, ymd, meal) {
  let inicio = null
  if (meal) {
    const win = await comandas.computeWindows(clientId)
    inicio = win[meal]?.start_time || null
  }
  const min = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m }

  return p => {
    if (toYmd(p.discharge_date) !== ymd) return true   // no se va hoy
    if (!p.discharge_time) return false                // se va hoy y no dejó hora
    if (!inicio) return true                           // sin saber la comida, no se descarta
    return min(inicio) <= min(p.discharge_time)
  }
}

/* Un renglón por paciente activo, con dieta y consistencia precargadas de su
   última comanda.
   ⚠️ La precarga se acota al internamiento ACTUAL. En un reingreso salen vacías
   a propósito: un campo prellenado se confirma con menos atención que uno vacío,
   y aquí el error no es de facturación sino clínico. */
async function proposalsFor(clientId, date, meal) {
  const client = await requireCensusClient(clientId)
  const ymd = isValidDate(date) ? date : todayInTz(client.timezone_offset)

  // Dos consultas para N pacientes, no N+1
  const [pacientes, previas] = await Promise.all([
    repo.activeOn(clientId, ymd),
    repo.lastComandaByPatient(clientId),
  ])
  const porPaciente = new Map(previas.map(c => [String(c.patient_id), c]))

  const alcanza = await filtroDeSalida(clientId, ymd, meal)

  return pacientes.filter(alcanza).map(p => {
    const previa = porPaciente.get(String(p.id))
    return {
      patient_id: p.id, name: p.name, birth_date: p.birth_date,
      department: p.department,
      diet_id: previa?.diet_id ?? null,
      diet_name: previa?.diet_name ?? null,
      consistency: previa?.consistency ?? null,
      prefilled: !!previa,   // la pantalla marca distinto lo que no tiene respaldo
    }
  })
}

/* Carga masiva — mismo patrón que empleados: plantilla + subida con resumen y
   errores POR FILA. Un renglón malo no aborta el resto.

   🚨 La BAJA PROGRAMADA quedó FUERA a propósito (ago-2026). Es una decisión
   clínica por paciente, tomada en momentos distintos: no llega en lote. Y como
   una celda vacía se normaliza a NULL, incluirla convertía cada carga de censo
   en un borrado silencioso de las bajas puestas desde la pantalla. Se gestiona
   solo en Censo, paciente por paciente. */
// El Excel mueve solo identidad y ubicación: sin baja programada ni notas
// (info clínica que no debe salir en un archivo). Ver CLAUDE.md → Censo.
const COLUMNAS = [
  { header: 'Nombre',              key: 'name',       width: 34 },
  { header: 'Fecha de nacimiento', key: 'birth_date', width: 20 },
  { header: 'Área',                key: 'department', width: 30 },
]

// Plantilla con una fila de ejemplo: sin ella la gente no sabe qué formato de
// fecha usar, y el 90 % de los errores de carga son de fecha.
async function templateBuffer() {
  return writeRows({
    sheetName: 'Censo',
    columns: COLUMNAS,
    rows: [{ name: 'Juan Pérez López', birth_date: '1980-05-20', department: 'UMAE' }],
  })
}

/* Exporta el censo actual CON su ID para editarlo y volverlo a subir.
   Resuelve lo que la plantilla vacía no puede: como la identidad es nombre +
   nacimiento, corregir un nombre mal escrito por la vía normal crea un
   duplicado. Con el ID se actualiza la fila correcta sin ambigüedad. */
const COLUMNAS_EXPORT = [
  { header: 'ID (no editar)',      key: 'id',         width: 14 },
  ...COLUMNAS,
]

// Devuelve el TOTAL para que el route lo audite: "247 pacientes" dice algo que
// "descargó el censo" no.
async function exportBuffer(clientId, { generadoPor } = {}) {
  await requireCensusClient(clientId)
  const activos = await repo.list(clientId, { all: false })
  const buffer = await writeRows({
    sheetName: 'Censo',
    columns: COLUMNAS_EXPORT,
    rows: activos.map(p => ({
      id: p.id,
      name: p.name,
      birth_date: toYmd(p.birth_date) || '',
      department: p.department || '',
    })),
    // Marca de origen, por si el archivo acaba circulando fuera.
    pie: generadoPor
      ? `Contiene datos personales — uso interno. Generado por ${generadoPor} el ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`
      : null,
  })
  return { buffer, total: activos.length }
}

async function bulkUpload({ user, clientId, fileBuffer }) {
  const client = await requireCensusClient(clientId)
  if (!fileBuffer) throw httpError(400, 'Archivo requerido')

  const filas = await readRows(fileBuffer)
  if (!filas.length) throw httpError(400, 'El archivo no tiene filas')

  const hoy = todayInTz(client.timezone_offset)
  const res = { created: 0, readmitted: 0, updated: 0, errors: [] }

  for (const [i, fila] of filas.entries()) {
    const linea = i + 2   // +1 por el encabezado, +1 porque Excel cuenta desde 1
    try {
      // Sin `notes`: el Excel ya no las lleva (ver COLUMNAS).
      const data = cleanPatient({
        name: fila['Nombre'], birth_date: fila['Fecha de nacimiento'],
        department: fila['Área'] ?? fila['Area'],
      }, client)

      /* Fila del archivo EXPORTADO: trae ID, así que se edita esa fila sin
         casar por nombre. Es lo único que permite corregir un nombre mal
         escrito — por la vía normal el nombre es la identidad y crearía otro. */
      const id = Number(String(fila['ID (no editar)'] ?? fila['ID'] ?? fila['id'] ?? '').trim())
      if (id) {
        const actual = await repo.getById(clientId, id)
        if (!actual) throw httpError(404, `No existe un paciente con ID ${id} en esta unidad`)
        await repo.updateProfile(clientId, id, data)
        res.updated++
        continue
      }

      const existente = await repo.findExisting(clientId, data.name, data.birth_date)
      if (!existente) {
        await repo.insert({ ...data, client_id: clientId, admitted_at: hoy,
                            created_by: user.id, created_by_name: user.username })
        res.created++
      } else if (existente.active) {
        /* Ya internado: solo se refrescan sus datos. NO se toca la baja
           programada — el archivo no la trae, y sobrescribirla con null
           borraría la que alguien puso desde la pantalla. */
        await repo.updateProfile(clientId, existente.id, data)
        res.updated++
      } else {
        await repo.readmit(clientId, existente.id, { ...data, admitted_at: hoy })
        res.readmitted++
      }
    } catch (e) {
      res.errors.push({ line: linea, name: String(fila['Nombre'] ?? '').trim(), error: mensajeSeguro(e, 'No se pudo guardar la fila') })
    }
  }
  return res
}

module.exports = {
  listPatients, createPatient, updatePatient, dischargePatient, readmitPatient, proposalsFor,
  templateBuffer, exportBuffer, bulkUpload,
  // se exportan para pruebas y para que otros módulos compartan la regla
  requireCensusClient, cleanPatient, toYmd,
}
