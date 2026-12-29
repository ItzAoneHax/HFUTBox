# Read only the mandatory label. Get-Acl's DACL does not include it.
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public static class HFUTBoxLabel {
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool GetFileSecurity(string path, uint flags, byte[] buffer, int length, out int needed);
}
"@
function Test-LowIntegrity([string]$Path) {
    $buffer = [byte[]]::new(4096)
    $size = 0
    # LABEL_SECURITY_INFORMATION
    if (![HFUTBoxLabel]::GetFileSecurity($Path, 16, $buffer, $buffer.Length, [ref]$size)) {
        throw [ComponentModel.Win32Exception]::new()
    }
    $security = [Security.AccessControl.RawSecurityDescriptor]::new($buffer, 0)
    foreach ($ace in $security.SystemAcl) {
        # SYSTEM_MANDATORY_LABEL_ACE contains a 4-byte policy followed by the SID.
        if ($ace.AceType -eq 17) {
            $sid = [Security.Principal.SecurityIdentifier]::new($ace.GetOpaque(), 4)
            return $sid.Value -in 'S-1-16-0','S-1-16-4096'
        }
    }
    return $false
}

function New-DesktopInstaller([string]$Version, [switch]$Smoke) {
    $cache = Join-Path $PSScriptRoot 'cache'
    $dest = Join-Path $PSScriptRoot "dist/HFUTBox-v$Version-win-x64-Setup.exe"
    $options = @("/DVERSION=$Version")
    if ($Smoke) {
        $options += '/DSMOKE'
        $dest = Join-Path $cache 'smoke-setup.exe'
    }
    $id = [guid]::NewGuid().ToString('N')
    $output = Join-Path $cache "installer-$id.tmp"
    $pending = $null
    $oldTmp = $env:TMP
    $oldTemp = $env:TEMP
    try {
        $compiler = Join-Path $cache 'nsis/makensis.exe'
        if (Test-LowIntegrity $compiler) { $env:TMP = $env:TEMP = $cache }
        & $compiler /V2 /INPUTCHARSET UTF8 @options "/DOUTPUT=$output" "$PSScriptRoot/setup.nsi"
        if ($LASTEXITCODE) { throw 'Installer compilation failed' }
        $hash = (Get-FileHash -LiteralPath $output).Hash
        if (Test-LowIntegrity $output) {
            # A low-integrity EXE cannot write to the user's TEMP or LocalAppData.
            # Stage on the same volume and rename to preserve the new file's label.
            $parent = [IO.DirectoryInfo]::new($cache)
            while ($parent -and (Test-LowIntegrity $parent.FullName)) { $parent = $parent.Parent }
            if (!$parent) { throw 'No normal-integrity staging directory on this volume' }
            $stage = Join-Path $parent.FullName ".hfutbox-$id.tmp"
            [IO.File]::Copy($output, $stage, $false)
            $pending = $stage
            if ((Test-LowIntegrity $pending) -or (Get-FileHash -LiteralPath $pending).Hash -ne $hash) {
                throw 'Invalid staged installer'
            }
            if (Test-Path -LiteralPath $dest) { [IO.File]::Delete($dest) }
            [IO.File]::Move($pending, $dest)
            $pending = $null
        } else {
            if (Test-Path -LiteralPath $dest) { [IO.File]::Delete($dest) }
            [IO.File]::Move($output, $dest)
        }
        if ((Test-LowIntegrity $dest) -or (Get-FileHash -LiteralPath $dest).Hash -ne $hash) {
            throw "Installer integrity check failed: $dest"
        }
    } finally {
        $env:TMP = $oldTmp
        $env:TEMP = $oldTemp
        if ($pending) { [IO.File]::Delete($pending) }
        [IO.File]::Delete($output)
    }
}
