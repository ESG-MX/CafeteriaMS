@echo off
setlocal EnableDelayedExpansion

REM ===========================================================================
REM  PERMISO DEL NAVEGADOR PARA EL LECTOR DE HUELLA - CafeteriaMS
REM
REM  CafeteriaMS corre en internet y el lector de huella (DigitalPersona) corre en esta
REM  misma laptop. Desde Chromium 140 rige Local Network Access: para que una
REM  pagina de internet hable con un programa de la laptop, el navegador PIDE
REM  PERMISO. Si alguien da "Bloquear", el navegador lo recuerda y la huella
REM  deja de leer en esta maquina, con un aviso que manda a revisar el servicio
REM  del lector, que esta bien. Esto deja el permiso puesto: no pregunta nunca.
REM
REM  Es el mismo paso que ya hace el instalador del lector facial
REM  (puente-lector\instalar-puente.bat), con la MISMA posicion (1) y la MISMA
REM  URL: correr los dos en la misma laptop no se pisa.
REM
REM  Uso (como ADMINISTRADOR):
REM    instalar-permiso-huella.bat           solo produccion
REM    instalar-permiso-huella.bat pruebas   produccion + sitio de pruebas
REM
REM  OJO CON LOS ACENTOS: la consola de Windows no usa UTF-8 por omision, asi
REM  que este archivo va SIN acentos a proposito.
REM ===========================================================================

set "ORIGEN_CMS=https://cafeteria.example.com"
set "ORIGEN_PRUEBAS=https://cms-pruebas-demo.azurewebsites.net"

echo.
echo  ====================================================
echo   Permiso del navegador para el lector de huella - CafeteriaMS
echo  ====================================================
echo.

REM --- 1. Administrador -------------------------------------------------
REM La politica vive en HKLM (por maquina): sin admin no se puede escribir.
net session >nul 2>&1
if errorlevel 1 (
  echo  [ERROR] Hay que ejecutarlo como ADMINISTRADOR.
  echo          Clic derecho sobre el archivo ^> "Ejecutar como administrador".
  echo.
  pause
  exit /b 1
)

REM --- 2. Produccion, posicion 1 ----------------------------------------
REM SE ESCRIBEN LAS DOS CLAVES, Chrome y Edge: la regla es del MOTOR, no de
REM Edge. La clave que falte deja esa terminal expuesta al dialogo.
REM Con la URL ESPECIFICA, nunca con "*": el comodin abriria la red local a
REM cualquier sitio que se abra en esta maquina.
REM La posicion 1 es la que usa el instalador del facial, con la misma URL:
REM cambiar una sin la otra le quitaria el permiso al facial.
reg add "HKLM\SOFTWARE\Policies\Google\Chrome\LocalNetworkAccessAllowedForUrls" ^
  /v 1 /t REG_SZ /d "%ORIGEN_CMS%" /f >nul 2>&1
if errorlevel 1 (echo  [AVISO] No se pudo escribir la politica de Chrome.) else (echo  [OK] Chrome: %ORIGEN_CMS%)

reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\LocalNetworkAccessAllowedForUrls" ^
  /v 1 /t REG_SZ /d "%ORIGEN_CMS%" /f >nul 2>&1
if errorlevel 1 (echo  [AVISO] No se pudo escribir la politica de Edge.) else (echo  [OK] Edge: %ORIGEN_CMS%)

REM --- 3. Pruebas, posicion 2, SOLO si se pide --------------------------
REM Una laptop de operacion nunca debe quedar autorizada para el sitio de
REM pruebas: por eso va aparte y solo con el argumento "pruebas".
if /i "%~1"=="pruebas" (
  reg add "HKLM\SOFTWARE\Policies\Google\Chrome\LocalNetworkAccessAllowedForUrls" ^
    /v 2 /t REG_SZ /d "%ORIGEN_PRUEBAS%" /f >nul 2>&1
  if errorlevel 1 (echo  [AVISO] No se pudo escribir la politica de pruebas en Chrome.) else (echo  [OK] Chrome: %ORIGEN_PRUEBAS%)

  reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\LocalNetworkAccessAllowedForUrls" ^
    /v 2 /t REG_SZ /d "%ORIGEN_PRUEBAS%" /f >nul 2>&1
  if errorlevel 1 (echo  [AVISO] No se pudo escribir la politica de pruebas en Edge.) else (echo  [OK] Edge: %ORIGEN_PRUEBAS%)
)

echo.
echo  ====================================================
echo   LISTO
echo  ====================================================
echo.
echo  1. Cierra y vuelve a abrir el navegador (o en edge://policy
echo     da clic en "Volver a cargar directivas").
echo  2. Verifica en edge://policy  o  chrome://policy  que aparezca
echo     LocalNetworkAccessAllowedForUrls con la URL de CafeteriaMS.
echo  3. Abre el Scanner, pestana Huella, y cobra con un dedo registrado.
echo.
echo  Es normal que el navegador diga "Su organizacion administra el
echo  explorador": es por esta politica.
echo.
pause
endlocal
