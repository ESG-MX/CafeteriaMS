import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { xmlDeTarea, vbsDeLanzador, escribirVbs, NOMBRE, INTERVALO_GUARDIAN, INICIO_GUARDIAN, WSCRIPT, TOPE_LOG } = require('./tarea.js')

/* ─────────────────────────────────────────────────────────────────────────
   LA TAREA PROGRAMADA DEL PUENTE.

   Un `.bat` no se ejecuta desde vitest, pero el XML sí se puede generar y
   leer. Esto fija las decisiones que Windows pone mal por defecto y que no se
   notan hasta el tercer día de uso: el límite de 72 h, las reglas de batería
   y la falta de reinicio ante fallo.
───────────────────────────────────────────────────────────────────────── */

const DATOS = {
  node: 'C:\\Program Files\\nodejs\\node.exe',
  index: 'C:\\ProgramData\\CafeteriaMS\\puente-lector\\index.js',
  usuario: 'DESKTOP-REC7LGA\\auxiliar',
}
const xml = xmlDeTarea(DATOS)
const valor = (etiqueta) => xml.match(new RegExp(`<${etiqueta}>([^<]*)</${etiqueta}>`))?.[1]

describe('lo que el Programador de tareas hace por defecto y aquí NO debe pasar', () => {
  // 🚨 El defecto de Windows son 72 h: el puente moriría al tercer día encendido.
  it('sin límite de tiempo de ejecución', () => {
    expect(valor('ExecutionTimeLimit')).toBe('PT0S')
  })

  it('corre y sigue corriendo con la laptop en batería', () => {
    expect(valor('DisallowStartIfOnBatteries')).toBe('false')
    expect(valor('StopIfGoingOnBatteries')).toBe('false')
  })

  it('se reinicia solo si el proceso cae', () => {
    expect(xml).toMatch(/<RestartOnFailure>\s*<Interval>PT1M<\/Interval>\s*<Count>999<\/Count>/)
  })

  // Dos instancias pelearían por el puerto 9123
  it('no lanza una segunda instancia encima de la que ya corre', () => {
    expect(valor('MultipleInstancesPolicy')).toBe('IgnoreNew')
  })

  it('no se detiene por inactividad', () => {
    expect(valor('StopOnIdleEnd')).toBe('false')
    expect(valor('RunOnlyIfIdle')).toBe('false')
  })
})

/* 🚨 El guardián. `RestartOnFailure` no cubre cerrar la ventana de consola: el
   proceso muere con 0xC000013A, la tarea queda "Listo" y nadie la reinicia
   (medido el 1-oct-2026: casi 3 minutos sin puente, con la pantalla del Scanner
   en rojo). Un segundo disparador que intenta arrancar la tarea cada minuto lo
   cubre — y es seguro porque IgnoreNew descarta la orden si el puente ya corre. */
describe('el guardián: si el puente muere, vuelve solo', () => {
  const disparador = xml.match(/<TimeTrigger>[\s\S]*?<\/TimeTrigger>/)?.[0] ?? ''

  it('hay un disparador repetido además del de inicio de sesión', () => {
    expect(xml).toContain('<LogonTrigger>')
    expect(disparador).not.toBe('')
    expect(disparador).toMatch(/<Repetition>\s*<Interval>PT1M<\/Interval>\s*<\/Repetition>/)
    expect(INTERVALO_GUARDIAN).toBe('PT1M')
  })

  // Con 5 min, lo que el lector registró al principio del hueco quedaba fuera de la
  // ventana de 2 min que el navegador recupera
  it('revisa cada minuto, no cada cinco', () => {
    expect(valor('Interval')).toBeDefined()
    expect(disparador).not.toMatch(/PT[2-9]M|PT\d{2,}M|PT\d+H/)
  })

  // Sin Duration se repite indefinidamente; con ella dejaría de vigilar al cabo de un rato
  it('vigila INDEFINIDAMENTE: sin Duration, sin StopAtDurationEnd y sin fecha de fin', () => {
    expect(disparador).not.toContain('<Duration>')
    expect(disparador).not.toContain('<StopAtDurationEnd>')
    expect(disparador).not.toContain('<EndBoundary>')
    expect(disparador).toContain('<Enabled>true</Enabled>')
  })

  it('arranca desde una fecha ya pasada', () => {
    expect(disparador).toContain(`<StartBoundary>${INICIO_GUARDIAN}</StartBoundary>`)
    expect(Date.parse(INICIO_GUARDIAN)).toBeLessThan(Date.now())
  })

  // 🚨 Esta es la que lo hace SEGURO: sin ella cada minuto lanzaría otro puente
  // que choca con el puerto 9123 (o lo reemplaza)
  it('la orden se DESCARTA si el puente ya corre (IgnoreNew)', () => {
    expect(valor('MultipleInstancesPolicy')).toBe('IgnoreNew')
  })

  it('el guardián no lleva cuenta propia: usa la de la tarea', () => {
    expect(disparador).not.toContain('<UserId>')
  })
})

/* 🙈 SIN VENTANA. Con node.exe directo la tarea abre una consola negra que alguien
   cierra "para limpiar": el proceso muere (y reaparece, encima de lo que se esté
   haciendo, cuando el guardián lo levanta). La tarea ejecuta entonces wscript con un
   lanzador .vbs que arranca node OCULTO y ESPERA a que termine. */
describe('el lanzador oculto', () => {
  const LANZADOR = 'C:\\ProgramData\\CafeteriaMS\\puente-lector\\lanzador.vbs'
  const oculto = xmlDeTarea({ ...DATOS, lanzador: LANZADOR })
  const accion = oculto.match(/<Exec>[\s\S]*<\/Exec>/)[0]
  const vbs = vbsDeLanzador({ node: DATOS.node, index: DATOS.index, registro: 'C:\\ProgramData\\CafeteriaMS\\puente-lector\\puente.log' })

  it('con lanzador, la tarea ejecuta wscript en modo batch y sin logo, no node', () => {
    expect(accion).toContain(`<Command>${WSCRIPT}</Command>`)
    expect(accion).toContain(`<Arguments>//B //Nologo "${LANZADOR}"</Arguments>`)
    expect(accion).not.toContain('node.exe')
  })

  it('sin lanzador la tarea sigue ejecutando node directo (el respaldo si wscript no sirve)', () => {
    const visible = xmlDeTarea(DATOS)
    expect(visible).toContain(`<Command>${DATOS.node}</Command>`)
    expect(visible).not.toContain('wscript')
  })

  it('wscript sale de SystemRoot de la máquina, no se supone C:\\Windows', () => {
    expect(WSCRIPT.toLowerCase()).toMatch(/system32\\wscript\.exe$/)
  })

  it('el guardián, el reinicio y las reglas de siempre siguen con el lanzador', () => {
    expect(oculto).toContain('<TimeTrigger>')
    expect(oculto).toContain('<RestartOnFailure>')
    expect(oculto).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>')
    expect(oculto).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>')
  })

  // 🚨 Sin esperar, wscript termina al instante: la tarea pasa a "Listo" con el puente vivo y
  // el guardián lanzaría otro cada minuto, que chocaría con el puerto 9123
  it('arranca node OCULTO (0) y ESPERA a que termine (True)', () => {
    expect(vbs).toMatch(/sh\.Run\(.*, 0, True\)/)
    expect(vbs, 'sin esperar, la tarea acabaría al instante').not.toMatch(/, 0, False\)/)
  })

  it('devuelve el código de salida de node (la tarea ve lo mismo que sin lanzador)', () => {
    expect(vbs).toMatch(/codigo = sh\.Run/)
    expect(vbs).toMatch(/WScript\.Quit codigo/)
  })

  // Sin consola ya no hay dónde leer lo que el puente imprime (incluidos los avisos de la bóveda)
  it('redirige la salida de node (y sus errores) al registro', () => {
    expect(vbs).toContain('>> " & q & registro & q & " 2>&1"')
    expect(vbs).toContain('"=== arranque "')
  })

  it('usa cmd /d /s /c para respetar las comillas de las rutas con espacios', () => {
    expect(vbs).toContain('cmd.exe /d /s /c')
  })

  it('lleva las rutas indicadas', () => {
    expect(vbs).toContain(`nodeExe = "${DATOS.node}"`)
    expect(vbs).toContain(`indexJs = "${DATOS.index}"`)
    expect(vbs).toContain('registro = "C:\\ProgramData\\CafeteriaMS\\puente-lector\\puente.log"')
  })

  it(`rota el registro al pasar de ${TOPE_LOG} bytes: no crece sin límite en un kiosco de años`, () => {
    expect(vbs).toContain(`Size > ${TOPE_LOG}`)
    expect(vbs).toContain('registro & ".old"')
  })

  // Un fallo del registro (disco lleno, sin permiso) no puede impedir que arranque el puente
  it('ignora los errores del registro y NO los de arrancar node', () => {
    const i = vbs.indexOf('On Error Resume Next'), f = vbs.indexOf('On Error GoTo 0'), run = vbs.indexOf('sh.Run')
    expect(i).toBeGreaterThan(-1)
    expect(f).toBeGreaterThan(i)
    expect(run, 'el arranque quedó dentro del bloque que ignora errores').toBeGreaterThan(f)
  })

  // Una comilla en una ruta rompería el literal de VBScript y dejaría un lanzador que no arranca nada
  it('rechaza rutas con comillas o saltos de línea, y datos que faltan', () => {
    for (const mala of ['C:\\a"b\\node.exe', 'C:\\a\nb\\node.exe'])
      expect(() => vbsDeLanzador({ node: mala, index: DATOS.index, registro: 'C:\\r.log' })).toThrow()
    expect(() => vbsDeLanzador({ node: DATOS.node, index: DATOS.index })).toThrow()
  })

  // Un usuario de Windows con acentos ("Ñandú") no debe corromper el lanzador
  it('se escribe en UTF-16 LE con BOM', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-vbs-'))
    try {
      const ruta = join(dir, 'l.vbs')
      escribirVbs(ruta, { node: 'C:\\Usuarios\\Ñandú\\node.exe', index: DATOS.index, registro: 'C:\\r.log' })
      const bytes = readFileSync(ruta)
      expect([bytes[0], bytes[1]]).toEqual([0xFF, 0xFE])
      expect(bytes.toString('utf16le')).toContain('Ñandú')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('el .bat puede pedir el modo oculto con --oculto <lanzador.vbs> y escribe los dos archivos', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-cli-'))
    try {
      const xmlSal = join(dir, 't.xml'), vbsSal = join(dir, 'lanzador.vbs')
      const r = spawnSync(process.execPath, [fileURLToPath(new URL('./tarea.js', import.meta.url)),
        DATOS.node, DATOS.index, DATOS.usuario, xmlSal, 'CafeteriaMS prueba', '--oculto', vbsSal])
      expect(r.status, String(r.stderr)).toBe(0)
      expect(readFileSync(xmlSal).toString('utf16le')).toContain('wscript.exe')
      expect(readFileSync(xmlSal).toString('utf16le')).toContain(vbsSal)
      expect(readFileSync(vbsSal).toString('utf16le')).toContain(join(dir, 'puente.log'))   // el registro queda junto al lanzador
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('--oculto sin ruta falla con código distinto de 0', () => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./tarea.js', import.meta.url)),
      DATOS.node, DATOS.index, DATOS.usuario, 'x.xml', '--oculto'])
    expect(r.status).not.toBe(0)
  })
})

/* wscript de verdad: solo Windows. Es lo que NO se puede asegurar leyendo el texto del .vbs:
   que espere, que devuelva el código de node, que escriba el registro y que aguante rutas
   con acentos y espacios. La ventana oculta no se puede comprobar aquí: se ve en el kiosco. */
describe.skipIf(process.platform !== 'win32')('el lanzador con wscript real (solo Windows)', () => {
  const nueva = () => mkdtempSync(join(tmpdir(), 'cms ñandú '))   // acento Y espacio a propósito
  const lanzar = (dir, js) => {
    const index = join(dir, 'index.js'); writeFileSync(index, js)
    const vbs = join(dir, 'lanzador.vbs'), registro = join(dir, 'puente.log')
    escribirVbs(vbs, { node: process.execPath, index, registro })
    const t0 = Date.now()
    const r = spawnSync('wscript.exe', ['//B', '//Nologo', vbs], { encoding: 'utf8', timeout: 20000 })
    return { r, ms: Date.now() - t0, registro, vbs }
  }

  it('espera a node, devuelve su código y deja lo que imprimió en el registro (con acentos y espacios en la ruta)', () => {
    const dir = nueva()
    try {
      const { r, ms, registro } = lanzar(dir, "console.log('hola ñandú'); console.error('un aviso'); setTimeout(() => process.exit(3), 1200)")
      expect(r.status).toBe(3)
      expect(ms, 'no esperó a node: la tarea acabaría al instante').toBeGreaterThanOrEqual(1100)
      const log = readFileSync(registro, 'utf8')
      expect(log).toContain('=== arranque')
      expect(log).toContain('hola ñandú')
      expect(log).toContain('un aviso')           // los errores también
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('el registro no crece sin límite: pasado el tope se guarda como .old', () => {
    const dir = nueva()
    try {
      const { registro, vbs } = lanzar(dir, 'process.exit(0)')
      writeFileSync(registro, 'x'.repeat(TOPE_LOG + 10))
      spawnSync('wscript.exe', ['//B', '//Nologo', vbs], { timeout: 20000 })
      expect(existsSync(registro + '.old')).toBe(true)
      expect(statSync(registro).size).toBeLessThan(1000)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  // 🚨 Es lo que usa el instalador para decidir: cualquier código distinto de 7 = "wscript no sirve aquí"
  it('un script roto con //B no abre diálogo y da código distinto de 0', () => {
    const dir = nueva()
    try {
      const roto = join(dir, 'roto.vbs'); writeFileSync(roto, 'esto no es vbs ((\r\n')
      const r = spawnSync('wscript.exe', ['//B', '//Nologo', roto], { timeout: 10000 })
      expect(r.error).toBeUndefined()       // si abriera un diálogo, se agotaría el tiempo
      expect(r.status).not.toBe(0)
      expect(r.status).not.toBe(7)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('quién la ejecuta y qué ejecuta', () => {
  it('el disparador y la cuenta son la MISMA, con sesión interactiva y sin privilegios', () => {
    expect(xml.match(/<UserId>([^<]*)<\/UserId>/g)).toEqual([
      '<UserId>DESKTOP-REC7LGA\\auxiliar</UserId>',
      '<UserId>DESKTOP-REC7LGA\\auxiliar</UserId>',
    ])
    expect(valor('LogonType')).toBe('InteractiveToken')
    expect(valor('RunLevel')).toBe('LeastPrivilege')
    expect(xml).toContain('<LogonTrigger>')
  })

  // Antes la tarea se disparaba con el inicio de sesión de CUALQUIERA
  it('el disparador está acotado a esa cuenta', () => {
    expect(xml).toMatch(/<LogonTrigger>[\s\S]*<UserId>DESKTOP-REC7LGA\\auxiliar<\/UserId>[\s\S]*<\/LogonTrigger>/)
  })

  it('ejecuta el node.exe indicado, con el index.js entre comillas', () => {
    expect(valor('Command')).toBe(DATOS.node)
    expect(valor('Arguments')).toBe(`"${DATOS.index}"`)
  })

  // La ruta de Node es la que encontró el instalador, no una suposición
  it('no asume %ProgramFiles%\\nodejs: usa la ruta que recibe', () => {
    const otra = xmlDeTarea({ ...DATOS, node: 'D:\\herramientas\\node\\node.exe' })
    expect(otra).toContain('<Command>D:\\herramientas\\node\\node.exe</Command>')
    expect(otra).not.toContain('Program Files')
  })

  it('lleva el nombre de la tarea como URI', () => {
    expect(valor('URI')).toBe(`\\${NOMBRE}`)
    expect(xmlDeTarea({ ...DATOS, nombre: 'CafeteriaMS prueba' })).toContain('<URI>\\CafeteriaMS prueba</URI>')
  })
})

describe('texto que viaja dentro del XML', () => {
  // Un '&' o '<' sin escapar vuelve el XML inválido y schtasks lo rechaza
  it('escapa los caracteres especiales', () => {
    const x = xmlDeTarea({ node: 'C:\\A&B\\node.exe', index: 'C:\\x<y>\\index.js', usuario: 'PC\\o"m&' })
    expect(x).toContain('C:\\A&amp;B\\node.exe')
    expect(x).toContain('C:\\x&lt;y&gt;\\index.js')
    expect(x).toContain('PC\\o&quot;m&amp;')
    expect(x).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/)
  })

  it('sin node, index o usuario no genera nada a medias', () => {
    expect(() => xmlDeTarea({ ...DATOS, usuario: '' })).toThrow()
    expect(() => xmlDeTarea({ ...DATOS, node: undefined })).toThrow()
  })
})

/* Con el Programador de tareas REAL. El XML pasa por el esquema de Windows, que
   rechaza lo que no entiende; y se lee de vuelta lo que quedó registrado. El
   comando es inofensivo y la tarea se borra al terminar. Solo Windows. */
describe.skipIf(process.platform !== 'win32')('con el Programador de tareas real (solo Windows)', () => {
  const NOMBRE_PRUEBA = `CafeteriaMS prueba guardian ${process.pid}`
  const cuenta = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
  const schtasks = (...a) => spawnSync('schtasks', a, { encoding: 'utf8' })

  it('Windows acepta el XML y conserva el guardián y las reglas de siempre', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-tarea-real-'))
    try {
      const archivo = join(dir, 't.xml')
      spawnSync(process.execPath, [fileURLToPath(new URL('./tarea.js', import.meta.url)),
        'C:\\Windows\\System32\\cmd.exe', '/c exit', cuenta, archivo, NOMBRE_PRUEBA])
      const creada = schtasks('/Create', '/F', '/TN', NOMBRE_PRUEBA, '/XML', archivo)
      expect(creada.status, creada.stderr || creada.stdout).toBe(0)

      const leida = schtasks('/Query', '/TN', NOMBRE_PRUEBA, '/XML').stdout
      expect(leida).toMatch(/<LogonTrigger>/)
      expect(leida).toMatch(/<TimeTrigger>[\s\S]*<Interval>PT1M<\/Interval>[\s\S]*<\/TimeTrigger>/)
      expect(leida).toMatch(/<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/)
      expect(leida).toMatch(/<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/)
      expect(leida).not.toMatch(/<Duration>/)       // si Windows lo añadiera, el guardián dejaría de vigilar
    } finally {
      schtasks('/Delete', '/F', '/TN', NOMBRE_PRUEBA)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Windows acepta la tarea con el lanzador oculto (wscript) y la conserva con el guardián', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-tarea-oculta-'))
    const nombre = NOMBRE_PRUEBA + ' oculta'
    try {
      const archivo = join(dir, 't.xml'), vbs = join(dir, 'lanzador.vbs')
      const gen = spawnSync(process.execPath, [fileURLToPath(new URL('./tarea.js', import.meta.url)),
        'C:\\Windows\\System32\\cmd.exe', '/c exit', cuenta, archivo, nombre, '--oculto', vbs], { encoding: 'utf8' })
      expect(gen.status, gen.stderr).toBe(0)
      const creada = schtasks('/Create', '/F', '/TN', nombre, '/XML', archivo)
      expect(creada.status, creada.stderr || creada.stdout).toBe(0)

      const leida = schtasks('/Query', '/TN', nombre, '/XML').stdout
      expect(leida).toMatch(/<Command>[^<]*wscript\.exe<\/Command>/i)
      expect(leida).toContain('//B //Nologo')
      expect(leida).toContain(vbs)
      expect(leida).toMatch(/<TimeTrigger>[\s\S]*<Interval>PT1M<\/Interval>/)
      expect(leida).toMatch(/<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/)
    } finally {
      schtasks('/Delete', '/F', '/TN', nombre)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('el archivo que importa schtasks', () => {
  const ARCHIVO = fileURLToPath(new URL('./tarea.js', import.meta.url))

  // Windows exporta e importa UTF-16 LE con BOM; así se escribe
  it('se escribe en UTF-16 LE con BOM y se lee de vuelta igual', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-tarea-'))
    try {
      const salida = join(dir, 't.xml')
      const r = spawnSync(process.execPath, [ARCHIVO, DATOS.node, DATOS.index, DATOS.usuario, salida])
      expect(r.status).toBe(0)
      const bytes = readFileSync(salida)
      expect([bytes[0], bytes[1]]).toEqual([0xFF, 0xFE])
      expect(bytes.toString('utf16le').replace(/^\ufeff/, '')).toBe(xml)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('sin ruta de salida falla con código distinto de 0 (el .bat lo detecta)', () => {
    const r = spawnSync(process.execPath, [ARCHIVO, DATOS.node, DATOS.index, DATOS.usuario])
    expect(r.status).not.toBe(0)
  })
})
