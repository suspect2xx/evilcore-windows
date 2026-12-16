$ErrorActionPreference = "Stop"

$binDir = Join-Path $PSScriptRoot "..\bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

$zipPath = Join-Path $env:TEMP "Xray-windows-64.zip"
$extractDir = Join-Path $env:TEMP "xray-extract"
$url = "https://github.com/XTLS/Xray-core/releases/latest/download/Xray-windows-64.zip"

Write-Host "Downloading Xray-core from $url ..."
Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing

if (Test-Path $extractDir) { Remove-Item $extractDir -Recurse -Force }
Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

$xrayExe = Join-Path $extractDir "xray.exe"
if (-not (Test-Path $xrayExe)) {
    throw "xray.exe not found in archive"
}

Copy-Item $xrayExe (Join-Path $binDir "xray.exe") -Force
Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
Remove-Item $extractDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "Done: $binDir\xray.exe"
