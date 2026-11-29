import asyncio
import struct
import websockets
import vgamepad as vg

# ViGEmBus üzerinden sanal Xbox 360 Kolu oluştur
gamepad = vg.VX360Gamepad()
print("=====================================================")
print("  PES 2013 WebRTC -> ViGEmBus Sanal 2. Kol Köprüsü")
print("=====================================================")
print("✓ Sanal Xbox 360 Kolu (ViGEmBus) aktif!")
print("  (Doğrulamak için Win+R -> joy.cpl yazabilirsiniz)")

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
    print("✓ Chrome (Host) köprüye bağlandı! 2. Oyuncu tuşları bekleniyor...")
    last_mask = 0
    try:
        async for message in websocket:
            if isinstance(message, bytes) and len(message) == 2:
                mask = struct.unpack("<H", message)[0]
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
    async with websockets.serve(handle_client, "127.0.0.1", 8765):
        print("▶ WebSocket Köprüsü dinlemede: ws://127.0.0.1:8765")
        await asyncio.Future()

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nKöprü kapatıldı.")
