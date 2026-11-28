import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   NINGUNA COMPARACIÓN SUELTA CON UN TIPO DE UNIDAD.

   `clients.type` es un CONJUNTO de módulos ('comedor,hospital'). Una
   comparación como `type === 'hospital'` es falsa para una unidad dual, y NO
   truena: la pantalla o el servicio simplemente dejan de existir para ella. Es
   el mismo tipo de error que sqlDates.test.js persigue con el CAST de fechas:
   el helper no obliga a nadie, así que la red es esta prueba.

   La respuesta correcta es tiene(tipo, M.HOSPITAL) / ofrece(tipo, feature)
   (shared/modulos.json), o preguntar por la PANTALLA, no por el tipo.

   Dos listas, y las dos se vigilan:
   · PERMITIDO   — el literal NO es un tipo de unidad (con la razón escrita).
   · PENDIENTE   — falta migrar. La lista solo puede ENCOGER: si un archivo ya
                   no tiene la comparación, esta prueba falla hasta que se
                   quite de aquí, así que no se queda mintiendo.
───────────────────────────────────────────────────────────────────────── */

const RAIZ = join(import.meta.dirname, '..', '..')

const PERMITIDO = {
  'client/src/pages/Reportes.jsx': {
    n: 5,
    razon: "'hospital' es el nombre del FORMATO de reporte (Cierre de Comandas) y 'comedor'/'hospital' son ids de PESTAÑA de la pantalla, no un tipo de unidad: líneas del botón de descarga y de las pestañas",
  },
}

// Vacía desde la Fase 4 (pantallas del cliente). Se conserva para que la próxima
// migración de este tipo tenga dónde declararse en vez de tumbar la prueba.
const PENDIENTE = {}

// Cuenta esperada por archivo = lo permitido + lo pendiente.
const ESPERADO = {}
for (const [f, d] of Object.entries(PERMITIDO)) ESPERADO[f] = (ESPERADO[f] || 0) + d.n
for (const [f, d] of Object.entries(PENDIENTE)) ESPERADO[f] = (ESPERADO[f] || 0) + d.n

// Quita los comentarios (dejando los saltos de línea) para no leer los ejemplos.
const sinComentarios = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

const COMPARACION = new RegExp(
  "(?:===?|!==?)\\s*['\"](?:hospital|comedor|retail)['\"]" +
  "|['\"](?:hospital|comedor|retail)['\"]\\s*(?:===?|!==?)", 'g')

function archivos(dir, acc = []) {
  for (const nombre of readdirSync(dir)) {
    if (['node_modules', 'dist', 'data'].includes(nombre) || nombre.startsWith('.')) continue
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) archivos(ruta, acc)
    else if (/\.(js|jsx)$/.test(nombre) && !/\.test\.js$/.test(nombre)) acc.push(ruta)
  }
  return acc
}

const HALLAZGOS = {}
for (const base of ['server', 'client/src'])
  for (const ruta of archivos(join(RAIZ, base))) {
    const n = [...sinComentarios(readFileSync(ruta, 'utf8')).matchAll(COMPARACION)].length
    if (n) HALLAZGOS[relative(RAIZ, ruta).split(sep).join('/')] = n
  }

describe('comparaciones sueltas con un tipo de unidad', () => {
  it('el SERVIDOR no tiene ninguna', () => {
    const delServidor = Object.entries(HALLAZGOS).filter(([f]) => f.startsWith('server/'))
    expect(delServidor, 'usa tiene(tipo, M.HOSPITAL) de server/lib/modulos.js').toEqual([])
  })

  it('no aparece ninguna comparación nueva fuera de las listas', () => {
    const nuevas = Object.entries(HALLAZGOS).filter(([f]) => !(f in ESPERADO))
    expect(nuevas, 'una comparación con un tipo de unidad es falsa para una unidad dual: ' +
      'usa tiene()/ofrece() de modulos.js, o pregunta por la pantalla').toEqual([])
  })

  it('cada archivo tiene EXACTAMENTE las que se declararon', () => {
    for (const [f, esperado] of Object.entries(ESPERADO)) {
      const real = HALLAZGOS[f] || 0
      expect(real, real < esperado
        ? `${f}: ya migraste ${esperado - real} — quítalas de PENDIENTE para que la lista no mienta`
        : `${f}: hay ${real - esperado} comparaciones más de las declaradas`).toBe(esperado)
    }
  })

  it('toda entrada de las listas trae su razón', () => {
    for (const lista of [PERMITIDO, PENDIENTE])
      for (const [f, d] of Object.entries(lista))
        expect(d.razon?.length, f).toBeGreaterThan(15)
  })

  // Sin esto, la prueba podría quedarse ciega (p. ej. si cambia la estructura de carpetas).
  it('de verdad está leyendo código', () => {
    expect(Object.keys(HALLAZGOS).length).toBeGreaterThan(0)
  })
})
