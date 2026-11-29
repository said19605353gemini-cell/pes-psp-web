# PES 2013 WebRTC PS Kafe (Canlı Yayın + Sanal 2. Kol)

Bilgisayarında kurulu olan **PES 2013 PC** sürümünü GitHub Pages + WebRTC üzerinden 60 FPS yayınlayarak arkadaşının sadece tarayıcıdan bağlanıp **2. Kol** olarak 1v1 maç yapmasını sağlar.

## Dosya Yapısı
- **GitHub Pages'e yüklenecekler:** `index.html`, `signaling.js`
- **Sadece Host PC'de çalıştırılacaklar:** `bridge.py`, `baslat_kopru.bat`, `requirements.txt`
- **Firebase kuralları (opsiyonel):** `firebase.json`, `database.rules.json`

## Kurulum ve Çalıştırma (Host PC)
1. **ViGEmBus** sürücüsünün kurulu olduğundan emin olun.
2. `baslat_kopru.bat` dosyasına çift tıklayın (Python `websockets` ve `vgamepad` kütüphanelerini otomatik kurup sanal Xbox 360 kolunu başlatır).
3. `Win + R` -> `joy.cpl` yazıp **Controller (XBOX 360 For Windows)** göründüğünü doğrulayın.
4. PES 2013 klasöründeki `settings.exe` uygulamasını açın:
   - **Display:** `Windowed` (Pencere modu) seçin.
   - **Controller -> Controller 2:** `Controller (XBOX 360 For Windows)` seçin ve kaydedin.
5. `index.html` ve `signaling.js` dosyalarını GitHub Pages reponuza yükleyin.

## Maç Başlatma
1. **Host:** Siteyi aç -> `1. ODA AÇ` -> Üretilen 4 haneli Key'i arkadaşına gönder.
2. **Misafir:** Aynı linki aç -> Key'i yaz -> `2. KATIL` butonuna bas.
3. **Host:** `PES 2013 Ekranını Paylaş (60 FPS)` butonuna basıp açılan pencereden PES 2013'ü seç.
4. **Misafir:** Görüntü gelince `Sesi Aç` / `Tam Ekran` butonlarını kullanıp klavye veya kendi gamepad'iyle 2. oyuncu olarak oynayabilir.
