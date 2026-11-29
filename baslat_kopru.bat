@echo off
title PES 2013 Ultra-Low-Latency ViGEmBus Tam Kol Koprusu v4
py -3 -m pip install --quiet websockets vgamepad
py -3 bridge.py
pause
