@echo off
rem Observacao do day trade (regra das 10:30). SOMENTE LEITURA: nao envia ordens. Deixe o MetaTrader aberto.
cd /d "%~dp0.."
".venv-mt5\Scripts\python.exe" scripts\research\win_shadow.py
pause
