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
        ctypes.windll.kernel32.SetPriorityClass(handle, 0x00000080)
        ctypes.windll.winmm.timeBeginPeriod(1)
        print("✓ Windows HIGH_PRIORITY_CLASS + 1ms timer aktif!")
    except Exception as e:
        print(f"Öncelik uyarısı: {e}")

boost_windows_priority()

gamepad = vg.VX360Gamepad()
print("==========================================================")
print("  PES 2013 Ultra-Low-Latency ViGEmBus 2. Kol Köprüsü v3")
print("==========================================================")
print("✓ Sanal Xbox 360 Kolu (ViGEmBus) aktif!")

BIT_MAP = [
    (0,  vg.XUSB_BUTTON.XUSB_GAMEPAD_A),              # Cross / Pas (X)
    (1,  vg.XUSB_BUTTON.XUSB_GAMEPAD_B),              # Circle / Orta (C)
    (2,  vg.XUSB_BUTTON.XUSB_GAMEPAD_X),              # Square / Şut (Z)
    (3,  vg.XUSB_BUTTON.XUSB_GAMEPAD_Y),              # Triangle / Ara Pas (A)
    (4,  vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_SHOULDER),  # L1 (Q)
    (5,  vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_SHOULDER), # R1 (E)
    (6,  vg.XUSB_BUTTON.XUSB_GAMEPAD_BACK),           # Select (Space)
    (7,  vg.XUSB_BUTTON.XUSB_GAMEPAD_START),          # Start (Enter)
    (8,  vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_UP),        # Yukarı
    (9,  vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_DOWN),      # Aşağı
    (10, vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_LEFT),      # Sol
    (11, vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_RIGHT),     # Sağ
]

async def handle_client(websocket):
    try:
        sock = websocket.transport.get_extra_info("socket")
        if sock is not None:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except Exception:
        pass

    print("✓ Chrome (Host) köprüye bağlandı (TCP_NODELAY aktif)!")
    last_mask = 0
    try:
        async for message in websocket:
            if isinstance(message, bytes) and len(message) == 2:
                mask = struct.unpack("<H", message)[0]
                if mask == last_mask:
                    continue
                diff = mask ^ last_mask
                last_mask = mask

                for bit, btn in BIT_MAP:
                    if diff & (1 << bit):
                        if mask & (1 << bit):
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
