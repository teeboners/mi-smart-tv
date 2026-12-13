@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0node_modules\electron\dist\electron.exe" (
  echo Falta Electron. Ejecuta npm.cmd ci en esta carpeta.
  pause
  exit /b 1
)
rem Electron necesita lectura y ejecucion para sus procesos aislados en Windows.
rem Se aplica solo a su carpeta; no cambia permisos del escritorio ni del sistema.
icacls "%~dp0node_modules\electron\dist" /grant "*S-1-15-2-1:(OI)(CI)(RX)" >nul
if errorlevel 1 (
  echo Windows no permitio preparar el acceso a Electron.
  echo Abre este archivo con doble clic desde tu sesion de Windows.
  pause
  exit /b 1
)
start "" /D "%~dp0" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
endlocal
