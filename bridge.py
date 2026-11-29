import asyncio
import ctypes
import socket
import struct
import sys
import websockets
import vgamepad as vg

def boost_windows_priority():
    if sys.platform != "win32":
        return
    try:
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        ctypes.windll.kernel32.SetPriorityClass(handle, 0x00000080)  # HIGH_PRIORITY_CLASS
        ctypes.windll.winmm.timeBeginPeriod(1)                       # 1ms timer
        print("✓ Windows HIGH_PRIORITY_CLASS + 1ms timer aktif!")
    except Exception as e:
        print(f"Öncelik uyarısı: {e}")

boost_windows_priority()

gamepad = vg.VX360Gamepad()
print("===============================================================")
print("  PES 2013 Ultra-Low-Latency ViGEmBus Tam Kol Köprüsü (v4)")
print("===============================================================")
print("✓ Sanal Xbox 360 Kolu aktif (16 Tuş + LT/RT + Sol/Sağ Analog)!")

# 14 Dijital Tuş (LT ve RT analog trigger olarak ayrı işlenir)
BIT_MAP = [
    (0,  vg.XUSB_BUTTON.XUSB_GAMEPAD_A),              # S -> Pas (A)
    (1,  vg.XUSB_BUTTON.XUSB_GAMEPAD_B),              # A -> Orta (B)
    (2,  vg.XUSB_BUTTON.XUSB_GAMEPAD_X),              # D -> Şut (X)
    (3,  vg.XUSB_BUTTON.XUSB_GAMEPAD_Y),              # W -> Uzun / Ara Pas (Y)
    (4,  vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_SHOULDER),  # Q -> L1 (LB)
    (5,  vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_SHOULDER), # E -> R1 (RB)
    (6,  vg.XUSB_BUTTON.XUSB_GAMEPAD_BACK),           # Space -> Select
    (7,  vg.XUSB_BUTTON.XUSB_GAMEPAD_START),          # Enter -> Start
    (8,  vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_UP),        # Yukarı
    (9,  vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_DOWN),      # Aşağı
    (10, vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_LEFT),      # Sol
    (11, vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_RIGHT),     # Sağ
    (14, vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_THUMB),     # V -> L3
    (15, vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_THUMB),    # B -> R3
]

def scale_axis(val_i8):
    if val_i8 == 0:
        return 0
    if val_i8 >= 127:
        return 32767
    if val_i8 <= -127:
        return -32768
    return int(val_i8 * 258)

async def handle_client(websocket):
    try:
        sock = websocket.transport.get_extra_info("socket")
        if sock is not None:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except Exception:
        pass

    print("✓ Chrome (Host) köprüye bağlandı (TCP_NODELAY + Tam Kol aktif)!")
    last_buttons = 0
    last_payload = None

    try:
        async for message in websocket:
            if not isinstance(message, bytes):
                continue

            if message == last_payload:
                continue
            last_payload = message

            # Yeni v4 formatı: 8 byte (<HBBbbbb)
            if len(message) == 8:
                buttons, lt, rt, lx, ly, rx, ry = struct.unpack("<HBBbbbb", message)
                diff = buttons ^ last_buttons
                last_buttons = buttons

                for bit, btn in BIT_MAP:
                    if diff & (1 << bit):
                        if buttons & (1 << bit):
                            gamepad.press_button(button=btn)
                        else:
                            gamepad.release_button(button=btn)

                gamepad.left_trigger(value=lt)
                gamepad.right_trigger(value=rt)
                gamepad.left_joystick(x_value=scale_axis(lx), y_value=scale_axis(ly))
                gamepad.right_joystick(x_value=scale_axis(rx), y_value=scale_axis(ry))
                gamepad.update()

            # Eski 2 byte formatı ile geriye uyumluluk
            elif len(message) == 2:
                buttons = struct.unpack("<H", message)[0]
                diff = buttons ^ last_buttons
                last_buttons = buttons

                for bit, btn in BIT_MAP:
                    if diff & (1 << bit):
                        if buttons & (1 << bit):
                            gamepad.press_button(button=btn)
                        else:
                            gamepad.release_button(button=btn)
                gamepad.update()

    except websockets.exceptions.ConnectionClosed:
        print("× Chrome bağlantısı kapandı. Sanal kol sıfırlanıyor...")
    finally:
        gamepad.reset()
        gamepad.update()

async def main():
    async with websockets.serve(
        handle_client,
        "127.0.0.1",
        8765,
        compression=None,
        max_queue=8,
        ping_interval=None
    ):
        print("▶ Ultra-Low-Latency WebSocket dinlemede: ws://127.0.0.1:8765")
        await asyncio.Future()

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nKöprü kapatıldı.")
