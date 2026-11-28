// ─────────────────────────────────────────────────────────────────────────
// La TAREA PROGRAMADA que mantiene vivo al puente: se genera el XML aquí y lo
// importa `instalar-puente.bat` con `schtasks /Create /XML`.
//
// 🚨 Por qué XML y no los parámetros de `schtasks`: las opciones de abajo no
// existen como parámetros, y las que Windows pone POR DEFECTO son malas para un
// proceso que debe vivir días (leído de la tarea que dejaba el instalador):
//   · "Eliminar tarea si ejecuta durante 72:00:00" → el Programador TERMINA el
//     puente a los 3 días y nada lo vuelve a levantar. En una PC de Demo Company B, que
//     queda encendida, el cobro por la terminal moriría al tercer día sin aviso.
//   · "Detener en modo Batería / No iniciar en Batería" → en una laptop, al
//     desconectarla el puente se apaga y no regresa al volver la corriente.
//   · Sin reinicio ante fallo → si el proceso cae, nadie lo levanta.
//
// 🚨 Y `RestartOnFailure` NO basta (medido el 1-oct-2026): al CERRAR la ventana de
// consola del puente el proceso muere con 0xC000013A y Windows no lo trata como
// fallo — la tarea quedó "Listo" y no se reinició en casi 3 minutos, con la
// pantalla del Scanner diciendo "Puente del lector no conectado". Por eso hay un
// SEGUNDO disparador, el GUARDIÁN: cada minuto intenta arrancar la tarea, y como
// `MultipleInstancesPolicy = IgnoreNew` esa orden se descarta si el puente ya
// corre (no se duplica, no pelea por el puerto 9123) y solo hace algo si murió.
// Cubre cualquier forma de morir: ventana cerrada, caída o proceso terminado.
//
// 🙈 Y el puente corre SIN VENTANA cuando se puede (1-oct-2026). Con `node.exe` directo
// la tarea abre una consola negra que alguien cierra "para limpiar": el proceso muere
// y, aunque el guardián lo levanta, la ventana reaparece encima de lo que se esté
// haciendo. La tarea ejecuta entonces `wscript.exe` con un lanzador .vbs que arranca
// node en modo OCULTO y ESPERA a que termine (así la tarea sigue "En ejecución" mientras
// el puente viva, que es lo que hace funcionar a IgnoreNew y al guardián). Como ya no hay
// consola donde leer, lo que el puente imprime va a un archivo (puente.log).
// Si `wscript` no está disponible (política, antivirus) el instalador lo detecta y deja
// la ventana visible, como antes: un puente con ventana es mejor que ninguno.
//
// Se genera con Node (que el instalador ya exige) y no con PowerShell, que una
// política o el antivirus pueden bloquear. Sin dependencias.
// ─────────────────────────────────────────────────────────────────────────
const fs = require('node:fs')
const path = require('node:path')

const NOMBRE = 'CafeteriaMS Puente del lector'

/* `wscript.exe` de ESTA máquina (la ruta sale de SystemRoot, no se supone C:\Windows). */
const WSCRIPT = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe')
const TOPE_LOG = 1048576   // 1 MB: pasado esto el registro se guarda como .old y se empieza otro

/* Cada cuánto el guardián comprueba que el puente siga vivo. Un minuto, no cinco:
   el navegador recupera lo que el lector registró en los últimos 2 minutos al
   volver el puente (esRancio), así que con un hueco de ~1 min nada de lo
   registrado durante la caída se pierde; con 5 sí. Cuesta casi nada: con el
   puente vivo la orden se descarta (IgnoreNew). */
const INTERVALO_GUARDIAN = 'PT1M'
/* Fecha de arranque del guardián: tiene que existir y estar en el pasado para que
   empiece a repetirse de inmediato. */
const INICIO_GUARDIAN = '2026-01-01T00:00:00'

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/* `usuario` es DOMINIO\cuenta: la tarea solo corre cuando ESA cuenta tiene
   sesión (InteractiveToken). Tiene que ser la del kiosco; el instalador lo
   imprime para que quien instala lo vea. */
function xmlDeTarea({ node, index, usuario, nombre = NOMBRE, lanzador }) {
  if (!node || !index || !usuario) throw new Error('Faltan node, index o usuario')
  /* Con lanzador la tarea ejecuta wscript (oculto); sin él, node directo (ventana visible). */
  const comando = lanzador ? WSCRIPT : node
  const argumentos = lanzador ? `//B //Nologo "${esc(lanzador)}"` : `"${esc(index)}"`
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Puente del lector de CafeteriaMS: une la terminal biometrica con el navegador del kiosco.</Description>
    <URI>\\${esc(nombre)}</URI>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${esc(usuario)}</UserId>
    </LogonTrigger>
    <TimeTrigger>
      <Repetition>
        <Interval>${INTERVALO_GUARDIAN}</Interval>
      </Repetition>
      <StartBoundary>${INICIO_GUARDIAN}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${esc(usuario)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${esc(comando)}</Command>
      <Arguments>${argumentos}</Arguments>
    </Exec>
  </Actions>
</Task>
`
}

/* El lanzador oculto. Va en VBScript porque `wscript.exe` viene con Windows y puede abrir
   un proceso con la ventana oculta; node.exe (firmado, sin tocar) no puede ocultarse solo.

   🔑 `Run(..., 0, True)`: 0 = ventana oculta, True = ESPERAR. Sin esperar, wscript termina
   al instante, la tarea pasaría a "Listo" con el puente aún vivo y el guardián lanzaría
   otro cada minuto (que chocaría con el puerto 9123).
   🔑 `cmd /d /s /c "..."` es para poder redirigir la salida al registro: con /s, cmd quita
   SOLO las comillas de afuera y respeta las de cada ruta (que puede llevar espacios).
   🔑 El código de salida de node se devuelve con WScript.Quit, para que la tarea vea el mismo
   resultado que vería sin el lanzador.
   Los problemas con el registro (disco lleno, sin permiso) se ignoran: no pueden impedir
   que el puente arranque. */
function vbsDeLanzador({ node, index, registro }) {
  for (const [nombre, valor] of [['node', node], ['index', index], ['registro', registro]]) {
    if (!valor) throw new Error(`Falta ${nombre}`)
    /* Una ruta de Windows no puede llevar comillas; si llegara una, rompería el literal
       de VBScript y dejaría un lanzador que no arranca nada. */
    if (/["\r\n]/.test(valor)) throw new Error(`La ruta de ${nombre} trae caracteres no válidos`)
  }
  return [
    "' Lanzador OCULTO del puente del lector de CafeteriaMS. Lo genera tarea.js al instalar.",
    "' No editar a mano: se reescribe cada vez que se corre el instalador.",
    'Option Explicit',
    'Dim sh, fso, q, nodeExe, indexJs, registro, f, codigo',
    'q = Chr(34)',
    `nodeExe = "${node}"`,
    `indexJs = "${index}"`,
    `registro = "${registro}"`,
    'Set sh = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'On Error Resume Next',
    'If fso.FileExists(registro) Then',
    `  If fso.GetFile(registro).Size > ${TOPE_LOG} Then`,
    '    If fso.FileExists(registro & ".old") Then fso.DeleteFile registro & ".old", True',
    '    fso.MoveFile registro, registro & ".old"',
    '  End If',
    'End If',
    'Set f = fso.OpenTextFile(registro, 8, True)',
    'f.WriteLine "=== arranque " & Now & " ==="',
    'f.Close',
    'On Error GoTo 0',
    'codigo = sh.Run("cmd.exe /d /s /c " & q & q & nodeExe & q & " " & q & indexJs & q & " >> " & q & registro & q & " 2>&1" & q, 0, True)',
    'WScript.Quit codigo',
    '',
  ].join('\r\n')
}

/* UTF-16 LE con BOM: wscript lo lee, y así una ruta con acentos (el usuario de Windows
   puede llamarse "Juan Ñandú") no se corrompe como pasaría con ANSI. */
function escribirVbs(ruta, datos) {
  fs.writeFileSync(ruta, Buffer.from('\ufeff' + vbsDeLanzador(datos), 'utf16le'))
}

/* Windows exporta y lee estas tareas en UTF-16 LE con BOM: se escribe igual para
   no depender de cómo trate `schtasks` otras codificaciones. */
function escribirXml(ruta, datos) {
  fs.writeFileSync(ruta, Buffer.from('﻿' + xmlDeTarea(datos), 'utf16le'))
}

/* Uso (lo llama el .bat):
     node tarea.js <node.exe> <index.js> <DOMINIO\usuario> <salida.xml> [nombre] [--oculto <lanzador.vbs>]
   Con --oculto escribe también el lanzador y la tarea lo usa; el registro (puente.log) queda
   junto al lanzador. Sin él, la tarea ejecuta node directo, con ventana. */
if (require.main === module) {
  const args = process.argv.slice(2)
  let lanzador
  const i = args.indexOf('--oculto')
  if (i !== -1) { lanzador = args[i + 1]; args.splice(i, 2) }
  const [node, index, usuario, salida, nombre] = args
  try {
    if (!salida) throw new Error('Falta la ruta de salida')
    if (i !== -1 && !lanzador) throw new Error('--oculto necesita la ruta del lanzador')
    if (lanzador) {
      /* `path` de ESTA plataforma, no path.win32: en Windows es lo mismo, y con path.win32 una ruta
         POSIX (la del CI, que corre en Linux) salía convertida a '\\tmp\\...' y dejaba de coincidir con
         la carpeta real del lanzador. (WSCRIPT sí es path.win32: va dentro del XML, que es de Windows.) */
      const registro = path.join(path.dirname(lanzador), 'puente.log')
      escribirVbs(lanzador, { node, index, registro })
    }
    escribirXml(salida, { node, index, usuario, nombre: nombre || NOMBRE, lanzador })
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}

module.exports = { xmlDeTarea, escribirXml, vbsDeLanzador, escribirVbs, NOMBRE, INTERVALO_GUARDIAN, INICIO_GUARDIAN, WSCRIPT, TOPE_LOG }
