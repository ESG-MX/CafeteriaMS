import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { sedDe, ARCHIVOS, COMANDO, NOMBRE_EXE } = require('./empaquetar.js')

/* ─────────────────────────────────────────────────────────────────────────
   EL PAQUETE `Instalador-Puente-CMS.exe`.

   IExpress no se puede ejecutar desde vitest, pero el `.sed` que lo gobierna es
   texto y SI se puede probar. Lo que se fija son las cosas que IExpress hace
   mal en silencio (ver el encabezado de empaquetar.js): un comando sin `.\`
   que `cmd` no encuentra, una ruta no-ASCII que da "exit 1" sin explicación,
   un archivo que falta en el paquete.
───────────────────────────────────────────────────────────────────────── */

const carpeta = fileURLToPath(new URL('.', import.meta.url))
const BAT = readFileSync(carpeta + 'instalar-puente.bat', 'latin1')
const DATOS = { origen: 'C:\\Temp\\stg', salida: 'C:\\Temp\\Instalador-Puente-CMS.exe', archivos: [...ARCHIVOS, 'node.exe'] }
const sed = sedDe(DATOS)
/* El valor REAL de cada clave vive en [Strings]; en [Options] solo hay una
   referencia (`AppLaunched=%AppLaunched%`). Se busca despues de [Strings]. */
const valor = (clave) => sed.slice(sed.indexOf('[Strings]')).match(new RegExp(`^${clave}=(.*)$`, 'm'))?.[1]

describe('el .sed', () => {
  // Con NoDefaultCurrentDirectoryInExePath, `cmd /c instalar-puente.bat` no encuentra el .bat extraido
  it('lanza el instalador con ruta explicita .\\ (cmd no busca en la carpeta actual)', () => {
    expect(COMANDO).toBe('cmd /c .\\instalar-puente.bat')
    expect(valor('AppLaunched')).toBe(COMANDO)
  })

  /* Un .bat a secas como comando lo lanza wextract con `Command.com /c`, que no
     existe en Windows de 64 bits: sale un cuadro de error al ejecutar el .exe.
     Se vio probando paquetes (30-sep/1-oct-2026). */
  it('el comando empieza por cmd, NUNCA es un .bat directo (Command.com no existe en 64 bits)', () => {
    expect(valor('AppLaunched')).toMatch(/^cmd(\.exe)? \/c /i)
    expect(valor('AppLaunched')).not.toMatch(/^[\w.\\-]+\.bat$/i)
  })

  it('lleva TODOS los archivos, incluido node.exe, cada uno una sola vez', () => {
    const listados = [...sed.matchAll(/^FILE\d+="([^"]+)"$/gm)].map(m => m[1])
    expect(listados.sort()).toEqual([...ARCHIVOS, 'node.exe'].sort())
    // y cada uno tiene su renglon en [SourceFiles0]
    expect([...sed.matchAll(/^%FILE\d+%=$/gm)]).toHaveLength(listados.length)
  })

  it('la carpeta de origen termina en barra y el destino es el .exe indicado', () => {
    expect(valor('SourceFiles0')).toBe('C:\\Temp\\stg\\')
    expect(valor('TargetName')).toBe(DATOS.salida)
  })

  it('no abre ventanas de pregunta: el instalador se explica solo', () => {
    for (const k of ['InstallPrompt', 'DisplayLicense', 'FinishMessage']) expect(valor(k)).toBe('')
    expect(valor('PostInstallCmd')).toBe('<None>')
    expect(sed).toMatch(/^RebootMode=N$/m) // esta clave es de [Options], no de [Strings]
  })

  // IExpress lee ANSI; un acento en una ruta lo hace fallar sin decir nada
  it('es ASCII con CRLF', () => {
    expect(/[^\x20-\x7E\r\n]/.test(sed)).toBe(false)
    expect(sed.split('\n').filter(Boolean).every(l => l.endsWith('\r'))).toBe(true)
  })

  it('rechaza rutas con caracteres que IExpress no lee, en vez de fallar mudo', () => {
    expect(() => sedDe({ ...DATOS, origen: 'C:\\Usuarios\\José\\stg' })).toThrow(/ASCII/)
  })

  it('rechaza nombres de archivo que romperian el .sed', () => {
    expect(() => sedDe({ ...DATOS, archivos: ['a b.js'] })).toThrow()
    expect(() => sedDe({ ...DATOS, archivos: ['x".js'] })).toThrow()
    expect(() => sedDe({ ...DATOS, archivos: [] })).toThrow()
  })
})

describe('qué lleva el paquete frente a lo que el instalador necesita', () => {
  // Un archivo que el .bat copia y el paquete no trae: el puente no arranca en la maquina limpia
  it('incluye todo lo que el instalador copia o ejecuta desde su carpeta', () => {
    const usados = new Set([...BAT.matchAll(/%~dp0([\w.-]+)/g)].map(m => m[1]))
    for (const a of usados) {
      if (a === 'node.exe') continue // se agrega aparte, del Node de quien arma el paquete
      expect(ARCHIVOS, `el instalador usa ${a} y el paquete no lo trae`).toContain(a)
    }
    // y node.exe SI lo usa el instalador, asi que tiene que existir ese camino
    expect(usados.has('node.exe')).toBe(true)
  })

  it('el instalador es el primer archivo del paquete y se llama como lo lanza el comando', () => {
    expect(ARCHIVOS).toContain('instalar-puente.bat')
    expect(COMANDO).toContain('instalar-puente.bat')
  })

  it('no mete pruebas ni documentacion en el instalador', () => {
    for (const a of ARCHIVOS) {
      expect(a).not.toMatch(/\.test\.js$/)
      expect(a).not.toMatch(/\.md$/i)
    }
  })

  it('el nombre del .exe es el que documenta el instalador', () => {
    expect(NOMBRE_EXE).toBe('Instalador-Puente-CMS.exe')
    expect(BAT).toContain('Instalador-Puente-CMS.exe')
  })
})

describe('el .exe no se sube al repositorio', () => {
  // pesa ~25 MB y cambia con cada armado
  it('puente-lector/dist/ esta en .gitignore', () => {
    const ignore = readFileSync(fileURLToPath(new URL('../.gitignore', import.meta.url)), 'utf8')
    expect(ignore).toMatch(/^puente-lector\/dist\/?$/m)
  })
})
