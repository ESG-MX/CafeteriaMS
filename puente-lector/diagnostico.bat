@echo off
setlocal EnableDelayedExpansion

REM ===========================================================================
REM  DIAGNOSTICO DEL PUENTE DEL LECTOR - CafeteriaMS
REM
REM  Contesta, sin tocar nada, "por que esta terminal no cobra con el lector?".
REM  Lo deja el instalador en  %ProgramData%\CafeteriaMS\puente-lector\diagnostico.bat
REM  y se puede correr con doble clic, sin administrador.
REM
REM  SOLO LEE: no instala, no borra, no escribe en el registro ni cambia la tarea.
REM  Una herramienta de soporte que modifica cosas empeora el problema que viene
REM  a diagnosticar (hay una prueba que lo vigila).
REM
REM  OJO CON LOS ACENTOS: la consola de Windows no usa UTF-8 por omision, asi que
REM  este archivo va SIN acentos a proposito.
REM ===========================================================================

set "ORIGEN_CMS=https://cafeteria.example.com"
set "DESTINO=%ProgramData%\CafeteriaMS\puente-lector"
set "TAREA=CafeteriaMS Puente del lector"
set "REGISTRO=%DESTINO%\puente.log"
set "BOVEDA=%LOCALAPPDATA%\CafeteriaMS\puente-lector\dispositivo.dpapi"
set "ESTADO=%TEMP%\cms_diag_estado.txt"
set "PROBLEMAS=0"

echo.
echo  ====================================================
echo   Diagnostico del puente del lector - CafeteriaMS
echo  ====================================================
echo   Equipo : %COMPUTERNAME%
echo   Cuenta : %USERDOMAIN%\%USERNAME%
echo   Fecha  : %DATE% %TIME%
echo.

REM --- 1. El puente responde? -------------------------------------------
echo  [1] PUENTE
set "RESPONDE=0"
curl.exe -s -m 6 -H "Origin: %ORIGEN_CMS%" http://127.0.0.1:9123/estado > "%ESTADO%" 2>nul
if not errorlevel 1 (
  findstr /C:"puente" "%ESTADO%" >nul 2>&1
  if not errorlevel 1 set "RESPONDE=1"
)
if "!RESPONDE!"=="1" (
  echo      [OK] El puente responde en 127.0.0.1:9123
  echo.
  echo      Lo que dice:
  type "%ESTADO%"
  echo.
  echo.
) else (
  echo      [FALLA] El puente NO responde.
  echo              - Si acaba de iniciar sesion, espera 1 minuto: la tarea lo levanta sola.
  echo              - Para forzarlo ahora:  schtasks /Run /TN "%TAREA%"
  echo              - Si sigue sin responder, revisa el registro de abajo.
  set /a PROBLEMAS+=1
  echo.
)

REM --- 2. Que dice del lector ---------------------------------------------
echo  [2] LECTOR
if "!RESPONDE!"=="1" (
  findstr /C:"\"dispositivo\":null" "%ESTADO%" >nul 2>&1
  if not errorlevel 1 (
    echo      [AVISO] El puente aun no tiene lector configurado.
    echo              Abre el Scanner de CafeteriaMS con la cuenta de la unidad: el navegador le
    echo              manda la configuracion. Si ya esta dado de alta en Configuracion
    echo              ^> Cobro ^> Terminal biometrica y no pasa, revisa el paso [8].
  ) else (
    findstr /C:"\"ok\":true" "%ESTADO%" >nul 2>&1
    if not errorlevel 1 (
      echo      [OK] El puente ALCANZA al lector y las credenciales sirven.
    ) else (
      findstr /C:"auth" "%ESTADO%" >nul 2>&1
      if not errorlevel 1 (
        echo      [FALLA] El lector RECHAZA las credenciales ^(usuario o contrasena^).
        echo              No insistas a ciegas: el lector bloquea su cuenta admin tras ~4 intentos.
        echo              Corrige la contrasena en CafeteriaMS: Configuracion ^> Cobro ^> Terminal biometrica.
      ) else (
        echo      [FALLA] El puente NO alcanza al lector.
        echo              Revisa el cable de red del lector, su alimentacion, y que la IP de este
        echo              equipo este en la misma red que el lector.
      )
      set /a PROBLEMAS+=1
    )
    findstr /C:"\"restaurado\":true" "%ESTADO%" >nul 2>&1
    if not errorlevel 1 echo      [INFO] El aparato salio de la boveda cifrada ^(el equipo arranco sin que CafeteriaMS se lo mandara^).
  )
) else (
  echo      [--] No se puede saber sin el puente.
)
echo.

REM --- 3. Version instalada y corriendo -----------------------------------
echo  [3] VERSION
set "NODE_EXE=%DESTINO%\node\node.exe"
if not exist "!NODE_EXE!" set "NODE_EXE=node"
set "VERSION_INST="
"!NODE_EXE!" "%DESTINO%\index.js" --version > "%TEMP%\cms_diag_ver.txt" 2>nul
if not errorlevel 1 set /p VERSION_INST=<"%TEMP%\cms_diag_ver.txt"
del "%TEMP%\cms_diag_ver.txt" >nul 2>&1
if defined VERSION_INST (
  echo      Instalada: !VERSION_INST!
  if "!RESPONDE!"=="1" (
    findstr /C:"!VERSION_INST!" "%ESTADO%" >nul 2>&1
    if not errorlevel 1 (
      echo      [OK] Es la misma que esta corriendo.
    ) else (
      echo      [AVISO] Lo que CORRE no es lo instalado ^(un puente viejo que no se reemplazo^).
      echo              Vuelve a correr el instalador como administrador.
      set /a PROBLEMAS+=1
    )
  )
) else (
  echo      [AVISO] No se pudo leer la version instalada. Puede ser un puente anterior que aun no
  echo              entiende --version, o que falte %DESTINO%. Vuelve a correr el instalador.
  set /a PROBLEMAS+=1
)
echo.

REM --- 4. La tarea de arranque --------------------------------------------
echo  [4] TAREA DE ARRANQUE  ^("%TAREA%"^)
schtasks /Query /TN "%TAREA%" >nul 2>&1
if errorlevel 1 (
  echo      [FALLA] La tarea NO existe: el puente no arrancara solo tras reiniciar.
  echo              Vuelve a correr el instalador como administrador.
  set /a PROBLEMAS+=1
) else (
  REM schtasks /V lista la tarea una vez por disparador: tiene dos, inicio de sesion y
  REM guardian. Por eso se muestran solo las 3 primeras lineas utiles.
  set "K=0"
  for /f "delims=" %%l in ('schtasks /Query /TN "%TAREA%" /FO LIST /V ^| findstr /C:"Estado:" /C:"Status:" /C:"ltimo resultado" /C:"Last Result" /C:"Ejecutar como" /C:"Run As User"') do (
    set /a K+=1
    if !K! LEQ 3 echo      %%l
  )
  REM -2147020576 es el guardian intentando arrancar la tarea cada minuto y descartandose
  REM porque el puente ya corre. Asusta y es normal.
  schtasks /Query /TN "%TAREA%" /FO LIST /V | findstr /C:"2147020576" >nul 2>&1
  if not errorlevel 1 echo      [INFO] El ultimo resultado -2147020576 es NORMAL: es el guardian descartando una orden porque el puente ya corre.
)
if exist "%DESTINO%\lanzador.vbs" (
  echo      Modo: OCULTO ^(sin ventana^)
) else (
  echo      Modo: con ventana ^(wscript no estaba disponible al instalar^)
)
echo.

REM --- 5. Procesos ---------------------------------------------------------
echo  [5] PROCESOS
echo      ^(si ves mas de un node.exe, los demas son de otros programas de esta PC^)
tasklist /FI "IMAGENAME eq node.exe" /NH 2>nul | findstr /I "node.exe"
if errorlevel 1 echo      [AVISO] No hay ningun node.exe corriendo.
echo.

REM --- 6. Boveda ------------------------------------------------------------
echo  [6] BOVEDA  ^(aparato cifrado para arrancar sin internet^)
if exist "%BOVEDA%" (
  echo      [OK] Existe el archivo cifrado.
) else (
  echo      [AVISO] No existe todavia. Se crea sola la primera vez que el lector responde bien.
  echo              Sin ella, si la PC arranca sin internet no podra cobrar por el lector.
)
echo.

REM --- 7. Permiso del navegador -------------------------------------------
echo  [7] PERMISO DE RED LOCAL DEL NAVEGADOR
set "POLITICAS=0"
reg query "HKLM\SOFTWARE\Policies\Microsoft\Edge\LocalNetworkAccessAllowedForUrls" /v 1 2>nul | findstr /C:"%ORIGEN_CMS%" >nul 2>&1
if not errorlevel 1 ( echo      [OK] Edge ) else ( echo      [FALLA] Edge: falta la politica & set /a POLITICAS+=1 )
reg query "HKLM\SOFTWARE\Policies\Google\Chrome\LocalNetworkAccessAllowedForUrls" /v 1 2>nul | findstr /C:"%ORIGEN_CMS%" >nul 2>&1
if not errorlevel 1 ( echo      [OK] Chrome ) else ( echo      [FALLA] Chrome: falta la politica & set /a POLITICAS+=1 )
if not "!POLITICAS!"=="0" (
  echo              Sin ella el navegador pregunta si deja hablar con el puente, y si lo
  echo              niegan el cobro por el lector muere en silencio. Vuelve a correr el instalador.
  set /a PROBLEMAS+=1
)
echo.

REM --- 8. Red ----------------------------------------------------------------
echo  [8] RED
echo      Direcciones IPv4 de este equipo ^(la del lector debe estar en la misma red^):
ipconfig | findstr /C:"IPv4"
set "CODIGO_CMS=000"
curl.exe -s -m 6 -o nul -w "%%{http_code}" %ORIGEN_CMS%/ > "%TEMP%\cms_diag_http.txt" 2>nul
set /p CODIGO_CMS=<"%TEMP%\cms_diag_http.txt"
del "%TEMP%\cms_diag_http.txt" >nul 2>&1
if "!CODIGO_CMS!"=="000" (
  echo      Internet / CafeteriaMS: SIN CONEXION. Con la boveda el cobro por el lector sigue; lo
  echo      cobrado se guarda y se envia cuando vuelva.
) else (
  echo      Internet / CafeteriaMS: responde ^(codigo !CODIGO_CMS!^).
)
echo.

REM --- 9. Registro ------------------------------------------------------------
echo  [9] ULTIMAS LINEAS DEL REGISTRO  ^(%REGISTRO%^)
if exist "%REGISTRO%" (
  set "N=0"
  REM find.exe con su ruta completa: en una PC con Git el find suele ser el de Unix.
  for /f %%c in ('%SystemRoot%\System32\find.exe /c /v "" ^< "%REGISTRO%"') do set "N=%%c"
  set /a SALTAR=N-15
  if !SALTAR! LSS 0 set "SALTAR=0"
  for /f "tokens=2 delims=:." %%p in ('chcp') do set "PAGINA=%%p"
  chcp 65001 >nul
  more +!SALTAR! "%REGISTRO%"
  chcp !PAGINA! >nul
) else (
  echo      [AVISO] No hay registro todavia.
)
echo.

del "%ESTADO%" >nul 2>&1

echo  ====================================================
if "!PROBLEMAS!"=="0" (
  echo   Sin problemas a la vista.
) else (
  echo   Se encontraron !PROBLEMAS! punto^(s^) por revisar ^(arriba, marcados FALLA o AVISO^).
)
echo  ====================================================
echo.
echo  Para mandarle esto a soporte: tomale captura a esta ventana completa.
echo.
pause
endlocal
