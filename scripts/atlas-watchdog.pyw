"""Quiet Windows session monitor for Genial MT5 and the local Atlas services."""

import csv
import ctypes
import io
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import subprocess
import threading
import time


ROOT = Path(__file__).resolve().parent.parent
TERMINAL = Path(r"C:\Program Files\Genial Investimentos MetaTrader 5\terminal64.exe")
SCRIPT = ROOT / "scripts" / "start-atlas.ps1"
NO_WINDOW = subprocess.CREATE_NO_WINDOW
LOG_DIR = Path(os.environ.get("LOCALAPPDATA", str(ROOT))) / "Atlas"
LOG_DIR.mkdir(parents=True, exist_ok=True)
STOP_FLAG = LOG_DIR / "atlas-stopped.flag"
logger = logging.getLogger("atlas-watchdog")
logger.setLevel(logging.INFO)
handler = RotatingFileHandler(LOG_DIR / "atlas-watchdog.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
logger.addHandler(handler)


def mt5_running():
    result = subprocess.run(
        ["tasklist.exe", "/FI", "IMAGENAME eq terminal64.exe", "/FO", "CSV", "/NH"],
        capture_output=True,
        text=True,
        creationflags=NO_WINDOW,
        timeout=8,
        check=False,
    )
    if result.returncode != 0:
        logger.warning("Falha ao consultar processo MT5: codigo %s", result.returncode)
        return None
    return any(row and row[0].lower() == "terminal64.exe"
               for row in csv.reader(io.StringIO(result.stdout)))


def maintain_atlas():
    while True:
        if STOP_FLAG.exists():
            logger.info("Parada manual ativa; monitor encerrado")
            return
        try:
            if mt5_running():
                result = subprocess.run(
                    ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT)],
                    cwd=ROOT,
                    creationflags=NO_WINDOW,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=600,
                    check=False,
                )
                if result.returncode:
                    logger.error("Inicializacao dos servicos falhou: codigo %s", result.returncode)
        except (OSError, subprocess.TimeoutExpired) as error:
            logger.error("Falha na manutencao dos servicos: %s", type(error).__name__)
        time.sleep(300)


def main():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    mutex = kernel.CreateMutexW(None, False, "Local\\ATLAS-Watchdog")
    if not mutex:
        logger.error("Nao foi possivel criar o mutex do monitor: codigo %s", ctypes.get_last_error())
        return
    if ctypes.get_last_error() == 183:
        return
    logger.info("Monitor iniciado")
    threading.Thread(target=maintain_atlas, daemon=True).start()
    missing_since = None
    # Give the Windows startup entry time to launch MT5 before monitoring it.
    time.sleep(15)
    while True:
        if STOP_FLAG.exists():
            logger.info("Parada manual ativa; monitor encerrado")
            return
        try:
            running = mt5_running()
            if running is True:
                missing_since = None
            elif running is False:
                if missing_since is None:
                    missing_since = time.monotonic()
                elif time.monotonic() - missing_since > 4:
                    subprocess.Popen([str(TERMINAL)], cwd=TERMINAL.parent)
                    logger.warning("MT5 ausente por mais de 4 segundos; reinicializacao solicitada")
                    missing_since = time.monotonic()
        except (OSError, subprocess.TimeoutExpired) as error:
            logger.error("Falha ao monitorar ou iniciar MT5: %s", type(error).__name__)
        time.sleep(1)


if __name__ == "__main__":
    main()
