import { describe, it, expect } from 'vitest'
import { muestraPrecio, muestraPrecioEnTicket, ocultaPrecioDeUnidad } from './precios.js'

/* ─────────────────────────────────────────────────────────────────────────
   PRECIOS EN PANTALLA.

   En una dual simple (comedor + hospital, formato simple) solo super_admin,
   admin_empresa y adc ven el precio de la comida en pantalla; el ticket no lo
   lleva NADIE. En cualquier otra unidad todo sigue como siempre.
───────────────────────────────────────────────────────────────────────── */

const ve = ['super_admin', 'admin_empresa', 'adc']
const noVe = ['scanner', 'cocina', 'comandas']

// Filas crudas de `clients`, como las devuelve /clients/:id
const DUAL_SIMPLE   = { type: 'comedor,hospital', comanda_mode: 'simple',   uses_census: 0 }
const DUAL_DETALLE  = { type: 'comedor,hospital', comanda_mode: 'detailed', uses_census: 0 }
const DUAL_CENSO    = { type: 'comedor,hospital', comanda_mode: 'simple',   uses_census: 1 }
const COMEDOR       = { type: 'comedor', comanda_mode: 'simple', uses_census: 0 }
const HOSPITAL      = { type: 'hospital', comanda_mode: 'simple', uses_census: 0 }

const oculta = (fila) => ocultaPrecioDeUnidad(fila)

describe('ocultaPrecioDeUnidad', () => {
  it('true solo en la dual simple', () => {
    expect(oculta(DUAL_SIMPLE)).toBe(true)
  })

  it('false en comedor, hospital y en una dual detallada o con censo (conservan todo)', () => {
    for (const f of [COMEDOR, HOSPITAL, DUAL_DETALLE, DUAL_CENSO]) expect(oculta(f), f.type).toBe(false)
  })

  it('null mientras la unidad no llega', () => {
    expect(oculta(null)).toBeNull()
    expect(oculta(undefined)).toBeNull()
  })
})

describe('precio en PANTALLA (por rol)', () => {
  it('dual simple: lo ven super_admin, admin_empresa y adc', () => {
    for (const rol of ve) expect(muestraPrecio({ rol, ocultaPrecio: oculta(DUAL_SIMPLE) }), rol).toBe(true)
  })

  it('dual simple: scanner, cocina y comandas NO lo ven', () => {
    for (const rol of noVe) expect(muestraPrecio({ rol, ocultaPrecio: oculta(DUAL_SIMPLE) }), rol).toBe(false)
  })

  it('un rol nuevo (auxiliar, scanner2) no lo ve en la dual simple: falla cerrado', () => {
    for (const rol of ['auxiliar', 'scanner2', undefined])
      expect(muestraPrecio({ rol, ocultaPrecio: oculta(DUAL_SIMPLE) }), String(rol)).toBe(false)
  })

  it('en cualquier otra unidad todos lo ven, también el rol nuevo', () => {
    for (const f of [COMEDOR, HOSPITAL, DUAL_DETALLE, DUAL_CENSO])
      for (const rol of [...ve, ...noVe, 'auxiliar'])
        expect(muestraPrecio({ rol, ocultaPrecio: oculta(f) }), `${rol} en ${f.type}`).toBe(true)
  })

  it('🚨 mientras NO se sabe la unidad se oculta, salvo para los roles que siempre lo ven', () => {
    for (const rol of noVe) expect(muestraPrecio({ rol, ocultaPrecio: null }), rol).toBe(false)
    for (const rol of ve)   expect(muestraPrecio({ rol, ocultaPrecio: null }), rol).toBe(true)
  })
})

describe('precio en el TICKET (no depende del rol)', () => {
  it('en dual simple no lo ve NADIE', () => {
    expect(muestraPrecioEnTicket(oculta(DUAL_SIMPLE))).toBe(false)
  })

  it('en cualquier otra unidad se ve', () => {
    for (const f of [COMEDOR, HOSPITAL, DUAL_DETALLE, DUAL_CENSO])
      expect(muestraPrecioEnTicket(oculta(f)), f.type).toBe(true)
  })

  it('🚨 mientras no se sabe, se omite: solo un false exacto lo muestra', () => {
    expect(muestraPrecioEnTicket(null)).toBe(false)
    expect(muestraPrecioEnTicket(undefined)).toBe(false)
  })
})
