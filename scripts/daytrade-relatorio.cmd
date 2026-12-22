@echo off
rem Resumo do robo de day trade (dias acompanhados e operacoes simuladas). Nao precisa do MetaTrader.
cd /d "%~dp0.."
".venv-mt5\Scripts\python.exe" gateways\mt5\dash_trader.py report
pause
