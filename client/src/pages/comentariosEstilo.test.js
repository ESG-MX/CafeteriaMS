import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   El COMENTARIO de una comanda se ve igual en todas las pantallas.

   Petición del cliente (14-oct): sin emoji (el 📝 parecía un botón de editar y no
   hacía nada), sin fondo de color, letra negra y la etiqueta COMENTARIO: en
   negrita. vitest no monta React, así que se guarda leyendo el texto.

   Quedan fuera A PROPÓSITO:
   · el botón 📝 de RevisionCenso, que SÍ hace algo (abre la caja de notas);
   · la columna «Motivo / Notas» de Extraordinarios: su encabezado ya lo dice;
   · la tabla de pisos del panel de Comandas: la columna ya es del comentario.
───────────────────────────────────────────────────────────────────────── */

const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const PANTALLAS = {
  'Cocina.jsx':               leer('./Cocina.jsx'),
  'dashboards/Hospital.jsx':  leer('./dashboards/Hospital.jsx'),
  'Comandas.jsx':             leer('./Comandas.jsx'),
  'HistorialComandas.jsx':    leer('./HistorialComandas.jsx'),
}
const ETIQUETA = '<span className="font-bold">COMENTARIO:</span> {c.comments}'

describe('comentario de una comanda — mismo estilo en todas las pantallas', () => {
  for (const [nombre, src] of Object.entries(PANTALLAS)) {
    it(`${nombre}: «COMENTARIO:» en negrita y letra negra`, () => {
      const i = src.indexOf(ETIQUETA)
      expect(i, 'no encontré la etiqueta').toBeGreaterThan(-1)
      const recuadro = src.slice(Math.max(0, i - 140), i + ETIQUETA.length)
      expect(recuadro).toContain('text-black')
    })
  }

  it('ninguna lo dibuja con el emoji 📝 ni con fondo ámbar', () => {
    for (const [nombre, src] of Object.entries(PANTALLAS)) {
      const i = src.indexOf(ETIQUETA)
      const recuadro = src.slice(Math.max(0, i - 140), i + ETIQUETA.length)
      expect(recuadro, nombre).not.toContain('📝')
      expect(recuadro, nombre).not.toMatch(/bg-amber|border-amber|text-amber/)
    }
  })

  it('el título del panel «Con comentarios» del dashboard ya no lleva el emoji', () => {
    expect(PANTALLAS['dashboards/Hospital.jsx']).toContain('>Con comentarios</h2>')
    expect(PANTALLAS['dashboards/Hospital.jsx']).not.toContain('📝 Con comentarios')
  })

  it('el chip ámbar NOTA ya no existe en Comandas', () => {
    expect(PANTALLAS['Comandas.jsx']).not.toContain('NOTA')
  })

  it('el botón 📝 de la revisión del censo se conserva: ese SÍ hace algo', () => {
    const revision = leer('../components/RevisionCenso.jsx')
    expect(revision).toContain('📝')
  })
})
