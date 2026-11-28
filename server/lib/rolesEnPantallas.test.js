import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   UN ROL NUEVO SE DA DE ALTA EN VARIOS LUGARES, Y OLVIDAR UNO NO TRUENA.

   La lista de roles vive en shared/permissions.json y además se repite a mano
   en las pantallas que los nombran. server/lib/permissions.test.js ya compara
   el CHECK de la base; esto cubre el resto. Un rol que falte en esos mapas sale
   con la etiqueta EN BLANCO, sin color, o sin poder darse de alta desde Usuarios
   —y nada lo avisa—. Pasó con el rol `cocina`: eran seis sitios además del JSON.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const permisos = require('../../shared/permissions.json')
const ROLES = Object.keys(permisos.roles)
const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8')

// El objeto literal `const NOMBRE = { ... }` de un archivo, para leer sus llaves.
const llavesDe = (fuente, nombre) => {
  const m = new RegExp(`const ${nombre}\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`).exec(fuente)
  if (!m) throw new Error(`no se encontró ${nombre}`)
  return [...m[1].matchAll(/^\s*([a-z_]+)\s*:/gm)].map(x => x[1])
}

describe('todo rol de la matriz está en las pantallas que los nombran', () => {
  const usuarios = leer('../../client/src/pages/Usuarios.jsx')
  const layout   = leer('../../client/src/layout/AppLayout.jsx')
  const sinAcc   = leer('../../client/src/pages/SinAcceso.jsx')

  it.each([
    ['Usuarios.jsx · ROLE_LABELS', () => llavesDe(usuarios, 'ROLE_LABELS')],
    ['Usuarios.jsx · ROLE_COLORS', () => llavesDe(usuarios, 'ROLE_COLORS')],
    ['AppLayout.jsx · ROLE_BADGE', () => llavesDe(layout, 'ROLE_BADGE')],
    ['SinAcceso.jsx · ROL_LABEL', () => llavesDe(sinAcc, 'ROL_LABEL')],
  ])('%s tiene todos los roles', (_, llaves) => {
    expect(llaves().sort()).toEqual([...ROLES].sort())
  })

  it('Usuarios.jsx ofrece todos los roles en el selector', () => {
    const opciones = [...usuarios.matchAll(/<option value="([a-z_]+)">/g)].map(m => m[1])
    for (const rol of ROLES) expect(opciones, `sin <option> para "${rol}"`).toContain(rol)
  })
})

describe('los roles que requieren empresa', () => {
  /* Todos menos super_admin (ve todas las unidades y elige una al iniciar sesión)
     y los de empresas asignadas (super_consulta: llevan una LISTA en user_clients,
     no un client_id; los valida `empresasValidas` en routes/users.js). */
  const requierenEmpresa = ROLES.filter(r => r !== 'super_admin' && !permisos.roles[r].empresas_asignadas)

  it('la pantalla y el servidor coinciden con la matriz', () => {
    const usuarios = readFileSync(new URL('../../client/src/pages/Usuarios.jsx', import.meta.url), 'utf8')
    const ruta = readFileSync(new URL('../routes/users.js', import.meta.url), 'utf8')
    const enPantalla = /const NEEDS_CLIENT = \[([^\]]*)\]/.exec(usuarios)[1].match(/[a-z_]+/g)
    const enServidor = /if \(\[([^\]]*)\]\.includes\(role\) && !client_id\)/.exec(ruta)[1].match(/[a-z_]+/g)
    expect(enPantalla.sort()).toEqual([...requierenEmpresa].sort())
    expect(enServidor.sort()).toEqual([...requierenEmpresa].sort())
  })
})

describe('el cambio de la propia contraseña', () => {
  // Los kioscos salen de `tipo` en permissions.json: un rol de terminal nuevo
  // no puede quedarse fuera por olvido de una lista de nombres.
  it('no depende de una lista de roles escrita a mano', () => {
    const auth = readFileSync(new URL('../routes/auth.js', import.meta.url), 'utf8')
    expect(auth).not.toMatch(/NO_SELF_PASSWORD\s*=\s*\[/)
    expect(auth).toMatch(/esKiosco\(role\)/)
  })

  it('la pantalla tampoco: usa esKiosco', () => {
    const layout = readFileSync(new URL('../../client/src/layout/AppLayout.jsx', import.meta.url), 'utf8')
    expect(layout).toMatch(/canChangePwd\s*=\s*!esKiosco\(/)
  })
})
