; Kaona Music's Windows installer (tauri.windows.conf.json,
; bundle.windows.nsis.installerHooks).
;
; Until 0.2.37 the app was installed as « Kaona » (its productName then), in
; %LOCALAPPDATA%\Kaona, with a « Kaona » Start menu entry. Under its new name
; NSIS installs it in a folder of its own: that old copy would stay beside it.
; It is uninstalled first, silently. Its data stay: they follow the identifier
; (fr.lucasmoreau.kaona, in %APPDATA% and %LOCALAPPDATA%), not the name, and a
; silent uninstall never ticks « delete the app's data ».

; kaona-os HANDOFFS/25 §3.10 (27 Nov. 2026), as for Kaona Player
; (player-installer-hooks.nsh): the installer never starts the app on its own.
; The last page's « Run » box is there, not ticked (this file is included
; before Tauri's pages), and a silent install (/S) starts nothing even with /R
; (Tauri's .onInstSuccess reads /R from $CMDLINE, emptied below). The app's own
; update is passive (/P /R), not silent: the app comes back after it.
!define MUI_FINISHPAGE_RUN_NOTCHECKED

!macro NSIS_HOOK_POSTINSTALL
  ${If} ${Silent}
    StrCpy $CMDLINE ""
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Kaona" "InstallLocation"
  ; The registry keeps the folder between quotes.
  StrCpy $R1 $R0 1
  ${If} $R1 == '"'
    StrCpy $R0 $R0 "" 1
    StrCpy $R0 $R0 -1
  ${EndIf}
  ${If} $R0 != ""
  ${AndIf} $R0 != $INSTDIR
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    DetailPrint "Kaona devient Kaona Music : l'ancienne copie s'en va ($R0)"
    ExecWait '"$R0\uninstall.exe" /S _?=$R0'
    ; With _?= the uninstaller leaves itself behind.
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  ${EndIf}
!macroend
