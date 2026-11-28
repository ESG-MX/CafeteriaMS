// Comandas de hospital — reglas de negocio. Ver CLAUDE.md → Módulo de hospitales.
const { mensajeSeguro } = require('../lib/errorSeguro')
const repo = require('../repositories/comandas.repo')
const { profileOf } = require('../lib/comandaProfiles')
const { planDeCargos } = require('../lib/cargos')
const { M, tiene } = require('../lib/modulos')
const { can, F } = require('../lib/permissions')

// Tiempos de comida CON ventana de servicio (deadline, auto_meal, deriva por reloj).
const MEALS = ['desayuno', 'comida', 'cena']

/* 🚨 Fuera de MEALS: no tienen ventana y no pueden derivarse del reloj — con
   `auto_meal`, una capturada a las 11:40 caería en "comida" y facturaría $73 en
   vez de $5. El turno lo ELIGE quien captura. Ver CLAUDE.md → Colaciones. */
const COLACIONES = ['colacion_matutina', 'colacion_vespertina']
const MAX_COLACIONES = 500

/* Servicios por cantidad que no son colación, con su propio servicio de cobro.
   ⏳ PROVISIONAL: al definirse el formato de los tickets del hospital, estos y
   las colaciones deberían unirse en UN registro. */
const CONCEPTOS_BULK = ['Hermanos', 'Hermano Félix', 'Residentes']

// Ventanas por default si la empresa no las ha configurado
const DEFAULT_WINDOWS = {
  desayuno: { start_time: '07:00', lead_minutes: 60 },
  comida:   { start_time: '13:00', lead_minutes: 60 },
  cena:     { start_time: '19:00', lead_minutes: 60 },
}

// ── Helpers de tiempo/fecha (zona horaria de la empresa) ──
const pad = n => String(n).padStart(2, '0')
const fmtMin = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
const hhmmAMin = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m }
// 60 → "1 h" · 90 → "1 h 30 min". null si no hay margen, para omitir el paréntesis.
const fmtLead = (m) => {
  const min = Math.max(0, Math.round(+m || 0))
  if (!min) return null
  const h = Math.floor(min / 60), rest = min % 60
  if (!h) return `${rest} min`
  return rest ? `${h} h ${rest} min` : `${h} h`
}
const { minutesNow, todayInTz, tomorrowInTz, isValidDate, minBirthDate, MAX_AGE }
  = require('../lib/dates')

/* ⚠️ `mssql` entrega las columnas DATE como objetos Date: String(d).slice(0,10)
   daría "Sat Jul 25". Variante propia de `lib/dates`: aquí un valor vacío debe
   dar null, no cadena vacía. */
const toYmd = (v) => {
  if (!v) return null
  if (v instanceof Date)
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
  return isValidDate(String(v)) ? String(v) : String(v).slice(0, 10)
}

// Error con código HTTP para que el route lo traduzca directo
const httpError = (status, message) => Object.assign(new Error(message), { status })

// Ventanas de la empresa mezcladas con los defaults (+ minuto límite de captura)
async function computeWindows(clientId) {
  const rows = await repo.getMealWindowRows(clientId)
  const map = {}
  for (const m of MEALS) {
    const row = rows.find(r => r.meal === m)
    map[m] = row
      ? { start_time: row.start_time, lead_minutes: row.lead_minutes }
      : { ...DEFAULT_WINDOWS[m] }
    const [sh, sm] = map[m].start_time.split(':').map(Number)
    map[m].deadline = sh * 60 + sm - map[m].lead_minutes   // start - lead
  }
  return map
}

/* Lo que todavía se puede capturar, en orden cronológico. Ordena por hora de
   CIERRE, no por el orden nominal de MEALS: un admin puede configurar la cena
   antes que la comida. Pura: recibe las ventanas ya calculadas. */
function upcomingMeals(win, tzOffset) {
  const porCierre = MEALS
    .map(meal => ({ meal, deadline: win[meal].deadline }))
    .sort((a, b) => a.deadline - b.deadline)
  const now = minutesNow(tzOffset)
  const hoy = porCierre.filter(w => now <= w.deadline)
  const slot = (w, fecha) => ({
    meal: w.meal, service_date: fecha, deadline_label: fmtMin(w.deadline),
  })
  return [
    ...hoy.map(w => slot(w, todayInTz(tzOffset))),
    ...porCierre.map(w => slot(w, tomorrowInTz(tzOffset))),
  ]
}

// Lo que se capturaría AHORA MISMO: el primero de la lista de arriba.
function pickMeal(win, tzOffset) {
  const proximos = upcomingMeals(win, tzOffset)
  const actual = proximos[0]
  return { ...actual, rollover: actual.service_date !== todayInTz(tzOffset) }
}

// Vista de ventanas para el cliente (con etiqueta legible y si está abierta).
// Incluye `current`: lo que se capturaría en este momento, para que la pantalla
// lo muestre sin tener que replicar la regla del reloj.
async function getWindowsView(clientId) {
  const client = await repo.getClientTimezone(clientId)
  const win = await computeWindows(clientId)
  const now = minutesNow(client?.timezone_offset)
  for (const m of MEALS) {
    win[m].deadline_label = fmtMin(win[m].deadline)
    // Margen ya formateado: el front lo pinta tal cual (no duplica el formateo)
    win[m].lead_label = fmtLead(win[m].lead_minutes)
    win[m].is_open = now <= win[m].deadline
  }
  win.current = pickMeal(win, client?.timezone_offset)
  // Servicios a los que el capturista puede adelantarse (el primero es `current`).
  win.upcoming = upcomingMeals(win, client?.timezone_offset)
  return win
}

// Guarda las ventanas de servicio de la empresa (admin).
// Devuelve lo que REALMENTE se guardó (los valores inválidos se saltan), para que
// el route pueda registrarlo en la bitácora.
async function saveWindows(clientId, windows = {}) {
  const guardadas = []
  for (const meal of MEALS) {
    const w = windows[meal]
    if (!w) continue
    const start = String(w.start_time || '').trim()
    if (!/^\d{2}:\d{2}$/.test(start)) continue
    const lead = Number.isFinite(+w.lead_minutes) ? Math.max(0, +w.lead_minutes) : 60
    await repo.upsertMealWindow(clientId, meal, start, lead)
    guardadas.push({ meal, start_time: start, lead_minutes: lead, deadline_label: fmtMin(hhmmAMin(start) - lead) })
  }
  return guardadas
}

/* Servicio y fecha de una comanda, según `clients.auto_meal` (bandera de UNIDAD,
   no del formato): 1 → los asigna el reloj y el body se ignora; 0 → los elige el
   capturista y se valida la ventana. Ver CLAUDE.md → auto_meal.
   Con `esVale` se salta el horario (la excepción la abre el papel, no el rol).
   La usan `createComanda` y la captura por piso, que la resuelve UNA vez para
   todo el lote: así las líneas no pueden caer en servicios distintos si el
   reloj cruza una ventana a mitad del guardado. */
async function resolverServicioYFecha(user, client, body, esVale = false) {
  const { service_date } = body
  let meal, svcDate
  if (esVale) {
    meal = body.meal
    if (!MEALS.includes(meal)) throw httpError(400, 'Servicio no válido')
    const today = todayInTz(client.timezone_offset)
    svcDate = isValidDate(service_date) ? service_date : today
    if (svcDate < today) throw httpError(400, 'No se puede capturar para una fecha pasada')
  } else if (client.auto_meal) {
    /* El reloj asigna por default, pero el capturista puede ADELANTARSE.
       🚨 Solo hacia adelante: `body.meal` toma la PRÓXIMA ocurrencia, nunca una
       pasada — así ninguna comanda cae en ventana cerrada. La FECHA siempre se
       deriva, nunca se acepta del body. */
    const proximos = upcomingMeals(await computeWindows(client.id), client.timezone_offset)
    const elegido = MEALS.includes(body.meal) && proximos.find(o => o.meal === body.meal)
    ;({ meal, service_date: svcDate } = elegido || proximos[0])
  } else {
    meal = body.meal
    if (!MEALS.includes(meal)) throw httpError(400, 'Servicio no válido')

    // Fecha de servicio: hoy o futuro (capturar en la noche para el día siguiente); no el pasado
    const today = todayInTz(client.timezone_offset)
    svcDate = isValidDate(service_date) ? service_date : today
    if (svcDate < today) throw httpError(400, 'No se puede capturar para una fecha pasada')

    // Límite de captura — solo si la comanda es para HOY. super_admin hace override.
    // El margen sale de `lead_minutes` de la unidad (60 es solo el default): el mensaje
    // se arma con el valor real para no contradecir lo configurado.
    if (user.role !== 'super_admin' && svcDate === today) {
      const win = (await computeWindows(client.id))[meal]
      if (minutesNow(client.timezone_offset) > win.deadline) {
        const lead = fmtLead(win.lead_minutes)
        throw httpError(400, `La captura de ${meal} de hoy cerró a las ${fmtMin(win.deadline)}${lead ? ` (${lead} antes del servicio)` : ''}.`)
      }
    }
  }
  return { meal, svcDate }
}

/* `opts.confirmed` la marca como REVISADA (quién y cuándo). ⚠️ La captura a
   mano NO nace confirmada: el sello distingue lo que pasó por revisión. */
async function createComanda(user, body, opts = {}) {
  const { bed_number, diet_id, comments, patient_id,
          consistency, double_portion, double_tray } = body
  let { patient_name, birth_date, department } = body

  if (!diet_id) throw httpError(400, 'Dieta requerida')

  const client = await repo.getClient(body.client_id)
  if (!client) throw httpError(404, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Esta empresa no es de tipo hospital')

  /* 🚨 Con `patient_id` la identidad sale de la BASE, no del body: no se puede
     registrar a nombre de quien no está internado. */
  let patientId = null
  if (patient_id) {
    const p = await repo.getPatient(client.id, patient_id)
    if (!p) throw httpError(400, 'El paciente no existe en esta unidad')
    if (!p.active) throw httpError(400, `${p.name} está dado de baja del censo`)
    patientId = p.id
    patient_name = p.name
    birth_date   = toYmd(p.birth_date)
    department   = p.department
  }

  const profile = profileOf(client.comanda_mode)
  const detailed = client.comanda_mode === 'detailed'
  const bed = String(bed_number ?? '').trim()

  // Obligatorios según el perfil de la unidad (ver server/lib/comandaProfiles.js)
  const required = new Set(profile.required)
  const values = { bed, patient_name, department, consistency }
  const labels = { bed: 'Número de cama', patient_name: 'Nombre del paciente',
                   department: 'Área / departamento', consistency: 'Consistencia' }
  for (const key of required) {
    if (key === 'birth_date') {
      if (!isValidDate(birth_date)) throw httpError(400, 'Fecha de nacimiento requerida')
      if (birth_date > todayInTz(client.timezone_offset)) throw httpError(400, 'La fecha de nacimiento no puede ser futura')
      if (birth_date < minBirthDate(client.timezone_offset)) throw httpError(400, `La edad no puede superar los ${MAX_AGE} años`)
    } else if (!String(values[key] ?? '').trim()) {
      throw httpError(400, `${labels[key] || key} requerido`)
    }
  }
  // Si mandan cama, validar formato (aplica a cualquier perfil)
  if (bed && !/^[a-zA-Z0-9\- ]{1,10}$/.test(bed))
    throw httpError(400, 'Número de cama inválido: solo números y letras (máx. 10)')

  /* 🚨 El VALE es la ÚNICA puerta de excepción al horario: la abre el papel
     firmado, no el rol. */
  const vale = String(body.vale_authorized_by ?? '').trim()
  if (vale && vale.length > 255) throw httpError(400, 'El nombre de quien autoriza es demasiado largo')
  /* 🔒 "La abre el papel, no el rol" — pero el servidor solo veía el CAMPO: cualquier
     rol que pudiera capturar comandas (el capturista, el admin de la unidad) mandaba
     `vale_authorized_by` y saltaba la ventana y el reloj de auto_meal, y la comanda
     quedaba marcada como Vale. El vale lo registra quien tiene el permiso de vales. */
  if (vale && !can(user, F.VALES))
    throw httpError(403, 'Solo quien registra vales (ADC o el operador) puede abrir la excepción de horario')

  const { meal, svcDate } = await resolverServicioYFecha(user, client, body, Boolean(vale))

  const diet = await repo.findDiet(diet_id, client.id)
  if (!diet) throw httpError(400, 'Dieta no válida')

  // Campos detallados (solo se guardan; en modo simple quedan nulos)
  const pName = detailed ? (String(patient_name).trim() || null) : null
  const bDate = detailed && isValidDate(birth_date) ? birth_date : null
  const dept  = detailed ? ((department || '').trim() || null) : null
  const cons  = detailed ? ((consistency || '').trim() || null) : null
  const dPort = detailed ? ((Array.isArray(double_portion) ? double_portion.join(',') : (double_portion || '')).trim() || null) : null
  const dTray = detailed && (double_tray === true || double_tray === 1 || double_tray === '1') ? 1 : 0
  const cmts  = (comments || '').trim() || null

  const r = await repo.insertComanda({
    client_id: client.id, client_name: client.name, bed_number: bed || null,
    diet_id: diet.id, diet_name: diet.name, meal, comments: cmts, service_date: svcDate,
    created_by: user.id, created_by_name: user.username,
    patient_id: patientId,
    patient_name: pName, birth_date: bDate, department: dept, consistency: cons,
    double_portion: dPort, double_tray: dTray,
    confirmed_by: opts.confirmed ? user.id : null,
    confirmed_by_name: opts.confirmed ? user.username : null,
    vale_authorized_by: vale || null,
  })

  return {
    id: r.lastID, client_id: client.id, bed_number: bed || null,
    diet_name: diet.name, meal, comments: cmts,
    status: 'pendiente', service_date: svcDate,
    created_by_name: user.username, created_at: new Date().toISOString(),
    patient_name: pName, birth_date: bDate, department: dept, consistency: cons,
    double_portion: dPort, double_tray: dTray,
  }
}

/* QUÉ se cobra lo decide `planDeCargos` (lib/cargos.js, puro); aquí solo se le
   pone precio contra el catálogo. Un servicio que ya no esté se descarta y el
   ADC lo corrige. Es un DEFAULT editable desde Cocina. */
async function cargosAutomaticos(client, comanda) {
  const cargos = []
  for (const { nombre, qty } of planDeCargos(client, comanda)) {
    const svc = await repo.findClientService(client.id, nombre)
    if (svc) cargos.push({ service_name: svc.name, service_price: svc.price, qty })
  }
  return cargos
}

/* Una fila por (área, turno): cantidad, sin paciente y sin dieta — así llega el
   papel firmado por enfermería. */
async function createColacion(user, body) {
  const clientId = body.client_id
  const client = await repo.getClient(clientId)
  if (!client) throw httpError(400, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Las colaciones son de unidades hospital')

  const meal = String(body.meal ?? '')
  if (!COLACIONES.includes(meal)) throw httpError(400, 'Turno de colación no válido (matutina o vespertina)')

  const qty = Number(body.qty)
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_COLACIONES)
    throw httpError(400, `La cantidad debe ser un número entre 1 y ${MAX_COLACIONES}`)

  const area = String(body.department ?? '').trim()
  if (!area) throw httpError(400, 'El área es requerida')

  /* Sin validación de ventana: no la tienen. Solo se impide el pasado, igual
     que en el resto — una colación se pide para hoy o para adelante. */
  const today = todayInTz(client.timezone_offset)
  const svcDate = isValidDate(body.service_date) ? body.service_date : today
  if (svcDate < today) throw httpError(400, 'No se puede capturar para una fecha pasada')

  const c = await repo.insertComanda({
    client_id: clientId, client_name: client.name,
    bed_number: null, diet_id: null, diet_name: null,
    meal, service_date: svcDate, bulk_qty: qty,
    department: area,
    // La hora que venga escrita en el papel; el formato a veces no la trae.
    comments: String(body.comments ?? '').trim() || null,
    created_by: user.id, created_by_name: user.username,
    patient_name: null, birth_date: null, consistency: null,
    // ⚠️ `double_tray` es INT NOT NULL DEFAULT 0: con null el INSERT falla.
    // Una colación no tiene doble charola, así que va en 0, no en NULL.
    double_portion: null, double_tray: 0,
  })
  const comanda = { id: c.lastID, client_id: clientId, meal, service_date: svcDate, department: area, bulk_qty: qty }

  /* El cargo va con qty = la cantidad: 16 colaciones × $5. Si falla, la
     colación NO se pierde — queda sin servicio asignar y el ADC lo corrige. */
  try {
    const nombre = client.charge_colacion_service
    if (nombre) {
      const svc = await repo.findClientService(clientId, nombre)
      if (svc) {
        await repo.addCharge(comanda.id, svc.name, Number(svc.price) || 0, qty)
        comanda.charges = [{ service_name: svc.name, service_price: Number(svc.price) || 0, qty }]
      }
    }
  } catch { /* sin servicio asignar es un estado válido */ }

  return comanda
}

/* Misma mecánica que una colación, pero con TURNO normal: se sirven en
   desayuno/comida/cena. */
async function createServicioBulk(user, body) {
  const clientId = body.client_id
  const client = await repo.getClient(clientId)
  if (!client) throw httpError(400, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Es de unidades hospital')

  const concepto = String(body.concept ?? '').trim()
  if (!CONCEPTOS_BULK.includes(concepto)) throw httpError(400, 'Concepto no válido')

  const meal = String(body.meal ?? '')
  if (!MEALS.includes(meal)) throw httpError(400, 'Servicio no válido')

  const qty = Number(body.qty)
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_COLACIONES)
    throw httpError(400, `La cantidad debe ser un número entre 1 y ${MAX_COLACIONES}`)

  /* 🔑 SIN área: no están internados en un piso. Por eso quedan fuera del
     conteo de charolas de la recepción, que va por (área, turno, día). */
  const area = String(body.department ?? '').trim() || null

  // Sin validación de ventana, igual que las colaciones: llegan en papel.
  const today = todayInTz(client.timezone_offset)
  const svcDate = isValidDate(body.service_date) ? body.service_date : today
  if (svcDate < today) throw httpError(400, 'No se puede capturar para una fecha pasada')

  const c = await repo.insertComanda({
    client_id: clientId, client_name: client.name,
    bed_number: null, diet_id: null, diet_name: null,
    meal, service_date: svcDate, bulk_qty: qty, bulk_concept: concepto,
    department: area,
    comments: String(body.comments ?? '').trim() || null,
    created_by: user.id, created_by_name: user.username,
    patient_name: null, birth_date: null, consistency: null,
    double_portion: null, double_tray: 0,
  })
  const comanda = { id: c.lastID, client_id: clientId, meal, service_date: svcDate,
                    department: area, bulk_qty: qty, bulk_concept: concepto }

  /* Ningún precio en el código: el servicio sale del mapa por concepto. Si
     falla, la fila NO se pierde — queda sin asignar y el ADC lo corrige. */
  try {
    let mapa = {}
    try { mapa = JSON.parse(client.charge_bulk_map || '{}') || {} } catch { mapa = {} }
    const nombre = mapa[concepto]
    if (nombre) {
      const svc = await repo.findClientService(clientId, nombre)
      if (svc) {
        await repo.addCharge(comanda.id, svc.name, Number(svc.price) || 0, qty)
        comanda.charges = [{ service_name: svc.name, service_price: Number(svc.price) || 0, qty }]
      }
    }
  } catch { /* sin servicio asignar es un estado válido */ }

  return comanda
}

/* Confirma en lote las propuestas del censo. Una fila mala NO tumba el resto, y
   cada una pasa por createComanda: hereda todas sus reglas. */
async function confirmComandas(user, clientId, rows) {
  if (!Array.isArray(rows) || !rows.length) throw httpError(400, 'Nada que confirmar')

  const client = await repo.getClient(clientId)
  const res = { created: 0, errors: [], comandas: [] }
  for (const row of rows) {
    try {
      const c = await createComanda(user, { ...row, client_id: clientId }, { confirmed: true })
      /* 🚨 Si el cargo falla la comanda YA existe: facturar de menos se corrige,
         perder la comanda deja a un paciente sin comer. */
      try {
        const cargos = await cargosAutomaticos(client, c)
        for (const g of cargos) await repo.addCharge(c.id, g.service_name, g.service_price, g.qty)
        if (cargos.length) c.charges = cargos
      } catch { /* queda sin servicio asignar, que es un estado válido */ }
      res.comandas.push(c)
      res.created++
    } catch (e) {
      res.errors.push({ patient_id: row.patient_id ?? null, name: row.patient_name || '', error: mensajeSeguro(e, 'No se pudo registrar') })
    }
  }
  return res
}

/* ── Captura POR PISO (formato simple) ─────────────────────────────────────
   Un registro = un piso + N dietas, cada una con su comentario. Cada línea es
   UNA charola y UNA comanda (un ticket/etiqueta, una tarjeta en Cocina, un cargo).
   El piso se guarda en `bed_number` (NVARCHAR(50)): en formato simple la cama ya
   no se captura. Una comanda con paciente sigue siendo de formato detallado.
   🔑 Todo se valida ANTES de insertar: una línea mala no deja el lote a medias.
   No hay transacciones en esta capa, así que solo un fallo de base en pleno
   guardado puede dejar líneas parciales (se avisa cuántas, y se mandan a Cocina).
   Ver CLAUDE.md → Captura por piso. */
const MAX_LINEAS_PISO = 60
const MAX_COMENTARIO  = 200
const PISO_VALIDO = /^[\p{L}\p{N} .,\-\/]{1,50}$/u

/* Validación de un PISO y de una LÍNEA de dieta, compartidas con los vales por piso
   (`vales.service.js`): una sola definición de qué es un piso válido. Lanzan el
   mismo 400 que la captura por piso, así que su comportamiento no cambia. */
function validarPiso(valor) {
  const floor = String(valor ?? '').trim().replace(/\s+/g, ' ')
  if (!floor) throw httpError(400, 'Número de piso requerido')
  if (!PISO_VALIDO.test(floor) || !/[\p{L}\p{N}]/u.test(floor))
    throw httpError(400, 'Piso inválido: letras, números, espacios, guion, punto, coma y diagonal (máx. 50)')
  return floor
}

function validarLineaDieta(l, i) {
  const dietId = Number(l?.diet_id)
  if (!Number.isInteger(dietId) || dietId < 1) throw httpError(400, `Línea ${i + 1}: dieta requerida`)
  const cmt = String(l?.comments ?? '').trim()
  if (cmt.length > MAX_COMENTARIO)
    throw httpError(400, `Línea ${i + 1}: el comentario no puede pasar de ${MAX_COMENTARIO} caracteres`)
  return { diet_id: dietId, comments: cmt || null }
}

async function createFloorComandas(user, body) {
  const client = await repo.getClient(body.client_id)
  if (!client) throw httpError(404, 'Empresa no encontrada')
  if (!tiene(client.type, M.HOSPITAL)) throw httpError(400, 'Esta empresa no es de tipo hospital')
  if (client.comanda_mode === 'detailed' || client.uses_census)
    throw httpError(400, 'La captura por piso es del formato simple, sin censo')

  const floor = validarPiso(body.floor)

  const lineas = Array.isArray(body.lines) ? body.lines : []
  if (!lineas.length) throw httpError(400, 'Agrega al menos una dieta')
  if (lineas.length > MAX_LINEAS_PISO) throw httpError(400, `Máximo ${MAX_LINEAS_PISO} dietas por registro`)

  const limpias = lineas.map(validarLineaDieta)

  // Servicio, fecha y ventana: UNA vez para todo el lote.
  const { meal, svcDate } = await resolverServicioYFecha(user, client, body)

  // Cada dieta distinta se consulta una sola vez (no una por línea).
  const dietas = new Map()
  for (const id of new Set(limpias.map(l => l.diet_id))) {
    const d = await repo.findDiet(id, client.id)
    if (!d) throw httpError(400, `Línea ${limpias.findIndex(l => l.diet_id === id) + 1}: dieta no válida`)
    dietas.set(id, d)
  }

  /* Cargo automático (`clients.auto_charge`): todas las líneas valen lo mismo,
     así que el plan y el precio se resuelven una vez. Si falla, las comandas se
     registran igual y el ADC corrige el cargo — facturar de menos se corrige. */
  let cargos = []
  try { cargos = await cargosAutomaticos(client, {}) } catch { cargos = [] }

  const creadas = []
  try {
    for (const l of limpias) {
      const diet = dietas.get(l.diet_id)
      const r = await repo.insertComanda({
        client_id: client.id, client_name: client.name, bed_number: floor,
        diet_id: diet.id, diet_name: diet.name, meal, comments: l.comments, service_date: svcDate,
        created_by: user.id, created_by_name: user.username,
        patient_id: null, patient_name: null, birth_date: null, department: null, consistency: null,
        double_portion: null, double_tray: 0,
        confirmed_by: null, confirmed_by_name: null, vale_authorized_by: null,
      })
      const c = {
        id: r.lastID, client_id: client.id, bed_number: floor,
        diet_name: diet.name, meal, comments: l.comments,
        status: 'pendiente', service_date: svcDate,
        created_by_name: user.username, created_at: new Date().toISOString(),
        patient_name: null, birth_date: null, department: null, consistency: null,
        double_portion: null, double_tray: 0,
      }
      try {
        for (const g of cargos) await repo.addCharge(c.id, g.service_name, g.service_price, g.qty)
        if (cargos.length) c.charges = cargos.map(g => ({ ...g }))
      } catch { /* queda sin servicio asignar, que es un estado válido */ }
      creadas.push(c)
    }
  } catch (e) {
    throw Object.assign(
      httpError(500, `Se registraron ${creadas.length} de ${limpias.length} dietas del piso antes de un fallo. Revisa Cocina antes de reintentar.`),
      { comandas: creadas })
  }

  return { floor, meal, service_date: svcDate, created: creadas.length, comandas: creadas }
}

// Lista de comandas de una fecha (default hoy), con sus cargos de facturación.
// Los cargos se piden en UNA consulta para todas (no N+1) y se reparten aquí.
async function listComandas(clientId, date, { sinForaneos = false } = {}) {
  /* ⚠️ El "hoy" por defecto se resuelve aquí, no con GETDATE() en el SQL: en UTC
     el día cambia a las 18:00 locales y Cocina mostraría las comandas de mañana
     en plena cena. */
  let dia = isValidDate(date) ? date : null
  if (!dia) {
    const client = await repo.getClientTimezone(clientId)
    dia = todayInTz(client?.timezone_offset)
  }
  // Sin la opción, la llamada al repositorio es la de siempre (Comandas, Dashboard y Vales no cambian).
  return conCargos(clientId, sinForaneos
    ? await repo.listComandas(clientId, dia, { sinForaneos: true })
    : await repo.listComandas(clientId, dia))
}

// Adjunta `charges[]` a una lista de comandas con UNA sola consulta (no N+1).
async function conCargos(clientId, comandas) {
  if (!comandas.length) return comandas
  const cargos = await repo.listChargesFor(clientId, comandas.map(c => c.id))
  const porComanda = new Map()
  for (const c of cargos) {
    if (!porComanda.has(c.comanda_id)) porComanda.set(c.comanda_id, [])
    porComanda.get(c.comanda_id).push({
      service_name: c.service_name, service_price: c.service_price, qty: c.qty,
    })
  }
  return comandas.map(c => ({ ...c, charges: porComanda.get(c.id) || [] }))
}

const SOURCES = ['censo', 'manual', 'vale']
const TIPOS_HISTORIAL = ['sin_foraneos', 'foraneos']   // «sin_foraneos» (Hospital en pantalla) = todo menos los vales de foráneos

/* Historial de comandas: rango + filtros, paginado. Sin rango = mes en curso.
   ⚠️ Consulta OPERATIVA: no devuelve cargos ni importes (eso son los reportes).
   Ver CLAUDE.md → Historial de comandas. */
async function listHistory(clientId, f = {}) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  const client = await repo.getClientTimezone(clientId)
  const hoy  = todayInTz(client?.timezone_offset)
  const to   = isValidDate(f.to)   ? f.to   : hoy
  const from = isValidDate(f.from) ? f.from : `${to.slice(0, 7)}-01`
  if (from > to) throw httpError(400, 'La fecha inicial no puede ser mayor que la final')

  const size = repo.HISTORY_PAGE_SIZE
  const filtros = {
    clientId, from, to,
    meal:   MEALS.includes(f.meal) ? f.meal : null,
    source: SOURCES.includes(f.source) ? f.source : null,
    tipo:   TIPOS_HISTORIAL.includes(f.tipo) ? f.tipo : null,
    q:      String(f.q ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) || null,
  }

  const total = Number((await repo.historyCount(filtros))?.total) || 0
  const pages = Math.max(1, Math.ceil(total / size))
  // Se acota a lo que existe: la página 9 de 3 saldría vacía y parecería sin datos.
  const page  = Math.min(Math.max(1, Math.trunc(Number(f.page)) || 1), pages)

  return {
    from, to, page, pages, total, pageSize: size,
    rows: await repo.historyRows(filtros, (page - 1) * size),
  }
}

// Marca etiquetas como impresas (para no reimprimirlas automáticamente)
async function markPrinted(clientId, ids) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger)
  if (!list.length) return { ok: true, marked: 0 }
  await repo.markPrinted(clientId, list)
  return { ok: true, marked: list.length }
}

// Asigna/edita el servicio de facturación de una comanda (editable desde Cocina).
// Devuelve también el valor ANTERIOR: este campo alimenta el reporte de
// Facturación y el UPDATE lo pisa, así que sin esto no habría con qué reconstruir
// un total objetado. `previous` viene null si la comanda no existe en la empresa.
async function setService(clientId, id, body) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  if (!(await repo.comandaExists(clientId, id)))
    return { ok: true, charges: [], previous: null }   // el route no audita

  const antes = await repo.listCharges(clientId, id)

  /* Se reemplaza el juego COMPLETO de cargos, no se acumula: la pantalla manda
     cómo debe quedar la comanda. Si llega vacío, se queda sin servicio (que es
     como se "quita" un cargo mal asignado). */
  const limpios = (Array.isArray(body.charges) ? body.charges : [])
    .map(c => ({
      service_name: String(c.service_name || '').trim(),
      service_price: Number(c.service_price) || 0,
      qty: Math.max(1, Math.round(Number(c.qty) || 1)),
    }))
    .filter(c => c.service_name)

  if (limpios.length > 20) throw httpError(400, 'Demasiados cargos en una comanda')

  await repo.clearCharges(clientId, id)
  for (const c of limpios) await repo.addCharge(id, c.service_name, c.service_price, c.qty)

  return { ok: true, charges: limpios, previous: antes }
}

module.exports = {
  getWindowsView, saveWindows, createComanda, createColacion, createServicioBulk,
  confirmComandas, createFloorComandas, listComandas, listHistory, markPrinted, setService,
  COLACIONES, MAX_COLACIONES, CONCEPTOS_BULK, MAX_LINEAS_PISO, MAX_COMENTARIO, PISO_VALIDO,
  // los vales por piso reutilizan estas dos validaciones (vales.service.js)
  validarPiso, validarLineaDieta,
  // se exportan por si el reporte u otros módulos los necesitan
  isValidDate, MEALS,
  // patients.service las usa para saber qué comidas alcanza una baja con hora
  computeWindows,
}
