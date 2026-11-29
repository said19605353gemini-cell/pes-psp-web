# PES 2013 WebRTC PS Kafe (v5 - Tam SYS DEBUG & DUMP)

## Sorun Teşhisi (Ne Hata Varsa Görme)
1. **Tarayıcıda (`index.html`):**
   - Sol panelde **TX / RX / WS / SON TUŞ / XINPUT SLOT / HATA SAYISI** canlı görünür.
   - `SYS DUMP` veya `📋 TAM SYS DUMP KOPYALA` butonuna basarak tüm sürüm, WebRTC, DataChannel, WebSocket, XInput slot ve hata kayıtlarını tek seferde kopyalayabilirsin.
   - `🧪 TEST TUŞU GÖNDER` butonuyla tek tıkla 300ms Sağ+Pas darbesi gönderip zinciri test edebilirsin.
   - `index.html` ve `signaling.js` sürümleri uyuşmazsa (GitHub cache sorunu) anında kırmızı uyarı verir.
2. **Host PC'de (`bridge.py` + `diag_test.py`):**
   - `bridge.py` her gelen tuşu konsola ve `bridge_debug.log` dosyasına yazar; aktif XInput slotlarını tarayıcıya geri bildirir.
   - `diag_test.bat` dosyasını çalıştırarak ViGEmBus + XInput + Port 8765 testini yapıp `sys_dump.txt` alabilirsin.
