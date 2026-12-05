# Configura inicializacao direta do MT5 e o monitor sem janela do Atlas.
# Execute uma vez com PowerShell elevado para desativar a tarefa antiga.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$mt5 = 'C:\Program Files\Genial Investimentos MetaTrader 5\terminal64.exe'
$pythonw = Join-Path $root '.venv-mt5\Scripts\pythonw.exe'
$watchdog = Join-Path $PSScriptRoot 'atlas-watchdog.pyw'
foreach ($path in @($mt5, $pythonw, $watchdog)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Arquivo ausente: $path" }
}
New-ItemProperty -Path $runKey -Name 'Genial Investimentos MetaTrader 5' -Value "`"$mt5`"" -PropertyType String -Force | Out-Null
New-ItemProperty -Path $runKey -Name 'ATLAS Watchdog' -Value "`"$pythonw`" `"$watchdog`"" -PropertyType String -Force | Out-Null
$oldTask = Get-ScheduledTask -TaskName 'ATLAS-Vigia' -ErrorAction SilentlyContinue
if ($oldTask) { Disable-ScheduledTask -TaskName 'ATLAS-Vigia' | Out-Null }
if (-not (Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*atlas-watchdog.pyw*' })) {
  Start-Process -FilePath $pythonw -ArgumentList "`"$watchdog`"" -WorkingDirectory $root
}
