# Run from a clean checkout with .NET 8, Python + Pillow and Windows tar.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$cache = Join-Path $PSScriptRoot 'cache'
New-Item -ItemType Directory -Force -Path $cache, 'dist' | Out-Null
function Get-VerifiedFile([string]$Name, [string]$Url, [string]$Digest) {
    $file = Join-Path $cache $Name
    if (!(Test-Path -LiteralPath $file)) {
        curl.exe --fail --location --retry 3 --proto '=https' --output $file $Url
        if ($LASTEXITCODE) { throw "Download failed: $Name" }
    }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $Digest) { throw "Checksum mismatch: $file" }
    return $file
}
function Expand-VerifiedTool([string]$Name, [string]$Url, [string]$Digest) {
    $file = Get-VerifiedFile $Name $Url $Digest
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
Copy-Item ../server.py,backend.py,desktop_ocr.py,../android/libs/ocr_old.onnx,../android/libs/ocr_charset.json "$stage/runtime"
# Install only the inference runtime into the isolated CPython 3.13 directory.
# Keep wheel metadata and licenses. No pip, site-packages or network needed at launch.
New-Item -ItemType Directory -Force -Path "$cache/ocr-wheels" | Out-Null
function Add-OcrWheel([string]$Package, [string]$Path, [string]$Hash) {
    $name = "$Package-cp313-cp313-win_amd64.whl"
    $file = Get-VerifiedFile "ocr-wheels/$name" "https://files.pythonhosted.org/packages/$Path/$name" $Hash
    if ($Package -like 'msvc_runtime-*') {
        tar.exe -xf $file -C "$stage/runtime" --strip-components 2 "$Package.data/data/msvcp140.dll" "$Package.data/data/msvcp140_1.dll"
        if ($LASTEXITCODE) { throw "Missing VC runtime: $name" }
        tar.exe -xf $file -C "$stage/runtime" "$Package.dist-info"
    } else {
        tar.exe -xf $file -C "$stage/runtime" --exclude '*/tests' --exclude 'onnxruntime/tools' --exclude 'onnxruntime/transformers' --exclude 'onnxruntime/quantization'
    }
    if ($LASTEXITCODE) { throw "Wheel extraction failed: $name" }
}
Add-OcrWheel 'msvc_runtime-14.51.36231' 'c2/6e/7ba5696e9d8c1bcb01352f06e441497c308e84f75aba598400646ab31ca7' 'f3c3ac4f733a774f6ae209567e533bfde6f72dc1c10977733bfe09ce01e5b624'
Add-OcrWheel 'numpy-2.4.4' '57/fb/48649b4971cde70d817cf97a2a2fdc0b4d8308569f1dd2f2611959d2e0cf' '5c70f1cc1c4efbe316a572e2d8b9b9cc44e89b95f79ca3331553fbb63716e2bf'
Add-OcrWheel 'pillow-12.2.0' '3f/82/8a3739a5e470b3c6cbb1d21d315800d8e16bff503d1f16b03a4ec3212786' '390ede346628ccc626e5730107cde16c42d3836b89662a115a921f28440e6a3b'
Add-OcrWheel 'onnxruntime-1.23.2' '4a/93/aba75358133b3a941d736816dd392f687e7eab77215a6e429879080b76b6' '1f9cc0a55349c584f083c1c076e611a7c35d5b867d5d6e6d6c823bf821978088'
& "$stage/runtime/python.exe" -B "$PSScriptRoot/test_ocr.py"
if ($LASTEXITCODE) { throw 'Bundled OCR check failed' }
Copy-Item cache/webview/LICENSE* "$stage" -ErrorAction Stop
$stagePrefix = $stage.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
$uninstall = @(
    Get-ChildItem $stage -File -Recurse | ForEach-Object { 'Delete "$INSTDIR\' + $_.FullName.Substring($stagePrefix.Length) + '"' }
    Get-ChildItem $stage -Directory -Recurse | Sort-Object FullName -Descending | ForEach-Object { 'RMDir "$INSTDIR\' + $_.FullName.Substring($stagePrefix.Length) + '"' }
)
[IO.File]::WriteAllLines("$cache/remove.nsh", [string[]]$uninstall, [Text.UTF8Encoding]::new($true))
. "$PSScriptRoot/installer.ps1"
New-DesktopInstaller -Version $version
Get-FileHash "dist/HFUTBox-v$version-win-x64-Setup.exe" | Format-List
