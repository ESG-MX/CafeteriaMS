import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { buildComprobanteHTML, buildComprobantesHTML, firmaSegura, FIRMA_PNG } from './comprobanteEntrega'

/* ─────────────────────────────────────────────────────────────────────────
   Comprobante de recepción. El constructor es PURO (sin `window`) justo para
   poder probarlo — misma razón por la que `ticketBuilders.js` se separó de
   `printer.js`.

   Lo que se fija es que NO se pierda nada de la cadena de evidencia: las tres
   cifras, el nombre, la firma y los dos tiempos. Un comprobante al que le
   falte una pieza no sirve para sostener una entrega objetada.
───────────────────────────────────────────────────────────────────────── */

const ENTREGA = {
  id: 55, service_date: '2026-08-09', meal: 'desayuno',
  department: 'Nuestra Señora del Patrocinio',
  patients: 14, sent: 12, received: 12, reason: null,
  received_by: 'Cecilia Badillo', delivered_by_name: 'Luis Mora',
  signed_at: '2026-08-09T13:05:00.000Z', created_at: '2026-08-09T13:06:00.000Z',
}
const html = (e = {}, o = {}) => buildComprobanteHTML({ ...ENTREGA, ...e }, o)

describe('la cadena de evidencia completa', () => {
  it.each([
    ['el área', 'Nuestra Señora del Patrocinio'],
    ['quién recibió', 'Cecilia Badillo'],
    ['quién entregó', 'Luis Mora'],
    ['el turno', 'Desayuno'],
  ])('lleva %s', (_, texto) => {
    expect(html()).toContain(texto)
  })

  it('lleva las TRES cifras, no solo lo recibido', () => {
    const h = html()
    for (const t of ['Pacientes', 'Enviadas', 'Recibidas']) expect(h).toContain(t)
    expect(h).toContain('>14<')
    expect(h).toContain('>12<')
  })

  it('incrusta la firma', () => {
    expect(html({}, { firma: 'data:image/png;base64,AAA' })).toContain('data:image/png;base64,AAA')
  })

  // Mejor decirlo que dejar un hueco: un comprobante sin firma se nota.
  it('sin firma lo dice en vez de dejar el espacio vacío', () => {
    expect(html()).toContain('Sin firma guardada')
  })

  /* ⚠️ Los DOS tiempos: el del dispositivo (puede venir de captura sin
     conexión) y el del servidor. Con uno solo no se puede distinguir una
     entrega firmada a destiempo de una subida tarde. */
  it('lleva los dos tiempos', () => {
    const h = html()
    expect(h).toContain('Firmada')
    expect(h).toContain('Registrada en el sistema')
  })

  it('sin reloj del dispositivo no inventa la línea', () => {
    expect(html({ signed_at: null })).not.toContain('Firmada')
  })
})

describe('diferencias', () => {
  it('cuando cuadra no imprime bloque de diferencia', () => {
    expect(html()).not.toContain('Diferencia')
  })

  it('cuando falta, lo dice con el motivo', () => {
    const h = html({ received: 10, reason: 'Faltaron dos charolas' })
    expect(h).toContain('Diferencia')
    expect(h).toContain('-2')
    expect(h).toContain('Faltaron dos charolas')
  })

  it('recibir de más sale con signo', () => {
    expect(html({ received: 13, reason: 'Llegó una extra' })).toContain('+1')
  })
})

describe('observaciones de quien recibe', () => {
  it('salen en el comprobante, atribuidas', () => {
    const h = html({ notes: 'Una charola venía fría' })
    expect(h).toContain('Observaciones de quien recibe')
    expect(h).toContain('Una charola venía fría')
  })

  it('sin observaciones no deja el bloque vacío', () => {
    expect(html()).not.toContain('Observaciones de quien recibe')
  })

  it('se escapan igual que el nombre', () => {
    expect(html({ notes: '<b>ojo</b>' })).toContain('&lt;b&gt;')
  })
})

/* 🚨 Varios en UN documento. El navegador bloquea la segunda ventana
   emergente, así que abrir una por comprobante hacía imposible bajar más de
   uno — el síntoma con el que se detectó. */
describe('varios comprobantes juntos', () => {
  const OTRA = { ...ENTREGA, id: 56, department: 'San Benito de Menni', received_by: 'Marisela Espinoza' }

  it('mete los dos en el mismo documento', () => {
    const h = buildComprobantesHTML([ENTREGA, OTRA], {})
    expect(h).toContain('Cecilia Badillo')
    expect(h).toContain('Marisela Espinoza')
  })

  it('uno por página', () => {
    const h = buildComprobantesHTML([ENTREGA, OTRA], {})
    expect((h.match(/class="doc"/g) || []).length).toBe(2)
    expect(h).toContain('page-break-after: always')
  })

  // Sin esto el PDF sale con una hoja en blanco al final.
  it('el último no lleva salto de página', () => {
    expect(buildComprobantesHTML([ENTREGA], {})).toContain('.doc:last-child { page-break-after: auto }')
  })

  it('cada uno lleva SU firma', () => {
    const h = buildComprobantesHTML([ENTREGA, OTRA],
      { firmas: { 55: 'data:image/png;base64,AAA', 56: 'data:image/png;base64,BBB' } })
    expect(h).toContain('base64,AAA')
    expect(h).toContain('base64,BBB')
  })

  // Una firma que falte no debe dejar sin documento a las demás.
  it('una firma ausente no rompe el resto', () => {
    const h = buildComprobantesHTML([ENTREGA, OTRA], { firmas: { 55: 'data:image/png;base64,AAA' } })
    expect(h).toContain('base64,AAA')
    expect(h).toContain('Sin firma guardada')
  })

  it('se imprime una sola vez, no una por comprobante', () => {
    const h = buildComprobantesHTML([ENTREGA, OTRA], {})
    expect((h.match(/window\.print\(\)/g) || []).length).toBe(1)
  })
})

/* 🔒 XSS almacenado (auditoría de client/, nov-2026): la firma iba SIN escapar dentro de
   <img src="…"> en un popup del mismo origen. Un valor como  x" onerror="…  rompía el
   atributo y ejecutaba script con la sesión de quien imprimía el comprobante. */
describe('la firma no puede romper el documento', () => {
  const VALIDA = 'data:image/png;base64,iVBORw0KGgo='
  const HOSTILES = [
    'x" onerror="alert(1)',
    'data:image/png;base64,AAA" onerror="alert(1)',
    "data:image/png;base64,AAA' onerror='alert(1)",
    'javascript:alert(1)',
    'data:image/svg+xml;base64,AAA',
    'data:image/png;base64,AA A',
    '"><script>alert(1)</script>',
  ]

  it('una firma PNG válida se incrusta tal cual', () => {
    expect(html({}, { firma: VALIDA })).toContain('<img src="' + VALIDA + '"')
  })

  it.each(HOSTILES.map((h) => [h]))('no incrusta %s ni rompe el atributo', (firma) => {
    const h = html({}, { firma })
    expect(h).not.toContain('<img')
    expect(h).not.toMatch(/onerror/i)
    expect(h).not.toContain('<script>alert(1)')
    expect(h).toContain('Firma con formato no válido')
  })

  it('con varios comprobantes, una firma hostil no contamina a las demás', () => {
    const h = buildComprobantesHTML([{ ...ENTREGA, id: 1 }, { ...ENTREGA, id: 2 }],
      { firmas: { 1: HOSTILES[0], 2: VALIDA } })
    expect((h.match(/<img/g) || []).length).toBe(1)
    expect(h).toContain(VALIDA)
  })

  it('firmaSegura devuelve vacío para lo que no es un PNG en base64', () => {
    expect(firmaSegura(VALIDA)).toBe(VALIDA)
    for (const f of [...HOSTILES, '', null, undefined, 5, {}]) expect(firmaSegura(f)).toBe('')
  })

  it('las cifras también se escapan (no dependen de que el servidor mande números)', () => {
    const h = html({ patients: '<i>1</i>', sent: '<i>2</i>', received: '<i>3</i>' })
    expect(h).not.toContain('<i>')
    expect(h).toContain('&lt;i&gt;')
  })

  // La MISMA regla valida el servidor al guardar la firma: si divergen, o se rechazan
  // firmas legítimas o se acepta lo que el comprobante luego descarta.
  it('el cliente y el servidor usan la misma expresión', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../server/services/entregas.service.js'), 'utf8')
    const m = src.match(/const FIRMA_PNG = (\/.*\/)\s*$/m)
    expect(m, 'FIRMA_PNG no encontrada en el servicio').toBeTruthy()
    expect(m[1]).toBe(String(FIRMA_PNG))
  })
})

describe('robustez', () => {
  /* Un nombre con `<` rompería el documento y la firma quedaría sin nombre —
     que es justo lo que el comprobante existe para sostener. */
  it('escapa el nombre de quien recibe', () => {
    const h = html({ received_by: 'Ana <script>alert(1)</script>' })
    expect(h).not.toContain('<script>alert(1)')
    expect(h).toContain('&lt;script&gt;')
  })

  it('un turno desconocido sale tal cual, no vacío', () => {
    expect(html({ meal: 'merienda' })).toContain('merienda')
  })

  it('se imprime solo al abrir', () => {
    expect(html()).toContain('window.print()')
  })
})
