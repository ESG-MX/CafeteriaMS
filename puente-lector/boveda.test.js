import { describe, it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { crearBoveda, rutaDeArchivo, scriptDe, VERSION } = require('./boveda.js')

/* ─────────────────────────────────────────────────────────────────────────
   LA BÓVEDA: el aparato (con su contraseña) cifrado en disco para que un
   reinicio SIN internet no deje el cobro detenido.

   Con cifrado y sistema de archivos SUSTITUIDOS: verifican las reglas —qué se
   guarda, cuándo, qué pasa ante un archivo malo, que el secreto no se cuele al
   disco ni a un aviso—. Que DPAPI funcione de verdad lo prueba el último bloque
   (solo en Windows) y la verificación física de docs/DEMO-COBRO-POR-HUELLA.md §6.6-G.
───────────────────────────────────────────────────────────────────────── */
/* La ruta se arma con `path` de ESTA plataforma: una ruta escrita a mano como 'C:\x' se parte
   distinto en Linux (el CI) y dejaba la prueba verde en Windows y roja en GitHub. */
const RUTA = path.join(os.tmpdir(), 'cms-prueba', 'dispositivo.dpapi')
const APARATO = { tipo: 'hikvision-isapi', ip: '10.77.0.10', puerto: 80, usuario: 'admin', clave: 'S3creta-ñ!' }

// "Cifrado" reversible y reconocible: si el secreto se colara en claro, se vería
const cifrarFalso = (t) => 'CIFRADO:' + Buffer.from(t, 'utf8').toString('base64')
const descifrarFalso = (b) => {
  if (!b.startsWith('CIFRADO:')) throw new Error('no es de esta cuenta')
  return Buffer.from(b.slice(8), 'base64').toString('utf8')
}

const sistemaEnMemoria = () => {
  const archivos = new Map()
  return {
    archivos,
    readFileSync: (r) => {
      if (!archivos.has(r)) throw Object.assign(new Error('no existe'), { code: 'ENOENT' })
      return archivos.get(r)
    },
    writeFileSync: (r, d) => { archivos.set(r, d) },
    renameSync: (de, a) => { archivos.set(a, archivos.get(de)); archivos.delete(de) },
    mkdirSync: vi.fn(),
  }
}

const nueva = (extra = {}) => {
  const sistema = sistemaEnMemoria()
  const avisos = []
  const cifrar = vi.fn(cifrarFalso)
  const b = crearBoveda({ ruta: RUTA, cifrar, descifrar: descifrarFalso, sistema, aviso: (m) => avisos.push(m), ...extra })
  return { b, sistema, avisos, cifrar }
}

describe('guardar y leer', () => {
  it('ida y vuelta: lo que se guarda es lo que se lee', () => {
    const { b } = nueva()
    expect(b.guardar(APARATO)).toBe(true)
    expect(b.leer()).toEqual(APARATO)
  })

  it('un kiosco nuevo (sin archivo) devuelve null SIN avisar: es lo normal', () => {
    const { b, avisos } = nueva()
    expect(b.leer()).toBeNull()
    expect(avisos).toEqual([])
  })

  it('el archivo NO contiene la contraseña, ni la IP, ni el usuario', () => {
    const { b, sistema } = nueva()
    b.guardar(APARATO)
    const [contenido] = [...sistema.archivos.values()]
    // Se busca también el secreto en base64: el cifrado falso lo deja a la vista si se cuela
    for (const secreto of [APARATO.clave, APARATO.ip, APARATO.usuario])
      expect(contenido).not.toContain(secreto)
    expect(JSON.parse(contenido)).toEqual({ v: VERSION, datos: expect.stringMatching(/^CIFRADO:/) })
  })

  it('solo guarda los campos del aparato, aunque le pasen de más', () => {
    const { b } = nueva()
    b.guardar({ ...APARATO, extra: 'no-debe-guardarse', otro: 1 })
    expect(Object.keys(b.leer()).sort()).toEqual(['clave', 'ip', 'puerto', 'tipo', 'usuario'])
  })

  it('escribe con archivo temporal y renombra: nunca queda un archivo a medias', () => {
    const { b, sistema } = nueva()
    b.guardar(APARATO)
    expect(sistema.archivos.size).toBe(1)                          // el temporal ya no existe
    expect([...sistema.archivos.keys()][0]).toBe(RUTA)
    expect(sistema.mkdirSync).toHaveBeenCalledWith(path.dirname(RUTA), { recursive: true })
  })

  it('si es lo mismo que ya está guardado NO vuelve a cifrar ni a escribir', () => {
    const { b, cifrar } = nueva()
    b.guardar(APARATO)
    b.guardar({ ...APARATO })
    b.guardar({ ...APARATO })
    expect(cifrar).toHaveBeenCalledTimes(1)                        // ~300 ms de PowerShell cada vez
  })

  it('si cambia (p. ej. la contraseña), SÍ se reescribe', () => {
    const { b, cifrar } = nueva()
    b.guardar(APARATO)
    b.guardar({ ...APARATO, clave: 'otra' })
    expect(cifrar).toHaveBeenCalledTimes(2)
    expect(b.leer().clave).toBe('otra')
  })

  it('lo leído cuenta como "ya guardado": reenviar lo mismo tras reiniciar no reescribe', () => {
    const { b, cifrar } = nueva()
    b.guardar(APARATO)
    cifrar.mockClear()
    b.leer()
    b.guardar({ ...APARATO })
    expect(cifrar).not.toHaveBeenCalled()
  })

  it('aplica los mismos valores por omisión que POST /config', () => {
    const { b, sistema } = nueva()
    sistema.archivos.set(RUTA,
      JSON.stringify({ v: VERSION, datos: cifrarFalso(JSON.stringify({ ip: '1.2.3.4', usuario: 'admin' })) }))
    expect(b.leer()).toEqual({ tipo: 'hikvision-isapi', ip: '1.2.3.4', puerto: 80, usuario: 'admin', clave: '' })
  })
})

describe('un archivo malo NUNCA rompe nada: se ignora y se avisa sin el secreto', () => {
  const conArchivo = (contenido) => {
    const t = nueva()
    t.sistema.archivos.set(RUTA, contenido)
    return t
  }

  it('JSON dañado', () => {
    const { b, avisos } = conArchivo('{no es json')
    expect(b.leer()).toBeNull()
    expect(avisos).toHaveLength(1)
  })

  it('versión desconocida', () => {
    const { b, avisos } = conArchivo(JSON.stringify({ v: 99, datos: 'x' }))
    expect(b.leer()).toBeNull()
    expect(avisos[0]).toMatch(/formato desconocido/)
  })

  it('descifrado fallido (archivo de otro usuario o de otra máquina)', () => {
    const { b, avisos } = conArchivo(JSON.stringify({ v: VERSION, datos: 'basura-de-otra-cuenta' }))
    expect(b.leer()).toBeNull()
    expect(avisos[0]).toMatch(/se ignora el archivo/)
  })

  it('descifra bien pero faltan ip o usuario', () => {
    const { b } = conArchivo(JSON.stringify({ v: VERSION, datos: cifrarFalso(JSON.stringify({ ip: '1.2.3.4' })) }))
    expect(b.leer()).toBeNull()
  })

  it('un error de lectura que no es "no existe" (permisos) también se avisa', () => {
    const t = nueva()
    t.sistema.readFileSync = () => { throw Object.assign(new Error('x'), { code: 'EPERM' }) }
    expect(t.b.leer()).toBeNull()
    expect(t.avisos[0]).toMatch(/EPERM/)
  })

  it('guardar con cifrado roto devuelve false, no lanza, y avisa', () => {
    const { b, avisos } = nueva({ cifrar: () => { throw new Error('PowerShell bloqueado') } })
    expect(b.guardar(APARATO)).toBe(false)
    expect(avisos[0]).toMatch(/PowerShell bloqueado/)
  })

  it('guardar con disco sin permiso devuelve false, no lanza', () => {
    const t = nueva()
    t.sistema.writeFileSync = () => { throw new Error('EACCES') }
    expect(t.b.guardar(APARATO)).toBe(false)
  })

  it('NINGÚN aviso contiene la contraseña, aunque el error la traiga en el mensaje del sistema', () => {
    const { b, sistema, avisos } = nueva()
    b.guardar(APARATO)
    sistema.archivos.set(RUTA, JSON.stringify({ v: VERSION, datos: 'CIFRADO:%%%' }))
    b.leer()
    b.guardar({ ...APARATO, clave: 'otra-clave' })
    for (const a of avisos) expect(a).not.toContain(APARATO.clave)
  })
})

describe('dónde y cómo', () => {
  it('el archivo va en %LOCALAPPDATA% del usuario, no en ProgramData', () => {
    const r = rutaDeArchivo({ LOCALAPPDATA: 'C:\\Users\\Kiosco\\AppData\\Local' }, 'C:\\Users\\Otro')
    expect(r).toBe(path.join('C:\\Users\\Kiosco\\AppData\\Local', 'CafeteriaMS', 'puente-lector', 'dispositivo.dpapi'))
    expect(r.toLowerCase()).not.toContain('programdata')
  })

  it('sin LOCALAPPDATA cae en la carpeta del usuario', () => {
    expect(rutaDeArchivo({}, 'C:\\Users\\Kiosco')).toContain(path.join('C:\\Users\\Kiosco', 'AppData', 'Local'))
  })

  it('el script de PowerShell usa CurrentUser (no LocalMachine) y lee por stdin', () => {
    const p = scriptDe('proteger'), d = scriptDe('desproteger')
    expect(p).toContain('Protect(')
    expect(d).toContain('Unprotect(')
    for (const s of [p, d]) {
      expect(s).toContain('"CurrentUser"')
      expect(s).not.toContain('LocalMachine')   // cualquier usuario de la PC lo abriría
      expect(s).toContain('[Console]::In.ReadToEnd()')
    }
  })
})

/* DPAPI de verdad: solo Windows. El CI puede correr en Linux, donde no existe. */
describe.skipIf(process.platform !== 'win32')('con DPAPI real (solo Windows)', () => {
  const real = () => {
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-boveda-'))
    const ruta = path.join(carpeta, 'sub', 'dispositivo.dpapi')
    return { carpeta, ruta, avisos: [], crear(avisos) { return crearBoveda({ ruta, aviso: (m) => avisos.push(m) }) } }
  }

  it('ida y vuelta con acentos y símbolos, y la contraseña NO queda en el archivo', () => {
    const t = real()
    const avisos = []
    const b = t.crear(avisos)
    const aparato = { ...APARATO, clave: 'Contraseña ñ ü é "comillas" \\ $x `y` 日本' }
    try {
      expect(b.guardar(aparato)).toBe(true)
      const crudo = fs.readFileSync(t.ruta, 'utf8')
      expect(crudo).not.toContain('Contraseña')
      expect(crudo).not.toContain(aparato.ip)
      expect(t.crear(avisos).leer()).toEqual(aparato)        // una instancia NUEVA: lo lee del disco
      expect(avisos).toEqual([])
    } finally { fs.rmSync(t.carpeta, { recursive: true, force: true }) }
  })

  it('un archivo alterado se ignora (no rompe)', () => {
    const t = real()
    const avisos = []
    const b = t.crear(avisos)
    try {
      b.guardar(APARATO)
      const env = JSON.parse(fs.readFileSync(t.ruta, 'utf8'))
      fs.writeFileSync(t.ruta, JSON.stringify({ ...env, datos: env.datos.slice(0, -8) + 'AAAAAAAA' }))
      expect(t.crear(avisos).leer()).toBeNull()
      expect(avisos.length).toBeGreaterThan(0)
    } finally { fs.rmSync(t.carpeta, { recursive: true, force: true }) }
  })
})
