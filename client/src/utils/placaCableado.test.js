import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { ofrecePlaca } from './reportes'

/* La regla «¿esta unidad entrega placa?» vive en DOS lados: el servidor la hace cumplir y el cliente decide
   si dibuja la pestaña. Si divergen, la pantalla ofrecería un reporte que el servidor rechaza (o al revés).
   Esta prueba corre la MISMA tabla de unidades por los dos. Mismo patrón que las demás pruebas de cableado. */
const require = createRequire(import.meta.url)
const { ofrecePlaca: enServidor } = require('../../../server/lib/placa')

const UNIDADES = [
  ['dual',                         'comedor,hospital', 'simple',   0],
  ['dual detallada',               'comedor,hospital', 'detailed', 0],
  ['Demo Simple',                    'hospital',         'simple',   0],
  ['Demo Company C',                     'hospital',         'detailed', 1],
  ['hospital detallado sin censo', 'hospital',         'detailed', 0],
  ['hospital simple con censo',    'hospital',         'simple',   1],
  ['comedor solo',                 'comedor',          'simple',   0],
  ['retail',                       'retail',           'simple',   0],
]

describe('la regla de la placa es la misma en cliente y servidor', () => {
  it.each(UNIDADES)('%s', (_, type, comanda_mode, uses_census) => {
    const servidor = enServidor({ type, comanda_mode, uses_census })
    const cliente  = ofrecePlaca({ tipo: type, modoComanda: comanda_mode, usaCenso: !!uses_census })
    expect(cliente).toBe(servidor)
  })
})
