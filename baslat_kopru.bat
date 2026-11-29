@echo off
title PES 2013 ViGEmBus 2. Kol Koprusu
echo Gerekli kutuphaneler kontrol ediliyor...
py -3 -m pip install --quiet websockets vgamepad
echo.
py -3 bridge.py
pause
