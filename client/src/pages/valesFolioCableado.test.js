import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* Vales con folio — fase 3: dónde se ve el folio y cómo cuenta el Dashboard.
   vitest no monta React: se guarda leyendo el texto de las pantallas. */
const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('El folio del vale se ve donde se revisa', () => {
  it.each([
    ['Cocina.jsx', 'c.vale_folio'],
    ['HistorialComandas.jsx', 'c.vale_folio'],
    ['Extraordinarios.jsx', 'c.vale_folio'],
  ])('%s', (archivo, texto) => expect(leer(`./${archivo}`)).toContain(texto))

  it('Extraordinarios agrega la columna y ajusta el ancho de las filas vacías', () => {
    const s = leer('./Extraordinarios.jsx')
    expect(s).toContain('<Th>Folio</Th>')
    expect(s).toContain('<Vacio cols={8} texto="Sin vales en el rango."/>')
  })
})

describe('Dashboard de hospital — cuenta raciones, no filas', () => {
  const s = leer('./dashboards/Hospital.jsx')
  it('el total, el de cada servicio y las dietas suman racionesDe', () => {
    expect(s).toContain('const total = suma(comandas)')
    expect(s).toContain('const count = suma(mealComandas)')
    expect(s).toContain('+ racionesDe(c)')
  })
  it('agrupa por rotuloDieta, que cubre filas sin dieta', () => {
    expect(s).toContain('dietCounts[rotuloDieta(c)]')
  })
})
