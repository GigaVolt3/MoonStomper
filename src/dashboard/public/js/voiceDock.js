// C7/A2: gated web voice dock over the existing P2P voice stack.
//
// Reuses the same /api/beta/voice rooms, signals and SSE feed as
// messages.js and Flutter; it does not add a server protocol. Supports
// private DM calls and server voice channels (room vc-<channelId>), with
// input/output device pickers, volumes, mic/speaker tests, speaking
// detection, per-peer metrics, a log and a compact floating overlay.
//
// Flag: ?voiceDock=0 disables it, ?voiceDock=1 forces it, otherwise
// localStorage.moon_voice_dock === 'off' is the kill switch. Default on.

import { escapeHtml } from './render-safe.js';
import { confirmAction } from './overlay.js';

const IS_EMBEDDED = typeof window !== 'undefined' && window.parent !== window;
// Shared local preferences. Same keys read/written by voiceOverlay.js and
// the Notification settings voice overlay card (modules/userNotifications.js).
const OVERLAY_PREFS_KEY = 'moon_voice_overlay_prefs';
const OVERLAY_PREF_DEFAULTS = {
  enabled: true,
  inAppEnabled: true,
  onlyWhenConnected: true,
  showMicStatus: true,
  size: 'compact',
  opacity: 0.75,
};

function voiceDockEnabled() {
  try {
    const params = new URLSearchParams(window.location.search);
    const forced = params.get('voiceDock');
    if (forced === '0') return false;
    if (forced === '1') return true;
    return window.localStorage.getItem('moon_voice_dock') !== 'off';
  } catch {
    return true;
  }
}

const ENABLED = !IS_EMBEDDED && voiceDockEnabled();

function readPref(key, fallback = '') {
  try { return window.localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function writePref(key, value) {
  try { window.localStorage.setItem(key, String(value)); } catch {}
}
function clampVolume(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 100;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function readOverlayPrefs() {
  try {
    const saved = JSON.parse(readPref(OVERLAY_PREFS_KEY, 'null'));
    if (saved && typeof saved === 'object') {
      const next = { ...OVERLAY_PREF_DEFAULTS, ...saved };
      if (!['compact', 'medium', 'large'].includes(next.size)) next.size = OVERLAY_PREF_DEFAULTS.size;
      next.opacity = Math.max(0.35, Math.min(1, Number(next.opacity) || OVERLAY_PREF_DEFAULTS.opacity));
      return next;
    }
  } catch {}
  return { ...OVERLAY_PREF_DEFAULTS };
}

async function syncOverlayPrefsToServer(vo) {
  try {
    const res = await fetch('/api/notifications/settings', { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    const settings = data?.settings;
    if (!settings || typeof settings !== 'object') return;
    settings.voiceOverlay = { ...(settings.voiceOverlay || {}), ...vo };
    await fetch('/api/notifications/settings', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
  } catch {}
}

function saveOverlayPrefs(patch) {
  const next = { ...readOverlayPrefs(), ...patch };
  if (!['compact', 'medium', 'large'].includes(next.size)) next.size = OVERLAY_PREF_DEFAULTS.size;
  next.opacity = Math.max(0.35, Math.min(1, Number(next.opacity) || OVERLAY_PREF_DEFAULTS.opacity));
  writePref(OVERLAY_PREFS_KEY, JSON.stringify(next));
  state._overlayPrefs = next;
  try { window.dispatchEvent(new CustomEvent('moonvoice:prefs', { detail: next })); } catch {}
  void syncOverlayPrefsToServer(next);
  return next;
}

const state = {
  joined: false,
  kind: null, // 'dm' | 'server'
  conversationId: null,
  guildId: null,
  channelId: null,
  label: '',
  room: null,
  peerId: null,
  stream: null,
  outStream: null,
  audioCtx: null,
  remoteCtx: null,
  inputNode: null,
  inputGain: null,
  inputAnalyser: null,
  muted: false,
  deafened: false,
  inputDeviceId: readPref('moon_voice_input_device', ''),
  outputDeviceId: readPref('moon_voice_output_device', ''),
  inputVolume: clampVolume(readPref('moon_voice_input_volume', '100')),
  outputVolume: clampVolume(readPref('moon_voice_output_volume', '100')),
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  peers: new Map(),
  pcs: new Map(),
  pendingCandidates: new Map(),
  makingOffer: new Map(),
  events: null,
  pollTimer: null,
  speakTimer: null,
  statsTimer: null,
  lastSigId: 0,
  processedSigIds: new Set(),
  deviceId: '',
  connecting: false,
  sheetOpen: false,
  micTesting: false,
  micTestStream: null,
  micTestCtx: null,
  micTestAnalyser: null,
  micLevel: 0,
  log: [],
};

let root = null;
let sheetOpener = null;
let lastRenderSignature = '';
let mutedBeforeDeafen = false;
let speakingSignature = '';

function pushLog(line) {
  try {
    state.log.push(`${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} ${String(line)}`);
    if (state.log.length > 40) state.log = state.log.slice(-40);
  } catch {}
}

function publicState() {
  return {
    active: state.joined,
    kind: state.kind,
    conversationId: state.conversationId,
    guildId: state.guildId,
    channelId: state.channelId,
    label: state.label,
    room: state.room,
    peerId: state.peerId,
    muted: state.muted,
    deafened: state.deafened,
    connecting: state.connecting,
    count: state.peers.size + (state.joined ? 1 : 0),
    selfSpeaking: Boolean(state.inputAnalyser && state._selfSpeaking),
    inputDeviceId: state.inputDeviceId,
    outputDeviceId: state.outputDeviceId,
    inputVolume: state.inputVolume,
    outputVolume: state.outputVolume,
    micTesting: state.micTesting,
    micLevel: state.micLevel,
    log: state.log.slice(-8),
    peers: [...state.peers.values()].map((peer) => ({
      peerId: String(peer.peerId || ''),
      username: String(peer.username || 'User'),
      speaking: Boolean(peer.speaking),
      rttMs: peer.rttMs ?? null,
      kbps: peer.kbps ?? null,
      connectionState: peer.connectionState || '',
    })),
  };
}

function announce(message, isError = false) {
  let host = document.getElementById('moon-voice-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'moon-voice-toast';
    host.className = 'vd-toast';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  host.textContent = String(message || '');
  host.classList.toggle('is-error', Boolean(isError));
  host.classList.add('is-on');
  clearTimeout(host._vdTimer);
  host._vdTimer = setTimeout(() => host.classList.remove('is-on'), 4200);
}

function emitChange() {
  const detail = publicState();
  window.dispatchEvent(new CustomEvent('moonvoice:change', { detail }));
  if (!IS_EMBEDDED && window.frames) {
    try {
      for (let i = 0; i < window.frames.length; i += 1) {
        window.frames[i].postMessage({ type: 'moonvoice:state', state: detail }, window.location.origin);
      }
    } catch {}
  }
  render();
}

function cleanRoomPart(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 29);
}

function roomForConversation(conversationId) {
  return 'vc-' + cleanRoomPart(conversationId);
}

function roomForChannel(channelId) {
  return 'vc-' + cleanRoomPart(channelId);
}

async function api(path, options) {
  const opts = Object.assign({ credentials: 'same-origin' }, options || {});
  if (opts.body && !(opts.body instanceof FormData) && !opts.headers) {
    opts.headers = { 'Content-Type': 'application/json' };
  }
  const response = await fetch(path, opts);
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function statusText() {
  const inRoom = state.peers.size + 1;
  if (state.connecting) return 'Connecting...';
  if (state.deafened) return `Deafened - ${inRoom} in room`;
  if (state.muted) return `Muted - ${inRoom} in room`;
  return `Connected - ${inRoom} in room`;
}

function dockHtml() {
  const label = state.label || 'Private call';
  const muteLabel = state.muted ? 'Unmute microphone' : 'Mute microphone';
  const deafenLabel = state.deafened ? 'Undeafen' : 'Deafen';
  return `
    <div class="vd-dock" role="region" aria-label="Voice room controls">
      <span class="vd-live" aria-hidden="true"></span>
      <span class="vd-meta">
        <b>${escapeHtml(label)} voice</b>
        <span class="vd-status">${escapeHtml(statusText())}</span>
      </span>
      <span class="vd-actions">
        <button type="button" class="btn btn-secondary btn-sm vd-44" data-vd="mute" aria-pressed="${state.muted}" aria-label="${muteLabel}" title="${muteLabel}">${state.muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" class="btn btn-ghost btn-sm vd-44" data-vd="deafen" aria-pressed="${state.deafened}" aria-label="${deafenLabel}" title="${deafenLabel}">${state.deafened ? 'Undeafen' : 'Deafen'}</button>
        <button type="button" class="btn btn-ghost btn-sm vd-44" data-vd="sheet" aria-label="Audio &amp; devices" title="Audio &amp; devices: microphones, speakers, tests and overlay" aria-expanded="${state.sheetOpen}">Audio &amp; devices</button>
        <button type="button" class="btn btn-ghost btn-sm vd-44 vd-danger" data-vd="leave" aria-label="Leave ${escapeHtml(label)} voice" title="Leave ${escapeHtml(label)} voice">Leave voice</button>
      </span>
    </div>`;
}

function deviceOptions(devices, kind, selectedId) {
  const list = (devices || []).filter((device) => device.kind === kind);
  const options = ['<option value="">System default</option>'];
  for (const device of list) {
    const id = String(device.deviceId || '');
    const label = String(device.label || (kind === 'audioinput' ? 'Microphone' : 'Speaker'));
    options.push(`<option value="${escapeHtml(id)}"${id === selectedId ? ' selected' : ''}>${escapeHtml(label)}</option>`);
  }
  if (selectedId && !list.some((d) => String(d.deviceId) === selectedId)) {
    options.push(`<option value="${escapeHtml(selectedId)}" selected>Saved device</option>`);
  }
  return options.join('');
}

function metricsHtml() {
  const peers = [...state.peers.values()];
  return peers.length ? peers.map((peer) => `
    <li><b>${escapeHtml(peer.username || 'User')}</b>
      <span class="vd-muted">${escapeHtml(peer.connectionState || 'connecting')}
     ${peer.rttMs != null ? ` &middot; ${Math.round(peer.rttMs)} ms` : ''}
      ${peer.kbps != null ? ` &middot; ${peer.kbps} kbps` : ''}</span>
    </li>`).join('') : '<li class="vd-muted">No direct peers yet.</li>';
}

function overlayPrefsHtml() {
  const prefs = readOverlayPrefs();
  const toggle = (key, label) => {
    const on = Boolean(prefs[key]);
    const stateLabel = `${label}: ${on ? 'On' : 'Off'}`;
    return `<button type="button" class="btn ${on ? 'btn-secondary' : 'btn-ghost'} vd-44" role="switch" aria-checked="${on}" data-vd="pref" data-pref-key="${key}" aria-label="${label}" title="${stateLabel}"><span>${label}</span> <span aria-hidden="true">${on ? 'On' : 'Off'}</span></button>`;
  };
  const seg = (key, label, options) => {
    const current = prefs[key];
    return `<div class="vd-pref-seg" role="group" aria-label="${label}">
      <span class="vd-pref-label">${label}</span>
      <span class="vd-row-actions">
        ${options.map(([val, text]) => {
          const active = String(current) === String(val);
          return `<button type="button" class="btn ${active ? 'btn-secondary' : 'btn-ghost'} btn-sm vd-44" data-vd="pref-set" data-pref-key="${key}" data-pref-value="${val}" aria-pressed="${active}" aria-label="${label}: ${text}" title="${label}: ${text}">${text}</button>`;
        }).join('')}
      </span>
    </div>`;
  };
  return `
    <p class="vd-kicker">Overlay</p>
    <div class="vd-pref-list">
      ${toggle('enabled', 'Show voice overlay')}
      ${toggle('inAppEnabled', 'Overlay inside the app')}
      ${toggle('onlyWhenConnected', 'Only while connected')}
      ${toggle('showMicStatus', 'Show microphone status')}
      ${seg('size', 'Overlay size', [['compact', 'Compact'], ['medium', 'Medium'], ['large', 'Large']])}
      ${seg('opacity', 'Overlay opacity', [[0.5, '50 percent'], [0.75, '75 percent'], [1, '100 percent']])}
    </div>`;
}

function sheetHtml() {
  const label = state.label || 'Private call';
  const peers = [...state.peers.values()];
  const inputDevices = state._inputDevices || [];
  const outputDevices = state._outputDevices || [];
  const metrics = metricsHtml();
  const logs = state.log.slice(-6).map((line) => `<li>${escapeHtml(line)}</li>`).join('') || '<li class="vd-muted">No events yet.</li>';
  return `
    <div class="vd-backdrop${state.sheetOpen ? ' is-open' : ''}" data-vd="backdrop">
      <div class="vd-sheet" role="dialog" aria-modal="true" aria-labelledby="vd-sheet-title" data-vd-panel>
        <div class="vd-sheet-head">
          <h2 id="vd-sheet-title">${escapeHtml(label)} voice</h2>
          <div class="vd-row-actions">
            <button type="button" class="btn btn-secondary vd-danger vd-44" data-vd="leave" aria-label="Leave ${escapeHtml(label)} voice" title="Leave ${escapeHtml(label)} voice">Leave voice</button>
            <button type="button" class="icbtn vd-close vd-44" data-vd="close" aria-label="Close voice room" title="Close voice room (Esc)">Close</button>
          </div>
        </div>
        <div class="vd-sheet-body">
          <p class="vd-kicker">Participants</p>
          <ul class="vd-peers">
            <li><span class="vd-avatar" aria-hidden="true">${escapeHtml((label[0] || '?').toUpperCase())}</span><span class="vd-peer-main"><b>You</b><span class="vd-muted">${state.deafened ? 'Deafened' : state.muted ? 'Muted' : 'Live'}</span></span><span class="chip chip-brand">You</span></li>
            ${peers.map((peer) => `<li><span class="vd-avatar" aria-hidden="true">${escapeHtml(String(peer.username || 'U')[0].toUpperCase())}</span><span class="vd-peer-main"><b>${escapeHtml(peer.username || 'User')}</b><span class="vd-muted">${peer.speaking ? 'Speaking now' : 'Listening'}</span></span></li>`).join('')}
          </ul>
          <p class="vd-help">Call controls (Mute, Deafen, Leave voice) are on the voice dock bar.</p>

          <p class="vd-kicker">Audio &amp; devices</p>
          <label class="vd-field" for="vd-input">
            <span>Input device (microphone)</span>
            <select id="vd-input" data-vd="input" aria-label="Input device">
              ${deviceOptions(inputDevices, 'audioinput', state.inputDeviceId)}
            </select>
          </label>
          <label class="vd-field" for="vd-output">
            <span>Output device (speaker)</span>
            <select id="vd-output" data-vd="output" aria-label="Output device">
              ${deviceOptions(outputDevices, 'audiooutput', state.outputDeviceId)}
            </select>
          </label>
          <label class="vd-field vd-range" for="vd-invol">
            <span>Input volume <output id="vd-invol-out">${state.inputVolume}%</output></span>
            <input type="range" id="vd-invol" min="0" max="100" step="1" value="${state.inputVolume}" data-vd-range="input" aria-label="Input volume" />
          </label>
          <label class="vd-field vd-range" for="vd-outvol">
            <span>Output volume <output id="vd-outvol-out">${state.outputVolume}%</output></span>
            <input type="range" id="vd-outvol" min="0" max="100" step="1" value="${state.outputVolume}" data-vd-range="output" aria-label="Output volume" />
          </label>
          <div class="vd-test-row">
            <button type="button" class="btn btn-secondary btn-sm vd-44" data-vd="mic-test" aria-pressed="${state.micTesting}" aria-label="${state.micTesting ? 'Stop mic test' : 'Test mic'}" title="${state.micTesting ? 'Stop mic test' : 'Test mic'}">${state.micTesting ? 'Stop mic test' : 'Test mic'}</button>
            <span class="vd-meter" aria-hidden="true"><span data-vd="mic-meter" style="width:${Math.min(100, Math.round(state.micLevel * 100))}%"></span></span>
            <button type="button" class="btn btn-secondary btn-sm vd-44" data-vd="speaker-test" aria-label="Test speaker" title="Test speaker">Test speaker</button>
          </div>

          ${overlayPrefsHtml()}

          <p class="vd-help">Leaving voice removes you from ${escapeHtml(label)}. Server voice rooms are also listed under <a href="/chat?tab=servers" data-click="app.navigate" data-page="chat?tab=servers" data-vd-nav>Chat &gt; Servers</a>; the Discord bridge is in the <a href="/chat?tab=servers" data-click="app.navigate" data-page="chat?tab=servers" data-vd-nav>server voice panel</a>.</p>
          <p class="vd-help">Shortcuts: Ctrl+M mute, Ctrl+Shift+M deafen, Esc close the room. Drag the overlay header to move the overlay.</p>

          <details class="vd-diag" data-vd-diag>
            <summary>Diagnostics</summary>
            <p class="vd-kicker">Connection metrics</p>
            <ul class="vd-metrics">${metrics}</ul>
            <p class="vd-kicker">Log</p>
            <ul class="vd-log">${logs}</ul>
          </details>
        </div>
      </div>
    </div>`;
}

function render(force = false) {
  if (!root || !ENABLED) return;
  const signature = JSON.stringify({
    j: state.joined,
    s: state.sheetOpen,
    l: state.label,
    m: state.muted,
    d: state.deafened,
    t: state.micTesting,
    c: state.peers.size,
    ids: [...state.peers.keys()],
    p: readOverlayPrefs(),
  });
  if (!force && signature === lastRenderSignature) return;
  lastRenderSignature = signature;
  root.innerHTML = state.joined ? dockHtml() + sheetHtml() : '';
  if (state.sheetOpen) hydrateDevices();
}

async function hydrateDevices() {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    state._inputDevices = devices.filter((d) => d.kind === 'audioinput');
    state._outputDevices = devices.filter((d) => d.kind === 'audiooutput');
    const inputSelect = root?.querySelector('[data-vd="input"]');
    const outputSelect = root?.querySelector('[data-vd="output"]');
    if (inputSelect) inputSelect.innerHTML = deviceOptions(state._inputDevices, 'audioinput', state.inputDeviceId);
    if (outputSelect) outputSelect.innerHTML = deviceOptions(state._outputDevices, 'audiooutput', state.outputDeviceId);
  } catch {}
}

function setSheetOpen(open) {
  if (open === state.sheetOpen) return;
  state.sheetOpen = open;
  if (open) {
    sheetOpener = document.activeElement;
    hydrateDevices();
  } else {
    stopMicTest();
  }
  render(true);
  if (open) {
    root?.querySelector('[data-vd="close"]')?.focus();
  } else if (sheetOpener && sheetOpener.isConnected) {
    try { sheetOpener.focus({ preventScroll: true }); } catch {}
  }
}

// --- audio graph ------------------------------------------------------------
function closeInputGraph() {
  if (state.inputNode) { try { state.inputNode.disconnect(); } catch {} }
  if (state.inputGain) { try { state.inputGain.disconnect(); } catch {} }
  if (state.inputAnalyser) { try { state.inputAnalyser.disconnect(); } catch {} }
  if (state.audioCtx) { try { state.audioCtx.close(); } catch {} }
  state.inputNode = null;
  state.inputGain = null;
  state.inputAnalyser = null;
  state.audioCtx = null;
  state.outStream = null;
}

function buildInputGraph(rawStream) {
  closeInputGraph();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) {
    state.outStream = rawStream;
    return;
  }
  try {
    const ctx = new Ctx();
    const source = ctx.createMediaStreamSource(rawStream);
    const gain = ctx.createGain();
    gain.gain.value = state.inputVolume / 100;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    const dest = ctx.createMediaStreamDestination();
    source.connect(gain);
    gain.connect(dest);
    gain.connect(analyser);
    state.audioCtx = ctx;
    state.inputNode = source;
    state.inputGain = gain;
    state.inputAnalyser = analyser;
    state.outStream = dest.stream;
  } catch {
    state.outStream = rawStream;
  }
}

function setInputGain(volume) {
  state.inputVolume = clampVolume(volume);
  writePref('moon_voice_input_volume', state.inputVolume);
  if (state.inputGain) state.inputGain.gain.value = state.inputVolume / 100;
}

function setOutputVolume(volume) {
  state.outputVolume = clampVolume(volume);
  writePref('moon_voice_output_volume', state.outputVolume);
  state.pcs.forEach((entry) => { if (entry.audio) entry.audio.volume = state.outputVolume / 100; });
}

function applyAudioOutput(entry) {
  if (!entry?.audio) return;
  entry.audio.muted = state.deafened;
  entry.audio.volume = state.outputVolume / 100;
  if (state.outputDeviceId && typeof entry.audio.setSinkId === 'function') {
    entry.audio.setSinkId(state.outputDeviceId).catch(() => {});
  }
}

async function acquireMic() {
  const constraints = { audio: true, video: false };
  if (state.inputDeviceId) {
    constraints.audio = { deviceId: { ideal: state.inputDeviceId }, echoCancellation: true, noiseSuppression: true };
  }
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (error) {
    if (state.inputDeviceId) {
      try { return await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {}
    }
    throw error;
  }
}

function applyMuteToTracks() {
  const enabled = !state.muted;
  for (const stream of [state.stream, state.outStream]) {
    if (!stream) continue;
    stream.getAudioTracks().forEach((track) => { track.enabled = enabled; });
  }
}

async function switchInput(deviceId) {
  state.inputDeviceId = String(deviceId || '');
  writePref('moon_voice_input_device', state.inputDeviceId);
  if (!state.joined) return;
  try {
    const nextRaw = await acquireMic();
    const oldRaw = state.stream;
    buildInputGraph(nextRaw);
    const nextTrack = state.outStream?.getAudioTracks?.()[0] || nextRaw.getAudioTracks()[0];
    for (const entry of state.pcs.values()) {
      try {
        const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
        if (sender && nextTrack) await sender.replaceTrack(nextTrack);
      } catch {}
    }
    state.stream = nextRaw;
    applyMuteToTracks();
    if (oldRaw) oldRaw.getTracks().forEach((track) => { try { track.stop(); } catch {} });
    pushLog('input device switched');
    render(true);
  } catch {
    announce('Could not switch microphone.', true);
  }
}

async function selectOutput(deviceId) {
  state.outputDeviceId = String(deviceId || '');
  writePref('moon_voice_output_device', state.outputDeviceId);
  for (const entry of state.pcs.values()) applyAudioOutput(entry);
}

// --- peer connections -------------------------------------------------------
function cleanupPeerConnection(remoteId) {
  const entry = state.pcs.get(remoteId);
  if (entry) {
    try { entry.pc.close(); } catch {}
    if (entry.audio) {
      try { entry.audio.srcObject = null; entry.audio.remove(); } catch {}
    }
    if (entry.sourceNode) { try { entry.sourceNode.disconnect(); } catch {} }
    if (entry.analyser) { try { entry.analyser.disconnect(); } catch {} }
    state.pcs.delete(remoteId);
  }
  state.pendingCandidates.delete(remoteId);
  state.makingOffer.delete(remoteId);
}

async function sendVoiceSignal(to, type, payload) {
  if (!state.joined || !state.room || !state.peerId) return;
  try {
    await api('/api/beta/voice/' + encodeURIComponent(state.room) + '/signal', {
      method: 'POST',
      body: JSON.stringify({ peerId: state.peerId, to, type, payload }),
    });
  } catch {}
}

function attachRemoteAnalyser(entry, stream) {
  if (!stream || entry.analyser) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    // One for all listeners: browsers allow only a few audio contexts per page.
    if (!state.audioCtx && !state.remoteCtx) state.remoteCtx = new Ctx();
    const ctx = state.audioCtx || state.remoteCtx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    entry.sourceNode = source;
    entry.analyser = analyser;
  } catch {}
}

function getOrCreatePeer(remoteId) {
  const existing = state.pcs.get(remoteId);
  if (existing) return existing;
  const pc = new RTCPeerConnection({ iceServers: state.iceServers });
  const audio = document.createElement('audio');
  audio.autoplay = true;
  const container = document.getElementById('moon-voice-audio');
  if (container) container.appendChild(audio);
  applyAudioOutput({ audio });
  if (state.outStream) {
    state.outStream.getTracks().forEach((track) => pc.addTrack(track, state.outStream));
  }
  const ctx = { pc, audio, analyser: null, sourceNode: null };
  pc.onicecandidate = (event) => {
    if (!event.candidate) return;
    sendVoiceSignal(remoteId, 'candidate', {
      candidate: event.candidate.candidate,
      sdpMid: event.candidate.sdpMid,
      sdpMLineIndex: event.candidate.sdpMLineIndex,
    });
  };
  pc.ontrack = (event) => {
    if (event.streams && event.streams[0]) {
      audio.srcObject = event.streams[0];
      applyAudioOutput(ctx);
      attachRemoteAnalyser(ctx, event.streams[0]);
      audio.play().catch(() => {});
    }
  };
  pc.onnegotiationneeded = async () => {
    if (!state.joined) return;
    try {
      state.makingOffer.set(remoteId, true);
      await pc.setLocalDescription();
      await sendVoiceSignal(remoteId, 'offer', {
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp,
      });
    } catch {} finally {
      state.makingOffer.set(remoteId, false);
    }
  };
  pc.onconnectionstatechange = () => {
    const peer = state.peers.get(remoteId);
    if (peer) peer.connectionState = pc.connectionState;
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      cleanupPeerConnection(remoteId);
    }
    emitChange();
  };
  state.pcs.set(remoteId, ctx);
  return ctx;
}

function syncVoiceRoster(peersList) {
  if (!state.joined) return;
  const next = new Map();
  for (const peer of peersList || []) {
    if (peer && peer.peerId) {
      const id = String(peer.peerId);
      if (id === String(state.peerId)) continue;
      const old = state.peers.get(id) || {};
      next.set(id, {
        ...old,
        peerId: id,
        username: String(peer.username || 'User'),
        speaking: Boolean(old.speaking),
      });
    }
  }
  const joinedIds = [...next.keys()].filter((id) => !state.peers.has(id));
  const leftIds = [...state.peers.keys()].filter((id) => !next.has(id));
  state.peers = next;
  for (const id of state.pcs.keys()) {
    if (!next.has(id)) cleanupPeerConnection(id);
  }
  for (const id of next.keys()) {
    if (id !== state.peerId && !state.pcs.has(id)) getOrCreatePeer(id);
  }
  for (const id of joinedIds) pushLog(`peer joined: ${next.get(id).username}`);
  for (const id of leftIds) pushLog(`peer left: ${id}`);
  emitChange();
}

function voiceDeviceId() {
  if (state.deviceId) return state.deviceId;
  let id = readPref('moon_voice_device_id', '');
  if (!id) {
    id = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    writePref('moon_voice_device_id', id);
  }
  state.deviceId = id;
  return id;
}

async function handleVoiceSignal(signal) {
  if (!state.joined || !signal || signal.from === state.peerId) return;
  const idNum = Number(signal.id) || 0;
  // SSE and polling race: dedupe by id set, not a high-water mark, so a
  // lower id arriving second (e.g. an offer) is not dropped.
  if (idNum && state.processedSigIds.has(idNum)) return;
  if (idNum) {
    state.processedSigIds.add(idNum);
    while (state.processedSigIds.size > 1000) {
      state.processedSigIds.delete(state.processedSigIds.values().next().value);
    }
    if (idNum > state.lastSigId) state.lastSigId = idNum;
  }
  const { pc } = getOrCreatePeer(signal.from);
  const polite = String(state.peerId) < String(signal.from);
  try {
    if (signal.type === 'offer' && signal.payload) {
      const collision = state.makingOffer.get(signal.from) || pc.signalingState !== 'stable';
      if (collision && !polite) return;
      await pc.setRemoteDescription(signal.payload);
      await pc.setLocalDescription();
      await sendVoiceSignal(signal.from, 'answer', {
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp,
      });
      const queued = state.pendingCandidates.get(signal.from) || [];
      state.pendingCandidates.delete(signal.from);
      for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => {});
    } else if (signal.type === 'answer' && signal.payload) {
      if (pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(signal.payload);
        const queued = state.pendingCandidates.get(signal.from) || [];
        state.pendingCandidates.delete(signal.from);
        for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => {});
      }
    } else if (signal.type === 'candidate' && signal.payload) {
      if (pc.remoteDescription) {
        await pc.addIceCandidate(signal.payload).catch(() => {});
      } else {
        const queued = state.pendingCandidates.get(signal.from) || [];
        if (queued.length < 64) {
          queued.push(signal.payload);
          state.pendingCandidates.set(signal.from, queued);
        }
      }
    }
  } catch {}
}

async function pollVoiceInbox() {
  if (!state.joined || !state.room || !state.peerId) return;
  try {
    // Lookback window: signals already processed are deduped by id above.
    const since = state.lastSigId > 100 ? state.lastSigId - 100 : 0;
    const data = await api('/api/beta/voice/' + encodeURIComponent(state.room) + '/inbox?peerId=' + encodeURIComponent(state.peerId) + '&since=' + since);
    if (Array.isArray(data.peers)) syncVoiceRoster(data.peers);
    for (const signal of data.signals || []) await handleVoiceSignal(signal);
  } catch (error) {
    if (error?.status === 404) await handleVoiceSessionLost();
  }
}

let sessionRejoining = false;
async function handleVoiceSessionLost() {
  if (sessionRejoining || !state.room || !state.peerId) return;
  sessionRejoining = true;
  const params = {
    room: state.room,
    label: state.label,
    kind: state.kind,
    conversationId: state.conversationId,
    guildId: state.guildId,
    channelId: state.channelId,
  };
  const prevPeerId = state.peerId;
  try {
    await joinRoom(params, { prevPeerId });
  } finally {
    sessionRejoining = false;
  }
}

// --- speaking detection + metrics -------------------------------------------
function rmsFrom(analyser) {
  if (!analyser) return 0;
  try {
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  } catch {
    return 0;
  }
}

function tickSpeaking() {
  if (!state.joined) return;
  let changed = false;
  const selfLevel = rmsFrom(state.inputAnalyser);
  const selfSpeaking = !state.muted && selfLevel > 0.035;
  if (state._selfSpeaking !== selfSpeaking) {
    state._selfSpeaking = selfSpeaking;
    changed = true;
  }
  for (const peer of state.peers.values()) {
    const entry = state.pcs.get(peer.peerId);
    const level = rmsFrom(entry?.analyser);
    const speaking = !state.deafened && level > 0.035;
    if (peer.speaking !== speaking) {
      peer.speaking = speaking;
      changed = true;
    }
  }
  if (state.micTesting) {
    const level = state.micTestAnalyser ? rmsFrom(state.micTestAnalyser) : selfLevel;
    state.micLevel = Math.min(1, level * 4);
    const meter = root?.querySelector('[data-vd="mic-meter"]');
    if (meter) meter.style.width = `${Math.round(state.micLevel * 100)}%`;
  }
  if (changed) {
    const sig = JSON.stringify([selfSpeaking, [...state.peers.values()].map((p) => [p.peerId, p.speaking])]);
    if (sig !== speakingSignature) {
      speakingSignature = sig;
      const detail = publicState();
      window.dispatchEvent(new CustomEvent('moonvoice:change', { detail }));
    }
  }
}

async function tickMetrics() {
  if (!state.joined) return;
  for (const [peerId, entry] of state.pcs) {
    const peer = state.peers.get(peerId);
    if (!peer) continue;
    try {
      const stats = await entry.pc.getStats();
      let rttMs = null;
      let bytes = 0;
      stats.forEach((report) => {
        if (report.type === 'candidate-pair' && report.state === 'succeeded' && (report.nominated || !rttMs)) {
          if (typeof report.currentRoundTripTime === 'number') rttMs = report.currentRoundTripTime * 1000;
        }
        if (report.type === 'inbound-rtp' && report.kind === 'audio' && typeof report.bytesReceived === 'number') {
          bytes += report.bytesReceived;
        }
      });
      const now = Date.now();
      if (peer._lastBytes != null && now > peer._lastTs) {
        const kbps = Math.max(0, ((bytes - peer._lastBytes) * 8) / 1000 / ((now - peer._lastTs) / 1000));
        peer.kbps = Math.round(kbps);
      }
      peer._lastBytes = bytes;
      peer._lastTs = now;
      if (rttMs != null) peer.rttMs = rttMs;
      peer.connectionState = entry.pc.connectionState;
    } catch {}
  }
  if (state.sheetOpen) {
    const metricsList = root?.querySelector('.vd-metrics');
    if (metricsList) metricsList.innerHTML = metricsHtml();
  }
}

function startMicTest() {
  if (state.micTesting) return;
  state.micTesting = true;
  state.micLevel = 0;
  if (state.inputAnalyser) {
    render(true);
    return;
  }
  (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(state.inputDeviceId ? { audio: { deviceId: { ideal: state.inputDeviceId } } } : { audio: true });
      state.micTestStream = stream;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        state.micTestCtx = ctx;
        state.micTestAnalyser = analyser;
      }
      render(true);
    } catch {
      state.micTesting = false;
      render(true);
      announce('Microphone permission is required to test your mic.', true);
    }
  })();
}

function stopMicTest() {
  if (!state.micTesting && !state.micTestStream) return;
  state.micTesting = false;
  state.micLevel = 0;
  if (state.micTestStream) {
    state.micTestStream.getTracks().forEach((track) => { try { track.stop(); } catch {} });
    state.micTestStream = null;
  }
  if (state.micTestCtx) { try { state.micTestCtx.close(); } catch {} state.micTestCtx = null; }
  state.micTestAnalyser = null;
  const meter = root?.querySelector('[data-vd="mic-meter"]');
  if (meter) meter.style.width = '0%';
}

function playSpeakerTest() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) {
    announce('Audio test is not supported in this browser.', true);
    return;
  }
  try {
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 520;
    gain.gain.value = 0.18 * (state.outputVolume / 100);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
    setTimeout(() => { try { ctx.close(); } catch {} }, 900);
  } catch {}
}

async function leave() {
  const oldRoom = state.room;
  const oldPeer = state.peerId;
  state.joined = false;
  state.connecting = false;
  state.kind = null;
  state.conversationId = null;
  state.guildId = null;
  state.channelId = null;
  state.label = '';
  state.room = null;
  state.peerId = null;
  state.muted = false;
  state.deafened = false;
  state.lastSigId = 0;
  state.processedSigIds.clear();
  state._selfSpeaking = false;
  state.peers.clear();
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  if (state.speakTimer) { clearInterval(state.speakTimer); state.speakTimer = null; }
  if (state.statsTimer) { clearInterval(state.statsTimer); state.statsTimer = null; }
  if (state.events) { try { state.events.close(); } catch {} state.events = null; }
  stopMicTest();
  for (const id of [...state.pcs.keys()]) cleanupPeerConnection(id);
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
  closeInputGraph();
  if (state.remoteCtx) { try { state.remoteCtx.close(); } catch {} state.remoteCtx = null; }
  state.sheetOpen = false;
  pushLog('left voice');
  emitChange();
  if (oldRoom && oldPeer) {
    try {
      await fetch('/api/beta/voice/' + encodeURIComponent(oldRoom) + '/leave', {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ peerId: oldPeer }),
      });
    } catch {}
  }
}

async function joinRoom({ room, label, kind, conversationId = null, guildId = null, channelId = null }, { prevPeerId = null } = {}) {
  if (!room) return;
  // A second tap while the first one still connects would join twice.
  if (state.connecting) return;
  if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    announce('WebRTC voice is not supported in this browser.', true);
    return;
  }
  if (state.joined) await leave();
  state.connecting = true;
  emitChange();
  let stream;
  try {
    stream = await acquireMic();
  } catch {
    state.connecting = false;
    emitChange();
    announce('Microphone permission is required for voice.', true);
    return;
  }
  try {
    const ice = await api('/api/beta/voice/ice').catch(() => ({}));
    if (Array.isArray(ice?.iceServers) && ice.iceServers.length) state.iceServers = ice.iceServers;
    const account = await api('/api/account/me').catch(() => ({}));
    const username = account?.user?.displayName || account?.user?.username || 'Web member';
    const body = kind === 'server'
      ? { username, platform: 'web', guildId: String(guildId || ''), channelId: String(channelId || ''), deviceId: voiceDeviceId(), ...(prevPeerId ? { prevPeerId: String(prevPeerId) } : {}) }
      : { username, platform: 'web', guildId: 'dm:' + conversationId, channelId: conversationId, deviceId: voiceDeviceId(), ...(prevPeerId ? { prevPeerId: String(prevPeerId) } : {}) };
    const joined = await api('/api/beta/voice/' + encodeURIComponent(room) + '/join', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    state.stream = stream;
    buildInputGraph(stream);
    state.joined = true;
    state.connecting = false;
    state.kind = kind;
    state.conversationId = conversationId == null ? null : String(conversationId);
    state.guildId = guildId == null ? null : String(guildId);
    state.channelId = channelId == null ? null : String(channelId);
    state.label = String(label || (kind === 'server' ? 'Server voice' : 'Private call'));
    state.room = room;
    state.peerId = joined.peerId;
    state.lastSigId = 0;
    state.processedSigIds.clear();
    state._selfSpeaking = false;
    applyMuteToTracks();
    pushLog(`joined ${label || room}`);
    syncVoiceRoster(joined.peers || []);
    const events = new EventSource('/api/beta/voice/' + encodeURIComponent(room) + '/events?peerId=' + encodeURIComponent(joined.peerId), { withCredentials: true });
    events.onmessage = (message) => {
      try {
        const data = JSON.parse(message.data);
        if ((data.type === 'snapshot' || data.type === 'roster') && Array.isArray(data.peers)) {
          syncVoiceRoster(data.peers);
        } else if (data.type === 'signal' && data.signal) {
          handleVoiceSignal(data.signal);
        }
      } catch {}
    };
    events.onerror = () => { pollVoiceInbox(); };
    state.events = events;
    state.pollTimer = setInterval(pollVoiceInbox, 2500);
    state.speakTimer = setInterval(tickSpeaking, 250);
    state.statsTimer = setInterval(tickMetrics, 3000);
    emitChange();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
    closeInputGraph();
    await leave();
    announce(error.message || 'Could not start the voice call.', true);
  }
}

async function join(conversationId, label) {
  if (!conversationId) return;
  await joinRoom({
    room: roomForConversation(conversationId),
    label: label || 'Private call',
    kind: 'dm',
    conversationId: String(conversationId),
  });
}

async function joinServer({ guildId, channelId, label } = {}) {
  if (!guildId || !channelId) return;
  await joinRoom({
    room: roomForChannel(channelId),
    label: label || 'Server voice',
    kind: 'server',
    guildId: String(guildId),
    channelId: String(channelId),
  });
}

function toggle({ conversationId, label } = {}) {
  if (!conversationId) return;
  if (state.joined && String(state.conversationId) === String(conversationId)) {
    leave();
    return;
  }
  join(conversationId, label);
}

async function toggleMute() {
  if (!state.joined) return;
  state.muted = !state.muted;
  applyMuteToTracks();
  emitChange();
}

async function toggleDeafen() {
  if (!state.joined) return;
  if (!state.deafened) {
    mutedBeforeDeafen = state.muted;
    state.deafened = true;
    state.muted = true;
  } else {
    state.deafened = false;
    state.muted = mutedBeforeDeafen;
  }
  if (state.stream) {
    state.stream.getAudioTracks().forEach((track) => { track.enabled = !state.muted; });
  }
  if (state.outStream) {
    state.outStream.getAudioTracks().forEach((track) => { track.enabled = !state.muted; });
  }
  state.pcs.forEach((entry) => { if (entry.audio) entry.audio.muted = state.deafened; });
  emitChange();
}

async function confirmAndLeave() {
  const label = state.label || 'this call';
  const ok = await confirmAction({
    title: 'Leave voice?',
    body: `Leave ${label} voice? You will stop sending and hearing audio and be removed from the room.`,
    confirmLabel: 'Leave voice',
    danger: true,
  });
  if (ok) await leave();
}

function onClick(event) {
  if (!root?.contains(event.target)) return;
  const nav = event.target.closest?.('[data-vd-nav]');
  if (nav) {
    setSheetOpen(false);
    return;
  }
  const button = event.target.closest?.('[data-vd]');
  if (!button || !root?.contains(button)) return;
  const action = button.dataset.vd;
  if (action === 'mute') void toggleMute();
  else if (action === 'deafen') void toggleDeafen();
  else if (action === 'sheet') setSheetOpen(true);
  else if (action === 'close') setSheetOpen(false);
  else if (action === 'backdrop') {
    if (event.target === button) setSheetOpen(false);
  } else if (action === 'leave') void confirmAndLeave();
  else if (action === 'pref') {
    const key = button.dataset.prefKey;
    if (key in OVERLAY_PREF_DEFAULTS) {
      const current = readOverlayPrefs();
      const next = saveOverlayPrefs({ [key]: !current[key] });
      state._overlayPrefs = next;
      render(true);
    }
  } else if (action === 'pref-set') {
    const key = button.dataset.prefKey;
    const raw = button.dataset.prefValue;
    if (key === 'opacity') {
      const next = saveOverlayPrefs({ opacity: Number(raw) });
      state._overlayPrefs = next;
      render(true);
    } else if (key === 'size') {
      const next = saveOverlayPrefs({ size: raw });
      state._overlayPrefs = next;
      render(true);
    }
  } else if (action === 'mic-test') { if (state.micTesting) stopMicTest(); else startMicTest(); }
  else if (action === 'speaker-test') playSpeakerTest();
}

function onChange(event) {
  const target = event.target;
  if (!target || !root?.contains(target)) return;
  if (target.matches?.('[data-vd-range]')) {
    const which = target.dataset.vdRange;
    if (which === 'input') {
      setInputGain(target.value);
      const out = root.querySelector('#vd-invol-out');
      if (out) out.textContent = `${state.inputVolume}%`;
    } else if (which === 'output') {
      setOutputVolume(target.value);
      const out = root.querySelector('#vd-outvol-out');
      if (out) out.textContent = `${state.outputVolume}%`;
    }
    return;
  }
  if (target.matches?.('select[data-vd="output"]')) {
    selectOutput(target.value);
  } else if (target.matches?.('select[data-vd="input"]')) {
    void switchInput(target.value);
  }
}

function onInput(event) {
  const target = event.target;
  if (!target || !root?.contains(target)) return;
  if (!target.matches?.('[data-vd-range]')) return;
  if (target.dataset.vdRange === 'input') {
    setInputGain(target.value);
    const out = root.querySelector('#vd-invol-out');
    if (out) out.textContent = `${state.inputVolume}%`;
  } else {
    setOutputVolume(target.value);
    const out = root.querySelector('#vd-outvol-out');
    if (out) out.textContent = `${state.outputVolume}%`;
  }
}

function onKeyDown(event) {
  if (state.joined && (event.ctrlKey || event.metaKey) && !event.altKey && String(event.key).toLowerCase() === 'm') {
    const target = event.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    if (!typing) {
      event.preventDefault();
      if (event.shiftKey) void toggleDeafen();
      else void toggleMute();
      return;
    }
  }
  if (!state.sheetOpen) return;
  // A shared confirm/overlay dialog owns Escape and Tab while it is open.
  if (document.querySelector('.ds-overlay-backdrop, .ds-overlay')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    setSheetOpen(false);
    return;
  }
  if (event.key !== 'Tab') return;
  const panel = root?.querySelector('[data-vd-panel]');
  if (!panel) return;
  const focusables = Array.from(panel.querySelectorAll('button, select, input, [href], [tabindex]:not([tabindex="-1"])'))
    .filter((element) => !element.disabled);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey) {
    if (document.activeElement === first || !panel.contains(document.activeElement)) {
      event.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !panel.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  }
}

function mount() {
  if (!ENABLED) return;
  root = document.createElement('div');
  root.id = 'moon-voice-dock';
  document.body.appendChild(root);
  const audio = document.createElement('div');
  audio.id = 'moon-voice-audio';
  audio.className = 'vd-audio';
  audio.setAttribute('aria-hidden', 'true');
  document.body.appendChild(audio);
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', () => {
    if (!state.joined) return;
    const room = state.room;
    const peerId = state.peerId;
    if (!room || !peerId) return;
    try {
      navigator.sendBeacon?.(
        '/api/beta/voice/' + encodeURIComponent(room) + '/leave',
        new Blob([JSON.stringify({ peerId })], { type: 'application/json' })
      );
    } catch {}
  });
  render();
}

if (ENABLED) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
}

// The parent SPA owns the call when /messages is embedded in Chat.
if (!IS_EMBEDDED && ENABLED) {
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data || {};
    if (data.type !== 'moonvoice:toggle') return;
    toggle({ conversationId: data.conversationId, label: data.label });
  });
}

if (IS_EMBEDDED) {
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data || {};
    if (data.type !== 'moonvoice:state') return;
    window.dispatchEvent(new CustomEvent('moonvoice:change', { detail: data.state || {} }));
  });
}

window.MoonVoiceDock = {
  enabled: ENABLED,
  embedded: IS_EMBEDDED,
  toggle,
  join,
  joinServer,
  leave,
  toggleMute,
  toggleDeafen,
  openSheet: () => setSheetOpen(true),
  state: publicState,
};
