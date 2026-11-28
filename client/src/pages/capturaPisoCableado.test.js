import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   CAPTURA POR PISO — el cableado de las pantallas.

   vitest corre en `node` y no monta React, así que lo que la pantalla DECIDE
   (cuándo se usa el formulario de piso, que un doble clic no duplique, que
   Enter no registre solo) se guarda leyendo el texto de los archivos, igual
   que `sesionAntesDeSubir.test.js`. La lógica pura está en
   `utils/capturaPiso.test.js`; aquí solo lo que no se puede probar de otro modo.
   Un cambio a propósito se actualiza aquí.
───────────────────────────────────────────────────────────────────────── */

const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const comandas = leer('./Comandas.jsx')
const cocina   = leer('./Cocina.jsx')
const campos   = leer('../components/CamposPiso.jsx')

describe('Comandas.jsx — cuándo se captura por piso', () => {
  it('solo en formato simple y sin censo (Demo Company C no cambia)', () => {
    expect(comandas).toContain('const pisoMode = !detailed && !usesCensus')
  })

  it('el formulario elige el envío según el modo', () => {
    expect(comandas).toContain('onSubmit={pisoMode ? submitPiso : submit}')
  })

  it('manda UNA petición a /comandas/floor', () => {
    expect(comandas).toContain("api.post('/comandas/floor'")
  })

  it('con auto_meal no manda servicio ni fecha (los deriva el reloj del servidor)', () => {
    expect(comandas).toContain('...(autoMeal ? {} : { meal, service_date: selDate })')
  })

  it('valida antes de enviar, con la misma función que el resto', () => {
    expect(comandas).toContain('validarRegistro(piso)')
  })
})

describe('Comandas.jsx — que no se duplique', () => {
  it('un doble clic no envía dos veces (guardia síncrona, el estado llega tarde)', () => {
    expect(comandas).toContain('if (enviandoPiso.current) return')
    expect(comandas).toContain('enviandoPiso.current = true')
    expect(comandas).toContain('enviandoPiso.current = false')
  })

  it('la guardia se suelta SIEMPRE (finally), también si el servidor falla', () => {
    const fin = comandas.slice(comandas.indexOf('const submitPiso'))
    const bloque = fin.slice(0, fin.indexOf('// Resumen del día por servicio'))
    expect(bloque).toMatch(/finally \{\s*enviandoPiso\.current = false/)
  })

  it('el botón no se puede pulsar sin dietas ni mientras guarda', () => {
    expect(comandas).toContain('disabled={saving || (pisoMode && piso.lines.length === 0)}')
  })

  it('al terminar bien se vacían piso y líneas, y se conserva el servicio', () => {
    expect(comandas).toContain('setPiso(REGISTRO_VACIO)')
  })

  it('si el guardado falla se recarga la lista: se ve lo que SÍ entró', () => {
    expect(comandas).toMatch(/Error al registrar' \}\)\s*loadToday\(\)/)
  })
})

describe('las tarjetas ocupan todo el alto y no crecen', () => {
  it('con piso, la rejilla tiene el alto MEDIDO de lo que queda de la ventana', () => {
    expect(comandas).toContain('ref={rejillaRef}')
    expect(comandas).toContain('style={pisoMode && altoRejilla ? { height: altoRejilla } : undefined}')
    expect(comandas).toContain('calcularAlto(window.innerHeight, el.getBoundingClientRect().top + window.scrollY)')
  })

  it('se vuelve a medir al cambiar la ventana y lo que hay encima de la rejilla', () => {
    expect(comandas).toContain("window.addEventListener('resize', medir)")
    expect(comandas).toContain("window.removeEventListener('resize', medir)")
    expect(comandas).toContain('[pisoMode, usesCensus, showCfg, !!configError]')
  })

  it('no vuelve la estimación con calc(100vh − N rem), que dejaba scroll de página', () => {
    expect(comandas).not.toContain('calc(100vh')
  })

  it('solo de lg para arriba; en pantallas chicas todo fluye', () => {
    expect(comandas).toContain('window.innerWidth < 1024')
  })

  it('el formulario llena ese alto y estira la fila de la lista de dietas', () => {
    expect(comandas).toContain('lg:h-full lg:min-h-0 lg:grid-rows-[auto_auto_auto_minmax(0,1fr)_auto]')
  })

  it('el panel de hoy llena el alto y su lista se desplaza por dentro', () => {
    expect(comandas).toContain("pisoMode ? 'lg:h-full lg:min-h-0 flex flex-col' : ''")
    expect(comandas).toContain("pisoMode ? 'flex-1 min-h-0 max-h-[34rem] lg:max-h-none'")
  })

  it('la lista de dietas del formulario también se desplaza por dentro', () => {
    expect(campos).toContain('flex-1 min-h-0 max-h-96 lg:max-h-none overflow-auto space-y-2')
    expect(campos).not.toContain('flex flex-col gap-2 max-h-96')
  })

  it('el formato detallado (Demo Company C) conserva su alto automático', () => {
    expect(comandas).toContain(": 'h-fit'}`}>")
  })
})

describe('el botón Agregar y el aviso de error', () => {
  it('Agregar solo se habilita con piso válido y dieta elegida', () => {
    expect(campos).toContain('const listo = puedeAgregar(value.floor, dietaId)')
    expect(campos).toContain('disabled={disabled || !listo}')
  })

  it('Enter en Cantidad tampoco agrega sin piso y dieta', () => {
    expect(campos).toContain('if (!listo) return')
  })

  it('cualquier cambio al registro quita el aviso anterior', () => {
    expect(comandas).toContain('onChange={(next) => { setPiso(next); setMsg(null) }}')
  })
})

describe('CamposPiso.jsx — Enter no registra la comanda', () => {
  it('los campos de texto interceptan Enter (si no, el form se envía solo)', () => {
    expect(campos).toContain("if (e.key === 'Enter') { e.preventDefault(); fn?.() }")
    // piso, cantidad y comentario de cada línea
    expect((campos.match(/onKeyDown=\{alEnter\(/g) || []).length).toBe(3)
  })

  it('los botones de la lista no envían el formulario (type="button")', () => {
    expect((campos.match(/<button type="button"/g) || []).length).toBe(2)   // Agregar y Quitar
    expect(campos).not.toContain('type="submit"')
  })

  it('el campo piso solo deja teclear lo permitido', () => {
    expect(campos).toContain('limpiarPiso(e.target.value)')
  })
})

describe('Cocina.jsx — comentario de la tarjeta', () => {
  const inicio = cocina.indexOf('<div className="mt-2 text-xs')
  const bloque = cocina.slice(inicio, inicio + 220)   // solo el recuadro, sin el comentario del código

  it('dice COMENTARIO: en negrita, con la letra negra', () => {
    expect(bloque).toContain('<span className="font-bold">COMENTARIO:</span> {c.comments}')
    expect(bloque).toContain('text-black')
  })

  it('sin emoji ni fondo de color (el 📝 parecía un botón de editar)', () => {
    expect(bloque).not.toContain('📝')
    expect(bloque).not.toMatch(/bg-amber|border-amber|text-amber/)
  })
})

describe('Cocina.jsx — orden por piso', () => {
  it('la lista y las etiquetas seleccionadas salen por piso', () => {
    expect(cocina).toContain('const visible = ordenarComandas(')
    expect(cocina).toContain('const chosen = ordenarComandas(')
  })
})

describe('Comandas.jsx — panel de hoy', () => {
  it('agrupa por piso y deja el resto como fila individual', () => {
    // Los vales de FORÁNEOS salen del agrupado por piso: van aparte, una tarjeta por vale.
    expect(comandas).toContain('const gruposPiso = agruparPorPiso(today.filter(c => !esForanea(c) && !esDePacienteVale(c)))')
    expect(comandas).toContain("g.tipo === 'piso'")
  })

  it('🚨 los foráneos van en UNA sola tarjeta «Personal Foráneos» (total de todos los vales) con cada vale dentro', () => {
    expect(comandas).toContain('const foraneos   = agruparForaneosDelDia(today)')
    expect(comandas).toContain('foraneos.vales.map(v => (')
    expect(comandas).toContain('Vales Personal Foráneos')
    // Los vales de PACIENTES van en su propia tarjeta y NO se mezclan con las de piso de comanda normal
    expect(comandas).toContain('const valesPac   = agruparValesPacientes(today)')
    expect(comandas).toContain('!esForanea(c) && !esDePacienteVale(c)')
    expect(comandas).toContain('Vales Pacientes')
    expect(comandas).toContain('{v.nota && (')   // la nota del vale, como en «Vales del día»
  })

  // 🚨 Con `flex flex-col` y altura máxima, las tarjetas se encogían en vez de hacer scroll:
  // al desplegar un piso los demás quedaban aplastados (visto en pantalla, 13-oct).
  it('el contenedor con scroll NO es flex: las tarjetas no se encogen', () => {
    expect(comandas).toContain('overflow-auto space-y-2')
    expect(comandas).not.toContain('overflow-auto flex flex-col')
  })

  it('el comentario del panel no lleva el emoji de nota (parecía un botón de editar)', () => {
    const panel = comandas.slice(comandas.indexOf('const gruposPiso'))
    expect(panel).not.toContain('📝')
  })

  it('el formato por piso reemplaza el título y los contadores por una barra compacta', () => {
    expect(comandas).toContain('Comandas del Día')
    expect(comandas).toContain('{today.length} Total')
    // el formato detallado (Demo Company C) conserva su encabezado y sus contadores de siempre
    expect(comandas).toContain('Comandas de {dateLabel(selDate)}')
    expect(comandas).toContain('{pisoMode ? (')
  })

  it('las dietas del piso van en dos columnas (dieta en negrita y comentario), sin etiquetas', () => {
    expect(comandas).toContain('grid-cols-[minmax(7rem,38%)_minmax(0,1fr)]')
    const piso = comandas.slice(comandas.indexOf('gruposPiso.map'), comandas.indexOf('((c) => ('))
    expect(piso).not.toContain('NOTA')
  })

  it('el panel se desplaza sin mostrar la barra de desplazamiento', () => {
    expect(comandas).toContain('overflow-auto space-y-2 [scrollbar-width:none]')
    expect(comandas).toContain('[&::-webkit-scrollbar]:hidden')
  })

  it('el conteo del piso es solo el número (sin ícono de turno)', () => {
    expect(comandas).toContain('text-blue-900 shrink-0">{g.comandas.length}</span>')
  })

  it('una línea vertical separa la dieta de su comentario, continua entre filas', () => {
    expect(comandas).toContain('py-2 pr-3 border-r border-gray-200')
    // el espacio vertical está en las celdas: con `py` en la fila la línea se cortaría
    expect(comandas).not.toMatch(/grid-cols-\[minmax\(7rem,38%\)_minmax\(0,1fr\)\][^"]*\bpy-2\b/)
  })

  it('una línea tenue separa una dieta de la siguiente', () => {
    expect(comandas).toContain('border-t border-gray-100 first:border-t-0')
  })

  it('cada piso se contrae y se despliega al hacer clic en su encabezado', () => {
    expect(comandas).toContain('alternarLlave(s, g.llave)')
    expect(comandas).toContain('aria-expanded={!cerrados.has(g.llave)}')
    // el contenido solo se dibuja si el piso NO está contraído
    expect(comandas).toContain('{!cerrados.has(g.llave) && (')
  })

  it('con varios pisos hay "Desplegar todos" y "Contraer todos"', () => {
    expect(comandas).toContain('setCerrados(new Set())')
    // Contrae los pisos Y la tarjeta de foráneos
    expect(comandas).toContain('setCerrados(new Set(llavesContraibles))')
  })
})
