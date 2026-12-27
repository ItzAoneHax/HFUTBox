# Run from a clean checkout with .NET 8, Python + Pillow and Windows tar.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$cache = Join-Path $PSScriptRoot 'cache'
New-Item -ItemType Directory -Force -Path $cache, 'dist' | Out-Null
function Expand-VerifiedTool([string]$Name, [string]$Url, [string]$Digest) {
    $file = Join-Path $cache $Name
    if (!(Test-Path -LiteralPath $file)) {
        curl.exe --fail --location --retry 3 --proto '=https' --output $file $Url
        if ($LASTEXITCODE) { throw "Download failed: $Name" }
    }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $Digest) { throw "Checksum mismatch: $file" }
    $dir = Join-Path $cache ([IO.Path]::GetFileNameWithoutExtension($Name))
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    tar.exe -xf $file -C $dir
    if ($LASTEXITCODE) { throw "Extraction failed: $Name" }
}
Expand-VerifiedTool 'python.zip' 'https://www.python.org/ftp/python/3.13.12/python-3.13.12-embed-amd64.zip' '76F238F606250C87C6BEAC75DCCD35EE99070A13490555936ABB6CB64ECCE3D0'
Expand-VerifiedTool 'webview.zip' 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg' '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA'
Expand-VerifiedTool 'nsis.7z' 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z' '9877DF902530F96357D13A7A31AE2B9DF67F48B11FFC9A1700A7C961574EC5FA'
$version = [regex]::Match((Get-Content ../js/app.js -Raw), "const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)'").Groups[1].Value
if (!$version) { throw 'Missing APP_VERSION' }
python -c "from PIL import Image; Image.open('../favicon.png').save('cache/app.ico', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])"
if ($LASTEXITCODE) { throw 'Icon generation failed' }
$stage = Join-Path $cache 'publish'
if (Test-Path -LiteralPath $stage) {
    $existing = Get-Item -LiteralPath $stage
    if ($existing.LinkType -or $existing.FullName -ne $stage) { throw "Unsafe stage: $stage" }
    Remove-Item -LiteralPath $stage -Force -Recurse
}
dotnet publish HFUTBox.csproj -c Release -r win-x64 --self-contained -o $stage -p:Version=$version -p:DebugType=None
if ($LASTEXITCODE) { throw 'Publish failed' }
New-Item -ItemType Directory -Path "$stage/ui/css","$stage/ui/js" -Force | Out-Null
Copy-Item ../index.html,../favicon.png "$stage/ui"
Copy-Item ../js/*.js "$stage/ui/js"
Get-ChildItem -File ../css | Where-Object { $_.Extension -in '.css','.svg','.woff2','.webp' -or $_.Name -eq 'OFL.txt' } | Copy-Item -Destination "$stage/ui/css"
Copy-Item -Recurse cache/python "$stage/runtime"
Copy-Item ../server.py,backend.py "$stage/runtime"
Copy-Item cache/webview/LICENSE* "$stage" -ErrorAction Stop
$uninstall = @(
    Get-ChildItem $stage -File -Recurse | ForEach-Object { 'Delete "$INSTDIR\' + [IO.Path]::GetRelativePath($stage,$_.FullName) + '"' }
    Get-ChildItem $stage -Directory -Recurse | Sort-Object FullName -Descending | ForEach-Object { 'RMDir "$INSTDIR\' + [IO.Path]::GetRelativePath($stage,$_.FullName) + '"' }
)
$uninstall | Set-Content "$cache/remove.nsh" -Encoding utf8BOM
$env:TMP = $env:TEMP = $cache
& "$cache/nsis/makensis.exe" /V2 /INPUTCHARSET UTF8 "/DVERSION=$version" setup.nsi
if ($LASTEXITCODE) { throw 'Installer failed' }
Get-FileHash "dist/HFUTBox-v$version-win-x64-Setup.exe" | Format-List
