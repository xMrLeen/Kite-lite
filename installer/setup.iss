; Inno Setup script. .github/workflows/release.yml shows the steps that come before it.
#ifndef Version
  #define Version "0.0.0"
#endif

[Setup]
AppId={{A9AB9039-0E8A-4222-B5E3-7B7BDAF3E944}
AppName=Kite Lite
AppVersion={#Version}
AppPublisher=Mr. Leen (xMrLeen)
AppPublisherURL=https://github.com/xMrLeen/Kite-lite
; for the signed-in user only, so Windows asks for no administrator password
PrivilegesRequired=lowest
DefaultDirName={autopf}\Kite Lite
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
SetupIconFile=..\ui\icon.ico
UninstallDisplayIcon={app}\KiteLite.exe
OutputDir=..\dist
OutputBaseFilename=KiteLite-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "..\target\release\KiteLite.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "..\dist\THIRD-PARTY.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Kite Lite"; Filename: "{app}\KiteLite.exe"
Name: "{autodesktop}\Kite Lite"; Filename: "{app}\KiteLite.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\KiteLite.exe"; Description: "{cm:LaunchProgram,Kite Lite}"; Flags: nowait postinstall skipifsilent

[Code]
// Until 0.1.0 the app was called Chorus Lite and had its own entry in Windows. Its uninstaller runs first, so only one is left.
// Projects and settings stay: the app takes them over when it starts (src/work.rs).
procedure CurStepChanged(CurStep: TSetupStep);
var
  Uninstaller: String;
  Code: Integer;
begin
  if (CurStep = ssInstall) and RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{6D0E1B1C-5C0B-4C5E-9B7B-2C3F4E1A7D51}_is1', 'UninstallString', Uninstaller) then
    if not Exec(RemoveQuotes(Uninstaller), '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, Code) then
      Log('Chorus Lite could not be removed: ' + SysErrorMessage(Code));
end;
