import { describe, it, expect } from 'vitest'
import { F, canSee, esKiosco } from './permissions'
import { landingFor } from './landing'
import dorado from './canSee.dorado.json'

/* ─────────────────────────────────────────────────────────────────────────
   canSee() SOBRE MÓDULOS — lo que NO cambia y lo que es NUEVO.

   canSee() dejó de tener un `if` por tipo de unidad y consulta
   shared/modulos.json. Tres cosas que esta prueba fija:

   1. NADA CAMBIA para las unidades de un solo módulo (referencia congelada).
   2. La unidad DUAL (comedor + hospital) ve la unión, sin reglas propias.
   3. Dos TERMINALES distintas, un ROL cada una: `scanner` (cobro de comedor) y
      `cocina` (tablero de hospital), conviviendo en la misma unidad dual.

   Las pruebas de siempre (permissions.test.js, landing.test.js) NO se tocaron:
   siguen siendo la matriz de cada rol y el aterrizaje de los kioscos.
───────────────────────────────────────────────────────────────────────── */

const sesion = (role, client_type, extra = {}) => ({ role, client_type, ...extra })
const ve = (s) => Object.values(F).filter(f => canSee(s, f)).sort()

/* ── 1. Nada cambia en las unidades de un solo módulo ────────────────────
   `canSee.dorado.json` es lo que canSee() decidía ANTES del cambio: 72 casos
   (6 roles × 3 tipos × 4 combinaciones de banderas). ⚠️ Los de `scanner` en
   hospital y los del rol `cocina` se actualizaron A PROPÓSITO en oct-2026, cuando
   la Cocina pasó de ser `scanner`-en-hospital a su propio rol; ver canSee.dorado.json. Mover las reglas a datos
   no debe cambiar lo que ve NINGUNA unidad existente. */
describe('unidades de un solo módulo: igual que antes de moverlo a datos', () => {
  it('la referencia congelada es completa (6 roles × 3 tipos × 4 banderas)', () => {
    expect(dorado.casos).toHaveLength(72)
  })

  for (const c of dorado.casos) {
    const etiqueta = `${c.rol} · ${c.tipo}` +
      (c.manages_diets ? ' · manages_diets' : '') + (c.uses_census ? ' · uses_census' : '')
    it(etiqueta, () => {
      const s = sesion(c.rol, c.tipo, { manages_diets: c.manages_diets, uses_census: c.uses_census })
      expect(ve(s)).toEqual(c.ve)
    })
  }
})

/* ── 2. La unidad dual ve la UNIÓN ───────────────────────────────────────
   Demo Company E: comedor para su personal Y comandas de pacientes en UNA unidad.
   No hay una regla escrita para "comedor y hospital": sale de sumar los dos. */
describe('unidad dual (comedor + hospital)', () => {
  const DUAL = 'comedor,hospital'
  const dual = (role, extra) => ve(sesion(role, DUAL, extra))
  const union = (role, extra) => [...new Set([
    ...ve(sesion(role, 'comedor', extra)), ...ve(sesion(role, 'hospital', extra)),
  ])].sort()

  it('super_admin ve todo lo de comedor y todo lo de hospital', () => {
    expect(dual('super_admin')).toEqual([
      'bitacora', 'clientes', 'cocina', 'comandas', 'configuracion', 'consumo', 'dashboard',
      'dietas', 'empleados', 'extraordinarios', 'historial', 'historial-comandas',
      'recepcion', 'reportes', 'scanner', 'servicios', 'usuarios', 'vales',
    ])
  })

  /* 🚨 El caso que el diseño por tipo no podía resolver: en hospital el gestor
     NO ve Empleados ni Servicios, pero el comedor del mismo hospital SÍ los
     necesita. Con módulos no hay excepción que escribir: los aporta comedor. */
  it('admin_empresa ve las pantallas de plantilla (comedor) Y las de comandas (hospital)', () => {
    expect(dual('admin_empresa')).toEqual([
      'bitacora', 'comandas', 'consumo', 'dashboard', 'empleados', 'extraordinarios',
      'historial-comandas', 'servicios',
    ])
  })

  it('las banderas de hospital siguen mandando sobre las pantallas de hospital', () => {
    expect(dual('admin_empresa', { uses_census: 1 })).toContain('censo')
    expect(dual('admin_empresa')).not.toContain('censo')
    expect(dual('admin_empresa', { manages_diets: 1 })).toContain('dietas')
    expect(dual('admin_empresa')).not.toContain('dietas')
  })

  // En hospital el ADC pierde Historial (lee `purchases`); en la dual lo recupera
  // porque hay comedor: sus cobros sí existen.
  it('el ADC recupera el Historial de comedor y conserva Vales y Recepción', () => {
    expect(dual('adc')).toEqual([
      'cocina', 'configuracion', 'dashboard', 'historial', 'historial-comandas',
      'recepcion', 'reportes', 'scanner', 'vales',
    ])
  })

  it('el capturista de comandas sigue siendo de hospital', () => {
    expect(dual('comandas')).toEqual(['comandas', 'dashboard', 'historial-comandas'])
    expect(dual('comandas', { uses_census: 1 })).toContain('censo')
  })

  it('para todo rol, la dual es la unión exacta de comedor y hospital', () => {
    for (const rol of ['super_admin', 'admin_empresa', 'adc', 'comandas', 'scanner', 'cocina'])
      for (const extra of [{}, { uses_census: 1 }, { manages_diets: 1 }, { uses_census: 1, manages_diets: 1 }])
        expect(dual(rol, extra), `${rol} ${JSON.stringify(extra)}`).toEqual(union(rol, extra))
  })

  it('no ofrece nada de retail', () => {
    for (const f of [F.POS, F.PRODUCTOS, F.VENTAS, F.TICKETS, F.CORTE])
      expect(canSee(sesion('super_admin', DUAL), f)).toBe(false)
  })

  it('el orden en que se guardó el texto no importa', () => {
    expect(ve(sesion('adc', 'hospital,comedor'))).toEqual(dual('adc'))
  })

  it('un nombre desconocido en el texto se ignora en vez de tumbar la unidad', () => {
    expect(ve(sesion('scanner', 'comedor,inventado'))).toEqual(['scanner'])
  })
})

/* ── 3. Dos terminales, un rol cada una ──────────────────────────────────
   `scanner` es el COBRO del comedor y `cocina` el tablero del hospital. En una
   unidad dual conviven las dos: cada una ve solo lo suyo porque su ROL lo dice,
   sin bandera por cuenta. Y como el servidor valida por rol, también las separa
   ahí (ver server/lib/permissions.test.js). */
describe('terminales de una unidad dual: scanner (comedor) y cocina (hospital)', () => {
  const DUAL = 'comedor,hospital'

  it('scanner ve el cobro y NO la Cocina', () => {
    expect(ve(sesion('scanner', DUAL))).toEqual(['scanner'])
  })

  it('cocina ve la Cocina y NO el cobro', () => {
    expect(ve(sesion('cocina', DUAL))).toEqual(['cocina'])
  })

  it('en unidades de un solo módulo cada una ve solo la suya', () => {
    expect(ve(sesion('scanner', 'comedor'))).toEqual(['scanner'])
    expect(ve(sesion('cocina', 'hospital'))).toEqual(['cocina'])
  })

  /* 🚨 Fallan CERRADO: una terminal en una unidad que no tiene su módulo se
     queda sin pantallas y cae en SinAcceso, que dice qué pasa. */
  it('una terminal en una unidad sin su módulo no ve nada', () => {
    expect(ve(sesion('scanner', 'hospital'))).toEqual([])
    expect(ve(sesion('cocina', 'comedor'))).toEqual([])
    expect(ve(sesion('cocina', 'retail'))).toEqual([])
  })

  it('ninguna de las dos alcanza lo administrativo ni lo del otro módulo', () => {
    for (const rol of ['scanner', 'cocina'])
      for (const f of [F.HISTORIAL, F.HISTORIAL_COMANDAS, F.REPORTES, F.EMPLEADOS, F.CONFIGURACION, F.VALES])
        expect(canSee(sesion(rol, DUAL), f), `${rol} · ${f}`).toBe(false)
  })

  it('las dos son cuentas de kiosco', () => {
    expect(esKiosco('scanner')).toBe(true)
    expect(esKiosco('cocina')).toBe(true)
  })
})
/* ── Sesión SIN tipo de unidad ───────────────────────────────────────────
   super_admin elige empresa AL INICIAR SESIÓN (need_company), y /auth/renew
   relee el tipo: una sesión sin tipo es un estado casi inalcanzable. Si ocurre,
   falla cerrado: solo lo transversal.

   ⚠️ Cambio deliberado: antes esta sesión veía además Scanner y Comandas, porque
   esas reglas eran "esconder si es hospital" y sin dato nada las escondía. */
describe('sesión sin tipo de unidad', () => {
  for (const tipo of [undefined, null, '', 'inventado']) {
    it(`client_type = ${JSON.stringify(tipo)}: solo lo transversal`, () => {
      expect(ve(sesion('scanner', tipo))).toEqual([])
      expect(ve(sesion('admin_empresa', tipo))).toEqual(['bitacora', 'dashboard'])
      expect(ve(sesion('super_admin', tipo))).toEqual([
        'bitacora', 'clientes', 'configuracion', 'dashboard', 'reportes', 'usuarios',
      ])
    })
  }
})

/* ── Aterrizaje de los kioscos en la unidad dual ─────────────────────────
   landing.js elige la primera preferencia que canSee deja ver. Cada rol tiene
   su pantalla, así que cada terminal cae en lo suyo sin que nadie la configure. */
describe('aterrizaje en la unidad dual', () => {
  const ITEMS = [
    { to: '/dashboard', feature: F.DASHBOARD },
    { to: '/scanner',   feature: F.SCANNER },
    { to: '/comandas',  feature: F.COMANDAS },
    { to: '/vales',     feature: F.VALES },
    { to: '/cocina',    feature: F.COCINA },
  ]
  const donde = (role, tipo = 'comedor,hospital') => landingFor(sesion(role, tipo), ITEMS)

  it('la terminal de cobro cae en Scanner y la de cocina en Cocina', () => {
    expect(donde('scanner')).toBe('/scanner')
    expect(donde('cocina')).toBe('/cocina')
  })

  it('el ADC aterriza en Scanner y el capturista en Comandas', () => {
    expect(donde('adc')).toBe('/scanner')
    expect(donde('comandas')).toBe('/comandas')
  })

  it('una terminal en una unidad sin su módulo no aterriza en ningún lado', () => {
    expect(donde('scanner', 'hospital')).toBeNull()
    expect(donde('cocina', 'comedor')).toBeNull()
  })
})