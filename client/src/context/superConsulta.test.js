import { describe, it, expect } from 'vitest'
import { canSee, F, esSoloLectura, tieneEmpresasAsignadas } from './permissions'

/* Rol `super_consulta`: lo que se DIBUJA en su menú. Lo que se PUEDE lo decide el
   servidor (server/services/empresasAsignadas.test.js); aquí se fija que las dos
   mitades coincidan con lo pedido: Administración, Reportes y Sistema, sin
   Usuarios y sin el grupo Operaciones. */

const sesion = (client_type, extra = {}) =>
  ({ role: 'super_consulta', client_type, manages_diets: 0, uses_census: 0, ...extra })

const OPERACIONES = [F.DASHBOARD, F.SCANNER, F.COMANDAS, F.CENSO, F.VALES,
                     F.COCINA, F.RECEPCION, F.EXTRAORDINARIOS, F.POS]

describe('menú de super_consulta', () => {
  it.each(['comedor', 'hospital', 'comedor,hospital', 'retail'])(
    'en una unidad %s no ve Operaciones ni Usuarios', (tipo) => {
      for (const f of [...OPERACIONES, F.USUARIOS])
        expect(canSee(sesion(tipo, { uses_census: 1, manages_diets: 1 }), f), `${tipo} · ${f}`).toBe(false)
    })

  it('en comedor ve Clientes, Servicios, Empleados, Consumo, Historial, Reportes, Configuración y Bitácora', () => {
    for (const f of [F.CLIENTES, F.SERVICIOS, F.EMPLEADOS, F.CONSUMO, F.HISTORIAL,
                     F.REPORTES, F.CONFIGURACION, F.BITACORA])
      expect(canSee(sesion('comedor'), f), f).toBe(true)
  })

  it('en hospital ve Historial de Comandas y Dietas (como super_admin: el catálogo global)', () => {
    expect(canSee(sesion('hospital'), F.HISTORIAL_COMANDAS)).toBe(true)
    expect(canSee(sesion('hospital'), F.DIETAS)).toBe(true)
  })

  /* 🔑 El menú sale del tipo de la empresa del TOKEN, pero esta cuenta elige empresa en la pantalla:
     si su token es un comedor y no viera Historial de Comandas, no podría consultar los hospitales
     que sí tiene asignados. Por eso lo ve sin importar el tipo del token. */
  it.each(['comedor', 'hospital', 'comedor,hospital'])(
    'en una unidad %s ve Historial de Comandas: el menú no depende del tipo del token', (tipo) => {
      expect(canSee(sesion(tipo), F.HISTORIAL_COMANDAS)).toBe(true)
    })

  it('en retail NO lo ve (retail queda fuera por ahora: decisión del 5-nov-2026)', () => {
    expect(canSee(sesion('retail'), F.HISTORIAL_COMANDAS)).toBe(false)
  })

  it('sin tipo de unidad ve solo lo transversal (falla cerrado)', () => {
    expect(canSee(sesion(null), F.EMPLEADOS)).toBe(false)
    expect(canSee(sesion(null), F.CLIENTES)).toBe(true)
  })
})

describe('banderas del rol en el cliente', () => {
  it('son las mismas que lee el servidor', () => {
    expect(esSoloLectura('super_consulta')).toBe(true)
    expect(tieneEmpresasAsignadas('super_consulta')).toBe(true)
    expect(esSoloLectura('super_admin')).toBe(false)
    expect(tieneEmpresasAsignadas('super_admin')).toBe(false)
  })
})
