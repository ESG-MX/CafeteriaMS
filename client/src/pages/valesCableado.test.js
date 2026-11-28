import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as C from '../utils/vales'

/* ─────────────────────────────────────────────────────────────────────────
   VALES (formato simple) — el cableado de la pantalla y su paridad con el servidor.

   vitest corre en `node` y no monta React: lo que la pantalla decide se guarda leyendo
   el texto de los archivos, igual que `capturaPisoCableado.test.js`. La lógica pura
   está en `utils/vales.test.js`. Un cambio a propósito se actualiza aquí.
───────────────────────────────────────────────────────────────────────── */
const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const vales   = leer('./Vales.jsx')
const simple  = leer('../components/ValeSimple.jsx')
const firma   = leer('../components/FirmaVale.jsx')
const canvas  = leer('../components/FirmaCanvas.jsx')
const S = createRequire(import.meta.url)('../../../server/lib/vales.js')

describe('Los límites del cliente son los del servidor', () => {
  it.each([
    ['MAX_LINEAS_VALE', 'MAX_LINEAS_VALE'],
    ['MAX_FORANEOS_POR_COMIDA', 'MAX_FORANEOS_POR_COMIDA'],
    ['MAX_AUTORIZA', 'MAX_AUTORIZA'],
    ['MSG_LIMITE', 'MSG_LIMITE'],
  ])('%s', (cli, srv) => expect(C[cli]).toBe(S[srv]))

  it('las tres comidas son las que el servidor cobra', () => {
    expect(C.COMIDAS.map(c => c.key).sort()).toEqual(Object.keys(S.SERVICIO_POR_COMIDA).sort())
  })
})

describe('Vales.jsx — qué pestañas y cuándo', () => {
  it('espera a conocer la unidad antes de dibujar (un default mostraría el formulario equivocado)', () => {
    expect(vales).toContain('const pestanas = pestanasDeVales(unidad)')
    expect(vales).toContain('!pestanas ?')
  })
  it('el vale de Demo Company C solo se carga fuera del formato simple', () => {
    expect(vales).toContain('if (!clientId || !unidad || simple) return')
    expect(vales).toContain('if (clientId && unidad && !simple) cargarHoy()')
  })
  it('las pestañas nuevas abren ValeSimple con el tipo correcto', () => {
    expect(vales).toContain("tipo={activa === 'foraneos' ? 'foraneo' : 'paciente'}")
  })
})

describe('ValeSimple.jsx', () => {
  it('manda a los endpoints del servidor', () => {
    expect(simple).toContain("'/vales/foraneos'")
    expect(simple).toContain("'/vales/pacientes'")
    expect(simple).toContain("api.get('/vales'")
  })
  it('valida antes de abrir la firma, y la firma es obligatoria', () => {
    expect(simple).toContain('validarVale(tipo, datos)')
    expect(firma).toContain('disabled={!firma || guardando}')
    expect(firma).toContain('if (!firma || guardando || enviando.current) return')
  })
  it('el doble clic lo frena una guardia SÍNCRONA (ref), no solo el estado', () => {
    expect(firma).toContain('enviando.current = true')
  })
  it('Enter en un campo no envía el formulario', () => {
    expect(simple).toContain('onSubmit={e => e.preventDefault()}')
    expect(simple).not.toContain('type="submit"')
  })
  it('ante un error del servidor o sin respuesta no se reintenta a ciegas', () => {
    expect(simple).toContain('e.response.status < 500')
    expect(simple).toContain('Revisa «Vales del día» antes de volver a registrarlo')
  })
  it('tras registrar se limpia quien autoriza y se conservan servicio y fecha', () => {
    expect(simple).toContain("setLines([]); setNota(''); setAutoriza('')")
  })
})

describe('FirmaCanvas — etiqueta configurable', () => {
  it('conserva la de Recepción por defecto', () => {
    expect(canvas).toContain("etiqueta = 'Firma de quien recibe *'")
    expect(canvas).toContain('{etiqueta}')
  })
  it('el vale firma como quien AUTORIZA', () => {
    expect(firma).toContain('etiqueta="Firma de quien autoriza *"')
  })
})

describe('Cocina no recibe los vales de foráneos', () => {
  const cocina = leer('./Cocina.jsx')

  it('el concepto del cliente es el del servidor', () => {
    expect(C.CONCEPTO_FORANEOS).toBe(S.CONCEPTO_FORANEOS)
  })

  it('🚨 Cocina pide la lista SIN foráneos y descarta los avisos en vivo (ni lista ni auto-impresión)', () => {
    expect(cocina).toContain('sin_foraneos: 1')
    expect(cocina).toContain('if (c.bulk_concept === CONCEPTO_FORANEOS) return')
  })

  it('y las demás pantallas siguen pidiendo TODO el día (el parámetro es solo de Cocina)', () => {
    for (const f of ['./Comandas.jsx', './Vales.jsx', './dashboards/Hospital.jsx', '../components/RevisionCenso.jsx'])
      expect(leer(f)).not.toContain('sin_foraneos')
  })
})
