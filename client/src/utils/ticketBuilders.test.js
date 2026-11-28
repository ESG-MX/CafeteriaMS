import { describe, it, expect } from 'vitest'
import { TICKET_BUILDERS, resolveTicketBuilder, buildComandaTicketHTML,
         buildRetailTicketHTML, buildTicketHTML, folioLocal, folioVisible } from './ticketBuilders'

/* ─────────────────────────────────────────────────────────────────────────
   CONSTRUCTORES DE TICKET.

   Aquí un error no cuesta dinero: cuesta que un paciente reciba la charola
   equivocada. El ticket de cocina es lo único que dice qué dieta preparar, y
   en Demo Company C la consistencia y la doble ración vienen de campos que el
   builder tiene que imprimir sin perderse.

   Se pueden probar porque viven fuera de printer.js, que importa qz-tray.
───────────────────────────────────────────────────────────────────────── */

const COMANDA = {
  clientName: 'Hospital Demo Company C',
  patientName: 'Juan Pérez',
  bedNumber: '12A',
  department: 'UMAE',
  dietName: 'Blanda',
  meal: 'comida',
  consistency: 'Papilla',
  serviceDate: '2026-03-10',
  orderId: 99,
  createdBy: 'cap',
  timestamp: '2026-03-10T18:00:00Z',
}

// El HTML se revisa por contenido, no por marcado: importa qué dice, no cómo.
const texto = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

describe('elección del formato', () => {
  it('la plantilla explícita del cliente manda', () => {
    expect(resolveTicketBuilder('bed', COMANDA)).toBe(TICKET_BUILDERS.bed)
    expect(resolveTicketBuilder('patient', COMANDA)).toBe(TICKET_BUILDERS.patient)
  })

  /* Con plantilla 'auto' (o desconocida) se deriva del contenido. Es el default
     de las unidades que no la configuraron. */
  it('sin plantilla válida, con paciente usa el formato detallado', () => {
    for (const t of ['auto', '', null, undefined, 'no-existe'])
      expect(resolveTicketBuilder(t, COMANDA), `plantilla ${t}`).toBe(TICKET_BUILDERS.patient)
  })

  it('sin paciente cae en el formato de cama', () => {
    const sinPaciente = { ...COMANDA, patientName: '' }
    expect(resolveTicketBuilder('auto', sinPaciente)).toBe(TICKET_BUILDERS.bed)
  })

  // Un nombre de puros espacios no es un paciente
  it('un nombre en blanco no cuenta como paciente', () => {
    expect(resolveTicketBuilder('auto', { ...COMANDA, patientName: '   ' }))
      .toBe(TICKET_BUILDERS.bed)
  })
})

/* 🚨 Los tickets se escriben con `document.write` en una ventana del mismo origen
   que la app: lo que venga de una persona se escapa antes de ir en la plantilla. */
describe('escapado de HTML en los tickets', () => {
  const ATAQUE = '<img src=x onerror=alert(1)>'
  const limpio = html => { expect(html).not.toContain('<img src=x'); expect(html).toContain('&lt;img') }

  it('ticket de comanda: comentario, dieta, paciente, piso, unidad, quien capturó, consistencia', () => {
    for (const [campo, tpl] of [['comments', 'bed'], ['dietName', 'bed'], ['patientName', 'patient'],
        ['bedNumber', 'bed'], ['bedNumber', 'patient'], ['department', 'patient'], ['clientName', 'bed'],
        ['createdBy', 'bed'], ['consistency', 'bed']])
      limpio(buildComandaTicketHTML({ ...COMANDA, ticketTemplate: tpl, [campo]: ATAQUE }))
  })

  it('ticket de cobro: empresa, empleado y servicio', () => {
    for (const campo of ['clientName', 'employeeName', 'serviceName'])
      limpio(buildTicketHTML({ clientName: 'U', employeeName: 'E', employeeNumber: 1, serviceName: 'S',
        price: 10, timestamp: '2026-03-10T18:00:00Z', purchaseId: 5, [campo]: ATAQUE }))
  })

  it('ticket de venta: producto y tienda', () => {
    limpio(buildRetailTicketHTML({ clientName: 'T', items: [{ name: ATAQUE, quantity: 1, unit_price: 5 }], total: 5, payment: 'efectivo', orderId: 1, timestamp: '2026-03-10T18:00:00Z' }))
    limpio(buildRetailTicketHTML({ clientName: ATAQUE, items: [], total: 0, payment: 'efectivo', orderId: 1, timestamp: '2026-03-10T18:00:00Z' }))
  })

  it('el texto normal no se altera (acentos, guiones, diagonales)', () => {
    const html = buildComandaTicketHTML({ ...COMANDA, ticketTemplate: 'bed', bedNumber: 'Cuarto Piso - Traumatología / B' })
    expect(html).toContain('Cuarto Piso - Traumatología / B')
  })
})

describe('ticket de comanda — lo que la cocina lee', () => {
  const t = (extra = {}) => texto(buildComandaTicketHTML({ ...COMANDA, ...extra }))

  /* 🚨 La dieta es el dato clínico: si falta o sale mal, se prepara comida que
     el paciente no puede comer. */
  it('siempre imprime la dieta', () => {
    expect(t()).toContain('Blanda')
  })

  it('sin dieta imprime un guion, no "undefined"', () => {
    const html = t({ dietName: null })
    expect(html).toContain('—')
    expect(html).not.toMatch(/undefined|null/)
  })

  it('imprime el tiempo de comida en mayúsculas', () => {
    expect(t({ meal: 'desayuno' })).toContain('DESAYUNO')
    expect(t({ meal: 'cena' })).toContain('CENA')
  })

  it('un tiempo desconocido no rompe el ticket', () => {
    expect(t({ meal: 'merienda' })).toContain('MERIENDA')
  })

  it('el formato de paciente lleva nombre, cama y área', () => {
    const html = t({ ticketTemplate: 'patient' })
    expect(html).toContain('Juan Pérez')
    expect(html).toContain('12A')
    expect(html).toContain('UMAE')
  })

  it('el formato simple resalta el PISO, ya no la cama', () => {
    const html = t({ ticketTemplate: 'bed' })
    expect(html).toContain('12A')
    expect(html).toContain('PISO')
    expect(html).not.toContain('CAMA')
  })

  // 🚨 Demo Company C no cambia: con paciente la cama sigue saliendo como "Cama:".
  it('el formato de paciente conserva "Cama:"', () => {
    const html = t({ ticketTemplate: 'patient' })
    expect(html).toContain('Cama:')
    expect(html).not.toContain('PISO')
  })

  // Un piso puede ser largo ("Cuarto Piso - Traumatología"): a 22 pt no cabe en 72 mm.
  it('un piso largo baja el tamaño de letra para caber en el ticket', () => {
    const tam = (piso) => buildComandaTicketHTML({ ...COMANDA, patientName: '', ticketTemplate: 'bed', bedNumber: piso })
      .match(/class="bed" style="font-size:(\d+)pt/)[1]
    expect(tam('5')).toBe('22')
    expect(tam('Piso 12 Ala B')).toBe('14')
    expect(tam('Cuarto Piso - Traumatología y Ortopedia')).toBe('11')
  })

  it('imprime la consistencia cuando viene', () => {
    expect(t()).toContain('Papilla')
  })

  it('sin consistencia no deja la etiqueta vacía', () => {
    expect(t({ consistency: null })).not.toContain('Consistencia')
  })

  it('las notas se imprimen para que cocina las vea', () => {
    expect(t({ comments: 'Sin sal' })).toContain('Sin sal')
  })

  it('sin notas no dibuja el recuadro', () => {
    expect(t({ comments: '' })).not.toContain('NOTAS')
  })

  it('lleva folio, fecha de servicio y quién capturó', () => {
    const html = t()
    expect(html).toContain('#99')
    expect(html).toContain('2026-03-10')
    expect(html).toContain('cap')
  })
})

/* ── Doble ración ────────────────────────────────────────────────────────
   Son cuatro chips (proteína/carbohidratos/postre/fruta) más la charola. Si el
   ticket no los muestra, cocina sirve una porción sencilla y el cargo doble ya
   quedó facturado. */
describe('doble ración', () => {
  const doble = (extra) => texto(buildComandaTicketHTML({ ...COMANDA, ...extra }))

  it('lista las porciones capitalizadas', () => {
    expect(doble({ doublePortion: 'fruta,proteina' })).toContain('Fruta, Proteína')
  })

  it('acepta la lista como arreglo', () => {
    expect(doble({ doublePortion: ['postre', 'fruta'] })).toContain('Postre, Fruta')
  })

  it('agrega Charola cuando aplica', () => {
    expect(doble({ doublePortion: 'fruta', doubleTray: 1 })).toContain('Fruta, Charola')
  })

  // Llega como 1, '1' o true según de dónde venga el dato
  it('reconoce la charola en sus tres formas', () => {
    for (const v of [1, '1', true])
      expect(doble({ doublePortion: '', doubleTray: v }), `valor ${v}`).toContain('Charola')
  })

  it('sin doble ración no imprime la línea', () => {
    expect(doble({ doublePortion: '', doubleTray: 0 })).not.toContain('Doble:')
  })

  it('ignora separadores sueltos', () => {
    expect(doble({ doublePortion: 'fruta,,  ,proteina' })).toContain('Fruta, Proteína')
  })
})

describe('ticket de cobro (comedor)', () => {
  const cobro = {
    clientName: 'Demo Company B', employeeName: 'Ana López', employeeNumber: 'A100',
    serviceName: 'Comida', price: 45, purchaseId: 500,
    timestamp: '2026-03-10T18:00:00Z',
  }

  it('lleva empleado, servicio y precio', () => {
    const html = texto(buildTicketHTML(cobro))
    expect(html).toContain('Ana López')
    expect(html).toContain('A100')
    expect(html).toContain('Comida')
    expect(html).toContain('45')
  })
})

describe('ticket de venta (retail)', () => {
  const venta = {
    clientName: 'Tiendita', orderId: 7, total: 116, payment: 'efectivo',
    timestamp: '2026-03-10T18:00:00Z',
    items: [
      { name: 'Refresco', quantity: 2, unit_price: 20, subtotal: 40 },
      { name: 'Sándwich', quantity: 1, unit_price: 76, subtotal: 76 },
    ],
  }

  it('lista cada producto con su cantidad', () => {
    const html = texto(buildRetailTicketHTML(venta))
    expect(html).toContain('Refresco')
    expect(html).toContain('Sándwich')
  })

  it('imprime el total y el método de pago', () => {
    const html = texto(buildRetailTicketHTML(venta))
    expect(html).toContain('116')
    expect(html.toLowerCase()).toContain('efectivo')
  })

  // Una venta sin líneas no debería tronar la caja
  it('sin productos no rompe', () => {
    expect(() => buildRetailTicketHTML({ ...venta, items: [] })).not.toThrow()
  })
})

/* ─ EL TICKET DE UN COBRO SIN CONEXIÓN ───────────────────────────────────
   Es el respaldo FÍSICO: si la cola se pierde —el kiosco se formatea, el
   navegador borra sus datos— ese papel es lo único que queda de la comida.
   Por eso lleva referencia propia y dice que todavía no llegó a la central. */
describe('ticket de comedor sin folio de central', () => {
  const base = {
    clientName: 'Demo Company A', employeeName: 'Juan Pérez', employeeNumber: '70000001',
    serviceName: 'Comida', price: 45, timestamp: '2026-08-28T19:00:00Z',
  }

  it('con folio de central se ve igual que siempre', () => {
    const html = buildTicketHTML({ ...base, purchaseId: 8123 })
    expect(html).toContain('#8123')
    expect(html).not.toMatch(/sin conexion/i)
  })

  // Un ticket que dijera "Folio: #null" no le sirve a nadie
  it('sin folio de central usa la referencia local', () => {
    const html = buildTicketHTML({ ...base, purchaseId: null, folio: 'L3-A1B2C3' })
    expect(html).toContain('L3-A1B2C3')
    expect(html).not.toContain('#null')
  })

  /* 🚨 Lo tiene que DECIR. Quien recibe el papel debe poder distinguir un cobro
     registrado de uno que todavía vive solo en esa máquina. */
  it('avisa que el cobro todavía no se envió', () => {
    expect(buildTicketHTML({ ...base, purchaseId: null, folio: 'L3-A1B2C3' }))
      .toMatch(/pendiente de envio/i)
  })

  it('sin folio de ninguna clase no imprime basura', () => {
    const html = buildTicketHTML({ ...base, purchaseId: null })
    expect(html).not.toContain('undefined')
    expect(html).not.toContain('#null')
  })
})

/* La referencia local sustituye al folio mientras el cobro no sube. */
describe('folioLocal', () => {
  it('lleva la unidad delante para que dos cajas no coincidan', () => {
    expect(folioLocal(3, 'abc-123456')).toBe('L3-123456')
    expect(folioLocal(7, 'abc-123456')).toBe('L7-123456')
  })

  // Se dicta por teléfono y se lee de papel térmico: corta y sin ambigüedad
  it('descarta guiones y sale en mayúsculas', () => {
    expect(folioLocal(1, '9f8e-7d6c-5b4a')).toBe('L1-6C5B4A')
  })

  it.each([[null], [undefined], ['']])('sin clave (%s) no truena', (v) => {
    expect(folioLocal(1, v)).toBe('L1-??????')
  })
})

/* 🚨 El folio de PANTALLA y el IMPRESO tienen que decir lo mismo. Estuvieron
   escritos por separado y solo el impreso contemplaba el cobro sin conexión:
   en pantalla salía "#undefined", y en una unidad que no imprime —Demo Company A—
   esa vista es el único ticket que existe. */
describe('folioVisible', () => {
  it('con folio de central, ese manda', () => {
    expect(folioVisible({ purchase_id: 812, local: true, clave: 'abc' }, 3)).toBe('#812')
  })

  it('sin central pero cobrado en local, la referencia local', () => {
    expect(folioVisible({ local: true, clave: 'k-2f5e9a' }, 3))
      .toBe(folioLocal(3, 'k-2f5e9a'))
  })

  // Un cobro rechazado no tiene folio de nada: raya, no "undefined"
  it('sin nada, una raya', () => {
    expect(folioVisible({ status: 'rejected' }, 3)).toBe('—')
    expect(folioVisible(null, 3)).toBe('—')
  })

  // El mismo cobro tiene que dar la MISMA referencia en pantalla y en papel
  it('pantalla y papel coinciden en el cobro sin conexión', () => {
    const cobro = { local: true, clave: 'k-abc123' }
    expect(folioVisible(cobro, 7)).toBe(folioLocal(7, cobro.clave))
  })
})

describe('ticket de cobro — precio oculto (dual simple)', () => {
  const cobro = {
    clientName: 'DEMO SIMPLE', employeeName: 'Ana López', employeeNumber: 'A100',
    serviceName: 'Comida', price: 159, purchaseId: 500,
    timestamp: '2026-03-10T18:00:00Z',
  }

  it('con ocultarPrecio: true no imprime la fila ni el importe, y conserva lo demás', () => {
    const html = texto(buildTicketHTML({ ...cobro, ocultarPrecio: true }))
    expect(html).not.toContain('Precio')
    expect(html).not.toContain('159')
    expect(html).toContain('Ana López')
    expect(html).toContain('Comida')
    expect(html).toContain('#500')
  })

  it('🚨 solo un true exacto lo oculta: ausente o false conservan el precio de siempre', () => {
    for (const v of [undefined, false, null, 0]) {
      const html = texto(buildTicketHTML({ ...cobro, ocultarPrecio: v }))
      expect(html).toContain('Precio')
      expect(html).toContain('159.00')
    }
  })
})
