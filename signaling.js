// Ultra-Low-Latency WebRTC + Firebase Sinyalleşme (Canlı Kalite Kontrolü + H.264 + P2P Input)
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
      ],
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require"
    };

    this.pc = new RTCPeerConnection(this.rtcConfig);
    this.dataChannel = null;
    this.onStateChange = null;
    this.onRemoteInput = null;
    this.onControlMessage = null;
    this.onConnected = null;
    this.onRemoteStream = null;
    this.localStream = null;
    this.videoSender = null;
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

  // Donanım hızlandırmalı düşük gecikmeli kodek önceliği (H.264 Constrained Baseline -> H.264 -> VP8)
  preferLowLatencyCodec(transceiver) {
    if (!transceiver || typeof transceiver.setCodecPreferences !== "function") return;
    if (!RTCRtpSender.getCapabilities) return;

    const caps = RTCRtpSender.getCapabilities("video");
    if (!caps || !caps.codecs) return;

    const h264Baseline = [];
    const h264Other = [];
    const vp8 = [];
    const rest = [];

    for (const c of caps.codecs) {
      const mime = (c.mimeType || "").toLowerCase();
      const fmtp = (c.sdpFmtpLine || "").toLowerCase();
      if (mime === "video/h264") {
        if (fmtp.includes("42e01f") || fmtp.includes("42001f")) h264Baseline.push(c);
        else h264Other.push(c);
      } else if (mime === "video/vp8") {
        vp8.push(c);
      } else if (mime !== "video/av1") {
        rest.push(c);
      }
    }

    const ordered = [...h264Baseline, ...h264Other, ...vp8, ...rest];
    if (ordered.length > 0) {
      try {
        transceiver.setCodecPreferences(ordered);
        this.log("NET", `Video kodek önceliği: ${ordered[0].mimeType}`, "ok");
      } catch (e) {}
    }
  }

  optimizeSdp(sdp) {
    return sdp.replace(
      /(a=fmtp:\d+ .*minptime=10.*)/g,
      "$1;maxptime=10;useinbandfec=0"
    );
  }

  // Yayın sürerken çözünürlük, FPS, bitrate ve öncelik modunu canlı değiştir (yayın kesilmez)
  async applyVideoQuality({ width, height, fps, bitrateKbps, degradation, contentHint }) {
    if (!this.videoSender || !this.videoSender.track) return false;
    const track = this.videoSender.track;

    try {
      if ("contentHint" in track && contentHint) {
        track.contentHint = contentHint;
      }

      // 1. Kaynak track kısıtlarını güncelle
      if (typeof track.applyConstraints === "function") {
        await track.applyConstraints({
          width: { ideal: width, max: width },
          height: { ideal: height, max: height },
          frameRate: { ideal: fps, max: fps }
        }).catch(() => {});
      }

      // 2. WebRTC encoder parametrelerini canlı güncelle
      const params = this.videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.degradationPreference = degradation || "maintain-framerate";
      params.encodings[0].maxBitrate = bitrateKbps * 1000;
      params.encodings[0].maxFramerate = fps;
      params.encodings[0].scaleResolutionDownBy = 1.0;
      params.encodings[0].priority = "high";
      params.encodings[0].networkPriority = "high";
      await this.videoSender.setParameters(params);

      this.log(
        "NET",
        `✓ Canlı Kalite Uygulandı: ${width}x${height} @ ${fps} FPS | ${(bitrateKbps / 1000).toFixed(1)} Mbps | ${params.degradationPreference}`,
        "ok"
      );
      return true;
    } catch (err) {
      this.log("NET", `Kalite güncelleme uyarısı: ${err.message}`, "err");
      return false;
    }
  }

  async attachStream(stream, qualityOpts) {
    this.localStream = stream;
    this.videoSender = null;

    const senders = this.pc.getSenders();
    for (const sender of senders) {
      if (sender.track) {
        try { this.pc.removeTrack(sender); } catch (e) {}
      }
    }

    for (const track of stream.getTracks()) {
      const sender = this.pc.addTrack(track, stream);

      if (track.kind === "video") {
        this.videoSender = sender;
        const transceiver = this.pc.getTransceivers().find(t => t.sender === sender);
        this.preferLowLatencyCodec(transceiver);
        await this.applyVideoQuality(qualityOpts);
      }

      this.log("NET", `Canlı Kanal Eklendi: ${track.kind} (${track.label || "Ekran"})`, "ok");
    }

    if (this.pc.signalingState !== "closed" && this.isHost) {
      try {
        this._streamOfferCount += 1;
        const seq = this._streamOfferCount;
        const offer = await this.pc.createOffer();
        const tunedOffer = { type: offer.type, sdp: this.optimizeSdp(offer.sdp) };
        await this.pc.setLocalDescription(tunedOffer);
        this.log("NET", `Yayın teklifi (#${seq}) gönderiliyor...`);
        await this.setRoomData("streamOffer", { sdp: tunedOffer.sdp, type: tunedOffer.type, seq });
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
          this.log("NET", "Misafirden yayın onayı alındı, canlı yayın aktif!", "ok");
          await this.pc.setRemoteDescription(new RTCSessionDescription({ sdp: answer.sdp, type: answer.type }));
        }
      } catch (e) {}
    }, 350);
  }

  async start() {
    this.log("NET", `Ultra-Low-Latency WebRTC başlatılıyor (${this.rtcConfig.iceServers.length} STUN).`);

    this.pc.oniceconnectionstatechange = () => {
      const state = this.pc.iceConnectionState;
      let type = "";
      if (state === "connected" || state === "completed") type = "ok";
      if (state === "failed" || state === "disconnected") type = "err";
      this.log("NET", `ICE Durumu: [${state.toUpperCase()}]`, type);
    };

    this.pc.ontrack = (event) => {
      this.log("NET", `Host canlı akışı alındı (${event.track.kind}) - Zero-Buffer aktif`, "ok");

      if (event.receiver) {
        if ("playoutDelayHint" in event.receiver) event.receiver.playoutDelayHint = 0;
        if ("jitterBufferTarget" in event.receiver) event.receiver.jitterBufferTarget = 0;
        if ("jitterBufferDelayHint" in event.receiver) event.receiver.jitterBufferDelayHint = 0;
      }

      if (this.onRemoteStream && event.streams && event.streams[0]) {
        this.onRemoteStream(event.streams[0]);
      }
    };

    if (this.isHost) {
      await fetch(`${this.db.url}/rooms/${this.roomId}.json`, { method: "DELETE" }).catch(() => {});

      this.dataChannel = this.pc.createDataChannel("pes-input-sync", {
        ordered: false,
        maxRetransmits: 0,
        priority: "high"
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
          const tunedAnswer = { type: answer.type, sdp: this.optimizeSdp(answer.sdp) };
          await this.pc.setLocalDescription(tunedAnswer);
          await this.setRoomData("streamAnswer", { sdp: tunedAnswer.sdp, type: tunedAnswer.type, seq: offer.seq });
          this.log("NET", "Yayın onayı gönderildi!", "ok");
        }
      } catch (e) {}
    }, 350);
  }

  setupDataChannel() {
    if (!this.dataChannel) return;
    this.dataChannel.binaryType = "arraybuffer";

    this.dataChannel.onopen = () => {
      this.log("NET", "✓ DATA CHANNEL AÇILDI! P2P tuş ve kalite kontrolü aktif.", "ok");
      if (this.onConnected) this.onConnected();
    };

    this.dataChannel.onclose = () => {
      this.log("NET", "Data Channel kapandı.", "err");
    };

    this.dataChannel.onmessage = (event) => {
      if (typeof event.data === "string") {
        try {
          const obj = JSON.parse(event.data);
          if (this.onControlMessage) this.onControlMessage(obj);
        } catch (e) {}
      } else if (this.onRemoteInput) {
        this.onRemoteInput(event.data);
      }
    };
  }

  sendInput(data) {
    if (this.dataChannel && this.dataChannel.readyState === "open") {
      if (this.dataChannel.bufferedAmount < 1024) {
        this.dataChannel.send(data);
      }
    }
  }

  sendControl(obj) {
    if (this.dataChannel && this.dataChannel.readyState === "open") {
      this.dataChannel.send(JSON.stringify(obj));
    }
  }

  async dumpStats() {
    const stats = await this.pc.getStats();
    const dump = [];
    stats.forEach((report) => {
      if (report.type === "candidate-pair" && report.state === "succeeded") {
        const rtt = report.currentRoundTripTime ? (report.currentRoundTripTime * 1000).toFixed(1) + "ms" : "N/A";
        dump.push(`[Pair] RTT: ${rtt} | Sent: ${report.bytesSent || 0}B | Recv: ${report.bytesReceived || 0}B`);
      }
      if (report.type === "inbound-rtp" && report.kind === "video") {
        const jb = report.jitterBufferEmittedCount
          ? ((report.jitterBufferDelay / report.jitterBufferEmittedCount) * 1000).toFixed(1) + "ms"
          : "N/A";
        const dec = report.framesDecoded
          ? ((report.totalDecodeTime / report.framesDecoded) * 1000).toFixed(1) + "ms"
          : "N/A";
        dump.push(`[Video In] ${report.frameWidth || 0}x${report.frameHeight || 0} @ ${report.framesPerSecond || 0} FPS | JitterBuf: ${jb} | Decode: ${dec} | Drop: ${report.framesDropped || 0}`);
      }
      if (report.type === "outbound-rtp" && report.kind === "video") {
        const enc = report.framesEncoded
          ? ((report.totalEncodeTime / report.framesEncoded) * 1000).toFixed(1) + "ms"
          : "N/A";
        dump.push(`[Video Out] ${report.frameWidth || 0}x${report.frameHeight || 0} @ ${report.framesPerSecond || 0} FPS | Encode: ${enc} | Limiter: ${report.qualityLimitationReason || "none"}`);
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
    const pollId = this._addInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/offer.json`);
        const offer = await res.json();
        if (offer && !this.pc.currentRemoteDescription) {
          clearInterval(pollId);
          await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          await this.setRoomData("answer", { sdp: answer.sdp, type: answer.type });
          this.log("NET", "Host Offer onaylandı, bağlantı kuruluyor...", "ok");
        }
      } catch (e) {}
    }, 350);
  }

  listenAnswer() {
    const pollId = this._addInterval(async () => {
      try {
        const res = await fetch(`${this.db.url}/rooms/${this.roomId}/answer.json`);
        const answer = await res.json();
        if (answer && !this.pc.currentRemoteDescription) {
          clearInterval(pollId);
          await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
          this.log("NET", "Misafir Answer alındı, bağlantı kuruluyor...", "ok");
        }
      } catch (e) {}
    }, 350);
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
    }, 450);
  }

  destroy() {
    this._intervals.forEach(clearInterval);
    this._intervals = [];
    if (this.dataChannel) this.dataChannel.close();
    if (this.pc) this.pc.close();
  }
}
