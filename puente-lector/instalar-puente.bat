@echo off
setlocal EnableDelayedExpansion

REM ===========================================================================
REM  INSTALADOR DEL PUENTE DEL LECTOR - CafeteriaMS
REM
REM  Deja la terminal lista para cobrar con la terminal biometrica de red:
REM    1. copia el puente (y su propio Node, si viene en el paquete) a una ruta
REM       estable,
REM    2. lo arranca al iniciar sesion (tarea programada SIN limite de tiempo),
REM    3. preautoriza el permiso de RED LOCAL del navegador.
REM
REM  Se instala IDENTICO en todas las unidades: el puente no guarda
REM  configuracion, se la manda el navegador. Ver COBRO-FACIAL.md.
REM
REM  DOS FORMAS DE ENTREGARLO:
REM   * PAQUETE (Instalador-Puente-CMS.exe, lo arma empaquetar.js): trae su
REM     propio node.exe junto a este archivo. No hay que instalar Node.
REM   * SUELTO: hay que copiar JUNTOS a la maquina: instalar-puente.bat, index.js,
REM     isapi.js, digest.js, boveda.js, tarea.js, diagnostico.bat y desinstalar-puente.bat, y la maquina necesita
REM     Node 18 o superior.
REM  En las dos, tarea.js solo se usa al instalar.
REM
REM  OJO CON LOS ACENTOS: la consola de Windows no usa UTF-8 por omision, asi
REM  que este archivo va SIN acentos a proposito. Con ellos, los mensajes se
REM  ven rotos justo cuando alguien esta diagnosticando una instalacion.
REM ===========================================================================

set "ORIGEN_CMS=https://cafeteria.example.com"
set "DESTINO=%ProgramData%\CafeteriaMS\puente-lector"
set "TAREA=CafeteriaMS Puente del lector"

echo.
echo  ====================================================
echo   Puente del lector - CafeteriaMS
echo  ====================================================
echo.

REM --- 1. Administrador -------------------------------------------------
REM La politica del navegador vive en HKLM: sin admin no se puede escribir, y
REM sin ella el cobro por aparato muere en silencio la primera vez.
net session >nul 2>&1
if errorlevel 1 (
  echo  [ERROR] Hay que ejecutarlo como ADMINISTRADOR.
  echo          Clic derecho sobre el archivo ^> "Ejecutar como administrador".
  echo.
  pause
  exit /b 1
)

REM --- 2. Node ----------------------------------------------------------
REM Con node.exe junto a este archivo (paquete) no se usa el de la maquina: la
REM version es la que se empaqueto y no depende de lo que haya instalado.
set "NODE_PROPIO=0"
if exist "%~dp0node.exe" set "NODE_PROPIO=1"
if "!NODE_PROPIO!"=="1" goto :node_listo

REM El puente no tiene dependencias, pero si necesita Node 18 o superior:
REM de ahi salen `fetch` y `node:crypto`.
where node >nul 2>&1
if errorlevel 1 (
  echo  [ERROR] Node.js no esta instalado en esta maquina.
  echo          Instala Node 18 o superior y vuelve a correr esto.
  echo.
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODE_MAYOR=%%v"
if !NODE_MAYOR! LSS 18 (
  echo  [ERROR] Node !NODE_MAYOR! es demasiado viejo. Hace falta 18 o superior.
  echo.
  pause
  exit /b 1
)
echo  [OK] Node !NODE_MAYOR! detectado.

REM Ruta REAL de node.exe: la usa la tarea de arranque. Antes se asumia
REM "%ProgramFiles%\nodejs\node.exe" aunque Node estuviera en otro lugar, y
REM tras reiniciar el puente no arrancaba, sin aviso.
set "NODE_EXE="
for /f "delims=" %%n in ('where node.exe 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%n"
if not defined NODE_EXE (
  echo  [ERROR] No se pudo ubicar node.exe.
  echo.
  pause
  exit /b 1
)
echo         !NODE_EXE!
:node_listo
if "!NODE_PROPIO!"=="1" echo  [OK] Node incluido en el paquete: no hace falta instalarlo.

REM --- 3. Detener el puente anterior -----------------------------------
REM Antes de tocar archivos: si ya habia un puente de la tarea corriendo, su
REM node.exe esta en uso y no se puede reemplazar.
REM schtasks /End NO espera a que el proceso termine: si se lanza el nuevo de
REM inmediato, encuentra el puerto ocupado, falla, y el chequeo del final
REM contestaria con el viejo que se esta apagando. Se espera a que el puerto
REM quede libre, hasta 10 s.
schtasks /End /TN "%TAREA%" >nul 2>&1
set "VIVO=1"
for /l %%i in (1,1,10) do if "!VIVO!"=="1" (
  curl.exe -s -o nul -m 1 http://127.0.0.1:9123/estado >nul 2>&1
  if errorlevel 1 (set "VIVO=0") else (ping -n 2 127.0.0.1 >nul)
)
set "AJENO=0"
if "!VIVO!"=="1" (
  set "AJENO=1"
  echo  [AVISO] Sigue corriendo un puente que NO es el de la tarea: se abrio
  echo          a mano o con un instalador anterior. Cierra su ventana de consola
  echo          y vuelve a correr este instalador.
)

REM --- 4. Copiar el puente ---------------------------------------------
REM A ProgramData y no al escritorio: la ruta tiene que sobrevivir a que
REM alguien limpie la carpeta de descargas.
if not exist "%DESTINO%" mkdir "%DESTINO%" >nul 2>&1

REM --- 4a. Permisos de la carpeta ---------------------------------------
REM La tarea ejecuta lo que hay en esta carpeta. Si otro usuario la creo antes (ProgramData
REM deja a cualquiera crear subcarpetas) seguiria siendo su dueno y podria cambiar index.js
REM o node.exe. Se toma la propiedad para Administradores y la ACL queda: SYSTEM y
REM Administradores control total, la cuenta de la tarea modificar, nadie mas.
REM Primero se CONCEDE y solo despues se quita la herencia: si el permiso a la cuenta de la
REM tarea fallara, no se corta el acceso (el puente moriria sin avisar) y se avisa.
set "ACL_OK=1"
icacls "%ProgramData%\CafeteriaMS" /setowner "*S-1-5-32-544" >nul 2>&1
icacls "%DESTINO%" /setowner "*S-1-5-32-544" /T /C >nul 2>&1
icacls "%DESTINO%" /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "%USERDOMAIN%\%USERNAME%:(OI)(CI)M" /C >nul 2>&1
if errorlevel 1 set "ACL_OK=0"
if "!ACL_OK!"=="1" (
  icacls "%DESTINO%\*" /reset /T /C >nul 2>&1
  icacls "%DESTINO%" /inheritance:r >nul 2>&1
  if errorlevel 1 set "ACL_OK=0"
)
if "!ACL_OK!"=="1" (
  echo  [OK] Carpeta protegida: solo Administradores, SYSTEM y %USERNAME%
) else (
  echo  [AVISO] No se pudieron ajustar los permisos de "%DESTINO%".
  echo          El puente funciona, pero otro usuario de esta PC podria cambiarlo.
)
copy /Y "%~dp0index.js"  "%DESTINO%\" >nul
copy /Y "%~dp0isapi.js"  "%DESTINO%\" >nul
copy /Y "%~dp0digest.js" "%DESTINO%\" >nul
copy /Y "%~dp0boveda.js" "%DESTINO%\" >nul
REM El diagnostico se queda en la maquina: es lo que se corre cuando algo no cobra.
copy /Y "%~dp0diagnostico.bat" "%DESTINO%\" >nul
REM Y el desinstalador: quitar el puente de una maquina (equipo temporal, reemplazo) no puede
REM depender de que alguien conserve el paquete.
copy /Y "%~dp0desinstalar-puente.bat" "%DESTINO%\" >nul
if not exist "%DESTINO%\index.js" (
  echo  [ERROR] No se pudo copiar el puente a "%DESTINO%".
  echo.
  pause
  exit /b 1
)
echo  [OK] Puente copiado a %DESTINO%

if "!NODE_PROPIO!"=="1" (
  if not exist "%DESTINO%\node" mkdir "%DESTINO%\node" >nul 2>&1
  copy /Y "%~dp0node.exe" "%DESTINO%\node\" >nul
  if errorlevel 1 (
    echo  [ERROR] No se pudo copiar node.exe a "%DESTINO%\node".
    echo          Si hay un puente abierto a mano, cierra su ventana y vuelve a correr esto.
    echo.
    pause
    exit /b 1
  )
  set "NODE_EXE=%DESTINO%\node\node.exe"
  REM Que se pueda EJECUTAR en esta maquina: un antivirus o una politica pueden
  REM bloquearlo, y eso es mejor saberlo ahora que tras el primer reinicio.
  "!NODE_EXE!" --version > "%TEMP%\cms_node_v.txt" 2>nul
  if errorlevel 1 (
    echo  [ERROR] Windows o el antivirus no dejan ejecutar "!NODE_EXE!".
    echo          Pide a TI que lo permita y vuelve a correr esto.
    echo.
    pause
    exit /b 1
  )
  set "NODE_VERSION="
  set /p NODE_VERSION=<"%TEMP%\cms_node_v.txt"
  del "%TEMP%\cms_node_v.txt" >nul 2>&1
  echo  [OK] Node !NODE_VERSION! instalado en %DESTINO%\node
)

REM --- 4b. Version del puente que se acaba de copiar ---------------------
REM Es una huella de sus archivos, calculada por el propio puente. Al final se compara con
REM la que RESPONDE: con varias unidades, "que puente tiene esa PC" no puede ser una
REM comparacion de archivos a mano, y un puente viejo que no se pudo reemplazar tambien
REM contesta 200.
set "VERSION_INST="
"!NODE_EXE!" "%DESTINO%\index.js" --version > "%TEMP%\cms_ver.txt" 2>nul
if not errorlevel 1 set /p VERSION_INST=<"%TEMP%\cms_ver.txt"
del "%TEMP%\cms_ver.txt" >nul 2>&1
if defined VERSION_INST (
  echo  [OK] Version del puente: !VERSION_INST!
) else (
  echo  [AVISO] No se pudo calcular la version del puente; no se podra comprobar al final.
)

REM --- 5. Arranque automatico ------------------------------------------
REM Tarea programada AL INICIAR SESION, no servicio de Windows: el puente
REM atiende al navegador de quien esta usando el kiosco y escucha solo en
REM 127.0.0.1. Un servicio como SYSTEM funcionaria igual y agrega partes
REM moviles sin comprar nada.
REM
REM Se registra con un XML que genera tarea.js y NO con los parametros de
REM `schtasks`: esos dejan los valores por defecto de Windows, que son malos
REM para un proceso que debe vivir dias --
REM   * se detiene solo a las 72 horas (nada lo vuelve a levantar),
REM   * en una laptop no corre con bateria,
REM   * si el proceso cae, nadie lo reinicia.
REM El XML quita el limite de tiempo, ignora la bateria y reinicia ante fallo.
REM Y lleva un GUARDIAN: un segundo disparador que cada minuto intenta arrancar la
REM tarea. Hace falta porque cerrar la ventana de consola mata el proceso con un
REM codigo que Windows no cuenta como fallo, y el reinicio ante fallo no actua. Si
REM el puente ya corre la orden se descarta (IgnoreNew); si murio, lo levanta.
REM Y, si wscript funciona en esta maquina, el puente corre SIN VENTANA (ver abajo).
REM
REM La tarea corre COMO LA CUENTA QUE EJECUTA ESTE INSTALADOR y solo mientras esa
REM cuenta tenga sesion: tiene que ser la del kiosco.
REM (El /End de la tarea ya se hizo arriba; con /F la tarea se reemplaza.)
set "CUENTA_TAREA=%USERDOMAIN%\%USERNAME%"

REM La tarea corre como la cuenta que EJECUTA este instalador. Si TI lo corre con su propia
REM credencial de administrador desde la sesion del kiosco, la cuenta de la tarea seria la de
REM TI y el puente no arrancaria con el usuario del kiosco, sin ningun error visible. Se
REM compara con quien tiene la sesion abierta en esta PC. Solo AVISA: sin PowerShell o sin
REM sesion de consola no se puede saber, y no se debe frenar una instalacion por eso.
set "SESION_ACTIVA="
for /f "delims=" %%u in ('powershell -NoProfile -NonInteractive -Command "(Get-CimInstance Win32_ComputerSystem).UserName" 2^>nul') do set "SESION_ACTIVA=%%u"
if defined SESION_ACTIVA if /i not "!SESION_ACTIVA!"=="!CUENTA_TAREA!" (
  echo.
  echo  [AVISO] La tarea se registrara para !CUENTA_TAREA!
  echo          pero la sesion abierta en esta PC es de !SESION_ACTIVA!.
  echo          El puente solo arranca con la cuenta de la tarea. Si el kiosco usa
  echo          !SESION_ACTIVA!, cierra esto, inicia sesion con esa cuenta y vuelve a
  echo          correr el instalador como administrador.
  echo.
)
set "XML_TAREA=%TEMP%\cms_puente_tarea.xml"
set "TAREA_OK=0"

REM Sin ventana: si wscript funciona en esta maquina, la tarea lo usa para lanzar el
REM puente OCULTO (un lanzador .vbs que espera a que node termine). Con node directo la
REM tarea abre una consola negra que alguien cierra "para limpiar", y el puente muere.
REM Se PRUEBA antes de usarlo: una politica de Windows o el antivirus pueden bloquear
REM wscript, y registrar la tarea con algo que no corre dejaria al kiosco SIN puente.
REM Si no funciona se deja la ventana visible, como antes. start /wait devuelve el codigo
REM de salida del programa (wscript es de ventanas y no espera por si solo).
set "OCULTO=0"
set "SONDA_WSH=%TEMP%\cms_wsh.vbs"
> "!SONDA_WSH!" echo WScript.Quit 7
start "" /wait "%SystemRoot%\System32\wscript.exe" //B //Nologo "!SONDA_WSH!" >nul 2>&1
if errorlevel 7 if not errorlevel 8 set "OCULTO=1"
del "!SONDA_WSH!" >nul 2>&1

if "!OCULTO!"=="1" (
  "!NODE_EXE!" "%~dp0tarea.js" "!NODE_EXE!" "%DESTINO%\index.js" "!CUENTA_TAREA!" "!XML_TAREA!" "%TAREA%" --oculto "%DESTINO%\lanzador.vbs" >nul 2>&1
) else (
  "!NODE_EXE!" "%~dp0tarea.js" "!NODE_EXE!" "%DESTINO%\index.js" "!CUENTA_TAREA!" "!XML_TAREA!" >nul 2>&1
)
if not errorlevel 1 (
  schtasks /Create /F /TN "%TAREA%" /XML "!XML_TAREA!" >nul 2>&1
  if not errorlevel 1 set "TAREA_OK=1"
)
del "!XML_TAREA!" >nul 2>&1
if "!TAREA_OK!"=="1" (
  echo  [OK] Arranca solo al iniciar sesion, sin limite de tiempo.
  echo         Se ejecuta como: !CUENTA_TAREA!
  if "!OCULTO!"=="1" (
    echo  [OK] Corre OCULTO, sin ventana. Lo que imprime queda en:
    echo         %DESTINO%\puente.log
  ) else (
    echo  [AVISO] wscript no esta disponible en esta maquina: el puente se mostrara
    echo          en una ventana negra. Si alguien la cierra, la tarea lo levanta en
    echo          cerca de un minuto, pero la ventana vuelve a aparecer.
  )
) else (
  echo  [AVISO] No se pudo registrar el arranque automatico.
  echo          El puente funciona, pero hay que abrirlo a mano tras reiniciar.
  echo          Revisa que tarea.js este junto a este instalador.
)

REM --- 6. Permiso de RED LOCAL del navegador ---------------------------
REM Desde Chromium 140 rige Local Network Access: una pagina HTTPS que llama a
REM 127.0.0.1 hace que el navegador le PREGUNTE al usuario. Concedido funciona
REM y persiste; denegado, el cobro por aparato muere en silencio -- el lector
REM pone su luz verde y CafeteriaMS no registra nada.
REM
REM SE ESCRIBEN LAS DOS CLAVES, Chrome y Edge: es del MOTOR, no de Edge, y la
REM mayoria del personal en las unidades trabaja en Chrome. La clave que falte
REM deja esa terminal sin cobrar.
REM
REM Con la URL ESPECIFICA, nunca con "*": el comodin abriria la red local a
REM cualquier sitio que se abra en esta maquina.
reg add "HKLM\SOFTWARE\Policies\Google\Chrome\LocalNetworkAccessAllowedForUrls" ^
  /v 1 /t REG_SZ /d "%ORIGEN_CMS%" /f >nul 2>&1
if errorlevel 1 (echo  [AVISO] No se pudo escribir la politica de Chrome.) else (echo  [OK] Permiso de red local: Chrome.)

reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\LocalNetworkAccessAllowedForUrls" ^
  /v 1 /t REG_SZ /d "%ORIGEN_CMS%" /f >nul 2>&1
if errorlevel 1 (echo  [AVISO] No se pudo escribir la politica de Edge.) else (echo  [OK] Permiso de red local: Edge.)

REM --- 7. Arrancarlo ya -------------------------------------------------
REM Con la tarea registrada se arranca POR LA TAREA: asi lo que se comprueba
REM abajo es el mismo camino que seguira tras reiniciar (mismo node.exe, misma
REM cuenta). Si la tarea fallo, se lanza directo para no dejar la maquina sin
REM puente, pero sin garantia de que arranque solo.
echo.
echo  Arrancando el puente...
if "!TAREA_OK!"=="1" (
  schtasks /Run /TN "%TAREA%" >nul 2>&1
) else (
  start "" /MIN "!NODE_EXE!" "%DESTINO%\index.js"
)

REM --- 8. Comprobar que responde ---------------------------------------
REM Sin esto, "instalado" significa "los comandos no fallaron", que no es lo
REM mismo que "el puente contesta". Se reintenta hasta 15 s: en una PC recien
REM instalada, con el antivirus revisando node.exe por primera vez, el primer
REM arranque tarda mas de lo que cabe en una espera fija.
set "CODIGO=000"
for /l %%i in (1,1,15) do if not "!CODIGO!"=="200" (
  curl.exe -s -o nul -w "%%{http_code}" -H "Origin: %ORIGEN_CMS%" http://127.0.0.1:9123/estado > "%TEMP%\cms_puente.txt" 2>nul
  set /p CODIGO=<"%TEMP%\cms_puente.txt"
  if not "!CODIGO!"=="200" ping -n 2 127.0.0.1 >nul
)
del "%TEMP%\cms_puente.txt" >nul 2>&1

REM Contestar 200 no basta si el que contesta es el puente VIEJO que no se pudo
REM reemplazar: eso no es "listo". Ademas del puerto que ya estaba ocupado se compara
REM la VERSION: lo que responde tiene que ser lo que se acaba de copiar.
set "VERSION_OK=1"
if "!CODIGO!"=="200" if defined VERSION_INST (
  curl.exe -s -m 5 -H "Origin: %ORIGEN_CMS%" http://127.0.0.1:9123/estado > "%TEMP%\cms_estado.txt" 2>nul
  findstr /C:"!VERSION_INST!" "%TEMP%\cms_estado.txt" >nul 2>&1
  if errorlevel 1 set "VERSION_OK=0"
  del "%TEMP%\cms_estado.txt" >nul 2>&1
)
if "!CODIGO!"=="200" if "!VERSION_OK!"=="0" set "AJENO=1"
set "RESULTADO=ERROR"
if "!CODIGO!"=="200" set "RESULTADO=LISTO"
if "!CODIGO!"=="200" if "!AJENO!"=="1" set "RESULTADO=AJENO"

echo.
if "!RESULTADO!"=="LISTO" (
  echo  ====================================================
  echo   LISTO. El puente responde en 127.0.0.1:9123
  echo  ====================================================
  echo.
  if "!TAREA_OK!"=="1" (
    echo  Arranque automatico: cuenta !CUENTA_TAREA!
    echo  Tiene que ser la cuenta con la que inicia sesion el kiosco.
    echo.
  )
  if defined VERSION_INST echo  Version del puente: !VERSION_INST!
  echo  Si algo no cobra, doble clic en:  %DESTINO%\diagnostico.bat
  echo.
  echo  Falta dar de alta el lector en CafeteriaMS:
  echo    Configuracion ^> Cobro ^> Terminal biometrica
)
if "!RESULTADO!"=="AJENO" (
  echo  ====================================================
  echo   [AVISO] Responde un puente, pero NO el que se acaba de instalar
  echo  ====================================================
  echo.
  if defined VERSION_INST echo  Se esperaba la version !VERSION_INST!.
  echo  Es el que seguia abierto a mano o de un instalador anterior. Cierra su
  echo  ventana de consola y vuelve a correr este instalador.
)
if "!RESULTADO!"=="ERROR" (
  echo  ====================================================
  echo   [ERROR] El puente NO responde ^(codigo: !CODIGO!^)
  echo  ====================================================
  echo.
  echo  Revisa si otro programa esta usando el puerto 9123:
  echo    netstat -ano ^| findstr :9123
)

echo.
echo  Verifica la politica del navegador en:
echo    chrome://policy   o   edge://policy
echo  Debe aparecer LocalNetworkAccessAllowedForUrls con %ORIGEN_CMS%
echo.
pause
endlocal
