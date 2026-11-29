import asyncio
import ctypes
import datetime
import json
import logging
import socket
import struct
import sys
import traceback
import websockets
import vgamepad as vg

BRIDGE_VERSION = "v5"

# Hem konsola hem bridge_debug.log dosyasına ayrıntılı yaz
logging.basicConfig(
    level=logging.INFO,
    format="[%(asctime)s] [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler("bridge_debug.log", encoding="utf-8", mode="w")
    ]
)
log = logging.getLogger("PESBridge")

def boost_windows_priority():
    if sys.platform != "win32":
        return
    try:
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        ctypes.windll.kernel32.SetPriorityClass(handle, 0x00000080)
        ctypes.windll.winmm.timeBeginPeriod(1)
        log.info("✓ Windows HIGH_PRIORITY_CLASS + 1ms timer aktif.")
    except Exception as e:
        log.warning(f"Öncelik uyarısı: {e}")

# Windows XInput slotlarını tara (1..4 arası hangileri bağlı?)
class XINPUT_GAMEPAD(ctypes.Structure):
    _fields_ = [
        ("wButtons", ctypes.c_ushort),
        ("bLeftTrigger", ctypes.c_ubyte),
        ("bRightTrigger", ctypes.c_ubyte),
        ("sThumbLX", ctypes.c_short),
        ("sThumbLY", ctypes.c_short),
        ("sThumbRX", ctypes.c_short),
        ("sThumbRY", ctypes.c_short),
    ]

class XINPUT_STATE(ctypes.Structure):
    _fields_ = [("dwPacketNumber", ctypes.c_ulong), ("Gamepad", XINPUT_GAMEPAD)]

def scan_xinput_slots():
    active = []
    if sys.platform != "win32":
        return active
    xinput = None
    for dll in ("xinput1_4.dll", "xinput1_3.dll", "xinput9_1_0.dll"):
        try:
            xinput = ctypes.windll.LoadLibrary(dll)
            break
        except Exception:
            continue
    if not xinput:
        log.error("XInput DLL bulunamadı!")
        return active

    state = XINPUT_STATE()
    for idx in range(4):
        res = xinput.XInputGetState(idx, ctypes.byref(state))
        if res == 0:  # ERROR_SUCCESS
            active.append(idx + 1)  # 1-tabanlı (Slot 1..4)
    return active

boost_windows_priority()

log.info("===================================================================")
log.info(f"  PES 2013 ViGEmBus Tam Kol Köprüsü ({BRIDGE_VERSION} - SYS DEBUG)")
log.info("===================================================================")

before_slots = scan_xinput_slots()
log.info(f"Köprü öncesi bağlı XInput Slotları: {before_slots}")

try:
    gamepad = vg.VX360Gamepad()
    log.info("✓ ViGEmBus Sanal Xbox 360 Kolu başarıyla oluşturuldu!")
except Exception as e:
    log.error("CRITICAL: ViGEmBus sanal kol oluşturulamadı! Sürücü kurulu mu?")
    log.error(traceback.format_exc())
    sys.exit(1)

import time
time.sleep(0.5)
after_slots = scan_xinput_slots()
new_slots = [s for s in after_slots if s not in before_slots]
log.info(f"Köprü sonrası bağlı XInput Slotları: {after_slots} | Yeni Sanal Kol Slotu: {new_slots or after_slots}")
if not after_slots:
    log.error("UYARI: Windows hiçbir XInput slotu görmüyor! ViGEmBus sürücüsünü kontrol edin.")

BIT_MAP = [
    (0,  vg.XUSB_BUTTON.XUSB_GAMEPAD_A,              "A(Pas)"),
    (1,  vg.XUSB_BUTTON.XUSB_GAMEPAD_B,              "B(Orta)"),
    (2,  vg.XUSB_BUTTON.XUSB_GAMEPAD_X,              "X(Sut)"),
    (3,  vg.XUSB_BUTTON.XUSB_GAMEPAD_Y,              "Y(Uzun)"),
    (4,  vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_SHOULDER,  "L1"),
    (5,  vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_SHOULDER, "R1"),
    (6,  vg.XUSB_BUTTON.XUSB_GAMEPAD_BACK,           "Select"),
    (7,  vg.XUSB_BUTTON.XUSB_GAMEPAD_START,          "Start"),
    (8,  vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_UP,        "UP"),
    (9,  vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_DOWN,      "DOWN"),
    (10, vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_LEFT,      "LEFT"),
    (11, vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_RIGHT,     "RIGHT"),
    (14, vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_THUMB,     "L3"),
    (15, vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_THUMB,    "R3"),
]

def scale_axis(val_i8):
    if val_i8 == 0: return 0
    if val_i8 >= 127: return 32767
    if val_i8 <= -127: return -32768
    return int(val_i8 * 258)

async def handle_client(websocket):
    try:
        sock = websocket.transport.get_extra_info("socket")
        if sock is not None:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except Exception:
        pass

    slots = scan_xinput_slots()
    log.info(f"✓ Tarayıcı (Host) bağlandı! Aktif XInput Slotları: {slots}")

    # Tarayıcıya sürüm + XInput slot bilgisini gönder
    await websocket.send(json.dumps({
        "type": "BRIDGE_HELLO",
        "version": BRIDGE_VERSION,
        "xinput_slots": slots,
        "vigem_ok": True
    }))

    last_buttons = 0
    last_payload = None
    applied_count = 0

    try:
        async for message in websocket:
            if not isinstance(message, bytes):
                continue
            if message == last_payload:
                continue
            last_payload = message

            try:
                if len(message) == 8:
                    buttons, lt, rt, lx, ly, rx, ry = struct.unpack("<HBBbbbb", message)
                    diff = buttons ^ last_buttons
                    last_buttons = buttons

                    active_names = []
                    for bit, btn, name in BIT_MAP:
                        if buttons & (1 << bit):
                            active_names.append(name)
                        if diff & (1 << bit):
                            if buttons & (1 << bit):
                                gamepad.press_button(button=btn)
                            else:
                                gamepad.release_button(button=btn)

                    if lt > 10: active_names.append(f"L2({lt})")
                    if rt > 10: active_names.append(f"R2({rt})")

                    gamepad.left_trigger(value=lt)
                    gamepad.right_trigger(value=rt)
                    gamepad.left_joystick(x_value=scale_axis(lx), y_value=scale_axis(ly))
                    gamepad.right_joystick(x_value=scale_axis(rx), y_value=scale_axis(ry))
                    gamepad.update()

                    applied_count += 1
                    btn_str = ", ".join(active_names) if active_names else "BOS"
                    if applied_count <= 25 or active_names:
                        log.info(f"[PKT #{applied_count}] 0x{buttons:04X} -> {btn_str} | L({lx},{ly}) R({rx},{ry})")

                    # İlk 10 pakette ve her 25 pakette bir tarayıcıya onay gönder
                    if applied_count <= 10 or applied_count % 25 == 0:
                        await websocket.send(json.dumps({
                            "type": "BRIDGE_ACK",
                            "applied": applied_count,
                            "buttons_text": btn_str
                        }))
                else:
                    err_msg = f"Geçersiz paket boyutu: {len(message)} byte (8 byte bekleniyordu)"
                    log.error(err_msg)
                    await websocket.send(json.dumps({"type": "BRIDGE_ERR", "error": err_msg}))
            except Exception as ex:
                err_txt = f"Paket işleme hatası: {ex}"
                log.error(err_txt)
                log.error(traceback.format_exc())
                await websocket.send(json.dumps({"type": "BRIDGE_ERR", "error": err_txt}))

    except websockets.exceptions.ConnectionClosed:
        log.info("× Tarayıcı bağlantısı kapandı. Sanal kol sıfırlanıyor...")
    finally:
        gamepad.reset()
        gamepad.update()

async def main():
    try:
        async with websockets.serve(
            handle_client,
            "127.0.0.1",
            8765,
            compression=None,
            max_queue=8,
            ping_interval=None
        ):
            log.info("▶ WebSocket Köprüsü dinlemede: ws://127.0.0.1:8765")
            log.info("  (Loglar ayrıca bridge_debug.log dosyasına kaydediliyor)")
            await asyncio.Future()
    except OSError as e:
        log.error(f"PORT HATASI (8765): Başka bir bridge.py zaten açık olabilir! Detay: {e}")
        raise

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("Köprü kapatıldı.")
    except Exception:
        log.error(traceback.format_exc())
