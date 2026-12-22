@echo off
rem Robo de day trade do DASH (regra das 10:30). O modo vem de DASH_TRADER_MODE no .env.local; o padrao "observe" NAO envia ordens.
rem Abra antes o MetaTrader 5 e deixe-o logado. Para parar: crie o arquivo %LOCALAPPDATA%\Atlas\dash-trader\STOP
cd /d "%~dp0.."
if not exist ".venv-mt5\Scripts\python.exe" (
  echo Nao achei .venv-mt5 nesta pasta: %CD%
  echo Crie uma vez com:
  echo   py -3 -m venv .venv-mt5
  echo   .venv-mt5\Scripts\python.exe -m pip install -r gateways\mt5\requirements.txt
  pause
  exit /b 1
)
".venv-mt5\Scripts\python.exe" gateways\mt5\dash_trader.py status
".venv-mt5\Scripts\python.exe" gateways\mt5\dash_trader.py run
pause
