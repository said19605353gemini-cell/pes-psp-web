// WebRTC + Firebase Realtime Database Sinyalleşme ve Cloud Gaming (Video Stream + P2P Input) Köprüsü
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
    this.onRemoteStream = null;
    this.localStream = null;
  }

  log(category, msg, type = "") {
    if (this.onStateChange) this.onStateChange(category, msg, type);
    console.log(`[${category}] [WebRTC-${this.isHost ? "Host" : "Peer"}]`, msg);
  }

  // Host emülatör canvas görüntüsünü video akışı olarak ekler
  async attachStream(stream) {
    this.localStream = stream;
    stream.getTracks().forEach((track) => {
      this.pc.addTrack(track, stream);
      this.log("NET", `Canlı Medya Kanalı Eklendi: ${track.kind} (${track.label || "Canvas Stream"})`, "ok");
    });

    // Eğer bağlantı zaten kurulmuşsa yeni Offer gönder (Renegotiation)
    if (this.pc.signalingState !== "closed" && this.isHost) {
      try {
        const offer = await this.pc.createOffer();
        await this.pc.setLocalDescription(offer);
        this.log("NET", "🎥 Canlı video için yeni Offer (Renegotiation) gönderiliyor...");
        await this.setRoomData("streamOffer", { sdp: offer.sdp, type: offer.type });
        this.listenStreamAnswer();
      } catch (err) {
        this.log("NET", `Stream Offer hatası: ${err.message}`, "err");
      }
    }
  }

  listenStreamAnswer() {
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/streamAnswer.json`);
        const answer = await res.json();
        if (answer) {
          clearInterval(pollInterval);
          this.log("NET", "🎥 Misafirden stream onayı alındı, video akışı bağlandı!", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
        }
      } catch (e) { }
    }, 1000);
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

    // Misafir (Peer) Host'un video/ses akışını yakalar (Sıfır Gecikme / Zero Latency Modu)
    this.pc.ontrack = (event) => {
      this.log("NET", `🎥 Host'tan Canlı Video/Ses Akışı Alındı! (${event.track.kind})`, "ok");
      
      // ESPOR OPTİMİZASYONU: Tarayıcının video buffer'ını (bekletme süresini) 0 ms'ye çek
      if (event.receiver) {
        if ("playoutDelayHint" in event.receiver) {
          event.receiver.playoutDelayHint = 0; // 0 saniye gecikme hedefi
        }
        if ("jitterBufferTarget" in event.receiver) {
          event.receiver.jitterBufferTarget = 0;
        }
      }

      const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
      if (this.onRemoteStream) {
        this.onRemoteStream(stream);
      }
    };

    if (this.isHost) {
      // Host: Girdi veri kanalını açar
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

      const offer = await this.pc.createOffer({
        offerToReceiveAudio: false,
        offerToReceiveVideo: false
      });
      await this.pc.setLocalDescription(offer);
      this.log("DUMP", `SDP Offer Üretildi (${offer.sdp.length} byte).`);
      await this.setRoomData("offer", { sdp: offer.sdp, type: offer.type });
      this.log("NET", "Offer yüklendi. Misafir bekleniyor...", "ok");

      this.listenAnswer();
      this.listenCandidates("peerCandidates");
    } else {
      // Misafir: Host'un veri kanalını bekle
      this.pc.ondatachannel = (event) => {
        this.log("NET", `DataChannel karşıdan alındı: ${event.channel.label}`);
        this.dataChannel = event.channel;
        this.setupDataChannel();
      };

      this.pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.pushIceCandidate("peerCandidates", event.candidate.toJSON());
        }
      };

      this.listenOffer();
      this.listenCandidates("hostCandidates");
      this.listenStreamOffer(); // Host sonradan video eklerse yakala
    }
  }

  listenStreamOffer() {
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/streamOffer.json`);
        const offer = await res.json();
        if (offer) {
          clearInterval(pollInterval);
          this.log("NET", "🎥 Host'tan Canlı Video Stream Offer'ı alındı, onaylanıyor...", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("streamAnswer", { sdp: answer.sdp, type: answer.type });
          this.log("NET", "🎥 Canlı Video Stream Answer gönderildi!", "ok");
        }
      } catch (e) { }
    }, 1000);
  }

  setupDataChannel() {
    if (!this.dataChannel) return;
    this.dataChannel.binaryType = "arraybuffer";

    this.dataChannel.onopen = () => {
      this.log("NET", "✓ DATA CHANNEL AÇILDI! P2P tuş senkronizasyonu devrede.", "ok");
      if (this.onConnected) this.onConnected();
    };

    this.dataChannel.onclose = () => {
      this.log("NET", "Data Channel kapandı.", "err");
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

  async dumpStats() {
    const stats = await this.pc.getStats();
    const dump = [];
    stats.forEach((report) => {
      if (report.type === "candidate-pair" && report.state === "succeeded") {
        dump.push(`[Active Pair] RTT: ${report.currentRoundTripTime ? (report.currentRoundTripTime * 1000).toFixed(1) + "ms" : "N/A"}`);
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
          this.log("NET", "Host Offer'ı alındı, Answer oluşturuluyor...", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("answer", { sdp: answer.sdp, type: answer.type });
          this.log("DUMP", "SDP Answer oluşturuldu ve yüklendi.", "ok");
        }
      } catch (e) {
        this.log("NET", `Offer hatası: ${e.message}`, "err");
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
          this.log("NET", "Misafir Answer'ı alındı, bağlantı kuruluyor...", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
        }
      } catch (e) {
        this.log("NET", `Answer hatası: ${e.message}`, "err");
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
              await this.pc.addIceCandidate(new RTCIceCandidate(cand));
            }
          }
        }
      } catch (e) {
        // ...
      }
    }, 1200);
  }

  destroy() {
    if (this.dataChannel) this.dataChannel.close();
    if (this.pc) this.pc.close();
  }
}
