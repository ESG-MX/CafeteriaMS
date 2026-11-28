import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LOGO_TERMICO } from '../utils/logoTermico'

/* ─────────────────────────────────────────────────────────────────────────
   GUARDIA POR TEXTO — el ticket impreso de la dual simple y su logo.

   `useImpresionTicket` y `Scanner` son React y vitest corre en `node`: lo que
   deciden no se puede ejercitar, se fija leyendo el código (como
   `anuncioCobro.test.js`). La regla en sí (`ocultaPrecioDeTicket`) y el
   constructor del ticket sí tienen pruebas reales.
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const hook    = sinComentarios(leer('./useImpresionTicket.js'))
const scanner = sinComentarios(leer('../pages/Scanner.jsx'))

describe('precio del ticket impreso', () => {
  it('🚨 mientras NO se sabe la unidad se omite: solo un false exacto lo muestra', () => {
    expect(hook).toContain('ocultarPrecio: ocultaPrecio !== false')
  })

  it('el Scanner decide con la MISMA regla con red (/clients/:id) y sin red (copia.unidad)', () => {
    expect(scanner).toContain('setOcultaPrecio(ocultaPrecioDeTicket(r.data))')
    expect(scanner).toContain('setOcultaPrecio(ocultaPrecioDeTicket(copia.unidad))')
  })

  it('lo de otra unidad no vale: se reinicia al cambiar de empresa', () => {
    expect(scanner).toContain('setOcultaPrecio(null)')
  })
})

describe('logo del ticket', () => {
  it('🚨 va EMBEBIDO (data URI), no como URL: QZ no debe descargar ni decodificar el PNG de 4500 px', () => {
    expect(hook).toContain('logoUrl: LOGO_TERMICO')
    expect(hook).not.toContain('logo-thermal.png')
    expect(LOGO_TERMICO.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('es liviano: el ticket no debe cargar con un PNG enorme', () => {
    expect(LOGO_TERMICO.length).toBeLessThan(60_000)
  })
})
