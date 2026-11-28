import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const repo = require('../repositories/entregas.repo.js')
const comandasRepo = require('../repositories/comandas.repo.js')
const service = require('./entregas.service.js')

/* ─────────────────────────────────────────────────────────────────────────
   RECEPCIÓN DE CHAROLAS (Frente 3).

   El encargado del hospital NO tiene cuenta de CafeteriaMS: firma en el dispositivo
   del repartidor. Lo que promete el módulo es "atribución objetiva de causa
   raíz", y eso sale de TRES cifras y DOS comparaciones — cada diferencia
   apunta a un responsable distinto.
───────────────────────────────────────────────────────────────────────── */

const HOSPITAL = { id: 1, type: 'hospital' }
const USUARIO  = { id: 4, username: 'repartidor', full_name: 'Luis Mora' }
const AREA     = 'Nuestra Señora del Patrocinio'
const base = (extra = {}) => ({
  date: '2026-08-09', meal: 'desayuno', department: AREA,
  received_by: 'Cecilia Badillo', signature: 'data:image/png;base64,AAA', ...extra,
})

beforeEach(() => {
  vi.spyOn(comandasRepo, 'getClient').mockResolvedValue(HOSPITAL)
  vi.spyOn(repo, 'contarPacientes').mockResolvedValue(14)
  vi.spyOn(repo, 'contarEnviadas').mockResolvedValue(12)
  vi.spyOn(repo, 'buscar').mockResolvedValue(null)
  vi.spyOn(repo, 'insertar').mockResolvedValue({ lastID: 55 })
})
afterEach(() => vi.restoreAllMocks())

describe('las tres cifras', () => {
  it('devuelve pacientes, enviadas y si ya se firmó', async () => {
    const r = await service.resumen(1, base())
    expect(r).toMatchObject({ patients: 14, sent: 12, recibida: null })
  })

  /* enviadas < pacientes NO es un error: hay ayunos, cirugías y altas del día.
     Se muestra; lo que lo convierte en señal es que el encargado diga que falta. */
  it('no se queja de que se envíen menos que pacientes hay', async () => {
    await expect(service.resumen(1, base())).resolves.toBeTruthy()
  })

  it('exige fecha, turno y área', async () => {
    await expect(service.resumen(1, { date: '2026-08-09' })).rejects.toThrow(/requeridos/i)
  })
})

describe('registrar la firma', () => {
  it('sin diferencia se toma lo enviado', async () => {
    const r = await service.registrar(USUARIO, 1, base())
    expect(r).toMatchObject({ sent: 12, received: 12, diferencia: 0 })
  })

  it('guarda las tres cifras juntas', async () => {
    await service.registrar(USUARIO, 1, base())
    expect(repo.insertar.mock.calls[0][0]).toMatchObject({ patients: 14, sent: 12, received: 12 })
  })

  it('registra quién del operador capturó, con su nombre de persona', async () => {
    await service.registrar(USUARIO, 1, base())
    expect(repo.insertar.mock.calls[0][0].delivered_by_name).toBe('Luis Mora')
  })

  // Una firma por (área, turno, día): el encargado firma al TERMINAR el área.
  it('no se puede firmar dos veces la misma área y turno', async () => {
    repo.buscar.mockResolvedValue({ id: 9 })
    await expect(service.registrar(USUARIO, 1, base())).rejects.toThrow(/ya tiene firma/i)
  })

  it('no se firma un área a la que no se envió nada', async () => {
    repo.contarEnviadas.mockResolvedValue(0)
    await expect(service.registrar(USUARIO, 1, base())).rejects.toThrow(/no hay charolas/i)
  })

  it('acepta una unidad que tiene hospital Y comedor', async () => {
    comandasRepo.getClient.mockResolvedValue({ id: 1, type: 'comedor,hospital' })
    await expect(service.registrar(USUARIO, 1, base())).resolves.toBeTruthy()
  })

  it('solo en unidades hospital', async () => {
    comandasRepo.getClient.mockResolvedValue({ id: 1, type: 'comedor' })
    await expect(service.registrar(USUARIO, 1, base())).rejects.toThrow(/hospital/i)
  })
})

/* 🚨 La firma se guardaba y NO había forma de verla: se escribió la consulta y
   nunca se expuso. Una evidencia que no se puede enseñar no sirve de evidencia. */
describe('ver el comprobante', () => {
  it('devuelve la firma guardada', async () => {
    vi.spyOn(repo, 'firmaDe').mockResolvedValue({ signature: 'data:image/png;base64,AAA' })
    expect((await service.firma(1, 55)).signature).toMatch(/^data:image\/png/)
  })

  // El id se acota a la unidad: uno de otra empresa no existe desde aquí.
  it('una entrega de otra unidad no existe', async () => {
    vi.spyOn(repo, 'firmaDe').mockResolvedValue(null)
    await expect(service.firma(1, 999)).rejects.toThrow(/no encontrada/i)
  })

  it('una entrega sin firma lo dice, no devuelve vacío', async () => {
    vi.spyOn(repo, 'firmaDe').mockResolvedValue({ signature: null })
    await expect(service.firma(1, 55)).rejects.toThrow(/no tiene firma/i)
  })
})

describe('diferencias', () => {
  /* 🚨 Lo que vuelve accionable la cifra: si no cuadra, hay que decir por qué.
     Sin motivo, "faltó una" es un dato que nadie puede investigar. */
  it('una diferencia sin motivo no pasa', async () => {
    await expect(service.registrar(USUARIO, 1, base({ received: 10 })))
      .rejects.toThrow(/motivo/i)
  })

  it('con motivo se registra y se calcula la diferencia', async () => {
    const r = await service.registrar(USUARIO, 1, base({ received: 10, reason: 'Faltaron dos' }))
    expect(r).toMatchObject({ received: 10, diferencia: -2 })
  })

  // Recibir de más también es una diferencia que hay que explicar.
  it('recibir MÁS de lo enviado también exige motivo', async () => {
    await expect(service.registrar(USUARIO, 1, base({ received: 13 })))
      .rejects.toThrow(/motivo/i)
  })

  it.each([[-1], [1.5], ['diez'], [500]])('rechaza una cantidad %s', async (received) => {
    await expect(service.registrar(USUARIO, 1, base({ received, reason: 'x' })))
      .rejects.toThrow(/no válida/i)
  })
})

/* Observaciones de quien recibe. APARTE del motivo a propósito: ese explica una
   diferencia de cantidad y es obligatorio cuando no cuadra; esto es su voz y
   siempre es opcional. En el mismo campo, un "todo bien" quedaría registrado
   como explicación de una diferencia. */
describe('observaciones de quien recibe', () => {
  it('se guardan cuando las hay', async () => {
    await service.registrar(USUARIO, 1, base({ notes: 'Una charola venía fría' }))
    expect(repo.insertar.mock.calls[0][0].notes).toBe('Una charola venía fría')
  })

  it('son opcionales', async () => {
    await service.registrar(USUARIO, 1, base())
    expect(repo.insertar.mock.calls[0][0].notes).toBeNull()
  })

  it('no sustituyen al motivo cuando hay diferencia', async () => {
    await expect(service.registrar(USUARIO, 1, base({ received: 10, notes: 'algo pasó' })))
      .rejects.toThrow(/motivo/i)
  })

  it('conviven con el motivo sin mezclarse', async () => {
    await service.registrar(USUARIO, 1, base({ received: 10, reason: 'Faltaron dos', notes: 'Llegaron tarde' }))
    const f = repo.insertar.mock.calls[0][0]
    expect(f.reason).toBe('Faltaron dos')
    expect(f.notes).toBe('Llegaron tarde')
  })

  /* Se recorta en vez de rechazar: perder la firma entera por una nota larga
     sería el peor intercambio posible. */
  it('una nota larguísima se recorta, no tumba la firma', async () => {
    await expect(service.registrar(USUARIO, 1, base({ notes: 'x'.repeat(900) }))).resolves.toBeTruthy()
    expect(repo.insertar.mock.calls[0][0].notes).toHaveLength(500)
  })
})

describe('nombre y firma', () => {
  it.each([[''], ['  '], ['ab']])('rechaza el nombre "%s"', async (received_by) => {
    await expect(service.registrar(USUARIO, 1, base({ received_by }))).rejects.toThrow(/nombre/i)
  })

  it('colapsa los espacios del nombre', async () => {
    await service.registrar(USUARIO, 1, base({ received_by: '  Cecilia   Badillo ' }))
    expect(repo.insertar.mock.calls[0][0].received_by).toBe('Cecilia Badillo')
  })

  it('sin firma no se registra', async () => {
    await expect(service.registrar(USUARIO, 1, base({ signature: '' }))).rejects.toThrow(/firma/i)
  })

  /* 🔒 La firma entra al comprobante como <img src="…">: solo se acepta lo que
     produce el canvas (PNG en base64). Cualquier otra cosa era XSS almacenado. */
  it.each([
    ['rompe el atributo', 'x" onerror="alert(1)'],
    ['rompe el atributo tras un prefijo válido', 'data:image/png;base64,AAA" onerror="alert(1)'],
    ['es un SVG', 'data:image/svg+xml;base64,AAA'],
    ['es javascript:', 'javascript:alert(1)'],
    ['lleva espacios', 'data:image/png;base64,AA A'],
    ['lleva un salto de línea', 'data:image/png;base64,AAA\n'],
    ['no trae datos', 'data:image/png;base64,'],
  ])('rechaza una firma que %s', async (_, signature) => {
    await expect(service.registrar(USUARIO, 1, base({ signature })))
      .rejects.toThrow(/formato válido/i)
    expect(repo.insertar).not.toHaveBeenCalled()
  })

  it('acepta un PNG en base64 (con y sin relleno)', async () => {
    for (const signature of ['data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,iVBORw0KGgo']) {
      repo.insertar.mockClear()
      await service.registrar(USUARIO, 1, base({ signature }))
      expect(repo.insertar.mock.calls[0][0].signature).toBe(signature)
    }
  })

  // Un canvas mal configurado subiría megas por entrega.
  it('rechaza una firma desproporcionada', async () => {
    const enorme = 'd'.repeat(service.MAX_FIRMA + 1)
    await expect(service.registrar(USUARIO, 1, base({ signature: enorme })))
      .rejects.toThrow(/demasiado grande/i)
  })
})

/* ⚠️ Con captura SIN CONEXIÓN el sello no puede salir del servidor como en
   `confirmed_at`: se guardan los dos tiempos y se marca si difieren mucho. */
describe('los dos tiempos', () => {
  it('guarda el reloj del dispositivo tal como llegó', async () => {
    const cuando = '2026-08-09T13:05:00.000Z'
    await service.registrar(USUARIO, 1, base({ signed_at: cuando }))
    expect(repo.insertar.mock.calls[0][0].signed_at).toEqual(new Date(cuando))
  })

  it('marca una entrega subida mucho después de firmarse', async () => {
    const viejo = new Date(Date.now() - 5 * 3600_000).toISOString()
    const r = await service.registrar(USUARIO, 1, base({ signed_at: viejo }))
    expect(r.desfasada).toBe(true)
  })

  it('una subida en el momento no se marca', async () => {
    const r = await service.registrar(USUARIO, 1, base({ signed_at: new Date().toISOString() }))
    expect(r.desfasada).toBe(false)
  })

  it('sin reloj del dispositivo no inventa desfase', async () => {
    const r = await service.registrar(USUARIO, 1, base())
    expect(r.desfasada).toBe(false)
    expect(repo.insertar.mock.calls[0][0].signed_at).toBeNull()
  })

  it('una fecha basura del dispositivo no truena', async () => {
    await expect(service.registrar(USUARIO, 1, base({ signed_at: 'ayer' }))).resolves.toBeTruthy()
  })
})
