$ErrorActionPreference = "Stop"

$binDir = Join-Path $PSScriptRoot "..\bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

# 1. Xray-core
if (-not (Test-Path (Join-Path $binDir "xray.exe"))) {
    $xrayZip = Join-Path $env:TEMP "Xray-windows-64.zip"
    $xrayExt = Join-Path $env:TEMP "xray-extract"
    Write-Host "Downloading Xray-core..."
    curl.exe -L --retry 3 -o $xrayZip "https://github.com/XTLS/Xray-core/releases/latest/download/Xray-windows-64.zip"
    if (Test-Path $xrayExt) { Remove-Item $xrayExt -Recurse -Force }
    Expand-Archive -Path $xrayZip -DestinationPath $xrayExt -Force
    Copy-Item (Join-Path $xrayExt "xray.exe") (Join-Path $binDir "xray.exe") -Force
    Remove-Item $xrayZip -Force -ErrorAction SilentlyContinue
    Remove-Item $xrayExt -Recurse -Force -ErrorAction SilentlyContinue
}

# 2. sing-box (for TUN mode)
if (-not (Test-Path (Join-Path $binDir "sing-box.exe"))) {
    $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/SagerNet/sing-box/releases/latest" -Headers @{"User-Agent"="EvilCore"}
    $asset = $rel.assets | Where-Object { $_.name -match "windows-amd64\.zip$" } | Select-Object -First 1
    if (-not $asset) { throw "sing-box windows-amd64 asset not found" }
    $sbZip = Join-Path $env:TEMP "sing-box.zip"
    $sbExt = Join-Path $env:TEMP "sing-box-extract"
    Write-Host "Downloading $($asset.name)..."
    curl.exe -L --retry 3 -o $sbZip $asset.browser_download_url
    if (Test-Path $sbExt) { Remove-Item $sbExt -Recurse -Force }
    Expand-Archive -Path $sbZip -DestinationPath $sbExt -Force
    $sbExe = Get-ChildItem -Path $sbExt -Recurse -Filter "sing-box.exe" | Select-Object -First 1
    if (-not $sbExe) { throw "sing-box.exe not found in archive" }
    Copy-Item $sbExe.FullName (Join-Path $binDir "sing-box.exe") -Force
    Remove-Item $sbZip -Force -ErrorAction SilentlyContinue
    Remove-Item $sbExt -Recurse -Force -ErrorAction SilentlyContinue
}

# 3. Wintun driver DLL (amd64)
if (-not (Test-Path (Join-Path $binDir "wintun.dll"))) {
    $wtZip = Join-Path $env:TEMP "wintun.zip"
    $wtExt = Join-Path $env:TEMP "wintun-extract"
    Write-Host "Downloading wintun.dll..."
    curl.exe -L --retry 3 -o $wtZip "https://www.wintun.net/builds/wintun-0.14.1.zip"
    if (Test-Path $wtExt) { Remove-Item $wtExt -Recurse -Force }
    Expand-Archive -Path $wtZip -DestinationPath $wtExt -Force
    $wtDll = Join-Path $wtExt "wintun\bin\amd64\wintun.dll"
    if (-not (Test-Path $wtDll)) { throw "wintun.dll (amd64) not found" }
    Copy-Item $wtDll (Join-Path $binDir "wintun.dll") -Force
    Remove-Item $wtZip -Force -ErrorAction SilentlyContinue
    Remove-Item $wtExt -Recurse -Force -ErrorAction SilentlyContinue
}

Get-ChildItem $binDir | Select-Object Name, Length
