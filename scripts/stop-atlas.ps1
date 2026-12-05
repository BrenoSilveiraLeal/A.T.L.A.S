# Parada persistente: impede o monitor e o inicio automatico, inclusive apos reiniciar.
$ErrorActionPreference = 'Stop'
$atlasDir = Join-Path $env:LOCALAPPDATA 'Atlas'
New-Item -ItemType Directory -Force -Path $atlasDir | Out-Null
New-Item -ItemType File -Force -Path (Join-Path $atlasDir 'atlas-stopped.flag') | Out-Null
$patterns = @('atlas-watchdog.pyw', 'scripts/run-local.mjs', 'scripts/run-executor.mjs',
  'gateways/mt5/gateway.py', 'gateways/mt5/quotes_readonly.py', 'gateways/mt5/dash_collector.py')
Get-CimInstance Win32_Process | Where-Object {
  $command = ($_.CommandLine -replace '\\', '/')
  $patterns | Where-Object { $command -like "*$_*" }
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-Process terminal64 -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Host "ATLAS parado. Para retomar, execute scripts/resume-atlas.ps1."
