// C7/A2: gated web voice dock over the existing P2P voice stack.
//
// Reuses the same /api/beta/voice rooms, signals and SSE feed as
// messages.js; it does not add a server protocol. The full beta-shell port
// (Discord bridge, PiP/edge-snap/opacity overlay, stage controls) remains
// out of scope for this release and is reported to the merger.
//
// Flag: ?voiceDock=0 disables it, ?voiceDock=1 forces it, otherwise
// localStorage.moon_voice_dock === 'off' is the kill switch. Default on.

import { escapeHtml } from './render-safe.js';

const IS_EMBEDDED = typeof window !== 'undefined' && window.parent !== window;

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

const state = {
  joined: false,
  conversationId: null,
  label: '',
  room: null,
  peerId: null,
  stream: null,
  muted: false,
  deafened: false,
  outputDeviceId: '',
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  peers: new Map(),
  pcs: new Map(),
  pendingCandidates: new Map(),
  makingOffer: new Map(),
  events: null,
  pollTimer: null,
  lastSigId: 0,
  connecting: false,
  sheetOpen: false,
};

let root = null;
let sheetOpener = null;
let lastRenderSignature = '';
let mutedBeforeDeafen = false;

function publicState() {
  return {
    active: state.joined,
    conversationId: state.conversationId,
    label: state.label,
    room: state.room,
    muted: state.muted,
    deafened: state.deafened,
    connecting: state.connecting,
    count: state.peers.size,
    peers: [...state.peers.values()].map((peer) => ({
      peerId: String(peer.peerId || ''),
      username: String(peer.username || 'User'),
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

function roomForConversation(conversationId) {
  return 'vc-' + String(conversationId || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 29);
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
  if (state.connecting) return 'Connecting...';
  if (state.deafened) return `Deafened - ${state.peers.size} in room`;
  if (state.muted) return `Muted - ${state.peers.size} in room`;
  return `Connected - ${state.peers.size} in room`;
}

function dockHtml() {
  const label = state.label || 'Private call';
  return `
    <div class="vd-dock" role="region" aria-label="Voice room controls">
      <span class="vd-live" aria-hidden="true"></span>
      <span class="vd-meta">
        <b>${escapeHtml(label)} voice</b>
        <span class="vd-status">${escapeHtml(statusText())}</span>
      </span>
      <span class="vd-actions">
        <button type="button" class="btn btn-secondary btn-sm vd-44" data-vd="mute" aria-pressed="${state.muted}" aria-label="${state.muted ? 'Unmute microphone' : 'Mute microphone'}">${state.muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" class="btn btn-ghost btn-sm vd-44" data-vd="deafen" aria-pressed="${state.deafened}" aria-label="${state.deafened ? 'Undeafen' : 'Deafen'}">${state.deafened ? 'Undeafen' : 'Deafen'}</button>
        <button type="button" class="btn btn-ghost btn-sm vd-44" data-vd="sheet" aria-label="Open ${escapeHtml(label)} voice room" aria-expanded="${state.sheetOpen}">Room</button>
        <button type="button" class="btn btn-ghost btn-sm vd-44 vd-danger" data-vd="leave" aria-label="Leave ${escapeHtml(label)} voice">Leave</button>
      </span>
    </div>`;
}

function sheetHtml() {
  const label = state.label || 'Private call';
  const peers = [...state.peers.values()];
  return `
    <div class="vd-backdrop${state.sheetOpen ? ' is-open' : ''}" data-vd="backdrop">
      <div class="vd-sheet" role="dialog" aria-modal="true" aria-labelledby="vd-sheet-title" data-vd-panel>
        <div class="vd-sheet-head">
          <h2 id="vd-sheet-title">${escapeHtml(label)} voice</h2>
          <button type="button" class="icbtn vd-close" data-vd="close" aria-label="Close voice room">&#215;</button>
        </div>
        <div class="vd-sheet-body">
          <p class="vd-kicker">Participants</p>
          <ul class="vd-peers">
            <li><span class="vd-avatar" aria-hidden="true">${escapeHtml((label[0] || '?').toUpperCase())}</span><span class="vd-peer-main"><b>You</b><span class="vd-muted">${state.deafened ? 'Deafened' : state.muted ? 'Muted' : 'Live'}</span></span><span class="chip chip-brand">You</span></li>
            ${peers.map((peer) => `<li><span class="vd-avatar" aria-hidden="true">${escapeHtml(String(peer.username || 'U')[0].toUpperCase())}</span><span class="vd-peer-main"><b>${escapeHtml(peer.username || 'User')}</b><span class="vd-muted">${peer.speaking ? 'Speaking now' : 'Listening'}</span></span></li>`).join('')}
          </ul>
          <div class="vd-row-actions">
            <button type="button" class="btn btn-secondary vd-44" data-vd="mute" aria-pressed="${state.muted}">${state.muted ? 'Unmute' : 'Mute'}</button>
            <button type="button" class="btn btn-secondary vd-44" data-vd="deafen" aria-pressed="${state.deafened}">${state.deafened ? 'Undeafen' : 'Deafen'}</button>
          </div>
          <p class="vd-kicker">Output device</p>
          <label class="vd-field" for="vd-output">
            <span class="vd-sr">Output device</span>
            <select id="vd-output" data-vd="output">
              <option value="">${state.outputDeviceId ? 'System default' : 'System default'}</option>
            </select>
          </label>
          <p class="vd-help">Leaving voice removes you from ${escapeHtml(label)}. The server voice channel and Discord bridge are not part of this web dock yet; use the Flutter app or Discord for those rooms.</p>
          <div class="vd-leave-wrap">
            <button type="button" class="btn btn-secondary block vd-danger vd-44" data-vd="leave">Leave voice</button>
            <button type="button" class="btn btn-ghost block vd-44" data-vd="close">Close</button>
          </div>
        </div>
      </div>
    </div>`;
}

function render(force = false) {
  if (!root || !ENABLED) return;
  const signature = JSON.stringify(publicState()) + (state.sheetOpen ? ':sheet' : '');
  if (!force && signature === lastRenderSignature) return;
  lastRenderSignature = signature;
  root.innerHTML = state.joined ? dockHtml() + sheetHtml() : '';
  if (state.sheetOpen) hydrateOutputDevices();
}

async function hydrateOutputDevices() {
  const select = root?.querySelector('[data-vd="output"]');
  if (!select || select.dataset.loaded === '1') return;
  select.dataset.loaded = '1';
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === 'audiooutput');
    select.innerHTML = '<option value="">System default</option>' + devices
      .map((device) => `<option value="${escapeHtml(device.deviceId)}">${escapeHtml(device.label || 'Audio output')}</option>`)
      .join('');
    if (state.outputDeviceId) select.value = state.outputDeviceId;
  } catch {}
}

function setSheetOpen(open) {
  if (open === state.sheetOpen) return;
  state.sheetOpen = open;
  if (open) sheetOpener = document.activeElement;
  render();
  if (open) {
    root?.querySelector('[data-vd="close"]')?.focus();
  } else if (sheetOpener && sheetOpener.isConnected) {
    try { sheetOpener.focus({ preventScroll: true }); } catch {}
  }
}

// --- peer connections -------------------------------------------------------
function cleanupPeerConnection(remoteId) {
  const entry = state.pcs.get(remoteId);
  if (entry) {
    try { entry.pc.close(); } catch {}
    if (entry.audio) {
      try { entry.audio.srcObject = null; entry.audio.remove(); } catch {}
    }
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

function getOrCreatePeer(remoteId) {
  const existing = state.pcs.get(remoteId);
  if (existing) return existing;
  const pc = new RTCPeerConnection({ iceServers: state.iceServers });
  const audio = document.createElement('audio');
  audio.autoplay = true;
  audio.muted = state.deafened;
  const container = document.getElementById('moon-voice-audio');
  if (container) container.appendChild(audio);
  if (state.outputDeviceId && typeof audio.setSinkId === 'function') {
    audio.setSinkId(state.outputDeviceId).catch(() => {});
  }
  if (state.stream) {
    state.stream.getTracks().forEach((track) => pc.addTrack(track, state.stream));
  }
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
      audio.muted = state.deafened;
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
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      cleanupPeerConnection(remoteId);
    }
  };
  const ctx = { pc, audio };
  state.pcs.set(remoteId, ctx);
  return ctx;
}

function syncVoiceRoster(peersList) {
  if (!state.joined) return;
  const next = new Map();
  for (const peer of peersList || []) {
    if (peer && peer.peerId) next.set(String(peer.peerId), peer);
  }
  state.peers = next;
  for (const id of state.pcs.keys()) {
    if (!next.has(id)) cleanupPeerConnection(id);
  }
  for (const id of next.keys()) {
    if (id !== state.peerId && !state.pcs.has(id)) getOrCreatePeer(id);
  }
  emitChange();
}

async function handleVoiceSignal(signal) {
  if (!state.joined || !signal || signal.from === state.peerId) return;
  const idNum = Number(signal.id) || 0;
  if (idNum && idNum <= state.lastSigId) return;
  if (idNum) state.lastSigId = idNum;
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
    const data = await api('/api/beta/voice/' + encodeURIComponent(state.room) + '/inbox?peerId=' + encodeURIComponent(state.peerId) + '&since=' + state.lastSigId);
    if (Array.isArray(data.peers)) syncVoiceRoster(data.peers);
    for (const signal of data.signals || []) await handleVoiceSignal(signal);
  } catch {}
}

async function leave() {
  const oldRoom = state.room;
  const oldPeer = state.peerId;
  state.joined = false;
  state.connecting = false;
  state.conversationId = null;
  state.label = '';
  state.room = null;
  state.peerId = null;
  state.muted = false;
  state.deafened = false;
  state.lastSigId = 0;
  state.peers.clear();
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  if (state.events) { try { state.events.close(); } catch {} state.events = null; }
  for (const id of [...state.pcs.keys()]) cleanupPeerConnection(id);
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
  state.sheetOpen = false;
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

async function join(conversationId, label) {
  if (!conversationId) return;
  if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    announce('WebRTC voice is not supported in this browser.', true);
    return;
  }
  if (state.joined) await leave();
  state.connecting = true;
  emitChange();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    state.connecting = false;
    emitChange();
    announce('Microphone permission is required for voice.', true);
    return;
  }
  const room = roomForConversation(conversationId);
  try {
    const ice = await api('/api/beta/voice/ice').catch(() => ({}));
    if (Array.isArray(ice?.iceServers) && ice.iceServers.length) state.iceServers = ice.iceServers;
    const account = await api('/api/account/me').catch(() => ({}));
    const username = account?.user?.displayName || account?.user?.username || 'Web member';
    const joined = await api('/api/beta/voice/' + encodeURIComponent(room) + '/join', {
      method: 'POST',
      body: JSON.stringify({
        username,
        platform: 'web',
        guildId: 'dm:' + conversationId,
        channelId: conversationId,
      }),
    });
    state.joined = true;
    state.connecting = false;
    state.conversationId = String(conversationId);
    state.label = String(label || 'Private call');
    state.room = room;
    state.peerId = joined.peerId;
    state.stream = stream;
    state.lastSigId = 0;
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
    state.events = events;
    state.pollTimer = setInterval(pollVoiceInbox, 2500);
    emitChange();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    await leave();
    announce(error.message || 'Could not start the voice call.', true);
  }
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
  if (state.stream) {
    state.stream.getAudioTracks().forEach((track) => { track.enabled = !state.muted; });
  }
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
  state.pcs.forEach((entry) => { if (entry.audio) entry.audio.muted = state.deafened; });
  emitChange();
}

async function selectOutput(deviceId) {
  state.outputDeviceId = String(deviceId || '');
  for (const entry of state.pcs.values()) {
    if (entry.audio && typeof entry.audio.setSinkId === 'function') {
      try { await entry.audio.setSinkId(state.outputDeviceId); } catch {}
    }
  }
  render();
}

function onClick(event) {
  const button = event.target.closest?.('[data-vd]');
  if (!button || !root?.contains(button)) return;
  const action = button.dataset.vd;
  if (action === 'mute') void toggleMute();
  else if (action === 'deafen') void toggleDeafen();
  else if (action === 'sheet') setSheetOpen(true);
  else if (action === 'close') setSheetOpen(false);
  else if (action === 'backdrop') {
    if (event.target === button) setSheetOpen(false);
  } else if (action === 'leave') void leave();
  else if (action === 'output') {
    selectOutput(button.value);
  }
}

function onKeyDown(event) {
  if (!state.sheetOpen) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    setSheetOpen(false);
    return;
  }
  if (event.key !== 'Tab') return;
  const panel = root?.querySelector('[data-vd-panel]');
  if (!panel) return;
  const focusables = Array.from(panel.querySelectorAll('button, select, [href], [tabindex]:not([tabindex="-1"])'))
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
  root.addEventListener('change', onClick);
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
  leave,
  toggleMute,
  toggleDeafen,
  state: publicState,
};
