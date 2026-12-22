; Removes MemGUI 1.x (Electron), which lives in another folder and would stay
; installed next to this version. "--updated" makes its uninstaller keep the
; user data in %APPDATA%\MemGUI. If it fails, the old app stays and the
; installation goes on.
!define ELECTRON_GUID "e65ea6ef-0ed6-5a10-988e-72aea9d55520"

!macro NSIS_HOOK_PREINSTALL
  Push $R0
  Push $R1
  ReadRegStr $R0 HKCU "Software\${ELECTRON_GUID}" "InstallLocation"
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\Uninstall MemGUI.exe"
    DetailPrint "Removing MemGUI 1.x"
    InitPluginsDir
    ; It runs from a copy, since it deletes its own folder.
    CopyFiles /SILENT "$R0\Uninstall MemGUI.exe" "$PLUGINSDIR\electron-uninstaller.exe"
    ExecWait '"$PLUGINSDIR\electron-uninstaller.exe" /S /KEEP_APP_DATA /currentuser --updated _?=$R0' $R1
    DetailPrint "MemGUI 1.x uninstaller exit code: $R1"
    ClearErrors
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend
