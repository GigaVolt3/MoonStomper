// @ts-check
/**
 * Full-mesh voice engine: W3C perfect negotiation + low-latency Opus audio.
 *
 * No bundler, no framework: this module is loaded directly by the beta shell,
 * the PC WebView and the mobile WebView. Types are JSDoc-checked (`@ts-check`).
 */





















































const DEFAULT_ICE_SERVERS =  ([
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
]);


const MAX_PENDING_CANDIDATES = 64;


export function tuneOpusSdp(sdp) {
  if (typeof sdp !== 'string' || !sdp) return sdp;


  const opus = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000(?:\/\d+)?/i);
  if (!opus) return sdp;
  const pt = opus[1];
  const wanted = [
    'useinbandfec=1',
    'usedtx=1',
    'stereo=0',
    'sprop-stereo=0',
    'maxaveragebitrate=32000',
    'minptime=10',
  ];
  const fmtpRe = new RegExp(`(^a=fmtp:${pt}\\s+)([^\\r\\n]*)`, 'im');
  let out = sdp;
  if (fmtpRe.test(out)) {
    out = out.replace(fmtpRe, (_full, prefix, params) => {
      let p =  (params);
      for (const kv of wanted) {
        const key = kv.split('=')[0];
        const re = new RegExp(`(?:^|;)\\s*${key}=\\d+`, 'i');
        if (re.test(p)) p = p.replace(re, ';' + kv);
        else p += ';' + kv;
      }

      return prefix + p.replace(/^;+/, '');
    });
  } else {
    out = out.replace(
      new RegExp(`(a=rtpmap:${pt}\\s+opus\\/48000[^\\r\\n]*)`, 'i'),
      `$1\r\na=fmtp:${pt} ${wanted.join(';')}`,
    );
  }


  const lines = out.split(/\r\n|\n/);
  const audioStart = lines.findIndex(
    (l) => /^m=audio\b/i.test(l) && lines.some(
      (x, i) => i > lines.findIndex((y) => y === l) && /^a=rtpmap:/i.test(x),
    ),
  );
  const mIdx = lines.findIndex((l) => /^m=audio\b/i.test(l));
  if (mIdx !== -1) {
    let end = lines.length;
    for (let i = mIdx + 1; i < lines.length; i++) {
      if (/^m=/i.test(lines[i])) { end = i; break; }
    }
    const section = lines.slice(mIdx, end).join(' ');
    if (new RegExp(`a=rtpmap:${pt}\\s+opus`, 'i').test(section)) {
      const hasPtime = lines.slice(mIdx, end).some((l) => /^a=ptime:/i.test(l));
      if (!hasPtime) lines.splice(end, 0, 'a=ptime:20');
    }
  }
  void audioStart;
  return lines.join('\r\n');
}


function tunedDescription(desc) {
  if (!desc || !desc.sdp) return desc;
  return { type: desc.type, sdp: tuneOpusSdp(desc.sdp) };
}

const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));

export class MeshVoiceManager {

  constructor(config) {

    const cfg = config && typeof config === 'object' ? config :  ({});
    this.config = cfg;
    this.localPeerId = String(cfg.localPeerId || '');
    this.roomId = String(cfg.roomId || '');

    this.peers = new Map();

    this.desiredPeers = new Set();

    this.peerElements = new Map();
    this.localStream = cfg.localStream || null;
    this.muted = false;
    this.deafened = false;
    this.masterVolume = clamp01(cfg.masterVolume ?? 1);
    this._active = false;


    this._joinEpoch = 0;
    this._socket = cfg.socket || null;
    this._ownsSocket = !cfg.socket && !!cfg.socketUrl;
    this._intentionallyClosed = false;
    this._reconnectTimer = null;
    this._reconnectDelay = 1000;
    this._connectTimeoutMs = Math.max(500, Number(cfg.connectTimeoutMs) || 10000);

    this._socketListeners = [];

    this._pendingJoin = null;

    this._lastJoinPayload = null;

    this.iceServers = cfg.iceServers?.length ? cfg.iceServers : DEFAULT_ICE_SERVERS;


    this.audioContext = cfg.audioContext || null;
    this._ownsAudioContext = !cfg.audioContext;

    this.masterGain = null;
    this.useWebAudio = cfg.useWebAudio !== false;
    this.ensureAudioContext();

    if (this._socket) this.wireSocket(this._socket);
  }

  get active() { return this._active; }


  getConnectionMap() { return this.peers; }


  status(status, detail) {
    try { this.config.onStatus?.(status, detail); } catch {  }
  }


  fail(error) {
    try { this.config.onError?.(error); } catch {  }
  }

  ensureAudioContext() {
    if (this.audioContext) return this.audioContext;
    const Ctx =  (globalThis.AudioContext || globalThis.webkitAudioContext);
    if (!Ctx) return null;
    try {
      this.audioContext =  (new Ctx({ latencyHint: 'interactive' }));
      if (this.useWebAudio) {
        this.masterGain = this.audioContext.createGain();
        this.masterGain.gain.value = this.deafened ? 0 : 1;
        this.masterGain.connect(this.audioContext.destination);
      }
    } catch (e) {
      this.fail(e);
      this.audioContext = null;
    }
    return this.audioContext;
  }


  resumeAudio() {
    const ctx = this.ensureAudioContext();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch((e) => this.fail(e));
  }




  connect(socket) {
    if (socket) {
      this._socket = socket;
      this.wireSocket(socket);
    }
    if (this._socket && this._socket.readyState === 1 ) return Promise.resolve();
    if (!this._socket && this.config.socketUrl) {
      try {
        this._intentionallyClosed = false;
        this._socket = new WebSocket(this.config.socketUrl);
        this.wireSocket(this._socket);
      } catch (e) {
        this.fail(e);
        return Promise.reject(e);
      }
    }
    const ws = this._socket;
    if (!ws) return Promise.reject(new Error('No voice signaling socket'));
    if (ws.readyState === 1) return Promise.resolve();


    if (ws.readyState >= 2) return Promise.reject(new Error('Voice signaling socket is closed'));
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener?.('open', onOpen);
        ws.removeEventListener?.('error', onError);
        ws.removeEventListener?.('close', onClose);
      };
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };
      const onOpen = () => settle(resolve, undefined);
      const onError = (e) => settle(reject, e);
      const onClose = () => settle(reject, new Error('Voice signaling socket closed before open'));
      ws.addEventListener?.('open', onOpen);
      ws.addEventListener?.('error', onError);
      ws.addEventListener?.('close', onClose);
      timer = setTimeout(() => settle(reject, new Error('Voice signaling socket connect timeout')), this._connectTimeoutMs);
    });
  }


  wireSocket(ws) {
    if (ws.__meshWired) return;
    ws.__meshWired = true;
    const listen = (ev, fn) => {
      ws.addEventListener?.(ev, fn);
      this._socketListeners.push({ ev, fn });
    };
    listen('message', (ev) => {
      let msg;
      try { msg = JSON.parse( (ev).data); } catch { return; }
      this.onServerMessage(msg);
    });
    listen('open', () => {
      this._reconnectDelay = 1000;
      if (this._active && this._lastJoinPayload) this.send('voice:join', this._lastJoinPayload);
    });
    listen('close', () => {
      if (this._intentionallyClosed) return;
      this.status('signaling-disconnected');
      if (this.config.autoReconnect !== false && this._active) {
        clearTimeout(this._reconnectTimer);
        const wait = this._reconnectDelay;
        this._reconnectDelay = Math.min(15000, this._reconnectDelay * 2);
        this._reconnectTimer = setTimeout(() => { this.connect().catch((e) => this.fail(e)); }, wait);
      }
    });
    listen('error', (e) => this.fail(e));
  }


  send(event, data) {
    const ws = this._socket;
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ event, data })); return true; } catch (e) { this.fail(e); }
    }
    return false;
  }


  signal(msg) {
    if (this.send('voice:signal', { roomId: this.roomId, ...msg })) return;

    if (this.config.signalFallback) {
      Promise.resolve(this.config.signalFallback(msg)).catch((e) => this.fail(e));
    }
  }


  onServerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const event = String(msg.event || msg.type || '');
    const data = msg.data && typeof msg.data === 'object' ? msg.data : msg;
    switch (event) {
      case 'voice:peers': {
        const selfId = String(data.selfId || this.localPeerId || '');
        if (selfId) this.localPeerId = selfId;
        const peers =  (Array.isArray(data.peers) ? data.peers : []);
        this.status('connected', `${peers.length} peer(s)`);
        this.syncPeers(peers.map((p) => ({ peerId: String(p.peerId), username: p.username })));
        try { this.config.onPeers?.(peers, this.localPeerId); } catch {  }
        if (this._pendingJoin) {
          clearTimeout(this._pendingJoin.timer);
          this._pendingJoin.resolve();
          this._pendingJoin = null;
        }
        break;
      }
      case 'voice:peer-joined': {
        const p = data.peer || data;
        const id = String(p.peerId || p.id || '');
        if (id && id !== this.localPeerId) {
          this.desiredPeers.add(id);
          this.addPeer(id, { peerId: id, username: p.username });
          try { this.config.onPeerJoined?.({ peerId: id, username: p.username }); } catch {  }
        }
        break;
      }
      case 'voice:peer-left': {
        const id = String(data.peerId || data.id || '');
        if (id) {
          this.desiredPeers.delete(id);
          this.removePeer(id);
          try { this.config.onPeerLeft?.(id); } catch {  }
        }
        break;
      }
      case 'voice:signal':
        this.handleSignal( (data)).catch((e) => this.fail(e));
        break;
      case 'error':
        this.status('signaling-error', String(data.error || 'unknown'));
        break;
      default:
        break;
    }
  }


  joinRoom(payload) {
    const epoch = ++this._joinEpoch;
    this._lastJoinPayload = { ...(payload || {}), roomId: this.roomId, peerId: payload?.peerId || this.localPeerId };
    this._active = true;
    const sent = this.send('voice:join', this._lastJoinPayload);
    if (!sent) {
      return this.connect().then(() => {

        if (epoch !== this._joinEpoch || !this._active) return;
        this.send('voice:join', this._lastJoinPayload);
        return this.waitForPeers(epoch);
      });
    }
    return this.waitForPeers(epoch);
  }


  waitForPeers(epoch = this._joinEpoch) {
    if (!this._active || epoch !== this._joinEpoch) return Promise.resolve();
    if (this._pendingJoin) clearTimeout(this._pendingJoin.timer);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this._pendingJoin?.timer === timer) this._pendingJoin = null;
        resolve();
      }, 4000);
      this._pendingJoin = { payload: null, resolve, timer };
    });
  }


  leaveRoom() {
    if (!this._active) return;
    this._joinEpoch++;
    this._active = false;
    this.send('voice:leave', { roomId: this.roomId, peerId: this.localPeerId });
    this.desiredPeers.clear();
    if (this._pendingJoin) {
      clearTimeout(this._pendingJoin.timer);
      const resolve = this._pendingJoin.resolve;
      this._pendingJoin = null;
      resolve();
    }
    for (const id of [...this.peers.keys()]) this.removePeer(id);
    this.peerElements.clear();
    this._lastJoinPayload = null;
    this.status('left');
  }


  destroy() {
    this._joinEpoch++;
    this.leaveRoom();
    clearTimeout(this._reconnectTimer);
    if (this._pendingJoin) {
      clearTimeout(this._pendingJoin.timer);
      this._pendingJoin.resolve();
      this._pendingJoin = null;
    }
    for (const { ev, fn } of this._socketListeners) {
      try { this._socket?.removeEventListener?.(ev, fn); } catch {  }
    }
    this._socketListeners.length = 0;
    this.peerElements.clear();
    for (const ctx of this.peers.values()) ctx.pendingCandidates.length = 0;
    for (const id of [...this.peers.keys()]) this.removePeer(id);
    this._intentionallyClosed = true;
    if (this._socket) {
      try { this._socket.close(); } catch {  }
      this._socket = null;
    }
    if (this._ownsAudioContext) {
      try { this.audioContext?.close().catch(() => {}); } catch {  }
      this.audioContext = null;
      this.masterGain = null;
    }
  }




  syncPeers(peers) {
    const ids = new Set(peers.map((p) => String(p.peerId)).filter((id) => id && id !== this.localPeerId));
    for (const id of ids) this.addPeer(id, peers.find((p) => String(p.peerId) === id));
    for (const id of [...this.desiredPeers]) if (!ids.has(id)) this.removePeer(id);
    this.desiredPeers = ids;
  }


  addPeer(peerId, info = { peerId }) {
    if (!peerId || peerId === this.localPeerId || this.peers.has(peerId)) return this.peers.get(peerId) || null;
    if (!this._active) return null;

    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: 'max-bundle' });
    } catch (e) {
      this.fail(e);
      return null;
    }

    const ctx = {
      peerId,
      pc,
      info: { peerId, username: info?.username },

      polite: this.localPeerId < peerId,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      audioEl: null,
      remoteStream: null,
      src: null,
      gain: null,
      volume: this.config.masterVolume ?? 1,
      disconnectTimer: null,
      restartTimer: null,
      rebuildTimer: null,
      restarts: 0,
      restarting: false,
      closed: false,
      statSample: null,
    };
    this.peers.set(peerId, ctx);

    const tracks = this.localStream ? this.localStream.getAudioTracks() : [];
    for (const track of tracks) {
      try {
        pc.addTransceiver(track, { direction: 'sendrecv', streams: this.localStream ? [this.localStream] : [] });
      } catch {
        try { pc.addTrack(track,  (this.localStream)); } catch (e) { this.fail(e); }
      }
    }
    if (!tracks.length) {
      try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch (e) { this.fail(e); }
    }
    this.applySenderBitrate(pc);

    pc.onnegotiationneeded = () => { this.onNegotiationNeeded(peerId).catch((e) => this.fail(e)); };
    pc.onicecandidate = (ev) => {
      if (ev.candidate && !ctx.closed) {
        this.signal({ from: this.localPeerId, to: peerId, candidate: ev.candidate.toJSON() });
      }
    };
    pc.ontrack = (ev) => this.onTrack(ctx, ev);
    pc.onsignalingstatechange = () => {
      if (ctx.closed) return;
      if (pc.signalingState === 'stable') ctx.ignoreOffer = false;
    };
    pc.oniceconnectionstatechange = () => this.onIceState(ctx);
    pc.onconnectionstatechange = () => {
      if (ctx.closed) return;
      this.status(`${peerId.slice(-6)}:${pc.connectionState}`);
      if (pc.connectionState === 'failed') this.recoverPeer(ctx, 'connection-failed');
    };
    return ctx;
  }


  onTrack(ctx, ev) {
    if (ctx.closed || !ev) return;
    const track = ev?.track;
    if (!track) return;

    try {  (ev?.receiver).jitterBufferTarget = null; } catch {  }
    const streams = ev?.streams;
    const stream = (Array.isArray(streams) && streams[0])
      ? streams[0]
      : new MediaStream([track]);
    ctx.remoteStream = stream;

    const container = this.config.audioContainer || null;


    let li = this.peerElements.get(ctx.peerId) || null;
    if (!li) {
      try { li = this.config.createPeerElement?.(ctx.peerId) || null; }
      catch (e) { this.fail(e); }
    }
    if (!li && container) {
      try {
        const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(ctx.peerId)
          : String(ctx.peerId).replace(/["\\]/g, '\\$&');
        li = container.querySelector?.(`li[data-p="${escaped}"]`) || null;
      } catch (e) { this.fail(e); }
    }
    if (!li && container && typeof document !== 'undefined') {
      li = document.createElement('li');
      li.dataset.p = ctx.peerId;
      container.appendChild(li);
    }
    if (li) {
      this.peerElements.set(ctx.peerId, li);
      try { this.config.onPeerElement?.(ctx.peerId, li); } catch {  }
      let audio = ctx.audioEl;
      if (!audio) {
        const make = this.config.createAudioElement;
        audio = make ? make() :  (document.createElement('audio'));
        audio.className = 'vc-peer-audio';
        audio.autoplay = true;
        audio.playsInline = true;
        li.appendChild(audio);
      }
      if (audio.srcObject !== stream) audio.srcObject = stream;


      audio.muted = this.useWebAudio ? true : this.deafened;
       (audio).volume = clamp01(ctx.volume * this.masterVolume);
      try {  (audio).play?.().catch?.(() => {}); } catch {  }
      ctx.audioEl = audio;
    }

    if (this.useWebAudio && this.audioContext) {
      try {
        ctx.src?.disconnect();
        ctx.gain?.disconnect();
        ctx.src = this.audioContext.createMediaStreamSource(new MediaStream([track]));
        ctx.gain = this.audioContext.createGain();
        ctx.gain.gain.value = this.deafened ? 0 : ctx.volume;
        ctx.src.connect(ctx.gain);
        ctx.gain.connect( (this.masterGain || this.audioContext.destination));
      } catch (e) {
        this.fail(e);
        if (ctx.audioEl) ctx.audioEl.muted = this.deafened;
      }
    }
    try { this.config.onRemoteTrack?.(ctx.peerId, stream, track); } catch {  }
    track.onended = () => { if (this.peers.get(ctx.peerId) === ctx) this.removePeer(ctx.peerId); };
  }


  async onNegotiationNeeded(peerId) {
    const ctx = this.peers.get(peerId);
    if (!ctx || ctx.closed || !this._active) return;
    const pc = ctx.pc;
    if (ctx.makingOffer || pc.signalingState !== 'stable') return;
    ctx.makingOffer = true;
    try {
      const offer = await pc.createOffer();

      if (ctx.closed || pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(tunedDescription(offer));
      this.applySenderBitrate(pc);
      if (pc.localDescription) {
        this.signal({ from: this.localPeerId, to: peerId, description: pc.localDescription });
      }
    } catch (e) {
      this.fail(e);
    } finally {
      ctx.makingOffer = false;
    }
  }


  applySenderBitrate(pc) {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'audio' || !sender.getParameters) continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings?.length) continue;
        const desired = 32000;
        if (!params.encodings[0].maxBitrate || params.encodings[0].maxBitrate > desired) {
          params.encodings[0].maxBitrate = desired;
          Promise.resolve(sender.setParameters(params)).catch((e) => this.fail(e));
        }
      } catch (e) { this.fail(e); }
    }
  }




  async handleSignal(msg) {
    if (!msg || !msg.from || msg.from === this.localPeerId || !this._active) return;
    if (msg.description) await this.handleDescription(msg.from, msg.description);
    if (msg.candidate) await this.handleCandidate(msg.from, msg.candidate);
  }


  async handleDescription(peerId, description) {
    const ctx = this.addPeer(peerId, { peerId });
    if (!ctx || ctx.closed) return;
    const pc = ctx.pc;
    const readyForOffer = !ctx.makingOffer &&
      (pc.signalingState === 'stable' || ctx.isSettingRemoteAnswerPending);
    const offerCollision = description.type === 'offer' && !readyForOffer;
    ctx.ignoreOffer = !ctx.polite && offerCollision;
    if (ctx.ignoreOffer) {

      ctx.pendingCandidates.length = 0;
      this.status('glare-ignored', peerId.slice(-6));
      return;
    }
    if (offerCollision) {

      try { await pc.setLocalDescription({ type: 'rollback' }); }
      catch {  }
    }
    ctx.isSettingRemoteAnswerPending = description.type === 'answer';
    try {
      await pc.setRemoteDescription(tunedDescription(description));
    } catch (e) {
      ctx.pendingCandidates.length = 0;
      throw e;
    } finally {
      ctx.isSettingRemoteAnswerPending = false;
    }
    await this.flushCandidates(ctx);
    if (description.type === 'offer') {
      const answer = await pc.createAnswer();
      if (ctx.closed) return;
      await pc.setLocalDescription(tunedDescription(answer));
      this.applySenderBitrate(pc);
      if (pc.localDescription) {
        this.signal({ from: this.localPeerId, to: peerId, description: pc.localDescription });
      }
    }
  }


  async handleCandidate(peerId, candidate) {
    const ctx = this.addPeer(peerId, { peerId });
    if (!ctx || ctx.closed) return;
    if (!ctx.pc.remoteDescription) {
      if (ctx.pendingCandidates.length >= MAX_PENDING_CANDIDATES) {


        return;
      }
      ctx.pendingCandidates.push(candidate);
      return;
    }
    try {
      await ctx.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (e) {
      if (!ctx.ignoreOffer) this.fail(e);
    }
  }


  async flushCandidates(ctx) {
    if (!ctx.pendingCandidates.length) return;
    const queued = ctx.pendingCandidates.splice(0);
    for (const candidate of queued) {
      if (ctx.closed) return;
      try {
        await ctx.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {
        if (!ctx.ignoreOffer) this.fail(e);
      }
    }
  }




  onIceState(ctx) {
    if (ctx.closed) return;
    const state = ctx.pc.iceConnectionState;
    clearTimeout(ctx.disconnectTimer);
    ctx.disconnectTimer = null;
    if (state === 'failed') {
      this.recoverPeer(ctx, 'ice-failed', true);
    } else if (state === 'disconnected') {
      this.status(`${ctx.peerId.slice(-6)}:disconnected`);
      ctx.disconnectTimer = setTimeout(() => {
        if (!ctx.closed && ctx.pc.iceConnectionState === 'disconnected') {
          this.recoverPeer(ctx, 'ice-disconnected', true);
        }
      }, 4000);
    } else if (state === 'connected' || state === 'completed') {
      clearTimeout(ctx.restartTimer); clearTimeout(ctx.rebuildTimer);
      ctx.restartTimer = ctx.rebuildTimer = null;
      ctx.restarting = false;
      ctx.restarts = 0;
      this.status(`${ctx.peerId.slice(-6)}:connected`);
    }
  }





  recoverPeer(ctx, reason, immediate = false) {
    if (ctx.closed || ctx.restarting) return;
    if (!immediate) return;
    this.status(`${ctx.peerId.slice(-6)}:${reason} — ice restart`);
    ctx.pendingCandidates.length = 0;
    ctx.restarting = true;
    clearTimeout(ctx.restartTimer); clearTimeout(ctx.rebuildTimer);
    try {
      ctx.pc.restartIce();


      this.onNegotiationNeeded(ctx.peerId).catch((e) => this.fail(e));
    } catch (e) {
      this.fail(e);
    }
    ctx.restartTimer = setTimeout(() => {
      if (ctx.closed) return;
      const s = ctx.pc.iceConnectionState;
      if (s === 'connected' || s === 'completed') return;
      ctx.restarting = false;
      ctx.restarts += 1;
      if (ctx.restarts >= 2) {
        this.rebuildPeer(ctx, reason);
        return;
      }
      ctx.restarting = true;
      try { ctx.pc.restartIce(); this.onNegotiationNeeded(ctx.peerId).catch((e) => this.fail(e)); }
      catch (e) { this.fail(e); }
      ctx.rebuildTimer = setTimeout(() => {
        if (!ctx.closed) this.rebuildPeer(ctx, reason);
      }, 5000);
    }, 5000);
  }


  rebuildPeer(ctx, reason) {
    if (ctx.closed || !this.desiredPeers.has(ctx.peerId)) return;
    this.status(`${ctx.peerId.slice(-6)}:${reason} — rebuilding peer`);
    const info = ctx.info;
    this.removePeer(ctx.peerId);
    this.addPeer(ctx.peerId, info);
  }


  removePeer(peerId) {
    const ctx = this.peers.get(peerId);
    if (!ctx || ctx.closed) return;
    ctx.closed = true;
    this.desiredPeers.delete(peerId);
    clearTimeout(ctx.disconnectTimer);
    clearTimeout(ctx.restartTimer);
    clearTimeout(ctx.rebuildTimer);
    ctx.disconnectTimer = ctx.restartTimer = ctx.rebuildTimer = null;
    const pc = ctx.pc;
    pc.onnegotiationneeded = pc.onicecandidate = pc.ontrack = null;
    pc.oniceconnectionstatechange = pc.onconnectionstatechange = pc.onsignalingstatechange = null;
    try { for (const t of pc.getTransceivers()) t.stop(); } catch {  }
    try { for (const s of pc.getSenders()) s.replaceTrack(null).catch(() => {}); } catch {  }
    try { pc.close(); } catch {  }
    try { ctx.src?.disconnect(); } catch {  }
    try { ctx.gain?.disconnect(); } catch {  }
    ctx.src = null; ctx.gain = null; ctx.remoteStream = null;
    const audio = ctx.audioEl;
    if (audio) {
      try { audio.pause(); } catch {  }
      try {  (audio).srcObject = null; } catch {  }
      try { audio.remove?.(); } catch {  }
      ctx.audioEl = null;
    }
    ctx.pendingCandidates.length = 0;
    this.peerElements.delete(peerId);
    this.peers.delete(peerId);
  }




  setLocalStream(stream) {
    this.localStream = stream;
    const tracks = stream ? stream.getAudioTracks() : [];
    for (const track of tracks) track.enabled = !this.muted;
    for (const ctx of this.peers.values()) {
      const senders = ctx.pc.getSenders().filter((s) => s.track?.kind === 'audio');
      const handled = new Set();
      for (const track of tracks) {
        const sender = senders.find((s) => !handled.has(s));
        if (sender) {
          handled.add(sender);
          Promise.resolve(sender.replaceTrack(track)).catch((e) => this.fail(e));
        } else {
          try { ctx.pc.addTransceiver(track, { direction: 'sendrecv', streams: stream ? [stream] : [] }); }
          catch (e) { this.fail(e); }
        }
      }
      for (const sender of senders) {
        if (!handled.has(sender)) Promise.resolve(sender.replaceTrack(null)).catch(() => {});
      }
      this.applySenderBitrate(ctx.pc);
    }
  }


  setMuted(muted) {
    this.muted = !!muted;
    for (const track of this.localStream?.getAudioTracks() || []) track.enabled = !this.muted;
  }


  setDeafened(deafened) {
    this.deafened = !!deafened;
    if (this.masterGain) this.masterGain.gain.value = this.deafened ? 0 : 1;
    for (const ctx of this.peers.values()) {
      if (ctx.gain) ctx.gain.gain.value = this.deafened ? 0 : ctx.volume;
      if (ctx.audioEl) {
        ctx.audioEl.muted = this.useWebAudio ? true : this.deafened;
         (ctx.audioEl).volume = clamp01(ctx.volume * this.masterVolume);
      }
    }
  }


  setPeerVolume(peerId, value) {
    const ctx = this.peers.get(peerId);
    if (!ctx) return;
    ctx.volume = clamp01(value) * 2;
    if (ctx.gain) ctx.gain.gain.value = this.deafened ? 0 : ctx.volume;
    if (ctx.audioEl)  (ctx.audioEl).volume = clamp01(ctx.volume * this.masterVolume);
  }




  async getVoiceStats() {

    const out = {};
    for (const [peerId, ctx] of this.peers) {

      const row = {
        peerId,
        connectionState: ctx.pc.connectionState,
        iceConnectionState: ctx.pc.iceConnectionState,
        candidateType: '-',
        rttMs: null,
        jitterMs: null,
        packetLossPct: null,
      };
      try {
        const report = await ctx.pc.getStats();
        const candType = new Map();
        let pair = null;
        report.forEach((r) => {
          const rec =  (r);
          if ((rec.type === 'local-candidate' || rec.type === 'remote-candidate') && rec.id && rec.candidateType) {
            candType.set(rec.id, String(rec.candidateType));
          }
          if (rec.type === 'candidate-pair' && (rec.nominated || rec.selected) && (!pair || rec.state === 'succeeded')) pair = rec;
        });
        if (pair) {
          const lt = candType.get(pair.localCandidateId);
          const rt = candType.get(pair.remoteCandidateId);
          row.candidateType = lt === 'relay' || rt === 'relay' ? 'relay' : lt || rt || '-';
          const rtt = Number( (pair).currentRoundTripTime);
          if (Number.isFinite(rtt)) row.rttMs = Math.round(rtt * 1000);
        }
        let lost = 0, received = 0, jitter = null;
        report.forEach((r) => {
          const rec =  (r);
          if (rec.type !== 'inbound-rtp' || rec.kind !== 'audio') return;
          lost += Number(rec.packetsLost) || 0;
          received += Number(rec.packetsReceived) || 0;
          if (rec.jitter != null && (jitter == null || Number(rec.jitter) > jitter)) jitter = Number(rec.jitter);
        });
        if (jitter != null && Number.isFinite(jitter)) row.jitterMs = Math.round(jitter * 1000 * 10) / 10;
        const total = lost + received;
        const prev = ctx.statSample;
        if (prev && total > prev.received + prev.lost && total >= prev.received + prev.lost) {
          const dLost = lost - prev.lost;
          const dTotal = total - (prev.received + prev.lost);
          if (dLost >= 0) row.packetLossPct = Math.round((dLost / dTotal) * 1000) / 10;
        }
        ctx.statSample = { lost, received, ts: Date.now() };
      } catch (e) {
        this.fail(e);
      }
      out[peerId] = row;
    }
    return out;
  }
}

export default MeshVoiceManager;
