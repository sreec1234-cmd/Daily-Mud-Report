; Daily Mud Report: Windows setup wizard (per user, no administrator rights needed).
; Welcome -> Licence agreement (must be accepted) -> Install folder -> Install -> Finish (start the program, desktop shortcut).
; If the program is open, Setup offers to close it, so its files can be replaced.
; Artwork (dmr.ico, wizard.bmp, header.bmp) is drawn by make-art.js.
; Build: makensis /DSRC=<packaged app folder> /DBUILD="build 30" /DOUT=<setup .exe> installer.nsi
Unicode true
SetCompressor /SOLID lzma
!include "MUI2.nsh"

!define APP "Daily Mud Report"
!define EXE "Daily Mud Report.exe"
!define PUBLISHER "Daily Mud Report"
!ifndef BUILD
  !define BUILD "build"
!endif
!ifndef SRC
  !define SRC "Daily Mud Report-win32-x64"
!endif
!ifndef OUT
  !define OUT "Daily-Mud-Report-Setup.exe"
!endif
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"

Name "${APP}"
Caption "${APP} Setup (${BUILD})"
BrandingText "${APP} (${BUILD})"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "Software\${APP}" "InstallDir"
ShowInstDetails hide
ShowUninstDetails hide

VIProductVersion "1.0.0.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "FileVersion" "${BUILD}"
VIAddVersionKey "ProductVersion" "${BUILD}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}"

; Look
!define MUI_ICON "dmr.ico"
!define MUI_UNICON "dmr.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Welcome to ${APP}"
!define MUI_WELCOMEPAGE_TEXT "This wizard installs ${APP} (${BUILD}) on your computer.$\r$\n$\r$\nYour reports and settings in Documents\MudReport are kept. The program backs up the database before it upgrades it.$\r$\n$\r$\nIf ${APP} is open, Setup will close it for you.$\r$\n$\r$\nClick Next to continue."
!define MUI_LICENSEPAGE_RADIOBUTTONS
!define MUI_FINISHPAGE_TITLE "${APP} is installed"
!define MUI_FINISHPAGE_TEXT "${APP} (${BUILD}) is ready. You can find it in the Start menu.$\r$\n$\r$\nClick Finish to close Setup."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP} now"
; The second finish-page tick box adds a desktop shortcut (off by default).
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Add a shortcut on the desktop"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "LICENSE.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"

; Closing a running copy. The program runs as several processes, all named ${EXE}.
; $0 = 0 when a copy is running.
!macro IsRunning
  nsExec::ExecToStack 'cmd.exe /c tasklist /FI "IMAGENAME eq ${EXE}" /NH | find /I "${EXE}"'
  Pop $0
  Pop $1
!macroend

!macro CloseApp UN
Function ${UN}CloseApp
  !insertmacro IsRunning
  StrCmp $0 "0" 0 done
  IfSilent close
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "${APP} is open.$\r$\n$\r$\nSetup will close it so it can be updated. Save any report you are working on, then click OK.$\r$\n$\r$\nClick Cancel to leave Setup." IDOK close
  Quit
  close:
  DetailPrint "Closing ${APP}..."
  ; Ask the program to close, give it a few seconds, then end it if it is still open.
  nsExec::Exec 'taskkill /IM "${EXE}" /T'
  Pop $0
  StrCpy $2 0
  wait:
  Sleep 500
  !insertmacro IsRunning
  StrCmp $0 "0" 0 done
  IntOp $2 $2 + 1
  IntCmp $2 12 0 wait 0
  nsExec::Exec 'taskkill /F /IM "${EXE}" /T'
  Pop $0
  Sleep 1500
  done:
FunctionEnd
!macroend
!insertmacro CloseApp ""
!insertmacro CloseApp "un."

Function .onInit
  Call CloseApp
FunctionEnd

Function un.onInit
  Call un.CloseApp
FunctionEnd

Function DesktopShortcut
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\dmr.ico" 0
FunctionEnd

Section "${APP}" SecMain
  SectionIn RO
  ; In case the program was started again while the wizard was open.
  Call CloseApp
  ; Replace the program files; the database in Documents\MudReport is not touched.
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${SRC}\*.*"
  File "/oname=$INSTDIR\LICENSE-Daily-Mud-Report.txt" "LICENSE.txt"
  File "dmr.ico"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Start menu shortcuts
  CreateDirectory "$SMPROGRAMS\${APP}"
  CreateShortcut "$SMPROGRAMS\${APP}\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\dmr.ico" 0
  CreateShortcut "$SMPROGRAMS\${APP}\Uninstall ${APP}.lnk" "$INSTDIR\Uninstall.exe"
  ; An existing desktop shortcut from an earlier version gets the new icon.
  IfFileExists "$DESKTOP\${APP}.lnk" 0 +2
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\dmr.ico" 0

  WriteRegStr HKCU "Software\${APP}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\dmr.ico"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${BUILD}"
  WriteRegStr HKCU "${UNINST}" "Publisher" "${PUBLISHER}"
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${APP}.lnk"
  RMDir /r "$SMPROGRAMS\${APP}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST}"
  DeleteRegKey HKCU "Software\${APP}"
SectionEnd
