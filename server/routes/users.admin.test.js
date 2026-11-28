import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   LA ÚNICA INVARIANTE DEL SISTEMA DE USUARIOS: nunca quedarse sin admin.

   Estaba escrita como "debe existir una cuenta llamada 'super_admin'", y eso
   es otra cosa. Consecuencia real: la cuenta genérica —con contraseña conocida
   por variable de entorno— RESUCITABA en cada arranque aunque se hubiera creado
   una nominal y borrado la genérica, porque la semilla preguntaba por ese
   username. Y la UI ni siquiera dejaba borrarla.

   Hoy la condición es el ROL. Estas pruebas leen el SOURCE: el candado vive en
   dos archivos que no comparten módulo, y comprobarlo de verdad exigiría
   levantar Express y una base. Lo que se fija es que ninguno vuelva a colgarse
   del nombre de usuario.
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const DB    = leer('../db.js')
const RUTA  = leer('./users.js')
const REPO  = leer('../repositories/users.repo.js')

// El bloque de la semilla, acotado para no barrer todo db.js.
const semilla = DB.slice(DB.indexOf('const adminExists'), DB.indexOf('Renombrar usuario legacy'))

describe('semilla de arranque', () => {
  it('pregunta por el ROL, no por el username', () => {
    expect(semilla).toMatch(/role\s*=\s*'super_admin'/)
  })

  /* 🚨 Lo que se corrigió: con la condición por username, borrar la cuenta
     genérica no servía de nada — volvía en el siguiente deploy. */
  it('no condiciona la semilla a que exista el username super_admin', () => {
    expect(semilla).not.toMatch(/WHERE\s+username\s*=\s*'super_admin'\s*`\)/)
  })

  it('solo cuenta administradores ACTIVOS', () => {
    expect(semilla).toMatch(/active\s*=\s*1/)
  })

  // Sin esto, una base con super_admin desactivado chocaría con el UNIQUE.
  it('reactiva la cuenta si ya existe desactivada, en vez de insertar', () => {
    expect(semilla).toMatch(/IF EXISTS/i)
    expect(semilla).toMatch(/UPDATE users SET active=1/i)
  })

  it('sigue exigiendo SUPER_ADMIN_PASSWORD para crearla', () => {
    expect(semilla).toMatch(/SUPER_ADMIN_PASSWORD/)
    expect(semilla).toMatch(/throw new Error/)
  })
})

describe('candados de la ruta', () => {
  it('cuenta admins por rol activo, no por nombre', () => {
    expect(REPO).toMatch(/role='super_admin' AND active=1/)
  })

  it('excluye al propio usuario al contar (si no, nunca daría cero)', () => {
    expect(REPO).toMatch(/id <> \?/)
  })

  /* Antes: `if (target.username === 'super_admin') return 403`. Eso bloqueaba
     retirar la genérica y, al mismo tiempo, dejaba borrar a otro admin que
     fuera el último de verdad. */
  it('ni el PUT ni el DELETE se cuelgan del username super_admin', () => {
    expect(RUTA).not.toMatch(/username\s*===\s*'super_admin'/)
  })

  it('ambos consultan la cuenta de administradores', () => {
    const usos = [...RUTA.matchAll(/contarAdmins/g)]
    expect(usos.length, 'PUT y DELETE deben revisarlo').toBeGreaterThanOrEqual(2)
  })

  it('nadie puede borrar su propia cuenta', () => {
    expect(RUTA).toMatch(/No puedes eliminar tu propia cuenta/)
  })
})

/* ── Correo duplicado ─────────────────────────────────────────────────────
   Se detectaba buscando 'UQ_users_email' DENTRO del mensaje de error. Ese
   texto lo emite SQL Server LOCALIZADO: con el servidor en otro idioma la
   detección se caía en silencio y un correo repetido salía como "el usuario ya
   existe" — un mensaje que manda a corregir el campo equivocado.            */
describe('choque de correo', () => {
  /* Se busca el PATRÓN frágil (un literal de expresión regular con el nombre
     del índice), no la mención: el comentario que explica por qué se quitó
     nombra el índice a propósito, y hacía fallar una aserción más amplia. */
  it('no se detecta leyendo el texto del error', () => {
    expect(RUTA).not.toMatch(/\/UQ_users_email/)
    expect(RUTA).not.toMatch(/\.test\(\s*e\??\.message/)
  })

  // 2601 = índice único, 2627 = restricción única. No dependen del idioma.
  it('se detecta por número de error de SQL Server', () => {
    expect(RUTA).toMatch(/2601/)
    expect(RUTA).toMatch(/2627/)
  })

  // El camino normal consulta antes, para poder decir de quién es el correo.
  it('consulta el dueño antes de insertar, en alta y en edición', () => {
    expect(REPO).toMatch(/findByEmail/)
    const usos = [...RUTA.matchAll(/avisarCorreoOcupado/g)]
    expect(usos.length, 'POST y PUT deben avisar').toBeGreaterThanOrEqual(3)
  })

  // Sin excluir al propio usuario, editar a alguien chocaría con su propio correo.
  it('la consulta excluye a la cuenta que se edita', () => {
    expect(REPO).toMatch(/email = \? AND id <> \?/)
  })
})
