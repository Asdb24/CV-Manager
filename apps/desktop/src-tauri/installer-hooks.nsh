; Hooks of the per-user installer (docs/architecture/PACKAGING.md, section 9).
; They stop this installation's own database server, located by its data folder, never a
; process picked by name: the machine may run other copies of Python or PostgreSQL.

!macro CV_STOP_DATABASE
  IfFileExists "$INSTDIR\payload\python\python.exe" 0 +3
    nsExec::Exec '"$INSTDIR\payload\python\python.exe" -I -m cv_api.standalone stop --payload "$INSTDIR\payload" --data "$LOCALAPPDATA\org.coursework.agencycv"'
    Pop $0
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CV_STOP_DATABASE
  ; An upgrade replaces the payload whole: a file of the previous version left beside the
  ; new ones (an unpinned ggml*.dll, an old module) would be loaded or refused at run time.
  RMDir /r "$INSTDIR\payload"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CV_STOP_DATABASE
!macroend
