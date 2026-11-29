// WebRTC + Firebase Realtime Database Sinyalleşme (Video Stream + P2P Gamepad Input)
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
    this._intervals = [];
    this._streamOfferCount = 0;
  }

  log(category, msg, type = "") {
    if (this.onStateChange) this.onStateChange(category, msg, type);
    console.log(`[${category}] [WebRTC-${this.isHost ? "Host" : "Peer"}]`, msg);
  }

  _addInterval(fn, ms) {
    const id = setInterval(fn, ms);
    this._intervals.push(id);
    return id;
  }

  // Host ekran görüntüsü ve ses akışını WebRTC bağlantısına ekler
  async attachStream(stream) {
    this.localStream = stream;

    // Önceki track'leri kaldır (tekrar paylaşım yapılırsa)
    const senders = this.pc.getSenders();
    for (const sender of senders) {
      if (sender.track) {
        try { this.pc.removeTrack(sender); } catch (e) {}
      }
    }

    stream.getTracks().forEach((track) => {
      if (track.kind === "video" && "contentHint" in track) {
        track.contentHint = "motion"; // Futbol / hızlı hareket optimizasyonu
      }
      this.pc.addTrack(track, stream);
      this.log("NET", `Canlı Medya Kanalı Eklendi: ${track.kind} (${track.label || "Ekran"})`, "ok");
    });

    // Renegotiation: Yeni streamOffer gönder
    if (this.pc.signalingState !== "closed" && this.isHost) {
      try {
        this._streamOfferCount += 1;
        const seq = this._streamOfferCount;
        const offer = await this.pc.createOffer();
        await this.pc.setLocalDescription(offer);
        this.log("NET", `Canlı yayın için Offer (#${seq}) gönderiliyor...`);
        await this.setRoomData("streamOffer", { sdp: offer.sdp, type: offer.type, seq });
        this.listenStreamAnswer(seq);
      } catch (err) {
        this.log("NET", `Stream Offer hatası: ${err.message}`, "err");
      }
    }
  }

  listenStreamAnswer(expectedSeq) {
    const pollId = this._addInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/streamAnswer.json`);
        const answer = await res.json();
        if (answer && answer.seq === expectedSeq) {
          clearInterval(pollId);
          this.log("NET", "Misafirden yayın onayı alındı, canlı yayın bağlandı!", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription({ sdp: answer.sdp, type: answer.type }));
        }
      } catch (e) {}
    }, 800);
  }

  async start() {
    this.log("NET", `WebRTC başlatılıyor (${this.rtcConfig.iceServers.length} STUN sunucusu).`);

    this.pc.oniceconnectionstatechange = () => {
      const state = this.pc.iceConnectionState;
      let type = "";
      if (state === "connected" || state === "completed") type = "ok";
      if (state === "failed" || state === "disconnected") type = "err";
      this.log("NET", `ICE Durumu: [${state.toUpperCase()}]`, type);
    };

    // Misafir: Host'un video + ses akışını sıfır gecikme hedefiyle al
    this.pc.ontrack = (event) => {
      this.log("NET", `Host canlı akışı alındı (${event.track.kind})`, "ok");

      if (event.receiver) {
        if ("playoutDelayHint" in event.receiver) event.receiver.playoutDelayHint = 0;
        if ("jitterBufferTarget" in event.receiver) event.receiver.jitterBufferTarget = 0;
      }

      if (this.onRemoteStream && event.streams && event.streams[0]) {
        this.onRemoteStream(event.streams[0]);
      }
    };

    if (this.isHost) {
      // Önceki oda kalıntılarını temizle
      await fetch(`${this.db.url}/rooms/${this.roomId}.json`, { method: "DELETE" }).catch(() => {});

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
      this.log("DUMP", `SDP Offer üretildi (${offer.sdp.length} byte).`);
      await this.setRoomData("offer", { sdp: offer.sdp, type: offer.type });
      this.log("NET", "Oda açıldı. Misafir bekleniyor...", "ok");

      this.listenAnswer();
      this.listenCandidates("peerCandidates");
    } else {
      this.pc.ondatachannel = (event) => {
        this.log("NET", `DataChannel alındı: ${event.channel.label}`);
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
      this.listenStreamOffer();
    }
  }

  listenStreamOffer() {
    let lastHandledSeq = 0;
    this._addInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/streamOffer.json`);
        const offer = await res.json();
        if (offer && offer.seq && offer.seq > lastHandledSeq) {
          lastHandledSeq = offer.seq;
          this.log("NET", `Host yayın teklifi (#${offer.seq}) alındı, onaylanıyor...`, "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription({ sdp: offer.sdp, type: offer.type }));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("streamAnswer", { sdp: answer.sdp, type: answer.type, seq: offer.seq });
          this.log("NET", "Yayın onayı gönderildi!", "ok");
        }
      } catch (e) {}
    }, 800);
  }

  setupDataChannel() {
    if (!this.dataChannel) return;
    this.dataChannel.binaryType = "arraybuffer";

    this.dataChannel.onopen = () => {
      this.log("NET", "✓ DATA CHANNEL AÇILDI! P2P tuş iletimi aktif.", "ok");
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
        const rtt = report.currentRoundTripTime ? (report.currentRoundTripTime * 1000).toFixed(1) + "ms" : "N/A";
        dump.push(`[Active Pair] RTT: ${rtt} | Sent: ${report.bytesSent || 0}B | Recv: ${report.bytesReceived || 0}B`);
      }
      if (report.type === "inbound-rtp" && report.kind === "video") {
        dump.push(`[Video In] FPS: ${report.framesPerSecond || 0} | Dropped: ${report.framesDropped || 0}`);
      }
      if (report.type === "outbound-rtp" && report.kind === "video") {
        dump.push(`[Video Out] FPS: ${report.framesPerSecond || 0}`);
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
    this.log("NET", "Host Offer paketi dinleniyor...");
    const pollId = this._addInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/offer.json`);
        const offer = await res.json();
        if (offer && !this.pc.currentRemoteDescription) {
          clearInterval(pollId);
          this.log("NET", "Host Offer alındı, Answer gönderiliyor...", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("answer", { sdp: answer.sdp, type: answer.type });
        }
      } catch (e) {
        this.log("NET", `Offer hatası: ${e.message}`, "err");
      }
    }, 800);
  }

  listenAnswer() {
    this.log("NET", "Misafir Answer paketi dinleniyor...");
    const pollId = this._addInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/answer.json`);
        const answer = await res.json();
        if (answer && !this.pc.currentRemoteDescription) {
          clearInterval(pollId);
          this.log("NET", "Misafir Answer alındı, P2P bağlantı kuruluyor...", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
        }
      } catch (e) {
        this.log("NET", `Answer hatası: ${e.message}`, "err");
      }
    }, 800);
  }

  listenCandidates(targetFolder) {
    const seen = new Set();
    const pollId = this._addInterval(async () => {
      if (this.pc.iceConnectionState === "connected" || this.pc.iceConnectionState === "completed") {
        clearInterval(pollId);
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
      } catch (e) {}
    }, 1000);
  }

  destroy() {
    this._intervals.forEach(clearInterval);
    this._intervals = [];
    if (this.dataChannel) this.dataChannel.close();
    if (this.pc) this.pc.close();
  }
}
