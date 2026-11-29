@echo off
title PES 2013 ViGEmBus Koprusu v5 (SYS DEBUG)
py -3 -m pip install --quiet websockets vgamepad
py -3 bridge.py
pause
