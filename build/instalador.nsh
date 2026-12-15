; Al desinstalar se pregunta si borrar también Android. Al actualizar (el instalador nuevo quita la versión anterior) no se toca nada.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Borrar también Android, las apps que instalaste en la TV y sus datos?$\r$\n$\r$\nSi eliges No, quedan guardados por si vuelves a instalar Mi Smart TV." /SD IDNO IDNO conservar
      nsExec::Exec '"$LOCALAPPDATA\MiSmartTV\android\platform-tools\adb.exe" kill-server'
      RMDir /r "$LOCALAPPDATA\MiSmartTV"
      RMDir /r "$PROFILE\.android\avd\MiSmartTV.avd"
      Delete "$PROFILE\.android\avd\MiSmartTV.ini"
      RMDir /r "$APPDATA\simulador-gtv"
    conservar:
  ${endIf}
!macroend
