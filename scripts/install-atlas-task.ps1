# Configura inicializacao direta do MT5 e o monitor sem janela do Atlas.
# Se a tarefa antiga exigir administrador, aborta antes de alterar a inicializacao.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$mt5 = 'C:\Program Files\Genial Investimentos MetaTrader 5\terminal64.exe'
$pythonw = Join-Path $root '.venv-mt5\Scripts\pythonw.exe'
$watchdog = Join-Path $PSScriptRoot 'atlas-watchdog.pyw'
foreach ($path in @($mt5, $pythonw, $watchdog)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Arquivo ausente: $path" }
}
$oldTask = Get-ScheduledTask -TaskName 'ATLAS-Vigia' -ErrorAction SilentlyContinue
if ($oldTask -and $oldTask.State -ne 'Disabled') {
  Disable-ScheduledTask -TaskName 'ATLAS-Vigia' -ErrorAction Stop | Out-Null
  if ((Get-ScheduledTask -TaskName 'ATLAS-Vigia').State -ne 'Disabled') {
    throw 'ATLAS-Vigia nao foi desativada; inicializacao nao instalada.'
  }
}
New-ItemProperty -Path $runKey -Name 'Genial Investimentos MetaTrader 5' -Value "`"$mt5`"" -PropertyType String -Force | Out-Null
New-ItemProperty -Path $runKey -Name 'ATLAS Watchdog' -Value "`"$pythonw`" `"$watchdog`"" -PropertyType String -Force | Out-Null
if (-not (Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*atlas-watchdog.pyw*' })) {
  Start-Process -FilePath $pythonw -ArgumentList "`"$watchdog`"" -WorkingDirectory $root
}
