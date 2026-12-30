; Kaolu Player's Windows installer (tauri.player.windows.conf.json,
; bundle.windows.nsis.installerHooks). Not Kaona Music's hook (installer-hooks.nsh).
;
; The installer never starts the app on its own:
;
; 1. The last page's « Run » box is there, not ticked. This file is included
;    before Tauri's pages, so the define reaches MUI_PAGE_FINISH.
!define MUI_FINISHPAGE_RUN_NOTCHECKED

; 2. A silent install (/S) never starts the app, even asked to with /R:
;    Tauri's .onInstSuccess reads /R from $CMDLINE, emptied here once the
;    files are in place (nothing else reads it after this point).
;    Passive mode (/P, a progress bar and no question) is not silent: it is
;    the app's own update (plugins.updater.windows.installMode « passive »,
;    which passes /P /R), and the app comes back after it, as before.
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${Silent}
    StrCpy $CMDLINE ""
  ${EndIf}
!macroend

; 3. A copy installed under a former name of the app (« Kao Player », « Kaona Player ») has a
;    folder and an uninstall entry of its own: it goes once its shortcuts lead here. The
;    settings and the library stay where they are: their folders follow the
;    identifier (fr.lucasmoreau.kaonaplayer), not the name.

; A shortcut led to the new program, its « Start in » folder too: the former one goes.
; Like SetShortcutTarget (Tauri's utils.nsh), it uses $0 and $1.
!macro KAOLU_LEAD_SHORTCUT shortcut
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("${shortcut}", ${STGM_READWRITE})'
      ${IShellLink::SetPath} $0 '(w "$INSTDIR\${MAINBINARYNAME}.exe")'
      ${IShellLink::SetWorkingDirectory} $0 '(w "$INSTDIR")'
      ${IPersistFile::Save} $1 '("${shortcut}",1)'
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
!macroend

; A shortcut to a former program: under the new name, to the new one. `former`: that copy's
; name, `program`: its executable. $R0: its folder. IsShortcutTarget (Tauri's utils.nsh) uses $0 to $3.
!macro KAOLU_TAKE_SHORTCUT folder former program
  ${If} ${FileExists} "${folder}\${former}.lnk"
    !insertmacro IsShortcutTarget "${folder}\${former}.lnk" "$R0\${program}.exe"
    Pop $0
    ${If} $0 = 1
      ${If} ${FileExists} "${folder}\${PRODUCTNAME}.lnk"
        Delete "${folder}\${former}.lnk"
      ${Else}
        Rename "${folder}\${former}.lnk" "${folder}\${PRODUCTNAME}.lnk"
        !insertmacro KAOLU_LEAD_SHORTCUT "${folder}\${PRODUCTNAME}.lnk"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Pinned to the taskbar: Windows knows the pin by its file, which keeps its name. A pin older
; than the copy it leads to bears an earlier name: `pin` is the file's, `program` the executable's.
!macro KAOLU_TAKE_PIN folder pin program
  ${If} ${FileExists} "${folder}\${pin}.lnk"
    !insertmacro IsShortcutTarget "${folder}\${pin}.lnk" "$R0\${program}.exe"
    Pop $0
    ${If} $0 = 1
      !insertmacro KAOLU_LEAD_SHORTCUT "${folder}\${pin}.lnk"
    ${EndIf}
  ${EndIf}
!macroend

; One former copy, when there is one.
!macro KAOLU_TAKE_FORMER former program
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${former}" "InstallLocation"
  ; The registry keeps the folder between quotes.
  StrCpy $R1 $R0 1
  ${If} $R1 == '"'
    StrCpy $R0 $R0 "" 1
    StrCpy $R0 $R0 -1
  ${EndIf}
  ${If} $R0 != ""
  ${AndIf} $R0 != $INSTDIR
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    DetailPrint "${former} devient ${PRODUCTNAME} : l'ancienne copie s'en va ($R0)"
    !insertmacro KAOLU_TAKE_SHORTCUT "$SMPROGRAMS" "${former}" "${program}"
    !insertmacro KAOLU_TAKE_SHORTCUT "$DESKTOP" "${former}" "${program}"
    !insertmacro KAOLU_TAKE_PIN "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar" "Kao Player" "${program}"
    !insertmacro KAOLU_TAKE_PIN "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar" "Kaona Player" "${program}"
    ; /UPDATE: the uninstaller keeps the startup entry (startup.rs takes it over) and
    ; never offers to delete the data. It closes the former app if it still runs.
    ExecWait '"$R0\uninstall.exe" /S /UPDATE _?=$R0'
    ; With _?= the uninstaller leaves itself behind. A folder that still holds something stays.
    ${IfNot} ${FileExists} "$R0\${program}.exe"
      Delete "$R0\uninstall.exe"
      RMDir "$R0"
      DeleteRegKey HKCU "Software\${MANUFACTURER}\${former}"
    ${EndIf}
  ${EndIf}
!macroend

; The latest former name first: its shortcuts are the ones in use.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro KAOLU_TAKE_FORMER "Kao Player" "kao-player"
  !insertmacro KAOLU_TAKE_FORMER "Kaona Player" "kaona-player"
!macroend
