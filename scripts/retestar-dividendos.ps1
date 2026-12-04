param()

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$folder = Join-Path $repo 'artifacts/cotahist'
$archives = @(2023..2026 | ForEach-Object { Join-Path $folder "COTAHIST_A$_.ZIP" })
$missing = @($archives | Where-Object { -not (Test-Path -LiteralPath $_) })
if ($missing.Count -gt 0) {
  throw "Baixe os arquivos oficiais da B3 e coloque em $folder : $($missing -join ', ')"
}
$doc = [System.IO.File]::ReadAllText((Join-Path $repo 'docs/BACKTEST_DIVIDENDOS.md'))
$match = [regex]::Match($doc, 'Histórico oficial da B3 de 58 ações \(([^)]+)\)')
if (-not $match.Success) { throw 'Não foi possível ler a lista das 58 ações do documento.' }
$tickers = ($match.Groups[1].Value -split ',\s*')
if ($tickers.Count -ne 58) { throw "Lista inesperada: $($tickers.Count) ações." }
$csv = Join-Path $folder 'dividendos-2023-2026.csv'
$python = Join-Path $repo '.venv-mt5/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) { throw "Python local ausente: $python" }

Push-Location $repo
try {
  & $python -I 'scripts/cotahist_extract.py' $csv ($tickers -join ',') @archives
  if ($LASTEXITCODE -ne 0) { throw 'A extração COTAHIST falhou.' }
  $env:ATLAS_BACKTEST_CSV = $csv
  & npm.cmd exec vitest run 'tests/research-dividends.test.ts'
  if ($LASTEXITCODE -ne 0) { throw 'O backtest falhou; o documento anterior foi preservado se o teste não chegou à escrita.' }
  Write-Output "ATLAS_BACKTEST_CSV=$csv"
} finally {
  Pop-Location
}
