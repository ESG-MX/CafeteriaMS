// ─────────────────────────────────────────────────────────────────────────
const { mensajeSeguro } = require('../lib/errorSeguro')
// SERVICIO de empleados — reglas de negocio y generación de plantillas Excel.
// No conoce req/res. Recibe datos ya extraídos (incl. buffers de archivos).
// ─────────────────────────────────────────────────────────────────────────
const { readRows, writeRows } = require('../lib/excel')
const repo = require('../repositories/employees.repo')
const { esDuplicado } = require('../lib/sqlErrors')

const httpError = (status, message, extra) => Object.assign(new Error(message), { status, extra })

const EMP_NUMBER_RE = /^[a-zA-Z0-9]{1,16}$/

// ── Plantilla Excel de alta masiva (estática, con ejemplos) ──
// ⚠️ Los números de ejemplo van SIN guion: `EMP_NUMBER_RE` solo admite letras y
// números, y la plantilla no debe enseñar un formato que el alta rechaza.
/* `conIdLector` agrega la columna opcional «ID Biometrico» (solo para quien puede escribirla;
   por lo demás la plantilla es la de siempre). El ejemplo repite el número: por regla del operador
   el ID del lector es el número de empleado. Vacío = no se toca. */
async function templateBuffer({ conIdLector = false } = {}) {
  const rows = [
    { Numero: 'EMP001', Nombre: 'Juan Pérez',   Email: 'juan@empresa.com',  Departamento: 'Producción',     Puesto: 'Operador'   },
    { Numero: 'EMP002', Nombre: 'María García', Email: 'maria@empresa.com', Departamento: 'Administración', Puesto: 'Analista'   },
    { Numero: 'EMP003', Nombre: 'Carlos López', Email: '',                  Departamento: 'Logística',      Puesto: 'Supervisor' },
  ]
  const columns = [
    { header: 'Numero', width: 15 }, { header: 'Nombre', width: 25 },
    { header: 'Email', width: 30 }, { header: 'Departamento', width: 22 },
    { header: 'Puesto', width: 22 },
  ]
  if (conIdLector) {
    rows.forEach(r => { r['ID Biometrico'] = r.Numero })
    columns.push({ header: 'ID Biometrico', width: 16 })
  }
  const buffer = await writeRows({ rows, sheetName: 'Empleados', columns })
  return { buffer, filename: 'plantilla_empleados.xlsx' }
}

// ── Empleados + acceso a servicios (evita N+1) ──
async function listWithServices(clientId) {
  if (!clientId) throw httpError(400, 'client_id requerido')
  const employees = await repo.listActiveBasic(clientId)
  const access = await repo.accessByClient(clientId)
  const accessMap = {}
  for (const row of access) {
    if (!accessMap[row.employee_id]) accessMap[row.employee_id] = []
    accessMap[row.employee_id].push(row)
  }
  return employees.map(e => ({ ...e, services: accessMap[e.id] || [] }))
}

// ── Lista completa (scope null = todas las empresas) ──
/* Red de seguridad: aunque una consulta futura vuelva a traer la plantilla, no sale. */
const sinPlantilla = ({ biometric_template, ...resto }) => resto

async function list(scope) {
  return (await repo.listWithClient(scope)).map(sinPlantilla)
}

// ── Plantilla de servicios con estado actual por empleado ──
async function servicesTemplateBuffer(clientId) {
  if (!clientId) throw httpError(400, 'Cliente requerido')
  const employees = await repo.listActiveBasic(clientId)
  const services  = await repo.servicesForClient(clientId)
  const accessRows = await repo.accessRowsByClient(clientId)

  const accessMap = {}
  for (const row of accessRows) {
    if (!accessMap[row.employee_id]) accessMap[row.employee_id] = {}
    accessMap[row.employee_id][row.service_type_id] = row
  }

  const data = employees.map(emp => {
    const row = { Numero: emp.employee_number, Nombre: emp.name || '' }
    for (const svc of services) {
      const acc = accessMap[emp.id]?.[svc.id]
      row[svc.name]                   = acc ? (acc.enabled ? 'SI' : 'NO') : 'SI'
      row[`${svc.name}_LimiteDia`]    = acc?.daily_limit  ?? 0
      row[`${svc.name}_LimiteSemana`] = acc?.weekly_limit ?? 0
    }
    return row
  })

  // Las columnas se derivan de los servicios de la unidad (3 por servicio).
  const columns = [{ header: 'Numero', width: 15 }, { header: 'Nombre', width: 25 }]
  for (const svc of services) {
    columns.push({ header: svc.name, width: 14 })
    columns.push({ header: `${svc.name}_LimiteDia`, width: 13 })
    columns.push({ header: `${svc.name}_LimiteSemana`, width: 15 })
  }
  const buffer = await writeRows({ rows: data, sheetName: 'Servicios', columns })
  return { buffer, filename: 'servicios_empleados.xlsx' }
}

async function biometricTemplates(clientId) {
  if (!clientId) throw httpError(400, 'client_id requerido')
  return repo.biometricTemplates(clientId)
}

// Verifica acceso: admin_empresa (scope) solo su empresa; super_admin (null) todas
async function ensureOwned(id, scope) {
  const emp = await repo.getClientIdOf(id)
  if (!emp) throw httpError(404, 'Empleado no encontrado')
  if (scope && emp.client_id !== Number(scope)) throw httpError(403, 'Sin acceso a este empleado')
  return emp
}

async function getOne(id, scope) {
  const fila = await repo.getByIdWithClient(id)
  if (!fila) throw httpError(404, 'Empleado no encontrado')
  if (scope && fila.client_id !== Number(scope)) throw httpError(403, 'Sin acceso a este empleado')
  const emp = sinPlantilla(fila)
  emp.services = await repo.accessByEmployee(emp.id)
  return emp
}

/* ── ID del lector (`external_employee_id`) ──
   Es el id que el aparato externo le asignó a la persona; NO tiene por qué ser su
   número de empleado, y el cobro por terminal lo busca por ese campo y nada más.
   🚨 Un id mal tecleado no truena: esa persona no cobra, o le cobra a otra. Por eso
   lo escriben solo roles del operador — y se decide AQUÍ, no en la pantalla: ocultar el
   campo en React no impide mandarlo a la API. Para los demás roles se ignora. */
const ROLES_ID_LECTOR = new Set(['super_admin', 'adc'])
const puedeIdLector = (role) => ROLES_ID_LECTOR.has(role)
const ID_LECTOR_RE = /^[a-zA-Z0-9]{1,32}$/    // la columna es NVARCHAR(32)

// Vacío → NULL (no ''): el índice único es filtrado por IS NOT NULL.
function normalizarIdLector(v) {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (!ID_LECTOR_RE.test(s))
    throw httpError(400, 'El ID del lector admite solo letras y números, máximo 32 caracteres.')
  return s
}

async function ensureIdLibre(idLector, clientId, exceptoId = 0) {
  const otro = await repo.findActiveByExternalId(idLector, clientId, exceptoId)
  if (otro) throw httpError(409,
    `El ID de lector ${idLector} ya lo tiene ${otro.name || `el empleado ${otro.employee_number}`} (No. ${otro.employee_number}) en esta empresa.`)
}

const conflictoDeIndice = () =>
  httpError(409, 'Choca con otro empleado activo de esta empresa (número o ID de lector repetido).')

async function create({ clientId, body, role }) {
  const { employee_number, name, email, department, position } = body
  if (!employee_number || !clientId) throw httpError(400, 'Número de empleado y cliente requeridos')
  if (!EMP_NUMBER_RE.test(String(employee_number)))
    throw httpError(400, 'El número de empleado admite solo letras y números, máximo 16 caracteres.')
  const idLector = puedeIdLector(role) ? normalizarIdLector(body.external_employee_id) : null

  const active = await repo.findActiveByNumber(employee_number, clientId)
  if (active) throw httpError(409, `El número ${employee_number} ya pertenece a un empleado activo en esta empresa.`)

  const inactive = await repo.findInactiveByNumber(employee_number, clientId)
  if (inactive) throw httpError(409,
    `El número ${employee_number} pertenece a un empleado inactivo${inactive.name ? ` (${inactive.name})` : ''}. Reactívalo desde la lista en lugar de crear uno nuevo.`,
    { inactive_id: inactive.id })

  if (idLector) await ensureIdLibre(idLector, clientId)

  let r
  try {
    r = await repo.insert({
      employee_number, name: name || null, email: email || null,
      department: department || null, position: position || null, client_id: clientId,
      external_employee_id: idLector,
    })
  } catch (e) { throw esDuplicado(e) ? conflictoDeIndice() : e }
  return { id: r.lastID }
}

/* `scope` = la empresa a la que está acotado quien llama (null = super_admin, que
   puede con cualquiera). 🚨 La comprobación va AQUÍ y no en la ruta: antes la ruta
   leía al empleado con el scope pero tragaba el 403 (`.catch(() => null)`) y este
   UPDATE no filtra por empresa, así que un admin de la empresa A podía reescribir,
   dar de baja y MOVER A SU EMPRESA a un empleado de la B por su id. */
async function update({ id, clientId, body, role, scope }) {
  if (scope) await ensureOwned(id, scope)
  const { employee_number, name, email, department, position, active } = body

  /* Campo AUSENTE = no se toca (activar/desactivar manda la fila, otro cliente de la
     API puede no mandarla); campo vacío = quitarlo a propósito. */
  const quiereId = puedeIdLector(role) && Object.prototype.hasOwnProperty.call(body, 'external_employee_id')
  let idNuevo = null, idAntes = null
  if (quiereId) {
    idNuevo = normalizarIdLector(body.external_employee_id)
    if (idNuevo) await ensureIdLibre(idNuevo, clientId, Number(id))
    idAntes = (await repo.getByIdWithClient(id))?.external_employee_id ?? null
  }

  try {
    await repo.update(id, { employee_number, name, email, department, position, client_id: clientId, active: active ?? 1 })
    if (quiereId && idNuevo !== idAntes) await repo.setExternalId(id, idNuevo)
  } catch (e) { throw esDuplicado(e) ? conflictoDeIndice() : e }

  // `id_lector` solo viaja cuando cambió: la ruta lo usa para la bitácora.
  return { ok: true, id_lector: quiereId && idNuevo !== idAntes ? { antes: idAntes, despues: idNuevo } : null }
}

async function setBiometric({ id, scope, template }) {
  if (!template) throw httpError(400, 'Plantilla requerida')
  await ensureOwned(id, scope)
  await repo.setBiometric(id, template)
  return { ok: true }
}

async function clearBiometric({ id, scope }) {
  await ensureOwned(id, scope)
  await repo.clearBiometric(id)
  return { ok: true }
}

/* Límite en entero no negativo. El campo del formulario puede quedar vacío
   mientras se teclea, y '' o basura irían como TEXTO a un parámetro INT.
   0 = sin límite, que es el default correcto si no llega nada. */
const limite = (v) => {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/* 🚨 `scope` = empresa de quien llama (null = super_admin). El MERGE de acceso casa
   solo por (empleado, servicio): sin comprobar antes que el empleado es de la
   empresa, un admin de A podía bloquearle la comida a la plantilla de B con
   `enabled=0` (el cobro rechaza esa fila sin mirar la empresa). */
async function saveServices(id, body, scope) {
  if (scope) await ensureOwned(id, scope)
  const entries = Array.isArray(body) ? body : [body]
  for (const { service_type_id, enabled = 1, daily_limit, weekly_limit } of entries)
    await repo.upsertAccess(id, service_type_id, enabled ? 1 : 0,
      limite(daily_limit), limite(weekly_limit))
  return { ok: true }
}

async function bulkServices(body, scope) {
  const entries = Array.isArray(body) ? body : []
  const filas = entries
    .filter(e => e.employee_id && e.service_type_id)
    .map(e => ({
      employee_id: e.employee_id,
      service_type_id: e.service_type_id,
      enabled: (e.enabled ?? 1) ? 1 : 0,
      daily_limit:  limite(e.daily_limit),
      weekly_limit: limite(e.weekly_limit),
    }))
  if (scope && filas.length) {
    // TODO el lote se rechaza si trae UN solo empleado ajeno: guardar la mitad dejaría
    // el panel masivo en un estado que nadie pidió.
    const propios = await repo.idsDeEmpresa(filas.map(f => f.employee_id), scope)
    if (filas.some(f => !propios.has(Number(f.employee_id))))
      throw httpError(403, 'El lote incluye empleados que no son de tu empresa')
  }
  const guardados = await repo.upsertAccessBatch(filas)
  return { ok: true, guardados }
}

async function servicesBulkUpload({ clientId, fileBuffer }) {
  if (!clientId)   throw httpError(400, 'Cliente requerido')
  if (!fileBuffer) throw httpError(400, 'Archivo requerido')
  const services = await repo.servicesForClient(clientId)
  const rows = await readRows(fileBuffer)
  /* La plantilla se resuelve de UNA consulta en vez de una por renglón: un
     archivo de 200 empleados hacía 200 búsquedas antes de escribir nada. */
  const plantilla = new Map(
    (await repo.listActiveIdNumber(clientId))
      .map(e => [String(e.employee_number).trim(), e.id]))

  const filas = []; let updated = 0; const errors = []
  for (const row of rows) {
    const empNum = String(row['Numero'] || '').trim()
    if (!empNum) continue
    const empId = plantilla.get(empNum)
    if (!empId) { errors.push(`Empleado ${empNum} no encontrado`); continue }
    for (const svc of services) {
      const val = String(row[svc.name] || 'SI').trim().toUpperCase()
      filas.push({
        employee_id: empId,
        service_type_id: svc.id,
        enabled: val === 'SI' || val === '1' || val === 'TRUE' ? 1 : 0,
        daily_limit:  limite(row[`${svc.name}_LimiteDia`]),
        weekly_limit: limite(row[`${svc.name}_LimiteSemana`]),
      })
    }
    updated++
  }
  // Una sola escritura al final: nada a medias si el archivo trae un error.
  await repo.upsertAccessBatch(filas)
  return { updated, errors }
}

/* Columna opcional «ID Biométrico» de la carga masiva. Solo cuenta para quien puede escribir el
   ID del lector (se decide en el SERVIDOR: para otros roles la columna se ignora). Devuelve
   `undefined` si la columna no viene o la celda está vacía (= no se toca, nunca borra). */
const COLUMNAS_ID_LECTOR = ['ID Biometrico', 'ID Biométrico', 'IDBiometrico', 'ID_Biometrico', 'id_biometrico', 'external_employee_id']
function idLectorDeFila(row) {
  for (const k of COLUMNAS_ID_LECTOR) {
    const v = row[k]
    if (v !== undefined && v !== null && String(v).trim() !== '') return normalizarIdLector(v)
  }
  return undefined
}

async function bulkUpload({ clientId, fileBuffer, mode, role }) {
  if (!clientId)   throw httpError(400, 'Cliente requerido')
  if (!fileBuffer) throw httpError(400, 'Archivo requerido')
  mode = mode === 'replace' ? 'replace' : 'upsert'
  const escribeIdLector = puedeIdLector(role)

  const rows = await readRows(fileBuffer)
  const results = { created: 0, updated: 0, deactivated: 0, mode, errors: [] }
  if (escribeIdLector) results.ids = 0
  const uploadedNumbers = new Set()

  for (const row of rows) {
    const empNum = String(row['Numero'] || row['NumeroEmpleado'] || row['numero_empleado'] || row['employee_number'] || '').trim()
    if (!empNum) { results.errors.push('Fila sin número de empleado'); continue }
    uploadedNumbers.add(empNum)

    /* Misma regla que el alta individual: antes la carga masiva era la puerta
       ancha y aceptaba cualquier cosa. Se valida DESPUÉS de registrar el número
       en `uploadedNumbers`: una fila inválida no se procesa, pero tampoco
       provoca una baja en modo replace — el archivo sí la mencionaba. */
    if (!EMP_NUMBER_RE.test(empNum)) {
      results.errors.push(`Número inválido "${empNum}": solo letras y números, máximo 16 caracteres`)
      continue
    }

    const name       = String(row['Nombre']       || row['nombre']       || row['name']       || '').trim() || null
    const email      = String(row['Email']        || row['email']        || row['correo']     || '').trim() || null
    const department = String(row['Departamento'] || row['departamento'] || row['department'] || '').trim() || null
    const position   = String(row['Puesto']       || row['puesto']       || row['position']   || '').trim() || null

    // Solo emparejamos con un empleado ACTIVO: si el número solo lo tiene alguien
    // inactivo, NO lo revivimos — se crea persona nueva (el número quedó libre).
    const existing = await repo.findActiveByNumber(empNum, clientId)

    /* ID del lector: se valida ANTES de escribir la fila. Una celda inválida o repetida deja
       a esa fila sin procesar (con su error) y el lote sigue. */
    let idLector
    if (escribeIdLector) {
      try {
        idLector = idLectorDeFila(row)
        if (idLector) await ensureIdLibre(idLector, clientId, existing ? Number(existing.id) : 0)
      } catch (e) {
        results.errors.push(`Empleado ${empNum}: ${mensajeSeguro(e, 'ID biométrico no válido')}`)
        continue
      }
    }

    if (existing) {
      try {
        await repo.updateProfile(existing.id, { name, email, department, position })
        results.updated++
        if (idLector && idLector !== (existing.external_employee_id ?? null)) {
          await repo.setExternalId(existing.id, idLector)
          results.ids++
        }
      } catch (e) { results.errors.push(`Error en empleado ${empNum}: ${mensajeSeguro(e, 'no se pudo guardar')}`) }
    } else {
      try {
        await repo.insert({
          employee_number: empNum, name, email, department, position, client_id: clientId,
          ...(idLector ? { external_employee_id: idLector } : {}),
        })
        results.created++
        if (idLector) results.ids++
      } catch (e) { results.errors.push(`Error en empleado ${empNum}: ${mensajeSeguro(e, 'no se pudo guardar')}`) }
    }
  }

  // Solo en modo replace: dar de baja a los que no estén en el archivo
  if (mode === 'replace') {
    const active = await repo.listActiveIdNumber(clientId)
    for (const emp of active) {
      if (!uploadedNumbers.has(emp.employee_number)) {
        await repo.deactivate(emp.id)
        results.deactivated++
      }
    }
  }

  return results
}

module.exports = {
  puedeIdLector, templateBuffer, listWithServices, list, servicesTemplateBuffer, biometricTemplates,
  getOne, create, update, setBiometric, clearBiometric,
  saveServices, bulkServices, servicesBulkUpload, bulkUpload,
}
