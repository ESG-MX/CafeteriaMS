import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   NINGÚN PRECIO NUEVO SIN CLASIFICAR.

   En una unidad dual simple (comedor + hospital, formato simple) solo
   super_admin, admin_empresa y adc ven el precio de la comida en pantalla, y el
   ticket no lo lleva nadie (utils/precios.js). Pero la regla vive en cada
   pantalla: si mañana alguien agrega una pantalla o un campo que pinte un
   precio, aparece en la dual simple y NO truena ni el build ni ninguna prueba.
   Es el mismo tipo de error que sqlDates.test.js y tiposSueltos.test.js
   persiguen: el helper no obliga a nadie, así que la red es esta prueba.

   Todo archivo de client/src que mencione un campo de precio TIENE que estar en
   una de estas listas, con su razón. Un archivo nuevo con precio falla hasta que
   alguien decida a cuál pertenece. La lista solo puede ENCOGER: si un archivo ya
   no menciona precios, la prueba falla hasta quitarlo (no se queda mintiendo).

   ⚠️ Solo atrapa los NOMBRES de campo (`service_price`, `price`, `unit_price`,
   `money(`): un precio calculado con otro nombre no lo ve.
───────────────────────────────────────────────────────────────────────── */

const SRC = join(import.meta.dirname, '..')

const CAMPOS_DE_PRECIO = /\bservice_price\b|\.price\b|\bprice\b|\bunit_price\b|\bmoney\(/

const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

// 1. PASAN POR LA REGLA: deciden con `utils/precios.js`. Más abajo se comprueba que la usen.
const PASAN_POR_LA_REGLA = {
  'pages/Cocina.jsx':                   'cargos y total de la comanda: `muestraPrecio` (rol + unidad)',
  'pages/scanner/ResultadoCobro.jsx':   'precio grande de la tarjeta de cobro: `muestraPrecio` (rol + unidad)',
  'pages/scanner/TicketTermico.jsx':    'ticket en pantalla (imprimible): `muestraPrecioEnTicket`, no lo ve nadie en dual simple',
}

// 2. SOLO LOS VEN ROLES QUE DEBEN VERLOS (super_admin, admin_empresa, adc): nada que ocultar.
const SOLO_ROLES_CON_PRECIO = {
  'pages/Consumo.jsx':             'Consumo: super_admin y admin_empresa',
  'pages/Historial.jsx':           'Historial de cobros: super_admin y adc',
  'pages/dashboards/Comedor.jsx':  'Dashboard de comedor: super_admin, admin_empresa y adc (`comandas` en una dual solo ve el de hospital: context/tableros.js)',
  'pages/Servicios.jsx':           'Servicios: el precio lo ve solo super_admin; el gestor solo edita horarios',
  'pages/Configuracion.jsx':       'Configuración → Facturación: super_admin y adc',
}

// 3. RETAIL: la unidad retail va siempre sola, no existe en una dual.
const SOLO_RETAIL = {
  'pages/POS.jsx':       'punto de venta',
  'pages/Productos.jsx': 'catálogo de la tiendita',
  'pages/Ventas.jsx':    'reporte de ventas',
  'pages/Tickets.jsx':   'tickets de la tiendita',
  'pages/Corte.jsx':     'corte de turno',
  'pages/Menus.jsx':     'menús de Pick & Go (ningún rol tiene este feature)',
}

// 4. FONTANERÍA: mueve el dato, no lo dibuja (o ya lleva su propia regla).
const FONTANERIA = {
  'hooks/useCobroLocal.js':       'cobro sin red: decide con el precio de la copia local, no lo dibuja',
  'hooks/useImpresionTicket.js':  'arma el ticket IMPRESO con `ocultarPrecio` (ocultaPrecioDeTicket)',
  'utils/ticketBuilders.js':      'HTML del ticket: `ocultarPrecio` en el de comedor; el otro es el de retail',
  'utils/copiaLocal.js':          'copia local del kiosco: lleva el precio a propósito (decisión: solo se oculta lo VISUAL)',
  'utils/clavesRecientes.js':     'claves ya cobradas, guarda el resultado del cobro',
  'utils/unidad.js':              'normaliza la fila de la unidad (price de los servicios), no dibuja',
}

const CLASIFICADOS = {
  ...PASAN_POR_LA_REGLA, ...SOLO_ROLES_CON_PRECIO, ...SOLO_RETAIL, ...FONTANERIA,
}

function archivos(dir, salida = []) {
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) { archivos(ruta, salida); continue }
    if (!/\.(js|jsx)$/.test(nombre) || /\.test\.js$/.test(nombre)) continue
    salida.push(relative(SRC, ruta).split(sep).join('/'))
  }
  return salida
}

const leer = (rel) => sinComentarios(readFileSync(join(SRC, rel), 'utf8'))
const conPrecio = archivos(SRC).filter(f => CAMPOS_DE_PRECIO.test(leer(f)))

describe('precios: ningún archivo nuevo sin clasificar', () => {
  it('🚨 todo archivo que mencione un precio está en una lista, con su razón', () => {
    const sueltos = conPrecio.filter(f => !CLASIFICADOS[f])
    expect(sueltos,
      `Estos archivos pintan o mueven un precio y nadie decidió si se ve en la dual simple. ` +
      `Clasifícalos en pages/preciosCableado.test.js: ${sueltos.join(', ')}`).toEqual([])
  })

  it('la lista no miente: cada archivo clasificado existe y sigue mencionando un precio', () => {
    const obsoletos = Object.keys(CLASIFICADOS).filter(f => !conPrecio.includes(f))
    expect(obsoletos, `Ya no mencionan precio (quítalos de la lista): ${obsoletos.join(', ')}`).toEqual([])
  })

  it('un archivo está en UNA sola lista', () => {
    const todas = [PASAN_POR_LA_REGLA, SOLO_ROLES_CON_PRECIO, SOLO_RETAIL, FONTANERIA]
    for (const f of Object.keys(CLASIFICADOS))
      expect(todas.filter(l => f in l).length, f).toBe(1)
  })
})

describe('precios: los tres archivos que dibujan precio usan la regla', () => {
  const cocina    = leer('pages/Cocina.jsx')
  const resultado = leer('pages/scanner/ResultadoCobro.jsx')
  const ticket    = leer('pages/scanner/TicketTermico.jsx')
  const scanner   = leer('pages/Scanner.jsx')

  it('Cocina decide con muestraPrecio y oculta total, precio del cargo y precio del selector', () => {
    expect(cocina).toContain("from '../utils/precios'")
    expect(cocina).toContain('muestraPrecio({ rol: session?.role, ocultaPrecio: ocultaPrecioDeUnidad(unidad) })')
    expect(cocina).toContain('{verPrecio && (c.charges?.length > 0) && (')
    expect(cocina).toContain('{verPrecio && <span')
    expect(cocina).toContain('{verPrecio ? `${s.name}')
  })

  it('la tarjeta del Scanner solo pinta el precio dentro de `muestraPrecio &&`', () => {
    expect(resultado.indexOf('{muestraPrecio &&')).toBeGreaterThan(-1)
    expect(resultado.indexOf('{muestraPrecio &&')).toBeLessThan(resultado.indexOf('result.price'))
  })

  it('el ticket en pantalla solo pinta el precio dentro de `muestraPrecio &&`', () => {
    expect(ticket.indexOf('{muestraPrecio &&')).toBeGreaterThan(-1)
    expect(ticket.indexOf('{muestraPrecio &&')).toBeLessThan(ticket.indexOf('result.price'))
  })

  it('🚨 el Scanner pasa cada regla a su componente: la tarjeta por ROL, el ticket para NADIE', () => {
    expect(scanner).toContain('muestraPrecio={muestraPrecio({ rol: session?.role, ocultaPrecio })}')
    expect(scanner).toContain('muestraPrecio={muestraPrecioEnTicket(ocultaPrecio)}')
  })
})
