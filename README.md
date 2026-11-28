# PES PSP Web Arena - GitHub Pages Kurulum ve Kullanım Rehberi

Bu proje, **PES 2013 / PES 2014 PSP** oyununu hiçbir sunucu (backend/VPS) masrafı olmadan, tamamen tarayıcı içinde (WebAssembly) ve **WebRTC Peer-to-Peer** bağlantıyla iki kişi oynamanız için hazırlanmıştır.

---

### 📂 Proje Dosyaları
* [index.html](file:///C:/Users/SaidNurs/.gemini/antigravity/scratch/PESWebP2P/index.html) - Kullanıcı arayüzü, oda yönetimi ve emülatör köprüsü.
* [signaling.js](file:///C:/Users/SaidNurs/.gemini/antigravity/scratch/PESWebP2P/signaling.js) - Firebase Realtime DB üzerinden WebRTC SDP ve ICE takas motoru.
* [coi-serviceworker.js](file:///C:/Users/SaidNurs/.gemini/antigravity/scratch/PESWebP2P/coi-serviceworker.js) - GitHub Pages'te `SharedArrayBuffer` açan Cross-Origin Isolation servis çalışanı.

---

### 🚀 1. GitHub Pages'e Yükleme (Adım Adım)
1. GitHub'da yeni bir public repository açın (örn: `pes-psp-web`).
2. `PESWebP2P` klasörü altındaki 3 dosyayı (`index.html`, `signaling.js`, `coi-serviceworker.js`) repoya yükleyin (commit & push).
3. Reponuzun **Settings > Pages** sekmesine gidin.
4. **Source** kısmını `Deploy from a branch` -> `main` / `root` seçip **Save** butonuna tıklayın.
5. 1-2 dakika içinde `https://kullaniciadi.github.io/pes-psp-web` adresinde siteniz yayına girecektir.

---

### ⚙️ 2. Firebase Kurulumu (Tamamen Ücretsiz)
1. [Firebase Console](https://console.firebase.google.com/)'a gidin ve ücretsiz bir proje açın (Spark Plan).
2. **Build > Realtime Database** sekmesine gelin ve bir veritabanı oluşturun (örneğin Belçika veya ABD sunucusu).
3. **Rules (Kurallar)** sekmesini açın ve geçici olarak okuma-yazma izni verin:
   ```json
   {
     "rules": {
       ".read": true,
       ".write": true
     }
   }
   ```
4. Veritabanınızın URL'sini kopyalayın:
   `https://projeniz-default-rtdb.firebaseio.com`

---

### 🎮 3. Oyunu Başlatma ve Maç Yapma
1. İki oyuncu da tarayıcıdan GitHub Pages linkine girer.
2. **1. Adım:** Her iki oyuncu da kendi bilgisayarındaki aynı **PES 2013 veya PES 2014 PSP .iso** dosyasını seçer. (Sistem anında SHA-256 doğrulamasını yapar).
3. **2. Adım:** Firebase Database URL'nizi yapıştırın.
4. **3. Adım:**
   - **Host (1. Oyuncu):** Bir oda adı belirler (örn: `pes13-final`) ve **"Oda Aç (Host - P1)"** butonuna basar.
   - **Misafir (2. Oyuncu):** Aynı oda adını yazar ve **"Odaya Katıl (P2)"** butonuna basar.
5. WebRTC bağlantısı kurulduğu anda durum **"Bağlandı (P2P Aktif)"** yeşile döner.
6. **"🎮 Emülatörü Başlat"** butonuna basıldığında PSP emülatörü doğrudan tarayıcıda başlar.
7. Gamepad tuş basımları doğrudan P2P kanalı üzerinden sıfır gecikmeyle iki oyuncu arasında senkronize edilir.
