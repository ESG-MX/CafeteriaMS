import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   Configuración → Facturación — el cableado de la pantalla.

   vitest corre en `node` y no monta React, así que lo que la pantalla DECIDE se
   guarda leyendo su texto (igual que `capturaPisoCableado.test.js`). La regla de
   qué se muestra está en `utils/facturacion.test.js`.
───────────────────────────────────────────────────────────────────────── */

const fuente = readFileSync(new URL('./Configuracion.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const inicio = fuente.indexOf('function CargoAutomatico')
const cargo = fuente.slice(inicio, fuente.indexOf('function HorariosDeUnidad'))

describe('Facturación — vista reducida en formato simple', () => {
  it('la vista la decide la regla probada, con la unidad', () => {
    expect(cargo).toContain('const reducida = esVistaReducida(unidad)')
  })

  it('las opciones de Demo Company C solo salen en formato detallado o al desplegarlas', () => {
    expect(cargo).toContain('{(!reducida || mostrarAvanzadas) && (')
  })

  it('el botón «Opciones avanzadas» solo existe en la vista reducida y es accesible', () => {
    expect(cargo).toContain('{reducida && (')
    expect(cargo).toContain('aria-expanded={mostrarAvanzadas}')
    expect(cargo).toContain('Opciones avanzadas')
  })

  it('nacen plegadas, y cambiar de unidad las vuelve a plegar', () => {
    expect(cargo).toContain('useState(false)')
    expect(cargo).toContain('setMostrarAvanzadas(false)')
  })

  it('los cuatro bloques de Demo Company C siguen en la pantalla (se pliegan, no se quitan)', () => {
    for (const texto of ['Servicio de las colaciones', 'Áreas que siempre van dobles',
                         'Servicios adicionales por cantidad', 'Qué cobra cada porción doble'])
      expect(cargo, texto).toContain(texto)
  })

  it('avisa si algo plegado ya tiene valores (no debe cobrar sin verse)', () => {
    expect(cargo).toContain('avanzadasConValores && !mostrarAvanzadas')
    expect(cargo).toContain('con valores configurados')
  })
})

describe('Facturación — lo plegado conserva su valor', () => {
  it('al guardar se manda la configuración COMPLETA, también lo que no se ve', () => {
    expect(cargo).toContain('billing: cfg, week_mode: cfg.week_mode, report_brand: cfg.report_brand')
    for (const campo of ['charge_colacion_service', 'charge_double_areas', 'charge_bulk_map', 'charge_extras_map'])
      expect(cargo, campo).toContain(`${campo}:`)
  })
})

describe('Facturación — textos y aviso', () => {
  it('el texto del cargo sale de la función probada (el de piso ya no habla del censo)', () => {
    expect(cargo).toContain('{textoCargoAutomatico(reducida)}')
    expect(cargo).not.toContain('Al confirmar la revisión del censo')
  })

  it('«doble charola ×2» solo en el formato detallado', () => {
    expect(cargo).toContain('{!reducida && (')
    expect(cargo).toContain('doble charola')
  })

  it('🚨 aviso visible si el cargo está encendido y falta el servicio base', () => {
    expect(cargo).toContain('const sinServicioBase = faltaServicioBase(cfg)')
    expect(cargo).toContain('{sinServicioBase && (')
    expect(cargo).toContain('Sin servicio base no se cobra nada')
  })

  it('🚨 las listas ofrecen SOLO lo que existe hoy: un servicio viejo no aparece como opción', () => {
    expect(cargo).not.toContain('opcionesPara')
    expect(cargo).not.toContain('ya no existe en el catálogo</option>')
    // las cuatro listas salen del catálogo vigente
    expect((cargo.match(/\{opciones\}/g) || []).length).toBe(4)
  })

  it('lo guardado que ya no existe se quita AL CARGAR, con la misma regla probada', () => {
    expect(cargo).toContain('limpiarHuerfanos({')
    expect(cargo).toContain('}, activos)')
    expect(cargo).toContain('setCfg(limpio)')
    expect(cargo).toContain('setQuitados(q)')
  })

  it('🚨 un servicio base viejo que se quitó queda como «ninguno» y sale el aviso de siempre', () => {
    expect(cargo).toContain('{sinServicioBase && (')
    expect(cargo).toContain('Sin servicio base no se cobra nada')
    // sin un segundo aviso sobre el nombre viejo
    expect(cargo).not.toContain('ya no existe en el catálogo de esta')
    expect(cargo).not.toContain('quitados.base')
  })

  it('lo quitado de las opciones avanzadas sí se avisa, y se aplica al guardar', () => {
    expect(cargo).toContain('quitados.otros.length > 0')
    expect(cargo).toContain('Se aplica al guardar.')
  })

  it('la identidad de reportes y las semanas siguen siempre visibles', () => {
    expect(cargo).toContain('Identidad de sus reportes')
    expect(cargo).toContain('Semanas del reporte de conciliación')
  })
})
