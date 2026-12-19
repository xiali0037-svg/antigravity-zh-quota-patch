$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfgPath = Join-Path $root 'accounts.json'
$agDir = "D:\" + [char]0x8F6F + [char]0x4EF6 + "\Antigravity"
if (Test-Path -LiteralPath $cfgPath) {
    try {
        $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfg.antigravityDir) { $agDir = $cfg.antigravityDir }
    } catch {}
}

$exePath = Join-Path $agDir 'Antigravity.exe'
$resDir = Join-Path $agDir 'resources'
$origAsar = Join-Path $resDir 'app.asar'
$bakAsar = Join-Path $resDir 'app.asar.bak'

if (-not (Test-Path -LiteralPath $bakAsar)) {
    Write-Host "[Error] app.asar.bak not found: $bakAsar"
    exit 1
}

Write-Host "Closing Antigravity..."
Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 30; $i++) {
    if (-not (Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 300
}
Start-Sleep -Milliseconds 600

Copy-Item -LiteralPath $bakAsar -Destination $origAsar -Force
Write-Host "[OK] Restored original app.asar. Starting Antigravity..."
Start-Process -FilePath $exePath -ArgumentList '--remote-debugging-port=0'