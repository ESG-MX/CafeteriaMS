import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// fileURLToPath y no .pathname: la ruta del proyecto tiene espacios.
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   useKeepAlive — quién queda exento del cierre por inactividad.

   Mantiene la sesión viva mientras la pantalla esté montada. Existe para el
   TABLERO de Cocina: se lee, no se toca, y a los 30 min se cerraba solo
   llevándose la auto-impresión de tickets.

   🚨 Es una excepción de SEGURIDAD y no truena en build si se extiende: una
   pantalla de más, o una llamada sin condición de rol, deja viva de forma
   indefinida la sesión de una cuenta NOMINAL (el ADC también entra a Cocina).
   Por eso la lista es explícita: agregar una pantalla obliga a justificarla.
───────────────────────────────────────────────────────────────────────── */

const SRC = fileURLToPath(new URL('..', import.meta.url))

/* Kioscos de contraseña compartida, donde ninguna acción se atribuye a nadie.
   ⚠️ Agregar una pantalla aquí es agregar una excepción de SEGURIDAD: va con su
   razón escrita, y de preferencia con una prueba que fije la condición.

   - `Cocina.jsx`  — tablero de pared: se lee, no se toca.
   - `Scanner.jsx` — SOLO con la terminal externa activa (ver la prueba de
     abajo). Con esa modalidad nadie toca el navegador, así que el cierre por
     inactividad mata el cobro en silencio. Tecleando o con huella el Scanner
     NO queda exento: ahí hay alguien enfrente que ve el Login. */
const PERMITIDAS = ['Cocina.jsx', 'Scanner.jsx']

function archivosQueLoUsan(dir) {
  const out = []
  for (const f of readdirSync(dir)) {
    const ruta = join(dir, f)
    if (statSync(ruta).isDirectory()) { out.push(...archivosQueLoUsan(ruta)); continue }
    if (!/\.jsx?$/.test(f) || f.endsWith('.test.js') || f === 'AuthContext.jsx') continue
    const txt = readFileSync(ruta, 'utf8')
    if (/useKeepAlive\s*\(/.test(txt)) out.push([f, txt])
  }
  return out
}

// El patrón del barrido, en un solo lugar
const RE_USO = /useKeepAlive\s*\(([^)]*)\)/g

const USOS = archivosQueLoUsan(SRC)

describe('exención del cierre por inactividad', () => {
  it('el barrido encuentra el uso (si no, la prueba se quedó ciega)', () => {
    expect(USOS.map(([f]) => f)).toContain('Cocina.jsx')
  })

  it('solo la usan las pantallas de kiosco', () => {
    const demas = USOS.map(([f]) => f).filter(f => !PERMITIDAS.includes(f))
    expect(demas, `useKeepAlive fuera de la lista: ${demas.join(', ')}`).toEqual([])
  })

  /* Sin condición, la excepción cubre a CUALQUIER rol que abra la pantalla —
     incluido el ADC, que es cuenta nominal con acceso a reportes. */
  it.each(USOS)('%s la condiciona al rol', (nombre, txt) => {
    const args = [...txt.matchAll(/useKeepAlive\s*\(([^)]*)\)/g)].map(m => m[1].trim())
    for (const a of args)
      expect(a, `useKeepAlive() sin condición de rol en ${nombre}`).toMatch(/role/)
  })
  /* 🚨 El Scanner es el único exento CONDICIONADO AL MÉTODO, y esa condición es
     la excepción entera: sin ella quedaría exento el Scanner COMPLETO, que es
     justo lo que CLAUDE.md prohíbe —"ahí hay alguien parado enfrente que nota
     el Login"—, cierto tecleando y con huella, falso con la terminal externa.
     Relajarlo a `role === 'scanner'` a secas no truena en build ni se ve en
     pantalla: la sesión simplemente dejaría de cerrarse nunca en una caja. */
  it('el Scanner solo se exenta con la terminal externa activa', () => {
    const scanner = USOS.find(([f]) => f === 'Scanner.jsx')
    expect(scanner, 'Scanner.jsx dejó de llamar a useKeepAlive').toBeTruthy()
    const args = [...scanner[1].matchAll(RE_USO)].map(m => m[1])
    expect(args).toHaveLength(1)
    expect(args[0], 'la exención del Scanner perdió su condición de método')
      .toMatch(/external_device/)
  })

  /* Cocina es lo contrario, y conviene fijarlo: ahí la pantalla ENTERA está
     exenta a propósito, no una modalidad. */
  /* 🚨 La Cocina la opera el rol `cocina`. Con `scanner` la exención quedaría en
     el rol equivocado: la cocina volvería a irse al Login a los 30 min y la
     auto-impresión moriría en silencio. */
  it('Cocina se exenta para el rol cocina (no scanner)', () => {
    const cocina = USOS.find(([f]) => f === 'Cocina.jsx')
    const args = [...cocina[1].matchAll(RE_USO)].map(m => m[1])
    expect(args[0]).toMatch(/'cocina'/)
    expect(args[0]).not.toMatch(/'scanner'/)
  })

  it('Cocina se exenta por rol, sin condición de método', () => {
    const cocina = USOS.find(([f]) => f === 'Cocina.jsx')
    const args = [...cocina[1].matchAll(RE_USO)].map(m => m[1])
    expect(args).toHaveLength(1)
    expect(args[0]).not.toMatch(/external_device/)
  })
})
