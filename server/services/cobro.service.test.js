import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   COBRO DEL COMEDOR — el endpoint más caliente del sistema.

   Corre cientos de veces al día en kioscos con la URL fija. Un rechazo de más
   deja a alguien sin comer con la fila detenida atrás; uno de menos regala
   comida que se factura a la empresa.

   Lo que más se ha roto aquí es la ZONA HORARIA: Azure SQL corre en UTC y la
   unidad está en UTC-6, así que el "día" del límite diario terminaba a las
   18:00 locales y en la cena un empleado con límite 1 cobraba dos veces. Por
   eso el reloj tiene bloque propio.

   ⚠️ El servidor es CommonJS y `vi.mock` NO intercepta sus require() internos.
   Se carga repo y servicio con createRequire y se espían los métodos del repo.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/cobro.repo')
const { scan, elegirServicio, copiaLocal, SIN_CORRESPONDENCIA_FACIAL } = require('./cobro.service.js')
// El resolvedor del kiosco, para verificar que decide IGUAL que la central
import { resolverCobro, momentoLocal, SIN_CORRESPONDENCIA_FACIAL as SIN_CORRESPONDENCIA_KIOSCO }
  from '../../client/src/utils/copiaLocal.js'

const CLIENTE = 1
const EMPLEADO = {
  id: 7, client_id: CLIENTE, employee_number: 'A100', name: 'Juan Pérez',
  active: 1, biometric_template: null,
}
const SERVICIO = { id: 2, name: 'Comida', price: 45, active: 1 }

const cobro = (extra = {}) => ({ identifier: 'A100', method: 'employee_number', client_id: CLIENTE, ...extra })

/* 🚨 El modo lo declara la RUTA, no el cuerpo: `/cobro/sync` pasa esto y
   `/cobro/scan` no. Antes era una bandera que la terminal afirmaba, y una
   bandera se puede encender por accidente. */
const DIFERIDO = { diferido: true }

const TZ_OFFSET_H = -6
function instanteLocal(hhmm, fecha = '2026-03-10') {   // 2026-03-10 fue martes
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(`${fecha}T00:00:00Z`).getTime() + (h * 60 + m) * 60_000 - TZ_OFFSET_H * 3_600_000
}
function relojLocal(hhmm, fecha = '2026-03-10') {
  vi.setSystemTime(new Date(instanteLocal(hhmm, fecha)))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  relojLocal('13:00')
  vi.spyOn(repo, 'findByNumber').mockResolvedValue({ ...EMPLEADO })
  vi.spyOn(repo, 'findById').mockResolvedValue({ ...EMPLEADO })
  vi.spyOn(repo, 'findByFacialId').mockResolvedValue({ ...EMPLEADO, external_employee_id: '5' })
  vi.spyOn(repo, 'scanMethod').mockResolvedValue({ enabled: 1 })
  vi.spyOn(repo, 'timezoneOf').mockResolvedValue({ timezone_offset: TZ_OFFSET_H })
  vi.spyOn(repo, 'clientName').mockResolvedValue({ name: 'Demo Company B' })
  // Devuelve TODOS los servicios de la franja; la elección la hace el servicio.
  vi.spyOn(repo, 'serviceBySchedule').mockResolvedValue([{ service_type_id: 2, requires_access: 0, enabled: null }])
  vi.spyOn(repo, 'getService').mockResolvedValue(SERVICIO)
  vi.spyOn(repo, 'contractedService').mockResolvedValue({ id: 99 })
  vi.spyOn(repo, 'recentPurchase').mockResolvedValue(null)
  vi.spyOn(repo, 'serviceAccess').mockResolvedValue(null)
  vi.spyOn(repo, 'countPurchases').mockResolvedValue({ cnt: 0 })
  vi.spyOn(repo, 'findByRequestId').mockResolvedValue(null)
  vi.spyOn(repo, 'insertPurchase').mockResolvedValue({ lastID: 500 })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

// ── Datos mínimos ────────────────────────────────────────────────────────
describe('datos requeridos', () => {
  it('exige identificador, método y empresa', async () => {
    await expect(scan(cobro({ identifier: '' }))).rejects.toMatchObject({ status: 400 })
    await expect(scan(cobro({ method: '' }))).rejects.toMatchObject({ status: 400 })
    await expect(scan(cobro({ client_id: null }))).rejects.toMatchObject({ status: 400 })
  })

  // Un dato faltante NO llega a la base
  it('no consulta nada si faltan datos', async () => {
    await expect(scan(cobro({ identifier: '' }))).rejects.toThrow()
    expect(repo.findByNumber).not.toHaveBeenCalled()
  })
})

// ── Identidad del empleado ───────────────────────────────────────────────
describe('resolución del empleado', () => {
  it('cobra por número de empleado', async () => {
    const r = await scan(cobro())
    expect(r).toMatchObject({ status: 'approved', employee_name: 'Juan Pérez', price: 45 })
  })

  /* 🚨 La búsqueda va acotada a la empresa del scanner. Sin esto, un número
     repetido en dos empresas cobraría contra la que no es. */
  it('busca al empleado SOLO dentro de la empresa del scanner', async () => {
    await scan(cobro())
    expect(repo.findByNumber).toHaveBeenCalledWith('A100', CLIENTE)
  })

  it('rechaza un número que no existe en esa empresa', async () => {
    repo.findByNumber.mockResolvedValue(null)
    const r = await scan(cobro())
    expect(r.status).toBe('rejected')
    expect(r.reason).toMatch(/no encontrado/i)
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  /* ── RECONOCIMIENTO FACIAL ──────────────────────────────────────────────
     El lector hace el match de la cara y emite SU consecutivo, que NO es el
     número de empleado: en CafeteriaMS ese campo es libre y los dos espacios de
     numeración pueden coincidir por casualidad. Lo único que hace el servidor
     es traducir. */
  it('traduce el consecutivo del lector al empleado', async () => {
    const r = await scan(cobro({ identifier: '5', method: 'external_device' }))
    expect(r).toMatchObject({ status: 'approved', employee_name: 'Juan Pérez', price: 45 })
    expect(repo.findByFacialId).toHaveBeenCalledWith('5', CLIENTE)
  })

  /* 🚨 LA prueba de este módulo. Si alguien agrega un respaldo "por si no lo
     encuentra por facial, búscalo por número", el cobro NO falla: el 5 del
     lector casa con el número de empleado 5 de otra persona y le cobra a ella.
     Un error que no se ve hasta la conciliación del mes. */
  it('NO cae al número de empleado cuando no hay correspondencia', async () => {
    repo.findByFacialId.mockResolvedValue(null)
    const r = await scan(cobro({ identifier: 'A100', method: 'external_device' }))
    expect(r.status).toBe('rejected')
    expect(repo.findByNumber).not.toHaveBeenCalled()
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  /* El mensaje manda al lugar correcto: la persona existe en CafeteriaMS y está
     enrolada en el lector; lo que falta es unirlas. "Número no encontrado"
     mandaría a revisar el padrón, que está bien. */
  it('lo dice con su propio motivo, no con el del número', async () => {
    repo.findByFacialId.mockResolvedValue(null)
    const r = await scan(cobro({ identifier: '99', method: 'external_device' }))
    expect(r.reason).toBe(SIN_CORRESPONDENCIA_FACIAL)
    /* 🚨 NO nombra la modalidad (30-sep-2026): el mismo aparato cobra por rostro,
       huella o ambos, y este texto decía "Rostro" frente a una persona que
       acababa de poner el dedo. Nombra al lector, que es lo único que siempre
       es cierto. */
    expect(r.reason).toMatch(/lector/i)
    expect(r.reason).not.toMatch(/rostro|cara|huella|dedo/i)
  })

  /* 🚨 `rfid_code` va en NULL desde sep-2026 (decisión del negocio): ya no se
     guarda con qué identificador entró el cobro. La prueba fija el NULL —y no
     se borra— porque si alguien vuelve a escribir ahí un valor tiene que ser
     una decisión, no un efecto de tocar el resolvedor. */
  it('NO guarda el identificador del lector: rfid_code va en NULL', async () => {
    await scan(cobro({ identifier: '5', method: 'external_device' }))
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ rfid_code: null, employee_number: 'A100' }))
  })

  // Acotado a la empresa, igual que el número y la huella.
  it('busca la correspondencia SOLO en la empresa del scanner', async () => {
    await scan(cobro({ identifier: '5', method: 'external_device', client_id: 9 }))
    expect(repo.findByFacialId).toHaveBeenCalledWith('5', 9)
  })

  // El método sigue teniendo que estar habilitado para esa unidad.
  it('no cobra si la unidad no tiene facial habilitado', async () => {
    repo.scanMethod.mockResolvedValue({ enabled: 0 })
    const r = await scan(cobro({ identifier: '5', method: 'external_device' }))
    expect(r.status).toBe('rejected')
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  it('rechaza un método desconocido', async () => {
    const r = await scan(cobro({ method: 'rfid' }))
    expect(r).toMatchObject({ status: 'rejected', reason: 'Método de cobro no válido' })
  })

  it('rechaza a un empleado inactivo', async () => {
    repo.findByNumber.mockResolvedValue({ ...EMPLEADO, active: 0 })
    expect((await scan(cobro())).reason).toBe('Empleado inactivo')
  })
})

describe('cobro por huella', () => {
  const bio = () => cobro({ method: 'biometric', identifier: 7 })

  // Mismo criterio que en facial: tampoco se guarda el `bio:<id>`.
  it('tampoco guarda el identificador de la huella', async () => {
    repo.findById.mockResolvedValue({ ...EMPLEADO, biometric_template: 'FMD' })
    await scan(bio())
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ rfid_code: null }))
  })

  it('rechaza a quien no tiene huella registrada', async () => {
    repo.findById.mockResolvedValue({ ...EMPLEADO, biometric_template: null })
    expect((await scan(bio())).reason).toBe('Empleado sin huella registrada')
  })
})

// ── Configuración de la unidad ───────────────────────────────────────────
describe('método habilitado para la empresa', () => {
  it('rechaza si el método está apagado', async () => {
    repo.scanMethod.mockResolvedValue({ enabled: 0 })
    expect((await scan(cobro())).reason).toMatch(/no está habilitado/)
  })

  it('rechaza si la empresa no tiene ese método configurado', async () => {
    repo.scanMethod.mockResolvedValue(null)
    expect((await scan(cobro())).reason).toMatch(/no está habilitado/)
  })
})

/* ── VARIOS SERVICIOS EN LA MISMA FRANJA ──────────────────────────────────
   Demo Company A tiene dos poblaciones comiendo a la misma hora: "Desayuno Personal"
   y "Desayuno Sores" comparten 09:00–11:00. Antes se tomaba el primero que
   devolviera la base —getAsync sin ORDER BY— y a las 4 personas de Sores les
   tocaba el de Personal, que tienen bloqueado: "servicio no autorizado".   */
describe('elección entre servicios traslapados', () => {
  const PERSONAL = { service_type_id: 2, requires_access: 0, enabled: 0 }
  const SORES    = { service_type_id: 5, requires_access: 1, enabled: 1 }

  it('gana el que la persona tiene autorizado', () => {
    expect(elegirServicio([PERSONAL, SORES])).toBe(SORES)
    // y da igual el orden en que la base los devuelva
    expect(elegirServicio([SORES, PERSONAL])).toBe(SORES)
  })

  /* Una autorización explícita es una decisión que alguien tomó: pesa más que
     un servicio abierto que simplemente no tiene restricción. */
  it('lo autorizado gana sobre lo abierto', () => {
    const abierto = { service_type_id: 2, requires_access: 0, enabled: null }
    expect(elegirServicio([abierto, SORES])).toBe(SORES)
  })

  // 🚨 Un servicio de grupo acotado NO se asigna a quien no tiene fila.
  it('sin fila, un servicio que exige alta no se elige', () => {
    const soloSores = { service_type_id: 5, requires_access: 1, enabled: null }
    const abierto   = { service_type_id: 2, requires_access: 0, enabled: null }
    expect(elegirServicio([soloSores, abierto])).toBe(abierto)
  })

  /* Si ninguno le aplica se devuelve el primero a propósito: el rechazo lo da
     la regla de acceso con su mensaje, no un "fuera de horario" que mandaría
     a revisar el lugar equivocado. */
  it('si ninguno aplica, devuelve uno para que el rechazo sea el correcto', () => {
    const bloqueado = { service_type_id: 2, requires_access: 0, enabled: 0 }
    expect(elegirServicio([bloqueado])).toBe(bloqueado)
  })

  it.each([[[]], [null], [undefined]])('sin candidatos (%s) devuelve null', (v) => {
    expect(elegirServicio(v)).toBe(null)
  })

  it('con un solo candidato lo devuelve tal cual', () => {
    expect(elegirServicio([PERSONAL])).toBe(PERSONAL)
  })
})

/* De punta a punta: la persona de Sores cobra SU servicio, no el que la base
   devolvió primero. */
describe('cobro con servicios traslapados', () => {
  it('la persona de Sores pasa por su propio servicio', async () => {
    repo.serviceBySchedule.mockResolvedValue([
      { service_type_id: 2, requires_access: 0, enabled: 0 },   // Personal, bloqueado
      { service_type_id: 5, requires_access: 1, enabled: 1 },   // Sores, autorizado
    ])
    repo.getService.mockResolvedValue({ id: 5, name: 'Desayuno Sores', price: 40, active: 1 })
    repo.contractedService.mockResolvedValue({ id: 99, requires_access: 1 })
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 0, weekly_limit: 0 })

    const r = await scan(cobro())
    expect(r.status).toBe('approved')
    expect(repo.getService).toHaveBeenCalledWith(5)
  })
})

// ── Servicio ─────────────────────────────────────────────────────────────
describe('determinación del servicio', () => {
  it('usa el horario cuando no se manda servicio', async () => {
    await scan(cobro())
    expect(repo.serviceBySchedule).toHaveBeenCalled()
  })

  it('un servicio explícito se respeta y no se consulta el horario', async () => {
    await scan(cobro({ service_type_id: 3 }))
    expect(repo.serviceBySchedule).not.toHaveBeenCalled()
    expect(repo.getService).toHaveBeenCalledWith(3)
  })

  it('rechaza fuera de horario', async () => {
    repo.serviceBySchedule.mockResolvedValue([])
    expect((await scan(cobro())).reason).toBe('No hay servicio disponible en este horario')
  })

  it('rechaza un servicio inactivo o inexistente', async () => {
    repo.getService.mockResolvedValue(null)
    expect((await scan(cobro())).reason).toBe('Servicio no válido')
  })

  it('rechaza un servicio que la empresa no tiene contratado', async () => {
    repo.contractedService.mockResolvedValue(null)
    expect((await scan(cobro())).reason).toMatch(/no tiene este servicio contratado/)
  })

  /* El horario se consulta con la hora LOCAL de la unidad. A las 13:00 de
     México son las 19:00 UTC: con la hora del servidor caería en la cena. */
  it('consulta el horario con la hora local, no la del servidor', async () => {
    relojLocal('13:00')
    await scan(cobro())
    expect(repo.serviceBySchedule).toHaveBeenCalledWith(CLIENTE, 2, '13:00', EMPLEADO.id)  // 2 = martes
  })

  it('cerca de medianoche local el día de la semana sigue siendo el correcto', async () => {
    relojLocal('23:30')   // martes local; en UTC ya es miércoles
    await scan(cobro())
    expect(repo.serviceBySchedule).toHaveBeenCalledWith(CLIENTE, 2, '23:30', EMPLEADO.id)
  })
})

// ── Anti-duplicado ───────────────────────────────────────────────────────
describe('anti-duplicado de 60 segundos', () => {
  it('rechaza un cobro repetido', async () => {
    repo.recentPurchase.mockResolvedValue({ id: 99 })
    expect((await scan(cobro())).reason).toMatch(/duplicada/i)
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  it('se evalúa por empleado y servicio, no solo por empleado', async () => {
    await scan(cobro())
    expect(repo.recentPurchase).toHaveBeenCalledWith(7, 2, null)
  })

  /* 🚨 Reproducido el 24-sep-2026: dos cobros sin red de la misma persona, a
     90 s de distancia, suben en una ráfaga y el segundo se rechazaba como
     duplicado porque la regla miraba la hora de SUBIDA. En un cobro diferido
     el anti-duplicado se evalúa alrededor de la hora de captura. */
  it('en un cobro diferido se evalúa contra la hora en que se cobró', async () => {
    relojLocal('20:00')
    const captura = new Date(instanteLocal('13:00')).toISOString()
    await scan(cobro({ client_request_id: 'cola-1', captured_at: captura }), DIFERIDO)
    const [, , momento] = repo.recentPurchase.mock.calls[0]
    expect(momento.toISOString()).toBe(captura)
  })

  it('un cobro en línea no manda momento: la ventana es "ahora"', async () => {
    await scan(cobro({ captured_at: new Date(instanteLocal('09:00')).toISOString() }))
    expect(repo.recentPurchase.mock.calls[0][2]).toBeNull()
  })
})

// ── Acceso individual y límites ──────────────────────────────────────────
describe('acceso del empleado al servicio', () => {
  // Sin fila de acceso = permitido. El default es abierto: solo se configura
  // a quien se le restringe.
  it('sin fila de acceso, se permite', async () => {
    repo.serviceAccess.mockResolvedValue(null)
    expect((await scan(cobro())).status).toBe('approved')
  })

  it('con enabled=0 se bloquea', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 0, daily_limit: 0, weekly_limit: 0 })
    expect((await scan(cobro())).reason).toBe('Servicio no autorizado para este empleado')
  })

/* ── SERVICIO DE GRUPO ACOTADO (client_services.requires_access) ──────────
     El hueco real de Demo Company A: el panel se configuró con 169 empleados y los
     ~26 dados de alta DESPUÉS no tienen fila, así que heredaban acceso a los
     servicios "Sores" —de un grupo de 4 personas— solo porque la empresa los
     tiene contratados. Con la bandera, sin fila se rechaza.                */
  it('sin fila y requires_access=1, se RECHAZA', async () => {
    repo.contractedService.mockResolvedValue({ id: 99, requires_access: 1 })
    repo.serviceAccess.mockResolvedValue(null)
    expect((await scan(cobro())).reason).toBe('Servicio no autorizado para este empleado')
  })

  it('con fila enabled=1 y requires_access=1, se permite', async () => {
    repo.contractedService.mockResolvedValue({ id: 99, requires_access: 1 })
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 0, weekly_limit: 0 })
    expect((await scan(cobro())).status).toBe('approved')
  })

  /* 🚨 El default NO cambia para nadie más: sin la bandera, la plantilla
     completa sigue comiendo de lo contratado sin configurarla una por una.
     Invertirlo de forma global dejaría sin comer a todas las unidades. */
  it.each([[0], [undefined], [null]])('sin fila y requires_access=%s, se permite', async (v) => {
    repo.contractedService.mockResolvedValue({ id: 99, requires_access: v })
    repo.serviceAccess.mockResolvedValue(null)
    expect((await scan(cobro())).status).toBe('approved')
  })

  // Un enabled=0 explícito bloquea con bandera o sin ella.
  it.each([[0], [1]])('enabled=0 bloquea aunque requires_access sea %s', async (v) => {
    repo.contractedService.mockResolvedValue({ id: 99, requires_access: v })
    repo.serviceAccess.mockResolvedValue({ enabled: 0, daily_limit: 0, weekly_limit: 0 })
    expect((await scan(cobro())).reason).toBe('Servicio no autorizado para este empleado')
  })

  it('enabled=1 con límites en cero no restringe', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 0, weekly_limit: 0 })
    expect((await scan(cobro())).status).toBe('approved')
    expect(repo.countPurchases).not.toHaveBeenCalled()   // 0 = sin límite, ni se cuenta
  })
})

describe('límite diario', () => {
  const conLimite = (d) => repo.serviceAccess.mockResolvedValue(
    { enabled: 1, daily_limit: d, weekly_limit: 0 })

  it('permite hasta el límite y rechaza al pasarlo', async () => {
    conLimite(2)
    repo.countPurchases.mockResolvedValue({ cnt: 1 })
    expect((await scan(cobro())).status).toBe('approved')

    repo.countPurchases.mockResolvedValue({ cnt: 2 })
    expect((await scan(cobro())).reason).toBe('Límite diario alcanzado (2)')
  })

  /* 🚨 La regresión que ya ocurrió: el día se contaba en UTC, así que a las
     19:00 locales (01:00 UTC del día siguiente) el contador se reiniciaba y
     un empleado con límite 1 cobraba la cena dos veces. */
  it('cuenta contra el día LOCAL de la unidad, no el del servidor', async () => {
    conLimite(1)
    relojLocal('19:00', '2026-03-10')   // en UTC ya es el 11
    await scan(cobro())
    expect(repo.countPurchases).toHaveBeenCalledWith(7, 2, '2026-03-10', true, -6)
  })

  /* 🚨 El offset viaja a la consulta. `since` va en hora de la unidad, así que
     el created_at tiene que correrse por el MISMO offset: comparar contra el día
     UTC mezclaba dos calendarios y la cena de ayer bloqueaba la de hoy. */
  it('manda el offset para que ambos lados usen el mismo calendario', async () => {
    conLimite(1)
    repo.timezoneOf.mockResolvedValue({ timezone_offset: -8 })
    relojLocal('19:00', '2026-03-10')
    await scan(cobro())

    const [, , since, exact, tz] = repo.countPurchases.mock.calls[0]
    expect(tz, 'el offset no llegó a la consulta').toBe(-8)
    expect(exact).toBe(true)
    expect(typeof since).toBe('string')
  })

  it('a las 23:59 locales sigue siendo el mismo día', async () => {
    conLimite(1)
    relojLocal('23:59', '2026-03-10')
    await scan(cobro())
    expect(repo.countPurchases).toHaveBeenCalledWith(7, 2, '2026-03-10', true, -6)
  })

  it('pasada la medianoche local, el contador ya es del día nuevo', async () => {
    conLimite(1)
    relojLocal('00:01', '2026-03-11')
    await scan(cobro())
    expect(repo.countPurchases).toHaveBeenCalledWith(7, 2, '2026-03-11', true, -6)
  })
})

/* 🚨 Demo Company D parte la cena en dos servicios (20:00-23:59 y 00:00-07:00) porque un
   horario no puede cruzar la medianoche. Cada servicio tenía su propio contador
   por día calendario: el mismo empleado cobró la cena a las 23:28 y a las 05:21
   (producción, 11-nov-2026). El grupo los cuenta como uno, por DÍA OPERATIVO. */
describe('grupo de consumo (cena partida)', () => {
  const IDS = [25, 26]
  beforeEach(() => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 1, weekly_limit: 0 })
    repo.contractedService.mockResolvedValue({ id: 99, consumption_group: 'cena' })
    repo.timezoneOf.mockResolvedValue({ timezone_offset: TZ_OFFSET_H, operating_day_start: 7 })
    vi.spyOn(repo, 'groupServiceIds').mockResolvedValue(IDS.map(service_type_id => ({ service_type_id })))
    vi.spyOn(repo, 'countGroup').mockResolvedValue({ cnt: 0 })
  })

  it('rechaza la segunda cena aunque sea del OTRO servicio del grupo', async () => {
    repo.countGroup.mockResolvedValue({ cnt: 1 })
    const r = await scan(cobro())
    expect(r).toMatchObject({ status: 'rejected', reason: 'Límite diario alcanzado (1)' })
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  it('permite la primera cena del día operativo', async () => {
    expect((await scan(cobro())).status).toBe('approved')
  })

  it('cuenta TODOS los servicios del grupo de esa unidad', async () => {
    relojLocal('23:28', '2026-03-10')
    await scan(cobro())
    expect(repo.groupServiceIds).toHaveBeenCalledWith(CLIENTE, 'cena')
    expect(repo.countGroup).toHaveBeenCalledWith(7, IDS, '2026-03-10', -6, 7)
  })

  it('a las 00:30 sigue siendo el día operativo ANTERIOR', async () => {
    relojLocal('00:30', '2026-03-11')
    await scan(cobro())
    expect(repo.countGroup).toHaveBeenCalledWith(7, IDS, '2026-03-10', -6, 7)
  })

  it('a las 06:59 es del día anterior y a las 07:00 empieza el nuevo', async () => {
    relojLocal('06:59', '2026-03-11')
    await scan(cobro())
    expect(repo.countGroup).toHaveBeenLastCalledWith(7, IDS, '2026-03-10', -6, 7)
    relojLocal('07:00', '2026-03-11')
    await scan(cobro())
    expect(repo.countGroup).toHaveBeenLastCalledWith(7, IDS, '2026-03-11', -6, 7)
  })

  it('la cena de las 20:00 del día siguiente es otro día operativo', async () => {
    relojLocal('20:00', '2026-03-11')
    await scan(cobro())
    expect(repo.countGroup).toHaveBeenCalledWith(7, IDS, '2026-03-11', -6, 7)
  })

  it('sin corte configurado el día operativo es el calendario (0)', async () => {
    repo.timezoneOf.mockResolvedValue({ timezone_offset: TZ_OFFSET_H })
    relojLocal('00:30', '2026-03-11')
    await scan(cobro())
    expect(repo.countGroup).toHaveBeenCalledWith(7, IDS, '2026-03-11', -6, 0)
  })

  it('un servicio SIN grupo se comporta como siempre: ni se consulta el grupo', async () => {
    repo.contractedService.mockResolvedValue({ id: 99, consumption_group: null })
    expect((await scan(cobro())).status).toBe('approved')
    expect(repo.groupServiceIds).not.toHaveBeenCalled()
    expect(repo.countGroup).not.toHaveBeenCalled()
  })

  it('sin límite del empleado (0 / sin fila) no se cuenta el grupo', async () => {
    repo.serviceAccess.mockResolvedValue(null)
    expect((await scan(cobro())).status).toBe('approved')
    expect(repo.countGroup).not.toHaveBeenCalled()
  })

  it('el tope es el límite del empleado: con 2 deja la segunda y rechaza la tercera', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 2, weekly_limit: 0 })
    repo.countGroup.mockResolvedValue({ cnt: 1 })
    expect((await scan(cobro())).status).toBe('approved')
    repo.countGroup.mockResolvedValue({ cnt: 2 })
    expect((await scan(cobro())).reason).toBe('Límite diario alcanzado (2)')
  })

  it('un cobro DIFERIDO por encima del límite del grupo se registra como excedente', async () => {
    repo.countGroup.mockResolvedValue({ cnt: 1 })
    const r = await scan(cobro({ client_request_id: 'k-grupo-1' }), DIFERIDO)
    expect(r).toMatchObject({ status: 'approved', excedente: true })
    expect(repo.insertPurchase).toHaveBeenCalled()
  })

  it('un cobro diferido cuenta contra el momento en que se cobró, no el de la subida', async () => {
    relojLocal('10:00', '2026-03-11')                 // sube a las 10:00 del 11…
    const capturado = new Date(instanteLocal('00:30', '2026-03-11')).toISOString()   // …se cobró a las 00:30
    await scan(cobro({ client_request_id: 'k-grupo-2', captured_at: capturado }), DIFERIDO)
    expect(repo.countGroup).toHaveBeenCalledWith(7, IDS, '2026-03-10', -6, 7)
  })
})

describe('límite semanal', () => {
  const conLimite = (w) => repo.serviceAccess.mockResolvedValue(
    { enabled: 1, daily_limit: 0, weekly_limit: w })

  it('rechaza al alcanzarlo', async () => {
    conLimite(5)
    repo.countPurchases.mockResolvedValue({ cnt: 5 })
    expect((await scan(cobro())).reason).toBe('Límite semanal alcanzado (5)')
  })

  // La semana arranca en LUNES local
  it('cuenta desde el lunes de la unidad', async () => {
    conLimite(5)
    relojLocal('13:00', '2026-03-12')   // jueves
    await scan(cobro())
    expect(repo.countPurchases).toHaveBeenCalledWith(7, 2, '2026-03-09', false, -6)  // lunes
  })

  it('en domingo el lunes es el de la misma semana, no el siguiente', async () => {
    conLimite(5)
    relojLocal('13:00', '2026-03-15')   // domingo
    await scan(cobro())
    expect(repo.countPurchases).toHaveBeenCalledWith(7, 2, '2026-03-09', false, -6)
  })

  it('el diario se evalúa antes que el semanal', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 1, weekly_limit: 5 })
    repo.countPurchases.mockResolvedValue({ cnt: 9 })
    expect((await scan(cobro())).reason).toMatch(/diario/)
  })
})

describe('zona horaria de la unidad', () => {
  it('sin configurar, cae en UTC-6', async () => {
    repo.timezoneOf.mockResolvedValue(null)
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 1, weekly_limit: 0 })
    relojLocal('19:00', '2026-03-10')
    await scan(cobro())
    expect(repo.countPurchases).toHaveBeenCalledWith(7, 2, '2026-03-10', true, -6)
  })

  it('respeta un offset distinto', async () => {
    repo.timezoneOf.mockResolvedValue({ timezone_offset: -8 })
    // 00:30 en UTC-6 son las 22:30 del día anterior en UTC-8
    relojLocal('00:30', '2026-03-11')
    await scan(cobro())
    expect(repo.serviceBySchedule).toHaveBeenCalledWith(CLIENTE, 2, '22:30', EMPLEADO.id)
  })
})

// ── Registro de la compra ────────────────────────────────────────────────
describe('lo que se guarda', () => {
  it('congela el precio y el nombre del servicio en la compra', async () => {
    await scan(cobro())
    expect(repo.insertPurchase).toHaveBeenCalledWith(expect.objectContaining({
      service_name: 'Comida', price: 45, service_type_id: 2,
    }))
  })

  // client_name denormalizado: si la empresa se renombra, el histórico no cambia
  it('guarda el nombre de la empresa junto a la compra', async () => {
    await scan(cobro())
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ client_name: 'Demo Company B' }))
  })

  it('devuelve el id de la compra creada', async () => {
    expect((await scan(cobro())).purchase_id).toBe(500)
  })

  it('ningún rechazo llega a insertar', async () => {
    for (const romper of [
      () => repo.findByNumber.mockResolvedValue(null),
      () => repo.scanMethod.mockResolvedValue({ enabled: 0 }),
      () => repo.serviceBySchedule.mockResolvedValue([]),
      () => repo.getService.mockResolvedValue(null),
      () => repo.contractedService.mockResolvedValue(null),
      () => repo.recentPurchase.mockResolvedValue({ id: 1 }),
      () => repo.serviceAccess.mockResolvedValue({ enabled: 0 }),
    ]) {
      vi.clearAllMocks()
      romper()
      expect((await scan(cobro())).status).toBe('rejected')
      expect(repo.insertPurchase).not.toHaveBeenCalled()
    }
  })
})

/* ── IDEMPOTENCIA DEL COBRO ───────────────────────────────────────────────
   El anti-duplicado de 60 s cubre al cajero que reintenta enseguida, pero no
   una cola que sincroniza horas después: la misma comida entraría dos veces.
   La terminal manda una clave por INTENTO y la repite al reintentar.      */
describe('idempotencia del cobro', () => {
  const conClave = (k) => cobro({ client_request_id: k })
  const YA = {
    id: 900, employee_name: 'Juan Pérez', employee_number: 'A100', client_id: CLIENTE,
    service_name: 'Comida', price: 45, over_limit: 0, created_at: '2026-03-10T19:00:00.000Z',
  }

  it('la clave se guarda con el cobro', async () => {
    await scan(conClave('abc-123'))
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ client_request_id: 'abc-123' }))
  })

  it('un reintento con la misma clave no crea otro cobro', async () => {
    repo.findByRequestId.mockResolvedValue({ ...YA })
    const r = await scan(conClave('abc-123'))
    expect(r).toMatchObject({ status: 'approved', purchase_id: 900, price: 45, duplicada: true })
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  /* 🚨 Va ANTES de cualquier regla: reevaluar un cobro que ya ocurrió puede dar
     otro resultado —cambió la hora, ya se alcanzó el límite— y anunciar un
     rechazo de algo que sí se cobró. */
  it('el repetido no vuelve a evaluar ninguna regla', async () => {
    repo.findByRequestId.mockResolvedValue({ ...YA })
    await scan(conClave('abc-123'))
    expect(repo.findByNumber).not.toHaveBeenCalled()
    expect(repo.serviceBySchedule).not.toHaveBeenCalled()
    expect(repo.countPurchases).not.toHaveBeenCalled()
  })

  // La hora que se devuelve es la del cobro ORIGINAL, no la del reintento
  it('conserva la hora del cobro original', async () => {
    repo.findByRequestId.mockResolvedValue({ ...YA })
    expect((await scan(conClave('k'))).timestamp).toBe('2026-03-10T19:00:00.000Z')
  })

  // Por empresa: dos unidades pueden generar la misma clave sin estorbarse
  it('se busca acotada a la empresa', async () => {
    await scan(cobro({ client_id: 3, client_request_id: 'xyz' }))
    expect(repo.findByRequestId).toHaveBeenCalledWith(3, 'xyz')
  })

  it.each([[''], ['   '], [null], [undefined], [42], [{}]])(
    'sin clave válida (%s) se cobra normal', async (v) => {
      await scan(cobro({ client_request_id: v }))
      expect(repo.findByRequestId).not.toHaveBeenCalled()
      expect(repo.insertPurchase).toHaveBeenCalledWith(
        expect.objectContaining({ client_request_id: null }))
    })

  // Entra en un índice único NVARCHAR(64): no puede desbordar la columna
  it('una clave larguísima se recorta a 64', async () => {
    await scan(conClave('x'.repeat(200)))
    expect(repo.insertPurchase.mock.calls[0][0].client_request_id).toHaveLength(64)
  })
})

/* ── COBROS EXCEDENTES ────────────────────────────────────────────────────
   Sin enlace, la terminal no puede consultar cuántas comidas lleva alguien.
   Decisión de Finanzas (ago-2026): esa comida ya se sirvió, así que se
   REGISTRA marcada en vez de descartarse — descartarla borraría la única
   evidencia de que ocurrió, y el cliente ya no podría decidir si la paga.

   🚨 El bloque de abajo existe para que esto NO se derrame al cobro en línea:
   ahí el límite tiene que seguir rechazando, o deja de ser un límite.       */
describe('excedentes (cobro capturado sin conexión)', () => {
  const LIMITE_1 = { enabled: 1, daily_limit: 1, weekly_limit: 0 }
  // Lo que manda la cola por /cobro/sync: clave de idempotencia y nada más
  const enCola = (extra = {}) => cobro({ client_request_id: 'cola-1', ...extra })
  const sincronizar = (datos = enCola()) => scan(datos, DIFERIDO)

  beforeEach(() => {
    repo.serviceAccess.mockResolvedValue(LIMITE_1)
    repo.countPurchases.mockResolvedValue({ cnt: 1 })   // ya consumió su límite
  })

  it('en línea el límite SIGUE rechazando', async () => {
    const r = await scan(cobro())
    expect(r).toMatchObject({ status: 'rejected', reason: 'Límite diario alcanzado (1)' })
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  it('diferido se registra marcado como excedente', async () => {
    const r = await sincronizar()
    expect(r).toMatchObject({ status: 'approved', excedente: true })
    expect(r.excedente_motivo).toBe('Límite diario alcanzado (1)')
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ over_limit: 1 }))
  })

  it('el límite SEMANAL sigue la misma regla', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 0, weekly_limit: 2 })
    repo.countPurchases.mockResolvedValue({ cnt: 2 })
    expect((await scan(cobro())).status).toBe('rejected')
    expect((await sincronizar()).excedente_motivo).toBe('Límite semanal alcanzado (2)')
  })

  /* 🚨 La cola SIEMPRE trae clave: sin ella no se podría reintentar sin
     duplicar, que es la única razón por la que la cola puede existir. Se
     rechaza de plano en vez de registrar algo que no se puede reconciliar. */
  it('sincronizar sin clave de idempotencia es un error, no un cobro', async () => {
    await expect(scan(cobro(), DIFERIDO)).rejects.toMatchObject({ status: 400 })
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })

  // Dentro del límite, un cobro diferido es un cobro normal
  it('diferido dentro del límite no se marca', async () => {
    repo.countPurchases.mockResolvedValue({ cnt: 0 })
    const r = await sincronizar()
    expect(r.excedente).toBeUndefined()
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ over_limit: 0 }))
  })

  /* ⚠️ El excedente no abre la puerta a TODO: lo único que deja de aplicarse es
     el límite. Un empleado dado de baja, o un servicio que la empresa no
     contrató, se siguen rechazando aunque el cobro venga de la cola. */
  it('las demás reglas siguen rechazando un cobro diferido', async () => {
    for (const romper of [
      () => repo.findByNumber.mockResolvedValue(null),
      () => repo.contractedService.mockResolvedValue(null),
      () => repo.serviceAccess.mockResolvedValue({ enabled: 0 }),
    ]) {
      vi.clearAllMocks()
      repo.findByRequestId.mockResolvedValue(null)
      romper()
      expect((await sincronizar()).status).toBe('rejected')
      expect(repo.insertPurchase).not.toHaveBeenCalled()
    }
  })

  // El repetido conserva la marca: el reintento no lo convierte en normal
  it('el cobro repetido se sigue viendo como excedente', async () => {
    repo.findByRequestId.mockResolvedValue({
      id: 901, employee_name: 'Juan Pérez', employee_number: 'A100', client_id: CLIENTE,
      service_name: 'Comida', price: 45, over_limit: 1, created_at: '2026-03-10T19:00:00.000Z',
    })
    expect(await sincronizar()).toMatchObject({ duplicada: true, excedente: true })
  })
})

/* ── DOS TIEMPOS: CUÁNDO SE COBRÓ vs CUÁNDO LLEGÓ ─────────────────────────
   Un cobro encolado sin conexión se inserta al sincronizar, horas después. Si
   todo se evaluara contra el reloj de la petición, un cobro de la comida que
   sube en la noche se facturaría como CENA, contaría en el límite del día
   siguiente y saldría del reporte del día en que se sirvió.

   `captured_at` es el reloj del kiosco y no hay forma de verificarlo, así que
   se le cree solo dentro de una ventana. Ver lib/capturaOffline.                */
describe('cobro con momento de captura', () => {
  const capturado = (hhmm, fecha) => cobro({
    client_request_id: 'cola-1',
    captured_at: new Date(instanteLocal(hhmm, fecha)).toISOString(),
  })
  const sincronizar = (hhmm, fecha) => scan(capturado(hhmm, fecha), DIFERIDO)

  it('un cobro en línea no guarda momento de captura', async () => {
    await scan(cobro())
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ captured_at: null }))
  })

  it('el momento de captura se guarda', async () => {
    relojLocal('20:00')
    await sincronizar('13:00')
    const guardado = repo.insertPurchase.mock.calls[0][0].captured_at
    expect(guardado.toISOString()).toBe(new Date(instanteLocal('13:00')).toISOString())
  })

  /* 🚨 El servicio se resuelve contra la hora del COBRO. Uno capturado a las
     13:00 que sube a las 20:00 es Comida, no Cena — si no, se factura el
     servicio equivocado. */
  it('el horario se busca con la hora en que se cobró', async () => {
    relojLocal('20:00')
    await sincronizar('13:00')
    expect(repo.serviceBySchedule).toHaveBeenCalledWith(CLIENTE, 2, '13:00', EMPLEADO.id)
  })

  /* Y el DÍA también: una cena capturada el martes 23:30 que sincroniza el
     miércoles 00:30 cuenta en el límite del martes. */
  it('el límite diario cuenta contra el día en que se cobró', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 1, weekly_limit: 0 })
    relojLocal('00:30', '2026-03-11')
    await sincronizar('23:30', '2026-03-10')
    expect(repo.countPurchases).toHaveBeenCalledWith(
      EMPLEADO.id, 2, '2026-03-10', true, TZ_OFFSET_H)
  })

  // El ticket de un cobro encolado debe decir cuándo se sirvió
  it('la respuesta trae la hora del cobro, no la del envío', async () => {
    relojLocal('20:00')
    const r = await sincronizar('13:00')
    expect(r.timestamp).toBe(new Date(instanteLocal('13:00')).toISOString())
  })

  /* 🚨 Una cola atorada semanas insertaría dentro de un mes YA FACTURADO. Fuera
     de la ventana el cobro NO se pierde: se descarta el momento y la fila cae
     en "ahora", donde alguien la va a ver desfasada. */
  it('una captura demasiado vieja se descarta y el cobro sigue', async () => {
    const r = await scan(cobro({
      client_request_id: 'k',
      captured_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    }), DIFERIDO)
    expect(r.status).toBe('approved')
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ captured_at: null }))
  })

  // Un reloj adelantado empujaría el cobro a un día con el límite intacto
  it('un reloj adelantado de más también se descarta', async () => {
    await scan(cobro({
      client_request_id: 'k',
      captured_at: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    }), DIFERIDO)
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ captured_at: null }))
  })

  it.each([['ayer'], [''], [null], [{}]])(
    'una fecha ilegible (%s) no tumba el cobro', async (v) => {
      expect((await scan(cobro({ client_request_id: 'k', captured_at: v }), DIFERIDO)).status)
        .toBe('approved')
    })

  /* 🚨 LO QUE EL COBRO EN VIVO NO PUEDE HACER. Antes bastaba una bandera en el
     cuerpo; hoy la capacidad vive en /cobro/sync y no existe aquí. Sin estas
     dos, partir la ruta no sirve de nada: el camino viejo seguiría abierto. */
  it('el cobro en vivo IGNORA captured_at: no se puede fechar hacia atrás', async () => {
    const ayer = new Date(Date.now() - 86_400_000).toISOString()
    await scan(cobro({ client_request_id: 'k', captured_at: ayer }))
    expect(repo.insertPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ captured_at: null }))
  })

  it('el cobro en vivo NO puede marcar excedente', async () => {
    repo.serviceAccess.mockResolvedValue({ enabled: 1, daily_limit: 1, weekly_limit: 0 })
    repo.countPurchases.mockResolvedValue({ cnt: 1 })
    const r = await scan(cobro({ client_request_id: 'k', captured_at: new Date().toISOString() }))
    expect(r).toMatchObject({ status: 'rejected', reason: 'Límite diario alcanzado (1)' })
    expect(repo.insertPurchase).not.toHaveBeenCalled()
  })
})

/* ── LA COPIA LOCAL DEL KIOSCO ────────────────────────────────────────────
   Lo que la terminal se lleva para poder cobrar sin red.

   🔑 Manda el RESULTADO de la regla de acceso, no la regla. Si en vez de esto
   se copiara `elegirServicio` al navegador habría dos autoridades sobre quién
   come, y la diferencia solo aparecería al sincronizar — con la persona ya
   comida. Por eso el último bloque compara las dos decisiones.

   El escenario es Demo Company A en pequeño: Personal y Sores comparten franja, y
   Sores exige alta. Es donde ya falló en producción.                        */
describe('copia local para operar sin red', () => {
  const EMPLEADOS = [
    { id: 7,  employee_number: '70000001', name: 'Juan Pérez' },
    { id: 12, employee_number: '70000045', name: 'Ana López' },
  ]
  const SERVICIOS = [
    { service_type_id: 2, requires_access: 0, name: 'Desayuno Personal', price: 45 },
    { service_type_id: 3, requires_access: 1, name: 'Desayuno Sores',    price: 30 },
  ]
  const HORARIOS = [
    { service_type_id: 2, day_of_week: 2, start_time: '09:00', end_time: '11:00' },
    { service_type_id: 3, day_of_week: 2, start_time: '09:00', end_time: '11:00' },
  ]
  const ACCESOS = [
    { employee_id: 12, service_type_id: 3, enabled: 1 },   // Ana es de Sores
    { employee_id: 12, service_type_id: 2, enabled: 0 },   // y tiene Personal bloqueado
  ]

  beforeEach(() => {
    vi.spyOn(repo, 'empleadosActivos').mockResolvedValue(EMPLEADOS)
    vi.spyOn(repo, 'serviciosContratados').mockResolvedValue(SERVICIOS)
    vi.spyOn(repo, 'horariosDe').mockResolvedValue(HORARIOS)
    vi.spyOn(repo, 'accesosDe').mockResolvedValue(ACCESOS)
    vi.spyOn(repo, 'metodosDe').mockResolvedValue([
      { method: 'employee_number', enabled: 1 },
      { method: 'biometric',       enabled: 0 },
    ])
    vi.spyOn(repo, 'impresionDe').mockResolvedValue({ silent_print: 1, print_ticket: 0 })
    vi.spyOn(repo, 'dispositivoDe').mockResolvedValue(null)
  })

  /* 🚨 La configuración de la PANTALLA, no solo los datos del cobro. Sin esto,
     una terminal que abre el día sin señal se queda sin ningún método y
     anuncia "no hay métodos de cobro habilitados" — y con eso la copia y la
     cola no sirven de nada, porque no hay dónde teclear un número. */
  it('lleva los métodos HABILITADOS de la unidad', async () => {
    const c = await copiaLocal(CLIENTE)
    expect(c.metodos).toEqual([{ key: 'employee_number', enabled: 1 }])
  })

  it('lleva cómo imprime la unidad', async () => {
    expect((await copiaLocal(CLIENTE)).impresion)
      .toEqual({ silent_print: 1, print_ticket: 0 })
  })

  /* Una unidad sin fila de impresión no debe quedarse sin ticket por omisión:
     el default de la base es imprimir, y la copia dice lo mismo. */
  it('sin fila de impresión asume que sí imprime', async () => {
    repo.impresionDe.mockResolvedValue(null)
    expect((await copiaLocal(CLIENTE)).impresion)
      .toEqual({ silent_print: 1, print_ticket: 1 })
  })

  /* El kiosco decide con esto si el ticket lleva precio cuando no hay red (dual simple: no). Van los datos
     crudos de la fila; la regla no se copia al servidor. */
  it('lleva los datos de la unidad que deciden el ticket, crudos y sin regla', async () => {
    repo.impresionDe.mockResolvedValue({
      silent_print: 1, print_ticket: 1, type: 'comedor,hospital', comanda_mode: 'simple', uses_census: 0,
    })
    const c = await copiaLocal(CLIENTE)
    expect(c.unidad).toEqual({ type: 'comedor,hospital', comanda_mode: 'simple', uses_census: 0 })
    expect(c.impresion).toEqual({ silent_print: 1, print_ticket: 1 })
  })

  it('sin fila de la unidad NO inventa el bloque', async () => {
    repo.impresionDe.mockResolvedValue(null)
    expect((await copiaLocal(CLIENTE)).unidad).toBeUndefined()
  })

  it('exige empresa', async () => {
    await expect(copiaLocal(null)).rejects.toMatchObject({ status: 400 })
  })

  it('lleva empleados, servicios con precio y horarios', async () => {
    const c = await copiaLocal(CLIENTE)
    expect(c.empleados).toEqual([
      { id: 7, numero: '70000001', nombre: 'Juan Pérez' },
      { id: 12, numero: '70000045', nombre: 'Ana López' },
    ])
    expect(c.servicios).toContainEqual({ id: 3, nombre: 'Desayuno Sores', precio: 30 })
    expect(c.horarios).toContainEqual({ servicio: 2, dia: 2, inicio: '09:00', fin: '11:00' })
  })

  /* 🚨 Un servicio con `requires_access` NO es abierto. Si se colara ahí, los
     empleados sin fila lo heredarían — que es exactamente el hueco por el que
     37 altas nuevas alcanzaron un servicio de cuatro personas. */
  it('los servicios que exigen alta quedan fuera de los abiertos', async () => {
    const c = await copiaLocal(CLIENTE)
    expect(c.abiertos).toEqual([2])
  })

  it('separa lo autorizado a nombre propio de lo bloqueado', async () => {
    const { acceso } = await copiaLocal(CLIENTE)
    expect(acceso[12]).toEqual({ propios: [3], bloqueados: [2] })
  })

  /* Los abiertos van UNA vez, no por empleado: quien no tiene fila propia ni
     bloqueo no aparece. Con 195 empleados eso es la diferencia entre una copia
     manejable y una que repite lo mismo 195 veces. */
  it('quien no tiene ninguna fila no ocupa espacio', async () => {
    const { acceso } = await copiaLocal(CLIENTE)
    expect(acceso[7]).toBeUndefined()
  })

  it('trae cuándo se generó, para poder saber si envejeció', async () => {
    expect(Date.parse((await copiaLocal(CLIENTE)).generada_en)).not.toBeNaN()
  })

  /* ── El aparato de cobro en la copia ────────────────────────────────────
     Va en la copia para que una terminal sin señal sepa que TIENE lector: sin
     eso no podría distinguir "esta unidad no tiene aparato configurado" de "el
     puente no responde", y mandaría a revisar la máquina equivocada. */
  describe('el aparato de la unidad', () => {
    const APARATO = {
      id: 3, tipo: 'hikvision-isapi', ip: '192.168.1.50', puerto: 80,
      usuario: 'admin', clave: 'secreta', minors: '75',
    }

    it('no aparece cuando la unidad no tiene aparato', async () => {
      expect(await copiaLocal(CLIENTE)).not.toHaveProperty('dispositivo')
    })

    it('lleva a qué aparato hablarle', async () => {
      repo.dispositivoDe.mockResolvedValue(APARATO)
      expect((await copiaLocal(CLIENTE)).dispositivo).toEqual({
        tipo: 'hikvision-isapi', ip: '192.168.1.50', puerto: 80,
        usuario: 'admin', minors: '75',
      })
    })

    /* 🚨 LA prueba de esta sección. La copia se guarda en localStorage y esa
       credencial es hoy la cuenta admin del aparato: abre enrolar, borrar y la
       puerta. Si un día alguien la agrega "para que funcione sin red", que
       falle aquí y se tome la decisión a propósito. */
    it('🚨 NUNCA lleva la contraseña: la copia se guarda en disco', async () => {
      repo.dispositivoDe.mockResolvedValue(APARATO)
      const copia = await copiaLocal(CLIENTE)
      expect(copia.dispositivo).not.toHaveProperty('clave')
      expect(JSON.stringify(copia)).not.toContain('secreta')
    })
  })
})

/* ── El aparato CON contraseña, para configurar el puente ─────────────────
   Camino aparte del de la copia, y esa separación es el diseño: esto se pide
   al abrir la pantalla y vive en memoria; la copia se guarda en disco. */
describe('dispositivoDe (con credencial)', () => {
  const { dispositivoDe } = require('../services/cobro.service')

  it('entrega la credencial para que el kiosco configure el puente', async () => {
    vi.spyOn(repo, 'dispositivoDe').mockResolvedValue({
      id: 3, tipo: 'hikvision-isapi', ip: '192.168.1.50', puerto: 80,
      usuario: 'admin', clave: 'secreta', minors: '75,38',
    })
    expect(await dispositivoDe(9)).toEqual({
      tipo: 'hikvision-isapi', ip: '192.168.1.50', puerto: 80,
      usuario: 'admin', clave: 'secreta', minors: '75,38',
    })
  })

  /* null, no un error: "esta unidad no tiene lector" es un ESTADO de la
     pantalla, no una falla. Un error se pintaría como problema de red. */
  it('sin aparato devuelve null, no truena', async () => {
    vi.spyOn(repo, 'dispositivoDe').mockResolvedValue(undefined)
    expect(await dispositivoDe(9)).toBeNull()
  })

  /* Una clave NULL en la base tiene que llegar como cadena vacía: el puente
     hace `clave || ''`, pero mandar null desde aquí lo dejaría en manos de
     cómo serialice cada capa. */
  it('sin contraseña guardada manda cadena vacía', async () => {
    vi.spyOn(repo, 'dispositivoDe').mockResolvedValue({
      tipo: 'hikvision-isapi', ip: '10.0.0.5', puerto: 80,
      usuario: 'admin', clave: null, minors: '75',
    })
    expect((await dispositivoDe(9)).clave).toBe('')
  })

  it('exige empresa', async () => {
    await expect(dispositivoDe(null)).rejects.toMatchObject({ status: 400 })
  })
})

/* ── CABLEADO: la terminal decide IGUAL que la central ────────────────────
   No basta con que cada lado esté bien por su cuenta. Lo que importa es que
   den la misma respuesta, porque la diferencia no se ve hasta sincronizar.  */
describe('el kiosco y la central deciden lo mismo', () => {
  const franjaMartes = { dia: 2, hora: '09:30' }

  beforeEach(() => {
    vi.spyOn(repo, 'empleadosActivos').mockResolvedValue([
      { id: 7,  employee_number: '70000001', name: 'Juan Pérez' },
      { id: 12, employee_number: '70000045', name: 'Ana López' },
    ])
    vi.spyOn(repo, 'serviciosContratados').mockResolvedValue([
      { service_type_id: 2, requires_access: 0, name: 'Desayuno Personal', price: 45 },
      { service_type_id: 3, requires_access: 1, name: 'Desayuno Sores',    price: 30 },
    ])
    vi.spyOn(repo, 'horariosDe').mockResolvedValue([
      { service_type_id: 2, day_of_week: 2, start_time: '09:00', end_time: '11:00' },
      { service_type_id: 3, day_of_week: 2, start_time: '09:00', end_time: '11:00' },
    ])
    vi.spyOn(repo, 'accesosDe').mockResolvedValue([
      { employee_id: 12, service_type_id: 3, enabled: 1 },
      { employee_id: 12, service_type_id: 2, enabled: 0 },
    ])
    vi.spyOn(repo, 'metodosDe').mockResolvedValue([{ method: 'employee_number', enabled: 1 }])
    vi.spyOn(repo, 'impresionDe').mockResolvedValue({ silent_print: 1, print_ticket: 1 })
    vi.spyOn(repo, 'dispositivoDe').mockResolvedValue(null)
  })

  // Lo que la central respondería a las 09:30 de un martes, para cada persona
  const enLinea = async (empleado, candidatos, como = {}) => {
    repo.findByNumber.mockResolvedValue({ ...EMPLEADO, ...empleado })
    repo.serviceBySchedule.mockResolvedValue(candidatos)
    repo.getService.mockImplementation(async (id) =>
      id === 3 ? { id: 3, name: 'Desayuno Sores', price: 30, active: 1 }
               : { id: 2, name: 'Desayuno Personal', price: 45, active: 1 })
    repo.contractedService.mockImplementation(async (_c, id) =>
      ({ id: 99, requires_access: id === 3 ? 1 : 0 }))
    repo.serviceAccess.mockImplementation(async (empId, svcId) =>
      (empId === 12 && svcId === 3) ? { enabled: 1, daily_limit: 0, weekly_limit: 0 }
      : (empId === 12 && svcId === 2) ? { enabled: 0, daily_limit: 0, weekly_limit: 0 }
      : null)
    relojLocal('09:30')
    // Por default cobra por número; el facial pasa su propio identificador.
    return scan(cobro({ identifier: empleado.employee_number, ...como }))
  }

  it('a quien no tiene fila propia, los dos le dan el servicio abierto', async () => {
    const copia = await copiaLocal(CLIENTE)
    const local  = resolverCobro(copia, { numero: '70000001', ...franjaMartes })
    const central = await enLinea(
      { id: 7, employee_number: '70000001', name: 'Juan Pérez' },
      [{ service_type_id: 2, requires_access: 0, enabled: null },
       { service_type_id: 3, requires_access: 1, enabled: null }])

    expect(local.service_name).toBe('Desayuno Personal')
    expect(central.service_name).toBe(local.service_name)
    expect(central.price).toBe(local.price)
  })

  /* 🚨 El caso que rompió en producción: dos servicios en la misma franja y la
     persona con el suyo autorizado. Si el kiosco eligiera distinto, cobraría
     $45 en vez de $30 — o rechazaría a quien sí puede comer. */
  /* 🚨 FACIAL: el kiosco traduce el consecutivo contra su copia y la central
     contra la base. Si uno de los dos cayera al número de empleado —o casara
     distinto— la misma cara cobraría a personas distintas según si hubo red. */
  it('el consecutivo del lector lleva a la MISMA persona en los dos', async () => {
    repo.empleadosActivos.mockResolvedValue([
      { id: 7,  employee_number: '70000001', name: 'Juan Pérez', external_employee_id: null },
      { id: 12, employee_number: '70000045', name: 'Ana López',  external_employee_id: '5' },
    ])
    const copia = await copiaLocal(CLIENTE)
    const local = resolverCobro(copia, { facialId: '5', ...franjaMartes })

    repo.findByFacialId.mockResolvedValue(
      { ...EMPLEADO, id: 12, employee_number: '70000045', name: 'Ana López' })
    const central = await enLinea(
      { id: 12, employee_number: '70000045', name: 'Ana López' },
      [{ service_type_id: 2, requires_access: 0, enabled: 0 },
       { service_type_id: 3, requires_access: 1, enabled: 1 }],
      { identifier: '5', method: 'external_device' })

    expect(local.employee_number).toBe('70000045')
    expect(central.employee_number).toBe(local.employee_number)
    expect(central.service_name).toBe(local.service_name)
    expect(central.price).toBe(local.price)
  })

  /* El rechazo por falta de correspondencia se explica IGUAL con red y sin
     ella: quien está en la fila no tiene por qué notar si hubo enlace. */
  it('sin correspondencia, los dos lo dicen con el mismo texto', async () => {
    repo.empleadosActivos.mockResolvedValue([
      { id: 7, employee_number: '70000001', name: 'Juan Pérez', external_employee_id: null },
    ])
    const copia = await copiaLocal(CLIENTE)
    const local = resolverCobro(copia, { facialId: '77', ...franjaMartes })

    repo.findByFacialId.mockResolvedValue(null)
    const central = await scan(cobro({ identifier: '77', method: 'external_device' }))

    expect(local.status).toBe('rejected')
    expect(central.status).toBe('rejected')
    expect(local.reason).toBe(central.reason)
    expect(local.reason).toBe(SIN_CORRESPONDENCIA_KIOSCO)
  })

  it('a la persona de Sores, los dos le dan el suyo', async () => {
    const copia = await copiaLocal(CLIENTE)
    const local  = resolverCobro(copia, { numero: '70000045', ...franjaMartes })
    const central = await enLinea(
      { id: 12, employee_number: '70000045', name: 'Ana López' },
      [{ service_type_id: 2, requires_access: 0, enabled: 0 },
       { service_type_id: 3, requires_access: 1, enabled: 1 }])

    expect(local.service_name).toBe('Desayuno Sores')
    expect(central.service_name).toBe(local.service_name)
    expect(central.price).toBe(local.price)
  })
})

/* ── EL RELOJ: kiosco y servidor tienen que leer la misma hora ────────────
   De esto depende QUÉ SERVICIO corre. El servidor corre el instante por el
   offset de la unidad (`localNow`); el kiosco hace lo mismo con el offset que
   viene DENTRO de la copia. Si divergieran, la terminal elegiría el servicio
   de otra franja y lo encolaría con ese precio — y nadie lo vería hasta
   conciliar. Es el mismo error que persigue lib/sqlDates, por otra puerta. */
describe('el kiosco lee la misma hora que el servidor', () => {
  const { localNow, nowHHMM } = require('../lib/dates')
  const copia = { timezone_offset: TZ_OFFSET_H }

  it.each([['09:30'], ['13:00'], ['22:30'], ['00:15']])(
    'a las %s de la unidad coinciden el día y la hora', (hhmm) => {
      relojLocal(hhmm)
      const kiosco = momentoLocal(copia)
      expect(kiosco.hora).toBe(nowHHMM(TZ_OFFSET_H))
      expect(kiosco.dia).toBe(localNow(TZ_OFFSET_H).getUTCDay())
    })

  /* 🚨 El borde que importa: pasada la medianoche UTC, en México sigue siendo
     el día anterior. Sin correr el offset, el kiosco leería la franja de
     horarios del día siguiente. */
  it('pasada la medianoche UTC los dos siguen en el día local anterior', () => {
    relojLocal('22:30')                      // martes 22:30 local = miércoles UTC
    expect(momentoLocal(copia).dia).toBe(2)  // martes
    expect(momentoLocal(copia).dia).toBe(localNow(TZ_OFFSET_H).getUTCDay())
    expect(new Date().getUTCDay()).toBe(3)   // lo que diría sin offset
  })
})
