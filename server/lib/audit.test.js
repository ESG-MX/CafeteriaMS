import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// fileURLToPath y no .pathname: la ruta del proyecto tiene espacios y saldrían
// como %20, que readdirSync no resuelve.
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   CATÁLOGO DE LA BITÁCORA — sincronía servidor ↔ pantalla.

   Las acciones se escriben como STRINGS sueltos en cada route (`action:
   'user.create'`) y la pantalla Bitácora tiene su propio catálogo de etiquetas.
   Nada obliga a que coincidan: si se agrega un evento y no se etiqueta, se
   registra igual pero sale con el string crudo y NO aparece en el filtro —
   así que nadie lo encuentra. Ya había 6 acciones así antes de esta prueba.

   Se comparan como TEXTO (no por import) porque Bitacora.jsx es un componente:
   importarlo arrastraría React a una prueba de node.
───────────────────────────────────────────────────────────────────────── */

const raiz = fileURLToPath(new URL('../..', import.meta.url))

/* Acciones que el servidor emite. Se buscan de DOS formas y se unen:

   1. `action: '...'` — la mayoría, y hace que una entidad NUEVA quede cubierta
      sin tocar nada. Se agregó porque `tray.receipt` se escapó del barrido: la
      lista de abajo estaba cableada y no incluía esa entidad.
   2. Por ENTIDAD conocida — varias acciones se arman con ternarios
      (`deactivated ? 'user.deactivate' : 'user.update'`) y ahí el string no
      aparece junto a la palabra `action`. */
const ENTIDADES = 'auth|user|client|employee|patient|comanda|schedule|scanmethod|report|tray'
const PATRONES = [
  /action:\s*'([a-z_]+\.[a-z_]+)'/g,
  new RegExp(`'((?:${ENTIDADES})\\.[a-z_]+)'`, 'g'),
]

function accionesEmitidas(dir) {
  const out = new Set()
  for (const f of readdirSync(dir)) {
    const ruta = join(dir, f)
    if (statSync(ruta).isDirectory()) {
      if (f !== 'node_modules') accionesEmitidas(ruta).forEach(a => out.add(a))
      continue
    }
    if (!f.endsWith('.js') || f.endsWith('.test.js')) continue
    const txt = readFileSync(ruta, 'utf8')
    for (const re of PATRONES) for (const m of txt.matchAll(re)) out.add(m[1])
  }
  return out
}

const EMITIDAS = [...accionesEmitidas(join(raiz, 'server'))].sort()
const PANTALLA = readFileSync(join(raiz, 'client', 'src', 'pages', 'Bitacora.jsx'), 'utf8')
const bloque = (nombre) => {
  const i = PANTALLA.indexOf(`const ${nombre} = {`)
  return PANTALLA.slice(i, PANTALLA.indexOf('\n}', i))
}
const ETIQUETAS = bloque('ACTION_LABELS')

describe('catálogo de la bitácora', () => {
  it('el barrido encuentra acciones (si no, la prueba se quedó ciega)', () => {
    expect(EMITIDAS.length).toBeGreaterThan(15)
    expect(EMITIDAS).toContain('auth.login')
  })

  /* 🚨 La que importa: un evento sin etiqueta se registra pero no se puede
     filtrar, así que en la práctica es invisible para quien audita. */
  it.each(EMITIDAS)('la acción "%s" tiene etiqueta en la pantalla', (accion) => {
    expect(ETIQUETAS, `falta '${accion}' en ACTION_LABELS de Bitacora.jsx`)
      .toContain(`'${accion}'`)
  })

  // Al revés: una etiqueta de un evento que ya nadie emite es ruido en el filtro.
  it('la pantalla no ofrece filtros de acciones que ya no existen', () => {
    const etiquetadas = [...ETIQUETAS.matchAll(/'([a-z_]+\.[a-z_]+)'\s*:/g)].map(m => m[1])
    const huerfanas = etiquetadas.filter(a => !EMITIDAS.includes(a))
    expect(huerfanas, `sobran en Bitacora.jsx: ${huerfanas.join(', ')}`).toEqual([])
  })
})
