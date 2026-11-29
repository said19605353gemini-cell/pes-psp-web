"""
PES 2013 WebRTC - Hızlı Sistem & ViGEmBus Teşhis Aracı (SYS DUMP)
Bu dosyayı çalıştırdığınızda tüm sistem bileşenlerini test edip sys_dump.txt oluşturur.
"""
import ctypes
import platform
import socket
import sys
import time
import traceback

lines = []
def out(msg):
    print(msg)
    lines.append(msg)

out("================ [PES 2013 PC SYS DIAGNOSTIC DUMP] ================")
out(f"Python   : {sys.version}")
out(f"OS       : {platform.platform()} ({platform.machine()})")

# 1. Port 8765 kontrolü
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
port_in_use = s.connect_ex(("127.0.0.1", 8765)) == 0
s.close()
out(f"Port 8765: {'AÇIK (bridge.py çalışıyor)' if port_in_use else 'KAPALI (bridge.py çalışmıyor)'}")

# 2. Kütüphane kontrolü
for mod in ("websockets", "vgamepad"):
    try:
        m = __import__(mod)
        out(f"Modül {mod:10s}: KURULU ({getattr(m, '__version__', 'ok')})")
    except Exception as e:
        out(f"Modül {mod:10s}: EKSİK -> {e}")

# 3. XInput slot kontrolü
class XINPUT_GAMEPAD(ctypes.Structure):
    _fields_ = [("wButtons", ctypes.c_ushort), ("bLT", ctypes.c_ubyte), ("bRT", ctypes.c_ubyte),
                ("sLX", ctypes.c_short), ("sLY", ctypes.c_short), ("sRX", ctypes.c_short), ("sRY", ctypes.c_short)]
class XINPUT_STATE(ctypes.Structure):
    _fields_ = [("dwPacketNumber", ctypes.c_ulong), ("Gamepad", XINPUT_GAMEPAD)]

def get_slots():
    res_list = []
    for dll in ("xinput1_4.dll", "xinput1_3.dll", "xinput9_1_0.dll"):
        try:
            xi = ctypes.windll.LoadLibrary(dll)
            st = XINPUT_STATE()
            for i in range(4):
                if xi.XInputGetState(i, ctypes.byref(st)) == 0:
                    res_list.append((i + 1, st.Gamepad.wButtons))
            return dll, res_list
        except Exception:
            continue
    return "YOK", []

dll_name, slots_before = get_slots()
out(f"XInput DLL       : {dll_name}")
out(f"Mevcut Slotlar   : {slots_before}")

# 4. ViGEmBus canlı test (Sanal kol açıp A tuşuna basıp XInput'tan geri oku)
try:
    import vgamepad as vg
    gp = vg.VX360Gamepad()
    time.sleep(0.5)
    _, slots_after = get_slots()
    out(f"Test Kol Sonrası : {slots_after}")

    gp.press_button(button=vg.XUSB_BUTTON.XUSB_GAMEPAD_A)
    gp.update()
    time.sleep(0.2)
    _, slots_pressed = get_slots()
    out(f"A Tuşu Basılıyken: {slots_pressed} (0x1000 = 4096 görünmeli)")

    gp.reset()
    gp.update()
    out("ViGEmBus Testi   : ✓ BAŞARILI")
except Exception as e:
    out(f"ViGEmBus Testi   : ✗ HATA -> {e}")
    out(traceback.format_exc())

out("===================================================================")
with open("sys_dump.txt", "w", encoding="utf-8") as f:
    f.write("\n".join(lines))
print("\nRapor 'sys_dump.txt' dosyasına kaydedildi.")
input("Kapatmak için Enter'a basın...")
