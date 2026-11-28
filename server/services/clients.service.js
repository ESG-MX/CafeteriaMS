// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de empresas/unidades — reglas de negocio.
// No conoce Express. La bitácora se queda en el route (necesita `req`).
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/clients.repo')
const { F, can } = require('../lib/permissions')
const { BRANDS } = require('../lib/excelBrand')
const { M, tiene, normalizarTipo } = require('../lib/modulos')

const httpError = (status, message) => Object.assign(new Error(message), { status })

/* `clients.type` es un CONJUNTO de módulos guardado como texto canónico
   ('comedor' | 'hospital' | 'comedor,hospital' | 'retail'). Los módulos y las
   combinaciones válidas viven en shared/modulos.json: aquí ya no hay lista. */
const tipoDe = (v) => normalizarTipo(v) ?? 'comedor'

/* Un valor presente que no es válido se RECHAZA. Caer en 'comedor' en silencio
   —lo que hace tipoDe()— está bien para un valor ausente, pero convertiría
   'retail,hospital' en una unidad de comedor sin que nadie lo note. */
const exigirTipo = (v) => {
  if (v == null || v === '') return
  if (normalizarTipo(v) === null)
    throw httpError(400, 'Tipo de unidad no válido: elige comedor, hospital o ambos (retail va solo)')
}
const texto = (v, max) => (typeof v === 'string' && v.trim()) ? v.trim().slice(0, max) : null

/* Las banderas se APAGAN al cambiar de tipo. Si se conservaran, una unidad que
   pasó de hospital a comedor seguiría con el censo encendido y su gestor vería
   pantallas que ya no le tocan. */
const banderasDe = (body, type) => ({
  comanda_mode:  body.comanda_mode === 'detailed' ? 'detailed' : 'simple',
  manages_diets: tiene(type, M.HOSPITAL) && body.manages_diets ? 1 : 0,
  auto_meal:     tiene(type, M.HOSPITAL) && body.auto_meal     ? 1 : 0,
  uses_census:   tiene(type, M.HOSPITAL) && body.uses_census   ? 1 : 0,
})

const list    = () => repo.listActive()
const listAll = () => repo.listAll()

/* `alcance` viene de scopeClient: con valor, el usuario está atado a esa unidad
   y no puede mirar otra. */
async function detail(id, alcance) {
  if (alcance && Number(id) !== Number(alcance))
    throw httpError(403, 'Sin acceso a esta empresa')
  const client = await repo.getById(id)
  if (!client) throw httpError(404, 'Cliente no encontrado')
  return { ...client, services: await repo.servicesOf(id) }
}

async function create(body) {
  const name = texto(body.name, 255)
  if (!name) throw httpError(400, 'Nombre requerido')
  exigirTipo(body.type)
  const r = await repo.insert({
    name, code: texto(body.code, 50), group_name: texto(body.group_name, 255),
    state: texto(body.state, 100), type: tipoDe(body.type),
  })
  await repo.ensureDefaultScanMethod(r.lastID)
  return { id: r.lastID, name }
}

async function update(id, body) {
  const name = texto(body.name, 255)
  if (!name) throw httpError(400, 'Nombre requerido')
  exigirTipo(body.type)
  const type = tipoDe(body.type)
  await repo.update(id, {
    name, code: texto(body.code, 50), group_name: texto(body.group_name, 255),
    state: texto(body.state, 100), active: body.active ?? 1, type,
    ...banderasDe(body, type),
  })
  /* `shows_employee_detail` ya NO se edita aquí (vive en la pantalla de Consumo, ajuste del operador),
     pero SIGUE apagándose si la unidad deja de tener comedor: sin plantilla que cobre no aplica. */
  if (!tiene(type, M.COMEDOR)) await repo.updateSettings(id, { shows_employee_detail: 0 })
  return { ok: true, name }
}

const deactivate = async (id) => {
  const c = await repo.getName(id)
  await repo.setActive(id, 0)
  return c?.name || String(id)
}

const reactivate = async (id) => {
  const c = await repo.getName(id)
  await repo.setActive(id, 1)
  return c?.name || String(id)
}

/* Borrado DEFINITIVO: solo si la empresa está vacía. Una unidad con historial
   sostiene cobros y comandas ya facturados — se desactiva, no se borra. */
async function removePermanently(id) {
  const client = await repo.getById(id)
  if (!client) throw httpError(404, 'Empresa no encontrada')
  const { empleados, cobros, comandas } = await repo.contarDependientes(id)
  if (empleados || cobros || comandas)
    throw httpError(409, `No se puede eliminar "${client.name}": tiene ${empleados} empleado(s), ` +
      `${cobros} cobro(s) y ${comandas} comanda(s) de historial. Desactívala en su lugar.`)
  await repo.borrarConDependientes(id)
  return client.name
}

/* ── AJUSTES DE OPERACIÓN (PUT /:id/settings) ──────────────────────────────
   🚨 Quién puede tocar QUÉ, como tabla y no como seis `if` copiados. El bloque
   de permiso estaba repetido en cada ajuste, y ahí un olvido no se ve: el campo
   simplemente queda abierto a quien no debía.
     · operador         — solo el operador (afecta al kiosco o al reloj de la unidad)
     · configuracion — feature CONFIGURACION Y ser de esa unidad (o el operador)
     · propia        — el operador o el admin de esa unidad                          */
const AJUSTES = Object.freeze({
  cocina:          { alcance: 'configuracion', negado: 'Sin permiso para configurar la impresión' },
  report_brand:    { alcance: 'configuracion', negado: 'Sin permiso para configurar los reportes' },
  week_mode:       { alcance: 'configuracion', negado: 'Sin permiso para configurar los reportes' },
  billing:         { alcance: 'configuracion', negado: 'Sin permiso para configurar la facturación' },
  /* Toda la pestaña de Impresión la lleva quien opera la unidad (ADC).
     `silent_print` estaba en 'operador' por herencia —de cuando esa pantalla era
     solo métodos de cobro— y quedaba absurdo: el ADC podía cambiar el formato
     de ticket de cocina y no el modo de impresión, en la misma pestaña. */
  silent_print:    { alcance: 'configuracion', negado: 'Sin permiso para configurar la impresión' },
  print_ticket:    { alcance: 'configuracion', negado: 'Sin permiso para configurar la impresión' },
  /* La zona horaria SÍ se queda en el operador: mueve el corte del día, y con él el
     periodo que se factura. No es una preferencia de operación. */
  timezone_offset: { alcance: 'operador' },
  /* Igual que la zona horaria: mueve a qué DÍA pertenece un cobro (para el límite
     de los servicios con grupo), y con él quién puede volver a comer. */
  operating_day_start: { alcance: 'operador' },
  /* ¿La unidad ve el detalle por colaborador en Consumo? Lo cambia el operador o el admin de esa unidad
     (decisión de Juan, 19-nov-2026; antes era solo del operador) desde la propia pantalla de Consumo. */
  shows_employee_detail: { alcance: 'propia' },
  close_time:      { alcance: 'propia' },
})

function exigirPermiso(user, campo, clientId) {
  const regla = AJUSTES[campo]
  const esAdmin = user.role === 'super_admin'
  const suya    = Number(user.client_id) === Number(clientId)
  if (regla.alcance === 'operador') {
    if (!esAdmin) throw httpError(403, 'Acción restringida al operador')
    return
  }
  if (regla.alcance === 'configuracion' && !can(user, F.CONFIGURACION))
    throw httpError(403, regla.negado)
  if (!esAdmin && !suya) throw httpError(403, 'Sin acceso a esta empresa')
  /* 🔒 'propia' dice "el operador o el ADMIN de esa unidad" y antes solo comprobaba que la
     sesión fuera de la unidad: un scanner, una cocina o un capturista de la misma
     unidad podía mover la hora de cierre y dejar sin ventas a la tiendita. */
  if (regla.alcance === 'propia' && !esAdmin && user.role !== 'admin_empresa')
    throw httpError(403, 'Solo el administrador de la unidad o el operador pueden cambiar este ajuste')
}

/* El mapa se guarda ya limpio: solo pares texto→texto, sin entradas vacías.
   Una llave con espacios de más deja de casar con la opción y el extra no
   factura, sin que nadie lo note. */
const mapaLimpio = (obj) => Object.fromEntries(
  Object.entries(obj && typeof obj === 'object' ? obj : {})
    .map(([k, v]) => [String(k).trim().slice(0, 60), texto(v, 255)])
    .filter(([k, v]) => k && v))

const areasLimpias = (a) => (Array.isArray(a) ? a : [])
  .map(x => String(x).trim().slice(0, 120)).filter(Boolean)

/* Traduce el cuerpo a columnas. ⚠️ Un campo que sale del formulario debe salir
   TAMBIÉN de aquí: si se queda, guardar lo resetea en silencio. */
function columnasDe(campo, valor) {
  switch (campo) {
    case 'cocina': return {
      kitchen_print_mode: valor?.kitchen_print_mode === 'label' ? 'label' : 'thermal',
      ticket_template: ['bed', 'patient'].includes(valor?.ticket_template) ? valor.ticket_template : null,
    }
    // Solo claves del registro: una inventada caería igual en 'operador', pero se guarda limpio.
    case 'report_brand':    return { report_brand: BRANDS[valor] ? valor : 'operador' }
    case 'week_mode':       return { week_mode: valor === 'mes' ? 'mes' : 'lunes' }
    case 'silent_print':    return { silent_print: valor ? 1 : 0 }
    case 'print_ticket':    return { print_ticket: valor ? 1 : 0 }
    case 'timezone_offset': return { timezone_offset: Number(valor) }
    case 'shows_employee_detail': return { shows_employee_detail: valor ? 1 : 0 }
    case 'operating_day_start': {
      const h = Number(valor)
      // Hora entera 0-23. `Number('')` y `Number(null)` dan 0: un vacío NO es «0» a propósito.
      if (valor === '' || valor === null || !Number.isInteger(h) || h < 0 || h > 23)
        throw httpError(400, 'Hora inválida: un entero de 0 a 23')
      return { operating_day_start: h }
    }
    case 'close_time': {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(valor)))
        throw httpError(400, 'Hora inválida (HH:MM)')
      return { close_time: valor }
    }
    case 'billing': return {
      auto_charge: valor?.auto_charge ? 1 : 0,
      charge_base_service:     texto(valor?.charge_base_service, 255),
      charge_colacion_service: texto(valor?.charge_colacion_service, 255),
      charge_extras_map:   JSON.stringify(mapaLimpio(valor?.charge_extras_map)),
      charge_double_areas: JSON.stringify(areasLimpias(valor?.charge_double_areas)),
      charge_bulk_map:     JSON.stringify(mapaLimpio(valor?.charge_bulk_map)),
    }
    default: return {}
  }
}

async function saveSettings(user, id, body) {
  const campos = Object.keys(AJUSTES).filter(c => body[c] !== undefined)
  if (!campos.length) throw httpError(400, 'Se requiere al menos un campo')

  /* Se valida TODO antes de escribir: con un UPDATE por bloque, un 403 a la
     mitad dejaba aplicados los ajustes anteriores. */
  let patch = {}
  for (const campo of campos) {
    exigirPermiso(user, campo, id)
    patch = { ...patch, ...columnasDe(campo, body[campo]) }
  }
  /* Es de COMEDOR: en una unidad sin ese módulo no hay plantilla que cobrar ni pantalla de Consumo. Solo se
     comprueba al ENCENDERLA; apagarla siempre se permite. */
  if (patch.shows_employee_detail === 1) {
    const unidad = await repo.getById(id)
    if (!unidad) throw httpError(404, 'Cliente no encontrado')
    if (!tiene(unidad.type, M.COMEDOR))
      throw httpError(400, 'El detalle por colaborador es de comedor: esta unidad no tiene ese módulo')
  }
  await repo.updateSettings(id, patch)
  return { ok: true }
}

/* Grupo de consumo: los servicios con el mismo nombre cuentan como UNO para el
   límite diario. Se guarda en minúsculas y sin espacios de más: «Cena » y «cena»
   son el mismo grupo, y una diferencia invisible lo partiría sin avisar.
   `undefined` = no tocar (ver upsertService); vacío = quitarlo. */
const GRUPO_VALIDO = /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u
function grupoDeConsumo(v) {
  if (v === undefined) return undefined
  if (v === null) return null
  if (typeof v !== 'string') throw httpError(400, 'Grupo de consumo no válido')
  const g = v.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!g) return null
  if (g.length > 30 || !GRUPO_VALIDO.test(g))
    throw httpError(400, 'Grupo de consumo no válido: hasta 30 letras, números, espacios o guiones')
  return g
}

// ── Servicios contratados ─────────────────────────────────────────────────
async function setService(id, body) {
  if (!body.service_type_id) throw httpError(400, 'Servicio requerido')
  /* `requires_access`: sin fila de acceso, este servicio se RECHAZA. Es para
     servicios de un grupo acotado, donde un empleado nuevo no debe heredarlo. */
  const args = [id, body.service_type_id,
    Number(body.daily_limit) || 0, Number(body.weekly_limit) || 0,
    body.requires_access ? 1 : 0]
  const grupo = grupoDeConsumo(body.consumption_group)
  if (grupo !== undefined) args.push(grupo)
  const r = await repo.upsertService(...args)
  return { id: r.lastID }
}

const removeService = (id, sid) => repo.removeService(id, sid)

// ── Métodos de cobro ──────────────────────────────────────────────────────
/* 🚨 'biometric' es la HUELLA que compara el NAVEGADOR y 'external_device' un
   aparato de red que compara SOLO. Separados a propósito aunque los dos sean
   biométricos: lo que los distingue no es la parte del cuerpo sino quién hace
   el cotejo, y una unidad tiene uno y no el otro.
   ⚠️ La ETIQUETA sí nombra la modalidad, y está bien: describe lo que la
   persona hace enfrente. El día que una unidad use el mismo aparato por huella,
   cambia la etiqueta — no la llave. Ver COBRO-FACIAL.md.
   ⚠️ El ORDEN importa, pero MENOS que antes (sep-2026): la pestaña inicial del
   Scanner ya no es `lista[0]` sino `metodoInicial()` en client/src/utils —
   un método CON APARATO gana siempre, y teclear es el respaldo. El orden de
   aquí solo desempata ENTRE aparatos: con huella y terminal habilitados a la
   vez, abre en huella. Ver COBRO-FACIAL.md → facial principal, número TECLEADO de respaldo. */
const ALL_METHODS = Object.freeze([
  { key: 'employee_number', label: 'Número de Empleado',    icon: '🔢' },
  { key: 'biometric',       label: 'Lector de huella USB',  icon: '👆' },
  { key: 'external_device', label: 'Terminal biométrica',   icon: '🖥️' },
])

// Devuelve SIEMPRE todos los métodos con su estado, no solo los configurados.
async function scanMethods(id) {
  const rows = await repo.scanMethodsOf(id)
  const map = Object.fromEntries(rows.map(r => [r.method, r.enabled]))
  return ALL_METHODS.map(m => ({ ...m, enabled: map[m.key] ?? 0 }))
}

async function setScanMethod(id, method, enabled) {
  if (!ALL_METHODS.some(m => m.key === method))
    throw httpError(400, 'Método inválido')
  await repo.upsertScanMethod(id, method, enabled ? 1 : 0)
}

module.exports = {
  list, listAll, detail, create, update, deactivate, reactivate, removePermanently,
  saveSettings, setService, removeService, scanMethods, setScanMethod,
  // se exportan para probarlas sin base: son las reglas, no la orquestación
  tipoDe, exigirTipo, banderasDe, columnasDe, exigirPermiso, mapaLimpio, areasLimpias,
  AJUSTES, ALL_METHODS,
}
