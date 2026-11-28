import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { F, can, canSee } from './permissions'

/* ─────────────────────────────────────────────────────────────────────────
   MATRIZ DE PERMISOS — congelada.

   Estas pruebas existen porque un error en can()/canSee() NO truena en build:
   la pantalla simplemente desaparece para un rol y nadie se entera hasta que
   el cliente llama. Aquí queda escrito quién ve qué; si alguien cambia los
   permisos, la prueba dice exactamente qué rol ganó o perdió acceso.

   Al cambiar permisos A PROPÓSITO: actualiza la tabla y revisa el diff.
───────────────────────────────────────────────────────────────────────── */

const sesion = (role, client_type, extra = {}) => ({ role, client_type, ...extra })
const ve = (s) => Object.values(F).filter(f => canSee(s, f)).sort()

describe('matriz rol × tipo de unidad', () => {
  const CASOS = [
    // [rol, tipo de unidad, sesión extra, features visibles esperadas]
    ['super_admin', 'comedor', {}, [
      'dashboard', 'scanner', 'clientes', 'servicios', 'dietas', 'empleados',
      'consumo', 'historial', 'reportes', 'configuracion', 'usuarios', 'bitacora',
    ]],
    ['super_admin', 'hospital', {}, [
      'dashboard', 'comandas', 'vales', 'cocina', 'clientes', 'servicios', 'dietas', 'empleados',
      'consumo', 'historial', 'historial-comandas', 'recepcion', 'extraordinarios',
      'reportes', 'configuracion', 'usuarios', 'bitacora',
    ]],
    ['super_admin', 'retail', {}, [
      'dashboard', 'pos', 'clientes', 'productos', 'empleados', 'consumo',
      'historial', 'reportes', 'ventas', 'tickets', 'corte', 'configuracion',
      'usuarios', 'bitacora',
    ]],

    // El gestor de comedor lleva empleados y servicios.
    ['admin_empresa', 'comedor', {}, ['dashboard', 'servicios', 'empleados', 'consumo', 'bitacora']],
    // En hospital NO ve empleados, servicios ni consumo (no hay plantilla que
    // cobre, el catálogo de facturación lo lleva el operador y Consumo lee `purchases`,
    // que en un hospital está siempre vacío); su trabajo son las comandas.
    ['admin_empresa', 'hospital', {}, ['dashboard', 'comandas', 'historial-comandas', 'extraordinarios', 'bitacora']],
    // Cliente particular (Demo Company C): además administra su catálogo de dietas.
    ['admin_empresa', 'hospital', { manages_diets: 1 }, ['dashboard', 'comandas', 'historial-comandas', 'extraordinarios', 'dietas', 'bitacora']],
    // Con censo encendido aparece el padrón de pacientes. Sin la bandera NO —
    // por eso los casos de arriba no cambiaron al agregar el feature.
    ['admin_empresa', 'hospital', { uses_census: 1 }, ['dashboard', 'comandas', 'historial-comandas', 'extraordinarios', 'censo', 'bitacora']],
    // ⚠️ DECISIÓN ABIERTA (backlog): el gestor de una tiendita ve su tablero de
    // ventas pero NO tiene POS, Productos, Ventas, Tickets ni Corte — hoy solo
    // super_admin opera una tiendita. Si se define un rol operativo de retail
    // (¿`cajero`?), este caso cambia.
    ['admin_empresa', 'retail', {}, ['dashboard', 'empleados', 'consumo', 'bitacora']],

    ['comandas', 'hospital', {}, ['dashboard', 'comandas', 'historial-comandas']],
    ['comandas', 'hospital', { uses_census: 1 }, ['dashboard', 'comandas', 'historial-comandas', 'censo']],
    ['comandas', 'comedor', {}, ['dashboard']],

    ['scanner', 'comedor', {}, ['scanner']],   // terminal de cobro
    ['scanner', 'hospital', {}, []],           // el cobro es de comedor: en hospital no ve nada
    ['cocina', 'hospital', {}, ['cocina']],    // la terminal de cocina del hospital
    ['cocina', 'comedor', {}, []],             // la cocina es de hospital: en comedor no ve nada
    ['cocina', 'retail', {}, []],
    ['scanner', 'retail', {}, []],             // sin accesos → pages/SinAcceso.jsx

    ['adc', 'comedor', {}, ['dashboard', 'scanner', 'historial', 'reportes', 'configuracion']],
    // En hospital pierde el Scanner y gana los VALES: la comida extraordinaria
    // autorizada por escrito, que el capturista ya no puede registrar.
    // 'cocina' solo le aparece en hospital: en comedor canSee la esconde. Y
    // PIERDE 'historial' (compras de comedor): ahí su historial es el de comandas.
    ['adc', 'hospital', {}, ['dashboard', 'cocina', 'vales', 'historial-comandas', 'recepcion', 'reportes', 'configuracion']],
  ]

  for (const [role, tipo, extra, esperado] of CASOS) {
    const etiqueta = `${role} · ${tipo}`
      + (extra.manages_diets ? ' · manages_diets=1' : '')
      + (extra.uses_census   ? ' · uses_census=1'   : '')
    it(etiqueta, () => {
      expect(ve(sesion(role, tipo, extra))).toEqual([...esperado].sort())
    })
  }
})

describe('reglas críticas (las que más caro salen si se rompen)', () => {
  it('sin sesión no se ve nada', () => {
    expect(can(null, F.HISTORIAL)).toBe(false)
    expect(canSee(undefined, F.DASHBOARD)).toBe(false)
  })

  it('un admin_empresa NUNCA ve pantallas de otra empresa ni de sistema', () => {
    for (const tipo of ['comedor', 'hospital', 'retail']) {
      const s = sesion('admin_empresa', tipo, { manages_diets: 1 })
      expect(canSee(s, F.CLIENTES)).toBe(false)
      expect(canSee(s, F.USUARIOS)).toBe(false)
      expect(canSee(s, F.CONFIGURACION)).toBe(false)
      expect(canSee(s, F.REPORTES)).toBe(false)
    }
  })

  it('manages_diets solo aplica en hospital, no en comedor ni retail', () => {
    expect(canSee(sesion('admin_empresa', 'comedor', { manages_diets: 1 }), F.DIETAS)).toBe(false)
    expect(canSee(sesion('admin_empresa', 'retail', { manages_diets: 1 }), F.DIETAS)).toBe(false)
    expect(canSee(sesion('admin_empresa', 'hospital', { manages_diets: 1 }), F.DIETAS)).toBe(true)
  })

  it('sin la bandera manages_diets se falla del lado seguro (sesión vieja)', () => {
    // Una sesión emitida antes de existir la bandera no trae el campo.
    expect(canSee(sesion('admin_empresa', 'hospital'), F.DIETAS)).toBe(false)
  })

  it('el hospital no usa Scanner y el comedor no usa Comandas', () => {
    expect(canSee(sesion('scanner', 'hospital'), F.SCANNER)).toBe(false)
    expect(canSee(sesion('comandas', 'comedor'), F.COMANDAS)).toBe(false)
  })

  it('las pantallas de retail solo existen en unidades retail', () => {
    for (const f of [F.POS, F.PRODUCTOS, F.VENTAS, F.TICKETS, F.CORTE]) {
      expect(canSee(sesion('super_admin', 'retail'), f)).toBe(true)
      expect(canSee(sesion('super_admin', 'comedor'), f)).toBe(false)
      expect(canSee(sesion('super_admin', 'hospital'), f)).toBe(false)
    }
  })

  /* El historial de comandas es CONSULTA de meses de datos. Cocina corre en un
     kiosco con contraseña compartida: se le dejó fuera a propósito, igual que
     el historial de comedor. Si alguien se lo concede, que sea una decisión. */
  it('la terminal de Cocina NO alcanza el historial de comandas', () => {
    expect(canSee(sesion('cocina', 'hospital'), F.HISTORIAL_COMANDAS)).toBe(false)
  })

  /* Consumo lee `purchases` (cobros de comedor). Un hospital no escribe ahí, así
     que la pantalla sale en blanco — no por falta de datos, sino porque no
     aplica. Su equivalente real es el Historial de Comandas. */
  it('en hospital se ocultan las pantallas que leen `purchases`', () => {
    // Demo Company C conserva cobros de cuando se operaba como comedor: si Historial
    // sigue visible, el ADC ve filas viejas y las lee como operación vigente.
    expect(canSee(sesion('admin_empresa', 'hospital'), F.CONSUMO)).toBe(false)
    expect(canSee(sesion('adc', 'hospital'), F.HISTORIAL)).toBe(false)
    // En comedor siguen siendo su pantalla principal.
    expect(canSee(sesion('admin_empresa', 'comedor'), F.CONSUMO)).toBe(true)
    expect(canSee(sesion('adc', 'comedor'), F.HISTORIAL)).toBe(true)
    // super_admin las conserva: opera unidades de los tres tipos.
    expect(canSee(sesion('super_admin', 'hospital'), F.CONSUMO)).toBe(true)
    expect(canSee(sesion('super_admin', 'hospital'), F.HISTORIAL)).toBe(true)
  })

  it('el historial de comandas solo existe en hospital', () => {
    for (const rol of ['super_admin', 'adc']) {
      expect(canSee(sesion(rol, 'hospital'), F.HISTORIAL_COMANDAS)).toBe(true)
      expect(canSee(sesion(rol, 'comedor'),  F.HISTORIAL_COMANDAS)).toBe(false)
      expect(canSee(sesion(rol, 'retail'),   F.HISTORIAL_COMANDAS)).toBe(false)
    }
  })

  it('/menus no lo ve NADIE (vive en Pick & Go)', () => {
    for (const role of ['super_admin', 'admin_empresa', 'scanner', 'cocina', 'comandas', 'adc'])
      for (const tipo of ['comedor', 'hospital', 'retail'])
        expect(canSee(sesion(role, tipo), F.MENUS)).toBe(false)
  })
})

describe('red de seguridad: feature fuera del catálogo', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it('un typo en el string devuelve false Y avisa en consola', () => {
    const s = sesion('super_admin', 'comedor')
    expect(can(s, 'histrial')).toBe(false)
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('una constante inexistente (undefined) también avisa', () => {
    expect(can(sesion('super_admin', 'comedor'), F.NO_EXISTE)).toBe(false)
    expect(console.error).toHaveBeenCalledOnce()
  })
})
