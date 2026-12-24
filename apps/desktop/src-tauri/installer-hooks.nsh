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

; PostgreSQL takes its own folder through the ANSI code page or a short 8.3 name (the rule of
; cv_api.standalone.ansi). Drives other than the system one usually have no short names, and
; the directory page appends the product name, whose letters most code pages lack.
!define CV_ANSI_FOLDER "CV Manager"

; $2 is not 0 when $INSTDIR is no folder (it could not be made), or when neither of its names
; reaches PostgreSQL whole.
!macro CV_CHECK_FOLDER
  GetFullPathName /SHORT $1 "$INSTDIR"
  System::Call 'kernel32::WideCharToMultiByte(i 0, i 0x400, w r1, i -1, p 0, i 0, p 0, *i 0 r2)'
  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    StrCpy $2 1
  ${EndIf}
!macroend

!macro CV_CHOOSE_FOLDER
  !insertmacro CV_CHECK_FOLDER
  ${If} $2 <> 0
    ; The same place under a name that works. SetOutPath first: the current folder cannot go.
    StrCpy $3 $INSTDIR
    ${GetParent} "$INSTDIR" $1
    StrCpy $INSTDIR "$1\${CV_ANSI_FOLDER}"
    SetOutPath $INSTDIR
    RMDir $3
    !insertmacro CV_CHECK_FOLDER
    ${If} $2 <> 0
      SetOutPath $TEMP
      RMDir $INSTDIR
      MessageBox MB_OK|MB_ICONSTOP "Không dùng được thư mục cài đã chọn: không tạo được thư mục ở đó, hoặc tên có dấu nên cơ sở dữ liệu không đọc được. Hãy chạy lại bộ cài và chọn một thư mục bạn có quyền ghi, tên không dấu, ví dụ D:\${CV_ANSI_FOLDER}." /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CV_CHOOSE_FOLDER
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
