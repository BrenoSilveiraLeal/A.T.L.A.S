# Cria a tarefa "ATLAS-Vigia" no Agendador do Windows:
#  - acorda o PC do modo suspender em dias úteis às 09:30 (WakeToRun);
#  - ao entrar no Windows e a cada 5 minutos roda start-atlas.ps1, que reabre o MetaTrader,
#    a ponte, o painel e o executor se algum tiver fechado (e pula o que já está rodando).
# Rode uma vez: clique direito neste arquivo > "Executar com o PowerShell".
$script = Join-Path $PSScriptRoot 'start-atlas.ps1'
$act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$logon.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)).Repetition
$wake = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At '09:30'
$wake.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Hours 9)).Repetition
$set = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'ATLAS-Vigia' -Action $act -Trigger $logon,$wake -Settings $set -User $env:USERNAME -RunLevel Limited -Force | Out-Null
Get-ScheduledTask ATLAS-Vigia | Select-Object TaskName, State
