; Inno Setup script. .github/workflows/release.yml shows the steps that come before it.
#ifndef Version
  #define Version "0.0.0"
#endif

[Setup]
AppId={{6D0E1B1C-5C0B-4C5E-9B7B-2C3F4E1A7D51}
AppName=Chorus Lite
AppVersion={#Version}
AppPublisher=Mr. Leen (xMrLeen)
AppPublisherURL=https://github.com/xMrLeen/chorus-lite
; for the signed-in user only, so Windows asks for no administrator password
PrivilegesRequired=lowest
DefaultDirName={autopf}\Chorus Lite
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
SetupIconFile=..\ui\icon.ico
UninstallDisplayIcon={app}\ChorusLite.exe
OutputDir=..\dist
OutputBaseFilename=ChorusLite-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "..\target\release\ChorusLite.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "..\dist\THIRD-PARTY.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Chorus Lite"; Filename: "{app}\ChorusLite.exe"
Name: "{autodesktop}\Chorus Lite"; Filename: "{app}\ChorusLite.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\ChorusLite.exe"; Description: "{cm:LaunchProgram,Chorus Lite}"; Flags: nowait postinstall skipifsilent
