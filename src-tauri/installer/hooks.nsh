; Hooks into the Windows installer that Tauri generates (bundle > windows > nsis > installerHooks).
;
; Registers Dura Format with Windows "Default apps", so it is listed there and under "Open with" for
; PDFs and images. Images are only offered, never taken over: unlike PDFs they are not in Tauri's
; fileAssociations (which would make Dura Format the handler where no choice was made yet). Windows does not let an installer make itself the default PDF app: the user chooses it in
; Settings, which the app offers to open. SHCTX is the current user's or the machine's registry,
; matching the "Only for me" / "Anyone who uses this computer" choice in the installer.

!define DURA_PROGID "DuraFormat.Document"
!define DURA_CAPS "Software\DuraFormat\Capabilities"
!define DURA_IMAGE "DuraFormat.Image"

; Keep in step with IMAGE_EXTENSIONS in src-tauri/src/folder.rs (minus the formats the viewer cannot show).
!macro DURA_FOR_IMAGE_TYPES MACRO
  !insertmacro ${MACRO} ".jpg"
  !insertmacro ${MACRO} ".jpeg"
  !insertmacro ${MACRO} ".jfif"
  !insertmacro ${MACRO} ".png"
  !insertmacro ${MACRO} ".apng"
  !insertmacro ${MACRO} ".gif"
  !insertmacro ${MACRO} ".webp"
  !insertmacro ${MACRO} ".bmp"
  !insertmacro ${MACRO} ".avif"
  !insertmacro ${MACRO} ".svg"
  !insertmacro ${MACRO} ".ico"
!macroend

!macro DURA_OFFER_IMAGE EXT
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${DURA_IMAGE}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" "${EXT}" ""
  WriteRegStr SHCTX "${DURA_CAPS}\FileAssociations" "${EXT}" "${DURA_IMAGE}"
!macroend

!macro DURA_UNOFFER_IMAGE EXT
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${DURA_IMAGE}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\.pdf\OpenWithProgids" "${DURA_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".pdf" ""
  WriteRegStr SHCTX "${DURA_CAPS}" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${DURA_CAPS}" "ApplicationDescription" "View PDFs and photos; sign, annotate, convert and compress them"
  WriteRegStr SHCTX "${DURA_CAPS}" "ApplicationIcon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "${DURA_CAPS}\FileAssociations" ".pdf" "${DURA_PROGID}"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${DURA_CAPS}"
  ; Tauri points the file type's icon at the app icon, which makes PDFs look like app shortcuts in
  ; Explorer. Use a document icon instead; the app icon still marks the app itself.
  WriteRegStr SHCTX "Software\Classes\${DURA_PROGID}\DefaultIcon" "" "$INSTDIR\pdf-file.ico,0"
  WriteRegStr SHCTX "Software\Classes\${DURA_IMAGE}" "" "Image"
  WriteRegStr SHCTX "Software\Classes\${DURA_IMAGE}\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\${DURA_IMAGE}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  !insertmacro DURA_FOR_IMAGE_TYPES DURA_OFFER_IMAGE
  ; Up to 0.2.2 the Start menu shortcut sat in a "Dura Format" folder; it is now at the top level, so
  ; an update removes the old one (only if it is ours) to avoid two entries. Only once the new one exists:
  ; an in-app update (/UPDATE) creates no shortcuts.
  !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
  ${AndIf} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk"
    RMDir "$SMPROGRAMS\${PRODUCTNAME}"
  ${EndIf}
  ; Tell Explorer the file associations changed, so the new entries show without signing out.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; The screenshot helper's start-up entry (the app adds it when the shortcut is turned on). The
  ; installer already closed the helper, which is this same program. An update keeps it: the entry is
  ; the user's "shortcut on" setting.
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Dura Format Screenshot"
  ${EndIf}
  DeleteRegValue SHCTX "Software\Classes\.pdf\OpenWithProgids" "${DURA_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  !insertmacro DURA_FOR_IMAGE_TYPES DURA_UNOFFER_IMAGE
  DeleteRegKey SHCTX "Software\Classes\${DURA_IMAGE}"
  DeleteRegKey SHCTX "Software\DuraFormat"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
