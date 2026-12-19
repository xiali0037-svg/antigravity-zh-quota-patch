param([switch]$DryRun)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$logPath = Join-Path $root 'apply.log'

function Write-Log([string]$msg) {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg"
    Write-Host $line
    Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
}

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
$patchedAsar = Join-Path $resDir 'app.asar.patched'

if (-not (Test-Path -LiteralPath $patchedAsar)) {
    Write-Log "[Error] app.asar.patched not found: $patchedAsar"
    exit 1
}

$srcHash = (Get-FileHash -LiteralPath $patchedAsar -Algorithm SHA256).Hash
$srcLen = (Get-Item -LiteralPath $patchedAsar).Length
Write-Log "Target dir: $agDir"
Write-Log "Patched asar: $srcLen bytes, SHA256=$srcHash"

if ($DryRun) {
    Write-Log "[DryRun] OK - ready to apply."
    exit 0
}

Write-Log "Closing Antigravity..."
Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 30; $i++) {
    if (-not (Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 300
}
Start-Sleep -Milliseconds 600

$copied = $false
for ($attempt = 1; $attempt -le 5; $attempt++) {
    try {
        Copy-Item -LiteralPath $patchedAsar -Destination $origAsar -Force
        $dstHash = (Get-FileHash -LiteralPath $origAsar -Algorithm SHA256).Hash
        if ($dstHash -eq $srcHash) {
            $copied = $true
            break
        }
    } catch {
        Write-Log "Copy attempt $attempt failed: $($_.Exception.Message)"
        Start-Sleep -Milliseconds 600
    }
}

if (-not $copied) {
    Write-Log "[Error] Failed to replace app.asar or hash mismatch!"
    exit 1
}

Write-Log "[OK] Replaced app.asar ($srcLen bytes, SHA256 verified). Starting Antigravity..."
Start-Process -FilePath $exePath -ArgumentList '--remote-debugging-port=0'