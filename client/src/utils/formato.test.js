import { describe, it, expect } from 'vitest'
import { money, nombreComensal, ubicacionComensal, columnaIdentidad, rotuloPiso, fechaTicket, racionesDe, rotuloDieta } from './formato'

/* Formato de moneda. Estaba escrito 8 veces en el front; se unificó al partir
   Dashboard.jsx. Lo que se fija aquí son los dos decimales fijos: sin ellos un
   total de $45 se imprime "45" y en un ticket parece un dato incompleto. */

describe('money', () => {
  it('siempre lleva dos decimales', () => {
    expect(money(45)).toBe('$45.00')
    expect(money(45.5)).toBe('$45.50')
  })

  it('redondea a dos', () => {
    expect(money(45.567)).toBe('$45.57')
    expect(money(0.005)).toBe('$0.01')
  })

  it('separa los miles', () => {
    expect(money(1234.5)).toBe('$1,234.50')
    expect(money(1000000)).toBe('$1,000,000.00')
  })

  it('acepta el número como texto (viene de un input)', () => {
    expect(money('45.5')).toBe('$45.50')
  })

  // Un total en cero es válido: un corte de turno sin ventas
  it('el cero se muestra, no se esconde', () => {
    expect(money(0)).toBe('$0.00')
    expect(money(null)).toBe('$0.00')
  })

  /* Un dato que AÚN NO LLEGÓ vale $0.00. Las 7 páginas ya lo hacían con
     `n || 0`; el Dashboard no, y se unificó hacia ese lado al centralizarlo. */
  it('un valor ausente se muestra en cero', () => {
    for (const v of [undefined, null, '', NaN])
      expect(money(v), `valor ${JSON.stringify(v)}`).toBe('$0.00')
  })

  /* ⚠️ Pero un valor ROTO sí imprime NaN, y es deliberado: en una cifra de
     dinero un "$0.00" silencioso se confunde con "no hubo ventas", mientras
     que "$NaN" delata que el dato viene mal. */
  it('un valor no numérico imprime NaN en vez de esconderse en cero', () => {
    expect(money('abc')).toBe('$NaN')
  })

  /* ⚠️ El signo queda DESPUÉS del peso: "$-45.00", no "-$45.00". Es el
     comportamiento que ya tenía el front y se conservó al extraer — un
     refactor no debe cambiar lo que se ve. Se nota en el corte de turno,
     donde un faltante de caja es negativo. Cambiarlo es decisión de producto. */
  it('los negativos salen como $-45.00 (formato heredado)', () => {
    expect(money(-45)).toBe('$-45.00')
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   IDENTIDAD DE UNA COMANDA EN PANTALLA.

   Varias pantallas asumían el formato SIMPLE (cama) y en unidades con censo
   —donde no hay cama— mostraban "Cama " suelto. Ya pasó en el dashboard de
   hospital. Aquí queda una sola regla.
───────────────────────────────────────────────────────────────────────── */
describe('nombreComensal', () => {
  it('el paciente manda sobre la cama', () => {
    expect(nombreComensal({ patient_name: 'Ana Ruiz', bed_number: '12A' })).toBe('Ana Ruiz')
  })

  // Formato simple: se captura un PISO (se guarda en bed_number).
  it('sin paciente usa el piso (formato simple)', () => {
    expect(nombreComensal({ bed_number: '12A' })).toBe('Piso 12A')
  })

  // El piso es texto libre: si ya dice "piso" no se le antepone la palabra.
  it('un piso que ya dice "piso" no se duplica', () => {
    expect(nombreComensal({ bed_number: 'Cuarto Piso - Traumatología' })).toBe('Cuarto Piso - Traumatología')
    expect(ubicacionComensal({ bed_number: '3er PISO', department: 'UMAE' })).toBe('3er PISO · UMAE')
  })

  // 🚨 Demo Company C no cambia: una comanda con paciente nunca se rotula Piso.
  it('con paciente manda el nombre, sin "Piso" ni "Cama"', () => {
    expect(nombreComensal({ patient_name: 'Ana Ruiz', department: 'UMAE' })).toBe('Ana Ruiz')
  })

  // 🚨 El caso que rompía: censo sin cama → no debe salir "Cama " suelto.
  it('sin paciente NI cama no inventa una cama vacía', () => {
    expect(nombreComensal({ bed_number: null })).toBe('Sin identificar')
    expect(nombreComensal({ bed_number: '' })).toBe('Sin identificar')
    expect(nombreComensal({})).toBe('Sin identificar')
    expect(nombreComensal(null)).toBe('Sin identificar')
  })

  it('un nombre en blanco cuenta como ausente', () => {
    expect(nombreComensal({ patient_name: '   ', bed_number: '5' })).toBe('Piso 5')
  })

  /* 🚨 Filas por CANTIDAD (colaciones): no son de una persona, así que no
     tienen paciente ni cama y salían como "Sin identificar" en el dashboard.
     El caso se había resuelto SOLO dentro de Cocina — por eso las demás
     pantallas seguían mal. La identidad se resuelve aquí, una vez. */
  describe('filas por cantidad', () => {
    it('una colación se nombra por su cantidad', () => {
      expect(nombreComensal({ bulk_qty: 16, meal: 'colacion_matutina' })).toBe('16 colaciones')
    })

    it('nunca sale "Sin identificar" con cantidad', () => {
      expect(nombreComensal({ bulk_qty: 1, meal: 'colacion_vespertina' })).not.toMatch(/identificar/i)
    })

    // Otra fila por cantidad que no sea colación (raciones de personal a futuro).
    it('una cantidad de otro turno se nombra genérica', () => {
      expect(nombreComensal({ bulk_qty: 8, meal: 'comida' })).toBe('8 raciones')
    })

    // La cantidad manda sobre lo demás: una colación no tiene paciente.
    it('la cantidad gana sobre cama y paciente', () => {
      expect(nombreComensal({ bulk_qty: 5, meal: 'colacion_matutina', bed_number: '3' }))
        .toBe('5 colaciones')
    })

    it('sin cantidad se comporta como antes', () => {
      expect(nombreComensal({ bulk_qty: null, patient_name: 'Ana' })).toBe('Ana')
      expect(nombreComensal({ bulk_qty: 0, bed_number: '7' })).toBe('Piso 7')
    })
  })
})

describe('ubicacionComensal', () => {
  it('con paciente junta cama y área (formato detallado, Demo Company C no cambia)', () => {
    expect(ubicacionComensal({ patient_name: 'Ana', bed_number: '12A', department: 'UMAE' }))
      .toBe('Cama 12A · UMAE')
  })

  it('sin paciente el lugar es un piso', () => {
    expect(ubicacionComensal({ bed_number: '5' })).toBe('Piso 5')
    expect(ubicacionComensal({ bed_number: '5', department: 'UMAE' })).toBe('Piso 5 · UMAE')
  })

  it('con censo solo hay área', () => {
    expect(ubicacionComensal({ department: 'UMAE' })).toBe('UMAE')
  })

  it('sin nada devuelve vacío, no separadores sueltos', () => {
    expect(ubicacionComensal({})).toBe('')
    expect(ubicacionComensal(null)).toBe('')
  })
})

describe('rotuloPiso', () => {
  it('antepone "Piso" a un valor corto', () => {
    expect(rotuloPiso('5')).toBe('Piso 5')
    expect(rotuloPiso('PB')).toBe('Piso PB')
    expect(rotuloPiso('  7 ')).toBe('Piso 7')
  })

  it('respeta lo que ya dice piso, con o sin acento y mayúsculas', () => {
    expect(rotuloPiso('Piso 5')).toBe('Piso 5')
    expect(rotuloPiso('cuarto piso')).toBe('cuarto piso')
    expect(rotuloPiso('PISO 2')).toBe('PISO 2')
  })

  it('una palabra que solo CONTIENE "piso" no cuenta', () => {
    expect(rotuloPiso('Pisos de Pediatría')).toBe('Piso Pisos de Pediatría')
  })
})

// Encabezado de la columna que identifica a la comanda en las tablas.
describe('columnaIdentidad', () => {
  it('solo pacientes → "Paciente" (Demo Company C no cambia)', () => {
    expect(columnaIdentidad([{ patient_name: 'Ana' }, { patient_name: 'Luis', bed_number: '3' }]))
      .toBe('Paciente')
  })

  it('si alguna fila es de un piso → "Paciente / Piso"', () => {
    expect(columnaIdentidad([{ patient_name: 'Ana' }, { bed_number: '5' }])).toBe('Paciente / Piso')
  })

  it('sin filas, o solo cantidades, queda "Paciente"', () => {
    expect(columnaIdentidad([])).toBe('Paciente')
    expect(columnaIdentidad(undefined)).toBe('Paciente')
    expect(columnaIdentidad([{ bulk_qty: 5 }])).toBe('Paciente')
  })
})

/* Fecha del ticket. Las pruebas corren con TZ=America/Mexico_City fija
   (`vitest.config.js`), así que una hora escrita "como se ve en la unidad" es
   la correcta por default. */
describe('fechaTicket', () => {
  it('arma el formato del ticket', () => {
    expect(fechaTicket('2026-06-04T13:22:00-06:00')).toBe('04/Jun/2026  13:22')
  })

  it('rellena con cero el día y la hora', () => {
    expect(fechaTicket('2026-01-05T09:07:00-06:00')).toBe('05/Ene/2026  09:07')
  })

  /* 🚨 Un ticket con "Invalid Date" o "NaN" no le sirve a nadie, y es el
     respaldo físico de un cobro que solo vive en esa máquina. Mismo criterio
     que `money`, que devuelve $0.00 en vez de $NaN. */
  it.each([[null], [undefined], [''], ['no es una fecha']])('%s no imprime basura', (v) => {
    expect(fechaTicket(v)).toBe('')
  })
})

/* Fase 3 de vales: el Dashboard contaba FILAS. Una fila por cantidad (colaciones, servicios por
   cantidad, foráneos de un vale) son N raciones, no una. */
describe('racionesDe / rotuloDieta', () => {
  it('una fila normal es una ración', () => {
    expect(racionesDe({ patient_name: 'Ana' })).toBe(1)
    expect(racionesDe({ bulk_qty: null })).toBe(1)
    expect(racionesDe(undefined)).toBe(1)
  })
  it('una fila por cantidad vale su cantidad', () => {
    expect(racionesDe({ bulk_qty: 40 })).toBe(40)
    expect(racionesDe({ bulk_qty: '12' })).toBe(12)
  })
  it('una cantidad no válida cae en 1 y no en NaN ni 0', () => {
    expect(racionesDe({ bulk_qty: 0 })).toBe(1)
    expect(racionesDe({ bulk_qty: 'x' })).toBe(1)
  })
  it('la dieta manda; sin ella, el concepto; sin nada, «Sin dieta»', () => {
    expect(rotuloDieta({ diet_name: 'Blanda', bulk_concept: 'Foráneos' })).toBe('Blanda')
    expect(rotuloDieta({ bulk_concept: 'Foráneos' })).toBe('Foráneos')
    expect(rotuloDieta({})).toBe('Sin dieta')
  })
})
