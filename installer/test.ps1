# Installs the finished setup, starts the app, looks for its window and page, and removes it again.
# For a throwaway machine (GitHub Actions): it really installs and uninstalls.
$ErrorActionPreference = 'Stop'
# the last version under the old name goes on first: the new setup has to remove it
$old = Join-Path $env:LOCALAPPDATA 'Programs\Chorus Lite\ChorusLite.exe'
$oldSetup = Join-Path $env:TEMP 'ChorusLite-Setup.exe'
curl.exe -sSfL --retry 3 -o $oldSetup 'https://github.com/xMrLeen/Kite-lite/releases/download/v0.1.0/ChorusLite-Setup.exe'
if ($LASTEXITCODE) { throw 'could not download version 0.1.0' }
Start-Process $oldSetup '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
if (-not (Test-Path $old)) { throw "version 0.1.0 is not installed: $old" }
Start-Process 'dist\KiteLite-Setup.exe' '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
$exe = Join-Path $env:LOCALAPPDATA 'Programs\Kite Lite\KiteLite.exe'
if (-not (Test-Path $exe)) { throw "not installed: $exe" }
for ($i = 0; $i -lt 15 -and (Test-Path $old); $i++) { Start-Sleep 1 }
if (Test-Path $old) { throw 'Chorus Lite is still there after installing Kite Lite' }
$app = Start-Process $exe -PassThru
$title = ''; $page = 0
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep 1
  $app.Refresh()
  if ($app.HasExited) { throw "the app closed by itself, exit code $($app.ExitCode)" }
  $title = $app.MainWindowTitle
  $page = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND Name='msedgewebview2.exe'").Count
  if ($title -and $page) { break }
}
if ($title -ne 'Kite Lite') { throw "no window (title '$title')" }
if (-not $page) { throw 'the window has no WebView2 page' }
Start-Sleep 3
Stop-Process -Id $app.Id -Force
Start-Sleep 2
Start-Process (Join-Path (Split-Path $exe) 'unins000.exe') '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
for ($i = 0; $i -lt 15 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
if (Test-Path $exe) { throw 'still there after uninstalling' }
Write-Output "OK: replaces Chorus Lite, installs, opens '$title', uninstalls"
