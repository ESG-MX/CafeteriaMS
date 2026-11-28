import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   VENTANAS DE SERVICIO Y CAPTURA DE COMANDAS.

   Es el módulo con más reglas de negocio del sistema y el que más duele si se
   rompe: si la ventana cierra mal, cocina se queda sin el conteo del día.

   ⚠️ Por qué createRequire y no vi.mock: el servidor es CommonJS, y `vi.mock`
   solo intercepta imports ESM de la propia prueba — NO los require() internos
   de un módulo CJS. El servicio seguiría usando el repositorio real y le
   pegaría a Azure SQL. Con createRequire cargamos repo y servicio desde el
   MISMO caché de Node, así que espiar los métodos del repo sí llega al
   servicio. Estas pruebas no tocan la base y corren en milisegundos.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/comandas.repo')
const { getWindowsView, saveWindows, createComanda, createColacion, createServicioBulk,
        confirmComandas, setService, listComandas, listHistory } = require('./comandas.service.js')

// Unidad de prueba: hospital en UTC-6, modo simple (cama + dieta).
const HOSPITAL = { id: 1, type: 'hospital', comanda_mode: 'simple', timezone_offset: -6 }

// Congela el reloj a una hora local concreta de la unidad (UTC-6).
// Se suma el desfase en milisegundos, no concatenando texto: a las 23:00
// locales "23+6" daría "29:00", una fecha inválida, y la prueba de captura
// nocturna quedaría verde por accidente.
const TZ_OFFSET_H = -6
function relojLocal(hhmm, fecha = '2026-03-10') {
  const [h, m] = hhmm.split(':').map(Number)
  const utc = new Date(`${fecha}T00:00:00Z`).getTime()
    + (h * 60 + m) * 60_000        // hora local del día
    - TZ_OFFSET_H * 3_600_000      // → UTC
  vi.setSystemTime(new Date(utc))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(repo, 'getClient').mockResolvedValue(HOSPITAL)
  vi.spyOn(repo, 'getClientTimezone').mockResolvedValue({ timezone_offset: -6 })
  vi.spyOn(repo, 'getMealWindowRows').mockResolvedValue([])   // sin config → defaults
  vi.spyOn(repo, 'upsertMealWindow').mockResolvedValue(undefined)
  vi.spyOn(repo, 'findDiet').mockResolvedValue({ id: 7, name: 'Blanda' })
  vi.spyOn(repo, 'insertComanda').mockResolvedValue({ lastID: 99 })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()   // devuelve los métodos reales al repositorio
})

describe('cálculo de la ventana de captura', () => {
  it('sin configurar usa los defaults (comida 13:00, cierra 1 h antes)', async () => {
    relojLocal('08:00')
    const w = await getWindowsView(1)
    expect(w.comida.start_time).toBe('13:00')
    expect(w.comida.lead_minutes).toBe(60)
    expect(w.comida.deadline_label).toBe('12:00')
    expect(w.comida.lead_label).toBe('1 h')
  })

  it('respeta el margen configurado por la unidad', async () => {
    relojLocal('08:00')
    repo.getMealWindowRows.mockResolvedValue([
      { meal: 'comida', start_time: '13:00', lead_minutes: 120 },
    ])
    const w = await getWindowsView(1)
    expect(w.comida.deadline_label).toBe('11:00')
    expect(w.comida.lead_label).toBe('2 h')   // el texto sigue al valor real
  })

  it('formatea márgenes que no son horas exactas', async () => {
    relojLocal('08:00')
    repo.getMealWindowRows.mockResolvedValue([
      { meal: 'cena', start_time: '19:00', lead_minutes: 90 },
      { meal: 'desayuno', start_time: '07:00', lead_minutes: 45 },
    ])
    const w = await getWindowsView(1)
    expect(w.cena.lead_label).toBe('1 h 30 min')
    expect(w.desayuno.lead_label).toBe('45 min')
  })

  it('sin margen (0) no inventa texto: la captura llega hasta la hora del servicio', async () => {
    relojLocal('08:00')
    repo.getMealWindowRows.mockResolvedValue([
      { meal: 'comida', start_time: '13:00', lead_minutes: 0 },
    ])
    const w = await getWindowsView(1)
    expect(w.comida.deadline_label).toBe('13:00')
    expect(w.comida.lead_label).toBeNull()
  })

  it('is_open cambia al cruzar la hora límite', async () => {
    relojLocal('11:59')
    expect((await getWindowsView(1)).comida.is_open).toBe(true)
    relojLocal('12:01')
    expect((await getWindowsView(1)).comida.is_open).toBe(false)
  })
})

describe('guardar ventanas', () => {
  it('ignora horas con formato inválido en vez de guardar basura', async () => {
    await saveWindows(1, { comida: { start_time: '13-00', lead_minutes: 60 } })
    expect(repo.upsertMealWindow).not.toHaveBeenCalled()
  })

  it('un margen negativo se normaliza a 0', async () => {
    await saveWindows(1, { cena: { start_time: '19:00', lead_minutes: -30 } })
    expect(repo.upsertMealWindow).toHaveBeenCalledWith(1, 'cena', '19:00', 0)
  })

  it('un margen no numérico cae al default de 60', async () => {
    await saveWindows(1, { cena: { start_time: '19:00', lead_minutes: 'abc' } })
    expect(repo.upsertMealWindow).toHaveBeenCalledWith(1, 'cena', '19:00', 60)
  })
})

/* ── El reloj asigna el servicio (unidades con `auto_meal`) ───────────────
   Petición de Demo Company C: el capturista ya no elige el tiempo de comida. Si
   registra a un paciente a las 11:00, cuenta para comida. Antes esto era un
   BLOQUEO (elegías mal y te rechazaba); ahora es una ASIGNACIÓN, así que la
   comanda nunca puede caer en una ventana cerrada ni en una fecha pasada.

   ⚠️ Va por UNIDAD (`clients.auto_meal`), NO por formato de captura. El
   formato detallado es general y otros clientes pueden adoptarlo sin heredar
   lo que se pactó con Demo Company C; por eso la unidad de prueba aquí es `simple`
   con la bandera encendida — deja claro que las dos cosas son independientes.

   Defaults en juego: desayuno cierra 06:00 · comida 12:00 · cena 18:00.
─────────────────────────────────────────────────────────────────────────── */
describe('el reloj asigna el servicio (auto_meal = 1)', () => {
  const comanda = (extra = {}) => ({ client_id: 1, diet_id: 7, bed_number: '12A', ...extra })
  const CAPTURISTA = { role: 'comandas', id: 5, username: 'cap' }
  const guardado = () => repo.insertComanda.mock.calls.at(-1)[0]

  beforeEach(() => { repo.getClient.mockResolvedValue({ ...HOSPITAL, auto_meal: 1 }) })

  it.each([
    ['05:00', 'desayuno'],
    ['06:00', 'desayuno'],   // el minuto del cierre todavía cuenta
    ['06:01', 'comida'],
    ['11:00', 'comida'],     // el caso que pidió el cliente
    ['12:30', 'cena'],
    ['17:59', 'cena'],
  ])('a las %s registra %s de hoy', async (hora, esperado) => {
    relojLocal(hora)
    const r = await createComanda(CAPTURISTA, comanda())
    expect(r.meal).toBe(esperado)
    expect(r.service_date).toBe('2026-03-10')
    expect(guardado().meal).toBe(esperado)
  })

  /* ── Adelantarse al siguiente servicio (ago-2026) ──────────────────────
     Petición operativa: si terminan el desayuno a las 5:30, no tienen por qué
     esperar a las 6:01 para empezar la comida. La regla es SOLO HACIA ADELANTE:
     `meal` elige la PRÓXIMA ocurrencia de ese servicio, nunca una pasada. Así
     se conserva lo que la bandera garantiza —ninguna comanda en ventana
     cerrada— sin obligar a trabajar al ritmo del reloj. */
  it('a las 05:00 puede adelantarse a la comida de hoy', async () => {
    relojLocal('05:00')
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'comida' }))
    expect(r.meal).toBe('comida')
    expect(r.service_date).toBe('2026-03-10')
  })

  it('puede saltarse hasta la cena del mismo día', async () => {
    relojLocal('05:00')
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'cena' }))
    expect(r).toMatchObject({ meal: 'cena', service_date: '2026-03-10' })
  })

  /* 🚨 Hacia atrás NO: a las 11:00 el desayuno ya cerró, así que pedirlo cae en
     el de MAÑANA. Sin esto, la bandera dejaría de garantizar que nada entra a
     una ventana cerrada — que es justo lo que el vale existe para permitir. */
  it('pedir un servicio ya cerrado va al de MAÑANA, no al de hoy', async () => {
    relojLocal('11:00')
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'desayuno' }))
    expect(r).toMatchObject({ meal: 'desayuno', service_date: '2026-03-11' })
  })

  it('el minuto del cierre todavía deja capturar ese servicio', async () => {
    relojLocal('06:00')
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'desayuno' }))
    expect(r.service_date).toBe('2026-03-10')
  })

  // Con los tres cerrados, adelantarse sigue funcionando dentro de mañana.
  it('de noche, elegir cena da la de mañana', async () => {
    relojLocal('19:00')
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'cena' }))
    expect(r).toMatchObject({ meal: 'cena', service_date: '2026-03-11' })
  })

  it('cuando ya cerraron los tres, pasa al desayuno del día siguiente', async () => {
    relojLocal('19:00')
    const r = await createComanda(CAPTURISTA, comanda())
    expect(r.meal).toBe('desayuno')
    expect(r.service_date).toBe('2026-03-11')
    expect(guardado().service_date).toBe('2026-03-11')
  })

  /* La FECHA nunca se acepta del body: siempre la deriva el servidor. Lo que sí
     cambió en ago-2026 es el SERVICIO — ver el bloque "adelantarse" abajo. */
  it('nunca acepta la fecha que mande el cliente', async () => {
    relojLocal('11:00')
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'cena', service_date: '2026-03-20' }))
    expect(r.service_date).toBe('2026-03-10')   // hoy, no la del body
  })

  it('sin servicio en el body, manda el reloj', async () => {
    relojLocal('11:00')
    expect((await createComanda(CAPTURISTA, comanda())).meal).toBe('comida')
  })

  it('un servicio inválido cae en el del reloj, no truena', async () => {
    relojLocal('11:00')
    expect((await createComanda(CAPTURISTA, comanda({ meal: 'merienda' }))).meal).toBe('comida')
  })

  it('ya no se puede capturar en el pasado: la fecha no se acepta del body', async () => {
    relojLocal('08:00')
    const r = await createComanda(CAPTURISTA, comanda({ service_date: '2026-03-09' }))
    expect(r.service_date).toBe('2026-03-10')
  })

  it('sigue los horarios configurados por la unidad, no los defaults', async () => {
    // Comida cierra 2 h antes (11:00): a las 11:30 ya toca cena
    repo.getMealWindowRows.mockResolvedValue([
      { meal: 'comida', start_time: '13:00', lead_minutes: 120 },
    ])
    relojLocal('11:30')
    expect((await createComanda(CAPTURISTA, comanda())).meal).toBe('cena')
  })

  it('ordena por hora de cierre real, no por el orden nominal de los servicios', async () => {
    // Unidad rara: la cena se sirve antes que la comida. A las 10:00 la primera
    // ventana abierta es la de CENA (cierra 11:00), no la de comida (14:00).
    repo.getMealWindowRows.mockResolvedValue([
      { meal: 'desayuno', start_time: '07:00', lead_minutes: 60 },   // cierra 06:00
      { meal: 'cena',     start_time: '12:00', lead_minutes: 60 },   // cierra 11:00
      { meal: 'comida',   start_time: '15:00', lead_minutes: 60 },   // cierra 14:00
    ])
    relojLocal('10:00')
    expect((await createComanda(CAPTURISTA, comanda())).meal).toBe('cena')
  })

  it('super_admin cae en el mismo servicio que todos (ya no hay override)', async () => {
    relojLocal('12:30')
    const r = await createComanda({ role: 'super_admin', id: 1, username: 'operador' }, comanda())
    expect(r.meal).toBe('cena')
  })
})

/* ── Sin la bandera: el bloqueo por hora sigue vivo ───────────────────────
   Las unidades con `auto_meal = 0` (el DEFAULT, ej. Demo Simple) NO cambiaron:
   el capturista elige servicio y fecha, y si la ventana ya cerró se rechaza.
   Este bloque existe para que el cambio de Demo Company C no se derrame a los
   demás clientes sin que nadie se entere.
─────────────────────────────────────────────────────────────────────────── */
describe('sin auto_meal (default): se elige y se bloquea', () => {
  const comanda = (extra = {}) => ({ client_id: 1, diet_id: 7, meal: 'comida', bed_number: '12A', ...extra })
  const CAPTURISTA = { role: 'comandas', id: 5, username: 'cap' }

  it('respeta el servicio elegido aunque el reloj diga otro', async () => {
    relojLocal('05:00')   // con auto_meal esto sería desayuno
    const r = await createComanda(CAPTURISTA, comanda({ meal: 'comida' }))
    expect(r.meal).toBe('comida')
  })

  it('el formato detallado NO enciende la regla por sí solo', async () => {
    // La trampa que motivó separar formato y bandera: `detailed` es general.
    repo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed' })
    relojLocal('05:00')
    const r = await createComanda(CAPTURISTA, {
      client_id: 1, diet_id: 7, meal: 'comida',
      patient_name: 'Ana Ruiz', birth_date: '1990-01-01',
      department: 'Medicina Interna', consistency: 'Normal',
    })
    expect(r.meal).toBe('comida')   // el elegido, no el del reloj (desayuno)
  })

  it('deja capturar antes del límite', async () => {
    relojLocal('11:00')
    await expect(createComanda(CAPTURISTA, comanda())).resolves.toBeTruthy()
    expect(repo.insertComanda).toHaveBeenCalled()
  })

  it('rechaza después del límite, diciendo la hora real de cierre', async () => {
    relojLocal('12:30')
    await expect(createComanda(CAPTURISTA, comanda()))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('12:00') })
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('el mensaje de rechazo usa el margen configurado, no un "1 h" fijo', async () => {
    relojLocal('12:30')
    repo.getMealWindowRows.mockResolvedValue([
      { meal: 'comida', start_time: '13:00', lead_minutes: 120 },
    ])
    await expect(createComanda(CAPTURISTA, comanda()))
      .rejects.toMatchObject({ message: expect.stringContaining('2 h antes del servicio') })
  })

  it('NO bloquea si la comanda es para un día futuro (captura nocturna)', async () => {
    relojLocal('23:00')
    await expect(createComanda(CAPTURISTA, comanda({ service_date: '2026-03-11' })))
      .resolves.toBeTruthy()
  })

  it('super_admin hace override del límite', async () => {
    relojLocal('12:30')
    await expect(createComanda({ role: 'super_admin', id: 1, username: 'operador' }, comanda()))
      .resolves.toBeTruthy()
  })

  it('nunca deja capturar para una fecha pasada', async () => {
    relojLocal('08:00')
    await expect(createComanda(CAPTURISTA, comanda({ service_date: '2026-03-09' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('pasada') })
  })

  it('rechaza un servicio que no existe', async () => {
    relojLocal('08:00')
    await expect(createComanda(CAPTURISTA, comanda({ meal: 'merienda' })))
      .rejects.toMatchObject({ status: 400, message: 'Servicio no válido' })
  })
})

describe('la vista de ventanas anuncia lo que se capturaría', () => {
  it('expone `current` para que la pantalla no repita la regla', async () => {
    relojLocal('11:00')
    const w = await getWindowsView(1)
    expect(w.current).toMatchObject({
      meal: 'comida', service_date: '2026-03-10',
      rollover: false, deadline_label: '12:00',
    })
  })

  it('marca rollover cuando ya es para mañana', async () => {
    relojLocal('19:00')
    const w = await getWindowsView(1)
    expect(w.current).toMatchObject({
      meal: 'desayuno', service_date: '2026-03-11', rollover: true,
    })
  })
})

describe('validación de la comanda', () => {
  // HOSPITAL es `simple` (formato manual), así que aquí el servicio SÍ se manda
  const base = { client_id: 1, diet_id: 7, meal: 'comida', bed_number: '12A' }
  const USER = { role: 'comandas', id: 5, username: 'cap' }
  beforeEach(() => relojLocal('08:00'))

  it('exige dieta', async () => {
    await expect(createComanda(USER, { ...base, diet_id: null }))
      .rejects.toMatchObject({ status: 400, message: 'Dieta requerida' })
  })

  /* 🚨 Una unidad 'comedor,hospital' (Demo Company E) TIENE el módulo de comandas.
     Antes `type !== 'hospital'` la rechazaba con un 400. */
  it('acepta una unidad que tiene hospital Y comedor', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor,hospital' })
    await createComanda(USER, base)
    expect(repo.insertComanda).toHaveBeenCalledTimes(1)
  })

  it('una unidad de retail tampoco es hospital', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'retail' })
    await expect(createComanda(USER, base)).rejects.toMatchObject({ status: 400 })
  })

  it('rechaza una unidad que no es hospital', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await expect(createComanda(USER, base)).rejects.toMatchObject({ status: 400 })
  })

  it('rechaza una dieta que no pertenece a la unidad ni es global', async () => {
    repo.findDiet.mockResolvedValue(null)
    await expect(createComanda(USER, base))
      .rejects.toMatchObject({ status: 400, message: 'Dieta no válida' })
  })

  it('en modo simple la cama es obligatoria', async () => {
    await expect(createComanda(USER, { ...base, bed_number: '  ' }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('cama') })
  })

  it('valida el formato de la cama', async () => {
    await expect(createComanda(USER, { ...base, bed_number: 'cama#$%' }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('inválido') })
  })

  describe('modo detallado (Demo Company C)', () => {
    // Con llaves a propósito: si el arrow RETORNA el mock, Vitest lo toma por
    // una función de limpieza y la ejecuta al terminar la prueba.
    beforeEach(() => { repo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed' }) })
    // Lleva `meal` porque el formato detallado NO enciende auto_meal por sí solo
    const detallada = {
      client_id: 1, diet_id: 7, meal: 'comida',
      patient_name: 'Juan Pérez', birth_date: '1980-05-20',
      department: 'Medicina Interna', consistency: 'Normal',
    }

    it('acepta una comanda completa SIN cama', async () => {
      await expect(createComanda(USER, detallada)).resolves.toBeTruthy()
    })

    it('exige el nombre del paciente', async () => {
      await expect(createComanda(USER, { ...detallada, patient_name: '' }))
        .rejects.toMatchObject({ status: 400, message: expect.stringContaining('paciente') })
    })

    it('exige área y consistencia', async () => {
      await expect(createComanda(USER, { ...detallada, department: '' }))
        .rejects.toMatchObject({ message: expect.stringContaining('Área') })
      await expect(createComanda(USER, { ...detallada, consistency: '' }))
        .rejects.toMatchObject({ message: expect.stringContaining('Consistencia') })
    })

    it('rechaza fecha de nacimiento futura', async () => {
      await expect(createComanda(USER, { ...detallada, birth_date: '2030-01-01' }))
        .rejects.toMatchObject({ message: expect.stringContaining('futura') })
    })

    it('rechaza una edad imposible (>123 años)', async () => {
      await expect(createComanda(USER, { ...detallada, birth_date: '1850-01-01' }))
        .rejects.toMatchObject({ message: expect.stringContaining('123') })
    })
  })
})

/* ── Comanda ligada al censo ─────────────────────────────────────────────
   Con `patient_id`, la identidad NO se copia del body: el servidor la resuelve
   del padrón. Así no se puede registrar una comanda a nombre de alguien que no
   está internado, ni con el nombre mal escrito respecto al censo. */
describe('comanda ligada a un paciente del censo', () => {
  const CAPTURISTA = { role: 'comandas', id: 5, username: 'cap' }
  const PACIENTE = { id: 42, name: 'Ana Ruiz', birth_date: new Date(Date.UTC(1990, 0, 15)),
                     department: 'UMAE', active: 1 }
  const conPaciente = (extra = {}) => ({ client_id: 1, diet_id: 7, meal: 'comida', patient_id: 42, ...extra })

  beforeEach(() => {
    relojLocal('08:00')
    repo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed' })
    vi.spyOn(repo, 'getPatient').mockResolvedValue(PACIENTE)
  })

  it('toma nombre, nacimiento y área del padrón, ignorando lo que mande el cliente', async () => {
    await createComanda(CAPTURISTA, conPaciente({
      patient_name: 'NOMBRE MAL ESCRITO', birth_date: '1900-01-01', department: 'Otra área',
      consistency: 'Normal',
    }))
    const g = repo.insertComanda.mock.calls.at(-1)[0]
    expect(g).toMatchObject({
      patient_id: 42, patient_name: 'Ana Ruiz', department: 'UMAE', birth_date: '1990-01-15',
    })
  })

  it('convierte la fecha en UTC (la trampa de mssql con DATE)', async () => {
    // String(Date).slice(0,10) daría "Thu Jan 15"; en local se recorrería un día
    await createComanda(CAPTURISTA, conPaciente({ consistency: 'Normal' }))
    expect(repo.insertComanda.mock.calls.at(-1)[0].birth_date).toBe('1990-01-15')
  })

  it('rechaza un paciente que no es de esta unidad', async () => {
    repo.getPatient.mockResolvedValue(null)
    await expect(createComanda(CAPTURISTA, conPaciente({ consistency: 'Normal' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('no existe') })
  })

  it('rechaza un paciente dado de baja', async () => {
    repo.getPatient.mockResolvedValue({ ...PACIENTE, active: 0 })
    await expect(createComanda(CAPTURISTA, conPaciente({ consistency: 'Normal' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('baja') })
  })

  it('sin patient_id sigue funcionando la captura a mano (patient_id null)', async () => {
    await createComanda(CAPTURISTA, {
      client_id: 1, diet_id: 7, meal: 'comida',
      patient_name: 'Luis Soto', birth_date: '1975-03-15',
      department: 'Delegación', consistency: 'Normal',
    })
    const g = repo.insertComanda.mock.calls.at(-1)[0]
    expect(g.patient_id).toBeNull()
    expect(g.patient_name).toBe('Luis Soto')
  })
})

/* ── Revisión del censo: confirmar en lote ───────────────────────────────
   La propuesta que sale del padrón NO es una comanda hasta que alguien la
   revisa. Al confirmar queda sellado quién y cuándo, y ese sello es lo que
   distingue una comanda revisada de una capturada a mano. */
describe('confirmar propuestas del censo', () => {
  const REVISOR = { role: 'comandas', id: 5, username: 'cap' }
  const PACIENTE = { id: 42, name: 'Ana Ruiz', birth_date: new Date(Date.UTC(1990, 0, 15)),
                     department: 'UMAE', active: 1 }

  beforeEach(() => {
    relojLocal('08:00')
    repo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed', auto_meal: 1 })
    vi.spyOn(repo, 'getPatient').mockResolvedValue(PACIENTE)
  })

  const fila = (extra = {}) => ({ patient_id: 42, diet_id: 7, consistency: 'Normal', ...extra })

  it('crea una comanda por fila y la marca como revisada', async () => {
    const r = await confirmComandas(REVISOR, 1, [fila(), fila()])
    expect(r.created).toBe(2)
    expect(r.errors).toEqual([])
    expect(repo.insertComanda.mock.calls.at(-1)[0]).toMatchObject({
      confirmed_by: 5, confirmed_by_name: 'cap', patient_id: 42,
    })
  })

  it('una comanda capturada a mano NO queda marcada como revisada', async () => {
    // El sello distingue lo revisado de lo tecleado; si todo naciera confirmado
    // no habría forma de saber qué pasó por la revisión.
    await createComanda(REVISOR, fila({ client_id: 1, patient_id: 42 }))
    expect(repo.insertComanda.mock.calls.at(-1)[0]).toMatchObject({
      confirmed_by: null, confirmed_by_name: null,
    })
  })

  it('una fila mala NO tumba el lote: se reporta con el nombre', async () => {
    repo.findDiet.mockResolvedValueOnce({ id: 7, name: 'Blanda' })   // 1ª bien
    repo.findDiet.mockResolvedValueOnce(null)                        // 2ª dieta inválida
    const r = await confirmComandas(REVISOR, 1, [
      fila(),
      fila({ diet_id: 999, patient_name: 'Luis Soto' }),
    ])
    expect(r.created).toBe(1)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatchObject({ name: 'Luis Soto', error: 'Dieta no válida' })
  })

  it('hereda las reglas de createComanda (paciente dado de baja)', async () => {
    repo.getPatient.mockResolvedValue({ ...PACIENTE, active: 0 })
    const r = await confirmComandas(REVISOR, 1, [fila()])
    expect(r.created).toBe(0)
    expect(r.errors[0].error).toMatch(/baja/)
  })

  it('rechaza un lote vacío', async () => {
    await expect(confirmComandas(REVISOR, 1, [])).rejects.toMatchObject({ status: 400 })
    await expect(confirmComandas(REVISOR, 1, null)).rejects.toMatchObject({ status: 400 })
  })
})

/* ── Vales: la única puerta de excepción ─────────────────────────────────
   Comida extraordinaria que el hospital autoriza POR ESCRITO (alta de
   urgencia). El papel no tiene folio, así que "quién autorizó" es lo único con
   lo que se reconcilia el cargo — por eso viaja en la comanda. */
describe('vales (ADC)', () => {
  const ADC = { role: 'adc', id: 9, username: 'adc1' }
  const PACIENTE = { id: 42, name: 'Ana Ruiz', birth_date: new Date(Date.UTC(1990, 0, 15)),
                     department: 'UMAE', active: 1 }
  const vale = (extra = {}) => ({
    client_id: 1, diet_id: 7, meal: 'comida', patient_id: 42,
    consistency: 'Normal', vale_authorized_by: 'Dra. Martínez', ...extra,
  })

  beforeEach(() => {
    // Unidad con auto_meal: sin vale el reloj mandaría, con vale manda el papel
    repo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed', auto_meal: 1 })
    vi.spyOn(repo, 'getPatient').mockResolvedValue(PACIENTE)
  })

  it('guarda quién autorizó — es el respaldo del cargo', async () => {
    relojLocal('11:00')
    await createComanda(ADC, vale())
    expect(repo.insertComanda.mock.calls.at(-1)[0].vale_authorized_by).toBe('Dra. Martínez')
  })

  /* 🔒 La excepción la abre el papel que registra QUIEN TIENE EL PERMISO DE VALES, no
     el campo del body: antes cualquier rol que capturara comandas lo mandaba y se
     saltaba la ventana y el reloj de auto_meal. */
  it('un capturista o el admin de la unidad NO abren la excepción mandando el campo', async () => {
    relojLocal('11:00')
    for (const role of ['comandas', 'admin_empresa', 'scanner', 'cocina'])
      await expect(createComanda({ role, id: 5, username: 'x' }, vale()), role)
        .rejects.toMatchObject({ status: 403 })
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('el ADC y super_admin sí', async () => {
    relojLocal('11:00')
    await createComanda({ role: 'super_admin', id: 1, username: 'b' }, vale())
    await createComanda(ADC, vale())
    expect(repo.insertComanda).toHaveBeenCalledTimes(2)
  })

  it('la confirmación en lote tampoco deja a un capturista colar el campo en una fila', async () => {
    relojLocal('11:00')
    const r = await confirmComandas({ role: 'comandas', id: 5, username: 'x' }, 1, [vale()])
    expect(r.created).toBe(0)
    expect(r.errors).toHaveLength(1)
  })

  it('respeta el servicio elegido aunque auto_meal diga otro', async () => {
    relojLocal('17:00')   // con el reloj sería cena
    const r = await createComanda(ADC, vale({ meal: 'comida' }))
    expect(r.meal).toBe('comida')
  })

  it('puede registrar un servicio cuya ventana YA cerró', async () => {
    relojLocal('13:30')   // comida cerró 12:00
    await expect(createComanda(ADC, vale({ meal: 'comida' }))).resolves.toBeTruthy()
  })

  /* 🚨 Lo que el vale abre es el PASADO: capturar un servicio cuya ventana ya
     cerró. Sin él, la misma cuenta solo puede adelantarse — a las 17:00 pedir
     desayuno cae en el de MAÑANA, no en el de hoy que cerró a las 06:00.
     Ese es el punto: la excepción la abre el papel, no el rol. */
  it('sin vale no se alcanza una ventana ya cerrada', async () => {
    relojLocal('17:00')
    const r = await createComanda(ADC, vale({ vale_authorized_by: '  ', meal: 'desayuno' }))
    expect(r.meal).toBe('desayuno')
    expect(r.service_date).toBe('2026-03-11')   // mañana; el de hoy ya cerró
  })

  it('con vale sí alcanza la ventana cerrada de hoy', async () => {
    relojLocal('17:00')
    const r = await createComanda(ADC, vale({ vale_authorized_by: 'Dra. Ruiz', meal: 'desayuno' }))
    expect(r.service_date).toBe('2026-03-10')   // hoy, aunque cerró a las 06:00
  })

  it('una comanda normal no queda marcada como vale', async () => {
    relojLocal('11:00')
    await createComanda(ADC, vale({ vale_authorized_by: '' }))
    expect(repo.insertComanda.mock.calls.at(-1)[0].vale_authorized_by).toBeNull()
  })

  it('sigue sin poder capturar en el pasado', async () => {
    relojLocal('11:00')
    await expect(createComanda(ADC, vale({ service_date: '2026-03-09' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('pasada') })
  })

  it('valida el servicio aunque venga con vale', async () => {
    relojLocal('11:00')
    await expect(createComanda(ADC, vale({ meal: 'merienda' })))
      .rejects.toMatchObject({ status: 400, message: 'Servicio no válido' })
  })
})

/* ── Cargos de facturación (1 comanda → N cargos) ────────────────────────
   Antes era UN servicio por comanda y no alcanzaba: una charola puede facturar
   varios conceptos, y la DOBLE CHAROLA es dos veces el MISMO servicio — por eso
   hay `qty` además de varias filas. */
/* ── COLACIONES ───────────────────────────────────────────────────────────
   Llegan en el MISMO papel que las dietas (`Tiempo de comida: Colación`) pero
   como CANTIDAD por área, sin nombres ni dieta. A $5 son ~$9,875 al mes que
   antes no se facturaban.                                                  */
describe('colaciones', () => {
  const USUARIO = { id: 3, username: 'enf_captura', role: 'comandas' }
  const base = (extra = {}) => ({
    client_id: 1, meal: 'colacion_matutina', qty: 16,
    department: 'Nuestra Señora del Patrocinio', ...extra,
  })

  beforeEach(() => {
    relojLocal('11:00')
    vi.spyOn(repo, 'findClientService').mockResolvedValue({ name: 'Colación', price: 5 })
    vi.spyOn(repo, 'addCharge').mockResolvedValue(undefined)
  })

  it('registra la cantidad y el área', async () => {
    const c = await createColacion(USUARIO, base())
    expect(c).toMatchObject({ bulk_qty: 16, department: 'Nuestra Señora del Patrocinio' })
  })

  // Sin paciente y sin dieta: no son datos de un internado.
  it('no lleva paciente ni dieta', async () => {
    await createColacion(USUARIO, base())
    const fila = repo.insertComanda.mock.calls[0][0]
    expect(fila.patient_name).toBeNull()
    expect(fila.diet_id).toBeNull()
    expect(fila.diet_name).toBeNull()
  })

  /* 🚨 En estas pruebas el repositorio va DOBLADO, así que las restricciones de
     la base —NOT NULL, UNIQUE— nunca se ejercitan: `double_tray` es
     `INT NOT NULL DEFAULT 0`, se mandaba NULL y el INSERT reventaba solo en
     producción. Esta prueba lee db.js y exige que ninguna columna declarada
     NOT NULL llegue en null. Vendrán más filas por cantidad (raciones de
     personal) y el error sería el mismo. */
  /* 🚨 El INSERT de comandas se escribe a mano y ya se rompió dos veces al
     agregarle una columna: se añade el nombre y el parámetro, y se olvida el
     `?` del VALUES. La base contesta "more columns than values" y solo se ve
     en producción, porque aquí el repositorio va doblado. Esto lo cuenta. */
  it('el INSERT de comandas tiene tantas columnas como valores', () => {
    const src = readFileSync(new URL('../repositories/comandas.repo.js', import.meta.url), 'utf8')
    const m = src.match(/INSERT INTO comandas\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]*?)\)`/)
    expect(m, 'no se encontró el INSERT (la prueba se quedó ciega)').toBeTruthy()

    const columnas = m[1].split(',').filter(s => s.trim()).length
    // Se parte por comas de PRIMER nivel: CAST(? AS DATE) y el CASE llevan las suyas.
    let nivel = 0, valores = 1
    for (const ch of m[2]) {
      if (ch === '(') nivel++
      else if (ch === ')') nivel--
      else if (ch === ',' && nivel === 0) valores++
    }
    expect(valores, `columnas: ${columnas}, valores: ${valores}`).toBe(columnas)
  })

  it('no manda NULL en ninguna columna que la base declare NOT NULL', async () => {
    const db = readFileSync(new URL('../db.js', import.meta.url), 'utf8')
    const tabla = db.slice(db.indexOf('CREATE TABLE comandas'), db.indexOf('CENSO DE PACIENTES'))
    const obligatorias = new Set([
      ...[...tabla.matchAll(/^\s*(\w+)\s+[A-Z]\w*(?:\([^)]*\))?\s+NOT NULL/gm)].map(m => m[1]),
      ...[...db.matchAll(/addColIfMissing\('comandas',\s*'(\w+)',\s*'[^']*NOT NULL/g)].map(m => m[1]),
    ])
    expect(obligatorias.size).toBeGreaterThan(1)   // si no, la prueba se quedó ciega

    await createColacion(USUARIO, base())
    const fila = repo.insertComanda.mock.calls[0][0]
    for (const col of obligatorias)
      if (col in fila)
        expect(fila[col], `"${col}" es NOT NULL en la base`).not.toBeNull()
  })

  it('factura con qty = la cantidad', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, charge_colacion_service: 'Colación' })
    await createColacion(USUARIO, base({ qty: 19 }))
    expect(repo.addCharge).toHaveBeenCalledWith(99, 'Colación', 5, 19)
  })

  /* 🚨 Si el cargo falla la colación NO se pierde: queda sin servicio asignar y
     el ADC lo corrige. Facturar de menos se arregla; perderla deja gente sin comer. */
  it('si el servicio no está configurado, la colación se registra igual', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, charge_colacion_service: null })
    const c = await createColacion(USUARIO, base())
    expect(c.id).toBe(99)
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  it('y tampoco se pierde si el servicio ya no existe en el catálogo', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, charge_colacion_service: 'Colación' })
    repo.findClientService.mockResolvedValue(null)
    await expect(createColacion(USUARIO, base())).resolves.toMatchObject({ id: 99 })
  })

  describe('el turno se ELIGE, no lo deriva el reloj', () => {
    /* 🚨 Con auto_meal el reloj asigna el tiempo de comida. Una colación
       capturada a las 11:40 caería en "comida" y se facturaría a $73 en vez
       de $5. Por eso quedan fuera de MEALS. */
    it('con auto_meal encendido conserva el turno elegido', async () => {
      repo.getClient.mockResolvedValue({ ...HOSPITAL, auto_meal: 1 })
      relojLocal('11:40')
      const c = await createColacion(USUARIO, base({ meal: 'colacion_vespertina' }))
      expect(c.meal).toBe('colacion_vespertina')
    })

    it('rechaza un turno que no sea de colacion', async () => {
      await expect(createColacion(USUARIO, base({ meal: 'comida' })))
        .rejects.toThrow(/Turno de colaci/i)
    })
  })

  // No tienen ventana: el propio papel a veces llega sin hora.
  it('no se bloquea por horario a ninguna hora', async () => {
    relojLocal('23:30')
    await expect(createColacion(USUARIO, base())).resolves.toBeTruthy()
  })

  it('guarda la hora del papel en comentarios cuando viene', async () => {
    await createColacion(USUARIO, base({ comments: '11:00 am' }))
    expect(repo.insertComanda.mock.calls[0][0].comments).toBe('11:00 am')
  })

  describe('validacion', () => {
    it('el area es obligatoria', async () => {
      await expect(createColacion(USUARIO, base({ department: '  ' })))
        .rejects.toThrow(/rea es requerida/)
    })

    it.each([[0], [-3], [1.5], ['muchas'], [null], [999]])('rechaza cantidad %s', async (qty) => {
      await expect(createColacion(USUARIO, base({ qty }))).rejects.toThrow(/cantidad/i)
    })

    it('no acepta fechas pasadas', async () => {
      await expect(createColacion(USUARIO, base({ service_date: '2020-01-01' })))
        .rejects.toThrow(/pasada/i)
    })

    it('acepta una unidad que tiene hospital Y comedor', async () => {
      repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor,hospital' })
      await expect(createColacion(USUARIO, base())).resolves.toBeTruthy()
    })

    it('solo en unidades hospital', async () => {
      repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
      await expect(createColacion(USUARIO, base())).rejects.toThrow(/hospital/i)
    })
  })
})

/* ── ÁREAS QUE SIEMPRE VAN DOBLES ─────────────────────────────────────────
   La regla en sí (qué área va doble) se prueba en lib/cargos.test.js, que no
   necesita dobles. Aquí queda su CABLEADO: que el área salga del padrón.   */
describe('áreas que van dobles', () => {
  const conAreas = (areas, extra = {}) => ({
    ...HOSPITAL, id: 1, auto_charge: 1, charge_base_service: 'Servicio de Alimentos',
    charge_double_areas: JSON.stringify(areas), ...extra,
  })

  /* El área de una comanda del censo la resuelve el SERVIDOR desde el padrón,
     no el body: por eso se dobla el paciente, no la fila. */
  describe('en el cargo automático', () => {
    const REVISOR = { role: 'comandas', id: 5, username: 'cap' }
    const paciente = (department) => ({
      id: 42, name: 'Ana Ruiz', birth_date: new Date(Date.UTC(1990, 0, 15)), department, active: 1,
    })

    beforeEach(() => {
      relojLocal('08:00')
      vi.spyOn(repo, 'findClientService').mockResolvedValue({ name: 'Servicio de Alimentos', price: 73 })
      vi.spyOn(repo, 'addCharge').mockResolvedValue({})
      vi.spyOn(repo, 'getPatient').mockResolvedValue(paciente('UMAE'))
    })

    const cobrado = async (areas, department = 'UMAE', extra = {}) => {
      repo.getClient.mockResolvedValue(conAreas(areas, { comanda_mode: 'detailed', auto_meal: 1 }))
      repo.getPatient.mockResolvedValue(paciente(department))
      await confirmComandas(REVISOR, 1, [{ patient_id: 42, diet_id: 7, consistency: 'Normal', ...extra }])
      const base = repo.addCharge.mock.calls.find(c => c[1] === 'Servicio de Alimentos')
      return base?.[3]
    }

    it('cobra 2 en un área de la lista, sin marcar doble charola', async () => {
      expect(await cobrado(['UMAE'])).toBe(2)
    })

    it('cobra 1 en las demás áreas', async () => {
      expect(await cobrado(['UMAE'], 'San Benito de Menni')).toBe(1)
    })

    /* 🚨 Es un OR, no un producto: la marca y la regla dicen lo mismo, así que
       una comanda de esa área con `double_tray` sigue siendo 2, no 4. */
    it('con doble charola marcada sigue siendo 2, no 4', async () => {
      expect(await cobrado(['UMAE'], 'UMAE', { double_tray: true })).toBe(2)
    })

    it('sin lista configurada nada cambia', async () => {
      expect(await cobrado([])).toBe(1)
    })
  })
})

/* ── SERVICIOS POR CANTIDAD (Hermanos, Hermano Félix, Residentes) ─────────
   ⏳ Muestra provisional: se rehará al definirse el formato de los tickets del
   hospital. Lo que sí queda fijado es que el precio NO va en el código — cada
   concepto puede facturar distinto (Félix está documentado a $100 y los
   residentes a $74) y el catálogo cambia por contrato.               */
describe('servicios por cantidad', () => {
  const USUARIO = { id: 4, username: 'adc', role: 'adc' }
  const base = (extra = {}) => ({
    client_id: 1, concept: 'Hermanos', meal: 'desayuno', qty: 12, ...extra,
  })
  const conMapa = (mapa) => ({ ...HOSPITAL, charge_bulk_map: JSON.stringify(mapa) })

  beforeEach(() => {
    relojLocal('06:00')
    vi.spyOn(repo, 'findClientService').mockResolvedValue({ name: 'Servicio de Alimentos', price: 73 })
    vi.spyOn(repo, 'addCharge').mockResolvedValue(undefined)
  })

  // No había prueba de que una unidad SIN hospital se rechace: el hueco se cierra
  // junto con el caso nuevo, la unidad dual.
  it('solo en unidades que tienen hospital', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await expect(createServicioBulk(USUARIO, base())).rejects.toThrow(/hospital/i)
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('acepta una unidad que tiene hospital Y comedor', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor,hospital' })
    await expect(createServicioBulk(USUARIO, base())).resolves.toMatchObject({ bulk_qty: 12 })
  })

  it('registra concepto y cantidad', async () => {
    const c = await createServicioBulk(USUARIO, base())
    expect(c).toMatchObject({ bulk_qty: 12, bulk_concept: 'Hermanos' })
  })

  it('no lleva paciente ni dieta', async () => {
    await createServicioBulk(USUARIO, base())
    const f = repo.insertComanda.mock.calls[0][0]
    expect(f.patient_name).toBeNull()
    expect(f.diet_id).toBeNull()
    expect(f.double_tray).toBe(0)
  })

  it('cobra con qty = la cantidad', async () => {
    repo.getClient.mockResolvedValue(conMapa({ Hermanos: 'Servicio de Alimentos' }))
    await createServicioBulk(USUARIO, base({ qty: 9 }))
    expect(repo.addCharge).toHaveBeenCalledWith(99, 'Servicio de Alimentos', 73, 9)
  })

  // Cada concepto puede apuntar a un servicio distinto.
  it('cada concepto usa SU servicio', async () => {
    repo.getClient.mockResolvedValue(conMapa({ 'Hermano Félix': 'Dieta Especial' }))
    repo.findClientService.mockResolvedValue({ name: 'Dieta Especial', price: 100 })
    await createServicioBulk(USUARIO, base({ concept: 'Hermano Félix' }))
    expect(repo.addCharge).toHaveBeenCalledWith(99, 'Dieta Especial', 100, 12)
  })

  it('un concepto sin servicio en el mapa no cobra, pero se registra', async () => {
    repo.getClient.mockResolvedValue(conMapa({ Hermanos: 'Servicio de Alimentos' }))
    const c = await createServicioBulk(USUARIO, base({ concept: 'Residentes' }))
    expect(c.id).toBe(99)
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  describe('validación', () => {
    it('rechaza un concepto inventado', async () => {
      await expect(createServicioBulk(USUARIO, base({ concept: 'Visitas' })))
        .rejects.toThrow(/concepto/i)
    })

    // A diferencia de las colaciones, estos SÍ van en un turno normal.
    it('exige un turno de los tres', async () => {
      await expect(createServicioBulk(USUARIO, base({ meal: 'colacion_matutina' })))
        .rejects.toThrow(/servicio no válido/i)
    })

    it('exige cantidad', async () => {
      await expect(createServicioBulk(USUARIO, base({ qty: 0 }))).rejects.toThrow(/cantidad/i)
    })

    /* 🔑 SIN área, a diferencia de las colaciones: no están internados en un
       piso, vienen a comer. Y por eso quedan fuera del conteo de charolas de
       la recepción —que va por (área, turno, día)—, donde aparecerían como
       enviadas que nadie recibió. */
    it('no exige área y la guarda en NULL', async () => {
      await expect(createServicioBulk(USUARIO, base())).resolves.toBeTruthy()
      expect(repo.insertComanda.mock.calls[0][0].department).toBeNull()
    })

    it('no se bloquea por horario', async () => {
      relojLocal('23:40')
      await expect(createServicioBulk(USUARIO, base())).resolves.toBeTruthy()
    })
  })
})

describe('cargos de facturación de una comanda', () => {
  const ANTES = [{ service_name: 'Servicio de Alimentos', service_price: 73, qty: 1 }]

  beforeEach(() => {
    relojLocal('10:00')
    vi.spyOn(repo, 'comandaExists').mockResolvedValue({ id: 412 })
    vi.spyOn(repo, 'listCharges').mockResolvedValue(ANTES)
    vi.spyOn(repo, 'clearCharges').mockResolvedValue(undefined)
    vi.spyOn(repo, 'addCharge').mockResolvedValue(undefined)
  })

  it('guarda varios cargos en la misma comanda', async () => {
    const r = await setService(1, 412, { charges: [
      { service_name: 'Dieta Especial', service_price: 100, qty: 1 },
      { service_name: 'Porción Doble',  service_price: 35,  qty: 1 },
    ] })
    expect(r.charges).toHaveLength(2)
    expect(repo.addCharge).toHaveBeenCalledTimes(2)
    expect(repo.addCharge).toHaveBeenCalledWith(412, 'Dieta Especial', 100, 1)
  })

  it('doble charola = cantidad 2 del mismo servicio', async () => {
    const r = await setService(1, 412, { charges: [
      { service_name: 'Dieta Especial', service_price: 100, qty: 2 },
    ] })
    expect(r.charges[0]).toMatchObject({ service_name: 'Dieta Especial', qty: 2 })
    expect(repo.addCharge).toHaveBeenCalledWith(412, 'Dieta Especial', 100, 2)
  })

  it('reemplaza el juego completo, no acumula', async () => {
    await setService(1, 412, { charges: [{ service_name: 'Dieta Especial', service_price: 100 }] })
    expect(repo.clearCharges).toHaveBeenCalledWith(1, 412)
  })

  it('devuelve los cargos ANTERIORES para poder auditar el cambio', async () => {
    const r = await setService(1, 412, { charges: [] })
    expect(r.previous).toEqual(ANTES)
    expect(r.charges).toEqual([])   // sin cargos = comanda sin servicio asignar
  })

  it('descarta cargos sin nombre y normaliza cantidades inválidas', async () => {
    const r = await setService(1, 412, { charges: [
      { service_name: '  ', service_price: 50 },              // se va
      { service_name: 'Dieta Especial', service_price: 100, qty: 0 },    // → 1
      { service_name: 'Porción Doble',  service_price: 35,  qty: '2.6' }, // → 3
    ] })
    expect(r.charges).toEqual([
      { service_name: 'Dieta Especial', service_price: 100, qty: 1 },
      { service_name: 'Porción Doble',  service_price: 35,  qty: 3 },
    ])
  })

  it('si la comanda no existe, previous es null (el route no audita)', async () => {
    repo.comandaExists.mockResolvedValue(null)
    const r = await setService(1, 999, { charges: [{ service_name: 'X', service_price: 1 }] })
    expect(r.previous).toBeNull()
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  it('exige empresa', async () => {
    await expect(setService(null, 412, {})).rejects.toMatchObject({ status: 400 })
  })
})

describe('ventanas guardadas (lo que se registra en bitácora)', () => {
  it('devuelve solo las ventanas realmente guardadas, con su hora de cierre', async () => {
    const r = await saveWindows(1, {
      desayuno: { start_time: '07:30', lead_minutes: 90 },
      comida:   { start_time: 'mal',   lead_minutes: 60 },   // inválida → se salta
    })
    expect(r).toEqual([{ meal: 'desayuno', start_time: '07:30', lead_minutes: 90, deadline_label: '06:00' }])
  })

  it('sin nada válido devuelve lista vacía (el route no audita)', async () => {
    expect(await saveWindows(1, { cena: { start_time: '19-00' } })).toEqual([])
  })
})

// ── Lista del día ────────────────────────────────────────────────────────
describe('la lista sin fecha resuelve "hoy" en la zona de la unidad', () => {
  beforeEach(() => {
    vi.spyOn(repo, 'listComandas').mockResolvedValue([])
    vi.spyOn(repo, 'listChargesFor').mockResolvedValue([])
  })

  /* 🚨 Antes el default era CAST(GETDATE() AS DATE) dentro del SQL. En UTC el
     día cambia a las 18:00 locales, así que Cocina mostraba las comandas de
     MAÑANA en plena cena. */
  it('a las 19:00 locales pide el día de hoy, no el de mañana', async () => {
    relojLocal('19:00', '2026-03-10')   // en UTC ya es el 11
    await listComandas(1)
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-03-10')
  })

  it('a las 23:59 locales sigue siendo el mismo día', async () => {
    relojLocal('23:59', '2026-03-10')
    await listComandas(1)
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-03-10')
  })

  it('pasada la medianoche local ya es el día nuevo', async () => {
    relojLocal('00:30', '2026-03-11')
    await listComandas(1)
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-03-11')
  })

  it('con sinForaneos (Cocina) lo pasa al repositorio; sin él la llamada es la de siempre', async () => {
    await listComandas(1, '2026-02-01', { sinForaneos: true })
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-02-01', { sinForaneos: true })
    repo.listComandas.mockClear()
    await listComandas(1, '2026-02-01')
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-02-01')
  })

  it('una fecha explícita se respeta y no se consulta la zona', async () => {
    await listComandas(1, '2026-02-01')
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-02-01')
    expect(repo.getClientTimezone).not.toHaveBeenCalled()
  })

  it('una fecha inválida cae en hoy, no se manda a la consulta', async () => {
    relojLocal('10:00', '2026-03-10')
    await listComandas(1, 'ayer')
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-03-10')
  })

  it('usa el offset de la unidad, no uno fijo', async () => {
    repo.getClientTimezone.mockResolvedValue({ timezone_offset: 0 })
    relojLocal('19:00', '2026-03-10')   // 01:00 UTC del 11 → con offset 0, es el 11
    await listComandas(1)
    expect(repo.listComandas).toHaveBeenCalledWith(1, '2026-03-11')
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   HISTORIAL DE COMANDAS (rango de fechas).

   Es el único listado multi-día en JSON: los demás rangos viven encerrados en
   el generador de Excel. Lo que se fija aquí es el rango por defecto —un
   hospital captura cientos de comandas al día, así que "todo" no es una
   opción— y que los filtros que llegan por querystring se saneen antes del SQL.
───────────────────────────────────────────────────────────────────────── */
describe('historial de comandas', () => {
  beforeEach(() => {
    vi.spyOn(repo, 'historyRows').mockResolvedValue([])
    vi.spyOn(repo, 'historyCount').mockResolvedValue({ total: 0 })
    vi.spyOn(repo, 'listChargesFor').mockResolvedValue([])
  })

  const filtros = () => repo.historyRows.mock.calls[0][0]

  it('sin fechas devuelve el MES EN CURSO, no todo el histórico', async () => {
    relojLocal('10:00', '2026-03-10')
    const r = await listHistory(1)
    expect(filtros()).toMatchObject({ from: '2026-03-01', to: '2026-03-10' })
    expect(r.from).toBe('2026-03-01')
  })

  it('el "hoy" del rango sale de la zona de la unidad, no de UTC', async () => {
    repo.getClientTimezone.mockResolvedValue({ timezone_offset: -6 })
    relojLocal('19:00', '2026-03-10')   // 01:00 UTC del 11
    await listHistory(1)
    expect(filtros().to).toBe('2026-03-10')
  })

  it('respeta el rango explícito', async () => {
    await listHistory(1, { from: '2026-01-01', to: '2026-01-31' })
    expect(filtros()).toMatchObject({ from: '2026-01-01', to: '2026-01-31' })
  })

  it('una fecha con formato inválido se ignora en vez de romper la consulta', async () => {
    relojLocal('10:00', '2026-03-10')
    await listHistory(1, { from: 'ayer', to: '31/01/2026' })
    expect(filtros()).toMatchObject({ from: '2026-03-01', to: '2026-03-10' })
  })

  it('rechaza un rango invertido', async () => {
    await expect(listHistory(1, { from: '2026-03-10', to: '2026-03-01' }))
      .rejects.toMatchObject({ status: 400 })
    expect(repo.historyRows).not.toHaveBeenCalled()
  })

  it('exige empresa', async () => {
    await expect(listHistory(null)).rejects.toMatchObject({ status: 400 })
  })

  // Los filtros llegan de la querystring: cualquiera puede mandar lo que quiera.
  it('solo pasa un `meal` del catálogo', async () => {
    await listHistory(1, { meal: 'merienda' })
    expect(filtros().meal).toBeNull()
    repo.historyRows.mockClear()
    await listHistory(1, { meal: 'cena' })
    expect(filtros().meal).toBe('cena')
  })

  it('solo pasa un `source` conocido', async () => {
    await listHistory(1, { source: 'inventado' })
    expect(filtros().source).toBeNull()
    repo.historyRows.mockClear()
    await listHistory(1, { source: 'vale' })
    expect(filtros().source).toBe('vale')
  })

  it('normaliza el texto de búsqueda y acota su largo', async () => {
    await listHistory(1, { q: '  Juan   Perez  ' })
    expect(filtros().q).toBe('Juan Perez')
    repo.historyRows.mockClear()
    await listHistory(1, { q: 'x'.repeat(200) })
    expect(filtros().q.length).toBe(60)
  })

  it('una búsqueda vacía no se manda como cadena vacía', async () => {
    await listHistory(1, { q: '   ' })
    expect(filtros().q).toBeNull()
  })

  /* 🚨 El historial es OPERATIVO: no devuelve cargos ni importes. Lo facturable
     sale de los reportes entregables, que son el documento que se cobra; dos
     lugares calculando dinero es una discrepancia esperando a ocurrir. */
  it('NO trae cargos de facturación', async () => {
    repo.historyRows.mockResolvedValue([{ id: 10 }, { id: 11 }])
    const r = await listHistory(1)
    expect(repo.listChargesFor).not.toHaveBeenCalled()
    expect(r.rows[0]).not.toHaveProperty('charges')
  })

  it('la respuesta no expone ningún importe', async () => {
    repo.historyCount.mockResolvedValue({ total: 5 })
    const r = await listHistory(1)
    expect(Object.keys(r)).not.toContain('summary')
    expect(JSON.stringify(r)).not.toMatch(/importe|service_price/)
  })

  /* ── Paginación (100 por página) ────────────────────────────────────────
     Sin paginar, un mes de un hospital es una página de bajada interminable. */
  const SIZE = repo.HISTORY_PAGE_SIZE
  const offset = () => repo.historyRows.mock.calls[0][1]

  it('la primera página arranca en offset 0', async () => {
    repo.historyCount.mockResolvedValue({ total: 250 })
    const r = await listHistory(1)
    expect(offset()).toBe(0)
    expect(r).toMatchObject({ page: 1, pages: 3, total: 250, pageSize: SIZE })
  })

  it('la página 3 pide el offset correcto', async () => {
    repo.historyCount.mockResolvedValue({ total: 250 })
    await listHistory(1, { page: 3 })
    expect(offset()).toBe(2 * SIZE)
  })

  /* Pedir una página que no existe devolvería filas vacías y la pantalla
     parecería sin datos aunque el rango sí los tenga. */
  it('una página fuera de rango se acota a la última', async () => {
    repo.historyCount.mockResolvedValue({ total: 150 })
    const r = await listHistory(1, { page: 99 })
    expect(r.page).toBe(2)
    expect(offset()).toBe(SIZE)
  })

  it('una página basura o negativa cae en la 1', async () => {
    repo.historyCount.mockResolvedValue({ total: 150 })
    for (const p of ['abc', -5, 0, null]) {
      repo.historyRows.mockClear()
      expect((await listHistory(1, { page: p })).page).toBe(1)
      expect(repo.historyRows.mock.calls[0][1]).toBe(0)
    }
  })

  it('sin resultados sigue habiendo 1 página, no 0', async () => {
    expect((await listHistory(1)).pages).toBe(1)
  })

  /* El total sale del RANGO COMPLETO, no de las filas visibles: es lo que
     permite decir "1–100 de 340". */
  it('el total NO sale de las filas de la página', async () => {
    repo.historyCount.mockResolvedValue({ total: 250 })
    repo.historyRows.mockResolvedValue([{ id: 1 }])   // la página trae una sola fila
    expect((await listHistory(1)).total).toBe(250)
  })

  it('el tipo (Hospital / Foráneos) se pasa al repositorio; uno desconocido se ignora', async () => {
    await listHistory(1, { tipo: 'foraneos' })
    expect(repo.historyRows.mock.calls.at(-1)[0].tipo).toBe('foraneos')
    await listHistory(1, { tipo: 'sin_foraneos' })
    expect(repo.historyRows.mock.calls.at(-1)[0].tipo).toBe('sin_foraneos')
    await listHistory(1, { tipo: 'cualquier-cosa' })
    expect(repo.historyRows.mock.calls.at(-1)[0].tipo).toBeNull()
  })

  it('el conteo usa exactamente los mismos filtros que la página', async () => {
    await listHistory(1, { from: '2026-01-01', to: '2026-01-31', meal: 'cena', page: 2 })
    expect(repo.historyCount.mock.calls[0][0]).toEqual(repo.historyRows.mock.calls[0][0])
  })
})


/* ─────────────────────────────────────────────────────────────────────────
   CARGO AUTOMÁTICO al confirmar el censo (Demo Company C).

   Aquí un error se va directo a la factura. Lo que se fija: el servicio base,
   la doble charola como ×2, y que CADA porción doble cobre lo suyo —proteína
   $35, carbohidrato $5— agrupando las que caen en el mismo servicio.
───────────────────────────────────────────────────────────────────────── */
describe('cargo automático del censo', () => {
  const REVISOR = { role: 'comandas', id: 5, username: 'cap' }
  const PACIENTE = { id: 42, name: 'Ana Ruiz', birth_date: new Date(Date.UTC(1990, 0, 15)),
                     department: 'UMAE', active: 1 }
  const TARIFAS = {
    'Servicio de Alimentos':  { name: 'Servicio de Alimentos',  price: 73 },
    'Porción Doble':          { name: 'Porción Doble',          price: 35 },
    'Servicios Adicionales':  { name: 'Servicios Adicionales',  price: 5 },
  }
  // Mapeo real de Demo Company C: varios conceptos caen en el mismo servicio.
  const MAPA = {
    proteina: 'Porción Doble', licuado: 'Porción Doble',
    batido: 'Porción Doble',   fruta_yogurt: 'Porción Doble',
    carbohidratos: 'Servicios Adicionales', fruta: 'Servicios Adicionales',
  }
  const CONFIG = {
    ...HOSPITAL, comanda_mode: 'detailed', auto_meal: 1,
    auto_charge: 1,
    charge_base_service: 'Servicio de Alimentos',
    charge_extras_map: JSON.stringify(MAPA),
  }

  beforeEach(() => {
    relojLocal('08:00')
    repo.getClient.mockResolvedValue(CONFIG)
    vi.spyOn(repo, 'getPatient').mockResolvedValue(PACIENTE)
    vi.spyOn(repo, 'findClientService').mockImplementation((_c, n) => Promise.resolve(TARIFAS[n] || null))
    vi.spyOn(repo, 'addCharge').mockResolvedValue({})
  })

  const fila = (extra = {}) => ({ patient_id: 42, diet_id: 7, consistency: 'Normal', ...extra })
  const cargos = () => repo.addCharge.mock.calls.map(c => c.slice(1))

  it('una comanda normal nace con el servicio base ×1', async () => {
    await confirmComandas(REVISOR, 1, [fila()])
    expect(cargos()).toEqual([['Servicio de Alimentos', 73, 1]])
  })

  // Doble charola = dos charolas completas, no una porción extra.
  it('la doble charola cobra el servicio base ×2', async () => {
    await confirmComandas(REVISOR, 1, [fila({ double_tray: 1 })])
    expect(cargos()).toEqual([['Servicio de Alimentos', 73, 2]])
  })

  it('cada porción cobra SU servicio, no uno genérico', async () => {
    await confirmComandas(REVISOR, 1, [fila({ double_portion: 'proteina,carbohidratos' })])
    expect(cargos()).toEqual([
      ['Servicio de Alimentos', 73, 1],
      ['Porción Doble', 35, 1],          // proteína
      ['Servicios Adicionales', 5, 1],   // carbohidrato
    ])
  })

  /* 🚨 Varios conceptos caen en el MISMO servicio: se agrupan y qty suma, en vez
     de mandar dos renglones idénticos a la factura. */
  it('agrupa las porciones que comparten servicio', async () => {
    await confirmComandas(REVISOR, 1, [fila({ double_portion: 'proteina,licuado,batido' })])
    expect(cargos()).toEqual([
      ['Servicio de Alimentos', 73, 1],
      ['Porción Doble', 35, 3],
    ])
  })

  it('agrupa por separado cada servicio', async () => {
    await confirmComandas(REVISOR, 1, [fila({ double_portion: 'proteina,licuado,carbohidratos,fruta' })])
    expect(cargos()).toEqual([
      ['Servicio de Alimentos', 73, 1],
      ['Porción Doble', 35, 2],
      ['Servicios Adicionales', 5, 2],
    ])
  })

  // Una opción sin entrada en el mapa (ej. postre) se registra pero no factura.
  it('una porción sin servicio mapeado NO genera cargo', async () => {
    await confirmComandas(REVISOR, 1, [fila({ double_portion: 'postre' })])
    expect(cargos()).toEqual([['Servicio de Alimentos', 73, 1]])
  })

  it('doble charola + porciones suman todo', async () => {
    await confirmComandas(REVISOR, 1, [fila({ double_tray: 1, double_portion: 'proteina' })])
    expect(cargos()).toEqual([
      ['Servicio de Alimentos', 73, 2],
      ['Porción Doble', 35, 1],
    ])
  })

  // La bandera es por UNIDAD: sin ella nada cambia para los demás clientes.
  it('sin auto_charge no se asigna ningún cargo', async () => {
    repo.getClient.mockResolvedValue({ ...CONFIG, auto_charge: 0 })
    await confirmComandas(REVISOR, 1, [fila({ double_tray: 1 })])
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  it('un servicio que no está en el catálogo de la unidad no se inventa', async () => {
    repo.getClient.mockResolvedValue({ ...CONFIG, charge_base_service: 'No Existe' })
    await confirmComandas(REVISOR, 1, [fila()])
    expect(cargos()).toEqual([])
  })

  // El mapa viaja como texto: un JSON roto no debe tumbar la confirmación.
  it('un mapa ilegible no impide crear la comanda', async () => {
    repo.getClient.mockResolvedValue({ ...CONFIG, charge_extras_map: '{roto' })
    const r = await confirmComandas(REVISOR, 1, [fila({ double_portion: 'proteina' })])
    expect(r.created).toBe(1)
    expect(cargos()).toEqual([['Servicio de Alimentos', 73, 1]])
  })

  /* 🚨 Si el cargo falla, la comanda YA existe: facturar de menos se corrige,
     perder la comanda deja a un paciente sin comer. */
  it('un error al cobrar NO tumba la comanda', async () => {
    repo.addCharge.mockRejectedValue(new Error('SQL caído'))
    const r = await confirmComandas(REVISOR, 1, [fila()])
    expect(r.created).toBe(1)
    expect(r.errors).toEqual([])
  })

  // El precio se congela en la comanda: cambiar la tarifa no reescribe lo emitido.
  it('congela el precio del catálogo al momento de confirmar', async () => {
    TARIFAS['Servicio de Alimentos'] = { name: 'Servicio de Alimentos', price: 80 }
    await confirmComandas(REVISOR, 1, [fila()])
    expect(cargos()).toEqual([['Servicio de Alimentos', 80, 1]])
    TARIFAS['Servicio de Alimentos'] = { name: 'Servicio de Alimentos', price: 73 }
  })
})
