import { describe, it, expect } from 'vitest'
import { landingFor, LANDING } from './landing'
import { F } from './permissions'

/* ─────────────────────────────────────────────────────────────────────────
   PANTALLA DE ATERRIZAJE.

   🚨 De esto depende que los KIOSCOS (cobro y Cocina) puedan apuntar a la RAÍZ
   del dominio en vez de a una ruta fija. Hoy apuntan a `/scanner` y `/cocina`,
   y por eso "no se pueden renombrar las URLs": cambiar una deja esas máquinas
   en 404 y hay que ir físicamente a cada terminal.

   Si aterrizan bien desde la raíz, esa restricción desaparece. Estas pruebas
   son la red: un cambio en LANDING o en canSee que mande a un kiosco a la
   pantalla equivocada NO truena en build — la terminal simplemente amanece en
   otra cosa. Ver CLAUDE.md → Nomenclatura.
───────────────────────────────────────────────────────────────────────── */

// Los mismos elementos que NAV_GROUPS, en su orden real (el orden decide el
// fallback cuando el rol no tiene preferencia).
const ITEMS = [
  { to: '/dashboard', feature: F.DASHBOARD },
  { to: '/scanner',   feature: F.SCANNER },
  { to: '/comandas',  feature: F.COMANDAS },
  { to: '/censo',     feature: F.CENSO },
  { to: '/vales',     feature: F.VALES },
  { to: '/cocina',    feature: F.COCINA },
  { to: '/pos',       feature: F.POS },
  { to: '/clients',   feature: F.CLIENTES },
  { to: '/consumo',   feature: F.CONSUMO },
  { to: '/purchases', feature: F.HISTORIAL },
  { to: '/historial-comandas', feature: F.HISTORIAL_COMANDAS },
  { to: '/reports',   feature: F.REPORTES },
  { to: '/configuracion', feature: F.CONFIGURACION },
  { to: '/users',     feature: F.USUARIOS },
  { to: '/bitacora',  feature: F.BITACORA },
]

const sesion = (role, client_type, extra = {}) => ({ role, client_type, ...extra })
const donde  = (role, tipo, extra) => landingFor(sesion(role, tipo, extra), ITEMS)

describe('kioscos: aterrizaje desde la raíz', () => {
  /* Cada terminal tiene SU rol: `scanner` es el cobro del comedor y `cocina` el
     tablero del hospital. Caen en su pantalla desde la raíz, sin configurar la
     máquina. Hasta oct-2026 un mismo rol hacía las dos cosas según el tipo de
     unidad, y eso no alcanza en una unidad dual. */
  it('el rol scanner cae en Scanner si es comedor', () => {
    expect(donde('scanner', 'comedor')).toBe('/scanner')
  })

  it('el rol cocina cae en Cocina si es hospital', () => {
    expect(donde('cocina', 'hospital')).toBe('/cocina')
  })

  // En una unidad dual conviven las dos terminales: cada una cae en lo suyo.
  it('en una unidad dual cada terminal cae en la suya', () => {
    expect(donde('scanner', 'comedor,hospital')).toBe('/scanner')
    expect(donde('cocina', 'comedor,hospital')).toBe('/cocina')
  })

  /* 🚨 Falla CERRADO: si a la unidad le quitan el módulo de la terminal, no
     cae en la pantalla del otro (cobraría o imprimiría donde no toca): queda
     sin pantallas y la app muestra SinAcceso, que dice qué pasa. */
  it('una terminal en una unidad sin su módulo no tiene dónde aterrizar', () => {
    expect(donde('scanner', 'hospital')).toBeNull()
    expect(donde('cocina', 'comedor')).toBeNull()
  })

  // Sin ninguna pantalla visible devuelve null → la app muestra SinAcceso en
  // vez de redirigir a una ruta que su guard rebota (pantalla en blanco).
  it('scanner en retail no tiene dónde aterrizar', () => {
    expect(donde('scanner', 'retail')).toBeNull()
  })
})

describe('roles operativos', () => {
  // Quien cobra quiere el campo de cobro listo, no un KPI.
  it('el ADC aterriza en Scanner en comedor', () => {
    expect(donde('adc', 'comedor')).toBe('/scanner')
  })

  // En hospital el Scanner no aplica: su trabajo ahí son los vales.
  it('el ADC aterriza en Vales en hospital', () => {
    expect(donde('adc', 'hospital')).toBe('/vales')
  })

  it('el capturista aterriza en Comandas', () => {
    expect(donde('comandas', 'hospital')).toBe('/comandas')
  })

  // En comedor `comandas` no aplica; cae al primer elemento visible.
  it('el capturista en comedor cae en su primera pantalla visible', () => {
    expect(donde('comandas', 'comedor')).toBe('/dashboard')
  })
})

describe('roles sin preferencia', () => {
  it('super_admin cae en el primer elemento del menú', () => {
    expect(donde('super_admin', 'comedor')).toBe('/dashboard')
  })

  it('admin_empresa cae en el primero que sí ve', () => {
    expect(donde('admin_empresa', 'hospital')).toBe('/dashboard')
  })
})

describe('bordes', () => {
  it('sin sesión no hay aterrizaje', () => {
    expect(landingFor(null, ITEMS)).toBeNull()
  })

  it('sin elementos de menú tampoco', () => {
    expect(landingFor(sesion('super_admin', 'comedor'), [])).toBeNull()
  })

  // Un rol retirado del sistema pero vivo en un token viejo.
  it('un rol desconocido no truena', () => {
    expect(donde('rol_retirado', 'comedor')).toBeNull()
  })

  /* Las preferencias apuntan a features del catálogo: un typo aquí mandaría al
     kiosco al fallback sin avisar. */
  it('toda preferencia de LANDING existe en el catálogo', () => {
    const validos = new Set(Object.values(F))
    for (const [rol, prefs] of Object.entries(LANDING))
      for (const f of prefs)
        expect(validos.has(f), `rol "${rol}" apunta a un feature inexistente: "${f}"`).toBe(true)
  })
})
