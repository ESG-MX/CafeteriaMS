import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import {
  TOPE_TANDA_PUENTE, LLAVE_CORTE, visibilidadInicial, alOcultar, fotoAlPedir, juzgarTanda,
  marcarCorte, quitarCorte, hayCorte,
} from './bloqueo'

/* Lo registrado con CafeteriaMS oculto NO se cobra (decisión de negocio, 25-sep-2026).
   Aquí se juega la secuencia que hace el hook: pedir → recibir → juzgar. */

const memoria = () => {
  const m = new Map()
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }
}

/* Pide y recibe una tanda: devuelve si se omitió y el estado nuevo. */
const tanda = (v, { ocultoAlPedir = false, ocultoAlRecibir = ocultoAlPedir, entreMedias = x => x, tamano = 3 } = {}) => {
  const foto = fotoAlPedir(v, ocultoAlPedir)
  const actual = entreMedias(v)
  const r = juzgarTanda(actual, foto, { ocultoAhora: ocultoAlRecibir, tamano })
  return { omitir: r.omitir, v: r.visibilidad, corte: Boolean(r.corte) }
}

describe('CafeteriaMS a la vista: se cobra normal', () => {
  it('sin ocultarse nunca, ninguna tanda se omite', () => {
    let v = visibilidadInicial()
    for (let i = 0; i < 3; i++) {
      const r = tanda(v)
      expect(r.omitir).toBe(false)
      v = r.v
    }
  })
})

describe('equipo bloqueado (o Edge minimizado)', () => {
  it('mientras está oculto, cada tanda se omite', () => {
    let v = alOcultar(visibilidadInicial())
    const r = tanda(v, { ocultoAlPedir: true })
    expect(r.omitir).toBe(true)
    expect(r.v.pendiente).toBe(true)
  })

  it('al volver a verse, la PRIMERA tanda es el corte y se omite; la siguiente se cobra', () => {
    let v = alOcultar(visibilidadInicial())
    v = tanda(v, { ocultoAlPedir: true }).v           // durante el bloqueo
    const corte = tanda(v)                             // al desbloquear
    expect(corte).toMatchObject({ omitir: true, corte: true })
    expect(corte.v.pendiente).toBe(false)
    expect(tanda(corte.v).omitir).toBe(false)          // lo de después, se cobra
  })

  /* Edge frena la página oculta y puede no haber pedido nada en todo el
     bloqueo: lo acumulado llega entero en la tanda de corte. */
  it('aunque no se haya pedido nada durante el bloqueo, lo acumulado cae en el corte', () => {
    const v = alOcultar(visibilidadInicial())
    expect(tanda(v)).toMatchObject({ omitir: true, corte: true })
  })

  it('un corte que llega LLENO sigue: detrás puede haber más de lo acumulado', () => {
    let v = alOcultar(visibilidadInicial())
    const lleno = tanda(v, { tamano: TOPE_TANDA_PUENTE })
    expect(lleno.omitir).toBe(true)
    expect(lleno.v.pendiente).toBe(true)
    const resto = tanda(lleno.v, { tamano: 12 })
    expect(resto.omitir).toBe(true)
    expect(resto.v.pendiente).toBe(false)
    expect(tanda(resto.v).omitir).toBe(false)
  })

  it('pedida a la vista pero oculta al recibirla: se omite (nadie vería el resultado)', () => {
    const v = visibilidadInicial()
    expect(tanda(v, { ocultoAlRecibir: true }).omitir).toBe(true)
  })

  it('se ocultó y volvió a verse mientras la tanda iba en camino: se omite y el corte sigue pendiente', () => {
    const v = visibilidadInicial()
    const r = tanda(v, { entreMedias: alOcultar })
    expect(r.omitir).toBe(true)
    expect(r.v.pendiente).toBe(true)
    expect(tanda(r.v)).toMatchObject({ omitir: true, corte: true })
  })

  it('un corte interrumpido por otro bloqueo no se da por terminado', () => {
    let v = alOcultar(visibilidadInicial())
    const r = tanda(v, { entreMedias: alOcultar })
    expect(r.v.pendiente).toBe(true)
  })
})

describe('arranque', () => {
  it('abre oculta: la primera tanda visible es corte', () => {
    const v = visibilidadInicial({ oculto: true })
    expect(tanda(v)).toMatchObject({ omitir: true, corte: true })
  })

  /* 🚨 F5 justo al desbloquear, antes de terminar el corte: sin la marca, el
     cursor guardado traería lo del bloqueo y se cobraría. */
  it('con la marca de un corte a medias, la primera tanda es corte', () => {
    const s = memoria()
    marcarCorte(s)
    const v = visibilidadInicial({ marca: hayCorte(s) })
    expect(tanda(v)).toMatchObject({ omitir: true, corte: true })
  })

  it('sin marca y a la vista, arranca cobrando', () => {
    expect(tanda(visibilidadInicial()).omitir).toBe(false)
  })
})

describe('la marca del corte', () => {
  it('se pone y se quita', () => {
    const s = memoria()
    expect(hayCorte(s)).toBe(false)
    marcarCorte(s); expect(s.getItem(LLAVE_CORTE)).toBe('1'); expect(hayCorte(s)).toBe(true)
    quitarCorte(s); expect(hayCorte(s)).toBe(false)
  })

  it('sin almacén o con uno que truena, falla suave', () => {
    const roto = { getItem() { throw new Error('x') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') } }
    expect(() => marcarCorte(roto)).not.toThrow()
    expect(() => quitarCorte(roto)).not.toThrow()
    expect(hayCorte(roto)).toBe(false)
    expect(hayCorte(undefined)).toBe(false)
  })
})

describe('cableado con el puente', () => {
  /* Si el puente cambia cuántas páginas encadena, un corte "lleno" dejaría de
     reconocerse y lo acumulado detrás del tope se cobraría. */
  it('el tope es lo más que el puente entrega en una llamada', () => {
    const require = createRequire(import.meta.url)
    const { MAX_PAGINAS, MAX_POR_PAGINA } = require('../../../puente-lector/isapi.js')
    expect(TOPE_TANDA_PUENTE).toBe(MAX_PAGINAS * MAX_POR_PAGINA)
  })
})
