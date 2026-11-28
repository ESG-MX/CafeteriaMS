@echo off
setlocal EnableDelayedExpansion

REM ===========================================================================
REM  DESINSTALADOR DEL PUENTE DEL LECTOR - CafeteriaMS
REM
REM  Deshace lo que hizo instalar-puente.bat:
REM    1. quita la tarea programada (y con ella el guardian que la relanza),
REM    2. detiene el puente y su lanzador oculto,
REM    3. borra  %ProgramData%\CafeteriaMS\puente-lector  (puente, su Node, el registro),
REM    4. borra la BOVEDA  %LOCALAPPDATA%\CafeteriaMS\puente-lector  de cada usuario de la
REM       maquina: ahi esta el aparato CON SU CONTRASENA, cifrado.
REM
REM  LO QUE NO TOCA, a proposito:
REM    * La politica de red local del navegador (LocalNetworkAccessAllowedForUrls).
REM      No es solo del puente: tambien la usan QZ Tray (impresion) y el lector de
REM      huella USB. Quitarla dejaria esas dos cosas muertas en silencio. Si de
REM      verdad hay que quitarla, el final de este archivo dice como.
REM    * Nada en CafeteriaMS ni en el lector: dar de baja el aparato es de Configuracion.
REM
REM  Uso:  clic derecho ^> Ejecutar como administrador.  Pregunta antes de borrar.
REM        desinstalar-puente.bat /s   no pregunta (para quien ya lo decidio).
REM
REM  Se puede correr desde cualquier carpeta; el instalador tambien deja una copia
REM  en %ProgramData%\CafeteriaMS\puente-lector\. Si corre DESDE esa carpeta se copia a
REM  %TEMP% y se relanza: un .bat no puede borrar la carpeta en la que esta.
REM
REM  OJO CON LOS ACENTOS: la consola de Windows no usa UTF-8 por omision, asi que
REM  este archivo va SIN acentos a proposito.
REM ===========================================================================

set "DESTINO=%ProgramData%\CafeteriaMS\puente-lector"
set "TAREA=CafeteriaMS Puente del lector"
set "SILENCIOSO=0"
if /i "%~1"=="/s" set "SILENCIOSO=1"
if /i "%~2"=="/s" set "SILENCIOSO=1"
set "AVISOS=0"

echo.
echo  ====================================================
echo   Desinstalar el puente del lector - CafeteriaMS
echo  ====================================================
echo.

REM --- 1. Administrador -------------------------------------------------
REM Borrar la tarea y matar un proceso de otra sesion exige administrador. Sin esto
REM la tarea seguiria viva y el guardian relanzaria el puente en un minuto.
net session >nul 2>&1
if errorlevel 1 (
  echo  [ERROR] Hay que ejecutarlo como ADMINISTRADOR.
  echo          Clic derecho sobre el archivo ^> "Ejecutar como administrador".
  echo.
  pause
  exit /b 1
)

REM --- 2. Si estamos DENTRO de la carpeta que se va a borrar, relanzarse desde %TEMP%
if /i "%~dp0"=="%DESTINO%\" (
  set "COPIA=%TEMP%\cms_desinstalar_puente.bat"
  copy /Y "%~f0" "!COPIA!" >nul 2>&1
  if not exist "!COPIA!" (
    echo  [ERROR] No se pudo copiar el desinstalador a %TEMP%.
    echo          Copia este archivo a otra carpeta y vuelve a correrlo desde ahi.
    echo.
    pause
    exit /b 1
  )
  start "" cmd /c ""!COPIA!" %~1 --desde-temp"
  exit /b 0
)
set "ES_COPIA=0"
if /i "%~1"=="--desde-temp" set "ES_COPIA=1"
if /i "%~2"=="--desde-temp" set "ES_COPIA=1"

REM --- 3. Que hay y que se va a borrar ----------------------------------
set "HAY_TAREA=0"
schtasks /Query /TN "%TAREA%" >nul 2>&1
if not errorlevel 1 set "HAY_TAREA=1"
set "HAY_CARPETA=0"
if exist "%DESTINO%" set "HAY_CARPETA=1"
set "HAY_BOVEDA=0"
for /d %%u in ("%SystemDrive%\Users\*") do if exist "%%u\AppData\Local\CafeteriaMS\puente-lector" set "HAY_BOVEDA=1"
if exist "%LOCALAPPDATA%\CafeteriaMS\puente-lector" set "HAY_BOVEDA=1"

if "!HAY_TAREA!!HAY_CARPETA!!HAY_BOVEDA!"=="000" (
  echo  No hay nada que quitar: no existe la tarea, ni la carpeta del puente, ni la boveda.
  echo.
  if "!ES_COPIA!"=="1" del "%~f0" >nul 2>&1
  pause
  exit /b 0
)

echo  Se va a quitar de ESTA maquina:
if "!HAY_TAREA!"=="1"   echo    - La tarea programada "%TAREA%" y el puente en ejecucion
if "!HAY_CARPETA!"=="1" echo    - %DESTINO%
if "!HAY_BOVEDA!"=="1"  echo    - La BOVEDA cifrada del aparato ^(guarda la IP y la CONTRASENA del lector^)
echo.
echo  No se toca la politica del navegador (la usan tambien QZ Tray y el lector de huella).
echo.

if "!SILENCIOSO!"=="0" (
  echo  Despues de esto el kiosco NO podra cobrar con el lector hasta reinstalar el puente.
  choice /C SN /N /M "  Continuar? (S = si, N = no): "
  if errorlevel 2 (
    echo.
    echo  Cancelado. No se cambio nada.
    echo.
    if "!ES_COPIA!"=="1" del "%~f0" >nul 2>&1
    pause
    exit /b 0
  )
)
echo.

REM --- 4. La tarea PRIMERO ----------------------------------------------
REM Antes de matar nada: su guardian intenta arrancar el puente cada minuto, asi que
REM un proceso muerto con la tarea viva vuelve a aparecer.
if "!HAY_TAREA!"=="1" (
  schtasks /End /TN "%TAREA%" >nul 2>&1
  schtasks /Delete /TN "%TAREA%" /F >nul 2>&1
  schtasks /Query /TN "%TAREA%" >nul 2>&1
  if errorlevel 1 (
    echo  [OK] Tarea programada quitada.
  ) else (
    echo  [AVISO] No se pudo quitar la tarea "%TAREA%": el puente volveria a arrancar.
    set /a AVISOS+=1
  )
)

REM --- 5. Detener lo que quede corriendo --------------------------------
REM SOLO procesos node/wscript cuya ruta es la CARPETA INSTALADA (%DESTINO%), no cualquiera que
REM contenga "CafeteriaMS\puente-lector": el repositorio de desarrollo tambien se llama asi.
REM Un node.exe de otra cosa en esta PC no se toca. El propio PowerShell se excluye.
if "!HAY_CARPETA!"=="1" (
  powershell -NoProfile -NonInteractive -Command "$d='%DESTINO%'; Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'wscript.exe') -and $_.ProcessId -ne $PID -and (($_.CommandLine -like ('*' + $d + '*')) -or ($_.ExecutablePath -like ($d + '*'))) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
)
REM Esperar a que el puerto quede libre, hasta 10 s (Stop-Process no espera a que el SO lo suelte).
set "VIVO=1"
for /l %%i in (1,1,10) do if "!VIVO!"=="1" (
  curl.exe -s -o nul -m 1 http://127.0.0.1:9123/estado >nul 2>&1
  if errorlevel 1 (set "VIVO=0") else (ping -n 2 127.0.0.1 >nul)
)
if "!VIVO!"=="1" (
  echo  [AVISO] Algo sigue contestando en 127.0.0.1:9123. Puede ser un puente abierto a mano
  echo          desde otra carpeta: cierra su ventana de consola.
  set /a AVISOS+=1
) else (
  echo  [OK] El puente ya no esta en ejecucion.
)

REM --- 6. La carpeta del puente -----------------------------------------
if "!HAY_CARPETA!"=="1" (
  rmdir /s /q "%DESTINO%" >nul 2>&1
  if exist "%DESTINO%" (
    ping -n 3 127.0.0.1 >nul
    rmdir /s /q "%DESTINO%" >nul 2>&1
  )
  if exist "%DESTINO%" (
    echo  [AVISO] No se pudo borrar "%DESTINO%" por completo ^(algo la tiene abierta^).
    echo          Cierra lo que la use, o reinicia, y borrala a mano.
    set /a AVISOS+=1
  ) else (
    echo  [OK] Carpeta del puente borrada.
  )
  REM La carpeta padre solo se quita si quedo vacia: rmdir sin /s no borra nada con contenido.
  rmdir "%ProgramData%\CafeteriaMS" >nul 2>&1
)

REM --- 7. La boveda de cada usuario --------------------------------------
REM Vive en el perfil de la cuenta que corria el puente, que puede NO ser la que
REM ejecuta este desinstalador (TI lo corre con su credencial). Por eso se recorren
REM todos los perfiles y no solo %LOCALAPPDATA%. Es el dato mas delicado: el aparato
REM con su contrasena.
if "!HAY_BOVEDA!"=="1" (
  for /d %%u in ("%SystemDrive%\Users\*") do (
    if exist "%%u\AppData\Local\CafeteriaMS\puente-lector" (
      rmdir /s /q "%%u\AppData\Local\CafeteriaMS\puente-lector" >nul 2>&1
      rmdir "%%u\AppData\Local\CafeteriaMS" >nul 2>&1
    )
  )
  if exist "%LOCALAPPDATA%\CafeteriaMS\puente-lector" (
    rmdir /s /q "%LOCALAPPDATA%\CafeteriaMS\puente-lector" >nul 2>&1
    rmdir "%LOCALAPPDATA%\CafeteriaMS" >nul 2>&1
  )
  set "QUEDA_BOVEDA=0"
  for /d %%u in ("%SystemDrive%\Users\*") do if exist "%%u\AppData\Local\CafeteriaMS\puente-lector" set "QUEDA_BOVEDA=1"
  if exist "%LOCALAPPDATA%\CafeteriaMS\puente-lector" set "QUEDA_BOVEDA=1"
  if "!QUEDA_BOVEDA!"=="1" (
    echo  [AVISO] No se pudo borrar la boveda del aparato en alguno de los perfiles.
    set /a AVISOS+=1
  ) else (
    echo  [OK] Boveda del aparato borrada.
  )
)

echo.
if "!AVISOS!"=="0" (
  echo  ====================================================
  echo   LISTO. El puente quedo desinstalado.
  echo  ====================================================
) else (
  echo  ====================================================
  echo   TERMINO CON !AVISOS! AVISO^(S^): revisa los mensajes de arriba.
  echo  ====================================================
)
echo.
echo  Para reinstalarlo: Instalador-Puente-CMS.exe ^(como administrador^).
echo  Falta, si aplica, dar de baja el aparato en CafeteriaMS: Configuracion ^> Cobro.
echo.
echo  Si de verdad hay que quitar la politica del navegador ^(ojo: QZ Tray y el
echo  lector de huella dejarian de funcionar^), en una consola de administrador:
echo    reg delete "HKLM\SOFTWARE\Policies\Google\Chrome\LocalNetworkAccessAllowedForUrls" /f
echo    reg delete "HKLM\SOFTWARE\Policies\Microsoft\Edge\LocalNetworkAccessAllowedForUrls" /f
echo.
if "!ES_COPIA!"=="1" (
  pause
  endlocal
  REM Borrarse a si mismo: la copia en %TEMP% ya cumplio.
  (goto) 2>nul & del "%~f0"
)
pause
endlocal
