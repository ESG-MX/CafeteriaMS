import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   EL INSTALADOR DEL PUENTE.

   Un `.bat` no se puede ejecutar desde vitest, así que esto NO prueba que
   instale: prueba que no se le caigan las decisiones que costaron encontrarse.
   Las tres se pierden en silencio —el instalador seguiría "funcionando"— y se
   descubrirían con una terminal que no cobra.
   Ver COBRO-FACIAL.md → El navegador PIDE PERMISO.
───────────────────────────────────────────────────────────────────────── */

const BAT = readFileSync(fileURLToPath(new URL('./instalar-puente.bat', import.meta.url)), 'latin1')

describe('permiso de red local', () => {
  /* 🚨 LA MÁS CARA. Local Network Access es de CHROMIUM, no de Edge, y el
     personal de las unidades trabaja en Chrome. Con una sola clave, la
     terminal que use el otro navegador se topa con el diálogo y el cobro por
     aparato muere en silencio: el lector aprueba y CafeteriaMS no registra nada. */
  it('escribe las DOS claves, Chrome y Edge', () => {
    expect(BAT, 'falta la política de Chrome')
      .toMatch(/Policies\\Google\\Chrome\\LocalNetworkAccessAllowedForUrls/)
    expect(BAT, 'falta la política de Edge')
      .toMatch(/Policies\\Microsoft\\Edge\\LocalNetworkAccessAllowedForUrls/)
  })

  /* ⛔ El comodín abriría la red local a CUALQUIER sitio que se abra en el
     kiosco, no solo a CafeteriaMS. */
  it('con la URL específica, nunca con comodín', () => {
    expect(BAT).toMatch(/ORIGEN_CMS=https:\/\/cafeteria\.example\.com/)
    expect(BAT.match(/\/d "\*"/), 'la política quedó con comodín').toBe(null)
  })

  // Sin HKLM no hay política por máquina, y HKLM exige administrador
  it('exige administrador antes de intentar escribirla', () => {
    const iAdmin = BAT.indexOf('net session')
    const iReg = BAT.indexOf('reg add')
    expect(iAdmin).toBeGreaterThan(-1)
    expect(iAdmin, 'la comprobación de admin va DESPUÉS del reg add').toBeLessThan(iReg)
  })
})

describe('lo que el instalador no debe perder', () => {
  /* 🚨 El puente no guarda configuración: se la manda el navegador. Si el
     instalador empezara a escribir un archivo de configuración, cada unidad
     tendría una instalación distinta — y cambiar el contrato obligaría a
     recorrer los kioscos uno por uno. */
  it('no deja configuración en la máquina', () => {
    expect(BAT).not.toMatch(/config\.json/i)
    /* Cualquier IP que NO sea la de loopback sería la de un lector concreto, y
       eso volvería la instalación distinta en cada unidad. */
    const ips = (BAT.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || [])
      .filter(ip => ip !== '127.0.0.1')
    expect(ips, `el instalador no debe conocer la IP de ningún lector: ${ips.join(' ')}`)
      .toEqual([])
  })

  /* ⛔ Y NUNCA la credencial del aparato: hoy es la cuenta admin del lector, y
     abre enrolar, borrar y la puerta. Viaja desde CafeteriaMS a la sesión del kiosco,
     nunca en un archivo de la máquina.
     ⚠️ Se buscan las FORMAS en que acabaría aquí —una variable o un `user:pass`
     en una URL—, no la palabra "clave", que en este archivo significa *clave de
     registro* y aparece de forma legítima. */
  it('no lleva credenciales del lector', () => {
    expect(BAT, 'hay una variable que huele a credencial')
      .not.toMatch(/set\s+"?(CLAVE|USUARIO|PASSWORD|PASS|USER)\s*=/i)
    expect(BAT, 'hay un usuario:contraseña embebido')
      .not.toMatch(/https?:\/\/[^\s"]*:[^\s"/@]+@/)
  })

  /* 🚨 SIN ACENTOS a propósito: la consola de Windows no usa UTF-8 por
     omisión, así que un acento se ve roto justo cuando alguien diagnostica una
     instalación. Alguien va a querer "arreglarlos" — esto lo detiene. */
  it('no tiene acentos, que la consola de Windows rompe', () => {
    const acentuadas = BAT.match(/[áéíóúÁÉÍÓÚñÑüÜ¿¡]/g)
    expect(acentuadas, `caracteres que la consola rompe: ${[...new Set(acentuadas || [])].join(' ')}`)
      .toBe(null)
  })

  // "Instalado" no puede significar "los comandos no fallaron"
  it('comprueba que el puente responda al final', () => {
    expect(BAT).toMatch(/127\.0\.0\.1:9123\/estado/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EL ARRANQUE AUTOMATICO (30-sep-2026).

   La tarea que dejaba el instalador traia los valores por defecto de Windows:
   se detenia sola a las 72 h, no corria con bateria y nadie la reiniciaba si el
   proceso caia. Se vio leyendo la tarea real de una PC limpia. Lo que sigue
   fija las decisiones que arreglan eso; el XML en si lo prueba `tarea.test.js`.
───────────────────────────────────────────────────────────────────────── */
describe('la tarea de arranque', () => {
  const SIN_COMENTARIOS = BAT.split(/\r?\n/).filter(l => !/^\s*REM\b/i.test(l)).join('\n')

  /* 🙈 SIN VENTANA (1-oct-2026). El instalador PRUEBA wscript antes de usarlo: una política
     o el antivirus pueden bloquearlo, y registrar la tarea con algo que no corre dejaría al
     kiosco SIN puente. Si no funciona, se deja la ventana visible como antes. */
  it('prueba wscript ANTES de registrar la tarea y solo usa el modo oculto si devuelve 7 exacto', () => {
    const iSonda = SIN_COMENTARIOS.search(/WScript\.Quit 7/)
    const iCrea = SIN_COMENTARIOS.search(/schtasks\s+\/Create/i)
    expect(iSonda, 'no hay sonda de wscript').toBeGreaterThan(-1)
    expect(iSonda, 'la sonda va antes de registrar la tarea').toBeLessThan(iCrea)
    expect(SIN_COMENTARIOS).toMatch(/start "" \/wait .*wscript\.exe/i)
    expect(SIN_COMENTARIOS).toMatch(/if errorlevel 7 if not errorlevel 8 set "OCULTO=1"/)
    expect(SIN_COMENTARIOS, 'OCULTO debe partir en 0').toMatch(/set "OCULTO=0"/)
  })

  it('pide el modo oculto a tarea.js solo cuando OCULTO=1, y si no, registra la tarea con node directo', () => {
    expect(SIN_COMENTARIOS).toMatch(/if "!OCULTO!"=="1" \(\s*"!NODE_EXE!" "%~dp0tarea\.js".*--oculto "%DESTINO%\\lanzador\.vbs"/)
    const sinOculto = SIN_COMENTARIOS.match(/\) else \(\s*("!NODE_EXE!" "%~dp0tarea\.js"[^\n]*)/)?.[1] ?? ''
    expect(sinOculto, 'la rama de respaldo no lleva --oculto').not.toContain('--oculto')
    expect(sinOculto).toContain('tarea.js')
  })

  it('avisa a quien instala si el puente quedó con ventana, y dónde está el registro si quedó oculto', () => {
    expect(SIN_COMENTARIOS).toMatch(/wscript no esta disponible/)
    expect(SIN_COMENTARIOS).toMatch(/puente\.log/)
  })

  // Los parametros de `schtasks` no tienen opcion para el limite de tiempo ni la bateria
  it('se registra con el XML de tarea.js y NO con los parametros de schtasks', () => {
    expect(SIN_COMENTARIOS).toMatch(/schtasks\s+\/Create\s+\/F\s+\/TN\s+"%TAREA%"\s+\/XML/i)
    expect(SIN_COMENTARIOS, 'volvio el /SC ONLOGON de parametros: queda con el limite de 72 h')
      .not.toMatch(/\/SC\s+ONLOGON/i)
    expect(SIN_COMENTARIOS).toMatch(/tarea\.js/)
  })

  // Si Node esta en otro lugar, una ruta fija deja la tarea apuntando a la nada
  it('usa la ruta REAL de node.exe, no %ProgramFiles%\\nodejs', () => {
    expect(SIN_COMENTARIOS).toMatch(/where node\.exe/i)
    expect(SIN_COMENTARIOS).not.toMatch(/ProgramFiles%\\nodejs/i)
  })

  // /End no espera a que el proceso termine: lanzar el nuevo enseguida lo hace chocar con el puerto
  it('detiene la tarea ANTES de reemplazarla y espera a que el puerto quede libre antes de lanzarla', () => {
    const iEnd = SIN_COMENTARIOS.search(/schtasks\s+\/End/i)
    const iCreate = SIN_COMENTARIOS.search(/schtasks\s+\/Create/i)
    const iEspera = SIN_COMENTARIOS.search(/VIVO/)
    const iRun = SIN_COMENTARIOS.search(/schtasks\s+\/Run/i)
    expect(iEnd).toBeGreaterThan(-1)
    expect(iEnd, '/End va antes de /Create').toBeLessThan(iCreate)
    expect(iEspera, 'sin espera de puerto libre').toBeGreaterThan(-1)
    expect(iEspera, 'la espera va antes de /Run').toBeLessThan(iRun)
  })

  // Asi lo que se comprueba es el MISMO camino que seguira tras reiniciar
  it('arranca el puente POR LA TAREA cuando esta registrada', () => {
    expect(SIN_COMENTARIOS).toMatch(/schtasks\s+\/Run\s+\/TN\s+"%TAREA%"/i)
  })

  // Un puente que no es de la tarea no se puede reemplazar: hay que avisarlo, no dar LISTO en falso
  it('avisa si sigue corriendo un puente ajeno a la tarea', () => {
    expect(SIN_COMENTARIOS).toMatch(/NO es el de la tarea/)
  })

  it('imprime la cuenta con la que correra la tarea, para que quien instala la compare con la del kiosco', () => {
    expect(SIN_COMENTARIOS).toMatch(/CUENTA_TAREA/)
    expect(BAT).toMatch(/cuenta con la que inicia sesion el kiosco/i)
  })
})

describe('esperas y archivos', () => {
  const SIN_COMENTARIOS = BAT.split(/\r?\n/).filter(l => !/^\s*REM\b/i.test(l)).join('\n')

  /* `timeout` se niega a correr sin una consola real ("No es compatible la
     redireccion de entradas"): si TI lanza el instalador con una herramienta
     remota, el ciclo de espera se colapsa y da falsos avisos. `ping` no depende
     de eso. Se vio probando el instalador sin consola. */
  it('no usa `timeout` para esperar: falla sin consola', () => {
    expect(SIN_COMENTARIOS).not.toMatch(/\btimeout\s+\/t\b/i)
    expect(SIN_COMENTARIOS).toMatch(/ping -n 2 127\.0\.0\.1/)
  })

  // Un archivo que falte en la copia no truena en build: el puente simplemente no arranca
  it('copia todos los archivos que el puente necesita para arrancar', () => {
    const carpeta = fileURLToPath(new URL('.', import.meta.url))
    const requeridos = new Set(['index.js'])
    const pendientes = ['index.js']
    while (pendientes.length) {
      const archivo = pendientes.pop()
      const codigo = readFileSync(carpeta + archivo, 'utf8')
      for (const m of codigo.matchAll(/require\('\.\/([\w-]+)(?:\.js)?'\)/g)) {
        const dep = `${m[1]}.js`
        if (!requeridos.has(dep)) { requeridos.add(dep); pendientes.push(dep) }
      }
    }
    for (const archivo of requeridos)
      expect(BAT, `el instalador no copia ${archivo}`).toMatch(new RegExp(`copy /Y "%~dp0${archivo.replace('.', '\.')}"`))
  })

  it('tarea.js existe junto al instalador y el encabezado avisa que hay que copiarlo', () => {
    const carpeta = fileURLToPath(new URL('.', import.meta.url))
    expect(() => readFileSync(carpeta + 'tarea.js')).not.toThrow()
    expect(BAT).toMatch(/boveda\.js, tarea\.js, diagnostico\.bat y desinstalar-puente\.bat/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EL MODO PAQUETE (1-oct-2026): Instalador-Puente-CMS.exe trae su propio
   node.exe junto al .bat, y quien lo instala no necesita instalar Node.

   El camino de "Node de la maquina" sigue existiendo (instalacion suelta), asi
   que los dos conviven y hay que fijar que ninguno rompa al otro.
───────────────────────────────────────────────────────────────────────── */
describe('el modo paquete (node.exe incluido)', () => {
  const SIN_COMENTARIOS = BAT.split(/\r?\n/).filter(l => !/^\s*REM\b/i.test(l)).join('\n')
  const donde = (re) => SIN_COMENTARIOS.search(re)

  it('detecta el node.exe que viene junto al instalador', () => {
    expect(SIN_COMENTARIOS).toMatch(/if exist "%~dp0node\.exe" set "NODE_PROPIO=1"/)
  })

  // Con node.exe propio NO se mira el Node de la maquina: puede no existir, o ser otra version
  it('en modo paquete se salta la deteccion del Node de la maquina', () => {
    const iSalto = donde(/if "!NODE_PROPIO!"=="1" goto :node_listo/)
    const iWhere = donde(/where node\b/)
    expect(iSalto).toBeGreaterThan(-1)
    expect(iSalto, 'el salto va ANTES de buscar Node en el sistema').toBeLessThan(iWhere)
    expect(SIN_COMENTARIOS).toMatch(/^:node_listo$/m)
  })

  // La tarea tiene que apuntar al node.exe INSTALADO, no a la carpeta temporal del paquete
  it('instala node.exe en ProgramData y la tarea usa ESE', () => {
    expect(SIN_COMENTARIOS).toMatch(/copy \/Y "%~dp0node\.exe" "%DESTINO%\\node\\"/)
    expect(SIN_COMENTARIOS).toMatch(/set "NODE_EXE=%DESTINO%\\node\\node\.exe"/)
    // y el generador de la tarea corre con ese mismo ejecutable
    expect(SIN_COMENTARIOS).toMatch(/"!NODE_EXE!" "%~dp0tarea\.js" "!NODE_EXE!"/)
  })

  // Windows no deja sobrescribir un .exe en uso: el puente viejo se detiene ANTES de copiar
  it('detiene el puente anterior y espera el puerto ANTES de copiar node.exe', () => {
    const iEnd = donde(/schtasks\s+\/End/i)
    const iEspera = donde(/VIVO/)
    const iCopiaNode = donde(/copy \/Y "%~dp0node\.exe"/)
    expect(iEnd).toBeGreaterThan(-1)
    expect(iEnd).toBeLessThan(iCopiaNode)
    expect(iEspera).toBeLessThan(iCopiaNode)
  })

  // Un antivirus puede dejarlo copiado pero no ejecutarlo: mejor saberlo hoy que tras el reinicio
  it('comprueba que el node.exe instalado se puede ejecutar', () => {
    expect(SIN_COMENTARIOS).toMatch(/"!NODE_EXE!" --version/)
    expect(SIN_COMENTARIOS).toMatch(/no dejan ejecutar/)
  })

  it('si no se puede copiar node.exe, se detiene con un mensaje y no sigue a medias', () => {
    const bloque = SIN_COMENTARIOS.slice(donde(/copy \/Y "%~dp0node\.exe"/))
    expect(bloque.slice(0, 400)).toMatch(/if errorlevel 1[\s\S]*No se pudo copiar node\.exe[\s\S]*exit \/b 1/)
  })

  // 200 no basta: si el que contesta es el puente VIEJO, no es "listo"
  it('no da LISTO si responde un puente ajeno a la tarea', () => {
    expect(SIN_COMENTARIOS).toMatch(/if "!CODIGO!"=="200" if "!AJENO!"=="1" set "RESULTADO=AJENO"/)
    expect(SIN_COMENTARIOS).toMatch(/if "!RESULTADO!"=="LISTO"/)
  })

  it('el modo suelto sigue usando el Node de la maquina (where node.exe)', () => {
    expect(SIN_COMENTARIOS).toMatch(/where node\.exe/)
    expect(SIN_COMENTARIOS).toMatch(/Hace falta 18 o superior/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LA VERSIÓN Y EL DIAGNÓSTICO (1-oct-2026).

   Con varias unidades, "¿qué puente tiene esa PC y por qué no cobra?" no puede ser ir a
   comparar archivos a mano. El instalador calcula la versión y comprueba que la que
   RESPONDE sea la que acaba de copiar (un puente viejo que no se pudo reemplazar también
   contesta 200), y deja un diagnóstico que contesta lo demás sin tocar nada.
───────────────────────────────────────────────────────────────────────── */
describe('la versión del puente en el instalador', () => {
  const SIN_COMENTARIOS = BAT.split(/\r?\n/).filter(l => !/^\s*REM\b/i.test(l)).join('\n')

  it('copia el diagnóstico junto al puente: es lo que se corre cuando algo no cobra', () => {
    expect(SIN_COMENTARIOS).toMatch(/copy \/Y "%~dp0diagnostico\.bat" "%DESTINO%\\"/)
  })

  it('calcula la versión con --version DESPUÉS de copiar y ANTES de registrar la tarea', () => {
    const iCopia = SIN_COMENTARIOS.search(/copy \/Y "%~dp0index\.js"/)
    const iVersion = SIN_COMENTARIOS.search(/index\.js" --version/)
    const iTarea = SIN_COMENTARIOS.search(/schtasks\s+\/Create/i)
    expect(iVersion, 'no calcula la versión').toBeGreaterThan(-1)
    expect(iVersion, 'la versión se calcula antes de copiar el puente').toBeGreaterThan(iCopia)
    expect(iVersion).toBeLessThan(iTarea)
  })

  it('al final compara la versión que RESPONDE con la que se copió, y si no coincide es un puente ajeno', () => {
    expect(SIN_COMENTARIOS).toMatch(/findstr \/C:"!VERSION_INST!" "%TEMP%\\cms_estado\.txt"/)
    expect(SIN_COMENTARIOS).toMatch(/if "!CODIGO!"=="200" if "!VERSION_OK!"=="0" set "AJENO=1"/)
    // la comparación va ANTES de decidir el resultado: si fuera después, daría LISTO con un puente viejo
    expect(SIN_COMENTARIOS.search(/VERSION_OK!"=="0" set "AJENO=1"/))
      .toBeLessThan(SIN_COMENTARIOS.search(/set "RESULTADO=ERROR"/))
  })

  it('si no pudo calcular la versión avisa, pero no declara fallo por eso', () => {
    expect(SIN_COMENTARIOS).toMatch(/No se pudo calcular la version del puente/)
    expect(SIN_COMENTARIOS, 'sin versión no se puede comparar: VERSION_OK debe partir en 1')
      .toMatch(/set "VERSION_OK=1"/)
  })

  /* 🚨 La tarea corre como la cuenta que EJECUTA el instalador. Si TI lo corre con su credencial de
     administrador desde la sesión del kiosco, la tarea queda a nombre de TI y el puente no arranca con
     el usuario del kiosco, sin ningún error visible. */
  it('avisa si la cuenta de la tarea no es la de la sesión abierta en la PC, ANTES de registrarla', () => {
    const iAviso = SIN_COMENTARIOS.search(/Win32_ComputerSystem/)
    const iCrea = SIN_COMENTARIOS.search(/schtasks\s+\/Create/i)
    expect(iAviso, 'no compara con la sesión activa').toBeGreaterThan(-1)
    expect(iAviso, 'el aviso va antes de registrar la tarea').toBeLessThan(iCrea)
    expect(SIN_COMENTARIOS).toMatch(/if \/i not "!SESION_ACTIVA!"=="!CUENTA_TAREA!"/)
    expect(SIN_COMENTARIOS).toMatch(/La tarea se registrara para !CUENTA_TAREA!/)
  })

  it('el aviso NO frena la instalación: sin PowerShell o sin sesión de consola no se puede saber', () => {
    const bloque = SIN_COMENTARIOS.match(/if \/i not "!SESION_ACTIVA!"[\s\S]*?\n\)\n/)?.[0] ?? ''
    expect(bloque).not.toBe('')
    expect(bloque, 'el aviso no debe salir con exit ni pausar').not.toMatch(/\bexit\b|\bpause\b|\bgoto\b/i)
    expect(SIN_COMENTARIOS).toMatch(/2\^>nul/)   // si PowerShell falla, no ensucia la pantalla
  })

  it('imprime la versión y dónde está el diagnóstico en el mensaje de LISTO', () => {
    expect(SIN_COMENTARIOS).toMatch(/Version del puente: !VERSION_INST!/)
    expect(SIN_COMENTARIOS).toMatch(/diagnostico\.bat/)
  })
})

describe('diagnostico.bat', () => {
  const DIAG = readFileSync(fileURLToPath(new URL('./diagnostico.bat', import.meta.url)), 'latin1')
  const DIAG_SIN_REM = DIAG.split(/\r?\n/).filter(l => !/^\s*REM\b/i.test(l)).join('\n')
  /* Lo que se EJECUTA: sin los comentarios y sin el texto que se imprime con echo (un consejo como
     'schtasks /Run ...' en pantalla no es un comando, y 'del lector' no es un `del`). */
  const DIAG_EJECUTABLE = DIAG_SIN_REM.split('\n').map(l => l.replace(/\becho\b.*/i, '')).join('\n')
  const valorDe = (texto, variable) => (texto.match(new RegExp(`set "${variable}=([^"]*)"`)) || [])[1]

  /* Una herramienta de soporte que modifica cosas empeora el problema que viene a diagnosticar. */
  it('SOLO LEE: no instala, no borra, no escribe en el registro ni cambia la tarea', () => {
    for (const prohibido of [
      /reg\s+(add|delete|import)/i, /schtasks\s+\/(Create|Delete|End|Change|Run)/i, /taskkill/i, /\bsc\s+(stop|start|delete|config)/i,
      /\b(copy|xcopy|move|mkdir|rmdir|rd|ren|rename)\s/i, /powercfg/i, /netsh/i, /net\s+(user|stop|start)/i,
    ]) expect(DIAG_EJECUTABLE, `el diagnóstico no debe contener ${prohibido}`).not.toMatch(prohibido)
  })

  it('lo único que borra son sus propios archivos temporales', () => {
    // `del` solo cuenta como COMANDO al inicio de línea: 'del lector' dentro de un valor no borra nada
    const borrados = [...DIAG_EJECUTABLE.matchAll(/^\s*del\s+("[^"]+"|\S+)/gim)].map(m => m[1])
    expect(borrados.length).toBeGreaterThan(0)
    for (const b of borrados) expect(b, `borra algo que no es suyo: ${b}`).toMatch(/cms_diag|%ESTADO%/)
  })

  // El instalador y el diagnóstico deben hablar del MISMO puente: si divergen, el diagnóstico mira otra cosa
  it('mira lo mismo que instala el instalador: tarea, carpeta, origen, registro y boveda', () => {
    expect(valorDe(DIAG, 'TAREA')).toBe(valorDe(BAT, 'TAREA'))
    expect(valorDe(DIAG, 'ORIGEN_CMS')).toBe(valorDe(BAT, 'ORIGEN_CMS'))
    expect(valorDe(DIAG, 'DESTINO')).toBe(valorDe(BAT, 'DESTINO'))
    expect(DIAG).toMatch(/puente\.log/)
    expect(DIAG).toMatch(/CafeteriaMS\\puente-lector\\dispositivo\.dpapi/)
    expect(DIAG).toMatch(/127\.0\.0\.1:9123\/estado/)
  })

  it('comprueba las DOS políticas del navegador que escribe el instalador', () => {
    expect(DIAG).toMatch(/Policies\\Microsoft\\Edge\\LocalNetworkAccessAllowedForUrls/)
    expect(DIAG).toMatch(/Policies\\Google\\Chrome\\LocalNetworkAccessAllowedForUrls/)
  })

  it('distingue los fallos que se arreglan en lugares distintos: sin lector, credenciales, y lector inalcanzable', () => {
    expect(DIAG).toMatch(/aun no tiene lector configurado/)
    expect(DIAG).toMatch(/RECHAZA las credenciales/)
    expect(DIAG).toMatch(/NO alcanza al lector/)
    // y avisa que no se debe insistir con la contraseña: el lector bloquea su cuenta admin
    expect(DIAG).toMatch(/bloquea su cuenta admin/)
  })

  it('explica el último resultado -2147020576, que asusta y es el guardián descartando una orden', () => {
    expect(DIAG).toMatch(/2147020576/)
    expect(DIAG).toMatch(/guardian/i)
  })

  // En una PC con Git, "find" es el de Unix: el diagnóstico se colgaba buscando en todo el disco
  it('usa find.exe de Windows con su ruta completa', () => {
    expect(DIAG_SIN_REM).toMatch(/%SystemRoot%\\System32\\find\.exe/i)
    expect(DIAG_SIN_REM.replace(/System32\\find\.exe/gi, ''), 'queda un find sin ruta completa').not.toMatch(/\bfind\s+\/c/i)
  })

  it('no tiene acentos, que la consola de Windows rompe', () => {
    expect(DIAG.match(/[^\x00-\x7F]/g), 'caracteres que la consola rompe').toBe(null)
  })

  it('no lleva credenciales ni la IP de ningún lector', () => {
    expect(DIAG).not.toMatch(/set\s+"?(CLAVE|USUARIO|PASSWORD|PASS|USER)\s*=/i)
    const ips = (DIAG.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || []).filter(ip => ip !== '127.0.0.1')
    expect(ips, `no debe conocer la IP de ningún lector: ${ips.join(' ')}`).toEqual([])
  })

  /* Dentro de un bloque ( ... ) de un .bat, un REM con paréntesis o comillas puede cortar el bloque
     antes de tiempo y el diagnóstico seguiría "funcionando" a medias. En este archivo los REM de
     dentro de un bloque van con sangría. */
  it('ningún REM con sangría (dentro de un bloque) lleva paréntesis ni comillas', () => {
    const malos = DIAG.split(/\r?\n/).filter(l => /^\s+REM\b/i.test(l) && /[()"]/.test(l))
    expect(malos, `REM peligrosos dentro de un bloque: ${malos.join(' | ')}`).toEqual([])
  })

  it('termina con un veredicto y pide la captura completa para soporte', () => {
    expect(DIAG).toMatch(/Sin problemas a la vista/)
    expect(DIAG).toMatch(/punto\^\(s\^\) por revisar/)
    expect(DIAG).toMatch(/captura a esta ventana completa/)
  })
})


/* ─────────────────────────────────────────────────────────────────────────
   EL DESINSTALADOR (oct-2026). Es el único archivo del puente que BORRA, así que
   lo que lo acota importa más que lo que hace: se prueba que no se pase de lo que
   instaló el instalador. Un `.bat` no corre desde vitest; se probó a mano en una
   carpeta aislada (carpeta, bóveda, relanzamiento desde %TEMP% y borrado de la copia).
───────────────────────────────────────────────────────────────────────── */
describe('desinstalar-puente.bat', () => {
  const DES = readFileSync(fileURLToPath(new URL('./desinstalar-puente.bat', import.meta.url)), 'latin1')
  const DES_SIN_REM = DES.split(/\r?\n/).filter(l => !/^\s*REM\b/i.test(l)).join('\n')
  /* Lo que se EJECUTA: sin comentarios y sin el texto que se imprime con echo (el consejo de
     `reg delete` al final es texto, no un comando). */
  const DES_EJECUTABLE = DES_SIN_REM.split('\n').map(l => l.replace(/\becho\b.*/i, '')).join('\n')
  const valorDe = (texto, variable) => (texto.match(new RegExp(`set "${variable}=([^"]*)"`)) || [])[1]

  // Si borra otra carpeta u otra tarea que la que instala el instalador, borra algo ajeno
  it('quita lo MISMO que instala el instalador: tarea y carpeta', () => {
    expect(valorDe(DES, 'TAREA')).toBe(valorDe(BAT, 'TAREA'))
    expect(valorDe(DES, 'DESTINO')).toBe(valorDe(BAT, 'DESTINO'))
  })

  // Sin administrador no se puede borrar la tarea, y el guardián relanzaría el puente
  it('exige administrador antes de tocar nada', () => {
    const iAdmin = DES.indexOf('net session')
    expect(iAdmin).toBeGreaterThan(-1)
    for (const peligro of ['schtasks /Delete', 'rmdir /s', 'Stop-Process'])
      expect(iAdmin, `la comprobación de admin va DESPUÉS de ${peligro}`).toBeLessThan(DES.indexOf(peligro))
  })

  /* 🚨 La tarea se quita ANTES de detener procesos: su guardián relanza el puente cada
     minuto, y un proceso muerto con la tarea viva vuelve a aparecer. */
  it('quita la tarea ANTES de matar procesos y de borrar la carpeta', () => {
    const iTarea = DES_EJECUTABLE.indexOf('schtasks /Delete')
    expect(iTarea).toBeGreaterThan(-1)
    expect(iTarea).toBeLessThan(DES_EJECUTABLE.indexOf('Stop-Process'))
    expect(iTarea).toBeLessThan(DES_EJECUTABLE.indexOf('rmdir /s /q "%DESTINO%"'))
  })

  /* ⛔ Solo procesos node/wscript DEL PUENTE: un node.exe de otra cosa en la misma PC no se toca. */
  it('solo detiene node/wscript cuya ruta es la del puente, y no usa taskkill por nombre', () => {
    expect(DES_EJECUTABLE).not.toMatch(/taskkill/i)
    expect(DES_EJECUTABLE).toContain("Name -eq 'node.exe'")
    expect(DES_EJECUTABLE).toContain("Name -eq 'wscript.exe'")
    /* 🚨 La ruta que se compara es la INSTALADA (%DESTINO%), no el texto suelto "CafeteriaMS\puente-lector": el
       repositorio de desarrollo también se llama así y un puente corriendo desde ahí no es de la instalación. */
    expect(DES_EJECUTABLE).toContain("$d='%DESTINO%'")
    expect(DES_EJECUTABLE).not.toContain('*CafeteriaMS\\puente-lector*')
    expect(DES_EJECUTABLE, 'no debe matarse a sí mismo').toContain('ProcessId -ne $PID')
  })

  /* 🚨 La política de red local NO es solo del puente: la usan también QZ Tray (impresión) y el lector de
     huella USB. Quitarla los dejaría muertos en silencio. Solo se IMPRIME cómo, no se ejecuta. */
  it('NO borra la política del navegador: solo explica cómo quitarla', () => {
    expect(DES_EJECUTABLE).not.toMatch(/\breg\s+(add|delete)/i)
    expect(DES).toContain('reg delete "HKLM\\SOFTWARE\\Policies\\Google\\Chrome\\LocalNetworkAccessAllowedForUrls"')
    expect(DES).toContain('QZ Tray')
  })

  it('borra la bóveda del aparato en TODOS los perfiles, no solo el de quien ejecuta', () => {
    expect(DES_EJECUTABLE).toContain('for /d %%u in ("%SystemDrive%\\Users\\*")')
    expect(DES_EJECUTABLE).toContain('AppData\\Local\\CafeteriaMS\\puente-lector')
    expect(DES_EJECUTABLE).toContain('%LOCALAPPDATA%\\CafeteriaMS\\puente-lector')
  })

  it('pregunta antes de borrar, salvo con /s', () => {
    expect(DES_EJECUTABLE).toContain('choice /C SN')
    expect(DES_EJECUTABLE).toMatch(/"%~1"=="\/s"/i)
  })

  /* Una carpeta padre compartida (ProgramData\CafeteriaMS puede tener otras cosas) solo se quita si quedó vacía:
     rmdir SIN /s no borra nada con contenido. */
  it('las carpetas padre se quitan sin /s', () => {
    const lineas = DES_EJECUTABLE.split('\n').filter(l => /rmdir\s+"[^"]*CafeteriaMS"/.test(l))
    expect(lineas.length).toBeGreaterThan(0)
    for (const l of lineas) expect(l, `borra recursivo una carpeta compartida: ${l.trim()}`).not.toMatch(/\/s/)
  })

  // Un .bat no puede borrar la carpeta en la que está
  it('si corre desde la carpeta del puente se relanza desde %TEMP% y borra su copia', () => {
    expect(DES_EJECUTABLE).toContain('"%~dp0"=="%DESTINO%\\"')
    expect(DES_EJECUTABLE).toContain('%TEMP%\\cms_desinstalar_puente.bat')
    expect(DES_EJECUTABLE).toContain('del "%~f0"')
  })

  it('no tiene acentos, que la consola de Windows rompe', () => {
    const acentuadas = DES.match(/[áéíóúÁÉÍÓÚñÑüÜ¿¡]/g)
    expect(acentuadas, `caracteres que la consola rompe: ${[...new Set(acentuadas || [])].join(' ')}`).toBe(null)
  })

  it('el instalador deja una copia en la máquina', () => {
    expect(BAT).toContain('copy /Y "%~dp0desinstalar-puente.bat" "%DESTINO%\\"')
  })
})
