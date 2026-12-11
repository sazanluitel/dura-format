; Hooks into the Windows installer that Tauri generates (bundle > windows > nsis > installerHooks).
;
; Registers Dura Format with Windows "Default apps", so it is listed there and under "Open with" for
; PDFs. Windows does not let an installer make itself the default PDF app: the user chooses it in
; Settings, which the app offers to open. SHCTX is the current user's or the machine's registry,
; matching the "Only for me" / "Anyone who uses this computer" choice in the installer.

!define DURA_PROGID "DuraFormat.Document"
!define DURA_CAPS "Software\DuraFormat\Capabilities"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\.pdf\OpenWithProgids" "${DURA_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".pdf" ""
  WriteRegStr SHCTX "${DURA_CAPS}" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${DURA_CAPS}" "ApplicationDescription" "Sign, stamp and annotate PDFs"
  WriteRegStr SHCTX "${DURA_CAPS}" "ApplicationIcon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "${DURA_CAPS}\FileAssociations" ".pdf" "${DURA_PROGID}"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${DURA_CAPS}"
  ; Tauri points the file type's icon at the app icon, which makes PDFs look like app shortcuts in
  ; Explorer. Use a document icon instead; the app icon still marks the app itself.
  WriteRegStr SHCTX "Software\Classes\${DURA_PROGID}\DefaultIcon" "" "$INSTDIR\pdf-file.ico,0"
  ; Tell Explorer the file associations changed, so the new entries show without signing out.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\.pdf\OpenWithProgids" "${DURA_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey SHCTX "Software\DuraFormat"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
