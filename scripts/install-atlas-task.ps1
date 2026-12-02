# Cria a tarefa "ATLAS-Vigia" no Agendador do Windows:
#  - acorda o PC do modo suspender em dias úteis às 09:30 (WakeToRun);
#  - ao entrar no Windows e a cada 5 minutos roda start-atlas.ps1, que reabre o MetaTrader,
#    a ponte, o painel, o executor e o coletor se algum tiver fechado (e pula o que já está rodando);
#  - também roda depois de retomar da suspensão (Power-Troubleshooter/1) e ao desbloquear (Security/4801).
# Rode uma vez: clique direito neste arquivo > "Executar com o PowerShell".
$ErrorActionPreference = 'Stop'
$launcherPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'start-atlas.ps1')).Path
$act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcherPath`""
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$logon.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)).Repetition
$wake = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At '09:30'
$wake.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Hours 9)).Repetition
$set = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'ATLAS-Vigia' -Action $act -Trigger $logon,$wake -Settings $set -User $env:USERNAME -RunLevel Limited -Force | Out-Null
$taskXml = [xml](Export-ScheduledTask -TaskName 'ATLAS-Vigia')
$ns = [System.Xml.XmlNamespaceManager]::new($taskXml.NameTable)
$ns.AddNamespace('t', 'http://schemas.microsoft.com/windows/2004/02/mit/task')
$triggers = $taskXml.SelectSingleNode('/t:Task/t:Triggers', $ns)
foreach ($event in @(
  @{ Path = 'System'; Query = "*[System[Provider[@Name='Microsoft-Windows-Power-Troubleshooter'] and EventID=1]]" },
  @{ Path = 'Security'; Query = '*[System[EventID=4801]]' }
)) {
  $trigger = $taskXml.CreateElement('EventTrigger', $ns.LookupNamespace('t'))
  $enabled = $taskXml.CreateElement('Enabled', $ns.LookupNamespace('t'))
  $enabled.InnerText = 'true'
  [void]$trigger.AppendChild($enabled)
  $subscription = $taskXml.CreateElement('Subscription', $ns.LookupNamespace('t'))
  $query = "<QueryList><Query Id='0' Path='$($event.Path)'><Select Path='$($event.Path)'>$($event.Query)</Select></Query></QueryList>"
  $subscription.InnerText = $query
  [void]$trigger.AppendChild($subscription)
  [void]$triggers.AppendChild($trigger)
}
Register-ScheduledTask -TaskName 'ATLAS-Vigia' -Xml $taskXml.OuterXml -User $env:USERNAME -Force | Out-Null
$task = Get-ScheduledTask -TaskName 'ATLAS-Vigia'
if ($task.Actions.Count -ne 1 -or $task.Actions[0].Arguments -notlike "*start-atlas.ps1*" -or -not $task.Settings.WakeToRun -or
    $task.Triggers.Count -lt 4 -or (Export-ScheduledTask -TaskName 'ATLAS-Vigia') -notlike '*Power-Troubleshooter*' -or
    (Export-ScheduledTask -TaskName 'ATLAS-Vigia') -notlike '*4801*') {
  throw 'ATLAS-Vigia foi criada com uma configuração inesperada.'
}
$task | Select-Object TaskName, State
