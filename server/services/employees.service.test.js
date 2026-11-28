import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   EMPLEADOS.

   Lo caro aquí no es dar de alta mal a alguien: es la CARGA MASIVA en modo
   `replace`, que da de baja a todo el que no venga en el archivo. Un Excel
   incompleto deja sin comer a la plantilla que faltó. Por eso el modo por
   defecto y el reparto altas/bajas tienen pruebas propias.

   El segundo riesgo es de identidad: un número de empleado reusado NO debe
   revivir a la persona anterior, o sus cobros viejos quedarían a nombre del
   nuevo.

   ⚠️ El servidor es CommonJS y `vi.mock` NO intercepta sus require() internos.
   Se carga repo y servicio con createRequire (mismo caché de Node) y se espían
   los métodos del repo.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/employees.repo')
const svc = require('./employees.service.js')
const { writeRows } = require('../lib/excel')

const CLIENTE = 1
const EMPLEADO = { id: 7, client_id: CLIENTE, employee_number: 'A100', name: 'Juan Pérez' }

// Excel real (no un doble): la carga masiva se rompe en el parseo tan seguido
// como en las reglas, y readRows/writeRows son el camino de producción.
const excel = (rows, columns) =>
  writeRows({ rows, sheetName: 'Empleados', columns: columns.map(h => ({ header: h, width: 15 })) })

const COLS_EMP = ['Numero', 'Nombre', 'Email', 'Departamento', 'Puesto']

beforeEach(() => {
  vi.spyOn(repo, 'findActiveByNumber').mockResolvedValue(null)
  vi.spyOn(repo, 'findInactiveByNumber').mockResolvedValue(null)
  vi.spyOn(repo, 'insert').mockResolvedValue({ lastID: 7 })
  vi.spyOn(repo, 'update').mockResolvedValue(undefined)
  vi.spyOn(repo, 'updateProfile').mockResolvedValue(undefined)
  vi.spyOn(repo, 'findActiveByExternalId').mockResolvedValue(null)
  vi.spyOn(repo, 'setExternalId').mockResolvedValue(undefined)
  vi.spyOn(repo, 'deactivate').mockResolvedValue(undefined)
  vi.spyOn(repo, 'listActiveIdNumber').mockResolvedValue([])
  vi.spyOn(repo, 'upsertAccessBatch').mockResolvedValue(0)
  vi.spyOn(repo, 'listActiveBasic').mockResolvedValue([EMPLEADO])
  vi.spyOn(repo, 'accessByClient').mockResolvedValue([])
  vi.spyOn(repo, 'accessRowsByClient').mockResolvedValue([])
  vi.spyOn(repo, 'accessByEmployee').mockResolvedValue([])
  vi.spyOn(repo, 'servicesForClient').mockResolvedValue([{ id: 2, name: 'Comida' }])
  vi.spyOn(repo, 'upsertAccess').mockResolvedValue(undefined)
  vi.spyOn(repo, 'getByIdWithClient').mockResolvedValue({ ...EMPLEADO })
  vi.spyOn(repo, 'getClientIdOf').mockResolvedValue({ client_id: CLIENTE })
  vi.spyOn(repo, 'setBiometric').mockResolvedValue(undefined)
  vi.spyOn(repo, 'clearBiometric').mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())

// ── Alta individual ──────────────────────────────────────────────────────
describe('alta de empleado', () => {
  it('exige número y empresa', async () => {
    await expect(svc.create({ clientId: CLIENTE, body: {} })).rejects.toMatchObject({ status: 400 })
    await expect(svc.create({ clientId: null, body: { employee_number: 'A1' } }))
      .rejects.toMatchObject({ status: 400 })
  })

  it('el número admite solo letras y números, máximo 16', async () => {
    for (const malo of ['A 100', 'A@100', 'A'.repeat(17), 'EMP-001'])
      await expect(svc.create({ clientId: CLIENTE, body: { employee_number: malo } }))
        .rejects.toMatchObject({ status: 400 })

    await expect(svc.create({ clientId: CLIENTE, body: { employee_number: 'A100' } })).resolves.toBeTruthy()
  })

  it('rechaza un número que ya tiene un empleado ACTIVO', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7 })
    await expect(svc.create({ clientId: CLIENTE, body: { employee_number: 'A100' } }))
      .rejects.toMatchObject({ status: 409 })
    expect(repo.insert).not.toHaveBeenCalled()
  })

  /* Si el número lo tiene un INACTIVO se devuelve su id, para que la pantalla
     ofrezca reactivarlo. Sin eso, el usuario ve un 409 sin salida. */
  it('si el número es de un inactivo, devuelve su id para reactivar', async () => {
    repo.findInactiveByNumber.mockResolvedValue({ id: 42, name: 'Ana' })
    await expect(svc.create({ clientId: CLIENTE, body: { employee_number: 'A100' } }))
      .rejects.toMatchObject({ status: 409, extra: { inactive_id: 42 } })
  })

  /* La plantilla traía ejemplos con guion (EMP-001) que el alta rechazaba: la
     guía enseñaba un formato inválido. Esta prueba mantiene las dos parejas. */
  it('los ejemplos de la plantilla pasan la validación del alta', async () => {
    const { readRows } = require('../lib/excel')
    const { buffer, filename } = await svc.templateBuffer()
    const filas = await readRows(buffer)

    expect(filename).toBe('plantilla_empleados.xlsx')
    expect(filas.length).toBeGreaterThan(0)
    for (const fila of filas)
      await expect(svc.create({ clientId: CLIENTE, body: { employee_number: fila.Numero } }),
                   `ejemplo "${fila.Numero}"`).resolves.toBeTruthy()
  })
})

// ── ID del lector (external_employee_id) ─────────────────────────────────
/* 🚨 Un id mal puesto no truena: esa persona no cobra por terminal, o le cobra a
   otra. Lo escriben solo el operador y el ADC, y se decide en el SERVIDOR. */
describe('ID del lector: alta', () => {
  const alta = (role, extra = {}) =>
    svc.create({ clientId: CLIENTE, role, body: { employee_number: 'A100', ...extra } })

  it('super_admin y adc lo guardan, independiente del número', async () => {
    for (const role of ['super_admin', 'adc']) {
      repo.insert.mockClear()
      await alta(role, { external_employee_id: '5' })
      expect(repo.insert).toHaveBeenCalledWith(
        expect.objectContaining({ employee_number: 'A100', external_employee_id: '5' }))
    }
  })

  it('admin_empresa o cualquier otro rol: se IGNORA aunque lo mande directo a la API', async () => {
    for (const role of ['admin_empresa', 'scanner', 'comandas', undefined]) {
      repo.insert.mockClear()
      await alta(role, { external_employee_id: '5' })
      expect(repo.insert, String(role)).toHaveBeenCalledWith(
        expect.objectContaining({ external_employee_id: null }))
    }
    expect(repo.findActiveByExternalId).not.toHaveBeenCalled()
  })

  it('vacío o solo espacios se guarda como NULL, no como cadena vacía', async () => {
    for (const v of ['', '   ', null, undefined]) {
      repo.insert.mockClear()
      await alta('super_admin', { external_employee_id: v })
      expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ external_employee_id: null }))
    }
  })

  it('rechaza formato inválido o más de 32 caracteres', async () => {
    for (const malo of ['5 5', 'A-5', 'x'.repeat(33)])
      await expect(alta('super_admin', { external_employee_id: malo }))
        .rejects.toMatchObject({ status: 400 })
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('un id que ya tiene otro activo de la empresa da 409 con su nombre y no inserta', async () => {
    repo.findActiveByExternalId.mockResolvedValue({ id: 3, employee_number: 'Z9', name: 'Ana López' })
    await expect(alta('super_admin', { external_employee_id: '5' }))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('Ana López') })
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('un choque del índice (carrera) también sale como 409, no 500', async () => {
    repo.insert.mockRejectedValueOnce(Object.assign(new Error('dup'), { number: 2601 }))
    await expect(alta('super_admin', { external_employee_id: '5' }))
      .rejects.toMatchObject({ status: 409 })
  })
})

describe('ID del lector: edición', () => {
  const edita = (role, body) =>
    svc.update({ id: 7, clientId: CLIENTE, role, body: { employee_number: 'A100', name: 'Juan', ...body } })

  it('campo AUSENTE: no se toca (activar/desactivar no puede borrarlo)', async () => {
    const r = await edita('super_admin', { active: 0 })
    expect(repo.setExternalId).not.toHaveBeenCalled()
    expect(r.id_lector).toBeNull()
  })

  it('el UPDATE general nunca lleva la columna', async () => {
    await edita('super_admin', { external_employee_id: '5' })
    expect(repo.update.mock.calls[0][1]).not.toHaveProperty('external_employee_id')
  })

  it('cambiarlo lo persiste y devuelve antes/después para la bitácora', async () => {
    repo.getByIdWithClient.mockResolvedValue({ ...EMPLEADO, external_employee_id: '5' })
    const r = await edita('adc', { external_employee_id: '9' })
    expect(repo.setExternalId).toHaveBeenCalledWith(7, '9')
    expect(r.id_lector).toEqual({ antes: '5', despues: '9' })
  })

  it('mandar el mismo valor no escribe ni genera evento', async () => {
    repo.getByIdWithClient.mockResolvedValue({ ...EMPLEADO, external_employee_id: '5' })
    const r = await edita('super_admin', { external_employee_id: '5' })
    expect(repo.setExternalId).not.toHaveBeenCalled()
    expect(r.id_lector).toBeNull()
  })

  it('vaciarlo a propósito lo deja en NULL', async () => {
    repo.getByIdWithClient.mockResolvedValue({ ...EMPLEADO, external_employee_id: '5' })
    await edita('super_admin', { external_employee_id: '' })
    expect(repo.setExternalId).toHaveBeenCalledWith(7, null)
  })

  it('admin_empresa: se ignora y no se consulta nada', async () => {
    const r = await edita('admin_empresa', { external_employee_id: '9' })
    expect(repo.setExternalId).not.toHaveBeenCalled()
    expect(repo.findActiveByExternalId).not.toHaveBeenCalled()
    expect(r.id_lector).toBeNull()
  })

  it('el id de otro activo da 409 y NO escribe nada (ni los demás campos)', async () => {
    repo.findActiveByExternalId.mockResolvedValue({ id: 3, employee_number: 'Z9', name: 'Ana López' })
    await expect(edita('super_admin', { external_employee_id: '9' }))
      .rejects.toMatchObject({ status: 409 })
    expect(repo.update).not.toHaveBeenCalled()
    expect(repo.setExternalId).not.toHaveBeenCalled()
  })

  it('al buscar duplicados excluye al propio empleado', async () => {
    await edita('super_admin', { external_employee_id: '9' })
    expect(repo.findActiveByExternalId).toHaveBeenCalledWith('9', CLIENTE, 7)
  })

  it('reactivar a alguien cuyo id ya tomó otro (índice) da 409', async () => {
    repo.update.mockRejectedValueOnce(Object.assign(new Error('dup'), { number: 2627 }))
    await expect(edita('super_admin', { active: 1 })).rejects.toMatchObject({ status: 409 })
  })

  it('cambiar el número de empleado no toca el id', async () => {
    await edita('super_admin', { employee_number: 'B200' })
    expect(repo.setExternalId).not.toHaveBeenCalled()
  })
})

describe('ID del lector: la carga masiva solo lo escribe el operador/ADC con la columna «ID Biometrico»', () => {
  const COLS_ID = [...COLS_EMP, 'ID Biometrico']
  const subir = async (rows, role = 'super_admin') =>
    svc.bulkUpload({ clientId: CLIENTE, fileBuffer: await excel(rows, COLS_ID), role })

  it('alta: el insert lleva el ID de la columna y se cuenta', async () => {
    const r = await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'A100' }])
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ external_employee_id: 'A100' }))
    expect(r).toMatchObject({ created: 1, ids: 1 })
  })

  it('existente sin ID: se actualiza el perfil y se escribe el ID', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7, external_employee_id: null })
    const r = await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'A100' }], 'adc')
    expect(repo.setExternalId).toHaveBeenCalledWith(7, 'A100')
    expect(r).toMatchObject({ updated: 1, ids: 1 })
  })

  it('existente que ya tiene ese mismo ID: no se reescribe ni se cuenta', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7, external_employee_id: 'A100' })
    const r = await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'A100' }])
    expect(repo.setExternalId).not.toHaveBeenCalled()
    expect(r.ids).toBe(0)
  })

  it('celda vacía = no se toca: nunca borra un ID existente', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7, external_employee_id: 'A100' })
    await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': '' }])
    expect(repo.setExternalId).not.toHaveBeenCalled()
  })

  it('ID repetido en otro activo: esa fila da error con nombre y NO se procesa; el lote sigue', async () => {
    repo.findActiveByExternalId.mockResolvedValueOnce({ id: 99, employee_number: 'B1', name: 'Ana' })
    const r = await subir([
      { Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'B1' },
      { Numero: 'A200', Nombre: 'Luis', 'ID Biometrico': 'A200' }])
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toContain('A100')
    expect(r.errors[0]).toContain('Ana')
    expect(r).toMatchObject({ created: 1, ids: 1 })
    expect(repo.insert).toHaveBeenCalledTimes(1)
  })

  it('ID con caracteres inválidos: error en esa fila', async () => {
    const r = await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'A-1' }])
    expect(r.errors).toHaveLength(1)
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('la fila del existente excluye su propio id al validar repetidos', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7, external_employee_id: null })
    await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'A100' }])
    expect(repo.findActiveByExternalId).toHaveBeenCalledWith('A100', CLIENTE, 7)
  })

  it('otros roles (admin_empresa, sin rol): la columna se ignora aunque venga llena', async () => {
    for (const role of ['admin_empresa', null]) {   // null, no undefined: undefined activaría el default de `subir`
      repo.insert.mockClear()
      const r = await subir([{ Numero: 'A100', Nombre: 'Juan', 'ID Biometrico': 'A100' }], role)
      expect(repo.insert.mock.calls[0][0].external_employee_id ?? null).toBeNull()
      expect(r).not.toHaveProperty('ids')
    }
    expect(repo.setExternalId).not.toHaveBeenCalled()
  })

  it('la plantilla trae la columna solo para quien puede escribirla', async () => {
    const { readRows } = require('../lib/excel')
    const con = await readRows((await svc.templateBuffer({ conIdLector: true })).buffer)
    const sin = await readRows((await svc.templateBuffer()).buffer)
    expect(con[0]['ID Biometrico']).toBe(con[0].Numero)
    expect(sin[0]).not.toHaveProperty('ID Biometrico')
    expect(svc.puedeIdLector('adc')).toBe(true)
    expect(svc.puedeIdLector('admin_empresa')).toBe(false)
  })
})

describe('ID del lector: sin la columna, la carga masiva no lo toca', () => {
  it('al crear, el insert va sin id (NULL)', async () => {
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan' }], COLS_EMP)
    await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(repo.insert.mock.calls[0][0].external_employee_id ?? null).toBeNull()
  })

  it('al actualizar a un existente no lo toca', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7 })
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan' }], COLS_EMP)
    await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(repo.setExternalId).not.toHaveBeenCalled()
    expect(repo.updateProfile.mock.calls[0][1]).not.toHaveProperty('external_employee_id')
  })

  it('aunque el Excel traiga una columna con ese nombre, se ignora', async () => {
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan', external_employee_id: '5' }],
                             [...COLS_EMP, 'external_employee_id'])
    await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(repo.insert.mock.calls[0][0].external_employee_id ?? null).toBeNull()
  })
})

// ── Aislamiento entre empresas ───────────────────────────────────────────
describe('un admin de empresa no toca empleados de otra', () => {
  it('consultar a un empleado ajeno da 403', async () => {
    repo.getByIdWithClient.mockResolvedValue({ ...EMPLEADO, client_id: 99 })
    await expect(svc.getOne(7, CLIENTE)).rejects.toMatchObject({ status: 403 })
  })

  it('super_admin (scope null) sí puede', async () => {
    repo.getByIdWithClient.mockResolvedValue({ ...EMPLEADO, client_id: 99 })
    await expect(svc.getOne(7, null)).resolves.toMatchObject({ id: 7 })
  })

  it('guardar huella de un empleado ajeno da 403', async () => {
    repo.getClientIdOf.mockResolvedValue({ client_id: 99 })
    await expect(svc.setBiometric({ id: 7, scope: CLIENTE, template: 'x' }))
      .rejects.toMatchObject({ status: 403 })
    expect(repo.setBiometric).not.toHaveBeenCalled()
  })

  it('borrar huella de un empleado ajeno da 403', async () => {
    repo.getClientIdOf.mockResolvedValue({ client_id: 99 })
    await expect(svc.clearBiometric({ id: 7, scope: CLIENTE })).rejects.toMatchObject({ status: 403 })
    expect(repo.clearBiometric).not.toHaveBeenCalled()
  })

  it('un empleado que no existe da 404, no 403', async () => {
    repo.getClientIdOf.mockResolvedValue(undefined)
    await expect(svc.setBiometric({ id: 7, scope: CLIENTE, template: 'x' }))
      .rejects.toMatchObject({ status: 404 })
  })
})

// ── Carga masiva: el modo replace es el que puede hacer daño ─────────────
describe('carga masiva de empleados', () => {
  it('exige empresa y archivo', async () => {
    await expect(svc.bulkUpload({ clientId: null, fileBuffer: Buffer.from('') }))
      .rejects.toMatchObject({ status: 400 })
    await expect(svc.bulkUpload({ clientId: CLIENTE, fileBuffer: null }))
      .rejects.toMatchObject({ status: 400 })
  })

  /* 🚨 El default NO da de baja a nadie. Solo un 'replace' explícito lo hace:
     un modo mal escrito (o ausente) no puede vaciar la plantilla. */
  it('cualquier modo que no sea "replace" es upsert y NO da de baja', async () => {
    repo.listActiveIdNumber.mockResolvedValue([{ id: 9, employee_number: 'VIEJO' }])
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan' }], COLS_EMP)

    for (const modo of [undefined, '', 'reemplazar', 'REPLACE', 'sustituir']) {
      const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file, mode: modo })
      expect(r.mode).toBe('upsert')
      expect(r.deactivated).toBe(0)
    }
    expect(repo.deactivate).not.toHaveBeenCalled()
  })

  it('en modo replace da de baja a los que NO vienen en el archivo', async () => {
    repo.listActiveIdNumber.mockResolvedValue([
      { id: 9, employee_number: 'AUSENTE' },
      { id: 10, employee_number: 'A100' },
    ])
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file, mode: 'replace' })
    expect(r.deactivated).toBe(1)
    expect(repo.deactivate).toHaveBeenCalledTimes(1)
    expect(repo.deactivate).toHaveBeenCalledWith(9)   // el ausente, no el del archivo
  })

  it('actualiza al que ya está activo en vez de duplicarlo', async () => {
    repo.findActiveByNumber.mockResolvedValue({ id: 7 })
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan Nuevo' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r).toMatchObject({ created: 0, updated: 1 })
    expect(repo.insert).not.toHaveBeenCalled()
    expect(repo.updateProfile).toHaveBeenCalledWith(7, expect.objectContaining({ name: 'Juan Nuevo' }))
  })

  /* Identidad: el número solo se empareja con ACTIVOS. Si quedó libre porque su
     dueño se dio de baja, se crea persona NUEVA — reactivar al anterior le
     heredaría sus cobros al nuevo. */
  it('un número que solo tiene un INACTIVO crea persona nueva, no lo revive', async () => {
    repo.findActiveByNumber.mockResolvedValue(null)
    repo.findInactiveByNumber.mockResolvedValue({ id: 42, name: 'Ana Vieja' })
    const file = await excel([{ Numero: 'A100', Nombre: 'Beto Nuevo' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r).toMatchObject({ created: 1, updated: 0 })
    expect(repo.updateProfile).not.toHaveBeenCalled()
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'Beto Nuevo' }))
  })

  /* La carga masiva era la puerta ancha: aceptaba números que el alta
     individual rechaza. Ahora aplica la misma regla. */
  it('rechaza un número inválido, igual que el alta individual', async () => {
    const file = await excel(
      [{ Numero: 'EMP-001', Nombre: 'Con guion' },
       { Numero: 'A'.repeat(17), Nombre: 'Muy largo' },
       { Numero: 'A100', Nombre: 'Válido' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r.created).toBe(1)
    expect(r.errors).toHaveLength(2)
    expect(r.errors[0]).toContain('EMP-001')
    expect(repo.insert).toHaveBeenCalledTimes(1)
  })

  /* 🚨 En modo replace, una fila inválida NO debe dar de baja a nadie: el
     archivo mencionaba a esa persona aunque su número viniera mal escrito. */
  it('una fila inválida no provoca bajas en modo replace', async () => {
    repo.listActiveIdNumber.mockResolvedValue([{ id: 9, employee_number: 'EMP-001' }])
    const file = await excel([{ Numero: 'EMP-001', Nombre: 'Con guion' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file, mode: 'replace' })
    expect(r.errors).toHaveLength(1)
    expect(r.deactivated).toBe(0)
    expect(repo.deactivate).not.toHaveBeenCalled()
  })

  it('una fila sin número se reporta pero no aborta el resto', async () => {
    const file = await excel(
      [{ Numero: '', Nombre: 'Sin número' }, { Numero: 'A100', Nombre: 'Juan' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r.created).toBe(1)
    expect(r.errors).toHaveLength(1)
  })

  it('un insert que truena no tumba el lote', async () => {
    repo.insert.mockRejectedValueOnce(new Error('String or binary data would be truncated'))
    const file = await excel(
      [{ Numero: 'A100', Nombre: 'Falla' }, { Numero: 'B200', Nombre: 'Pasa' }], COLS_EMP)

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r.created).toBe(1)
    expect(r.errors[0]).toContain('A100')
  })

  it('acepta los encabezados alternos (nombre, numero_empleado, name…)', async () => {
    const file = await excel([{ numero_empleado: 'A100', nombre: 'Juan', correo: 'j@x.com' }],
                             ['numero_empleado', 'nombre', 'correo'])

    const r = await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r.created).toBe(1)
    expect(repo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ employee_number: 'A100', name: 'Juan', email: 'j@x.com' }))
  })

  it('los campos vacíos se guardan como NULL, no como cadena vacía', async () => {
    const file = await excel([{ Numero: 'A100', Nombre: 'Juan', Email: '', Departamento: '', Puesto: '' }], COLS_EMP)

    await svc.bulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(repo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ email: null, department: null, position: null }))
  })
})

// ── Acceso a servicios: decide quién puede cobrar qué ────────────────────
describe('carga masiva de acceso a servicios', () => {
  const COLS_SVC = ['Numero', 'Nombre', 'Comida', 'Comida_LimiteDia', 'Comida_LimiteSemana']

  /* La plantilla se resuelve en UNA consulta (antes era una búsqueda por
     renglón) y las autorizaciones se escriben en UN lote al final. */
  const conPlantilla = (...nums) =>
    repo.listActiveIdNumber.mockResolvedValue(nums.map((n, i) => ({ id: 7 + i, employee_number: n })))
  // Lo que habría recibido el upsert de a uno, para no perder las aserciones
  const filas = () => repo.upsertAccessBatch.mock.calls.at(-1)?.[0] ?? []

  it('exige empresa y archivo', async () => {
    await expect(svc.servicesBulkUpload({ clientId: null, fileBuffer: Buffer.from('') }))
      .rejects.toMatchObject({ status: 400 })
    await expect(svc.servicesBulkUpload({ clientId: CLIENTE, fileBuffer: null }))
      .rejects.toMatchObject({ status: 400 })
  })

  it('SI / 1 / TRUE habilitan; cualquier otra cosa bloquea', async () => {
    conPlantilla('A100')
    for (const [valor, esperado] of [['SI', 1], ['si', 1], ['1', 1], ['TRUE', 1],
                                     ['NO', 0], ['no', 0], ['0', 0], ['tal vez', 0]]) {
      repo.upsertAccessBatch.mockClear()
      const file = await excel([{ Numero: 'A100', Comida: valor }], COLS_SVC)
      await svc.servicesBulkUpload({ clientId: CLIENTE, fileBuffer: file })
      expect(filas(), `valor "${valor}"`).toEqual([
        { employee_id: 7, service_type_id: 2, enabled: esperado, daily_limit: 0, weekly_limit: 0 }])
    }
  })

  // Celda vacía = SI. El default es permisivo: la plantilla se baja con todos
  // los servicios abiertos y se editan solo las excepciones.
  it('una celda vacía deja el servicio habilitado', async () => {
    conPlantilla('A100')
    const file = await excel([{ Numero: 'A100', Comida: '' }], COLS_SVC)
    await svc.servicesBulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(filas()).toEqual([
      { employee_id: 7, service_type_id: 2, enabled: 1, daily_limit: 0, weekly_limit: 0 }])
  })

  it('lee los límites diario y semanal; la basura cuenta como sin límite', async () => {
    conPlantilla('A100')
    const file = await excel(
      [{ Numero: 'A100', Comida: 'SI', Comida_LimiteDia: 2, Comida_LimiteSemana: 'x' }], COLS_SVC)

    await svc.servicesBulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(filas()).toEqual([
      { employee_id: 7, service_type_id: 2, enabled: 1, daily_limit: 2, weekly_limit: 0 }])
  })

  it('un empleado inexistente se reporta y el resto sigue', async () => {
    conPlantilla('A100')
    const file = await excel(
      [{ Numero: 'FANTASMA', Comida: 'SI' }, { Numero: 'A100', Comida: 'SI' }], COLS_SVC)

    const r = await svc.servicesBulkUpload({ clientId: CLIENTE, fileBuffer: file })
    expect(r.updated).toBe(1)
    expect(r.errors[0]).toContain('FANTASMA')
  })
})

// ── Lecturas ─────────────────────────────────────────────────────────────
describe('empleados con sus servicios', () => {
  it('exige empresa', async () => {
    await expect(svc.listWithServices(null)).rejects.toMatchObject({ status: 400 })
  })

  it('agrupa el acceso por empleado y deja [] al que no tiene', async () => {
    repo.listActiveBasic.mockResolvedValue([EMPLEADO, { id: 8, employee_number: 'B200' }])
    repo.accessByClient.mockResolvedValue([
      { employee_id: 7, service_type_id: 2, enabled: 1 },
      { employee_id: 7, service_type_id: 3, enabled: 0 },
    ])

    const r = await svc.listWithServices(CLIENTE)
    expect(r[0].services).toHaveLength(2)
    expect(r[1].services).toEqual([])
  })
})

describe('plantilla de servicios', () => {
  it('exige empresa', async () => {
    await expect(svc.servicesTemplateBuffer(null)).rejects.toMatchObject({ status: 400 })
  })

  // Sin fila de acceso el empleado sale como habilitado: refleja lo que hace el
  // cobro real (solo un enabled=0 explícito bloquea).
  it('un empleado sin fila de acceso sale habilitado y sin límites', async () => {
    const { buffer, filename } = await svc.servicesTemplateBuffer(CLIENTE)
    const { readRows } = require('../lib/excel')
    const [fila] = await readRows(buffer)

    expect(filename).toBe('servicios_empleados.xlsx')
    expect(fila).toMatchObject({ Comida: 'SI', Comida_LimiteDia: 0, Comida_LimiteSemana: 0 })
  })

  it('refleja el bloqueo y los límites que ya tiene guardados', async () => {
    repo.accessRowsByClient.mockResolvedValue([
      { employee_id: 7, service_type_id: 2, enabled: 0, daily_limit: 1, weekly_limit: 5 },
    ])
    const { buffer } = await svc.servicesTemplateBuffer(CLIENTE)
    const { readRows } = require('../lib/excel')
    const [fila] = await readRows(buffer)

    expect(fila).toMatchObject({ Comida: 'NO', Comida_LimiteDia: 1, Comida_LimiteSemana: 5 })
  })
})

describe('guardar acceso a servicios', () => {
  it('acepta un objeto suelto o un arreglo', async () => {
    await svc.saveServices(7, { service_type_id: 2, enabled: 1, daily_limit: 3 })
    expect(repo.upsertAccess).toHaveBeenCalledWith(7, 2, 1, 3, 0)

    repo.upsertAccess.mockClear()
    await svc.saveServices(7, [{ service_type_id: 2 }, { service_type_id: 3, enabled: 0 }])
    expect(repo.upsertAccess).toHaveBeenCalledTimes(2)
    expect(repo.upsertAccess).toHaveBeenLastCalledWith(7, 3, 0, 0, 0)
  })

  /* El campo puede quedar vacío mientras se teclea, y '' iría como TEXTO a un
     parámetro INT. 0 = sin límite. */
  it.each([[''], ['abc'], [null], [undefined], [NaN], [-5]])(
    'un límite inválido (%s) se guarda como 0', async (v) => {
      await svc.saveServices(7, { service_type_id: 2, enabled: 1, daily_limit: v })
      expect(repo.upsertAccess).toHaveBeenCalledWith(7, 2, 1, 0, 0)
    })

  // Un decimal se trunca; no se descarta. 2.7 comidas al día son 2.
  it('un límite decimal se trunca', async () => {
    await svc.saveServices(7, { service_type_id: 2, enabled: 1, daily_limit: 2.7 })
    expect(repo.upsertAccess).toHaveBeenCalledWith(7, 2, 1, 2, 0)
  })

  it('un límite en texto se guarda como número', async () => {
    await svc.saveServices(7, { service_type_id: 2, enabled: 1, daily_limit: '3', weekly_limit: '12' })
    expect(repo.upsertAccess).toHaveBeenCalledWith(7, 2, 1, 3, 12)
  })

  it('el guardado masivo normaliza igual', async () => {
    await svc.bulkServices([{ employee_id: 9, service_type_id: 2, enabled: 1, daily_limit: '' }])
    expect(repo.upsertAccessBatch).toHaveBeenCalledWith([
      { employee_id: 9, service_type_id: 2, enabled: 1, daily_limit: 0, weekly_limit: 0 }])
  })

  /* 🚨 UNA escritura, no una por celda: 195 empleados x 6 servicios eran 1,170
     viajes en serie dentro de una petición que App Service corta a los 230 s. */
  it('el guardado masivo escribe en UN solo lote', async () => {
    const muchas = Array.from({ length: 300 }, (_, i) =>
      ({ employee_id: i + 1, service_type_id: 2, enabled: 1, daily_limit: 0 }))
    await svc.bulkServices(muchas)
    expect(repo.upsertAccessBatch).toHaveBeenCalledTimes(1)
    expect(repo.upsertAccessBatch.mock.calls[0][0]).toHaveLength(300)
  })

  it('descarta las entradas sin empleado o sin servicio', async () => {
    await svc.bulkServices([{ service_type_id: 2 }, { employee_id: 9 }, {}])
    expect(repo.upsertAccessBatch).toHaveBeenCalledWith([])
  })

  it('normaliza enabled a 1/0 aunque llegue booleano', async () => {
    await svc.saveServices(7, { service_type_id: 2, enabled: true })
    expect(repo.upsertAccess).toHaveBeenCalledWith(7, 2, 1, 0, 0)

    repo.upsertAccess.mockClear()
    await svc.saveServices(7, { service_type_id: 2, enabled: false })
    expect(repo.upsertAccess).toHaveBeenCalledWith(7, 2, 0, 0, 0)
  })
})
