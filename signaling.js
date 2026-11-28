// WebRTC + Firebase Realtime Database Sinyalleşme ve Peer-to-Peer Köprüsü
export class WebRTCSignaler {
  constructor(firebaseDb, roomId, isHost, rtcConfig = null) {
    this.db = firebaseDb;
    this.roomId = roomId;
    this.isHost = isHost;
    this.rtcConfig = rtcConfig || {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" }
      ]
    };
    
    this.pc = new RTCPeerConnection(this.rtcConfig);
    this.dataChannel = null;
    this.onStateChange = null;
    this.onRemoteInput = null;
    this.onConnected = null;
  }

  log(msg) {
    console.log(`[WebRTC-${this.isHost ? "Host" : "Peer"}]`, msg);
    if (this.onStateChange) this.onStateChange(msg);
  }

  async start() {
    this.pc.oniceconnectionstatechange = () => {
      this.log(`ICE Durumu: ${this.pc.iceConnectionState}`);
      if (this.pc.iceConnectionState === "connected" || this.pc.iceConnectionState === "completed") {
        if (this.onConnected) this.onConnected();
      }
    };

    if (this.isHost) {
      // Host: Veri kanalını oluşturur ve offer yollar
      // maxRetransmits: 0 ve ordered: false en düşük gecikmeli UDP benzeri iletişim sağlar
      this.dataChannel = this.pc.createDataChannel("pes-input-sync", {
        ordered: false,
        maxRetransmits: 0
      });
      this.setupDataChannel();

      this.pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.pushIceCandidate("hostCandidates", event.candidate.toJSON());
        }
      };

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      await this.setRoomData("offer", { sdp: offer.sdp, type: offer.type });
      this.log("Offer oluşturuldu ve odaya yüklendi. Misafir bekleniyor...");

      // Misafirin Answer ve ICE adaylarını dinle
      this.listenAnswer();
      this.listenCandidates("peerCandidates");
    } else {
      // Misafir: Host'un veri kanalını bekle
      this.pc.ondatachannel = (event) => {
        this.dataChannel = event.channel;
        this.setupDataChannel();
        this.log("Veri kanalı karşı taraftan alındı.");
      };

      this.pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.pushIceCandidate("peerCandidates", event.candidate.toJSON());
        }
      };

      // Host'un Offer'ını dinle ve answer üret
      this.listenOffer();
      this.listenCandidates("hostCandidates");
    }
  }

  setupDataChannel() {
    if (!this.dataChannel) return;
    this.dataChannel.binaryType = "arraybuffer";
    
    this.dataChannel.onopen = () => {
      this.log("P2P Veri Kanalı Açıldı! Girdi senkronizasyonu hazır.");
      if (this.onConnected) this.onConnected();
    };

    this.dataChannel.onclose = () => {
      this.log("Veri Kanalı Kapandı.");
    };

    this.dataChannel.onmessage = (event) => {
      if (this.onRemoteInput) {
        this.onRemoteInput(event.data);
      }
    };
  }

  sendInput(data) {
    if (this.dataChannel && this.dataChannel.readyState === "open") {
      this.dataChannel.send(data);
    }
  }

  // Firebase Realtime DB yardımcı metodları (REST veya JS SDK köprüsü)
  async setRoomData(field, data) {
    const url = `${this.db.url}/rooms/${this.roomId}/${field}.json`;
    await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
  }

  async pushIceCandidate(folder, candidate) {
    const url = `${this.db.url}/rooms/${this.roomId}/${folder}.json`;
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(candidate)
    });
  }

  listenOffer() {
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/offer.json`);
        const offer = await res.json();
        if (offer && !this.pc.currentRemoteDescription) {
          clearInterval(pollInterval);
          this.log("Host Offer'ı alındı, Answer oluşturuluyor...");
          await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("answer", { sdp: answer.sdp, type: answer.type });
          this.log("Answer odaya yüklendi.");
        }
      } catch (e) {
        console.error("Offer alma hatası:", e);
      }
    }, 1000);
  }

  listenAnswer() {
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/answer.json`);
        const answer = await res.json();
        if (answer && !this.pc.currentRemoteDescription) {
          clearInterval(pollInterval);
          this.log("Misafir Answer'ı alındı, bağlantı bağlanıyor...");
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
        }
      } catch (e) {
        console.error("Answer alma hatası:", e);
      }
    }, 1000);
  }

  listenCandidates(targetFolder) {
    const seen = new Set();
    const pollInterval = setInterval(async () => {
      if (this.pc.iceConnectionState === "connected" || this.pc.iceConnectionState === "completed") {
        clearInterval(pollInterval);
        return;
      }
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/${targetFolder}.json`);
        const data = await res.json();
        if (data) {
          for (const key of Object.keys(data)) {
            if (!seen.has(key)) {
              seen.add(key);
              await this.pc.addIceCandidate(new RTCIceCandidate(data[key]));
            }
          }
        }
      } catch (e) {
        console.error("Candidate dinleme hatası:", e);
      }
    }, 1200);
  }

  destroy() {
    if (this.dataChannel) this.dataChannel.close();
    if (this.pc) this.pc.close();
  }
}
