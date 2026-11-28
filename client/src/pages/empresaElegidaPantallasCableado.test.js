import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/* Lo que las pantallas deciden no se puede probar en `node` (vitest no monta React). Esto guarda
   POR TEXTO lo que, si se pierde, no truena en el build y se ve hasta que una cuenta de empresas
   asignadas consulta una empresa con el nombre de otra.

   La regla: una cuenta de empresas asignadas (super_consulta) trabaja con la empresa que ELIGIÓ.
     · api.js lleva esa empresa a TODO GET (red de seguridad);
     · AppLayout remonta la pantalla al cambiar (reinicia su estado);
     · cada pantalla de abajo ofrece el selector con `puedeElegir` y guarda con `cambiar(...)`. */

const raiz = path.resolve(__dirname, '..')
const leer = (...p) => fs.readFileSync(path.join(raiz, ...p), 'utf8')

// Pantallas de Consulta que ya eligen empresa
const PANTALLAS = [
  'Servicios', 'Dietas', 'Empleados', 'Historial', 'HistorialComandas',
  'Reportes', 'Configuracion', 'Bitacora', 'Consumo',
]

// Pantallas con selector de empresa que NO se tocaron, con su razón
const EXENTAS = {
  'Productos.jsx': 'retail: queda fuera por ahora (decisión del 5-nov-2026)',
  'Corte.jsx': 'retail', 'POS.jsx': 'retail', 'Tickets.jsx': 'retail', 'Ventas.jsx': 'retail', 'Menus.jsx': 'retail / sin rol',
  'Scanner.jsx': 'operación: no es una pantalla de Consulta',
  'Login.jsx': 'previo a la sesión',
  'Usuarios.jsx': 'Consulta no tiene Usuarios',
  'Clientes.jsx': 'ya lista solo las suyas con /clients/mine/all',
}

describe('pantallas con selector de empresa', () => {
  it.each(PANTALLAS)('%s usa useEmpresaDePantalla y guarda la elección con cambiar()', (p) => {
    const f = leer('pages', `${p}.jsx`)
    expect(f).toContain("import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'")
    expect(f).toContain('emp.cambiar(')
  })

  it.each(PANTALLAS)('%s no ofrece «todas» a una cuenta de empresas asignadas', (p) => {
    const f = leer('pages', `${p}.jsx`)
    // Solo los selectores de EMPRESA (otros, como el de servicios, sí admiten «Todos»).
    // Lo que permite limpiarlos solo puede depender de ser administrador.
    const selectores = f.match(/<ClientSearchSelect[\s\S]*?\/>/g) || []
    for (const s of selectores.filter(x => x.includes('allowClear')))
      expect(s, s).toMatch(/allowClear=\{(isSuperAdmin|isAdmin|esAdmin)\}/)
  })

  it('🚨 ninguna otra pantalla con selector de empresa queda sin clasificar (cubierta o exenta con razón)', () => {
    const dir = path.join(raiz, 'pages')
    const conSelector = fs.readdirSync(dir)
      .filter(n => n.endsWith('.jsx'))
      .filter(n => /useClients|ClientSearchSelect/.test(fs.readFileSync(path.join(dir, n), 'utf8')))
    const sinClasificar = conSelector.filter(n => !PANTALLAS.includes(n.replace('.jsx', '')) && !EXENTAS[n])
    expect(sinClasificar, `Clasifícalas en PANTALLAS o EXENTAS (con razón):\n${sinClasificar.join('\n')}`).toEqual([])
  })

  it('las exentas existen (si se borra una, esta lista se limpia)', () => {
    for (const n of Object.keys(EXENTAS)) expect(fs.existsSync(path.join(raiz, 'pages', n)), n).toBe(true)
  })
})

describe('la red de seguridad', () => {
  it('🚨 api.js lleva la empresa elegida a todo GET de una cuenta de empresas asignadas', () => {
    const api = leer('api.js')
    expect(api).toContain('tieneEmpresasAsignadas(session.role)')
    expect(api).toContain('conEmpresaElegida(config, elegida.id)')
  })

  it('api.js descarta una elección que el servidor rechaza (403) en vez de dejar la pantalla muerta', () => {
    const api = leer('api.js')
    expect(api).toContain("'Sin acceso a esta empresa'")
    expect(api).toContain('removeItem(LLAVE_EMPRESA_ELEGIDA)')
  })

  it('AppLayout remonta la pantalla al cambiar de empresa (key por empresa, fija para los demás roles)', () => {
    const l = leer('layout', 'AppLayout.jsx')
    expect(l).toMatch(/<Fragment key=\{empresa\.activo \? empresa\.id : 'fija'\}>/)
  })
})

describe('el panel de gestión masiva', () => {
  it('arranca con la empresa que le pasa la pantalla, no con la del token', () => {
    const f = leer('pages', 'empleados', 'PanelServicios.jsx')
    expect(f).toContain("(clientId || session?.client_id || '')")
  })
})

/* Un rol de SOLO CONSULTA no debe ver controles de escritura: el servidor ya los rechaza (403 en
   `auth`), pero ofrecerlos es un botón que falla. Esto guarda por texto que las cuatro pantallas con
   escritura sigan consultando `emp.soloLectura`. */
describe('solo lectura: no se ofrece lo que escribe', () => {
  const f = (n) => leer('pages', `${n}.jsx`)

  it('el hook expone soloLectura desde la bandera del rol (no desde una lista de nombres)', () => {
    const h = leer('hooks', 'useEmpresaDePantalla.js')
    expect(h).toContain('soloLectura: esSoloLectura(session?.role)')
  })

  it.each(['Servicios', 'Dietas', 'Empleados', 'Configuracion'])('%s consulta emp.soloLectura', (p) => {
    expect(f(p)).toContain('emp.soloLectura')
  })

  it('Servicios deja VER los horarios en solo lectura: «Ver horarios» y el modal sin edición', () => {
    const s = f('Servicios')
    expect(s).toContain("emp.soloLectura ? 'Ver horarios' : 'Editar horarios'")
    expect(s).toContain('soloLectura={emp.soloLectura}')            // el modal recibe el modo
  })

  it('🚨 el modal de solo lectura NO ofrece editar ni guardar, y NO inventa horarios de ejemplo', () => {
    const s = f('Servicios')
    const sec = s.slice(s.indexOf('function ScheduleSection'), s.indexOf('function ScheduleOnlyModal'))
    expect(sec).toContain('soloLectura ? [] : allSevenDays()')      // sin horarios guardados: vacío, no 07:00-22:00
    // y lo dice con su EFECTO (el Scanner no lo cobra), no con un «sin días» que se presta a interpretaciones
    expect(sec).toContain('Sin horarios, el Scanner no puede cobrar este servicio. En hospitales se usa como cargo de las comandas y de la facturación.')
    expect(sec).toContain('!soloLectura && availableDays.length > 0')     // sin «+ Agregar»
    expect(sec).toMatch(/!soloLectura && \(\s*<button onClick=\{saveAll\}/)  // sin «Guardar horarios»
    expect(sec).toContain('disabled={soloLectura}')                 // los campos de hora, apagados
    expect(sec).toMatch(/soloLectura \? <span\/> : \(\s*<button onClick=\{\(\) => removeRow\(idx\)\}/)   // sin ✕
  })

  it('Dietas esconde el alta, Editar y Eliminar, y no deja cambiar el estado', () => {
    const d = f('Dietas')
    expect(d).toContain('{!emp.soloLectura && <form onSubmit={add}')
    expect(d).toContain(': !emp.soloLectura && (')
    expect(d).toContain('disabled={emp.soloLectura}')
  })

  it('Empleados esconde el alta, la carga masiva, la gestión masiva y las acciones por fila', () => {
    const e = f('Empleados')
    expect(e.match(/!emp\.soloLectura/g).length).toBeGreaterThanOrEqual(3)
    expect(e).toContain('</>)}')   // cierre del bloque de carga/gestión masiva
  })

  it('🚨 Configuración apaga los controles con un fieldset disabled, y las pestañas quedan FUERA', () => {
    const c = f('Configuracion')
    const i = c.indexOf('<fieldset disabled={emp.soloLectura}')
    expect(i).toBeGreaterThan(-1)
    expect(c.indexOf('<Pestanas opciones={TABS}')).toBeLessThan(i)        // sin esto no se podría cambiar de pestaña
    expect(c.indexOf("{tabActiva === 'cobro' &&")).toBeGreaterThan(i)
    expect(c.indexOf("{tabActiva === 'facturacion' &&")).toBeLessThan(c.indexOf('</fieldset>'))
  })
})
