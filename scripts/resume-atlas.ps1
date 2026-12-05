# Retomada explicita apos a parada persistente.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$flag = Join-Path $env:LOCALAPPDATA 'Atlas\atlas-stopped.flag'
Remove-Item -LiteralPath $flag -ErrorAction SilentlyContinue
$terminal = 'C:\Program Files\Genial Investimentos MetaTrader 5\terminal64.exe'
$pythonw = Join-Path $root '.venv-mt5\Scripts\pythonw.exe'
$watchdog = Join-Path $PSScriptRoot 'atlas-watchdog.pyw'
foreach ($path in @($terminal, $pythonw, $watchdog)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Arquivo ausente: $path" }
}
if (-not (Get-Process terminal64 -ErrorAction SilentlyContinue)) {
  Start-Process -FilePath $terminal -WorkingDirectory (Split-Path $terminal)
}
if (-not (Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*atlas-watchdog.pyw*' })) {
  Start-Process -FilePath $pythonw -ArgumentList "`"$watchdog`"" -WorkingDirectory $root -WindowStyle Hidden
}
