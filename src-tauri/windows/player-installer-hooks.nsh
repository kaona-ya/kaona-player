; Kaona Player's Windows installer (tauri.player.windows.conf.json,
; bundle.windows.nsis.installerHooks). Not Kaona Music's hook (installer-hooks.nsh):
; nothing here uninstalls an older copy.
;
; kaona-os HANDOFFS/25 §3.10 (27 Nov. 2026): a sandbox that runs the installer
; follows its last page, where « Run Kaona Player » was ticked, and the whole
; tree of the app (WebView2 and its helpers) was counted against the installer.
; The installer never starts the app on its own any more:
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
