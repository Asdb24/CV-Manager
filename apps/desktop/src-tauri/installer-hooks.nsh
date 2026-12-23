; Hooks of the per-user installer (docs/architecture/PACKAGING.md, section 9).
; They stop this installation's own database server, located by its data folder, never a
; process picked by name: the machine may run other copies of Python or PostgreSQL.
;
; Tauri runs these hooks before its own check for a running application, so each hook
; first closes the application the same way: removing files under a running copy would
; fail, and stopping its database would leave it broken in front of the user.

!macro CV_STOP_DATABASE
  ; Not a relative jump: a plugin call compiles to several instructions.
  ${If} ${FileExists} "$INSTDIR\payload\python\python.exe"
    nsExec::Exec '"$INSTDIR\payload\python\python.exe" -I -m cv_api.standalone stop --payload "$INSTDIR\payload" --data "$LOCALAPPDATA\org.coursework.agencycv"'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro CV_STOP_DATABASE
  ; An upgrade replaces the payload whole: a file of the previous version left beside the
  ; new ones (an unpinned ggml*.dll, an old module) would be loaded or refused at run time.
  RMDir /r "$INSTDIR\payload"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro CV_STOP_DATABASE
!macroend
