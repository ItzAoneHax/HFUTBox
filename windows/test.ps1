# Run after build.ps1. Test installer does not create shortcuts or registry keys.
param([switch]$InstallerOnly)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$cache = Join-Path $PSScriptRoot 'cache'
# Keep the user's normal temporary directory for the installer and updater.
$version = (Get-Item "$cache/publish/HFUTBox.exe").VersionInfo.ProductVersion.Split('+')[0]
$dest = Join-Path $cache 'test-install'
. "$PSScriptRoot/installer.ps1"
if (Test-LowIntegrity "$PSScriptRoot/dist/HFUTBox-v$version-win-x64-Setup.exe") {
    throw 'The release installer cannot write to the normal user TEMP directory'
}
New-DesktopInstaller -Version $version -Smoke
function Install-TestPackage([string]$Options) {
    $process = Start-Process "$cache/smoke-setup.exe" -ArgumentList "/S $Options /D=$dest" -WindowStyle Hidden -PassThru -Wait
    if ($process.ExitCode) { throw "Test install failed $($process.ExitCode)" }
    & "$dest/runtime/python.exe" -B "$PSScriptRoot/test_ocr.py"
    if ($LASTEXITCODE) { throw 'Installed OCR check failed' }
    foreach ($file in 'HFUTBox.exe','HFUTBox.dll','runtime/python.exe','ui/index.html','ui/js/app.js','ui/css/campus-ui.css','ui/css/desktop.css') {
        if ((Get-FileHash "$cache/publish/$file").Hash -ne (Get-FileHash "$dest/$file").Hash) { throw "Unexpected file $file" }
    }
}
Install-TestPackage ''
if ($InstallerOnly) {
    Install-TestPackage '/UPDATE'
    Write-Output 'Installer and update passed.'
    return
}
dotnet build HFUTBox.csproj -c Release -p:DefineConstants=SMOKE -p:Version=$version -v:q
if ($LASTEXITCODE) { throw 'Smoke build failed' }
Copy-Item bin/Release/net8.0-windows/win-x64/HFUTBox.dll $dest
$report = Join-Path $dest 'TestProfile/result.txt'
if (Test-Path -LiteralPath $report) { Clear-Content -LiteralPath $report }
$process = Start-Process "$dest/HFUTBox.exe" -WindowStyle Hidden -PassThru
if (!$process.WaitForExit(30000)) { throw 'Test host timed out' }
Get-Content $report
if ((Get-Content $report -Tail 1) -ne 'PASS') { throw 'Desktop checks failed' }
Install-TestPackage '/UPDATE'
if ((Get-Content $report -Tail 1) -ne 'PASS') { throw 'Profile was lost' }
Write-Output 'Installer, host, update and profile retention passed.'
