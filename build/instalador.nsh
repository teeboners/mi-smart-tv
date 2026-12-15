; Quien instala con la ventana aceptó ahí la licencia de Google (licencia.txt): la TV baja Android apenas se abre, sin volver a
; preguntar. Se anota la carpeta del instalador porque los archivos de Google pueden venir junto a él (ver componentes.js).
!macro customInstall
  ${ifNot} ${Silent}
  ${andIfNot} ${isUpdated}
    CreateDirectory "$LOCALAPPDATA\MiSmartTV"
    FileOpen $0 "$LOCALAPPDATA\MiSmartTV\licencia-aceptada.txt" w
    FileWriteUTF16LE $0 "$EXEDIR"
    FileClose $0
  ${endIf}
  ; copia del instalador (113 MB) que electron-builder guarda para un actualizador automático que esta TV no tiene
  RMDir /r "$LOCALAPPDATA\simulador-gtv-updater"
!macroend

; Al desinstalar se pregunta si borrar también Android. electron-builder sigue en modo silencioso aunque se haya abierto con
; ventana, así que se mira si de verdad se pidió /S: es lo que usa el instalador nuevo al actualizar, y ahí no se toca nada.
!macro customUnInstall
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/S" $R1
  ${if} ${Errors}
    ; si la TV estaba abierta, Android sigue encendido sin ventana; al cerrarlo, Windows tarda casi 1 s en soltar sus archivos
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "$$tv = @(Get-NetTCPConnection -LocalPort 5580 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $$_.OwningProcess }) + @(Get-Process | Where-Object Path -like '$LOCALAPPDATA\MiSmartTV\*'); if ($$tv) { $$tv | Stop-Process -Force; Start-Sleep 3 }"`
    Pop $R0
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Borrar también Android, las apps que instalaste en la TV y sus datos?$\r$\n$\r$\nSi eliges No, quedan guardados por si vuelves a instalar Mi Smart TV." IDNO conservar
      RMDir /r "$LOCALAPPDATA\MiSmartTV"
      RMDir /r "$PROFILE\.android\avd\MiSmartTV.avd"
      Delete "$PROFILE\.android\avd\MiSmartTV.ini"
      RMDir /r "$APPDATA\simulador-gtv"
    conservar:
  ${endIf}
!macroend
