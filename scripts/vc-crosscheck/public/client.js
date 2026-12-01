const params = new URLSearchParams(location.search);
const ROOM = params.get('room') || 'vc-beta';
const GUILD = params.get('guild') || '';
const CHANNEL = params.get('channel') || '';
const TONE_HZ = Number(params.get('tone') || 550);
const SILENT = params.get('silent') === '1';
const results = { done: false, errors: [], peers: {} };
window.__vcResult = results;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, user, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-test-user': user },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status}: ${json.error}`);
  return json;
}

class Connection {
  constructor(client, remoteId) {
    this.client = client;
    this.remoteId = remoteId;
    this.pc = new RTCPeerConnection({ iceServers: [] });
    this.pending = [];
    this.received = [];
    this.tracks = 0;
    this.level = 0;
    this.bytes = 0;
    this.state = 'new';
    client.localStream.getAudioTracks().forEach((t) => this.pc.addTrack(t, client.localStream));
    this.pc.onicecandidate = (ev) => {
      if (ev.candidate) client.send('candidate', remoteId, ev.candidate.toJSON());
    };
    this.pc.oniceconnectionstatechange = () => { this.state = this.pc.iceConnectionState; };
    this.pc.ontrack = (ev) => this.onTrack(ev);
    this.pc.ondatachannel = (e) => this.bindDc(e.channel);
    this.dc = this.pc.createDataChannel('vc-ctrl');
    this.bindDc(this.dc);
  }

  bindDc(dc) {
    dc.onopen = () => dc.send(JSON.stringify({ t: 'state', peer: this.client.id, muted: false, deafened: false }));
    dc.onmessage = (e) => { this.ctrl = (this.ctrl || 0) + 1; };
  }

  async onTrack(ev) {
    this.tracks++;
    const stream = new MediaStream([ev.track]);
    const el = document.createElement('audio');
    el.autoplay = true;
    el.muted = true;
    el.srcObject = stream;
    document.body.appendChild(el);
    try { await el.play(); } catch (_) {}
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.resume();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    for (let i = 0; i < 20; i++) {
      analyser.getByteFrequencyData(data);
      let peak = 0;
      for (let b = 1; b < data.length; b++) if (data[b] > data[peak]) peak = b;
      this.peakHz = Math.round(peak * ctx.sampleRate / analyser.fftSize);
      this.level = Math.max(this.level, data.reduce((a, b) => a + b, 0) / data.length);
      if (i === 15) {
        (await this.pc.getStats()).forEach((r) => {
          if (r.type === 'inbound-rtp') this.bytes = r.bytesReceived || 0;
        });
      }
      await sleep(100);
    }
  }

  async handle(sig) {
    if (sig.type === 'candidate') {
      if (this.pc.remoteDescription) {
        try { await this.pc.addIceCandidate(sig.payload); } catch (_) {}
      } else {
        this.pending.push(sig.payload);
      }
      return;
    }
    if (sig.type === 'offer' || sig.type === 'answer') {
      if (sig.type === 'offer' && this.pc.signalingState !== 'stable') {
        if (this.client.id > sig.from) {
          try { await this.pc.setLocalDescription({ type: 'rollback' }); } catch (_) {}
        } else return;
      }
      await this.pc.setRemoteDescription(sig.payload);
      for (const c of this.pending.splice(0)) {
        try { await this.pc.addIceCandidate(c); } catch (_) {}
      }
      if (sig.type === 'offer') {
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.client.send('answer', this.remoteId, { sdp: answer.sdp, type: answer.type });
      }
    }
  }

  async offer() {
    const desc = await this.pc.createOffer();
    await this.pc.setLocalDescription(desc);
    this.client.send('offer', this.remoteId, { sdp: desc.sdp, type: desc.type });
  }
}

class Client {
  constructor(name, user) {
    this.name = name;
    this.user = user;
    this.id = null;
    this.since = 0;
    this.seen = new Set();
    this.connections = new Map();
    this.state = { connections: {}, errors: [] };
    results.peers[name] = this.state;
    (window.__clients ||= {})[name] = this;
  }

  async join() {
    const res = await api(`/api/beta/voice/${ROOM}/join`, this.user, {
      username: this.name, deviceId: `dev-${this.name}`,
      guildId: GUILD, channelId: CHANNEL,
    });
    this.id = res.peerId;


    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = SILENT ? 0 : 0.25;
    osc.frequency.value = SILENT ? 440 : TONE_HZ;
    const dest = ctx.createMediaStreamDestination();
    if (SILENT || TONE_HZ > 0) {
      osc.connect(gain).connect(dest);
      osc.start();
    }
    this.localStream = dest.stream;
    this.poll();
    return this;
  }

  conn(id) {
    if (!this.connections.has(id)) this.connections.set(id, new Connection(this, id));
    return this.connections.get(id);
  }

  async send(type, to, payload) {
    try {
      await api(`/api/beta/voice/${ROOM}/signal`, this.user, {
        peerId: this.id, to, type, payload,
      });
    } catch (e) { this.state.errors.push(`${type}: ${e.message}`); }
  }

  async onSignal(sig) {
    if (!sig || this.seen.has(sig.id) || sig.from === this.id) return;
    this.seen.add(sig.id);
    const c = this.conn(sig.from);
    c.received.push(sig.type);
    try { await c.handle(sig); } catch (e) { this.state.errors.push(`${sig.type}: ${e.message}`); }
  }

  async poll() {
    while (!results.done) {
      try {
        const res = await api(
          `/api/beta/voice/${ROOM}/inbox?peerId=${encodeURIComponent(this.id)}&since=${this.since}`,
          this.user,
        );
        for (const sig of res.signals || []) await this.onSignal(sig);
        for (const p of res.peers || []) {
          if (p.peerId === this.id) continue;
          this.conn(p.peerId);

          if (this.id < p.peerId && !this.connections.get(p.peerId).offered) {
            this.connections.get(p.peerId).offered = true;
            await this.connections.get(p.peerId).offer();
          }
        }
        const summary = {};
        for (const [id, c] of this.connections) {
          summary[id] = {
            state: c.state, tracks: c.tracks, level: Math.round(c.level * 1000) / 1000,
            bytes: c.bytes, sent: c.received.length, ctrl: c.ctrl || 0,
            peakHz: c.peakHz || 0,
          };
        }
        this.state.connections = summary;
      } catch (e) {
        results.errors.push(`${this.name} poll: ${e.message}`);
      }
      await sleep(500);
    }
  }
}

(async () => {

  if (!params.has('run') && !params.has('peers')) return;
  const user = params.get('user') || 'u-web';
  const client = await new Client('web', user).join();
  window.__client = client;
  const duration = Number(params.get('duration') || 60000);
  await sleep(duration);
  results.done = true;
})();
