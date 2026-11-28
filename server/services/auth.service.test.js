import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   AUTENTICACIÓN Y CONTROL DE SESIÓN.

   Es la capa que decide quién entra y hasta cuándo. Dos agujeros reales que
   estas pruebas cierran:
     · `renew` no revalidaba al usuario, así que DESACTIVAR una cuenta no la
       sacaba mientras la persona siguiera usando la app;
     · el límite de intentos era por IP, no por cuenta.

   ⚠️ CJS: createRequire + spy sobre el repo, para no tocar Azure SQL.
───────────────────────────────────────────────────────────────────────── */
const require = createRequire(import.meta.url)
const bcrypt  = require('bcrypt')
const repo    = require('../repositories/users.repo')
const service = require('./auth.service.js')

// Hash real: verificar() usa bcrypt.compare, no un doble.
const CLAVE = 'secreta123'
let HASH

const USUARIO = () => ({
  id: 7, username: 'enf_umae', password: HASH, role: 'comandas', active: 1,
  client_id: 1, client_name: 'Demo Company C', client_type: 'hospital',
  manages_diets: 0, uses_census: 1, report_brand: 'demo-c',
  token_version: 3, failed_attempts: 0, locked_until: null,
})

const SESION = {
  id: 7, username: 'enf_umae', role: 'comandas', client_id: 1,
  client_name: 'Demo Company C', client_type: 'hospital', token_version: 3,
}

beforeEach(async () => {
  HASH = HASH || await bcrypt.hash(CLAVE, 4)   // 4 rondas: la prueba no mide fuerza
  vi.spyOn(repo, 'findByUsername').mockResolvedValue(USUARIO())
  vi.spyOn(repo, 'getById').mockResolvedValue(USUARIO())
  vi.spyOn(repo, 'getSessionState').mockResolvedValue({ active: 1, token_version: 3, last_ip: null, last_seen_at: null })
  vi.spyOn(repo, 'getClientFlags').mockResolvedValue(null)
  vi.spyOn(repo, 'registrarFallo').mockResolvedValue({})
  vi.spyOn(repo, 'limpiarFallos').mockResolvedValue({})
  vi.spyOn(repo, 'marcarLogin').mockResolvedValue({})
  vi.spyOn(repo, 'marcarActividad').mockResolvedValue({})
  vi.spyOn(repo, 'cambiarPassword').mockResolvedValue({})
})
afterEach(() => vi.restoreAllMocks())

describe('login', () => {
  it('con credenciales correctas devuelve al usuario y limpia los fallos', async () => {
    const u = await service.verificar('enf_umae', CLAVE, '10.0.0.1')
    expect(u.id).toBe(7)
    expect(repo.limpiarFallos).toHaveBeenCalledWith(7)
    expect(repo.marcarLogin).toHaveBeenCalledWith(7, '10.0.0.1')
  })

  // Mismo mensaje en los dos casos: no se confirma qué usuarios existen.
  it('no distingue "no existe" de "contraseña incorrecta"', async () => {
    repo.findByUsername.mockResolvedValue(null)
    const a = await service.verificar('fantasma', 'x', null).catch(e => e)
    repo.findByUsername.mockResolvedValue(USUARIO())
    const b = await service.verificar('enf_umae', 'mala', null).catch(e => e)
    expect(a.message).toBe(b.message)
    expect(a.status).toBe(401)
  })

  it('una cuenta inactiva no entra, aunque la clave sea correcta', async () => {
    repo.findByUsername.mockResolvedValue({ ...USUARIO(), active: 0 })
    await expect(service.verificar('enf_umae', CLAVE, null)).rejects.toMatchObject({ status: 401 })
  })
})

/* ── Bloqueo por CUENTA ───────────────────────────────────────────────────
   El limitador de index.js es por IP: no cubre a un atacante que rote IPs, y
   castiga a todos los que compartan salida a internet. Este va por cuenta. */
/* 🚨 Un usuario tecleado acaba en la bitácora Y en la consola del App Service.
   Hay quien escribe su contraseña en ese campo: si se registrara tal cual,
   quedaría en claro en dos lugares. */
describe('cómo se nombra un intento fallido', () => {
  it('una cuenta que existe se nombra tal cual', () => {
    expect(service.describirIntento('GB_ESG', true)).toBe('"GB_ESG"')
  })

  it('una que no existe NO se escribe: podría ser una contraseña', () => {
    expect(service.describirIntento('MiClaveSecreta9', false)).not.toContain('MiClaveSecreta9')
  })

  // Longitud e IP bastan para reconocer un bot; la cadena exacta no hace falta.
  it('pero deja la longitud, que es señal suficiente', () => {
    expect(service.describirIntento('abcdefghij', false)).toContain('10')
  })

  it.each([[null], [undefined], ['']])('no truena con %s', (v) => {
    expect(() => service.describirIntento(v, false)).not.toThrow()
  })
})

describe('bloqueo por intentos fallidos', () => {
  it('cada fallo se cuenta', async () => {
    await service.verificar('enf_umae', 'mala', null).catch(() => {})
    expect(repo.registrarFallo).toHaveBeenCalledWith(7, null)   // aún sin bloquear
  })

  it(`al fallo número ${service.MAX_INTENTOS} bloquea la cuenta`, async () => {
    repo.findByUsername.mockResolvedValue({ ...USUARIO(), failed_attempts: service.MAX_INTENTOS - 1 })
    const e = await service.verificar('enf_umae', 'mala', null).catch(x => x)
    expect(e.bloqueado).toBe(true)
    const [, hasta] = repo.registrarFallo.mock.calls.at(-1)
    expect(hasta).toBeInstanceOf(Date)
    expect(hasta.getTime()).toBeGreaterThan(Date.now())
  })

  /* 🚨 El bloqueo se revisa ANTES de la contraseña: si no, una cuenta bloqueada
     con la clave correcta entraría igual y el bloqueo no serviría de nada. */
  it('una cuenta bloqueada no entra ni con la contraseña correcta', async () => {
    repo.findByUsername.mockResolvedValue({
      ...USUARIO(), locked_until: new Date(Date.now() + 10 * 60000),
    })
    const e = await service.verificar('enf_umae', CLAVE, null).catch(x => x)
    expect(e.status).toBe(423)
    expect(e.message).toMatch(/bloqueada/i)
  })

  // Caduca sola: nadie puede dejar fuera a super_admin de forma permanente.
  it('el bloqueo vencido deja entrar otra vez', async () => {
    repo.findByUsername.mockResolvedValue({
      ...USUARIO(), locked_until: new Date(Date.now() - 60000),
    })
    await expect(service.verificar('enf_umae', CLAVE, null)).resolves.toMatchObject({ id: 7 })
  })
})

describe('renovación y revocación', () => {
  it('un usuario activo y en versión renueva', async () => {
    const { payload } = await service.renovar({ ...SESION }, '10.0.0.1')
    expect(payload.token_version).toBe(3)
  })

  /* 🚨 LA prueba: antes esto renovaba y la cuenta desactivada seguía
     trabajando indefinidamente. */
  it('una cuenta DESACTIVADA ya no renueva', async () => {
    repo.getSessionState.mockResolvedValue({ active: 0, token_version: 3 })
    await expect(service.renovar({ ...SESION }, null)).rejects.toMatchObject({ status: 401 })
  })

  it('una cuenta BORRADA ya no renueva', async () => {
    repo.getSessionState.mockResolvedValue(null)
    await expect(service.renovar({ ...SESION }, null)).rejects.toMatchObject({ status: 401 })
  })

  it('un token de una versión anterior no renueva', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, token_version: 4 })
    const e = await service.renovar({ ...SESION, token_version: 3 }, null).catch(x => x)
    expect(e.status).toBe(401)
    expect(e.message).toMatch(/otro lugar/i)
  })

  // Sesiones emitidas antes de que existiera la columna: no deben quedar fuera.
  it('un token sin token_version equivale a la versión 0', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, token_version: 0 })
    const sin = { ...SESION }; delete sin.token_version
    await expect(service.renovar(sin, null)).resolves.toBeTruthy()
  })

  // ⚠️ Con la base caída se conserva la sesión: es decisión, no descuido.
  it('si la base falla, no se corta la sesión de quien trabaja', async () => {
    repo.getSessionState.mockRejectedValue(new Error('SQL caído'))
    const { payload } = await service.renovar({ ...SESION }, null)
    expect(payload.id).toBe(7)
  })

  it('relee las banderas de la unidad sin re-login', async () => {
    repo.getClientFlags.mockResolvedValue({ manages_diets: 1, uses_census: 0, report_brand: 'operador' })
    const { payload } = await service.renovar({ ...SESION }, null)
    expect(payload).toMatchObject({ manages_diets: 1, uses_census: 0, report_brand: 'operador' })
  })

  /* 🚨 Un KIOSCO renueva indefinidamente y no vuelve a iniciar sesión: sin releer
     `type`, cambiar el tipo de unidad no le llega NUNCA y canSee lo deja con el
     menú equivocado para siempre. Ver client/src/context/landing.test.js. */
  it('relee el tipo de unidad: la terminal se reacomoda sin re-login', async () => {
    repo.getClientFlags.mockResolvedValue({ name: 'Demo Company C', type: 'comedor' })
    const { payload } = await service.renovar({ ...SESION }, null)
    expect(payload.client_type).toBe('comedor')
  })

  /* 🚨 Mismo criterio con el ROL: cambiar el rol de una cuenta NO sube
     token_version, y un kiosco renueva indefinidamente sin volver a iniciar
     sesión. Sin releerlo, pasar una terminal de scanner a cocina no le llegaría
     nunca y se quedaría sin pantallas. */
  it('relee el rol: un cambio de rol llega sin re-login', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, role: 'cocina', token_version: 3 })
    const { payload } = await service.renovar({ ...SESION, role: 'scanner' }, null)
    expect(payload.role).toBe('cocina')
  })

  /* 🚨 La EMPRESA también se relee: PUT /users/:id cambia client_id sin subir
     token_version, y la renovación copiaba la del token — una cuenta pasada de la
     empresa A a la B conservaba el alcance de A mientras siguiera usando la app. */
  it('si cambiaron a la cuenta de empresa, la renovación sigue a la base, no al token', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, role: 'admin_empresa', client_id: 9, token_version: 3 })
    const { payload } = await service.renovar({ ...SESION, role: 'admin_empresa', client_id: 3 }, null)
    expect(payload.client_id).toBe(9)
  })

  it('super_admin conserva la empresa que ELIGIÓ (no tiene una propia)', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, role: 'super_admin', client_id: null, token_version: 3 })
    const { payload } = await service.renovar({ ...SESION, role: 'super_admin', client_id: 3 }, null)
    expect(payload.client_id).toBe(3)
  })

  it('un estado sin client_id (fila o doble anterior) conserva el del token', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, role: 'admin_empresa', token_version: 3 })
    const { payload } = await service.renovar({ ...SESION, role: 'admin_empresa', client_id: 3 }, null)
    expect(payload.client_id).toBe(3)
  })

  it('un estado sin rol (fila anterior) conserva el del token', async () => {
    const { payload } = await service.renovar({ ...SESION, role: 'scanner' }, null)
    expect(payload.role).toBe('scanner')
  })

  it('si la unidad ya no se puede leer, conserva lo del token', async () => {
    repo.getClientFlags.mockRejectedValue(new Error('SQL caído'))
    const { payload } = await service.renovar({ ...SESION }, null)
    expect(payload.client_type).toBe('hospital')
  })

  // iat/exp los repone jwt.sign; si viajaran, el token nuevo heredaría la caducidad.
  it('no arrastra iat/exp del token viejo', async () => {
    const { payload } = await service.renovar({ ...SESION, iat: 1, exp: 2 }, null)
    expect(payload.iat).toBeUndefined()
    expect(payload.exp).toBeUndefined()
  })
})

/* ── Sesión concurrente ───────────────────────────────────────────────────
   No se bloquea —dos terminales de cocina con la misma cuenta es legítimo—
   pero se avisa, que es lo que el esquema de penalizaciones necesita. */
describe('sesión concurrente', () => {
  const reciente = () => new Date(Date.now() - 60000)

  it('detecta la misma cuenta desde dos orígenes', async () => {
    repo.getSessionState.mockResolvedValue({
      active: 1, token_version: 3, last_ip: '10.0.0.9', last_seen_at: reciente(),
    })
    const { concurrente } = await service.renovar({ ...SESION }, '10.0.0.1')
    expect(concurrente).toBe(true)
  })

  it('la misma IP no es concurrencia', async () => {
    repo.getSessionState.mockResolvedValue({
      active: 1, token_version: 3, last_ip: '10.0.0.1', last_seen_at: reciente(),
    })
    expect((await service.renovar({ ...SESION }, '10.0.0.1')).concurrente).toBe(false)
  })

  /* 🚨 Azure escribe el PUERTO en la IP y el navegador lo cambia en cada
     conexión: sin normalizar, CADA renovación avisaba de sesión concurrente y
     la bitácora se llenó de alertas rojas de una sola persona en una sola
     máquina. Se normaliza el valor GUARDADO para que las filas anteriores al
     arreglo tampoco den un último falso positivo. */
  it('la misma IP con distinto puerto NO es concurrencia', async () => {
    repo.getSessionState.mockResolvedValue({
      active: 1, token_version: 3, last_ip: '187.190.164.48:11474', last_seen_at: reciente(),
    })
    expect((await service.renovar({ ...SESION }, '187.190.164.48')).concurrente).toBe(false)
  })

  it('pero dos IPs distintas siguen avisando aunque traigan puerto', async () => {
    repo.getSessionState.mockResolvedValue({
      active: 1, token_version: 3, last_ip: '187.190.164.48:11474', last_seen_at: reciente(),
    })
    expect((await service.renovar({ ...SESION }, '201.123.122.202')).concurrente).toBe(true)
  })

  // Cambiar de red horas después NO es concurrencia: es la misma persona.
  it('un origen distinto pero ANTIGUO no cuenta', async () => {
    repo.getSessionState.mockResolvedValue({
      active: 1, token_version: 3, last_ip: '10.0.0.9',
      last_seen_at: new Date(Date.now() - 3 * 3600_000),
    })
    expect((await service.renovar({ ...SESION }, '10.0.0.1')).concurrente).toBe(false)
  })

  it('sin IP conocida no inventa concurrencia', async () => {
    expect((await service.renovar({ ...SESION }, null)).concurrente).toBe(false)
  })
})

describe('cambio de contraseña', () => {
  it('sube token_version y devuelve el payload nuevo', async () => {
    const p = await service.cambiarPassword({ ...SESION }, { current_password: CLAVE, new_password: 'otraclave9' })
    expect(p.token_version).toBe(4)
    expect(repo.cambiarPassword).toHaveBeenCalledWith(7, expect.any(String), 4)
  })

  it('rechaza si la actual no coincide', async () => {
    await expect(service.cambiarPassword({ ...SESION }, { current_password: 'mala', new_password: 'otraclave9' }))
      .rejects.toMatchObject({ status: 401 })
  })

  it('exige mínimo 8 caracteres', async () => {
    await expect(service.cambiarPassword({ ...SESION }, { current_password: CLAVE, new_password: 'corta' }))
      .rejects.toMatchObject({ status: 400 })
  })

  // Repetir la misma no cerraría nada y da falsa sensación de rotación.
  it('rechaza repetir la contraseña actual', async () => {
    await expect(service.cambiarPassword({ ...SESION }, { current_password: CLAVE, new_password: CLAVE }))
      .rejects.toMatchObject({ status: 400 })
  })
})

/* 🚨 Con un pase VENCIDO, la comprobación contra la base no se puede saltar.
   Sin esta regla, una base caída sería la forma de canjear un token muerto sin
   que nadie revise la cuenta: la puerta de gracia existe justamente PARA
   llegar a esa revisión. */
describe('renovación con un pase vencido', () => {
  it('con la base caída se NIEGA, no se conserva', async () => {
    repo.getSessionState.mockRejectedValue(new Error('base caída'))
    await expect(service.renovar({ ...SESION }, null, { vencido: true }))
      .rejects.toMatchObject({ status: 401 })
  })

  // Con pase vigente sigue conservándose: es la decisión de siempre
  it('con pase vigente y base caída se conserva', async () => {
    repo.getSessionState.mockRejectedValue(new Error('base caída'))
    await expect(service.renovar({ ...SESION }, null)).resolves.toBeTruthy()
  })

  /* La gracia solo abre la PUERTA: adentro se revisa lo mismo que siempre. Una
     cuenta desactivada o con la sesión cerrada desde Usuarios no pasa. */
  it('una cuenta desactivada tampoco pasa con la gracia', async () => {
    repo.getSessionState.mockResolvedValue({ active: 0, token_version: 0 })
    await expect(service.renovar({ ...SESION }, null, { vencido: true }))
      .rejects.toMatchObject({ status: 401 })
  })

  it('una sesión cerrada desde otro lugar tampoco', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, token_version: 5 })
    await expect(service.renovar({ ...SESION, token_version: 0 }, null, { vencido: true }))
      .rejects.toMatchObject({ status: 401 })
  })
})
