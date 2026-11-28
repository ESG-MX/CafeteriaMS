import { describe, it, expect, vi } from 'vitest'
import { almacenMemoria } from './almacenLocal.js'
import {
  clasificar, encolar, buscarEnCola, pendientes, rechazadas, descartar, conteo, sincronizar,
} from './colaCobros.js'

/* ─────────────────────────────────────────────────────────────────────────
   COLA DE COBROS.

   Mientras un cobro está aquí, este dispositivo es el ÚNICO lugar del mundo
   donde existe ese consumo. Perderlo es regalar una comida y borrar la
   evidencia de que ocurrió; subirlo dos veces es cobrarla dos veces.

   El precedente (`colaEntregas.js`) no tiene ninguna prueba porque su lógica
   está pegada a IndexedDB, que no existe en el entorno `node`. Aquí la
   política recibe el almacén por parámetro, así que se prueba entera con uno
   de memoria — que es la razón de haberla separado.
───────────────────────────────────────────────────────────────────────── */

const APROBADO = { status: 'approved', purchase_id: 1 }
const RECHAZADO = { status: 'rejected', reason: 'Empleado inactivo' }

const sinRed   = () => Object.assign(new Error('Network Error'), { response: undefined })
const conCodigo = (status, error) =>
  Object.assign(new Error('req'), { response: { status, data: { error } } })

const cobroDe = (n) => ({
  // Sin bandera de "offline": eso lo declara la ruta a la que va (/cobro/sync)
  cobro: { identifier: n, method: 'employee_number', client_id: 1, client_request_id: `k-${n}`,
           captured_at: '2026-08-28T19:00:00.000Z' },
  local: { employee_number: n, employee_name: 'Quien sea', service_name: 'Comida', price: 45 },
})

const conCobros = async (...numeros) => {
  const a = almacenMemoria()
  for (const n of numeros) await encolar(a, cobroDe(n))
  return a
}

/* ── La política, aislada ───────────────────────────────────────────────── */
describe('qué hacer con lo que contestó la central', () => {
  it('aprobado se saca de la cola', () => {
    expect(clasificar(APROBADO, null)).toBe('subido')
  })

  /* 🚨 El cobro tiene contrato propio: un rechazo de negocio llega como HTTP
     200 con status 'rejected'. Mirar solo el código HTTP daría por subido un
     cobro que la central NO registró. */
  it('un rechazo de negocio llega con HTTP 200 y no es un éxito', () => {
    expect(clasificar(RECHAZADO, null)).toBe('rechazado')
  })

  it('sin red se espera, no se descarta', () => {
    expect(clasificar(null, sinRed())).toBe('esperar')
  })

  /* 5xx puede pasar solo; 4xx no va a cambiar por reintentar y dejaría la cola
     atascada bloqueando el aviso de pendientes. */
  it('un 500 se espera y un 400 no', () => {
    expect(clasificar(null, conCodigo(500))).toBe('esperar')
    expect(clasificar(null, conCodigo(400))).toBe('rechazado')
    expect(clasificar(null, conCodigo(403))).toBe('rechazado')
  })

  /* 🚨 Un 401 NO es un rechazo del cobro: es la SESIÓN vencida. Tras un corte de
     más de 30 min el token del kiosco caduca, y al volver el enlace la subida
     sale antes que la renovación. Clasificarlo como 'rechazado' marcaba cada
     comida del corte como rechazada, y una rechazada no se reintenta sola. */
  it('un 401 espera: es la sesión, no el cobro', () => {
    expect(clasificar(null, conCodigo(401))).toBe('esperar')
  })

  // Una respuesta rara no puede colarse como aprobada
  it.each([[null], [undefined], [{}], [{ status: 'lo que sea' }]])(
    'una respuesta sin aprobación (%s) no cuenta como subida', (r) => {
      expect(clasificar(r, null)).toBe('rechazado')
    })
})

/* ── La cola ────────────────────────────────────────────────────────────── */
describe('encolar y contar', () => {
  it('lo encolado queda pendiente', async () => {
    const a = await conCobros('A1', 'A2')
    expect(await pendientes(a)).toHaveLength(2)
    expect(await conteo(a)).toEqual({ pendientes: 2, rechazadas: 0 })
  })

  it('guarda el cobro tal cual se mandará y lo que hay que mostrar', async () => {
    const a = await conCobros('A1')
    const [item] = await pendientes(a)
    expect(item.cobro.client_request_id).toBe('k-A1')
    // La hora del COBRO, no la de la sincronización: de ella dependen el
    // servicio del horario y el día del límite.
    expect(item.cobro.captured_at).toBe('2026-08-28T19:00:00.000Z')
    expect(item.local.service_name).toBe('Comida')
    expect(Date.parse(item.encolada_en)).not.toBeNaN()
  })
})

describe('sincronizar', () => {
  it('lo aprobado se sube y desaparece de la cola', async () => {
    const a = await conCobros('A1', 'A2')
    const r = await sincronizar(a, async () => APROBADO)

    expect(r).toMatchObject({ subidos: 2, rechazados: 0, pendientes: 0 })
    expect(await pendientes(a)).toHaveLength(0)
  })

  it('cada cobro se manda una sola vez', async () => {
    const a = await conCobros('A1', 'A2', 'A3')
    const enviar = vi.fn(async () => APROBADO)
    await sincronizar(a, enviar)
    expect(enviar).toHaveBeenCalledTimes(3)
  })

  /* 🚨 Sin red se DETIENE y conserva el orden. Los cobros salieron en una
     secuencia, y seguir con los otros 40 sin enlace solo gasta el kiosco. */
  it('sin red se detiene en el primero y no pierde nada', async () => {
    const a = await conCobros('A1', 'A2', 'A3')
    const enviar = vi.fn(async () => { throw sinRed() })
    const r = await sincronizar(a, enviar)

    expect(enviar).toHaveBeenCalledTimes(1)
    expect(r).toMatchObject({ subidos: 0, pendientes: 3 })
  })

  it('una caída a media cola conserva los que faltan, en orden', async () => {
    const a = await conCobros('A1', 'A2', 'A3')
    let n = 0
    await sincronizar(a, async () => { if (++n > 1) throw sinRed(); return APROBADO })

    const quedan = await pendientes(a)
    expect(quedan.map(i => i.cobro.identifier)).toEqual(['A2', 'A3'])
  })

  /* 🚨 LA DIFERENCIA CON `colaEntregas`. Ahí un rechazo se tira y ya. Aquí
     cada renglón es una COMIDA YA SERVIDA: tirarlo en silencio es regalarla y
     borrar la evidencia. Se conserva marcado, con el motivo. */
  it('lo que la central rechaza NO se borra: queda para que alguien lo mire', async () => {
    const a = await conCobros('A1')
    const r = await sincronizar(a, async () => RECHAZADO)

    expect(r).toMatchObject({ subidos: 0, rechazados: 1, pendientes: 0, rechazadas: 1 })
    const [caso] = await rechazadas(a)
    expect(caso.motivo).toBe('Empleado inactivo')
    expect(caso.local.employee_number).toBe('A1')
    expect(Date.parse(caso.resuelta_en)).not.toBeNaN()
  })

  it('un rechazo no detiene a los que siguen', async () => {
    const a = await conCobros('A1', 'A2')
    let n = 0
    const r = await sincronizar(a, async () => (++n === 1 ? RECHAZADO : APROBADO))
    expect(r).toMatchObject({ subidos: 1, rechazados: 1 })
  })

  /* El escenario completo del corte largo: TODA la cola recibe 401. Nada se
     marca rechazado, todo sigue pendiente, y en cuanto la sesión se renueva
     sube entero. Se corta en el primero, igual que sin red. */
  it('con la sesión vencida la cola se queda pendiente y sube al renovarla', async () => {
    const a = await conCobros('A1', 'A2', 'A3')
    let vencida = true
    const enviar = vi.fn(async () => { if (vencida) throw conCodigo(401); return APROBADO })

    const r1 = await sincronizar(a, enviar)
    expect(r1).toMatchObject({ subidos: 0, rechazados: 0, pendientes: 3, rechazadas: 0 })
    expect(enviar).toHaveBeenCalledTimes(1)

    vencida = false
    const r2 = await sincronizar(a, enviar)
    expect(r2).toMatchObject({ subidos: 3, rechazados: 0, pendientes: 0 })
  })

  // Una rechazada ya no se vuelve a mandar: la respuesta no va a cambiar sola
  it('lo rechazado no se reintenta en la siguiente sincronización', async () => {
    const a = await conCobros('A1')
    await sincronizar(a, async () => RECHAZADO)
    const enviar = vi.fn(async () => APROBADO)
    await sincronizar(a, enviar)
    expect(enviar).not.toHaveBeenCalled()
  })

  it('el motivo sale del cuerpo del error cuando fue un 4xx', async () => {
    const a = await conCobros('A1')
    await sincronizar(a, async () => { throw conCodigo(400, 'Empresa requerida') })
    expect((await rechazadas(a))[0].motivo).toBe('Empresa requerida')
  })

  it('sin cola no hace nada ni truena', async () => {
    expect(await sincronizar(almacenMemoria(), async () => APROBADO))
      .toMatchObject({ subidos: 0, rechazados: 0, pendientes: 0 })
  })
})

/* Sacar una rechazada es un acto del operador: es el momento en que alguien se
   entera de que esa comida no se cobró. No puede pasar solo. */
describe('descartar una rechazada', () => {
  it('sale de la cola solo cuando el operador la descarta', async () => {
    const a = await conCobros('A1')
    await sincronizar(a, async () => RECHAZADO)
    expect((await conteo(a)).rechazadas).toBe(1)

    await descartar(a, (await rechazadas(a))[0].id)
    expect(await conteo(a)).toEqual({ pendientes: 0, rechazadas: 0 })
  })
})

/* 🚨 Tras un F5 sin red el lector relee los últimos 2 min y los mismos eventos
   vuelven a entrar con la MISMA clave. Se encolaban otra vez: "2 por enviar"
   pasaba a "4" (23-sep-2026). La central los descartaba al subir, pero el
   número que dice qué se pierde si se apaga el equipo mentía. */
describe('una clave, un renglón', () => {
  it('la misma clave dos veces deja UN pendiente', async () => {
    const a = almacenMemoria()
    expect(await encolar(a, cobroDe('A1'))).toMatchObject({ duplicada: false })
    const r = await encolar(a, cobroDe('A1'))
    expect(r.duplicada).toBe(true)
    expect(r.item.cobro.client_request_id).toBe('k-A1')
    expect((await conteo(a)).pendientes).toBe(1)
  })

  it('claves distintas dejan un renglón cada una', async () => {
    const a = await conCobros('A1', 'A2')
    expect((await conteo(a)).pendientes).toBe(2)
  })

  it('un cobro SIN clave se encola siempre: no hay con qué compararlo', async () => {
    const a = almacenMemoria()
    const base = cobroDe('A1')
    const sinClave = { ...base, cobro: { ...base.cobro, client_request_id: undefined } }
    await encolar(a, sinClave)
    await encolar(a, sinClave)
    expect((await conteo(a)).pendientes).toBe(2)
  })

  /* Re-encolar un rechazado lo sacaría de la vista del operador como si fuera
     un cobro nuevo, y lo volvería a subir. */
  it('un rechazado con la misma clave tampoco se re-encola', async () => {
    const a = await conCobros('A1')
    await sincronizar(a, async () => RECHAZADO)
    expect((await encolar(a, cobroDe('A1'))).duplicada).toBe(true)
    expect(await conteo(a)).toEqual({ pendientes: 0, rechazadas: 1 })
  })

  it('buscarEnCola encuentra el renglón por su clave', async () => {
    const a = await conCobros('A1', 'A2')
    expect((await buscarEnCola(a, 'k-A2')).local.employee_number).toBe('A2')
    expect(await buscarEnCola(a, 'k-A3')).toBe(null)
    expect(await buscarEnCola(a, undefined)).toBe(null)
  })
})

describe('avisar lo que la central confirmó', () => {
  it('alSubir recibe cada cobro subido con su respuesta', async () => {
    const a = await conCobros('A1', 'A2')
    const vistos = []
    await sincronizar(a, async () => APROBADO, Date.now(),
      { alSubir: (item, resp) => vistos.push([item.cobro.client_request_id, resp]) })
    expect(vistos).toEqual([['k-A1', APROBADO], ['k-A2', APROBADO]])
  })

  it('NO avisa de un rechazado ni de lo que se quedó esperando', async () => {
    const a = await conCobros('A1', 'A2')
    const vistos = []
    let n = 0
    await sincronizar(a, async () => { if (++n === 1) return RECHAZADO; throw sinRed() },
      Date.now(), { alSubir: (item) => vistos.push(item) })
    expect(vistos).toEqual([])
  })

  // El cobro ya está en la central: si recordar falla, igual sale de la cola
  it('si alSubir truena, el cobro sale de la cola igual', async () => {
    const a = await conCobros('A1')
    const r = await sincronizar(a, async () => APROBADO, Date.now(),
      { alSubir: () => { throw new Error('sin cuota') } })
    expect(r).toMatchObject({ subidos: 1, pendientes: 0 })
  })
})
