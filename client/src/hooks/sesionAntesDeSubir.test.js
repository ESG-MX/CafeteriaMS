import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   GUARDIA POR TEXTO — la sesión se renueva ANTES de subir la cola.

   Tras un corte de más de 30 min el token del kiosco está vencido; solo
   `/auth/renew` tiene la gracia. Si la subida sale primero, `/cobro/sync` da
   401 y el interceptor de api.js cierra la sesión. `useCobroLocal` es un hook
   y el vitest de este repo corre en `node`, así que el ORDEN no se puede
   ejercitar: se fija leyendo el código, igual que `anuncioCobro.test.js`.
   La política de la cola ante un 401 sí tiene prueba real (colaCobros.test.js).
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
// Los comentarios explican el porqué y mencionan los mismos nombres: no cuentan.
const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const hook    = sinComentarios(leer('./useCobroLocal.js'))
const scanner = sinComentarios(leer('../pages/Scanner.jsx'))
const auth    = sinComentarios(leer('../context/AuthContext.jsx'))

describe('renovar la sesión antes de subir la cola', () => {
  it('el ciclo espera la renovación ANTES de sincronizar', () => {
    const ciclo = hook.slice(hook.indexOf('const ciclo = async'))
    // Con `await`: sin él la renovación arrancaría pero la subida no la esperaría
    const antes = ciclo.search(/await\s+antesRef\.current/)
    const subir = ciclo.indexOf('await sincronizarAhora()')
    expect(antes).toBeGreaterThan(-1)
    expect(subir).toBeGreaterThan(-1)
    expect(antes).toBeLessThan(subir)
  })

  // Como dependencia del efecto, la función (que cambia en cada render) dispararía la subida sin parar
  it('antesDeSubir va en un ref, no como dependencia del efecto', () => {
    expect(hook).toContain('antesRef.current = antesDeSubir')
    const deps = hook.slice(hook.indexOf('const ciclo = async')).match(/\}, \[([^\]]*)\]\)/)?.[1] ?? ''
    expect(deps).not.toContain('antesDeSubir')
    expect(deps).not.toContain('antesRef')
  })

  it('el Scanner le pasa la renovación de la sesión al hook', () => {
    expect(scanner).toMatch(/renovarAhora\s*}\s*=\s*useAuth\(\)/)
    expect(scanner).toMatch(/useCobroLocal\(\{[^}]*antesDeSubir:\s*renovarAhora/)
  })

  it('AuthContext expone renovarAhora y la renovación devuelve su promesa', () => {
    expect(auth).toMatch(/renovarAhora:\s*renovar/)
    expect(auth).toMatch(/return api\.post\('\/auth\/renew'\)/)
  })

  /* El token nuevo tiene que estar en localStorage cuando termina la renovación:
     el interceptor lo lee de ahí en la petición siguiente. */
  it('refreshSession escribe el token en localStorage de forma síncrona', () => {
    const refresh = auth.slice(auth.indexOf('const refreshSession'), auth.indexOf('setSession(prev'))
    expect(refresh).toContain('localStorage.setItem')
  })
})
