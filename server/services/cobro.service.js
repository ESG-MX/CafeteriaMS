/* Cobro del comedor. Ver CLAUDE.md → Lógica central de cobro.
   ⚠️ Contrato distinto al resto: un rechazo NO es un error. Se devuelve
   { status:'rejected', reason } con HTTP 200; solo lo que impide evaluar el
   cobro se lanza como httpError. */
const repo = require('../repositories/cobro.repo')
const { normalizarDispositivo, paraPantalla } = require('../lib/dispositivos')
const { F, can } = require('../lib/permissions')
const { todayInTz, weekStartInTz, TZ_DEFAULT } = require('../lib/dates')
const { claveDe } = require('../lib/idempotencia')
const { momentoDeCaptura } = require('../lib/capturaOffline')

/* Hasta dónde se le cree al reloj del kiosco. Atrás, para que una cola atorada
   no inserte dentro de un mes ya facturado; adelante, solo el desfase normal.
   Fuera de la ventana el cobro no se pierde: cae en "ahora". */
const VENTANA_CAPTURA = { atrasDias: 7, adelanteMin: 5 }

const httpError = (status, message) => Object.assign(new Error(message), { status })
const rechazo = (reason) => ({ status: 'rejected', reason })

/* 🚨 El MISMO texto que usa el kiosco sin red (client/src/utils/copiaLocal.js).
   Quien está en la fila no tiene por qué notar si hubo enlace, y quien revisa
   después no debería traducir dos vocabularios. Hay prueba de cableado. */
const SIN_CORRESPONDENCIA_FACIAL = 'Persona reconocida por el lector, sin empleado asignado en CafeteriaMS'

// Resuelve el empleado según el método usado, restringido a la empresa del scanner
async function resolveEmployee(method, identifier, clientId) {
  switch (method) {
    case 'employee_number': {
      const emp = await repo.findByNumber(identifier, clientId)
      if (!emp) return { error: 'Número de empleado no encontrado en esta empresa' }
      return { employee: emp, identifier }
    }
    case 'biometric': {
      // identifier = employee.id (resuelto por comparación FMD en el scanner)
      const emp = await repo.findById(identifier, clientId)
      if (!emp) return { error: 'Empleado no encontrado o sin acceso a esta empresa' }
      if (!emp.biometric_template) return { error: 'Empleado sin huella registrada' }
      return { employee: emp, identifier: `bio:${emp.id}` }
    }
    /* 🚨 TERMINAL EXTERNA: `identifier` es el consecutivo QUE ASIGNA EL APARATO,
       no el número de empleado. Se traduce por `external_employee_id` y NADA MÁS.
       ⛔ Nunca agregar un respaldo por número: el 5 del lector puede ser el
       número de empleado de otra persona (el campo es libre en CafeteriaMS), y ese
       respaldo no fallaría — le cobraría a ella. Hay prueba de esto.
       ⚠️ Vale igual si el aparato identifica por rostro o por huella: el cotejo
       ya lo hizo él, y CafeteriaMS solo traduce la llave que entrega. */
    case 'external_device': {
      const emp = await repo.findByFacialId(identifier, clientId)
      /* Mensaje propio: la persona SÍ existe en CafeteriaMS y SÍ está enrolada en el
         lector; lo que falta es que alguien las una. "Número no encontrado"
         mandaría a revisar el padrón, que está bien. */
      if (!emp) return { error: SIN_CORRESPONDENCIA_FACIAL }
      return { employee: emp, identifier: `face:${identifier}` }
    }
    default:
      return { error: 'Método de cobro no válido' }
  }
}

/* 🚨 La regla de acceso, en un solo lugar: la usan el cobro en línea y la copia
   local del kiosco. Escrita dos veces, divergirían en silencio.
   Sin fila = PERMISO por default; `requires_access` lo invierte para ese
   servicio. Ver CLAUDE.md → client_services.requires_access. */
const esPropio    = (enabled) => enabled === 1        // fila explícita a su nombre
const esBloqueado = (enabled) => enabled === 0
const esAbierto   = (enabled, requiereAlta) => enabled == null && requiereAlta !== 1

/* 🚨 Con varios servicios en la misma franja gana el que la persona PUEDA usar.
   Sin esto la elección la hacía el plan de SQL Server (caso Sores, Demo Company A). */
function elegirServicio(candidatos) {
  const lista = Array.isArray(candidatos) ? candidatos : []
  if (!lista.length) return null
  const propio = lista.find(c => esPropio(c.enabled))
  if (propio) return propio
  const abierto = lista.find(c => esAbierto(c.enabled, c.requires_access))
  if (abierto) return abierto
  /* Ninguno le aplica: se devuelve el primero a propósito, para que el rechazo
     lo dé la regla de acceso y no un "fuera de horario" que manda a revisar el
     lugar equivocado. */
  return lista[0]
}

/* ⚠️ `base` es el momento del COBRO, no el de la petición: uno encolado a las
   13:00 que sube a las 20:00 es Comida, no Cena. */
async function serviceNow(employee, tzOffset, base) {
  const now = new Date(base + tzOffset * 60 * 60 * 1000)
  const timeStr = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`
  return elegirServicio(
    await repo.serviceBySchedule(employee.client_id, now.getUTCDay(), timeStr, employee.id))
}

/* ⚠️ La firma ES el contrato del endpoint: nunca `req.body` entero, o un campo
   nuevo entra sin que la firma cambie y no lo delata ninguna prueba.

   🚨 `diferido` lo declara la RUTA (`/cobro/sync`), no el cuerpo: una bandera
   se enciende por accidente y traía dos capacidades peligrosas —fechar hacia
   atrás y saltarse el límite—. No es un límite de seguridad; ver CLAUDE.md. */
async function scan({ identifier, method = 'employee_number', service_type_id, client_id,
                      client_request_id, captured_at } = {}, { diferido = false } = {}) {
  if (!identifier) throw httpError(400, 'Identificador requerido')
  if (!method)     throw httpError(400, 'Método requerido')
  if (!client_id)  throw httpError(400, 'Empresa requerida')

  /* 🚨 Antes de cualquier regla: reevaluar un cobro que ya ocurrió puede dar
     otro resultado y anunciar un rechazo de algo que sí se cobró. */
  const requestId = claveDe(client_request_id)
  if (diferido && !requestId)
    throw httpError(400, 'Un cobro diferido requiere clave de idempotencia')
  if (requestId) {
    const ya = await repo.findByRequestId(client_id, requestId)
    if (ya) return {
      status: 'approved',
      purchase_id: ya.id,
      employee_name: ya.employee_name,
      employee_number: ya.employee_number,
      service_name: ya.service_name,
      price: ya.price,
      client_id: ya.client_id,
      method,
      timestamp: new Date(ya.created_at).toISOString(),
      duplicada: true,
      ...(ya.over_limit === 1 ? { excedente: true } : {}),
    }
  }

  // 1. Resolver empleado — solo dentro de la empresa del scanner
  /* `resolveEmployee` sigue devolviendo su `identifier` normalizado (`bio:7`,
     `face:5`), pero ya no se consume: `rfid_code` va en NULL. Se conserva ahí
     porque es lo que habría que volver a enganchar si el rastro se reactiva. */
  const { employee, error: empError } =
    await resolveEmployee(method, identifier, client_id)
  if (empError) return rechazo(empError)
  if (!employee || !employee.active) return rechazo('Empleado inactivo')

  // 2. El método tiene que estar habilitado para la empresa del empleado
  const methodRow = await repo.scanMethod(employee.client_id, method)
  if (!methodRow || !methodRow.enabled)
    return rechazo(`El método "${method}" no está habilitado para esta empresa`)

  // Zona de la UNIDAD: la usan el horario y los dos límites.
  const tzRow = await repo.timezoneOf(client_id)
  const tzOffset = tzRow?.timezone_offset ?? TZ_DEFAULT

  /* 🚨 De aquí en adelante "ahora" es CUÁNDO SE COBRÓ: de ese instante dependen
     el servicio del horario, el día del límite diario y la semana del semanal.
     En el cobro en vivo `captured_at` ni se mira. */
  const capturadoEn = diferido ? momentoDeCaptura(captured_at, VENTANA_CAPTURA) : null
  if (diferido && captured_at && !capturadoEn)
    console.warn(`⚠️  Cobro con captura fuera de ventana (${captured_at}): se registra con la fecha de hoy`)
  const momento = capturadoEn ? capturadoEn.getTime() : Date.now()

  // 3. Determinar servicio (el explícito manda; si no, el del horario)
  let serviceId = service_type_id
  if (!serviceId) {
    const available = await serviceNow(employee, tzOffset, momento)
    if (!available) return rechazo('No hay servicio disponible en este horario')
    serviceId = available.service_type_id
  }

  const service = await repo.getService(serviceId)
  if (!service) return rechazo('Servicio no válido')

  const contratado = await repo.contractedService(employee.client_id, serviceId)
  if (!contratado) return rechazo('La empresa no tiene este servicio contratado')

  // 4. Anti-duplicado (60 segundos) — alrededor de cuándo se COBRÓ, no de cuándo subió
  if (await repo.recentPurchase(employee.id, serviceId, capturadoEn))
    return rechazo('Compra duplicada (espera 60 segundos)')

  // 5. Acceso individual (ver la regla arriba)
  const access = await repo.serviceAccess(employee.id, serviceId)
  if (esBloqueado(access?.enabled) || (!access && contratado.requires_access === 1))
    return rechazo('Servicio no autorizado para este empleado')

  const dailyLimit  = access?.daily_limit  ?? 0    // 0 = sin límite
  const weeklyLimit = access?.weekly_limit ?? 0

  /* 🚨 En un cobro DIFERIDO el límite no rechaza: la comida ya se sirvió y
     descartarla borraría la evidencia. Se marca como excedente — decisión de
     Finanzas, ago-2026. Ver CLAUDE.md → Cobros excedentes. */
  let excedente = null
  const pasaElLimite = (motivo) => {
    if (!diferido) return rechazo(motivo)
    excedente = excedente || motivo
    return null
  }

  // 6. Límite diario — "hoy" es el día LOCAL de la unidad, no el UTC

  if (dailyLimit > 0) {
    const { cnt } = await repo.countPurchases(employee.id, serviceId, todayInTz(tzOffset, momento), true, tzOffset)
    if (cnt >= dailyLimit) {
      const r = pasaElLimite(`Límite diario alcanzado (${dailyLimit})`)
      if (r) return r
    }
  }

  /* 6b. 🚨 Grupo de consumo: servicios que cuentan como UNO (la cena de Demo Company D,
     partida en dos por cruzar la medianoche). El conteo por servicio de arriba no
     los ve juntos, y el día calendario separa la cena de las 23:30 de la de las
     00:30. Aquí se cuenta el grupo entero por DÍA OPERATIVO. El tope sigue siendo
     el límite del empleado en el servicio que le tocó. */
  if (dailyLimit > 0 && contratado.consumption_group) {
    const corte = tzRow?.operating_day_start ?? 0
    const ids = (await repo.groupServiceIds(employee.client_id, contratado.consumption_group))
      .map(r => r.service_type_id)
    if (ids.length) {
      const { cnt } = await repo.countGroup(
        employee.id, ids, todayInTz(tzOffset - corte, momento), tzOffset, corte)
      if (cnt >= dailyLimit) {
        const r = pasaElLimite(`Límite diario alcanzado (${dailyLimit})`)
        if (r) return r
      }
    }
  }

  // 7. Límite semanal — misma lógica, desde el lunes local de la unidad
  if (weeklyLimit > 0) {
    const { cnt } = await repo.countPurchases(employee.id, serviceId, weekStartInTz(tzOffset, momento), false, tzOffset)
    if (cnt >= weeklyLimit) {
      const r = pasaElLimite(`Límite semanal alcanzado (${weeklyLimit})`)
      if (r) return r
    }
  }

  // 8. Registrar (client_name denormalizado para proteger el historial)
  const clientRow = await repo.clientName(employee.client_id)
  /* 🚨 `rfid_code` se manda EXPLÍCITAMENTE EN NULL (sep-2026, decisión del
     negocio). La columna sigue en el INSERT —no se quitó— para que volver a
     llenarla sea una línea y no una migración; lo que se retiró es el valor.
     ⚠️ Lo que deja de existir a partir de aquí: el único rastro de POR QUÉ
     MÉTODO entró cada cobro (`face:5`, `bio:7`, o el número tecleado). Las
     filas anteriores lo conservan, así que un conteo por método solo responde
     hasta la fecha de este cambio. Ver CLAUDE.md → Lógica central de cobro. */
  const r = await repo.insertPurchase({
    rfid_code: null, employee_id: employee.id, employee_name: employee.name,
    employee_number: employee.employee_number, client_id: employee.client_id,
    client_name: clientRow?.name || null, service_type_id: serviceId,
    service_name: service.name, price: service.price,
    client_request_id: requestId, over_limit: excedente ? 1 : 0,
    captured_at: capturadoEn,
  })

  return {
    status: 'approved',
    purchase_id: r.lastID,
    employee_name: employee.name,
    employee_number: employee.employee_number,
    service_name: service.name,
    price: service.price,
    client_id: employee.client_id,
    method,
    // La hora del COBRO: el ticket de uno encolado debe decir cuándo se sirvió
    timestamp: new Date(momento).toISOString(),
    ...(excedente ? { excedente: true, excedente_motivo: excedente } : {}),
  }
}

/* Copia local del kiosco. Ver CLAUDE.md → Copia local del kiosco.
   🔑 Manda el RESULTADO de la regla, no la regla: copiarla al navegador
   crearía dos autoridades sobre quién come.
   ⚠️ `abiertos` va una vez, no por empleado — y quien no tiene fila propia ni
   bloqueo tampoco aparece en `acceso`. */
async function copiaLocal(clientId) {
  if (!clientId) throw httpError(400, 'Empresa requerida')

  const [empleados, servicios, horarios, accesos, tzRow, metodos, impresion, aparato] = await Promise.all([
    repo.empleadosActivos(clientId),
    repo.serviciosContratados(clientId),
    repo.horariosDe(clientId),
    repo.accesosDe(clientId),
    repo.timezoneOf(clientId),
    repo.metodosDe(clientId),
    repo.impresionDe(clientId),
    repo.dispositivoDe(clientId),
  ])

  const acceso = {}
  const cajon = (id) => (acceso[id] = acceso[id] || { propios: [], bloqueados: [] })
  for (const a of accesos) {
    if (esPropio(a.enabled))    cajon(a.employee_id).propios.push(a.service_type_id)
    if (esBloqueado(a.enabled)) cajon(a.employee_id).bloqueados.push(a.service_type_id)
  }

  return {
    // De qué unidad es. Sin esto el kiosco no puede saber si lo guardado le sirve.
    client_id: Number(clientId),
    generada_en: new Date().toISOString(),
    // ⚠️ Va DENTRO de la copia: con la zona del navegador elegiría otra franja.
    timezone_offset: tzRow?.timezone_offset ?? TZ_DEFAULT,
    /* 🚨 La configuración de la PANTALLA, no solo los datos del cobro: sin
       esto el Scanner arranca sin métodos y no hay dónde teclear. */
    metodos: (metodos || []).filter(m => m.enabled).map(m => ({ key: m.method, enabled: 1 })),
    impresion: {
      silent_print: impresion?.silent_print ?? 1,
      print_ticket: impresion?.print_ticket ?? 1,
    },
    /* 🔑 Datos CRUDOS de la unidad, con los nombres de la fila de `clients`: el kiosco decide con ellos
       qué lleva el ticket (p. ej. sin precio en la dual simple) cuando no hay red para pedir
       `/clients/:id`. El servidor NO decide la regla: vive en el cliente (`esDualSimple`). Sin fila,
       no se inventa nada: el bloque se omite y el kiosco lo trata como "no se sabe". */
    ...(impresion ? {
      unidad: {
        type: impresion.type,
        comanda_mode: impresion.comanda_mode,
        uses_census: impresion.uses_census,
      },
    } : {}),
    /* `facial` solo cuando existe: es la correspondencia con el lector, y casi
       nadie la tiene. Omitirla deja la copia igual que antes para las unidades
       que no usan facial. */
    empleados: empleados.map(e => ({
      id: e.id, numero: e.employee_number, nombre: e.name,
      ...(e.external_employee_id ? { facial: e.external_employee_id } : {}),
    })),
    servicios: servicios.map(s => ({
      id: s.service_type_id, nombre: s.name, precio: s.price })),
    // Sin fila propia, estos los puede usar cualquiera (el caso de la mayoría)
    abiertos: servicios.filter(s => esAbierto(null, s.requires_access))
                       .map(s => s.service_type_id),
    horarios: horarios.map(h => ({
      servicio: h.service_type_id, dia: h.day_of_week,
      inicio: h.start_time, fin: h.end_time })),
    acceso,
    /* El aparato de cobro, SIN la contraseña. Va aquí —y no en un endpoint
       propio— por lo mismo que `metodos` e `impresion`: la copia ya se pide
       cada 30 min, y sin esto una terminal que abre el día sin señal no sabría
       ni que tiene lector, así que no podría distinguir "no configurado" de
       "el puente no responde" y mandaría a revisar la máquina equivocada.
       🚨 La CLAVE se sirve aparte (`dispositivoDe`) y a propósito: la copia se
       guarda en localStorage, y hoy esa credencial es la cuenta admin del
       aparato. Mientras viva solo en memoria, no toca el disco del kiosco.
       ⚠️ Consecuencia deliberada: si el kiosco ARRANCA sin red no hay cobro por
       terminal —se cobra tecleando el número— porque el puente pierde su
       configuración al reiniciar y no habría de dónde sacar la contraseña. Que
       se caiga la red con la pestaña ya abierta NO lo afecta.
       Ver COBRO-FACIAL.md → La credencial del lector. */
    ...(aparato ? {
      dispositivo: {
        tipo: aparato.tipo, ip: aparato.ip, puerto: aparato.puerto,
        usuario: aparato.usuario, minors: aparato.minors,
      },
    } : {}),
  }
}

/* El aparato CON su contraseña, para que el kiosco configure el puente.
   🚨 Nunca se guarda del lado del cliente: se pide al abrir la pantalla y vive
   en memoria. Por eso es un endpoint aparte y no un campo de la copia. */
async function dispositivoDe(clientId) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  const d = await repo.dispositivoDe(clientId)
  if (!d) return null
  return {
    tipo: d.tipo, ip: d.ip, puerto: d.puerto,
    usuario: d.usuario, clave: d.clave || '', minors: d.minors,
  }
}

/* ── ALTA DEL APARATO (pantalla de Configuración) ──────────────────────────
   🔑 Alcance `configuracion`, como los demás ajustes de operación: la IP y el
   puerto los cambia quien opera cuando el lector se mueve de lugar o de red.
   🚨 Y eso NO abre la credencial a una cuenta de cliente: el feature
   `configuracion` solo lo tienen `super_admin` y `adc`, y los dos son cuentas
   del operador (`tipo: 'operador'` en permissions.json). Si algún día ese feature se
   le da a un `admin_empresa`, esta decisión hay que rehacerla — la clave del
   lector administra el aparato entero. Hay prueba que lo fija.
   Ver COBRO-FACIAL.md → La credencial del lector. */
function exigirConfiguracion(user, clientId) {
  if (!can(user, F.CONFIGURACION))
    throw httpError(403, 'Sin permiso para configurar el aparato de cobro')
  if (user.role !== 'super_admin' && Number(user.client_id) !== Number(clientId))
    throw httpError(403, 'Sin acceso a esta empresa')
}

/* Lo que ve la pantalla: el aparato SIN su contraseña. */
async function dispositivoParaPantalla(clientId, user) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  exigirConfiguracion(user, clientId)
  return paraPantalla(await repo.dispositivoDe(clientId)) || null
}

async function guardarDispositivo(clientId, datos, user) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  exigirConfiguracion(user, clientId)
  const limpio = normalizarDispositivo(datos)
  await repo.guardarDispositivo(clientId, limpio)
  /* Se devuelve lo guardado y NO lo que llegó: si la normalización cambió algo
     —espacios, minors deduplicados— la pantalla tiene que mostrar lo que
     quedó, no lo que se tecleó. */
  return paraPantalla(await repo.dispositivoDe(clientId))
}

async function bajaDispositivo(clientId, id, user) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  exigirConfiguracion(user, clientId)
  await repo.bajaDispositivo(clientId, Number(id))
  return { ok: true }
}

module.exports = {
  scan, elegirServicio, copiaLocal, dispositivoDe, SIN_CORRESPONDENCIA_FACIAL,
  dispositivoParaPantalla, guardarDispositivo, bajaDispositivo,
}
