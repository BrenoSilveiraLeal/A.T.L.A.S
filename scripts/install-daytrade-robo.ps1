# Agenda o robo de day trade do DASH para abrir sozinho de segunda a sexta as 9:45 (usuario atual, sem janela).
# O modo continua vindo do .env.local: o padrao "observe" NAO envia ordens.
# Para remover: Unregister-ScheduledTask -TaskName 'ATLAS-DayTrade-Robo' -Confirm:$false
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pythonw = Join-Path $root '.venv-mt5\Scripts\pythonw.exe'
$robot = Join-Path $root 'gateways\mt5\dash_trader.py'
foreach ($path in @($pythonw, $robot)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Arquivo ausente: $path" }
}
$action = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$robot`" run" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At '09:45'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Hours 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'ATLAS-DayTrade-Robo' -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Description 'Robo de day trade do ATLAS (regra 10:30). Modo vem do .env.local.' -Force | Out-Null
Write-Host 'Pronto: o robo abre sozinho de segunda a sexta as 9:45 e fecha por volta das 18:00.'
Write-Host 'Deixe o PC ligado, com o Windows logado e o MetaTrader aberto.'
Write-Host 'Resultado: scripts\daytrade-relatorio.cmd'
