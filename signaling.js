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
    this.onIceCandidateFound = null;
  }

  log(category, msg, type = "") {
    if (this.onStateChange) this.onStateChange(category, msg, type);
    console.log(`[${category}] [WebRTC-${this.isHost ? "Host" : "Peer"}]`, msg);
  }

  async start() {
    this.log("NET", `WebRTC motoru başlatılıyor. ICE sunucuları: ${this.rtcConfig.iceServers.length} adet STUN.`);

    this.pc.oniceconnectionstatechange = () => {
      const state = this.pc.iceConnectionState;
      let type = "";
      if (state === "connected" || state === "completed") type = "ok";
      if (state === "failed" || state === "disconnected") type = "err";
      this.log("NET", `ICE Bağlantı Durumu: [${state.toUpperCase()}]`, type);

      if (state === "connected" || state === "completed") {
        if (this.onConnected) this.onConnected();
      }
    };

    this.pc.onsignalingstatechange = () => {
      this.log("NET", `Signaling Durumu: [${this.pc.signalingState}]`);
    };

    this.pc.onconnectionstatechange = () => {
      this.log("NET", `PeerConnection Durumu: [${this.pc.connectionState}]`);
    };

    if (this.isHost) {
      // Host: Veri kanalını aç
      this.log("NET", "DataChannel açılıyor: (name: 'pes-input-sync', ordered: false, maxRetransmits: 0)");
      this.dataChannel = this.pc.createDataChannel("pes-input-sync", {
        ordered: false,
        maxRetransmits: 0
      });
      this.setupDataChannel();

      this.pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.log("NET", `Yerel ICE Candidate bulundu: ${event.candidate.type} ${event.candidate.protocol} ${event.candidate.address || ""}:${event.candidate.port || ""}`);
          this.pushIceCandidate("hostCandidates", event.candidate.toJSON());
        } else {
          this.log("NET", "Tüm yerel ICE adayları tarandı (Gathering Complete).");
        }
      };

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.log("DUMP", `SDP Offer Üretildi (${offer.sdp.length} byte). Firebase'e yükleniyor...`);
      await this.setRoomData("offer", { sdp: offer.sdp, type: offer.type });
      this.log("NET", "Offer Firebase'e yüklendi. Misafir (P2) yanıtı bekleniyor...", "ok");

      this.listenAnswer();
      this.listenCandidates("peerCandidates");
    } else {
      // Misafir: Host'un veri kanalını bekle
      this.pc.ondatachannel = (event) => {
        this.log("NET", `DataChannel karşıdan alındı: ID=${event.channel.id}, Label=${event.channel.label}`);
        this.dataChannel = event.channel;
        this.setupDataChannel();
      };

      this.pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.log("NET", `Yerel ICE Candidate bulundu: ${event.candidate.type} ${event.candidate.protocol} ${event.candidate.address || ""}:${event.candidate.port || ""}`);
          this.pushIceCandidate("peerCandidates", event.candidate.toJSON());
        } else {
          this.log("NET", "Tüm yerel ICE adayları tarandı (Gathering Complete).");
        }
      };

      this.listenOffer();
      this.listenCandidates("hostCandidates");
    }
  }

  setupDataChannel() {
    if (!this.dataChannel) return;
    this.dataChannel.binaryType = "arraybuffer";
    
    this.dataChannel.onopen = () => {
      this.log("NET", "✓ DATA CHANNEL AÇILDI! P2P sıfır-gecikme tüneli devrede.", "ok");
      if (this.onConnected) this.onConnected();
    };

    this.dataChannel.onclose = () => {
      this.log("NET", "Data Channel kapandı.", "err");
    };

    this.dataChannel.onerror = (e) => {
      this.log("NET", `Data Channel Hatası: ${e.message || "Bilinmiyor"}`, "err");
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

  // WebRTC İstatistik ve Dump Çıkarıcı
  async dumpStats() {
    const stats = await this.pc.getStats();
    const dump = [];
    stats.forEach((report) => {
      if (report.type === "candidate-pair" && report.state === "succeeded") {
        dump.push(`[Active Pair] RTT: ${report.currentRoundTripTime ? (report.currentRoundTripTime * 1000).toFixed(1) + "ms" : "N/A"}`);
        dump.push(`[Packets] Gönderilen: ${report.packetsSent || 0} | Alınan: ${report.packetsReceived || 0}`);
      }
      if (report.type === "data-channel") {
        dump.push(`[DataChannel] Gönderilen Byte: ${report.bytesSent || 0} | Alınan Byte: ${report.bytesReceived || 0}`);
      }
    });
    return dump;
  }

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
    this.log("NET", "Host'un SDP Offer paketi dinleniyor...");
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/offer.json`);
        const offer = await res.json();
        if (offer && !this.pc.currentRemoteDescription) {
          clearInterval(pollInterval);
          this.log("NET", "Host Offer'ı Firebase'den başarıyla okundu.", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("answer", { sdp: answer.sdp, type: answer.type });
          this.log("DUMP", `SDP Answer oluşturuldu ve odaya gönderildi (${answer.sdp.length} byte).`, "ok");
        }
      } catch (e) {
        this.log("NET", `Offer okuma hatası: ${e.message}`, "err");
      }
    }, 1000);
  }

  listenAnswer() {
    this.log("NET", "Misafir'in SDP Answer paketi dinleniyor...");
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/answer.json`);
        const answer = await res.json();
        if (answer && !this.pc.currentRemoteDescription) {
          clearInterval(pollInterval);
          this.log("NET", "Misafir Answer'ı Firebase'den başarıyla okundu.", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
          this.log("NET", "Remote Description kuruldu. Doğrudan P2P el sıkışması tamamlanıyor...", "ok");
        }
      } catch (e) {
        this.log("NET", `Answer okuma hatası: ${e.message}`, "err");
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
              const cand = data[key];
              this.log("NET", `Karşı tarafın ICE adayı eklendi: ${cand.candidate ? cand.candidate.substring(0, 35) + "..." : "candidate"}`);
              await this.pc.addIceCandidate(new RTCIceCandidate(cand));
            }
          }
        }
      } catch (e) {
        // Hata
      }
    }, 1200);
  }

  destroy() {
    if (this.dataChannel) this.dataChannel.close();
    if (this.pc) this.pc.close();
  }
}
