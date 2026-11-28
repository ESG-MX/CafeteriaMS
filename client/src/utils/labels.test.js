import { describe, it, expect, vi, afterEach } from 'vitest'
import { buildLabelsHTML, esEtiquetaDePiso } from './labels'

/* ─────────────────────────────────────────────────────────────────────────
   ETIQUETAS DE CHAROLA (Demo Company C).

   La etiqueta es lo ÚNICO que acompaña a la charola desde cocina hasta la
   cama. Si dice la dieta o la consistencia equivocada, el error llega al
   paciente: aquí la falla es clínica (disfagia, diabetes), no contable.

   `buildLabelsHTML` es pura — no toca window ni DOM. Solo `printLabels` lo
   hace, y se queda fuera de estas pruebas a propósito.
───────────────────────────────────────────────────────────────────────── */

const COMANDA = {
  id: 99,
  patient_name: 'Juan Pérez',
  birth_date: '1980-05-20',
  department: 'UMAE',
  diet_name: 'Blanda',
  consistency: 'Papilla',
  meal: 'comida',
  service_date: '2026-03-10',
  double_portion: '',
  double_tray: 0,
  comments: '',
}

const texto = html => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
const una = (extra = {}) => texto(buildLabelsHTML([{ ...COMANDA, ...extra }], 'Demo Company C'))

afterEach(() => vi.useRealTimers())

describe('datos clínicos de la etiqueta', () => {
  it('lleva paciente, dieta y consistencia', () => {
    const t = una()
    expect(t).toContain('Juan Pérez')
    expect(t).toContain('Blanda')
    expect(t).toContain('Papilla')
  })

  /* Un campo faltante sale como guion, nunca como "undefined": la etiqueta la
     lee una persona que sirve comida, no un programador. */
  it('los campos vacíos salen como guion', () => {
    const t = una({ patient_name: '', diet_name: null, consistency: undefined, department: '' })
    expect(t).not.toMatch(/undefined|null/)
    expect(t).toContain('—')
  })

  it('lleva el área y el folio para poder rastrearla', () => {
    const t = una()
    expect(t).toContain('UMAE')
    expect(t).toContain('#99')
  })

  it('imprime el tiempo de comida en mayúsculas', () => {
    expect(una({ meal: 'cena' })).toContain('CENA')
    expect(una({ meal: 'desayuno' })).toContain('DESAYUNO')
  })

  it('las observaciones se imprimen cuando existen', () => {
    expect(una({ comments: 'Sin sal' })).toContain('Sin sal')
    expect(una({ comments: '' })).not.toContain('Obs.')
  })
})

describe('edad calculada', () => {
  // Se congela el reloj: si no, la prueba cambia de resultado cada cumpleaños
  const conReloj = (hoy, birth) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(hoy))
    return una({ birth_date: birth })
  }

  it('calcula los años cumplidos', () => {
    expect(conReloj('2026-08-05T12:00:00', '1980-05-20')).toContain('46 años')
  })

  // El cumpleaños del mismo año todavía no cuenta si no ha llegado
  it('resta un año si aún no cumple', () => {
    expect(conReloj('2026-03-10T12:00:00', '1980-05-20')).toContain('45 años')
  })

  it('el día exacto del cumpleaños ya cuenta', () => {
    expect(conReloj('2026-05-20T12:00:00', '1980-05-20')).toContain('46 años')
  })

  it('sin fecha de nacimiento no inventa una edad', () => {
    const t = una({ birth_date: null })
    expect(t).not.toMatch(/años/)
    expect(t).not.toMatch(/NaN|Invalid/)
  })

  it('una fecha basura no imprime NaN', () => {
    expect(una({ birth_date: 'ayer' })).not.toMatch(/NaN|Invalid/)
  })
})

describe('doble ración', () => {
  it('lista las porciones y corrige el acento de proteína', () => {
    expect(una({ double_portion: 'fruta,proteina' })).toContain('Doble charola: fruta, proteína')
  })

  it('marca la charola doble aparte de las porciones', () => {
    expect(una({ double_tray: 1 })).toContain('DOBLE CHAROLA')
    expect(una({ double_tray: true })).toContain('DOBLE CHAROLA')
  })

  it('sin doble ración no imprime la línea', () => {
    expect(una({ double_portion: '', double_tray: 0 })).not.toContain('DOBLE CHAROLA')
  })

  it('ignora separadores sueltos', () => {
    expect(una({ double_portion: 'fruta,,proteina' })).toContain('fruta, proteína')
  })
})

/* ── Etiqueta de PISO (formato simple) ─────────────────────────────────────
   Mismo encabezado que la de paciente; en el cuerpo el piso, la dieta y, si lo
   hay, el comentario. Demo Company C (con paciente) NO cambia. */
describe('etiqueta de piso', () => {
  const PISO = {
    id: 700, bed_number: 'Cuarto Piso - Traumatología', diet_name: 'Sin irritantes',
    meal: 'comida', service_date: '2026-10-13', patient_name: null,
    comments: 'Taquitos de pastor para el corazón',
  }
  const piso = (extra = {}) => texto(buildLabelsHTML([{ ...PISO, ...extra }], 'Hospital'))

  it('lleva el encabezado, el piso, la dieta, el comentario y la fecha', () => {
    const t = piso()
    expect(t).toContain('COMIDA')
    expect(t).toContain('#700')
    expect(t).toContain('Cuarto Piso - Traumatología')
    expect(t).toContain('Sin irritantes')
    expect(t).toContain('COMENTARIO: Taquitos de pastor para el corazón')
    expect(t).toContain('2026-10-13')
  })

  it('🚨 no arrastra los campos de paciente (nada de "—" donde no aplica)', () => {
    const t = piso()
    expect(t).not.toMatch(/Nac\.|Consistencia|Área|Obs\./)
    expect(t).not.toContain('—')
  })

  it('un piso corto se rotula "Piso 5"; uno que ya dice piso no se duplica', () => {
    expect(piso({ bed_number: '5' })).toContain('Piso 5')
    expect(piso({ bed_number: 'Piso 5' })).not.toContain('Piso Piso')
    expect(piso()).not.toContain('Piso Cuarto')
  })

  it('sin comentario no dibuja la línea', () => {
    expect(piso({ comments: '' })).not.toContain('COMENTARIO')
    expect(piso({ comments: null })).not.toContain('COMENTARIO')
  })

  it('sin dieta sale un guion, nunca "undefined"', () => {
    const t = piso({ diet_name: null })
    expect(t).toContain('—')
    expect(t).not.toMatch(/undefined|null/)
  })

  it('un comentario de 200 caracteres sale completo', () => {
    const largo = 'x'.repeat(200)
    expect(piso({ comments: largo })).toContain(largo)
  })

  it('🚨 con paciente sigue la etiqueta de Demo Company C, aunque traiga número de cama', () => {
    const t = texto(buildLabelsHTML([{ ...COMANDA, bed_number: '12A' }], 'Demo Company C'))
    expect(t).toContain('Nac.')
    expect(t).toContain('Consistencia')
    expect(t).not.toContain('COMENTARIO:')
  })

  // El cliente pidió invertir los tamaños (14-oct): el piso es lo grande, la dieta va más chica
  // pero en negrita. Se lee del CSS de la propia hoja para que un cambio de tamaños lo rompa.
  describe('estilos de la etiqueta de piso', () => {
    const css = buildLabelsHTML([], 'X')
    const regla = (clase) => css.match(new RegExp(`\\.${clase} \\{([^}]*)\\}`))?.[1] ?? ''
    const tamano = (clase) => Number(regla(clase).match(/font-size:\s*([\d.]+)pt/)?.[1])

    it('🚨 el piso es MÁS GRANDE que la dieta', () => {
      expect(tamano('piso')).toBeGreaterThan(0)
      expect(tamano('dietpiso')).toBeGreaterThan(0)
      expect(tamano('piso')).toBeGreaterThan(tamano('dietpiso'))
    })

    it('el piso y la dieta van en negrita', () => {
      expect(regla('piso')).toMatch(/font-weight:\s*bold/)
      expect(regla('dietpiso')).toMatch(/font-weight:\s*bold/)
    })

    it('«COMENTARIO:» va en mayúsculas y en negrita', () => {
      const html = buildLabelsHTML([{ id: 1, bed_number: '5', diet_name: 'X', comments: 'sin sal' }], 'U')
      expect(html).toContain('<b>COMENTARIO:</b> sin sal')
      expect(html).not.toContain('Comentario')
    })
  })

  it('una hoja puede mezclar las dos variantes', () => {
    const html = buildLabelsHTML([PISO, COMANDA], 'X')
    expect((html.match(/class="label"/g) || []).length).toBe(2)
    expect(html).toContain('Nac.')
    expect(html).toContain('COMENTARIO:')
  })

  it('esEtiquetaDePiso: piso sin paciente', () => {
    expect(esEtiquetaDePiso({ bed_number: '5' })).toBe(true)
    expect(esEtiquetaDePiso({ bed_number: '5', patient_name: '  ' })).toBe(true)
    expect(esEtiquetaDePiso({ bed_number: '5', patient_name: 'Ana' })).toBe(false)
    expect(esEtiquetaDePiso({ patient_name: 'Ana' })).toBe(false)
    expect(esEtiquetaDePiso({})).toBe(false)
    expect(esEtiquetaDePiso(null)).toBe(false)
  })
})

/* ── 🚨 Escapado de HTML ────────────────────────────────────────────────────
   La hoja se escribe con `document.write` en una ventana del MISMO origen que
   la app. Un comentario con HTML capturado por un capturista se ejecutaría en el
   navegador de Cocina o del ADC, donde vive su sesión. */
describe('escapado de HTML en las etiquetas', () => {
  const ATAQUE = '<img src=x onerror=alert(1)>'
  const sinEjecutable = html => {
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  }

  it('el comentario de una etiqueta de piso', () => {
    sinEjecutable(buildLabelsHTML([{ id: 1, bed_number: '5', diet_name: 'Blanda', comments: ATAQUE }], 'U'))
  })

  it('el piso mismo', () => {
    sinEjecutable(buildLabelsHTML([{ id: 1, bed_number: ATAQUE, diet_name: 'Blanda' }], 'U'))
  })

  it('el nombre, el área, la dieta, la consistencia y las observaciones del paciente', () => {
    for (const campo of ['patient_name', 'department', 'diet_name', 'consistency', 'comments'])
      sinEjecutable(buildLabelsHTML([{ ...COMANDA, [campo]: ATAQUE }], 'U'))
  })

  it('el nombre de la unidad en el título', () => {
    sinEjecutable(buildLabelsHTML([COMANDA], ATAQUE))
  })

  it('un & o comillas en un comentario se escapan, no rompen el documento', () => {
    const html = buildLabelsHTML([{ id: 1, bed_number: '5', diet_name: 'X', comments: 'sal & "pimienta"' }], 'U')
    expect(html).toContain('sal &amp; &quot;pimienta&quot;')   // el navegador lo pinta como sal & "pimienta"
  })
})

describe('hoja completa', () => {
  const varias = (n) =>
    buildLabelsHTML(Array.from({ length: n }, (_, i) => ({ ...COMANDA, id: i + 1 })), 'Demo Company C')

  it('genera una etiqueta por comanda', () => {
    expect((varias(7).match(/class="label"/g) || []).length).toBe(7)
  })

  it('la hoja es tamaño carta (se imprime en impresora normal, no térmica)', () => {
    expect(varias(1)).toContain('size: letter')
  })

  it('sin comandas devuelve una hoja vacía, no truena', () => {
    expect(() => buildLabelsHTML([], 'Demo Company C')).not.toThrow()
    expect(buildLabelsHTML([])).not.toContain('class="label"')
  })

  it('el nombre de la unidad va en el título', () => {
    expect(varias(1)).toContain('Demo Company C')
  })
})
