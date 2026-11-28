import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   CENSO DE PACIENTES.

   Lo que más caro sale aquí no es un error de formulario: es la PRECARGA.
   Una dieta o consistencia heredada de un internamiento viejo puede acabar en
   la charola de un paciente con disfagia o diabetes, y un campo prellenado se
   confirma con menos atención que uno vacío. Por eso la regla de "solo del
   internamiento actual" tiene pruebas propias.

   ⚠️ Mismo patrón que comandas.service.test.js: el servidor es CommonJS y
   `vi.mock` NO intercepta sus require() internos. Se carga repo y servicio con
   createRequire (mismo caché de Node) y se espían los métodos del repo.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/patients.repo')
const { listPatients, createPatient, updatePatient, dischargePatient, readmitPatient,
        proposalsFor, templateBuffer, exportBuffer, bulkUpload, toYmd,
        cleanPatient } = require('./patients.service.js')
const { readRows } = require('../lib/excel')

// Unidad de prueba: hospital en UTC-6 CON censo encendido
const HOSPITAL = { id: 1, name: 'Demo Company C', type: 'hospital', timezone_offset: -6, uses_census: 1 }
const PACIENTE = {
  id: 10, client_id: 1, name: 'Juan Pérez', birth_date: '1980-05-20',
  department: 'UMAE', active: 1, admitted_at: '2026-03-01',
  discharge_date: null, discharged_at: null,
}
const USER = { id: 5, username: 'cap' }
const alta = (extra = {}) => ({ name: 'Juan Pérez', birth_date: '1980-05-20', department: 'UMAE', ...extra })

const TZ_OFFSET_H = -6
function relojLocal(hhmm, fecha = '2026-03-10') {
  const [h, m] = hhmm.split(':').map(Number)
  vi.setSystemTime(new Date(
    new Date(`${fecha}T00:00:00Z`).getTime() + (h * 60 + m) * 60_000 - TZ_OFFSET_H * 3_600_000))
}

beforeEach(() => {
  // Solo se falsea Date, NO setTimeout/setImmediate: exceljs los usa para
  // resolver sus streams al leer/escribir el .xlsx de la carga masiva, y con
  // timers falsos esas promesas nunca se resuelven (la prueba se cuelga).
  vi.useFakeTimers({ toFake: ['Date'] })
  relojLocal('09:00')
  vi.spyOn(repo, 'getClient').mockResolvedValue(HOSPITAL)
  vi.spyOn(repo, 'list').mockResolvedValue([PACIENTE])
  vi.spyOn(repo, 'getById').mockResolvedValue(PACIENTE)
  vi.spyOn(repo, 'findExisting').mockResolvedValue(null)
  vi.spyOn(repo, 'insert').mockResolvedValue({ lastID: 10 })
  vi.spyOn(repo, 'update').mockResolvedValue(undefined)
  vi.spyOn(repo, 'updateProfile').mockResolvedValue(undefined)
  vi.spyOn(repo, 'discharge').mockResolvedValue(undefined)
  vi.spyOn(repo, 'readmit').mockResolvedValue(undefined)
  vi.spyOn(repo, 'activeOn').mockResolvedValue([PACIENTE])
  vi.spyOn(repo, 'lastComandaByPatient').mockResolvedValue([])
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('la unidad tiene que llevar censo', () => {
  it('acepta una unidad que tiene hospital Y comedor (con censo)', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor,hospital' })
    await expect(listPatients(1)).resolves.toBeDefined()
  })

  it('rechaza una unidad que no es hospital', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await expect(listPatients(1)).rejects.toMatchObject({ status: 400 })
  })

  it('rechaza un hospital SIN la bandera uses_census', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, uses_census: 0 })
    await expect(listPatients(1)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('censo') })
  })

  it('una empresa inexistente da 404', async () => {
    repo.getClient.mockResolvedValue(null)
    await expect(listPatients(99)).rejects.toMatchObject({ status: 404 })
  })
})

describe('alta de paciente', () => {
  // Los TRES obligatorios que pidió el cliente
  it('exige nombre, fecha de nacimiento y área', async () => {
    await expect(createPatient(USER, 1, alta({ name: '  ' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('Nombre') })
    await expect(createPatient(USER, 1, alta({ birth_date: '' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('Fecha de nacimiento') })
    await expect(createPatient(USER, 1, alta({ department: '' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('Área') })
  })

  it('NO guarda cama: no es requisito del censo', async () => {
    await createPatient(USER, 1, alta({ bed_number: '350' }))
    expect(repo.insert.mock.calls.at(-1)[0]).not.toHaveProperty('bed_number')
  })

  it('rechaza fecha de nacimiento futura y edad imposible', async () => {
    await expect(createPatient(USER, 1, alta({ birth_date: '2030-01-01' })))
      .rejects.toMatchObject({ message: expect.stringContaining('futura') })
    await expect(createPatient(USER, 1, alta({ birth_date: '1850-01-01' })))
      .rejects.toMatchObject({ message: expect.stringContaining('123') })
  })

  it('si no mandan fecha de ingreso, usa hoy en la zona de la unidad', async () => {
    await createPatient(USER, 1, alta())
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ admitted_at: '2026-03-10' }))
  })

  it('NO guarda dieta ni consistencia aunque las manden', async () => {
    // Se asignan por comanda, en la revisión: aquí serían una verdad congelada
    // que nadie vuelve a mirar.
    await createPatient(USER, 1, alta({ diet_id: 7, consistency: 'Blanda' }))
    const guardado = repo.insert.mock.calls.at(-1)[0]
    expect(guardado).not.toHaveProperty('diet_id')
    expect(guardado).not.toHaveProperty('consistency')
  })

  it('la baja programada no puede ser en el pasado', async () => {
    await expect(createPatient(USER, 1, alta({ discharge_date: '2026-03-01' })))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('pasado') })
  })
})

/* ── Reingreso ───────────────────────────────────────────────────────────
   Decisión del cliente: se REACTIVA la misma fila, no se crea otra. */
describe('reingreso', () => {
  it('reactiva al paciente dado de baja en vez de duplicarlo', async () => {
    repo.findExisting.mockResolvedValue({ ...PACIENTE, active: 0 })
    const r = await createPatient(USER, 1, alta({ department: 'Delegación' }))
    expect(repo.readmit).toHaveBeenCalledWith(1, 10, expect.objectContaining({
      department: 'Delegación', admitted_at: '2026-03-10',
    }))
    expect(repo.insert).not.toHaveBeenCalled()
    expect(r.readmitted).toBe(true)
  })

  it('si el paciente ya está activo, avisa en vez de duplicar', async () => {
    repo.findExisting.mockResolvedValue({ ...PACIENTE, active: 1 })
    await expect(createPatient(USER, 1, alta()))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('ya está en el censo') })
    expect(repo.insert).not.toHaveBeenCalled()
    expect(repo.readmit).not.toHaveBeenCalled()
  })

  /* Reingreso EXPLÍCITO (botón "Reactivar"): apunta al id, así que no depende
     de teclear la identidad idéntica — una letra distinta habría creado un
     duplicado por el camino del alta. */
  describe('desde el botón Reactivar', () => {
    beforeEach(() => { repo.getById.mockResolvedValue({ ...PACIENTE, active: 0 }) })

    it('reactiva apuntando al id, sin casar por nombre', async () => {
      await readmitPatient(1, 10, {})
      expect(repo.readmit).toHaveBeenCalledWith(1, 10, expect.objectContaining({
        name: 'Juan Pérez', admitted_at: '2026-03-10',
      }))
      expect(repo.findExisting).not.toHaveBeenCalled()
    })

    it('permite cambiar el área al reingresar', async () => {
      await readmitPatient(1, 10, { department: 'Delegación' })
      expect(repo.readmit).toHaveBeenCalledWith(1, 10, expect.objectContaining({ department: 'Delegación' }))
    })

    it('NO arrastra la baja programada del internamiento anterior', async () => {
      // Es del pasado: si se validara, el reingreso fallaría solo.
      repo.getById.mockResolvedValue({ ...PACIENTE, active: 0, discharge_date: '2026-02-01' })
      const r = await readmitPatient(1, 10, {})
      expect(repo.readmit).toHaveBeenCalledWith(1, 10, expect.objectContaining({ discharge_date: null }))
      expect(r.readmitted).toBe(true)
    })

    it('no se puede reactivar a alguien que ya está internado', async () => {
      repo.getById.mockResolvedValue({ ...PACIENTE, active: 1 })
      await expect(readmitPatient(1, 10, {}))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('ya está internado') })
      expect(repo.readmit).not.toHaveBeenCalled()
    })

    it('un paciente de otra unidad no existe para esta', async () => {
      repo.getById.mockResolvedValue(null)
      await expect(readmitPatient(1, 999, {})).rejects.toMatchObject({ status: 404 })
    })
  })
})

describe('baja', () => {
  it('conserva la fila (no borra) y marca la fecha', async () => {
    await dischargePatient(1, 10)
    expect(repo.discharge).toHaveBeenCalledWith(1, 10, '2026-03-10')
  })

  it('no se puede dar de baja dos veces', async () => {
    repo.getById.mockResolvedValue({ ...PACIENTE, active: 0 })
    await expect(dischargePatient(1, 10)).rejects.toMatchObject({ status: 400 })
  })

  it('un paciente de otra unidad no existe para esta', async () => {
    repo.getById.mockResolvedValue(null)
    await expect(dischargePatient(1, 999)).rejects.toMatchObject({ status: 404 })
    await expect(updatePatient(1, 999, alta())).rejects.toMatchObject({ status: 404 })
  })
})

/* ── PRECARGA: la parte con riesgo clínico ───────────────────────────────── */
describe('propuestas de comanda', () => {
  it('un paciente por renglón, con área y cama del censo', async () => {
    const props = await proposalsFor(1, '2026-03-10')
    expect(props).toHaveLength(1)
    expect(props[0]).toMatchObject({ patient_id: 10, name: 'Juan Pérez', department: 'UMAE' })
  })

  it('precarga dieta y consistencia de la última comanda del internamiento', async () => {
    repo.lastComandaByPatient.mockResolvedValue([
      { patient_id: 10, diet_id: 7, diet_name: 'Blanda', consistency: 'Picado fino' },
    ])
    const [p] = await proposalsFor(1, '2026-03-10')
    expect(p).toMatchObject({ diet_id: 7, diet_name: 'Blanda', consistency: 'Picado fino', prefilled: true })
  })

  it('sin comanda previa sale VACÍA y marcada, no adivina', async () => {
    const [p] = await proposalsFor(1, '2026-03-10')
    expect(p.diet_id).toBeNull()
    expect(p.consistency).toBeNull()
    expect(p.prefilled).toBe(false)
  })

  it('no consulta una vez por paciente (N+1)', async () => {
    // Con 500 internados eso eran 500 viajes a Azure SQL en la pantalla que
    // más se usa. Debe ser UNA consulta, sin importar cuántos pacientes haya.
    repo.activeOn.mockResolvedValue(
      Array.from({ length: 50 }, (_, i) => ({ ...PACIENTE, id: i + 1 })))
    await proposalsFor(1, '2026-03-10')
    expect(repo.lastComandaByPatient).toHaveBeenCalledTimes(1)
  })

  it('cada paciente recibe SU precarga, no la del vecino', async () => {
    repo.activeOn.mockResolvedValue([
      { ...PACIENTE, id: 10, name: 'Juan' }, { ...PACIENTE, id: 11, name: 'Ana' },
    ])
    repo.lastComandaByPatient.mockResolvedValue([
      { patient_id: 11, diet_id: 3, diet_name: 'Líquida', consistency: 'Líquida' },
    ])
    const props = await proposalsFor(1, '2026-03-10')
    expect(props.find(p => p.name === 'Juan')).toMatchObject({ diet_id: null, prefilled: false })
    expect(props.find(p => p.name === 'Ana')).toMatchObject({ diet_id: 3, prefilled: true })
  })

  it('sin fecha usa hoy en la zona de la unidad', async () => {
    await proposalsFor(1)
    expect(repo.activeOn).toHaveBeenCalledWith(1, '2026-03-10')
  })
})

/* ── Carga masiva ────────────────────────────────────────────────────────
   Un censo real trae cientos de internados. Lo que más se rompe aquí son las
   FECHAS: Excel entrega objetos Date y la gente teclea DD/MM/AAAA. */
describe('normalización de fechas del Excel', () => {
  it('acepta Date de Excel, AAAA-MM-DD y DD/MM/AAAA', () => {
    expect(toYmd(new Date('1980-05-20T00:00:00Z'))).toBe('1980-05-20')
    expect(toYmd('1980-05-20')).toBe('1980-05-20')
    expect(toYmd('20/05/1980')).toBe('1980-05-20')
    expect(toYmd('5/5/1980')).toBe('1980-05-05')   // sin ceros a la izquierda
  })

  it('un Date se lee en UTC (con hora local el día se recorre en México)', () => {
    // 1980-05-20T00:00Z leído en local (UTC-6) daría el 19 — la trampa de mssql
    expect(toYmd(new Date(Date.UTC(1980, 4, 20)))).toBe('1980-05-20')
  })

  it('lo que no es fecha devuelve null (no adivina)', () => {
    expect(toYmd('el martes')).toBeNull()
    expect(toYmd('')).toBeNull()
  })
})

describe('carga masiva', () => {
  const excel = async (rows) => {
    const { writeRows } = require('../lib/excel')
    return writeRows({
      sheetName: 'Censo',
      columns: [
        { header: 'Nombre', key: 'name' }, { header: 'Fecha de nacimiento', key: 'b' },
        { header: 'Área', key: 'd' }, { header: 'Baja programada', key: 'bp' }, { header: 'Notas', key: 'n' },
      ],
      rows,
    })
  }

  it('la plantilla trae los encabezados que espera la carga', async () => {
    const filas = await readRows(await templateBuffer())
    expect(Object.keys(filas[0])).toEqual(
      expect.arrayContaining(['Nombre', 'Fecha de nacimiento', 'Área']))
  })

  it('da de alta cada fila y devuelve el resumen', async () => {
    const buf = await excel([
      { name: 'Ana Ruiz',  b: '1990-01-15', d: 'UMAE' },
      { name: 'Luis Soto', b: '15/03/1975', d: 'Delegación' },   // formato tecleado
    ])
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: buf })
    expect(r).toMatchObject({ created: 2, readmitted: 0, updated: 0 })
    expect(r.errors).toEqual([])
    expect(repo.insert).toHaveBeenCalledTimes(2)
  })

  it('una fila mala NO aborta el resto: se reporta con su número de línea', async () => {
    const buf = await excel([
      { name: 'Ana Ruiz', b: '1990-01-15', d: 'UMAE' },
      { name: 'Sin área', b: '1990-01-15', d: '' },
      { name: 'Luis Soto', b: '1975-03-15', d: 'Delegación' },
    ])
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: buf })
    expect(r.created).toBe(2)
    expect(r.errors).toHaveLength(1)
    // Fila 3 del Excel: encabezado + segunda fila de datos
    expect(r.errors[0]).toMatchObject({ line: 3, name: 'Sin área' })
  })

  it('un paciente dado de baja se REACTIVA, no se duplica', async () => {
    repo.findExisting.mockResolvedValue({ ...PACIENTE, active: 0 })
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: await excel([
      { name: 'Juan Pérez', b: '1980-05-20', d: 'UMAE' },
    ]) })
    expect(r).toMatchObject({ created: 0, readmitted: 1 })
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('un paciente ya internado se actualiza, no se duplica', async () => {
    repo.findExisting.mockResolvedValue({ ...PACIENTE, active: 1 })
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: await excel([
      { name: 'Juan Pérez', b: '1980-05-20', d: 'Delegación' },
    ]) })
    expect(r).toMatchObject({ created: 0, updated: 1 })
    expect(repo.updateProfile).toHaveBeenCalledWith(1, 10, expect.objectContaining({ department: 'Delegación' }))
  })

  /* 🚨 La baja programada NO viaja en el Excel (decisión de ago-2026): es una
     decisión clínica por paciente. Y como una celda vacía se normaliza a NULL,
     incluirla convertía cada carga de censo en un borrado silencioso de las
     bajas puestas desde la pantalla. Por eso se usa `updateProfile`. */
  it('la carga masiva NO toca la baja programada de quien ya está internado', async () => {
    repo.findExisting.mockResolvedValue({ ...PACIENTE, active: 1 })
    await bulkUpload({ user: USER, clientId: 1, fileBuffer: await excel([
      { name: 'Juan Pérez', b: '1980-05-20', d: 'UMAE' },
    ]) })
    // `update` escribe discharge_date/discharge_time; `updateProfile` no.
    expect(repo.update).not.toHaveBeenCalled()
    expect(repo.updateProfile).toHaveBeenCalled()
  })

  /* El objeto que viaja SÍ trae las llaves en null (cleanPatient siempre las
     devuelve): lo que protege el dato es que el SQL de updateProfile no las
     mencione. Si alguien las agrega ahí, esta prueba avisa. */
  it('el SQL de updateProfile no menciona las columnas de baja', async () => {
    const { readFileSync } = require('node:fs')
    const src = readFileSync(new URL('../repositories/patients.repo.js', import.meta.url), 'utf8')
    const cuerpo = src.slice(src.indexOf('const updateProfile'), src.indexOf('const discharge'))
    expect(cuerpo).not.toMatch(/discharge_date|discharge_time/)
  })

  /* 🚨 Mismo riesgo con las NOTAS desde que salieron del Excel (ago-2026): si
     `updateProfile` las escribiera, cada carga de censo borraría las notas
     capturadas en pantalla. Es el error que ya costó las bajas programadas. */
  it('el SQL de updateProfile tampoco menciona las notas', async () => {
    const { readFileSync } = require('node:fs')
    const src = readFileSync(new URL('../repositories/patients.repo.js', import.meta.url), 'utf8')
    const cuerpo = src.slice(src.indexOf('const updateProfile'), src.indexOf('const discharge'))
    expect(cuerpo).not.toMatch(/notes/)
  })

  it('la carga masiva no manda notas: el Excel ya no las trae', async () => {
    repo.findExisting.mockResolvedValue({ ...PACIENTE, active: 1 })
    await bulkUpload({ user: USER, clientId: 1, fileBuffer: await excel([
      { name: 'Juan Pérez', b: '1980-05-20', d: 'UMAE' },
    ]) })
    expect(repo.updateProfile.mock.calls.at(-1)[2].notes).toBeNull()
  })

  /* El Excel mueve SOLO identidad y ubicación. Quedaron fuera, cada una por su
     razón: la baja programada es una decisión clínica que no llega en lote, y
     las NOTAS pueden llevar información clínica que no debe salir en un archivo.
     Las dos compartían además el mismo riesgo: una celda vacía las borraba. */
  it('la plantilla no trae baja programada ni notas', async () => {
    const { readRows } = require('../lib/excel')
    const [ejemplo] = await readRows(await templateBuffer())
    expect(Object.keys(ejemplo)).toEqual(['Nombre', 'Fecha de nacimiento', 'Área'])
  })

  it('exige archivo y rechaza uno vacío', async () => {
    await expect(bulkUpload({ user: USER, clientId: 1 }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('Archivo') })
    await expect(bulkUpload({ user: USER, clientId: 1, fileBuffer: await excel([]) }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('filas') })
  })

  it('también valida la unidad (no se cuela sin censo)', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, uses_census: 0 })
    await expect(bulkUpload({ user: USER, clientId: 1, fileBuffer: await excel([
      { name: 'Ana Ruiz', b: '1990-01-15', d: 'UMAE' },
    ]) })).rejects.toMatchObject({ status: 400 })
  })
})

/* ── Baja programada con hora de salida ──────────────────────────────────
   Antes la fecha significaba "primer día que ya no come": un paciente que
   sale a las 11:00 se quedaba sin desayuno aunque siguiera ahí a las 7:00.
   Con `discharge_time` recibe las comidas cuyo servicio empieza antes de que
   se vaya. Sin hora se conserva el comportamiento viejo. */
describe('hora de salida y comidas del día de la baja', () => {
  const comandasRepo = require('../repositories/comandas.repo')
  const HOY = '2026-03-10'
  // Ventanas por default de la unidad: desayuno 07:00 · comida 13:00 · cena 19:00
  const seVa = (hora) => ({ ...PACIENTE, discharge_date: HOY, discharge_time: hora })

  beforeEach(() => {
    vi.spyOn(comandasRepo, 'getMealWindowRows').mockResolvedValue([])
  })

  it('sale a las 11:00 → alcanza el desayuno', async () => {
    repo.activeOn.mockResolvedValue([seVa('11:00')])
    expect(await proposalsFor(1, HOY, 'desayuno')).toHaveLength(1)
  })

  it('sale a las 11:00 → NO alcanza la comida ni la cena', async () => {
    repo.activeOn.mockResolvedValue([seVa('11:00')])
    expect(await proposalsFor(1, HOY, 'comida')).toHaveLength(0)
    expect(await proposalsFor(1, HOY, 'cena')).toHaveLength(0)
  })

  it('sale a las 15:00 → alcanza desayuno y comida, no cena', async () => {
    repo.activeOn.mockResolvedValue([seVa('15:00')])
    expect(await proposalsFor(1, HOY, 'desayuno')).toHaveLength(1)
    expect(await proposalsFor(1, HOY, 'comida')).toHaveLength(1)
    expect(await proposalsFor(1, HOY, 'cena')).toHaveLength(0)
  })

  // El minuto exacto en que abre el servicio todavía cuenta
  it('sale a las 13:00 justo → alcanza la comida', async () => {
    repo.activeOn.mockResolvedValue([seVa('13:00')])
    expect(await proposalsFor(1, HOY, 'comida')).toHaveLength(1)
  })

  it('sale a las 12:59 → ya no alcanza la comida', async () => {
    repo.activeOn.mockResolvedValue([seVa('12:59')])
    expect(await proposalsFor(1, HOY, 'comida')).toHaveLength(0)
  })

  /* 🚨 Sin hora se conserva lo de antes: ese día no recibe NADA. Es el caso de
     todos los pacientes ya capturados, que no tienen la columna. */
  it('con baja hoy pero SIN hora, no recibe ninguna comida', async () => {
    repo.activeOn.mockResolvedValue([{ ...PACIENTE, discharge_date: HOY, discharge_time: null }])
    for (const m of ['desayuno', 'comida', 'cena'])
      expect(await proposalsFor(1, HOY, m), m).toHaveLength(0)
  })

  it('un paciente sin baja programada sale siempre', async () => {
    repo.activeOn.mockResolvedValue([PACIENTE])
    expect(await proposalsFor(1, HOY, 'cena')).toHaveLength(1)
  })

  it('la baja de OTRO día no afecta al de hoy', async () => {
    repo.activeOn.mockResolvedValue([{ ...PACIENTE, discharge_date: '2026-03-15', discharge_time: '08:00' }])
    expect(await proposalsFor(1, HOY, 'cena')).toHaveLength(1)
  })

  // Compatibilidad: quien no manda `meal` no filtra ni consulta las ventanas
  it('sin meal no se consultan las ventanas', async () => {
    repo.activeOn.mockResolvedValue([seVa('11:00')])
    expect(await proposalsFor(1, HOY)).toHaveLength(1)
    expect(comandasRepo.getMealWindowRows).not.toHaveBeenCalled()
  })

  it('respeta las ventanas configuradas por la unidad', async () => {
    // Esta unidad sirve la comida a las 10:00, no a las 13:00
    comandasRepo.getMealWindowRows.mockResolvedValue([
      { meal: 'comida', start_time: '10:00', lead_minutes: 60 },
    ])
    repo.activeOn.mockResolvedValue([seVa('11:00')])
    expect(await proposalsFor(1, HOY, 'comida')).toHaveLength(1)
  })
})

describe('validación de la hora de salida', () => {
  const conHora = (extra) => cleanPatient(alta(extra), HOSPITAL)

  it('acepta HH:MM', () => {
    expect(conHora({ discharge_date: '2026-03-20', discharge_time: '11:30' }).discharge_time).toBe('11:30')
  })

  it('rechaza formatos inválidos', () => {
    for (const h of ['11', '25:00', '11:60', '11.30', 'once'])
      expect(() => conHora({ discharge_date: '2026-03-20', discharge_time: h }), h).toThrow(/Hora de salida/)
  })

  // Una hora sin fecha no significa nada
  it('exige fecha de baja para poder poner hora', () => {
    expect(() => conHora({ discharge_time: '11:00' })).toThrow(/necesita una fecha/)
  })

  it('sin hora queda en null, no en cadena vacía', () => {
    expect(conHora({ discharge_date: '2026-03-20' }).discharge_time).toBeNull()
  })
})

/* ── Identidad del paciente: evitar duplicados ───────────────────────────
   El censo lo teclean varias personas y la carga masiva se repite cada semana.
   Un duplicado no es cosmético: duplica comandas y duplica facturación. */
describe('normalización del nombre', () => {
  const nombreDe = s => cleanPatient({ ...alta(), name: s }, HOSPITAL).name

  it('colapsa espacios internos', () => {
    expect(nombreDe('Juan  Pérez   López')).toBe('Juan Pérez López')
  })

  it('quita espacios de las orillas', () => {
    expect(nombreDe('  Juan Pérez López  ')).toBe('Juan Pérez López')
  })

  it('normaliza tabuladores y saltos de línea que trae Excel', () => {
    expect(nombreDe('Juan\tPérez\nLópez')).toBe('Juan Pérez López')
  })

  // Los acentos SÍ se conservan: el casado los ignora, el dato no los pierde
  it('conserva los acentos tal como se escribieron', () => {
    expect(nombreDe('José Ramírez Muñoz')).toBe('José Ramírez Muñoz')
  })
})

describe('el casado de identidad ignora acentos', () => {
  const db = require('../db')

  /* 🚨 Azure suele usar una colación *_CI_AS: insensible a mayúsculas pero
     SENSIBLE a acentos, así que 'Gomez' no casaba con 'Gómez' y cada carga
     masiva insertaba un duplicado. Se revisa el SQL que de verdad se envía. */
  it('findExisting compara sin acentos ni mayúsculas', async () => {
    const spy = vi.spyOn(db, 'getAsync').mockResolvedValue(null)
    repo.findExisting.mockRestore()
    await repo.findExisting(1, 'Gomez', '1980-05-20')
    expect(spy.mock.calls[0][0]).toMatch(/name COLLATE Latin1_General_CI_AI = /)
  })

  // Buscar "gomez" en el padrón debe encontrar a "Gómez"
  it('el buscador del padrón también', async () => {
    const spy = vi.spyOn(db, 'allAsync').mockResolvedValue([])
    repo.list.mockRestore()
    await repo.list(1, { search: 'gomez' })
    expect(spy.mock.calls[0][0]).toMatch(/name COLLATE Latin1_General_CI_AI LIKE/)
  })
})

/* ── Exportar para editar ────────────────────────────────────────────────
   La plantilla vacía sirve para dar de alta; para EDITAR hace falta el ID.
   Sin él, corregir un nombre mal escrito crea un duplicado, porque el nombre
   ES parte de la identidad. */
describe('exportar el censo con ID', () => {
  it('trae el ID al frente y los datos editables', async () => {
    repo.list.mockResolvedValue([{ ...PACIENTE, notes: 'Alergia' }])
    const { buffer } = await exportBuffer(1)
    const [fila] = await readRows(buffer)

    expect(Object.keys(fila)).toEqual(['ID (no editar)', 'Nombre', 'Fecha de nacimiento', 'Área'])
    expect(fila['ID (no editar)']).toBe(10)
    expect(fila['Nombre']).toBe('Juan Pérez')
  })

  /* 🚨 Las NOTAS no salen del sistema en un archivo: pueden llevar información
     clínica. Se capturan y se consultan en Censo, y ahí se quedan. */
  it('NO exporta las notas, aunque el paciente las tenga', async () => {
    repo.list.mockResolvedValue([{ ...PACIENTE, notes: 'Alergia a la penicilina' }])
    const { buffer } = await exportBuffer(1)
    const [fila] = await readRows(buffer)
    expect(Object.keys(fila)).not.toContain('Notas')
    expect(JSON.stringify(fila)).not.toMatch(/penicilina/i)
  })

  // El total alimenta la bitácora: "descargó 247 pacientes" en vez de "descargó".
  it('devuelve cuántos pacientes salieron, para auditarlo', async () => {
    repo.list.mockResolvedValue([PACIENTE, { ...PACIENTE, id: 11 }, { ...PACIENTE, id: 12 }])
    expect((await exportBuffer(1)).total).toBe(3)
  })

  /* Marca de origen: si el archivo acaba circulando fuera del sistema, se sabe
     de dónde salió y quién lo generó. */
  it('marca el archivo con quién lo generó', async () => {
    repo.list.mockResolvedValue([PACIENTE])
    const { buffer } = await exportBuffer(1, { generadoPor: 'ana.lopez' })
    const texto = JSON.stringify(await readRows(buffer))
    expect(texto).toMatch(/ana\.lopez/)
    expect(texto).toMatch(/datos personales/i)
  })

  // Solo internados: exportar bajas invitaría a "actualizarlas" sin reactivar
  it('exporta solo a los activos', async () => {
    await exportBuffer(1)
    expect(repo.list).toHaveBeenCalledWith(1, { all: false })
  })

  it('valida que la unidad lleve censo', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, uses_census: 0 })
    await expect(exportBuffer(1)).rejects.toMatchObject({ status: 400 })
  })
})

describe('carga masiva con ID (archivo exportado)', () => {
  const conId = async (filas) => {
    const { writeRows } = require('../lib/excel')
    return writeRows({
      sheetName: 'Censo',
      columns: [{ header: 'ID (no editar)' }, { header: 'Nombre' },
                { header: 'Fecha de nacimiento' }, { header: 'Área' }, { header: 'Notas' }],
      rows: filas,
    })
  }

  /* 🚨 Lo que la vía normal NO puede hacer: corregir el nombre. Sin ID, cambiar
     "Jesus" por "Jesús" crea un paciente nuevo. */
  it('corrige el nombre sin duplicar', async () => {
    repo.getById.mockResolvedValue(PACIENTE)
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: await conId([
      { 'ID (no editar)': 10, Nombre: 'Jesús Pérez', 'Fecha de nacimiento': '1980-05-20', 'Área': 'UMAE' },
    ]) })

    expect(r).toMatchObject({ created: 0, updated: 1 })
    expect(repo.updateProfile).toHaveBeenCalledWith(1, 10, expect.objectContaining({ name: 'Jesús Pérez' }))
    expect(repo.findExisting).not.toHaveBeenCalled()   // no casa por nombre
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('actualiza el área apuntando al ID', async () => {
    repo.getById.mockResolvedValue(PACIENTE)
    await bulkUpload({ user: USER, clientId: 1, fileBuffer: await conId([
      { 'ID (no editar)': 10, Nombre: 'Juan Pérez', 'Fecha de nacimiento': '1980-05-20', 'Área': 'Delegación' },
    ]) })
    expect(repo.updateProfile).toHaveBeenCalledWith(1, 10, expect.objectContaining({ department: 'Delegación' }))
  })

  /* El ID se busca acotado a la unidad (getById filtra por client_id), así que
     un ID de otra empresa no existe desde aquí. */
  it('un ID que no es de esta unidad se reporta, no actualiza nada', async () => {
    repo.getById.mockResolvedValue(null)
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: await conId([
      { 'ID (no editar)': 999, Nombre: 'Ajeno', 'Fecha de nacimiento': '1980-05-20', 'Área': 'UMAE' },
    ]) })

    expect(r.updated).toBe(0)
    expect(r.errors[0].error).toContain('999')
    expect(repo.updateProfile).not.toHaveBeenCalled()
  })

  // Un archivo mixto: filas con ID se editan, filas sin ID son altas nuevas
  it('acepta filas con y sin ID en el mismo archivo', async () => {
    repo.getById.mockResolvedValue(PACIENTE)
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: await conId([
      { 'ID (no editar)': 10, Nombre: 'Juan Pérez', 'Fecha de nacimiento': '1980-05-20', 'Área': 'UMAE' },
      { 'ID (no editar)': '', Nombre: 'Nueva Paciente', 'Fecha de nacimiento': '1990-01-15', 'Área': 'UMAE' },
    ]) })

    expect(r).toMatchObject({ updated: 1, created: 1 })
  })

  it('una fila con ID inválido no aborta el resto', async () => {
    repo.getById.mockResolvedValue(null)
    const r = await bulkUpload({ user: USER, clientId: 1, fileBuffer: await conId([
      { 'ID (no editar)': 777, Nombre: 'Fantasma', 'Fecha de nacimiento': '1980-05-20', 'Área': 'UMAE' },
      { 'ID (no editar)': '', Nombre: 'Nueva Paciente', 'Fecha de nacimiento': '1990-01-15', 'Área': 'UMAE' },
    ]) })

    expect(r.created).toBe(1)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0].line).toBe(2)
  })
})
