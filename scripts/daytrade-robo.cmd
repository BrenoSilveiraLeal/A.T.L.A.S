@echo off
rem Robo de day trade do DASH (regra das 10:30). O modo vem de DASH_TRADER_MODE no .env.local; o padrao "observe" NAO envia ordens.
rem Abra antes o MetaTrader 5 Day Trade da Genial e deixe-o logado. Para parar: crie o arquivo %LOCALAPPDATA%\Atlas\dash-trader\STOP
cd /d "%~dp0.."
".venv-mt5\Scripts\python.exe" gateways\mt5\dash_trader.py status
".venv-mt5\Scripts\python.exe" gateways\mt5\dash_trader.py run
pause
