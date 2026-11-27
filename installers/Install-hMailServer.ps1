[CmdletBinding()]
param([switch]$DryRun)

$ErrorActionPreference = 'Stop'
$releaseUrl = 'https://github.com/hmailserver/hmailserver/releases/download/hMailServer-5.7.2-b3164/hMailServer-5.7.2-B3164-x64.exe'
$sha256 = '7aeba848eff2af24baefd9f327be54534c590b29d788ca85dc5206b7a692ed3f'
if ($DryRun) {
    Write-Output "Download $releaseUrl"
    Write-Output "Verify SHA256 $sha256, then run the official Windows installer."
    return
}
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or ![Environment]::Is64BitOperatingSystem) {
    throw 'The hMailServer installer requires 64-bit Windows.'
}

$staging = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('hmail-install-' + [guid]::NewGuid()))
$installer = Join-Path $staging.FullName 'hMailServer-5.7.2-B3164-x64.exe'
try {
    Invoke-WebRequest -UseBasicParsing -Uri $releaseUrl -OutFile $installer
    if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $sha256) {
        throw 'The downloaded installer did not match the published SHA-256 digest.'
    }
    $process = Start-Process -FilePath $installer -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "hMailServer Setup exited with code $($process.ExitCode)." }
} finally {
    if (Test-Path -LiteralPath $installer) { Remove-Item -LiteralPath $installer -Force }
    Remove-Item -LiteralPath $staging.FullName
}
