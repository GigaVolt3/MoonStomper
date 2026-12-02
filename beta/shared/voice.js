import { MeshVoiceManager } from './meshVoice.js?v=1';
let SITE = '';
const AUTOREJOIN_KEY = 'moonstomper_vc_autorejoin';
let autoRejoinTimer = null;



function maybeAutoRejoin() {
  if (!isMobileDevice() || joined || !SITE || autoRejoinTimer) return;
  let marker = null;
  try { marker = JSON.parse(localStorage.getItem(AUTOREJOIN_KEY) || 'null'); } catch {}
  if (!marker || !marker.t || Date.now() - marker.t > 2 * 60 * 1000) {
    try { localStorage.removeItem(AUTOREJOIN_KEY); } catch {}
    return;
  }
  autoRejoinTimer = setTimeout(() => {
    autoRejoinTimer = null;
    if (!joined && SITE) joinVoice();
  }, 1500);
}

export function setSite(url) { SITE = url; maybeAutoRejoin(); }




let lastMarkerTouch = 0;
function touchAutoRejoinMarker() {
  const now = Date.now();
  if (now - lastMarkerTouch < 5000) return;
  lastMarkerTouch = now;
  try { localStorage.setItem(AUTOREJOIN_KEY, JSON.stringify({ t: now })); } catch {}
}



const VC_MUTED_KEY = 'moonstomper_vc_muted';
const VC_DEAFENED_KEY = 'moonstomper_vc_deafened';
function persistMutePrefs() {
  try {
    localStorage.setItem(VC_MUTED_KEY, muted ? '1' : '0');
    localStorage.setItem(VC_DEAFENED_KEY, deafened ? '1' : '0');
  } catch {}
}
function restoreMutePrefs() {
  try {
    muted = localStorage.getItem(VC_MUTED_KEY) === '1';
    deafened = localStorage.getItem(VC_DEAFENED_KEY) === '1';
  } catch {}
  try { localStream?.getAudioTracks().forEach((t) => { t.enabled = !(muted || deafened); }); } catch {}
  document.querySelectorAll('#vc-peers audio').forEach((a) => { a.muted = deafened; });
  try { if (masterGain) masterGain.gain.value = deafened ? 0 : 1; } catch {}
  try { mesh?.setDeafened(deafened); } catch {}
  const mb = $('vc-mute');
  if (mb) { mb.textContent = muted ? 'Unmute' : 'Mute'; mb.setAttribute('aria-pressed', String(muted)); }
  const db = $('vc-deafen');
  if (db) { db.textContent = deafened ? 'Undeafen' : 'Deafen'; db.setAttribute('aria-pressed', String(deafened)); }
  broadcastState();
}





const DEFAULT_ROOM = 'vc-beta';
const CHANNEL_ROOM_PREFIX = 'vc-';
let ROOM = DEFAULT_ROOM;
let roomGuildId = '';
let roomChannelId = '';
function roomLabel() {
  if (ROOM === DEFAULT_ROOM) return 'vc(beta)';
  const ch = (typeof discordVoiceChannels !== 'undefined' ? discordVoiceChannels : [])
    .find((c) => `vc-${c.id}` === ROOM);
  return ch?.name || ROOM;
}
export function setVoiceRoom({ guildId = '', channelId = '', room = '' } = {}) {
  if (joined) return false;
  roomGuildId = String(guildId || '');
  roomChannelId = String(channelId || '');
  ROOM = String(room || (roomChannelId ? `vc-${roomChannelId}` : DEFAULT_ROOM));
  const sel = $('vc-room');
  if (sel && sel.value !== ROOM && [...sel.options].some((o) => o.value === ROOM)) {
    sel.value = ROOM;
  }
  const label = $('vc-room-label');
  if (label) label.textContent = roomLabel();
  return true;
}
function populateP2PRooms() {
  const sel = $('vc-room');
  if (!sel) return;
  const keep = ROOM;
  sel.innerHTML = '<option value="vc-beta">vc(beta) lobby</option>';
  for (const c of (typeof discordVoiceChannels !== 'undefined' ? discordVoiceChannels : [])) {
    const opt = document.createElement('option');
    opt.value = `vc-${c.id}`;
    opt.textContent = `🔊 ${c.name}`;
    sel.appendChild(opt);
  }
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
}
const POLL_MS = 1000;
const METRICS_MS = 2000;







const MESH_LIMIT = 8;

let started = false;
let joined = false;

let mesh = null;
let peerId = '';
let pinnedSite = '';
let since = 0;
let pollTimer = null;
let metricsTimer = null;



let signalSse = null;
let signalSseBackoff = 1000;
let failStreak = 0;
let rejoinTries = 0;
let rejoining = false;
let iceTimers = new Map();
let localStream = null;
let muted = false;
let deafened = false;
let selectedInputDeviceId = '';
let selectedOutputDeviceId = '';
try {
  selectedInputDeviceId = localStorage.getItem('moonstomper_audio_input_device') || '';
  selectedOutputDeviceId = localStorage.getItem('moonstomper_audio_output_device') || '';
} catch {}
let availableAudioInputs = [];
let availableAudioOutputs = [];
let micTestStream = null;
let micTestTimer = null;
const ctrlQueues = new Map();
let iceServers = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const pendingCandidates = new Map();

function queueCandidate(remoteId, cand) {
  let list = pendingCandidates.get(remoteId);
  if (!list) {
    list = [];
    pendingCandidates.set(remoteId, list);
  }
  list.push(cand);
}

async function drainCandidates(remoteId, pc) {
  const list = pendingCandidates.get(remoteId);
  if (!list || !list.length) return;
  pendingCandidates.delete(remoteId);
  for (const cand of list) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch (e) {
      log('drain candidate err', remoteId.slice(-4), e.message);
    }
  }
}




function optimizeAudioSdp(sdp) {
  if (!sdp) return sdp;
  const m = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000/i);
  if (!m) return sdp;
  const pt = m[1];
  const fmtpRegex = new RegExp(`(a=fmtp:${pt}\\s+)([^\\r\\n]+)`, 'i');
  if (fmtpRegex.test(sdp)) {
    return sdp.replace(fmtpRegex, (full, prefix, params) => {
      let p = params;
      if (!/usedtx=/i.test(p)) p += ';usedtx=1';
      else p = p.replace(/usedtx=\d+/i, 'usedtx=1');
      if (!/useinbandfec=/i.test(p)) p += ';useinbandfec=1';
      else p = p.replace(/useinbandfec=\d+/i, 'useinbandfec=1');
      if (!/maxaveragebitrate=/i.test(p)) p += ';maxaveragebitrate=32000';
      else p = p.replace(/maxaveragebitrate=\d+/i, 'maxaveragebitrate=32000');
      if (!/stereo=/i.test(p)) p += ';stereo=0';
      if (!/sprop-stereo=/i.test(p)) p += ';sprop-stereo=0';
      if (!/cbr=/i.test(p)) p += ';cbr=0';
      return prefix + p;
    });
  } else {
    const rtpRegex = new RegExp(`(a=rtpmap:${pt}\\s+opus\/48000\/2[^\\r\\n]*)`, 'i');
    return sdp.replace(rtpRegex, `$1\r\na=fmtp:${pt} usedtx=1;useinbandfec=1;maxaveragebitrate=32000;stereo=0;sprop-stereo=0;cbr=0`);
  }
}

function optimizeAudioDesc(desc) {
  if (!desc || !desc.sdp) return desc;
  try {
    return new RTCSessionDescription({
      type: desc.type,
      sdp: optimizeAudioSdp(desc.sdp),
    });
  } catch {
    return desc;
  }
}

function applySenderBitrate(pc) {
  try {
    pc.getSenders().forEach((s) => {
      if (s.track && s.track.kind === 'audio' && s.getParameters) {
        const p = s.getParameters();
        if (p && p.encodings && p.encodings.length > 0) {
          if (!p.encodings[0].maxBitrate || p.encodings[0].maxBitrate > 32000) {
            p.encodings[0].maxBitrate = 32000;
            s.setParameters(p).catch(() => {});
          }
        }
      }
    });
  } catch {}
}

const pcs = new Map();
const ctrls = new Map();
const remotes = new Map();
const roster = new Map();
const fwdSenders = new Map();
const statPrev = new Map();



const orphanSince = new Map();
const ORPHAN_DIAL_MS = 6000;



let joinRejoinCount = 0;
let myUpKbps = 0;
let myDownKbps = 0;

let myParent = null;
let myChildren = [];
let treeMaxHops = 4;


let meshMode = false;
const tracks = new Map();
const pendingFwd = [];
const autoFwd = new Map();
let migrationFrom = null;




let routeState = 'healthy';
let degradeStreak = 0;
let proposalStreak = 0;
let parentIceFailCount = 0;
let cooldownUntil = 0;
let lastProposal = null;
let prepareCandidate = null;
const DEGRADE_TICKS = 3;
const COOLDOWN_MS = 30000;
const OVERLAP_MS = 5000;

const win = new Map();
let metricTick = 0;
let treeTimer = null;
function pushWin(id, k, v) {
  if (v == null || Number.isNaN(v)) return;
  let w = win.get(id);
  if (!w) { w = { rtt: [], loss: [], jit: [], up: [], down: [] }; win.set(id, w); }
  w[k].push(v);
  if (w[k].length > 30) w[k].shift();
}
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

function neighbors() {
  if (meshMode) return [...roster.keys()];
  const n = [];
  if (myParent) n.push(myParent);
  for (const c of myChildren) n.push(c);
  return n;
}

function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|MoonStomperApp|Mobile/i.test(navigator.userAgent) ||
    (typeof window !== 'undefined' && (
      window.Capacitor?.getPlatform?.() === 'android' ||
      window.Capacitor?.getPlatform?.() === 'ios'
    ));
}

function getPlatform() {
  if (window.chrome?.webview && window.__vcNative) return 'pc';
  if (/MoonStomperApp/i.test(navigator.userAgent) || window.Capacitor?.getPlatform?.() === 'android') return 'mobile';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return 'mobile-web';
  return 'web';
}

const $ = (id) => document.getElementById(id);
function log(...a) {
  const el = $('vc-log');
  const line = new Date().toLocaleTimeString() + ' ' + a.map(String).join(' ');
  if (el) {
    el.textContent += line + '\n';
    el.scrollTop = el.scrollHeight;
  }
}

function setStatus(text, live = false) {
  const el = $('vc-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('live', live);
}

async function api(path, opts = {}) {
  const res = await fetch(SITE + path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || ('HTTP ' + res.status));
  }
  return res.json();
}

async function ensureIce() {
  try {
    const j = await api('/api/beta/voice/ice');
    if (j.iceServers?.length) iceServers = j.iceServers;
  } catch {}
}

function attachPeerAudio(id, stream) {
  ensureOriginAudio(id, stream);
}





let audioCtx = null;
let masterGain = null;
const originGains = new Map();
function ensureCtx() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return true;
  }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    audioCtx = new Ctx({ latencyHint: 'interactive' });
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 20;
    comp.ratio.value = 12;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    masterGain = audioCtx.createGain();
    comp.connect(masterGain);
    masterGain.connect(audioCtx.destination);
    audioCtx._comp = comp;
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return true;
  } catch { return false; }
}
const peerVolumes = new Map();
function getPeerVolume(id) {
  if (peerVolumes.has(id)) return peerVolumes.get(id);
  try {
    const s = localStorage.getItem('ms_vc_vol_' + id);
    if (s != null) {
      const v = parseFloat(s);
      if (!isNaN(v)) { peerVolumes.set(id, v); return v; }
    }
  } catch {}
  return 1.0;
}

function setPeerVolume(id, val) {
  peerVolumes.set(id, val);
  try { localStorage.setItem('ms_vc_vol_' + id, String(val)); } catch {}
}

function playOrigin(origin, track) {
  if (!ensureCtx() || !track) return false;
  try {
    const cur = originGains.get(origin);
    if (cur && cur.trackId === track.id) {
      return true;
    }
    stopOrigin(origin, true);
    const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
    const gain = audioCtx.createGain();
    const volVal = getPeerVolume(origin);
    gain.gain.value = deafened ? 0 : volVal;
    src.connect(gain);
    gain.connect(audioCtx._comp || masterGain || audioCtx.destination);
    originGains.set(origin, { gain, src, trackId: track.id });
    return true;
  } catch (e) {
    console.warn('[Voice] playOrigin failed for', origin, e);
    return false;
  }
}
function stopOrigin(origin, silent = false) {
  const o = originGains.get(origin);
  if (!o) return;
  try { o.src.disconnect(); } catch {}
  try { o.gain.disconnect(); } catch {}
  originGains.delete(origin);
}
function setAllVolumes() {
  document.querySelectorAll('#vc-peers li[data-p]').forEach((li) => {
    const id = li.dataset.p;
    const v = li.querySelector('input[type="range"]');
    const val = v ? parseFloat(v.value) || 1 : getPeerVolume(id);
    const o = originGains.get(id);
    if (o) o.gain.gain.value = deafened ? 0 : val;
    if (id === BRIDGE_ORIGIN && bDiscordGain) bDiscordGain.gain.value = deafened ? 0 : val;
    const a = li.querySelector('audio');
    if (a && !o) a.volume = Math.min(1, Math.max(0, val));
  });
}




let vadTimer = null;
let vadAnalyser = null;
let vadBuf = null;
let vadSilence = 0;
let vadCloneTrack = null;
function startVad(stream) {
  stopVad();
  if (isMobileDevice()) {




    return;
  }
  try {
    if (!ensureCtx() || !stream) return;
    const track0 = stream.getAudioTracks()[0];
    if (!track0) return;
    vadCloneTrack = track0.clone();
    vadCloneTrack.enabled = true;
    const src = audioCtx.createMediaStreamSource(new MediaStream([vadCloneTrack]));
    vadAnalyser = audioCtx.createAnalyser();
    vadAnalyser.fftSize = 512;
    vadBuf = new Float32Array(vadAnalyser.fftSize);
    src.connect(vadAnalyser);
    vadSilence = 0;
    vadTimer = setInterval(() => {





      if (!localStream || muted || deafened) return;
      try {
        vadAnalyser.getFloatTimeDomainData(vadBuf);
        let sum = 0;
        for (let i = 0; i < vadBuf.length; i++) sum += vadBuf[i] * vadBuf[i];
        const rms = Math.sqrt(sum / vadBuf.length);
        const track = localStream.getAudioTracks()[0];
        if (!track) return;
        if (rms < 0.008) {
          if (++vadSilence === 10 && track.enabled) {
            track.enabled = false;
          }
        } else {
          vadSilence = 0;
          if (!track.enabled) track.enabled = true;
        }
      } catch {}
    }, 100);
  } catch {}
}
function stopVad() {
  clearInterval(vadTimer);
  vadTimer = null;
  vadAnalyser = null;
  vadBuf = null;
  if (vadCloneTrack) {
    try { vadCloneTrack.stop(); } catch {}
    vadCloneTrack = null;
  }
}

let micMonitorTimer = null;
let micAnalyser = null;
let micDataArray = null;
let isLocalSpeaking = false;
let previousRosterIds = null;

function playVoipSound(type) {
  try {
    const ctx = (audioCtx && audioCtx.state !== 'closed') ? audioCtx : (new (window.AudioContext || window.webkitAudioContext)());
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.connect(ctx.destination);
    master.gain.setValueAtTime(0.18, now);

    if (type === 'connect') {
      const freqs = [523.25, 659.25, 783.99, 1046.5];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + idx * 0.07);
        gain.gain.setValueAtTime(0, now + idx * 0.07);
        gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.07 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.32);
        osc.connect(gain);
        gain.connect(master);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.33);
      });
    } else if (type === 'disconnect') {
      const freqs = [1046.5, 783.99, 622.25, 523.25];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + idx * 0.07);
        gain.gain.setValueAtTime(0, now + idx * 0.07);
        gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.07 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.28);
        osc.connect(gain);
        gain.connect(master);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.29);
      });
    } else if (type === 'user_join') {
      const freqs = [587.33, 880.0];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + idx * 0.09);
        gain.gain.setValueAtTime(0, now + idx * 0.09);
        gain.gain.linearRampToValueAtTime(0.2, now + idx * 0.09 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.25);
        osc.connect(gain);
        gain.connect(master);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.26);
      });
    } else if (type === 'user_leave') {
      const freqs = [880.0, 587.33];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + idx * 0.09);
        gain.gain.setValueAtTime(0, now + idx * 0.09);
        gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.09 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.25);
        osc.connect(gain);
        gain.connect(master);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.26);
      });
    } else if (type === 'mute') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(200, now + 0.09);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain); gain.connect(master);
      osc.start(now); osc.stop(now + 0.1);
    } else if (type === 'unmute') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.09);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain); gain.connect(master);
      osc.start(now); osc.stop(now + 0.1);
    }
  } catch {}
}

function syncOverlayState() {
  if (joined) touchAutoRejoinMarker();
  if (typeof window !== 'undefined' && window.__moonstomperUpdateVoiceOverlay) {
    const rosterList = [];
    for (const [id, username] of roster.entries()) {
      rosterList.push({ id, username, speaking: false, muted: false });
    }
    window.__moonstomperUpdateVoiceOverlay({
      joined,
      peerId,
      room: ROOM,
      muted,
      deafened,
      roster: rosterList,
      speaking: isLocalSpeaking && !muted && !deafened,
      connecting: rejoinTries > 0,
      quality: routeState || 'good'
    });
  }
  if (isMobileDevice() && typeof window !== 'undefined' && window.MoonStomperOverlay?.updateOverlayState) {
    try {
      window.MoonStomperOverlay.updateOverlayState(
        joined,
        muted,
        deafened,
        isLocalSpeaking && !muted && !deafened,
        ROOM || 'Voice'
      );
    } catch {}
  }
}

function startMicMonitor(stream) {
  stopMicMonitor();
  if (!stream) return;
  try {
    if (!ensureCtx()) return;
    const src = audioCtx.createMediaStreamSource(stream);
    micAnalyser = audioCtx.createAnalyser();
    micAnalyser.fftSize = 256;
    micDataArray = new Uint8Array(micAnalyser.frequencyBinCount);
    src.connect(micAnalyser);

    micMonitorTimer = setInterval(() => {
      const tag = document.getElementById('vc-my-tag');
      if (!tag) return;
      if (deafened || muted || !localStream) {
        tag.textContent = deafened ? 'deafened 🔇' : (muted ? 'muted 🔇' : 'idle');
        tag.style.color = deafened ? '#ef4444' : (muted ? '#f59e0b' : '');
        if (isLocalSpeaking) {
          isLocalSpeaking = false;
          syncOverlayState();
        }
        return;
      }
      try {
        micAnalyser.getByteFrequencyData(micDataArray);
        let sum = 0;
        for (let i = 0; i < micDataArray.length; i++) sum += micDataArray[i];
        const avg = sum / micDataArray.length;
        const speakingNow = avg > 10;
        if (speakingNow !== isLocalSpeaking) {
          isLocalSpeaking = speakingNow;
          syncOverlayState();
        }
        if (speakingNow) {
          const pct = Math.min(100, Math.round((avg / 128) * 100));
          tag.textContent = `speaking (${pct}%) 🟢`;
          tag.style.color = '#4ade80';
        } else {
          tag.textContent = 'mic live';
          tag.style.color = '';
        }
      } catch {}
    }, 120);
  } catch (e) {
    log('mic monitor err:', e.message);
  }
}

function stopMicMonitor() {
  if (micMonitorTimer) {
    clearInterval(micMonitorTimer);
    micMonitorTimer = null;
  }
  micAnalyser = null;
  micDataArray = null;
}



function ensureOriginAudio(origin, stream) {
  if (!origin || origin === peerId) return;
  const rec = remotes.get(origin);
  const track = rec?.track || (stream && stream.getAudioTracks()[0]);
  if (!track) return;
  if (localStream && localStream.getAudioTracks().some((lt) => lt === track || lt.id === track.id)) {
    return;
  }
  let li = document.querySelector(`#vc-peers li[data-p="${origin}"]`);
  if (!li) {
    const ul = $('vc-peers');
    if (!ul) return;
    li = document.createElement('li');
    li.dataset.p = origin;
    labelLi(li, origin);
    ul.appendChild(li);
  }
  if (origin === BRIDGE_ORIGIN && bDiscordGain) {
    const vol = li.querySelector('input[type="range"]');
    if (vol) {
      const v = getPeerVolume(BRIDGE_ORIGIN);
      vol.value = String(v);
      const lbl = li.querySelector('.vc-vol-lbl');
      if (lbl) lbl.textContent = `${Math.round(v * 100)}%`;
      bDiscordGain.gain.value = deafened ? 0 : v;
    }
    li.querySelector('audio')?.remove();
    return;
  }

  if (origin !== BRIDGE_ORIGIN && track) {
    connectPeerToBridgeUplink(origin, track);
  }

  let audio = li.querySelector('audio');
  if (!audio) {
    audio = document.createElement('audio');
    audio.className = 'vc-peer-audio';
    audio.autoplay = true;
    audio.playsInline = true;
    if (!isMobileDevice() && selectedOutputDeviceId && typeof audio.setSinkId === 'function') {
      audio.setSinkId(selectedOutputDeviceId).catch(() => {});
    }
    li.appendChild(audio);
  }
  const playStream = stream || (track ? new MediaStream([track]) : null);
  if (playStream && audio.srcObject !== playStream) audio.srcObject = playStream;


  const isMobile = isMobileDevice();
  const webAudioOk = (!isMobile && track) ? playOrigin(origin, track) : false;
  if (webAudioOk) {
    audio.muted = true;
  } else {
    audio.muted = deafened;
    const masterVol = (() => {
      try {
        const mv = localStorage.getItem('moonstomper_output_volume');
        return mv !== null ? (parseInt(mv, 10) / 100) : 1;
      } catch { return 1; }
    })();
    audio.volume = Math.min(1, Math.max(0, getPeerVolume(origin) * masterVol));
  }
  audio.play().catch(() => {});
}

function labelLi(li, origin) {
  if (origin === peerId) return;
  const known = origin === BRIDGE_ORIGIN ? 'Discord' : roster.get(origin);
  li.innerHTML = `<b></b> <span class="tag">${origin === BRIDGE_ORIGIN ? 'bot bridge' : (roster.has(origin) ? 'direct' : 'via tree')}</span>`;
  li.querySelector('b').textContent = known || ('peer …' + String(origin).slice(-4));

  const volVal = getPeerVolume(origin);
  const volWrap = document.createElement('div');
  volWrap.className = 'vc-vol-wrap';
  volWrap.style.display = 'inline-flex';
  volWrap.style.alignItems = 'center';
  volWrap.style.gap = '6px';
  volWrap.style.marginLeft = 'auto';

  const lbl = document.createElement('span');
  lbl.className = 'vc-vol-lbl';
  lbl.style.fontSize = '11px';
  lbl.style.color = '#8b949e';
  lbl.style.minWidth = '34px';
  lbl.style.textAlign = 'right';
  lbl.textContent = `${Math.round(volVal * 100)}%`;

  const vol = document.createElement('input');
  vol.type = 'range'; vol.min = '0'; vol.max = '2'; vol.step = '0.05';
  vol.value = String(volVal);
  vol.title = 'User volume (0% - 200%)';
  vol.style.cursor = 'pointer';
  vol.style.width = '70px';

  vol.addEventListener('input', () => {
    const val = parseFloat(vol.value) || 0;
    lbl.textContent = `${Math.round(val * 100)}%`;
    setPeerVolume(origin, val);
    try { mesh?.setPeerVolume(origin, val); } catch {}
    const o = originGains.get(origin);
    if (o) {
      o.gain.gain.value = deafened ? 0 : val;
    }
    if (origin === BRIDGE_ORIGIN && bDiscordGain) {
      bDiscordGain.gain.value = deafened ? 0 : val;
    }
    const a = li.querySelector('audio');
    if (a) {
      const masterVol = (() => {
        try {
          const mv = localStorage.getItem('moonstomper_output_volume');
          return mv !== null ? (parseInt(mv, 10) / 100) : 1;
        } catch { return 1; }
      })();
      a.volume = Math.min(1, Math.max(0, val * masterVol));
    }
  });

  volWrap.appendChild(lbl);
  volWrap.appendChild(vol);
  li.appendChild(volWrap);
}

function paintRoster() {
  const ul = $('vc-peers');
  if (!ul) return;


  let me = ul.querySelector('li[data-me="1"]');
  const myStateText = deafened ? 'deafened 🔇' : (muted ? 'muted 🔇' : 'mic live');
  if (!me) {
    me = document.createElement('li');
    me.dataset.me = '1';
    me.innerHTML = `<b>you</b> <span class="tag" id="vc-my-tag">${myStateText}</span>`;
    ul.prepend(me);
  } else {
    const tag = me.querySelector('#vc-my-tag');
    if (tag && !tag.textContent.startsWith('speaking')) {
      tag.textContent = myStateText;
      tag.style.color = deafened ? '#ef4444' : (muted ? '#f59e0b' : '');
    }
  }


  const activeIds = new Set(roster.keys());
  for (const origin of remotes.keys()) {
    if (origin !== peerId) activeIds.add(origin);
  }


  if (joined && previousRosterIds !== null) {
    for (const id of activeIds) {
      if (id !== peerId && !previousRosterIds.has(id)) {
        playVoipSound('user_join');
        break;
      }
    }
    for (const id of previousRosterIds) {
      if (id !== peerId && !activeIds.has(id)) {
        playVoipSound('user_leave');
        break;
      }
    }
  }
  previousRosterIds = new Set(activeIds);


  ul.querySelectorAll('li[data-p]').forEach((li) => {
    const id = li.dataset.p;
    if (!activeIds.has(id)) {
      li.remove();
    }
  });


  for (const id of activeIds) {
    let li = ul.querySelector(`li[data-p="${id}"]`);
    const name = id === BRIDGE_ORIGIN ? 'Discord' : (roster.get(id) || id.slice(0, 6));
    const isDirect = roster.has(id);

    if (!li) {
      li = document.createElement('li');
      li.dataset.p = id;
      labelLi(li, id);
      ul.appendChild(li);
    } else {
      const b = li.querySelector('b');
      if (b && b.textContent !== name) b.textContent = name;
      const tag = li.querySelector('.tag');
      if (tag && !tag.textContent.includes('good') && !tag.textContent.includes('weak') && !tag.textContent.includes('down')) {
        tag.textContent = id === BRIDGE_ORIGIN ? 'bot bridge' : (isDirect ? 'direct' : 'via tree');
      }
    }

    const r = remotes.get(id);
    if (r?.track) {
      ensureOriginAudio(id, r.stream || new MediaStream([r.track]));
    }
  }

  refreshFwdSelects();
  syncOverlayState();
}

function refreshFwdSelects() {
  const from = $('vc-fwd-from');
  const to = $('vc-fwd-to');
  if (!from || !to) return;
  const ids = [...roster.keys()];
  from.innerHTML = '';
  to.innerHTML = '';
  for (const id of ids) {
    const label = (roster.get(id) || id.slice(0, 6)) + ' …' + id.slice(-4);
    from.insertAdjacentHTML('beforeend', `<option value="${id}">${label}</option>`);
    to.insertAdjacentHTML('beforeend', `<option value="${id}">${label}</option>`);
  }
}

async function ensurePC(remoteId) {
  if (pcs.has(remoteId)) return pcs.get(remoteId);
  const pc = new RTCPeerConnection({ iceServers });
  pc._makingOffer = false;
  pc._pendingRenegotiate = false;
  pcs.set(remoteId, pc);
  if (localStream) {
    for (const t of localStream.getAudioTracks()) pc.addTrack(t, localStream);
    applySenderBitrate(pc);
  }
  pc.onicecandidate = (ev) => {
    if (ev.candidate && joined) {
      api(`/api/beta/voice/${ROOM}/signal`, {
        method: 'POST',
        body: JSON.stringify({ peerId, to: remoteId, type: 'candidate', payload: ev.candidate }),
      }).catch(() => {});
    }
  };

  const setupCtrl = (ch) => {
    ctrls.set(remoteId, ch);
    const flushQueue = () => {
      const q = ctrlQueues.get(remoteId);
      if (q && q.length) {
        for (const msg of q) {
          try { ch.send(JSON.stringify(msg)); } catch {}
        }
        ctrlQueues.delete(remoteId);
      }
    };
    if (ch.readyState === 'open') {
      flushQueue();
    } else {
      const prevOpen = ch.onopen;
      ch.onopen = (ev) => {
        try { prevOpen?.(ev); } catch {}
        try { ch.send(JSON.stringify({ t: 'hello', peer: peerId })); } catch {}
        try { ch.send(JSON.stringify({ t: 'state', peer: peerId, muted, deafened })); } catch {}
        flushQueue();
      };
    }
    ch.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.t === 'fwd') {

          pendingFwd.push({
            from: remoteId,
            origin: m.origin,
            hop: m.hop,
            streamId: m.streamId || null,
            trackId: m.trackId || null,
            ts: Date.now(),
          });
        } else if (m.t === 'hello') {
          log('ctrl up with', remoteId.slice(-4));
          try { ch.send(JSON.stringify({ t: 'state', peer: peerId, muted, deafened })); } catch {}
        } else if (m.t === 'state') {
          const li = document.querySelector(`#vc-peers li[data-p="${m.peer}"]`);
          if (li) {
            const tag = li.querySelector('.tag');
            if (tag) {
              if (m.deafened) {
                tag.textContent = 'deafened 🔇';
                tag.style.color = '#ef4444';
              } else if (m.muted) {
                tag.textContent = 'muted 🔇';
                tag.style.color = '#f59e0b';
              } else {
                tag.textContent = 'connected';
                tag.style.color = '';
              }
            }
          }
        }
      } catch {}
    };
  };



  if (peerId < remoteId) {
    try { setupCtrl(pc.createDataChannel('vc-ctrl')); } catch {}
  }
  pc.ondatachannel = (ev) => setupCtrl(ev.channel);
  pc.ontrack = (ev) => {
    const stream = ev.streams[0];
    const track = ev.track;


    if (localStream && localStream.getAudioTracks().some((lt) => lt === track || lt.id === track.id)) {
      log('local track loopback suppressed');
      return;
    }
    if (localStream && stream && stream.id === localStream.id) {
      log('local stream loopback suppressed');
      return;
    }



    let origin = remoteId;
    let hop = 1;
    let matchIdx = -1;

    if (stream?.id || track?.id) {
      for (let i = 0; i < pendingFwd.length; i++) {
        const p = pendingFwd[i];
        if (p.from === remoteId && Date.now() - p.ts < 10000) {
          if ((p.streamId && stream?.id && p.streamId === stream.id) ||
              (p.trackId && track?.id && p.trackId === track.id)) {
            matchIdx = i;
            break;
          }
        }
      }
    }

    if (matchIdx === -1) {
      for (let i = 0; i < pendingFwd.length; i++) {
        const p = pendingFwd[i];
        if (p.from === remoteId && Date.now() - p.ts < 10000) {
          matchIdx = i;
          break;
        }
      }
    }

    if (matchIdx !== -1) {
      const p = pendingFwd.splice(matchIdx, 1)[0];
      origin = p.origin;
      hop = p.hop;
    }


    if (origin === peerId) {
      log('self-origin audio suppressed');
      return;
    }



    for (const [k, t] of tracks) {
      if (t.origin === origin && k.split(':')[0] !== remoteId) {
        log('dup suppressed for origin', String(origin).slice(-4));
        return;
      }
    }

    const safeStream = stream || new MediaStream([track]);
    tracks.set(`${remoteId}:${track.id}`, { origin, hop, stream: safeStream, track, srcNeighbor: remoteId });

    track.onended = () => {
      tracks.delete(`${remoteId}:${track.id}`);
      if (remotes.get(origin)?.track === track) {
        remotes.delete(origin);
        stopOrigin(origin);
        document.querySelector(`#vc-peers li[data-p="${origin}"]`)?.remove();
      }
      reconcileForwarding().catch(() => {});
    };


    if (!remotes.has(origin)) {
      remotes.set(origin, { stream: safeStream, track, srcNeighbor: remoteId, hop });
      ensureOriginAudio(origin, safeStream);
    }
    log('audio in origin', String(origin).slice(-4), 'hop', hop, 'via', remoteId.slice(-4));
    paintRoster();
    reconcileForwarding().catch(() => {});
  };











  const RESTART_GRACE_MS = 5000;
  const attemptIceRestart = () => {
    if (pc._iceRestarting) return true;
    if (remoteId === myParent) return false;
    if (peerId > remoteId) return false;
    if (pc.signalingState !== 'stable' || pc._makingOffer) return false;
    if ((pc._iceRestarts || 0) >= 2) return false;
    if (typeof pc.restartIce !== 'function') return false;
    pc._iceRestarts = (pc._iceRestarts || 0) + 1;
    try { pc.restartIce(); } catch { pc._iceRestarts -= 1; return false; }
    pc._iceRestarting = true;
    log('ice failed', remoteId.slice(-4), `— ice restart ${pc._iceRestarts}/2`);
    dial(remoteId).catch(() => {});
    clearTimeout(iceTimers.get(remoteId));
    iceTimers.set(remoteId, setTimeout(() => {
      if (!joined || pcs.get(remoteId) !== pc) return;
      pc._iceRestarting = false;
      const s = pc.iceConnectionState;
      if (s === 'connected' || s === 'completed') return;
      log('ice restart did not recover …' + remoteId.slice(-4), '— redial');
      closePC(remoteId);
      if (peerId < remoteId) dial(remoteId).catch(() => {});
    }, RESTART_GRACE_MS));
    return true;
  };

  pc.onconnectionstatechange = () => {
    log('pc', remoteId.slice(-4), pc.connectionState);
    if (pc.connectionState === 'failed' && joined) {


      if (pc._iceRestarting) return;
      closePC(remoteId);
      if (peerId < remoteId) dial(remoteId).catch(() => {});
    }
  };


  pc.oniceconnectionstatechange = () => {
    const st = pc.iceConnectionState;
    if (st === 'failed' && joined) {
      if (attemptIceRestart()) return;
      log('ice failed', remoteId.slice(-4), '— redial');
      closePC(remoteId);
      if (remoteId === myParent) {
        parentIceFailCount = (parentIceFailCount || 0) + 1;
        if (parentIceFailCount >= 2) {
          log('repeated ice failure to parent …' + remoteId.slice(-4) + ' — emergency migration');
          parentIceFailCount = 0;
          emergencyMigrate('parent-ice-failed');
          return;
        }
      }
      if (peerId < remoteId) dial(remoteId).catch(() => {});
    } else if (st === 'disconnected' && joined) {
      clearTimeout(iceTimers.get(remoteId));
      iceTimers.set(remoteId, setTimeout(() => {
        if (joined && pcs.get(remoteId) === pc && (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')) {
          log('ice stuck disconnected', remoteId.slice(-4), '— redial');
          closePC(remoteId);
          if (remoteId === myParent) {
            parentIceFailCount = (parentIceFailCount || 0) + 1;
            if (parentIceFailCount >= 2) {
              log('stuck disconnected from parent …' + remoteId.slice(-4) + ' — emergency migration');
              parentIceFailCount = 0;
              emergencyMigrate('parent-ice-stuck');
              return;
            }
          }
          if (peerId < remoteId) dial(remoteId).catch(() => {});
        }
      }, 5000));
    } else if (st === 'connected' || st === 'completed') {
      pc._iceRestarts = 0;
      pc._iceRestarting = false;
      if (remoteId === myParent) parentIceFailCount = 0;
      clearTimeout(iceTimers.get(remoteId));
    }
  };
  return pc;
}

function closePC(remoteId) {
  try { pcs.get(remoteId)?.close(); } catch {}
  pcs.delete(remoteId);
  try { ctrls.get(remoteId)?.close?.(); } catch {}
  ctrls.delete(remoteId);
  ctrlQueues.delete(remoteId);
  clearTimeout(iceTimers.get(remoteId));
  iceTimers.delete(remoteId);
  autoFwd.delete(remoteId);
  pendingCandidates.delete(remoteId);
  orphanSince.delete(remoteId);




  win.delete(remoteId);
  statPrev.delete(remoteId + ':l');
  statPrev.delete(remoteId + ':in');
  statPrev.delete(remoteId + ':out');
  disconnectPeerFromBridgeUplink(remoteId);


  for (const [k, t] of [...tracks]) {
    if (t.srcNeighbor === remoteId) tracks.delete(k);
  }
  for (const [origin, r] of [...remotes]) {
    if (r.srcNeighbor === remoteId) {
      remotes.delete(origin);
      stopOrigin(origin);
      disconnectPeerFromBridgeUplink(origin);
      document.querySelector(`#vc-peers li[data-p="${origin}"]`)?.remove();
    }
  }
}

function ctrlSend(remoteId, obj) {
  try {
    const ch = ctrls.get(remoteId);
    if (ch && ch.readyState === 'open') {
      ch.send(JSON.stringify(obj));
    } else {
      let q = ctrlQueues.get(remoteId);
      if (!q) { q = []; ctrlQueues.set(remoteId, q); }
      q.push(obj);
    }
  } catch {}
}

function broadcastState() {
  const msg = { t: 'state', peer: peerId, muted, deafened };
  for (const rid of ctrls.keys()) {
    ctrlSend(rid, msg);
  }
}

async function safeRenegotiate(remoteId) {
  const pc = pcs.get(remoteId);
  if (!pc || !joined) return;
  if (pc.signalingState !== 'stable' || pc._makingOffer) {
    pc._pendingRenegotiate = true;
    return;
  }
  try {
    pc._makingOffer = true;
    const rawOffer = await pc.createOffer();
    if (pc.signalingState !== 'stable') {
      pc._pendingRenegotiate = true;
      return;
    }
    const offer = optimizeAudioDesc(rawOffer);
    await pc.setLocalDescription(offer);
    applySenderBitrate(pc);
    await api(`/api/beta/voice/${ROOM}/signal`, {
      method: 'POST',
      body: JSON.stringify({ peerId, to: remoteId, type: 'offer', payload: pc.localDescription }),
    });
    schedulePoll(150);
  } catch (err) {
    log('renegotiate err', remoteId.slice(-4), err.message);
    pc._pendingRenegotiate = true;
  } finally {
    pc._makingOffer = false;
  }
}

async function renegotiate(remoteId) {
  return safeRenegotiate(remoteId);
}





async function reconcileForwarding() {
  if (!joined) return;
  const neighs = neighbors();

  for (const n of neighs) {
    const pc = pcs.get(n);
    if (!pc) continue;
    let needsReng = false;


    if (localStream) {
      const hasMic = pc.getSenders().some((s) => s.track && localStream.getAudioTracks().includes(s.track));
      if (!hasMic) {
        for (const t of localStream.getAudioTracks()) {
          try { pc.addTrack(t, localStream); needsReng = true; } catch {}
        }
      }
    }






    if (meshMode) {
      if (needsReng) await safeRenegotiate(n);
      continue;
    }
    const desiredOrigins = new Map();
    for (const t of tracks.values()) {
      if (n === t.srcNeighbor) continue;
      if (t.origin === peerId) continue;
      if (n === t.origin) continue;
      if (t.hop + 1 > treeMaxHops) continue;
      if (!desiredOrigins.has(t.origin)) desiredOrigins.set(t.origin, t);
    }

    let perTarget = autoFwd.get(n);
    if (!perTarget) { perTarget = new Map(); autoFwd.set(n, perTarget); }


    for (const [orig, sender] of [...perTarget]) {
      if (!desiredOrigins.has(orig)) {
        try { pc.removeTrack(sender); needsReng = true; } catch {}
        perTarget.delete(orig);
      }
    }


    for (const [orig, t] of desiredOrigins) {
      const existingSender = perTarget.get(orig);
      if (!existingSender || existingSender.track !== t.track) {
        if (existingSender) {
          try { pc.removeTrack(existingSender); } catch {}
          perTarget.delete(orig);
        }
        try {
          ctrlSend(n, {
            t: 'fwd',
            origin: t.origin,
            hop: t.hop + 1,
            streamId: t.stream?.id,
            trackId: t.track?.id,
          });
          const sender = pc.addTrack(t.track, t.stream);
          perTarget.set(t.origin, sender);
          needsReng = true;
          log('fwd origin', String(t.origin).slice(-4), 'hop', t.hop + 1, '→', String(n).slice(-4));
        } catch (e) {
          log('fwd fail', String(n).slice(-4), e.message);
        }
      }
    }

    if (needsReng) {
      await safeRenegotiate(n);
    }
  }
}

async function dial(remoteId) {
  const pc = await ensurePC(remoteId);
  if (pc.signalingState !== 'stable' || pc._makingOffer) {
    log('skip dial', remoteId.slice(-4), 'state:', pc.signalingState);
    return;
  }
  try {
    pc._makingOffer = true;
    const rawOffer = await pc.createOffer();
    if (pc.signalingState !== 'stable') return;
    const offer = optimizeAudioDesc(rawOffer);
    await pc.setLocalDescription(offer);
    applySenderBitrate(pc);
    await api(`/api/beta/voice/${ROOM}/signal`, {
      method: 'POST',
      body: JSON.stringify({ peerId, to: remoteId, type: 'offer', payload: pc.localDescription }),
    });
    schedulePoll(150);
  } catch (err) {
    log('dial err', remoteId.slice(-4), err.message);
  } finally {
    pc._makingOffer = false;
  }
}

async function handleSignal(s) {
  if (s.type === 'bye') {
    const wasParent = s.from === myParent;
    closePC(s.from);
    pendingCandidates.delete(s.from);
    paintRoster();

    if (wasParent && joined) emergencyMigrate('parent-bye');
    return;
  }
  const pc = await ensurePC(s.from);
  if (s.type === 'offer') {
    if (pc.signalingState !== 'stable') {
      if (peerId > s.from) {

        try {
          await pc.setLocalDescription({ type: 'rollback' });
          pc._pendingRenegotiate = true;
        } catch {}
      } else {

        log('glare: ignoring offer from', s.from.slice(-4));
        return;
      }
    }
    await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
    await drainCandidates(s.from, pc);
    const rawAnswer = await pc.createAnswer();
    const answer = optimizeAudioDesc(rawAnswer);
    await pc.setLocalDescription(answer);
    applySenderBitrate(pc);
    await api(`/api/beta/voice/${ROOM}/signal`, {
      method: 'POST',
      body: JSON.stringify({ peerId, to: s.from, type: 'answer', payload: pc.localDescription }),
    });
    schedulePoll(150);
    if (pc._pendingRenegotiate) {
      pc._pendingRenegotiate = false;
      setTimeout(() => reconcileForwarding().catch(() => {}), 150);
    }
  } else if (s.type === 'answer') {
    if (pc.signalingState === 'have-local-offer') {
      await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
      await drainCandidates(s.from, pc);
      if (pc._pendingRenegotiate) {
        pc._pendingRenegotiate = false;
        setTimeout(() => reconcileForwarding().catch(() => {}), 150);
      }
    }
  } else if (s.type === 'candidate') {
    if (!pc.remoteDescription) {
      queueCandidate(s.from, s.payload);
    } else {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(s.payload));
      } catch (e) {
        queueCandidate(s.from, s.payload);
      }
    }
  }
}








async function ingestSignal(s) {
  if (!s || typeof s.id !== 'number') return false;
  if (s.id <= since) return false;
  since = Math.max(since, s.id);
  if (s.from === peerId) return false;
  if (mesh?.active) {



    if (s.type === 'bye') mesh.removePeer(s.from);
    else if (s.type === 'offer' || s.type === 'answer') {
      mesh.handleSignal({ from: s.from, description: s.payload }).catch(() => {});
    } else if (s.type === 'candidate') {
      mesh.handleSignal({ from: s.from, candidate: s.payload }).catch(() => {});
    }
    return true;
  }
  await handleSignal(s);
  return true;
}

function closeSignalStream() {
  if (!signalSse) return;
  try { signalSse.close(); } catch {}
  signalSse = null;
}

function openSignalStream() {
  if (typeof EventSource === 'undefined' || !joined || !peerId) return;
  closeSignalStream();
  signalSseBackoff = 1000;
  const url = `${SITE}/api/beta/voice/${ROOM}/events?peerId=${encodeURIComponent(peerId)}`;
  let es;
  try {
    es = new EventSource(url, { withCredentials: true });
  } catch (e) {
    log('sse open failed', e.message);
    return;
  }
  signalSse = es;
  es.onopen = () => { signalSseBackoff = 1000; };
  es.onmessage = (ev) => {
    if (!joined) { closeSignalStream(); return; }
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg?.type === 'signal') {
      ingestSignal(msg.signal)
        .then((fresh) => { if (fresh) schedulePoll(300); })
        .catch(() => {});
    } else if (msg?.type === 'roster' || msg?.type === 'snapshot') {


      schedulePoll(0);
    }
  };
  es.onerror = () => {
    if (!joined) { closeSignalStream(); return; }



    if (es.readyState === EventSource.CLOSED) {
      closeSignalStream();
      const wait = signalSseBackoff;
      signalSseBackoff = Math.min(15000, signalSseBackoff * 2);
      setTimeout(() => { if (joined) openSignalStream(); }, wait);
    }
  };
}

function schedulePoll(delayMs = null) {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (!joined) return;
  if (delayMs === null) {
    let allConnected = pcs.size > 0;
    for (const pc of pcs.values()) {
      if (pc.connectionState !== 'connected') {
        allConnected = false;
        break;
      }
    }
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (allConnected) {
      delayMs = isHidden ? 5000 : 3000;
    } else {
      delayMs = isHidden ? 2500 : 1000;
    }
  }
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    await poll();
    if (joined && !pollTimer) {
      schedulePoll();
    }
  }, delayMs);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (joined && !document.hidden) {
      schedulePoll(150);
    }
  });
}

async function poll() {
  if (!joined) return;


  try {
    const cur = localStorage.getItem('moonstomper_beta_site') || '';
    if (pinnedSite && cur && cur !== pinnedSite) {
      setStatus('Host changed mid-call — rejoin ' + roomLabel() + '.', false);
      log('WARN host migrated', pinnedSite, '->', cur);
    }
  } catch {}
  let hadSignals = false;
  try {
    const j = await api(`/api/beta/voice/${ROOM}/inbox?peerId=${encodeURIComponent(peerId)}&since=${since}`);
    for (const s of j.signals || []) {
      if (await ingestSignal(s)) hadSignals = true;
    }
    const seen = new Map();
    for (const p of j.peers || []) {
      if (p.peerId !== peerId) seen.set(p.peerId, p.username);
    }



    const tr = j.tree;
    let want;




    meshMode = seen.size + 1 <= MESH_LIMIT;
    if (meshMode) {



      myParent = null;
      myChildren = [...seen.keys()];
      want = new Set(seen.keys());
    } else if (tr && tr.parent) {


      const own = (obj, key) => obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
      myParent = own(tr.parent, peerId) ?? null;
      myChildren = own(tr.children, peerId) || [];
      if (tr.maxHops) treeMaxHops = tr.maxHops;
      want = new Set(neighbors());
    } else {
      myParent = null;
      myChildren = [...seen.keys()];
      want = new Set(seen.keys());
    }
    if (mesh?.active) {


      mesh.syncPeers([...seen].map(([id, username]) => ({ peerId: id, username })));
    } else {
      for (const id of want) {
        if (!seen.has(id)) continue;
        if (pcs.has(id)) { orphanSince.delete(id); continue; }
        if (peerId < id) {
          try { await dial(id); } catch (e) { log('dial fail', id.slice(-4), e.message); }
          continue;
        }
        if (!orphanSince.has(id)) orphanSince.set(id, Date.now());
        else if (Date.now() - orphanSince.get(id) > ORPHAN_DIAL_MS) {
          orphanSince.delete(id);
          try { await dial(id); } catch (e) { log('orphan dial fail', id.slice(-4), e.message); }
        }
      }
      for (const id of [...pcs.keys()]) {
        if (!seen.has(id)) closePC(id);
        else if (!want.has(id) && id !== migrationFrom) closePC(id);
      }
      reconcileForwarding().catch(() => {});
    }
    roster.clear();
    for (const [k, v] of seen) roster.set(k, v);
    paintRoster();
    failStreak = 0;
    rejoinTries = 0;
    const role = meshMode
      ? 'mesh'
      : (!myParent ? 'root' : `depth via …${String(myParent).slice(-4)}`);

    if (routeState === 'switching' && prepareCandidate && myParent === prepareCandidate) {
      log('switch confirmed by coordinator');
    }
    const linkNote = meshMode ? 'direct to all' : `${myChildren.length} children`;
    setStatus(`live: ${seen.size + 1} in ${roomLabel()} · ${role} · ${linkNote} · route ${routeState}`, true);
    if (hadSignals) {
      schedulePoll(300);
    }
  } catch (e) {
    failStreak++;
    const gone = /Re-join|Not in room/i.test(e.message);
    if (gone && joined && rejoinTries < 5 && !rejoining) {

      rejoining = true;
      rejoinTries++;
      joinRejoinCount++;
      setStatus(`connection lost — rejoining (${rejoinTries}/5)…`, false);
      log('rejoin attempt', rejoinTries);
      setTimeout(rejoinPeer, 2000 * rejoinTries);
    } else if (!gone) {
      setStatus('signal error: ' + e.message + (failStreak > 3 ? ' (retrying…)' : ''), false);
      schedulePoll(3000);
    }
  }
}


async function rejoinPeer() {
  if (!joined) { rejoining = false; return; }
  for (const id of [...pcs.keys()]) closePC(id);
  fwdSenders.clear();


  win.clear();
  for (const k of [...statPrev.keys()]) statPrev.delete(k);
  orphanSince.clear();
  const username = document.querySelector('#drop-name')?.textContent || 'Member';
  const prevPeerId = peerId;
  try {
    const j = await api(`/api/beta/voice/${ROOM}/join`, {
      method: 'POST',
      body: JSON.stringify({
        username,
        prevPeerId,
        isMobile: isMobileDevice(),
        guildId: roomGuildId,
        channelId: roomChannelId,
      }),
    });
    peerId = j.peerId;
    try { sessionStorage.setItem('vc_prev_peer', peerId); } catch {}
    since = 0;
    meshMode = false;
    failStreak = 0;
    rejoinTries = 0;
    roster.clear();
    for (const p of j.peers || []) {
      if (p.peerId !== peerId) roster.set(p.peerId, p.username);
    }
    paintRoster();
    setStatus(`rejoined: ${roster.size + 1} in ${roomLabel()}`, true);
    log('rejoined as', peerId.slice(-6));
    openSignalStream();
    schedulePoll(0);
    rejoining = false;
  } catch (e) {
    if (rejoinTries < 5) setTimeout(rejoinPeer, 2000 * ++rejoinTries);
    else {
      rejoining = false;
      setStatus('rejoin failed — Leave and Join again.', false);
    }
  }
}

async function collectMetrics() {
  const tbl = $('vc-metrics');
  if (!tbl || !joined) return;
  const rows = [];
  let aggUp = 0, aggDown = 0;
  const links = mesh?.active ? mesh.getConnectionMap() : pcs;
  for (const [id, pc] of links) {
    try {
      const stats = await pc.getStats();





      const candType = new Map();
      stats.forEach((r) => {
        if ((r.type === 'local-candidate' || r.type === 'remote-candidate') && r.id && r.candidateType) {
          candType.set(r.id, r.candidateType);
        }
      });
      let pairType = '-';
      let rtt = '-';
      let jitter = '-';
      let loss = 0;
      let lossTot = 0;
      let conceal = null;
      let speaking = false;
      let upKbps = '-';
      let downKbps = '-';






      let inLost = 0, inRecv = 0, inBytes = 0, inConcealed = 0, inTotalSamples = 0;
      let outBytes = 0, outRecords = 0;
      let jitMax = null;
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && (r.nominated || r.selected)) {
          if (r.currentRoundTripTime != null) rtt = Math.round(r.currentRoundTripTime * 1000) + ' ms';


          const lt = candType.get(r.localCandidateId);
          const rt = candType.get(r.remoteCandidateId);
          if (lt === 'relay' || rt === 'relay') pairType = 'relay';
          else pairType = lt || rt || '-';
        }
        if (r.type === 'inbound-rtp' && r.kind === 'audio') {
          if (r.jitter != null && (jitMax == null || r.jitter > jitMax)) jitMax = r.jitter;
          inLost += r.packetsLost || 0;
          inRecv += r.packetsReceived || 0;
          inBytes += r.bytesReceived || 0;
          inConcealed += r.concealedSamples || 0;
          inTotalSamples += r.totalSamplesReceived || 0;
          if (r.audioLevel != null && r.audioLevel > 0.02) speaking = true;
        }
        if (r.type === 'outbound-rtp' && r.kind === 'audio') {
          outBytes += r.bytesSent || 0;
          outRecords++;
        }
      });
      if (jitMax != null) jitter = (jitMax * 1000).toFixed(1) + ' ms';
      lossTot = inLost;






      {
        const prevL = statPrev.get(id + ':l');
        const tot = inLost + inRecv;
        if (prevL && tot >= prevL.tot && tot > prevL.tot) {
          const dTot = tot - prevL.tot;
          loss = dTot > 0 ? Math.min(100, ((inLost - prevL.lost) / dTot) * 100) : 0;
        } else {
          loss = 0;
        }
        statPrev.set(id + ':l', { tot, lost: inLost });
      }
      if (inTotalSamples) conceal = Math.min(100, (inConcealed / inTotalSamples) * 100);
      {
        const k = id + ':in';
        const prev = statPrev.get(k);
        if (prev && inBytes >= prev.bytes) {
          const dt = (Date.now() - prev.ts) / 1000;


          if (dt > 0) downKbps = ((inBytes - prev.bytes) * 8 / 1000 / dt).toFixed(1);
        }
        statPrev.set(k, { bytes: inBytes, ts: Date.now() });
      }
      if (outRecords) {
        const k = id + ':out';
        const prev = statPrev.get(k);
        if (prev && outBytes >= prev.bytes) {
          const dt = (Date.now() - prev.ts) / 1000;
          if (dt > 0) upKbps = ((outBytes - prev.bytes) * 8 / 1000 / dt).toFixed(1);
        }
        statPrev.set(k, { bytes: outBytes, ts: Date.now() });
      }

      if (rtt !== '-') pushWin(id, 'rtt', parseFloat(rtt));
      pushWin(id, 'loss', loss);
      if (jitter !== '-') pushWin(id, 'jit', parseFloat(jitter));
      if (upKbps !== '-') pushWin(id, 'up', parseFloat(upKbps));
      if (downKbps !== '-') pushWin(id, 'down', parseFloat(downKbps));
      const w = win.get(id);
      const aRtt = w ? avg(w.rtt) : 0;
      const aLoss = w ? avg(w.loss) : 0;
      const q = aLoss > 5 || aRtt > 400 ? 'down' : (aLoss > 2 || aRtt > 200 ? 'weak' : 'good');
      const li = document.querySelector(`#vc-peers li[data-p="${id}"] .tag`);
      if (li) li.textContent = q + (speaking ? ' 🔊' : '');
      const lossCell = conceal == null ? `${loss.toFixed(1)}% (${lossTot})` : `${loss.toFixed(1)}% (${lossTot}, plc ${conceal.toFixed(1)}%)`;
      const fwd = fwdSenders.has(id) ? 'fwd→' : '';
      if (upKbps !== '-') aggUp += parseFloat(upKbps) || 0;
      if (downKbps !== '-') aggDown += parseFloat(downKbps) || 0;
      rows.push(`<tr><td>${((roster.get(id) || id).slice(0, 14))} ${fwd}<span class="ct" title="link type">${pairType}</span></td><td>${rtt}</td><td>${jitter}</td><td>${lossCell}</td><td>${upKbps}</td><td>${downKbps}</td></tr>`);
    } catch {}
  }
  tbl.querySelector('tbody').innerHTML = rows.join('') || '<tr><td colspan="6">no peers yet</td></tr>';
  myUpKbps = Math.round(aggUp);
  myDownKbps = Math.round(aggDown);

  if (++metricTick % 3 === 0 && joined && peerId) {
    let rttMs = 0;
    let loss = 0;
    let jitterMs = 0;
    let n = 0;






    for (const [wid, w] of win) {
      if (!links.has(wid)) continue;
      if (!w.rtt.length) continue;
      rttMs = Math.max(rttMs, avg(w.rtt));
      loss = Math.max(loss, avg(w.loss));
      jitterMs = Math.max(jitterMs, avg(w.jit));
      n++;
    }
    let fwdStreams = 0;
    for (const m of autoFwd.values()) fwdStreams += m.size;




    api(`/api/beta/voice/${ROOM}/metrics`, {
      method: 'POST',
      body: JSON.stringify({
        peerId,
        stats: {
          rttMs: Math.round(rttMs), loss: Math.round(loss * 10) / 10,
          jitterMs: Math.round(jitterMs),


          upKbps: myUpKbps, downKbps: myDownKbps,
          children: myChildren.length, fwdStreams, rejoins: joinRejoinCount,
          isMobile: isMobileDevice(),
        },
      }),
    }).catch(() => {});
  }
  evaluateRoute();
}



async function pollTree() {
  if (!joined || !peerId) return;
  try {
    const j = await api(`/api/beta/voice/${ROOM}/tree?peerId=${encodeURIComponent(peerId)}`);
    const prop = j.proposals?.[peerId] || null;
    const changed = JSON.stringify(prop) !== JSON.stringify(lastProposal);
    lastProposal = prop;
    if (changed) {
      if (prop?.suggestedParent) {
        log('coordinator suggests parent …' + String(prop.suggestedParent).slice(-4), `(route: ${routeState})`);
      } else if (prop && !prop.suggestedParent) {
        log('coordinator flags current parent:', prop.reason, `(route: ${routeState})`);
      }
    }
  } catch {}
}


function evaluateRoute() {
  if (!joined || !myParent) return;
  if (routeState === 'preparing' || routeState === 'switching') return;
  if (Date.now() < cooldownUntil) return;
  const w = win.get(myParent);
  const bad = w && w.rtt.length >= 2 && (avg(w.loss) > 5 || avg(w.rtt) > 400);
  if (bad) {
    degradeStreak++;
    proposalStreak = 0;
    if (degradeStreak === DEGRADE_TICKS) {
      routeState = 'degraded';
      log('route degraded: parent …' + myParent.slice(-4), '(sustained)');
    }
    if (routeState === 'degraded' && lastProposal?.suggestedParent && roster.has(lastProposal.suggestedParent)) {
      startPrepare(lastProposal.suggestedParent, 'degraded');
    }
  } else {
    if (routeState === 'degraded') log('route recovered (transient) — staying put');
    degradeStreak = 0;
    if (routeState === 'degraded') routeState = 'healthy';



    if (routeState === 'healthy' && lastProposal?.suggestedParent && lastProposal.reason === 'better-score' && roster.has(lastProposal.suggestedParent)) {
      proposalStreak++;
      if (proposalStreak >= 2) {
        proposalStreak = 0;
        log('proactive optimization: migrating to better parent …' + String(lastProposal.suggestedParent).slice(-4));
        startPrepare(lastProposal.suggestedParent, 'optimization');
      }
    } else {
      proposalStreak = 0;
    }
  }
}



async function startPrepare(candidate, why) {
  if (routeState === 'preparing' || routeState === 'switching') return;
  routeState = 'preparing';
  prepareCandidate = candidate;
  log(`route preparing → …${candidate.slice(-4)} (${why})`);
  try {
    await dial(candidate);

    for (let i = 0; i < 12; i++) {
      const ch = ctrls.get(candidate);
      if (ch && ch.readyState === 'open') break;
      await new Promise((r) => setTimeout(r, 500));
      if (!joined || routeState !== 'preparing') return;
    }
    if (routeState !== 'preparing') return;
    await doSwitch(candidate);
  } catch (e) {
    log('prepare failed:', e.message, '— staying on current parent');
    routeState = 'healthy';
    degradeStreak = 0;
  }
}

async function doSwitch(candidate) {
  routeState = 'switching';
  const old = myParent;
  try {
    await api(`/api/beta/voice/${ROOM}/parent`, {
      method: 'POST',
      body: JSON.stringify({ peerId, requestedParent: candidate }),
    });
  } catch (e) {
    log('switch rejected:', e.message, '— staying put');
    routeState = 'healthy';
    degradeStreak = 0;
    return;
  }


  migrationFrom = old;
  log(`route switching → …${candidate.slice(-4)} (overlap ${OVERLAP_MS / 1000}s)`);
  setTimeout(() => {
    if (migrationFrom === old) {
      if (pcs.has(old)) closePC(old);
      migrationFrom = null;
    }
    routeState = 'cooldown';
    cooldownUntil = Date.now() + COOLDOWN_MS;
    degradeStreak = 0;
    log('route migrated — cooldown 30s');
    setTimeout(() => {
      if (routeState === 'cooldown') routeState = 'healthy';
    }, COOLDOWN_MS);
  }, OVERLAP_MS);
}



async function emergencyMigrate(why) {
  routeState = 'failed';
  degradeStreak = 0;
  proposalStreak = 0;
  const failedParent = myParent;
  let cand = lastProposal?.suggestedParent && roster.has(lastProposal.suggestedParent) && lastProposal.suggestedParent !== failedParent
    ? lastProposal.suggestedParent
    : null;
  if (!cand) {

    let bestRtt = Infinity;
    for (const [id, w] of win) {
      if (!roster.has(id) || !w.rtt.length || id === failedParent) continue;
      const a = avg(w.rtt);
      if (a < bestRtt) { bestRtt = a; cand = id; }
    }
  }
  if (!cand) {

    for (const id of roster.keys()) {
      if (id !== peerId && id !== failedParent) {
        cand = id;
        break;
      }
    }
  }
  if (!cand) {
    log('emergency (' + why + '): no candidate — asking coordinator to reassign tree');
    try {
      await api(`/api/beta/voice/${ROOM}/parent`, {
        method: 'POST',
        body: JSON.stringify({ peerId, requestedParent: null }),
      });
    } catch {}
    routeState = 'healthy';
    return;
  }
  log('emergency (' + why + ') → …' + cand.slice(-4));
  try { await dial(cand); } catch {}
  try {
    await api(`/api/beta/voice/${ROOM}/parent`, {
      method: 'POST',
      body: JSON.stringify({ peerId, requestedParent: cand }),
    });
  } catch {}
  routeState = 'healthy';
}



async function startForward(fromId, toId) {
  const src = remotes.get(fromId);
  if (!src) throw new Error('No audio from source yet.');
  const track = src.stream.getAudioTracks()[0];
  if (!track) throw new Error('Source has no audio track.');
  const pc = await ensurePC(toId);
  stopForward(toId, true);
  const sender = pc.addTrack(track, src.stream);
  fwdSenders.set(toId, sender);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await api(`/api/beta/voice/${ROOM}/signal`, {
    method: 'POST',
    body: JSON.stringify({ peerId, to: toId, type: 'offer', payload: pc.localDescription }),
  });
  log('forwarding', fromId.slice(-4), '->', toId.slice(-4));
}

function stopForward(toId, silent = false) {
  const sender = fwdSenders.get(toId);
  if (!sender) return;
  try {
    const pc = pcs.get(toId);
    if (pc) {
      pc.removeTrack(sender);
      pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => {
        api(`/api/beta/voice/${ROOM}/signal`, {
          method: 'POST',
          body: JSON.stringify({ peerId, to: toId, type: 'offer', payload: pc.localDescription }),
        }).catch(() => {});
      }).catch(() => {});
    }
  } catch {}
  fwdSenders.delete(toId);
  if (!silent) log('forward stopped for', toId.slice(-4));
}

async function join() {
  if (joined || !SITE) return;
  try {
    await ensureIce();
    const audioConstraints = isMobileDevice()
      ? { channelCount: 1, sampleRate: 48000, echoCancellation: true, noiseSuppression: false, autoGainControl: true }
      : { channelCount: 1, sampleRate: 48000, echoCancellation: true, noiseSuppression: true, autoGainControl: true };

    if (selectedInputDeviceId) {
      audioConstraints.deviceId = { exact: selectedInputDeviceId };
    }

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });
    } catch (gErr) {
      if (gErr?.name === 'NotAllowedError' || gErr?.name === 'PermissionDeniedError' || gErr?.name === 'SecurityError') {
        throw gErr;
      }
      try {
        if (selectedInputDeviceId) {
          log('gUM with deviceId failed (' + (gErr?.name || gErr?.message) + '), retrying without deviceId');
          delete audioConstraints.deviceId;
          localStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
        } else {
          throw gErr;
        }
      } catch (retryErr) {
        log('gUM complex constraints failed (' + (retryErr?.name || retryErr?.message) + '), retrying simple audio:true');
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
    }
  } catch (e) {

    const name = e?.name || 'Error';
    const msg = e?.message || '';
    log('getUserMedia', name, msg);
    const hint = $('vc-mic-hint');
    const plat = getPlatform();
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      setStatus('No microphone found — plug one in, then Join again.', false);
      if (hint) hint.hidden = true;
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      setStatus('Mic is busy (another app holds it) — close it, then Join.', false);
      if (hint) hint.hidden = true;
    } else if (name === 'NotAllowedError' && plat === 'pc' && !window.__vcMicHeal) {

      window.__vcMicHeal = true;
      setStatus('Mic blocked — requesting permission…', false);
      log('gUM denied; auto mic-enable via bridge');
      try { window.chrome.webview.postMessage(JSON.stringify({ cmd: 'mic-enable' })); } catch {}
      clearTimeout(window.__vcHealTimer);
      window.__vcHealTimer = setTimeout(() => {
        if (window.__vcHealReplied) return;
        const hint2 = $('vc-mic-hint');
        if (hint2) {
          hint2.innerHTML = `<b>Microphone is blocked.</b>
            <span>One click enables it in-app, then Join again:</span>
            <button id="vc-mic-enable">Enable microphone</button>
            <button id="vc-mic-fix">Open mic settings</button>`;
          wireMicHintButtons();
          hint2.hidden = false;
          focusMicHint(hint2);
        }
        setStatus('Mic blocked — one switch in Windows, then Join again.', false);
        log('diag: exe=' + (window.__vcVersion || '?') + ' bridge=' + !!window.__vcNative
          + ' micOs reply=none (exe predates mic-enable)');
        navigator.permissions?.query?.({ name: 'microphone' })
          .then((p) => log('diag: permission state = ' + p.state)).catch(() => {});
      }, 2500);
    } else if (name === 'NotAllowedError' && plat === 'pc'
        && window.__vcJustEnabled && Date.now() - window.__vcJustEnabled < 15000) {


      window.__vcJustEnabled = 0;
      setStatus('Mic granted — tray Exit + relaunch once, then Join.', false);
      log('grant landed; restart once so Chromium reloads the permission');
    } else if (name === 'NotAllowedError' && plat === 'mobile') {
      setStatus('Mic permission needed — allow microphone in app settings, then tap Join.', false);
      if (hint) {
        hint.innerHTML = '<b>Microphone permission needed.</b><span>Please allow microphone access in device App Settings for MoonStomper Chat, then tap Join again.</span>';
        hint.hidden = false;
        focusMicHint(hint);
      }
    } else if (name === 'NotAllowedError' && plat === 'mobile-web') {
      setStatus('Mic blocked — tap the lock/site icon in browser bar to allow, then tap Join.', false);
      if (hint) {
        hint.innerHTML = '<b>Microphone is blocked.</b><span>Tap the lock or site settings icon in your mobile browser address bar to allow microphone access, then tap Join again.</span>';
        hint.hidden = false;
        focusMicHint(hint);
      }
    } else if (name === 'NotAllowedError' && plat === 'web') {
      setStatus('Mic permission blocked — allow microphone in browser address bar, then click Join.', false);
      if (hint) {
        hint.innerHTML = '<b>Microphone is blocked.</b><span>Click the camera/microphone or lock icon in your browser URL bar to allow microphone access, then click Join again.</span>';
        hint.hidden = false;
        focusMicHint(hint);
      }
    } else {

      setStatus('Mic blocked — allow microphone access, then Join again.', false);
      if (hint) { hint.hidden = false; focusMicHint(hint); }
    }
    return;
  }
  ensureCtx();
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  if (!isMobileDevice() && selectedOutputDeviceId && audioCtx && typeof audioCtx.setSinkId === 'function') {
    audioCtx.setSinkId(selectedOutputDeviceId).catch(() => {});
  }
  if (isMobileDevice() && typeof window !== 'undefined' && window.MoonStomperAudio?.setAudioRoute) {
    const route = (() => {
      try { return localStorage.getItem('moonstomper_mobile_audio_route') || 'speaker'; } catch { return 'speaker'; }
    })();
    window.MoonStomperAudio.setAudioRoute(route);
  }
  refreshAudioDevices();
  startVad(localStream);
  startMicMonitor(localStream);
  const username = document.querySelector('#drop-name')?.textContent || 'Member';
  const prevPeerId = (() => {
    try { return sessionStorage.getItem('vc_prev_peer') || ''; } catch { return ''; }
  })();
  try {
    const j = await api(`/api/beta/voice/${ROOM}/join`, {
      method: 'POST',
      body: JSON.stringify({
        username,
        prevPeerId,
        isMobile: isMobileDevice(),
        guildId: roomGuildId,
        channelId: roomChannelId,
      }),
    });
    peerId = j.peerId;
    try { sessionStorage.setItem('vc_prev_peer', peerId); } catch {}
    since = 0;
    joined = true;
    restoreMutePrefs();
    try { $('vc-mic-hint').hidden = true; } catch {}
    try { pinnedSite = localStorage.getItem('moonstomper_beta_site') || SITE; } catch { pinnedSite = SITE; }
    try { localStorage.setItem(AUTOREJOIN_KEY, JSON.stringify({ t: Date.now() })); } catch {}
    roster.clear();
    for (const p of j.peers || []) {
      if (p.peerId !== peerId) roster.set(p.peerId, p.username);
    }
    previousRosterIds = new Set(roster.keys());


    {
      const origin = String(SITE || (typeof location !== 'undefined' ? location.origin : ''));
      const wsUrl = origin.replace(/^http/i, 'ws').replace(/\/$/, '') + '/beta/voice/signal';
      let masterVolume = 1;
      try {
        const mv = localStorage.getItem('moonstomper_output_volume');
        if (mv !== null) masterVolume = parseInt(mv, 10) / 100;
      } catch {}
      mesh = new MeshVoiceManager({
        localPeerId: peerId,
        roomId: ROOM,
        localStream,
        audioContext: audioCtx,
        iceServers,
        socketUrl: wsUrl,
        audioContainer: $('vc-peers'),
        createPeerElement: (id) => document.querySelector(`#vc-peers li[data-p="${id}"]`),
        useWebAudio: !isMobileDevice(),
        masterVolume,
        signalFallback: (msg) => api(`/api/beta/voice/${ROOM}/signal`, {
          method: 'POST',
          body: JSON.stringify({
            peerId,
            to: msg.to,
            type: msg.description?.type || 'candidate',
            payload: msg.description || msg.candidate,
          }),
        }),
        onPeerElement: (id, li) => { if (!li.querySelector('.vc-vol-wrap')) labelLi(li, id); },
        onPeers: (peers) => {
          roster.clear();
          for (const p of peers) if (p.peerId !== peerId) roster.set(p.peerId, p.username || 'Member');
          paintRoster();
        },
        onPeerLeft: (id) => {
          remotes.delete(id);
          for (const [k, t] of [...tracks]) if (t.srcNeighbor === id) tracks.delete(k);
          disconnectPeerFromBridgeUplink(id);
          paintRoster();
        },
        onRemoteTrack: (id, stream, track) => {
          remotes.set(id, { stream, track, srcNeighbor: id, hop: 1 });
          tracks.set(`${id}:${track.id}`, { origin: id, hop: 1, stream, track, srcNeighbor: id });
          connectPeerToBridgeUplink(id, track);
          paintRoster();
        },
        onStatus: (s, d) => log('mesh', s, d || ''),
        onError: (e) => log('mesh error', e?.message || String(e)),
      });
      mesh.connect()
        .then(() => mesh?.joinRoom({ peerId, username, guildId: roomGuildId, channelId: roomChannelId }))
        .catch((e) => log('mesh signaling unavailable — REST fallback', e?.message || String(e)));
    }
    playVoipSound('connect');
    paintRoster();
    syncOverlayState();
    if (isMobileDevice() && typeof window !== 'undefined' && window.MoonStomperOverlay?.showFloatingOverlay) {
      try { window.MoonStomperOverlay.showFloatingOverlay(true); } catch {}
    }
    try {
      window.__moonstomperNotify?.({
        category: 'voice',
        subType: 'vc_join',
        title: 'Voice Connected',
        message: `Connected to ${roomLabel()} with ${roster.size} other member(s)`,
        priority: 'low'
      });
    } catch {}
    setStatus(`live: ${roster.size + 1} in ${roomLabel()}`, true);
    log('joined ' + roomLabel() + ' as', peerId.slice(-6));
    openSignalStream();
    schedulePoll(0);
    metricsTimer = setInterval(collectMetrics, METRICS_MS);
    treeTimer = setInterval(pollTree, 10000);
    setTimeout(bridgeConnect, 700);
    $('vc-join').disabled = true;
    $('vc-leave').disabled = false;
  } catch (e) {
    setStatus('join failed: ' + e.message, false);
    stopVad();
    stopMicMonitor();
    try { localStream?.getTracks().forEach((t) => t.stop()); } catch {}
    localStream = null;
  }
}

async function leave() {
  if (joined) {
    playVoipSound('disconnect');
  }
  joined = false;
  rejoining = false;


  try { mesh?.destroy(); } catch {}
  mesh = null;
  try { localStorage.removeItem(AUTOREJOIN_KEY); } catch {}
  previousRosterIds = null;


  meshMode = false;
  myParent = null;
  myChildren = [];
  if (isMobileDevice() && typeof window !== 'undefined' && window.MoonStomperOverlay?.showFloatingOverlay) {
    try { window.MoonStomperOverlay.showFloatingOverlay(false); } catch {}
  }
  if (isMobileDevice() && typeof window !== 'undefined' && window.MoonStomperAudio?.resetAudio) {
    try { window.MoonStomperAudio.resetAudio(); } catch {}
  }
  bridgeShutdown();
  closeSignalStream();
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  clearInterval(metricsTimer);
  clearInterval(treeTimer);
  metricsTimer = treeTimer = null;
  try { sessionStorage.removeItem('vc_prev_peer'); } catch {}
  try {
    if (peerId) {
      await api(`/api/beta/voice/${ROOM}/leave`, {
        method: 'POST',
        body: JSON.stringify({ peerId }),
      });
    }
  } catch {}
  for (const id of [...pcs.keys()]) closePC(id);
  fwdSenders.clear();



  win.clear();
  orphanSince.clear();
  for (const k of [...statPrev.keys()]) statPrev.delete(k);
  stopVad();
  stopMicMonitor();
  pendingCandidates.clear();
  routeState = 'healthy';
  degradeStreak = 0;
  proposalStreak = 0;
  parentIceFailCount = 0;
  cooldownUntil = 0;
  migrationFrom = null;
  lastProposal = null;
  prepareCandidate = null;
  try { localStream?.getTracks().forEach((t) => t.stop()); } catch {}
  localStream = null;
  peerId = '';
  roster.clear();
  paintRoster();
  syncOverlayState();
  try {
    window.__moonstomperNotify?.({
      category: 'voice',
      subType: 'vc_leave',
      title: 'Voice Disconnected',
      message: `Disconnected from ${roomLabel()}`,
      priority: 'low'
    });
  } catch {}
  setStatus(`left ${roomLabel()}.`, false);
  log('left');
  $('vc-join').disabled = false;
  $('vc-leave').disabled = true;
}






const BRIDGE_ORIGIN = 'discord';
let bws = null;
let bAnchor = false;
let bRetryTimer = null;
let bEncoder = null;
let bDecoder = null;
let bDecErrs = 0;
let bDecCount = 0;
let bWorkletReady = null;
let bTap = null;
let bTapMicSrc = null;
let bPlayNode = null;
let bDiscordGain = null;
let bDiscordDest = null;
let bSampleCount = 0;
let bDrops = 0;
let bDiscordRegistered = false;

function canAnchorBridge() {
  return typeof AudioEncoder !== 'undefined' &&
         typeof AudioDecoder !== 'undefined' &&
         typeof EncodedAudioChunk !== 'undefined';
}

function ensureBridgeWorklet() {
  if (bWorkletReady) return bWorkletReady;
  const code = `
    class MoonBridgeTap extends AudioWorkletProcessor {
      constructor() { super(); this.acc = new Float32Array(960); this.n = 0; }
      process(inputs) {
        const input = inputs[0];
        if (!input || input.length === 0 || !input[0]) return true;
        const len = input[0].length;
        const chs = input.length;
        for (let i = 0; i < len; i++) {
          let s = 0;
          for (let c = 0; c < chs; c++) s += input[c][i];
          this.acc[this.n++] = s / chs;
          if (this.n === 960) {
            let sum = 0;
            for (let k = 0; k < 960; k++) sum += this.acc[k] * this.acc[k];
            const rms = Math.sqrt(sum / 960);
            const copy = this.acc.slice(0);
            this.port.postMessage([rms, copy], [copy.buffer]);
            this.n = 0;
          }
        }
        return true;
      }
    }
    registerProcessor('moon-bridge-tap', MoonBridgeTap);

    // MUST stay byte-identical in behaviour to MoonBridgePlay in
    // bridge-worklet.js (the static file is the primary path; this blob is the
    // NotSupportedError fallback). Drift correction + per-channel starvation
    // PLC — see the long comment on the static class.
    class MoonBridgePlay extends AudioWorkletProcessor {
      constructor() {
        super();
        this.cap = 48000;   // 1.0s ceiling at 48kHz — hard bound
        this.target = 9600; // 200ms of playout buffer (drift target)
        this.buf = [new Float32Array(this.cap), new Float32Array(this.cap)];
        this.rp = [0, 0]; this.wp = [0, 0]; this.av = [0, 0]; this.last = [0, 0];
        this.port.onmessage = (ev) => {
          this.push(ev.data[0], 0);
          this.push(ev.data[1] || ev.data[0], 1);
        };
      }
      push(data, c) {
        const b = this.buf[c];
        if (!data || !data.length) return;
        for (let i = 0; i < data.length; i++) {
          if (this.av[c] >= this.cap) break;   // absolute memory bound
          b[this.wp[c]] = data[i];
          this.wp[c] = (this.wp[c] + 1) % this.cap;
          this.av[c]++;
        }
        // Pull-down drift correction: drop the OLDEST samples whenever the
        // backlog exceeds the target. Dropping one sample per overflowed
        // sample (the old behaviour) let a single burst pin playback at the
        // 1s ceiling for the rest of the call, because producer and consumer
        // nominally match at 48kHz and nothing ever drained the excess.
        if (this.av[c] > this.target) {
          const excess = this.av[c] - this.target;
          this.rp[c] = (this.rp[c] + excess) % this.cap;
          this.av[c] = this.target;
        }
      }
      process(inputs, outputs) {
        const out = outputs[0];
        if (!out || !out[0]) return true;
        const L = out[0];
        const R = out[1] || out[0];
        for (let i = 0; i < L.length; i++) {
          // Per-channel: a starved channel repeats its last sample instead of
          // the old "av[0] > 0 && av[1] > 0" gate, which silenced BOTH channels
          // for a whole 128-sample quantum whenever either one ran dry.
          if (this.av[0] > 0) {
            L[i] = this.buf[0][this.rp[0]];
            this.last[0] = L[i];
            this.rp[0] = (this.rp[0] + 1) % this.cap;
            this.av[0]--;
          } else { L[i] = this.last[0]; }
          if (this.av[1] > 0) {
            R[i] = this.buf[1][this.rp[1]];
            this.last[1] = R[i];
            this.rp[1] = (this.rp[1] + 1) % this.cap;
            this.av[1]--;
          } else { R[i] = this.last[1]; }
        }
        return true;
      }
    }
    registerProcessor('moon-bridge-play', MoonBridgePlay);
  `;
  const staticUrl = new URL('./bridge-worklet.js', import.meta.url).href;
  bWorkletReady = (async () => {
    if (!ensureCtx()) throw new Error('no AudioContext');
    try {
      await audioCtx.audioWorklet.addModule(staticUrl);
      return;
    } catch (e1) {
      if (e1?.name === 'NotSupportedError' || String(e1?.message || '').includes('already')) return;
      const blobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      try {
        await audioCtx.audioWorklet.addModule(blobUrl);
      } catch (e2) {
        if (e2?.name === 'NotSupportedError' || String(e2?.message || '').includes('already')) return;
        throw e2;
      } finally {
        try { URL.revokeObjectURL(blobUrl); } catch {}
      }
    }
  })().catch((err) => {
    bWorkletReady = null;
    throw err;
  });
  return bWorkletReady;
}

function bridgeFeed(payload) {
  const rms = payload[0];
  const f32 = payload[1];
  if (!f32) return;
  const frames = f32.length;
  const tsUs = Math.round((bSampleCount / 48));
  bSampleCount += frames;
  if (rms < 0.004) return;
  if (!bEncoder || bEncoder.state === 'closed') return;
  if (!bws || bws.readyState !== 1 || !bAnchor) return;
  let ad = null;
  try {
    ad = new AudioData({
      format: 'f32-planar',
      sampleRate: 48000,
      numberOfFrames: frames,
      numberOfChannels: 1,
      timestamp: tsUs,
      data: f32,
    });
    bEncoder.encode(ad);
  } catch (e) {
    bridgeLog('encode err: ' + e.message);
  } finally {
    try { ad?.close(); } catch {}
  }
}

let bAppMix = null;





const bPeerUplinkSources = new Map();

function connectPeerToBridgeUplink(origin, track) {
  if (!bAnchor || !bAppMix || !audioCtx || !track || origin === BRIDGE_ORIGIN || origin === peerId) return;
  const existing = bPeerUplinkSources.get(origin);
  if (existing) {
    if (existing.trackId === track.id) return;
    try { existing.src.disconnect(); } catch {}
    bPeerUplinkSources.delete(origin);
  }
  try {
    const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
    src.connect(bAppMix);
    bPeerUplinkSources.set(origin, { src, trackId: track.id });
  } catch {}
}

function disconnectPeerFromBridgeUplink(origin) {
  const entry = bPeerUplinkSources.get(origin);
  if (entry) {
    try { entry.src.disconnect(); } catch {}
    bPeerUplinkSources.delete(origin);
  }
}

function bridgeStartCapture() {
  if (!joined || !canAnchorBridge()) return;
  ensureBridgeWorklet().then(() => {
    if (!bAnchor || bTap || !joined || !audioCtx) return;
    try {
      bTap = new AudioWorkletNode(audioCtx, 'moon-bridge-tap', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
        outputChannelCount: [1],
      });
      bTap.port.onmessage = (ev) => bridgeFeed(ev.data);




      bAppMix = audioCtx.createGain();
      bAppMix.connect(bTap);

      if (localStream) {
        bTapMicSrc = audioCtx.createMediaStreamSource(localStream);
        bTapMicSrc.connect(bAppMix);
      }


      for (const [origin, r] of remotes) {
        if (origin !== BRIDGE_ORIGIN && origin !== peerId && r?.track) {
          connectPeerToBridgeUplink(origin, r.track);
        }
      }

      bSampleCount = 0;
      bEncoder = new AudioEncoder({
        output: (chunk) => {
          if (!bws || bws.readyState !== 1 || !bAnchor) return;









          if (bws.bufferedAmount > 256 * 1024) {
            bDrops = (bDrops || 0) + 1;
            return;
          }
          try {
            const buf = new ArrayBuffer(chunk.byteLength);
            chunk.copyTo(new Uint8Array(buf));
            bws.send(buf);
          } catch {}
        },
        error: (e) => {
          bridgeLog('encoder: ' + e.message);
          try { bEncoder?.close(); } catch {}
          bEncoder = null;
        },
      });
      bEncoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 24000 });
      bridgeLog('capture on: app voices -> discord (echo-free)');
    } catch (e) {
      bridgeLog('capture fail: ' + e.message);
      bridgeStopCapture();
    }
  }).catch((e) => bridgeLog('worklet: ' + e.message));
}

function bridgeStopCapture() {
  for (const [, entry] of bPeerUplinkSources) {
    try { entry.src.disconnect(); } catch {}
  }
  bPeerUplinkSources.clear();
  if (bTap) {
    try { bTap.port.onmessage = null; bTap.disconnect(); } catch {}
    bTap = null;
  }
  if (bTapMicSrc) {
    try { bTapMicSrc.disconnect(); } catch {}
    bTapMicSrc = null;
  }
  if (bAppMix) {
    try { bAppMix.disconnect(); } catch {}
    bAppMix = null;
  }
  if (bEncoder) {
    try { bEncoder.close(); } catch {}
    bEncoder = null;
  }
}

function bridgeDecodeFrame(ab) {
  if (!bAnchor || !canAnchorBridge()) return;
  if (!bDecoder) {
    try {
      bDecoder = new AudioDecoder({
        output: (ad) => bridgePlayAudioData(ad),
        error: (e) => {
          bDecErrs++;
          bridgeLog('decoder: ' + e.message);
          try { bDecoder?.close(); } catch {}
          bDecoder = null;
        },
      });
      const head = new Uint8Array([
        0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64,
        1, 2, 0x38, 0x01, 0x80, 0xbb, 0x00, 0x00, 0x00, 0x00, 0,
      ]);
      bDecoder.configure({
        codec: 'opus',
        sampleRate: 48000,
        numberOfChannels: 2,
        description: head,
      });
    } catch (e) {
      bridgeLog('decoder init: ' + e.message);
      try { bDecoder?.close(); } catch {}
      bDecoder = null;
      if (bDecErrs++ > 3) return;
      try {
        bDecoder = new AudioDecoder({
          output: (ad) => bridgePlayAudioData(ad),
          error: (e2) => {
            bDecErrs++;
            try { bDecoder?.close(); } catch {}
            bDecoder = null;
          },
        });
        bDecoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 });
      } catch (e2) {
        bridgeLog('decoder unavailable: ' + e2.message);
        bDecoder = null;
        return;
      }
    }
  }
  if (!bDecoder) return;
  try {
    const ts = Math.round(bDecCount / 48);
    bDecCount += 960;
    bDecoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: ab }));
  } catch (e) {
    bridgeLog('decode: ' + e.message);
    try { bDecoder.close(); } catch {}
    bDecoder = null;
  }
}

function bridgeEnsurePlayGraph() {
  if (bDiscordRegistered) return;
  ensureBridgeWorklet().then(() => {
    if (bDiscordRegistered || !audioCtx || !bAnchor) return;
    try {
      bPlayNode = new AudioWorkletNode(audioCtx, 'moon-bridge-play', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        channelCountMode: 'explicit',
        outputChannelCount: [2],
      });
      bDiscordGain = audioCtx.createGain();
      bDiscordGain.gain.value = deafened ? 0 : getPeerVolume(BRIDGE_ORIGIN);
      bPlayNode.connect(bDiscordGain);

      bDiscordGain.connect(masterGain || audioCtx.destination);
      bDiscordDest = audioCtx.createMediaStreamDestination();
      bPlayNode.connect(bDiscordDest);
      const stream = bDiscordDest.stream;
      const track = stream.getAudioTracks()[0];
      remotes.set(BRIDGE_ORIGIN, { stream, track, srcNeighbor: null, hop: 1 });
      tracks.set('bridge:' + track.id, { origin: BRIDGE_ORIGIN, hop: 1, stream, track, srcNeighbor: null });
      document.querySelector('#vc-peers li[data-p="discord"] audio')?.remove();
      ensureOriginAudio(BRIDGE_ORIGIN, stream);
      bDiscordRegistered = true;
      reconcileForwarding().catch(() => {});
      bridgeLog('discord audio live');
    } catch (e) {
      bridgeLog('play graph fail: ' + e.message);
    }
  }).catch((e) => bridgeLog('worklet: ' + e.message));
}

function bridgePlayAudioData(ad) {
  try {
    const n = ad.numberOfFrames;
    const ch = ad.numberOfChannels;
    const isPlanar = (ad.format || '').includes('planar');
    const c0 = new Float32Array(n);
    let c1 = null;
    if (isPlanar) {
      ad.copyTo(c0, { planeIndex: 0, format: 'f32-planar' });
      if (ch > 1) {
        c1 = new Float32Array(n);
        ad.copyTo(c1, { planeIndex: 1, format: 'f32-planar' });
      }
    } else {
      const inter = new Float32Array(n * ch);
      ad.copyTo(inter, { planeIndex: 0, format: 'f32' });
      c1 = ch > 1 ? new Float32Array(n) : null;
      for (let i = 0; i < n; i++) {
        c0[i] = inter[i * ch];
        if (c1) c1[i] = inter[i * ch + 1];
      }
    }
    if (bPlayNode && bPlayNode.port) {
      const transfers = [c0.buffer];
      if (c1) transfers.push(c1.buffer);
      bPlayNode.port.postMessage([c0, c1], transfers);
    }


  } catch (e) {
    bridgeLog('play err: ' + e.message);
  } finally {
    try { ad.close(); } catch {}
  }
}

function bridgeDetachDiscord() {
  try { bDecoder?.close(); } catch {}
  bDecoder = null;
  if (bDiscordRegistered) {

    for (const [, per] of [...autoFwd]) {
      const s = per.get(BRIDGE_ORIGIN);
      if (!s) continue;
      per.delete(BRIDGE_ORIGIN);
    }
    for (const [n, pc] of [...pcs]) {
      const senders = pc.getSenders().filter((s) => s.track && s.track === bDiscordDest?.stream.getAudioTracks()[0]);
      for (const s of senders) {
        try {
          pc.removeTrack(s);
          renegotiate(n).catch(() => {});
        } catch {}
      }
    }
    remotes.delete(BRIDGE_ORIGIN);
    for (const [k, t] of [...tracks]) {
      if (t.origin === BRIDGE_ORIGIN) tracks.delete(k);
    }
    stopOrigin(BRIDGE_ORIGIN);
    document.querySelector('#vc-peers li[data-p="discord"]')?.remove();
    bDiscordRegistered = false;
  }
  try { bDiscordGain?.disconnect(); } catch {}
  try { bPlayNode?.disconnect(); } catch {}
  bPlayNode = null;
  bDiscordGain = null;
  bDiscordDest = null;
}

function scheduleBridgeRetry() {
  clearTimeout(bRetryTimer);
  if (!joined) return;
  bRetryTimer = setTimeout(bridgeConnect, 8000);
}

function bridgeConnect() {
  if (!joined || bws) return;
  let url;
  try {
    url = SITE.replace(/^http/, 'ws') + '/beta/voice/bridge';
  } catch {
    scheduleBridgeRetry();
    return;
  }
  try {
    bws = new WebSocket(url);
  } catch {
    bws = null;
    scheduleBridgeRetry();
    return;
  }
  bws.binaryType = 'arraybuffer';
  bws.onopen = () => {
    try { bws.send(JSON.stringify({ t: 'hello', canAnchor: canAnchorBridge() })); } catch {}
  };
  bws.onmessage = (ev) => {
    if (typeof ev.data === 'string') {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'role') {
        const now = !!m.anchor;
        if (now && !bAnchor) {
          bAnchor = true;
          bridgeLog('anchor: piping room <-> discord');
          bridgeEnsurePlayGraph();
          bridgeStartCapture();
        } else if (!now && bAnchor) {
          bAnchor = false;
          bridgeLog('standby');
          bridgeStopCapture();
          bridgeDetachDiscord();
        }
      } else if (m.t === 'bye') {
        bridgeLog('no session (' + (m.reason || '') + ') — retry in 8s');
        try { bws.close(); } catch {}
      }
      return;
    }
    bridgeDecodeFrame(ev.data);
  };
  bws.onclose = () => {
    bws = null;
    if (bAnchor) {
      bAnchor = false;
      bridgeStopCapture();
      bridgeDetachDiscord();
    }
    scheduleBridgeRetry();
  };
  bws.onerror = () => {};
}

function bridgeShutdown() {
  clearTimeout(bRetryTimer);
  bRetryTimer = null;
  bAnchor = false;
  try { bws?.close(); } catch {}
  bws = null;
  bridgeStopCapture();
  bridgeDetachDiscord();
}

function bridgeLog(...a) { log('bridge', ...a); }



function focusMicHint(hint) {
  try { hint?.querySelector('button')?.focus({ preventScroll: true }); } catch {}
}

function wireMicHintButtons() {  $('vc-mic-enable')?.addEventListener('click', () => {
    if (!window.__vcNative) {



      if (getPlatform() === 'pc') {
        setStatus('This needs app 0.1.8+: tray Exit, relaunch to update, then retry.', false);
        log('mic-enable: no native bridge — update the app first');
      } else {
        setStatus('One-click mic fix lives in the MoonStomper PC app — or allow the mic in your browser address bar, then Join again.', false);
        log('mic-enable: no native bridge on plain browser — pointed at browser permission');
      }
      return;
    }
    setStatus('Enabling microphone…', false);
    try { window.chrome?.webview?.postMessage(JSON.stringify({ cmd: 'mic-enable' })); } catch {}
    clearTimeout(window.__vcMicTimer);
    window.__vcMicTimer = setTimeout(() => {
      setStatus('This exe predates mic-enable — tray Exit, relaunch to update, then retry.', false);
      log('mic-enable: no reply from exe (pre-0.1.8)');
    }, 2000);
  });
  $('vc-mic-fix')?.addEventListener('click', () => {
    if (!window.__vcNative) {
      if (getPlatform() === 'pc') {
        setStatus('This button needs app 0.1.6+: tray Exit, relaunch to update, then retry.', false);
        log('mic-fix: no native bridge — update the app first');
      } else {
        setStatus('Open mic settings in the MoonStomper PC app — or use your browser site settings for this page, then Join again.', false);
        log('mic-fix: no native bridge on plain browser — pointed at browser settings');
      }
      return;
    }
    try { window.chrome?.webview?.postMessage('open-mic-settings'); } catch {}
  });
}

export function formatDeviceLabel(d, type, index) {
  let label = (d.label || '').trim();
  if (!label) {
    return type === 'input' ? ('Microphone ' + (index + 1)) : ('Speaker ' + (index + 1));
  }

  label = label.replace(/\s*\([0-9a-fA-F]{4}:[0-9a-fA-F]{4}\)/g, '').trim();
  if (d.deviceId === 'default') {
    if (!label.toLowerCase().startsWith('default')) {
      label = 'Default - ' + label;
    }
  } else if (d.deviceId === 'communications') {
    if (!label.toLowerCase().startsWith('communications')) {
      label = 'Communications - ' + label;
    }
  }
  return label;
}

export async function refreshAudioDevices(forceProbe = true) {

  try {
    const cached = localStorage.getItem('moonstomper_cached_audio_devices');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed.inputs && parsed.inputs.length > 0 && availableAudioInputs.length === 0) {
        availableAudioInputs = parsed.inputs;
      }
      if (parsed.outputs && parsed.outputs.length > 0 && availableAudioOutputs.length === 0) {
        availableAudioOutputs = parsed.outputs;
      }
      updateAudioDeviceDropdowns();
    }
  } catch {}

  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    updateAudioDeviceDropdowns();
    return;
  }

  try {
    let devices = await navigator.mediaDevices.enumerateDevices();
    let hasRealLabels = devices.some(d => (d.kind === 'audioinput' || d.kind === 'audiooutput') && d.label);



    if (!hasRealLabels && forceProbe && navigator.mediaDevices.getUserMedia) {
      try {
        const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        probeStream.getTracks().forEach(t => t.stop());
        devices = await navigator.mediaDevices.enumerateDevices();
      } catch (probeErr) {
        log('Audio device label probe:', probeErr?.message);
      }
    }

    availableAudioInputs = devices.filter(d => d.kind === 'audioinput');
    availableAudioOutputs = devices.filter(d => d.kind === 'audiooutput');


    try {
      const payload = {
        inputs: availableAudioInputs.map(d => ({ deviceId: d.deviceId, label: d.label, kind: d.kind })),
        outputs: availableAudioOutputs.map(d => ({ deviceId: d.deviceId, label: d.label, kind: d.kind }))
      };
      localStorage.setItem('moonstomper_cached_audio_devices', JSON.stringify(payload));
    } catch {}

    updateAudioDeviceDropdowns();
  } catch (err) {
    log('enumerateDevices error:', err?.message);
  }
}

export function updateAudioDeviceDropdowns() {
  const inSelects = document.querySelectorAll('#vc-input-device, #set-vc-input');
  const outSelects = document.querySelectorAll('#vc-output-device, #set-vc-output');
  const supportsSinkId = typeof HTMLMediaElement.prototype.setSinkId === 'function' || (audioCtx && typeof audioCtx.setSinkId === 'function');

  if (isMobileDevice()) {
    const hasNativeBridge = typeof window !== 'undefined' && !!window.MoonStomperAudio;
    const canRouteOutput = hasNativeBridge && typeof window.MoonStomperAudio.setAudioRoute === 'function';
    let isBt = false;
    let isWired = false;
    try {
      isBt = hasNativeBridge && !!window.MoonStomperAudio.isBluetoothConnected?.();
      isWired = hasNativeBridge && !!window.MoonStomperAudio.isWiredHeadsetConnected?.();
    } catch {}
    const hasHeadset = isBt || isWired || availableAudioInputs.some(d => /bluetooth|headset|wired|usb|external/i.test(d.label));

    inSelects.forEach(sel => {
      sel.innerHTML = '';
      const optBuiltin = document.createElement('option');
      optBuiltin.value = '';
      optBuiltin.textContent = '🎙️ Phone Microphone (Built-in)';
      sel.appendChild(optBuiltin);

      if (hasHeadset) {
        const optHeadset = document.createElement('option');
        const headDev = availableAudioInputs.find(d => /bluetooth|headset|wired|usb|external/i.test(d.label));
        optHeadset.value = headDev ? headDev.deviceId : 'headset';
        optHeadset.textContent = isBt ? '🎧 Bluetooth Headset Microphone' : '🎧 Headset Microphone';
        if (selectedInputDeviceId === optHeadset.value || selectedInputDeviceId === 'headset') {
          optHeadset.selected = true;
        }
        sel.appendChild(optHeadset);
      } else {
        optBuiltin.selected = true;
      }
    });

    const savedRoute = (() => {
      try { return localStorage.getItem('moonstomper_mobile_audio_route') || 'speaker'; } catch { return 'speaker'; }
    })();

    outSelects.forEach(sel => {
      sel.innerHTML = '';

      if (!canRouteOutput) {
        const locked = document.createElement('option');
        locked.value = '';
        locked.textContent = 'System Default (managed by the browser/OS)';
        locked.disabled = true;
        locked.selected = true;
        sel.appendChild(locked);
        sel.disabled = true;
        return;
      }
      sel.disabled = false;

      const optSpeaker = document.createElement('option');
      optSpeaker.value = 'speaker';
      optSpeaker.textContent = '🔊 Speaker (Loudspeaker)';
      if (savedRoute === 'speaker') optSpeaker.selected = true;
      sel.appendChild(optSpeaker);

      const optEarpiece = document.createElement('option');
      optEarpiece.value = 'earpiece';
      optEarpiece.textContent = '📱 Phone (Earpiece)';
      if (savedRoute === 'earpiece') optEarpiece.selected = true;
      sel.appendChild(optEarpiece);

      if (hasHeadset) {
        const optHeadset = document.createElement('option');
        optHeadset.value = 'bluetooth';
        optHeadset.textContent = isBt ? '🎧 Bluetooth Headset' : '🎧 Connected Headset';
        if (savedRoute === 'bluetooth' || savedRoute === 'headset') optHeadset.selected = true;
        sel.appendChild(optHeadset);
      }
    });

    const inBadge = document.querySelector('#vc-input-status-badge');
    if (inBadge) inBadge.textContent = hasHeadset ? 'Headset Connected' : 'Phone Mic';

    const outBadge = document.querySelector('#vc-output-status-badge');
    if (outBadge) {
      outBadge.textContent = canRouteOutput
        ? (savedRoute === 'earpiece' ? '📱 Earpiece' : (savedRoute === 'bluetooth' ? '🎧 Headset' : '🔊 Speaker'))
        : 'System Default';
    }

    const noteEls = document.querySelectorAll('#vc-output-support-note, #set-vc-output-note');
    noteEls.forEach(el => {
      el.textContent = canRouteOutput
        ? '📱 Tap to switch between Loudspeaker and Phone Earpiece.'
        : 'ℹ️ Output routing is managed by the browser/OS on this device. Use the system volume/sound panel to pick speaker, earpiece or Bluetooth.';
    });
    return;
  }

  inSelects.forEach(sel => {
    sel.innerHTML = '';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'Default Microphone';
    sel.appendChild(defOpt);

    availableAudioInputs.forEach((d, i) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = formatDeviceLabel(d, 'input', i);
      if (d.deviceId === selectedInputDeviceId) opt.selected = true;
      sel.appendChild(opt);
    });

    if (selectedInputDeviceId && !availableAudioInputs.some(d => d.deviceId === selectedInputDeviceId)) {
      defOpt.selected = true;
    }
  });

  outSelects.forEach(sel => {
    sel.innerHTML = '';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'Default Output (Speaker/Headphones)';
    sel.appendChild(defOpt);

    if (supportsSinkId && availableAudioOutputs.length > 0) {
      availableAudioOutputs.forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = formatDeviceLabel(d, 'output', i);
        if (d.deviceId === selectedOutputDeviceId) opt.selected = true;
        sel.appendChild(opt);
      });
      if (selectedOutputDeviceId && !availableAudioOutputs.some(d => d.deviceId === selectedOutputDeviceId)) {
        defOpt.selected = true;
      }
    } else {
      const noteOpt = document.createElement('option');
      noteOpt.value = '';
      noteOpt.textContent = 'System Default (OS / Bluetooth managed)';
      noteOpt.disabled = true;
      sel.appendChild(noteOpt);
    }
  });

  const inBadge = document.querySelector('#vc-input-status-badge');
  if (inBadge) {
    inBadge.textContent = availableAudioInputs.length > 0 ? (availableAudioInputs.length + ' Available') : 'Default';
  }
  const outBadge = document.querySelector('#vc-output-status-badge');
  if (outBadge) {
    outBadge.textContent = supportsSinkId ? (availableAudioOutputs.length + ' Available') : 'System Default';
  }

  const noteEls = document.querySelectorAll('#vc-output-support-note, #set-vc-output-note');
  noteEls.forEach(el => {
    if (!supportsSinkId) {
      el.textContent = 'ℹ️ Output routing managed by system audio / Bluetooth on this platform.';
    } else {
      el.textContent = '';
    }
  });
}

export function setInputVolume(val) {
  const v = Math.max(0, Math.min(100, parseInt(val, 10) || 100));
  try { localStorage.setItem('moonstomper_input_volume', v); } catch {}
  document.querySelectorAll('#vc-input-volume, #set-vc-input-volume').forEach(inp => { inp.value = v; });
  document.querySelectorAll('#vc-input-volume-val, #set-vc-input-volume-val').forEach(el => { el.textContent = v + '%'; });
}

export function setOutputVolume(val) {
  const v = Math.max(0, Math.min(100, parseInt(val, 10) || 100));
  try { localStorage.setItem('moonstomper_output_volume', v); } catch {}
  document.querySelectorAll('#vc-output-volume, #set-vc-output-volume').forEach(inp => { inp.value = v; });
  document.querySelectorAll('#vc-output-volume-val, #set-vc-output-volume-val').forEach(el => { el.textContent = v + '%'; });
  try {
    if (masterGain) masterGain.gain.value = deafened ? 0 : (v / 100);
  } catch {}
  document.querySelectorAll('#vc-peers li').forEach(li => {
    const origin = li.dataset.p;
    const a = li.querySelector('audio');
    if (a && origin) {
      const peerVol = getPeerVolume(origin);
      a.volume = Math.min(1, Math.max(0, peerVol * (v / 100)));
    }
  });
}

export async function setAudioInputDevice(deviceId) {
  selectedInputDeviceId = deviceId || '';
  try {
    localStorage.setItem('moonstomper_audio_input_device', selectedInputDeviceId);
  } catch {}

  document.querySelectorAll('#vc-input-device, #set-vc-input').forEach(sel => {
    sel.value = selectedInputDeviceId;
  });

  if (joined && localStream) {
    try {
      const audioConstraints = isMobileDevice()
        ? { echoCancellation: true, noiseSuppression: false, autoGainControl: true }
        : { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

      if (selectedInputDeviceId) {
        audioConstraints.deviceId = { exact: selectedInputDeviceId };
      }

      let newStream;
      try {
        newStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      } catch (e) {
        if (selectedInputDeviceId) {
          log('Custom input failed, falling back to default mic');
          newStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else throw e;
      }

      const newTrack = newStream.getAudioTracks()[0];
      if (!newTrack) return;

      newTrack.enabled = !(muted || deafened);


      if (mesh?.active) {
        mesh.setLocalStream(newStream);
      } else {
        for (const [, pc] of pcs.entries()) {
          const senders = pc.getSenders ? pc.getSenders() : [];
          const s = senders.find(x => x.track && x.track.kind === 'audio');
          if (s && s.replaceTrack) {
            s.replaceTrack(newTrack).catch(err => log('replaceTrack err:', err.message));
          }
        }
      }


      localStream.getAudioTracks().forEach(t => {
        try { t.stop(); } catch {}
      });

      localStream = newStream;


      stopVad();
      startVad(localStream);
      stopMicMonitor();
      startMicMonitor(localStream);


      if (bTap && audioCtx && bAppMix) {
        try {
          if (bTapMicSrc) bTapMicSrc.disconnect();
          bTapMicSrc = audioCtx.createMediaStreamSource(localStream);
          bTapMicSrc.connect(bAppMix);
        } catch {}
      }

      log('Mic switched live to:', newTrack.label || 'default');
      refreshAudioDevices(false);
    } catch (err) {
      log('setAudioInputDevice error:', err.message);
    }
  }
}

export async function setAudioOutputDevice(deviceId) {
  selectedOutputDeviceId = deviceId || '';
  try {
    localStorage.setItem('moonstomper_audio_output_device', selectedOutputDeviceId);
  } catch {}

  document.querySelectorAll('#vc-output-device, #set-vc-output').forEach(sel => {
    sel.value = selectedOutputDeviceId;
  });

  if (isMobileDevice()) {
    const route = deviceId || 'speaker';
    try { localStorage.setItem('moonstomper_mobile_audio_route', route); } catch {}
    if (typeof window !== 'undefined' && window.MoonStomperAudio?.setAudioRoute) {
      try { window.MoonStomperAudio.setAudioRoute(route); } catch {}
    }
    const outBadge = document.querySelector('#vc-output-status-badge');
    if (outBadge) {
      outBadge.textContent = route === 'earpiece' ? '📱 Earpiece' : (route === 'bluetooth' ? '🎧 Headset' : '🔊 Speaker');
    }
    return;
  }


  if (audioCtx && typeof audioCtx.setSinkId === 'function') {
    try {
      await audioCtx.setSinkId(selectedOutputDeviceId);
      log('audioCtx sinkId set to:', selectedOutputDeviceId || 'default');
    } catch (e) {
      log('audioCtx setSinkId fail:', e.message);
    }
  }


  const audios = document.querySelectorAll('#vc-peers audio, audio.vc-peer-audio');
  for (const a of audios) {
    if (typeof a.setSinkId === 'function') {
      try {
        await a.setSinkId(selectedOutputDeviceId);
      } catch (e) {
        log('audio setSinkId fail:', e.message);
      }
    }
  }
}

export function toggleMicTest(fillEl, btnEl) {
  if (micTestStream) {
    stopMicTest(fillEl, btnEl);
    return;
  }
  if (!ensureCtx()) return;
  const constraints = {
    audio: selectedInputDeviceId ? { deviceId: { exact: selectedInputDeviceId } } : true
  };
  navigator.mediaDevices.getUserMedia(constraints).then((stream) => {
    micTestStream = stream;
    if (btnEl) {
      btnEl.textContent = 'Stop Testing';
      btnEl.classList.add('testing');
    }
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    const data = new Uint8Array(analyser.frequencyBinCount);
    src.connect(analyser);

    micTestTimer = setInterval(() => {
      try {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        const pct = Math.min(100, Math.round((avg / 100) * 100));
        if (fillEl) fillEl.style.width = pct + '%';
        const dbEls = document.querySelectorAll('#vc-meter-db, #set-vc-meter-db');
        if (dbEls.length > 0) {
          const dB = Math.round(20 * Math.log10(Math.max(avg / 128, 0.0001)));
          dbEls.forEach(el => { el.textContent = dB > -60 ? `${dB} dB` : '-∞ dB'; });
        }
      } catch {}
    }, 60);
  }).catch((err) => {
    log('Mic test error:', err.message);
    if (btnEl) {
      btnEl.textContent = 'Mic Error';
      btnEl.classList.remove('testing');
    }
  });
}

function stopMicTest(fillEl, btnEl) {
  if (micTestTimer) { clearInterval(micTestTimer); micTestTimer = null; }
  if (micTestStream) {
    micTestStream.getAudioTracks().forEach(t => t.stop());
    micTestStream = null;
  }
  if (btnEl) {
    btnEl.textContent = "Let's Check";
    btnEl.classList.remove('testing');
  }
  if (fillEl) fillEl.style.width = '0%';
  const dbEls = document.querySelectorAll('#vc-meter-db, #set-vc-meter-db');
  dbEls.forEach(el => { el.textContent = '-∞ dB'; });
}

export function testSpeaker() {
  if (!ensureCtx()) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.setValueAtTime(659.25, now + 0.15);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.25, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.45);
  } catch (e) {
    log('testSpeaker err:', e.message);
  }
}

export function getAudioDevices() {
  return {
    inputs: availableAudioInputs,
    outputs: availableAudioOutputs,
    selectedInput: selectedInputDeviceId,
    selectedOutput: selectedOutputDeviceId
  };
}

export function toggleMute() {
  muted = !muted;
  persistMutePrefs();
  playVoipSound(muted ? 'mute' : 'unmute');
  vadSilence = 0;
  try { mesh?.setMuted(muted); } catch {}
  try { localStream?.getAudioTracks().forEach((t) => { t.enabled = !(muted || deafened); }); } catch {}
  const btn = $('vc-mute');
  if (btn) { btn.textContent = muted ? 'Unmute' : 'Mute'; btn.setAttribute('aria-pressed', String(muted)); }
  paintRoster();
  broadcastState();
  syncOverlayState();
}

export function toggleDeafen() {
  deafened = !deafened;
  persistMutePrefs();
  playVoipSound(deafened ? 'mute' : 'unmute');
  document.querySelectorAll('#vc-peers audio').forEach((a) => { a.muted = deafened; });
  try { if (masterGain) masterGain.gain.value = deafened ? 0 : 1; } catch {}
  try { mesh?.setDeafened(deafened); } catch {}
  try { localStream?.getAudioTracks().forEach((t) => { t.enabled = !(muted || deafened); }); } catch {}
  const btn = $('vc-deafen');
  if (btn) { btn.textContent = deafened ? 'Undeafen' : 'Deafen'; btn.setAttribute('aria-pressed', String(deafened)); }
  paintRoster();
  broadcastState();
  syncOverlayState();
}

export function leaveVoice() {
  leave();
  syncOverlayState();
}

export function joinVoice(options = null) {
  if (options && typeof options === 'object') setVoiceRoom(options);
  ensureCtx();
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  join();
}

export function getVoiceState() {
  return {
    joined,
    peerId,
    room: ROOM,
    muted,
    deafened,
    roster: Array.from(roster.entries()).map(([id, username]) => ({ id, username })),
    speaking: isLocalSpeaking && !muted && !deafened,
    connecting: rejoinTries > 0,
    quality: routeState || 'good'
  };
}


export async function getVoiceStats() {
  if (mesh?.active) return mesh.getVoiceStats();
  return {};
}

export function initVoice() {
  if (started) return;
  started = true;
  wireMicHintButtons();


  try { syncOverlayState(); } catch {}


  try { restoreMutePrefs(); } catch {}


  maybeAutoRejoin();

  const unlockAudio = () => {
    ensureCtx();
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    document.querySelectorAll('#vc-peers audio').forEach((a) => {
      if (a.paused && a.srcObject) a.play().catch(() => {});
    });
  };
  window.addEventListener('click', unlockAudio, { passive: true });
  window.addEventListener('touchstart', unlockAudio, { passive: true });
  window.addEventListener('touchend', unlockAudio, { passive: true });
  window.addEventListener('focus', unlockAudio);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') unlockAudio();
  });

  $('vc-room')?.addEventListener('change', (ev) => {
    const value = String(ev.target.value || DEFAULT_ROOM);
    const channelId = value.startsWith(CHANNEL_ROOM_PREFIX)
      ? value.slice(CHANNEL_ROOM_PREFIX.length)
      : '';
    const ok = setVoiceRoom({
      room: value,
      guildId: channelId ? selectedGuildId : '',
      channelId,
    });
    if (!ok) {
      ev.target.value = ROOM;
      setStatus('Leave the call before switching voice channels.', false);
    } else {
      setStatus(`Voice room set to ${roomLabel()}.`, true);
    }
  });

  $('vc-join')?.addEventListener('click', () => {
    ensureCtx();
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    const hint = $('vc-mic-hint');
    if (hint) hint.hidden = true;
    window.__vcMicHeal = 0;
    window.__vcHealReplied = 0;
    join();
  });

  window.__vcMicHandler = (d) => {
    if (!d || d.type !== 'mic') return;
    clearTimeout(window.__vcMicTimer);
    if (d.enabled) {
      window.__vcJustEnabled = Date.now();
      window.__vcHealReplied = true;
      log('mic enabled in-app — retrying Join');
      join();
    } else {
      setStatus('Could not enable mic (state: ' + (d.micOs || '?') + ') — use Open mic settings.', false);
      log('mic-enable result:', d.micOs);
    }
  };

  $('vc-leave')?.addEventListener('click', leaveVoice);
  $('vc-mute')?.addEventListener('click', toggleMute);
  $('vc-deafen')?.addEventListener('click', toggleDeafen);
  $('vc-fwd-start')?.addEventListener('click', async () => {
    const from = $('vc-fwd-from')?.value;
    const to = $('vc-fwd-to')?.value;
    if (!from || !to || from === to) { log('pick two different peers'); return; }
    try { await startForward(from, to); } catch (e) { log('forward fail: ' + e.message); }
  });
  $('vc-fwd-stop')?.addEventListener('click', () => {
    const to = $('vc-fwd-to')?.value;
    if (to) stopForward(to);
  });



let discordVoiceServers = [];
let discordVoiceChannels = [];
let selectedGuildId = '';
let selectedVoiceChannelId = '';
let discordStatusPollId = null;

async function initDiscordVoiceBridge() {
  const srvSelect = $('vc-discord-server');
  const chSelect = $('vc-discord-channel');
  const btnConnect = $('vc-discord-connect');
  const btnDisconnect = $('vc-discord-disconnect');
  const statusP = $('vc-discord-status');
  if (!srvSelect || !chSelect || !btnConnect || !btnDisconnect) return;

  srvSelect.addEventListener('change', () => {
    selectedGuildId = srvSelect.value;
    localStorage.setItem('ms_beta_vc_guild', selectedGuildId);
    loadDiscordVoiceChannels();
  });

  chSelect.addEventListener('change', () => {
    selectedVoiceChannelId = chSelect.value;
    localStorage.setItem('ms_beta_vc_chan_' + selectedGuildId, selectedVoiceChannelId);
  });

  btnConnect.addEventListener('click', async () => {
    if (!selectedGuildId || !selectedVoiceChannelId) return;
    btnConnect.disabled = true;
    if (statusP) statusP.textContent = 'Connecting bot to voice channel…';
    try {
      const res = await fetch(SITE + '/api/beta/voice/discord/connect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId: selectedGuildId, channelId: selectedVoiceChannelId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Connect failed');
      updateDiscordVoiceStatus(true, data.channelId, data.channelName);
      log(`Connected bot to #${data.channelName}`);
    } catch (e) {
      if (statusP) statusP.textContent = '❌ ' + e.message;
      btnConnect.disabled = false;
    }
  });

  btnDisconnect.addEventListener('click', async () => {
    if (!selectedGuildId) return;
    btnDisconnect.disabled = true;
    if (statusP) statusP.textContent = 'Disconnecting bot from voice…';
    try {
      const res = await fetch(SITE + '/api/beta/voice/discord/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId: selectedGuildId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Disconnect failed');
      updateDiscordVoiceStatus(false, null, null);
      log('Disconnected bot from voice');
    } catch (e) {
      if (statusP) statusP.textContent = '❌ ' + e.message;
      btnDisconnect.disabled = false;
    }
  });

  await loadDiscordVoiceServers();
  if (discordStatusPollId) clearInterval(discordStatusPollId);
  discordStatusPollId = setInterval(checkDiscordVoiceStatus, 8000);
}

async function loadDiscordVoiceServers() {
  const srvSelect = $('vc-discord-server');
  if (!srvSelect) return;
  try {
    const res = await fetch(SITE + '/api/beta/servers', { credentials: 'include' });
    if (!res.ok) return;
    discordVoiceServers = await res.json();
    srvSelect.innerHTML = '';
    if (!discordVoiceServers.length) {
      srvSelect.innerHTML = '<option value="">No shared servers</option>';
      return;
    }
    const currentChatServer = localStorage.getItem('ms_beta_vc_guild') || localStorage.getItem('ms_beta_server');
    let defId = discordVoiceServers.some(s => s.id === currentChatServer) ? currentChatServer : discordVoiceServers[0].id;
    selectedGuildId = defId;
    localStorage.setItem('ms_beta_vc_guild', defId);
    for (const s of discordVoiceServers) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name || s.id;
      if (s.id === defId) opt.selected = true;
      srvSelect.appendChild(opt);
    }
    await loadDiscordVoiceChannels();
  } catch {}
}

async function loadDiscordVoiceChannels() {
  const chSelect = $('vc-discord-channel');
  const statusP = $('vc-discord-status');
  if (!chSelect || !selectedGuildId) return;
  chSelect.innerHTML = '<option value="">Loading channels…</option>';
  try {
    const res = await fetch(SITE + `/api/beta/voice/discord/channels?guildId=${encodeURIComponent(selectedGuildId)}`, { credentials: 'include' });
    if (!res.ok) {
      chSelect.innerHTML = '<option value="">No voice channels available</option>';
      return;
    }
    const data = await res.json();
    discordVoiceChannels = data.channels || [];
    chSelect.innerHTML = '';
    if (!discordVoiceChannels.length) {
      chSelect.innerHTML = '<option value="">No voice channels found</option>';
      updateDiscordVoiceStatus(false, null, null);
      return;
    }
    const savedChan = localStorage.getItem('ms_beta_vc_chan_' + selectedGuildId);
    const chosenId = data.connectedChannelId || (discordVoiceChannels.some(c => c.id === savedChan) ? savedChan : (discordVoiceChannels[0]?.id || ''));
    for (const c of discordVoiceChannels) {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `🔊 ${c.name}${c.userCount ? ` (${c.userCount})` : ''}`;
      if (c.id === chosenId) opt.selected = true;
      chSelect.appendChild(opt);
    }
    selectedVoiceChannelId = chSelect.value;
    localStorage.setItem('ms_beta_vc_chan_' + selectedGuildId, selectedVoiceChannelId);
    populateP2PRooms();
    updateDiscordVoiceStatus(!!data.connectedChannelId, data.connectedChannelId, data.connectedChannelName);
  } catch {
    chSelect.innerHTML = '<option value="">Failed to load channels</option>';
  }
}

async function checkDiscordVoiceStatus() {
  if (!selectedGuildId) return;
  try {
    const res = await fetch(SITE + `/api/beta/voice/discord/status?guildId=${encodeURIComponent(selectedGuildId)}`, { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      updateDiscordVoiceStatus(data.connected, data.channelId, data.channelName);
    }
  } catch {}
}

function updateDiscordVoiceStatus(connected, channelId, channelName) {
  const btnConnect = $('vc-discord-connect');
  const btnDisconnect = $('vc-discord-disconnect');
  const statusP = $('vc-discord-status');
  const chSelect = $('vc-discord-channel');
  if (!btnConnect || !btnDisconnect || !statusP) return;

  if (connected) {
    const name = channelName || (discordVoiceChannels.find(c => c.id === channelId)?.name) || channelId;
    statusP.textContent = `🟢 Bot connected to Discord #${name}`;
    statusP.style.color = '#3fb950';
    btnConnect.disabled = true;
    btnDisconnect.disabled = false;
    if (channelId && chSelect) chSelect.value = channelId;
  } else {
    statusP.textContent = '⚪ Bot not connected to Discord voice.';
    statusP.style.color = '#8b949e';
    btnConnect.disabled = !discordVoiceChannels.length;
    btnDisconnect.disabled = true;
  }
}

  refreshAudioDevices(true);
  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => refreshAudioDevices(false));
  }
  const inSelect = $('vc-input-device');
  const outSelect = $('vc-output-device');
  inSelect?.addEventListener('change', (e) => setAudioInputDevice(e.target.value));
  outSelect?.addEventListener('change', (e) => setAudioOutputDevice(e.target.value));


  const inVol = $('vc-input-volume');
  const outVol = $('vc-output-volume');
  inVol?.addEventListener('input', (e) => setInputVolume(e.target.value));
  outVol?.addEventListener('input', (e) => setOutputVolume(e.target.value));
  try {
    const savedIn = localStorage.getItem('moonstomper_input_volume');
    if (savedIn !== null) setInputVolume(savedIn);
    const savedOut = localStorage.getItem('moonstomper_output_volume');
    if (savedOut !== null) setOutputVolume(savedOut);
  } catch {}


  $('vc-refresh-devices-btn')?.addEventListener('click', () => {
    refreshAudioDevices(true);
  });

  const testMicBtn = $('vc-test-mic-btn');
  const micFill = $('vc-meter-fill');
  testMicBtn?.addEventListener('click', () => toggleMicTest(micFill, testMicBtn));

  const testSpkBtn = $('vc-test-speaker-btn');
  testSpkBtn?.addEventListener('click', () => testSpeaker());

  window.addEventListener('beforeunload', () => { if (joined) leave(); });
  log('vc(beta) ready. Join → 2-peer audio → forward test = Phase 0 proof.');
  initDiscordVoiceBridge();

  setTimeout(() => {
    if (window.__vcNative) {
      log('native bridge OK — exe ' + (window.__vcVersion || '?'));
      const logDiag = (d) => log('diag: wipe=' + d.wipe + ' dirty=' + d.dirty
        + ' os top/np=' + d.top + '/' + d.np + ' policy=' + d.policy);
      window.__vcDiagLog = logDiag;
      if (window.__vcDiag) logDiag(window.__vcDiag);
      else {
        try { window.chrome.webview.postMessage(JSON.stringify({ cmd: 'diag-get' })); } catch {}
        setTimeout(() => { if (!window.__vcDiag) log('diag: no reply from exe (pre-0.1.11)'); }, 2000);
      }
      navigator.permissions?.query?.({ name: 'microphone' })
        .then((p) => log('diag: mic permission=' + p.state)).catch(() => {});
    } else log('native bridge: no reply — exe predates 0.1.6; tray Exit + relaunch to update');
  }, 700);
}

if (typeof window !== 'undefined') {
  window.__moonstomperVoice = {
    setAudioInputDevice,
    setAudioOutputDevice,
    refreshAudioDevices,
    getAudioDevices,
    toggleMicTest,
    testSpeaker,
    setInputVolume,
    setOutputVolume,
    toggleMute,
    toggleDeafen,
    leave: leaveVoice
  };
  window.MoonStomperVoiceToggleMute = toggleMute;
  window.MoonStomperVoiceToggleDeafen = toggleDeafen;
  window.MoonStomperVoiceLeave = leaveVoice;
}
