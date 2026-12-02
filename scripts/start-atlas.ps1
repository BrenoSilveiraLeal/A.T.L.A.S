# Sobe tudo que o ATLAS precisa, pulando o que já estiver rodando:
# MetaTrader 5 -> ponte MT5 (porta 8785) -> npm run local (painel + scheduler) -> executor.
$mutex = [System.Threading.Mutex]::new($false, 'Local\ATLAS-Vigia-Startup')
$acquired = $false
try {
  try { $acquired = $mutex.WaitOne(0) }
  catch [System.Threading.AbandonedMutexException] { $acquired = $true }
  if (-not $acquired) { return }

$root = Split-Path -Parent $PSScriptRoot
$terminal = 'C:\Program Files\Genial Investimentos MetaTrader 5\terminal64.exe'
$gatewayEnv = 'C:\Users\breno\AppData\Local\Atlas\gateway.env'
Set-Location $root

function Test-Port($port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }
function Test-Cmd($pattern) { [bool](Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like $pattern }) }

if (-not (Get-Process terminal64 -ErrorAction SilentlyContinue)) {
  Start-Process $terminal
  Start-Sleep 45   # tempo para o terminal logar com a senha salva
}

if (-not (Test-Port 8785)) {
  foreach ($l in Get-Content $gatewayEnv) { if ($l -match '^([A-Z0-9_]+)=(.*)$') { [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process') } }
  Start-Process "$root\.venv-mt5\Scripts\python.exe" -ArgumentList 'gateways/mt5/gateway.py' -WorkingDirectory $root -WindowStyle Hidden
  Start-Sleep 5
}

# Independent, loopback-only quote reader for analysis; has no order RPC or order functions.
if (-not (Test-Port 8786) -and -not (Test-Cmd '*gateways/mt5/quotes_readonly.py*')) {
  Start-Process "$root\.venv-mt5\Scripts\python.exe" -ArgumentList 'gateways/mt5/quotes_readonly.py' -WorkingDirectory $root -WindowStyle Hidden
  Start-Sleep 2
}

if (-not (Test-Cmd '*scripts/run-local.mjs*')) {
  Start-Process 'C:\Program Files\nodejs\npm.cmd' -ArgumentList 'run', 'local' -WorkingDirectory $root -WindowStyle Hidden
  Start-Sleep 25
}

if (-not (Test-Cmd '*scripts/run-executor.mjs*')) {
  Start-Process 'C:\Program Files\nodejs\npm.cmd' -ArgumentList 'run', 'executor' -WorkingDirectory $root -WindowStyle Hidden
}

# DASH (day trade, paper): coletor de dados do MT5, somente leitura. Importa o histórico e depois segue ao vivo.
if (-not (Test-Cmd "*gateways/mt5/dash_collector.py*")) {
  Start-Process "$root\.venv-mt5\Scripts\python.exe" -ArgumentList "gateways/mt5/dash_collector.py" -WorkingDirectory $root -WindowStyle Hidden
}
} finally {
  if ($acquired) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
