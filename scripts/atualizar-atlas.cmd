@echo off
rem Atualiza o ATLAS depois das mudancas de 04/12/2026. NAO liga o robo e nao envia ordens.
cd /d "%~dp0.."
set LOG=atualizacao-atlas.log
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
  echo O ATLAS ainda esta rodando. Reinicie o computador e abra este arquivo de novo.
  pause
  exit /b 1
)
echo [1/3] Instalando dependencias...
call npm install > %LOG% 2>&1
if errorlevel 1 goto falhou
echo [2/3] Montando o aplicativo (build)...
call npm run build >> %LOG% 2>&1
if errorlevel 1 goto falhou
echo [3/3] Rodando os testes...
call npm test >> %LOG% 2>&1
if errorlevel 1 (
  echo Build OK, mas algum teste falhou. Nao ligue o ATLAS ainda; mande o arquivo %LOG% ao Claude.
  pause
  exit /b 1
)
echo Tudo certo. Detalhes em %LOG%.
pause
exit /b 0
:falhou
echo Algo falhou. Nao ligue o ATLAS ainda; mande o arquivo %LOG% ao Claude.
pause
exit /b 1
