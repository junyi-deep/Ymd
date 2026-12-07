!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Function .onVerifyInstDir
      Push $0
      Push $1
      Push $2

      # Check the same destination that the assisted installer's instFilesPre will use.
      StrCpy $2 "$INSTDIR"
      ${StrContains} $0 "${APP_FILENAME}" $2
      ${If} $0 == ""
        StrCpy $2 "$2\${APP_FILENAME}"
      ${EndIf}

      # NSIS removes the entire install directory during update and uninstall.
      ReadRegStr $0 SHCTX "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ${If} $2 != $0
        StrCpy $1 ""
        FindFirst $0 $1 "$2\*"
        ${While} $1 != ""
          ${If} $1 != "."
          ${AndIf} $1 != ".."
            FindClose $0
            Pop $2
            Pop $1
            Pop $0
            Abort
          ${EndIf}
          FindNext $0 $1
        ${EndWhile}
        FindClose $0
      ${EndIf}

      Pop $2
      Pop $1
      Pop $0
    FunctionEnd
  !endif
!macroend

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\Ymd.Markdown" "" "Markdown Document"
  WriteRegStr SHCTX "Software\Classes\Ymd.Markdown\DefaultIcon" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\",0"
  WriteRegStr SHCTX "Software\Classes\Ymd.Markdown\shell\open\command" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Ymd.Markdown" ""
  WriteRegStr SHCTX "Software\Ymd\Capabilities" "ApplicationName" "Ymd"
  WriteRegStr SHCTX "Software\Ymd\Capabilities" "ApplicationDescription" "Markdown editor"
  WriteRegStr SHCTX "Software\Ymd\Capabilities\FileAssociations" ".md" "Ymd.Markdown"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Ymd" "Software\Ymd\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Ymd"
  DeleteRegKey SHCTX "Software\Ymd\Capabilities"
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "Ymd.Markdown"
  DeleteRegKey SHCTX "Software\Classes\Ymd.Markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
