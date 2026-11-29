@echo off
echo =============================================
echo   CafeteriaMS - Instalador QZ Tray
echo =============================================
echo.

REM 1. Descargar QZ Tray
echo [1/3] Descargando QZ Tray...
powershell -Command "Invoke-WebRequest -Uri 'https://github.com/qzind/tray/releases/download/v2.2.6/qz-tray-2.2.6-x86_64.exe' -OutFile '%TEMP%\qz-tray-setup.exe' -UseBasicParsing"
if %errorlevel% neq 0 (
    echo ERROR: No se pudo descargar QZ Tray. Verifica tu conexion a internet.
    pause
    exit /b 1
)

REM 2. Instalar QZ Tray
echo [2/3] Instalando QZ Tray (sigue el asistente)...
"%TEMP%\qz-tray-setup.exe"

REM 3. QZ Tray confia en el certificado que encuentra como override.crt en su carpeta
echo [3/3] Configurando certificado CafeteriaMS...
certutil -delstore -user Root 68c6c78e74f20a26dcc805008a4a96ea15039e22 >nul 2>&1
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Advertencia: ejecuta este archivo como administrador para registrar el certificado.
    pause
    exit /b 1
)
copy /Y "%~dp0certs\digital-certificate.txt" "%ProgramFiles%\QZ Tray\override.crt" >nul
if %errorlevel% equ 0 (
    echo Certificado registrado. Cierra y vuelve a abrir QZ Tray.
) else (
    echo ERROR: No se encontro "%ProgramFiles%\QZ Tray". Verifica que QZ Tray quedo instalado.
)

echo.
echo =============================================
echo   Instalacion completada.
echo   Reinicia QZ Tray, abre CafeteriaMS en el
echo   navegador, intenta imprimir y selecciona
echo   "Allow" + marca "Remember this decision".
echo   Despues de eso nunca volvera a preguntar.
echo =============================================
pause
