/* MoonStomper Messages: app-account DMs and group chats. */
import { escapeHtml } from './js/render-safe.js';
import { confirmAction, moreMenu } from './js/ui-kit.js';
import { parseDateMs, sortNewestFirst } from './modules/dateSort.js';

const $ = (id) => document.getElementById(id);
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
const QUICK_REACTIONS = ['\u{1F44D}', '\u2764\uFE0F', '\u{1F602}', '\u{1F62E}', '\u{1F622}', '\u{1F525}', '\u{1F389}', '\u{1F440}'];
const COMPOSER_EMOJI = [
  '\u{1F44D}', '\u2764\uFE0F', '\u{1F602}', '\u{1F62E}', '\u{1F622}', '\u{1F525}', '\u{1F389}', '\u{1F440}',
  '\u{1F60A}', '\u{1F60E}', '\u{1F914}', '\u{1F644}', '\u{1F62D}', '\u{1F621}', '\u{1F929}', '\u{1F970}',
  '\u{1F44F}', '\u{1F64C}', '\u{1F440}', '\u{1F4AA}', '\u{1F91D}', '\u270C\uFE0F', '\u{1F44B}', '\u{1F64F}',
  '\u{1F3AE}', '\u{1F3C6}', '\u{1F525}', '\u2728', '\u{1F48E}', '\u{1F680}', '\u{1F319}', '\u{1F30C}'
];

let addMemberOpen = false;
let addMemberSearchTimer = null;

const state = {
  me: null,
  conversations: [],
  activeId: null,
  activeConversation: null,
  members: [],
  myRole: null,
  messages: [],
  hasMore: false,
  filter: 'all',
  search: '',
  historyDepth: 0,
  selected: new Set(),
  replyTo: null,
  editing: null,
  pendingAttachments: [],
  sending: false,
  ws: null,
  wsAttempts: 0,
  wsWasOpen: false,
  wsTimer: null,
  wsPingTimer: null,
  typingUsers: new Map(),
  typingTimers: new Map(),
  presence: new Map(),
  detailsMedia: [],
  detailsPins: [],
  detailsLoadedFor: null,
  blocks: new Set(),
  modalClose: null,
  typingSentAt: 0,
  typingStopTimer: null,
  lastTypingSent: 0,
  voice: null,
  dockRemote: null,
  vc: {
    joined: false,
    conversationId: null,
    room: null,
    peerId: null,
    stream: null,
    muted: false,
    deafened: false,
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    peers: new Map(),
    pcs: new Map(),
    pendingCandidates: new Map(),
    makingOffer: new Map(),
    events: null,
    pollTimer: null,
    lastSigId: 0,
    seenSigIds: new Set()
  },
  scrollUnread: 0,
  searchTimer: null
};

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    try { window.lucide.createIcons(); } catch (e) { /* ignore */ }
  }
}

function toast(message, variant) {
  const container = $('toast-container');
  if (!container) return;
  const node = document.createElement('div');
  node.className = 'msg-toast' + (variant ? ' is-' + variant : '');
  node.textContent = message;
  container.appendChild(node);
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 250);
  }, 3600);
}

async function api(path, options) {
  const opts = Object.assign({ credentials: 'same-origin' }, options || {});
  if (opts.body && !(opts.body instanceof FormData) && !opts.headers) {
    opts.headers = { 'Content-Type': 'application/json' };
  }
  const response = await fetch(path, opts).catch((cause) => {
    if (cause?.name === 'AbortError') throw cause;
    throw new Error('No connection. Check your internet and try again.');
  });
  let data = {};
  try { data = await response.json(); } catch (e) { /* empty body */ }
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong. Please try again.');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function show(el, visible) {
  if (!el) return;
  el.classList.toggle('hidden', !visible);
}

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase();
}

function safeHttpUrl(value) {
  const url = String(value || '').trim();
  return /^https?:\/\//i.test(url) ? url : '';
}

function safeAttachmentUrl(value) {
  const url = String(value || '').trim();
  if (/^\/api\/messages\/attachments\/[a-zA-Z0-9-]+\/file$/.test(url)) return url;
  return safeHttpUrl(url);
}

function avatarMarkup(user, extraClass) {
  const name = (user && (user.displayName || user.username)) || '?';
  const avatar = safeHttpUrl(user && user.avatar);
  const inner = avatar
    ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" />`
    : escapeHtml(initials(name));
  return `<span class="msg-avatar${extraClass ? ' ' + extraClass : ''}">${inner}</span>`;
}

function presenceClass(status) {
  return status === 'online' ? 'online' : status === 'idle' ? 'idle' : 'offline';
}

function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    return '';
  }
}

function formatDay(ts) {
  if (!ts) return '';
  const date = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(date, today)) return 'Today';
  if (same(date, yesterday)) return 'Yesterday';
  try {
    return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  } catch (e) {
    return '';
  }
}

function formatRelative(ts) {
  if (!ts) return '';
  const delta = Math.max(0, Date.now() - Number(ts));
  if (delta < 60000) return 'now';
  if (delta < 3600000) return Math.floor(delta / 60000) + 'm';
  if (delta < 86400000) return Math.floor(delta / 3600000) + 'h';
  if (delta < 7 * 86400000) return Math.floor(delta / 86400000) + 'd';
  try { return new Date(Number(ts)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch (e) { return ''; }
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return value + ' B';
  if (value < 1048576) return (value / 1024).toFixed(1) + ' KB';
  return (value / 1048576).toFixed(1) + ' MB';
}

function linkify(text) {
  return escapeHtml(text).replace(/https?:\/\/[^\s<]+/g, (url) => {
    const trailing = url.match(/[.,!?)]+$/);
    const clean = trailing ? url.slice(0, -trailing[0].length) : url;
    const suffix = trailing ? trailing[0] : '';
    return `<a class="msg-link" href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${suffix}`;
  });
}

function conversationName(conv) {
  return (conv && (conv.title || conv.name)) || 'Conversation';
}

function conversationPreview(conv) {
  const last = conv && conv.lastMessage;
  if (!last) return 'No messages yet';
  if (last.deleted || last.kind === 'deleted') return 'Message deleted';
  const prefix = String(last.senderId) === String(state.me && state.me.discordUserId) ? 'You: ' : '';
  if (last.content) return prefix + last.content.replace(/\s+/g, ' ').slice(0, 90);
  if (last.kind === 'image' || last.kind === 'mixed') return prefix + 'Photo';
  if (last.kind === 'video') return prefix + 'Video';
  if (last.kind === 'audio') return prefix + 'Voice message';
  if (last.kind === 'file') return prefix + 'File';
  return prefix + 'Message';
}

function totalUnread() {
  return state.conversations.reduce((sum, conv) => sum + (Number(conv.unreadCount) || 0), 0);
}

function setTitleUnread() {
  const unread = totalUnread();
  document.title = (unread > 0 ? '(' + unread + ') ' : '') + 'Messages \u00B7 MoonStomper';
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'ms-dm-unread', unread }, '*');
    }
  } catch (e) { /* ignore */ }
}

function setConnStatus(label, kind) {
  const el = $('msg-conn-status');
  if (!el) return;
  el.textContent = label;
  el.classList.toggle('is-live', kind === 'live');
  el.classList.toggle('is-down', kind === 'down');
}

function conversationById(id) {
  return state.conversations.find(conv => String(conv.id) === String(id)) || null;
}

function upsertConversation(conv) {
  if (!conv) return;
  const index = state.conversations.findIndex(item => String(item.id) === String(conv.id));
  if (index >= 0) {
    state.conversations[index] = Object.assign({}, state.conversations[index], conv);
  } else {
    state.conversations.unshift(conv);
  }
  sortConversations();
  renderConversationList();
  setTitleUnread();
}

function removeConversation(id) {
  state.conversations = state.conversations.filter(conv => String(conv.id) !== String(id));
  renderConversationList();
  setTitleUnread();
}

function conversationTimeMs(conv) {
  const raw = (conv && conv.lastMessage && (conv.lastMessage.createdAt ?? conv.lastMessage.created_at))
    ?? (conv && (conv.updatedAt ?? conv.updated_at)) ?? 0;
  return parseDateMs(raw) ?? 0;
}

function sortConversations() {
  state.conversations = sortNewestFirst(
    state.conversations,
    conversationTimeMs,
    (conv) => String(conv?.id ?? '')
  );
}

function renderConversationList() {
  const list = $('conversation-list');
  if (!list) return;
  const search = state.search.trim().toLowerCase();
  const items = state.conversations.filter((conv) => {
    if (state.filter !== 'all' && conv.type !== state.filter) return false;
    if (!search) return true;
    return conversationName(conv).toLowerCase().includes(search)
      || String(conv.otherUser && conv.otherUser.username || '').toLowerCase().includes(search);
  });

  if (!items.length) {
    list.innerHTML = `<p class="conv-empty">${state.conversations.length
      ? 'No conversations match that filter or search.'
      : 'No messages yet'}</p>
      ${state.conversations.length
        ? '<button type="button" class="msg-btn" id="clear-conv-filters">Clear search and filters</button>'
        : '<button type="button" class="msg-btn" id="conv-empty-new">Start a message</button>'}`;
    const emptyNew = $('conv-empty-new');
    if (emptyNew) emptyNew.addEventListener('click', openNewDM);
    return;
  }

  list.innerHTML = items.map((conv) => {
    const active = String(conv.id) === String(state.activeId);
    const other = conv.otherUser;
    const status = other ? state.presence.get(String(other.id)) : null;
    const dot = other
      ? `<span class="presence-dot ${presenceClass(status)}"></span>`
      : '';
    const avatar = avatarMarkup(other || { displayName: conversationName(conv), avatar: conv.avatar });
    const unread = Number(conv.unreadCount) || 0;
    return `<button type="button" class="conv-item${active ? ' is-active' : ''}" data-conv="${escapeHtml(conv.id)}" aria-current="${active ? 'true' : 'false'}">
      <span class="conv-avatar-wrap">${avatar}${dot}</span>
      <span class="conv-main">
        <span class="conv-top">
          <strong>${escapeHtml(conversationName(conv))}</strong>
          <span class="conv-time">${escapeHtml(formatRelative((conv.lastMessage && conv.lastMessage.createdAt) || conv.updatedAt))}</span>
        </span>
        <span class="conv-bottom">
          <span class="conv-preview">${escapeHtml(conversationPreview(conv))}</span>
          ${unread ? `<span class="conv-badge">${unread > 99 ? '99+' : unread}</span>` : ''}
        </span>
      </span>
    </button>`;
  }).join('');
  refreshIcons();
}

async function loadBlocks() {
  try {
    const data = await api('/api/messages/blocks');
    state.blocks = new Set((Array.isArray(data.blocks) ? data.blocks : [])
      .map(item => String(item.userId || item.id || ''))
      .filter(Boolean));
  } catch (e) {
    // Block state only affects the details button; leave the page usable.
  }
}

async function blockUser(userId) {
  if (!userId) return;
  try {
    await api('/api/messages/blocks/' + encodeURIComponent(userId), { method: 'POST' });
    state.blocks.add(String(userId));
    renderDetails();
    toast('Blocked. You can no longer message each other.');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function unblockUser(userId) {
  if (!userId) return;
  try {
    await api('/api/messages/blocks/' + encodeURIComponent(userId), { method: 'DELETE' });
    state.blocks.delete(String(userId));
    renderDetails();
    toast('Unblocked.');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function loadConversations() {
  const list = $('conversation-list');
  if (list && !state.conversations.length) {
    list.innerHTML = Array.from({ length: 5 }, () => `<div class="msg-skeleton-conv" aria-hidden="true">
      <div class="msg-skeleton msg-skeleton-avatar"></div>
      <div class="msg-skeleton-lines">
        <div class="msg-skeleton msg-skeleton-line short"></div>
        <div class="msg-skeleton msg-skeleton-line"></div>
      </div>
    </div>`).join('');
  }
  const data = await api('/api/messages/conversations');
  state.conversations = Array.isArray(data.conversations) ? data.conversations : [];
  sortConversations();
  renderConversationList();
  setTitleUnread();
}

function renderMe() {
  if (!state.me) return;
  const avatar = $('msg-me-avatar');
  if (avatar) avatar.innerHTML = avatarMarkup(state.me).replace(/^<span[^>]*>|<\/span>$/g, '');
  const name = $('msg-me-name');
  if (name) name.textContent = state.me.displayName || state.me.username || 'Account';
}

function privateVoiceRoom(conversationId) {
  return 'vc-' + String(conversationId || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 29);
}

function parentVoiceDock() {
  if (window.parent === window) return null;
  try {
    const dock = window.parent.MoonVoiceDock;
    return dock && dock.enabled ? dock : null;
  } catch {
    return null;
  }
}

function voiceDockState() {
  // C7: when the gated dock owns the call, this page only mirrors its
  // state into the header button. Embedded in Chat, the parent SPA owns it.
  if (parentVoiceDock()) return state.dockRemote || null;
  const dock = window.MoonVoiceDock;
  if (dock && dock.enabled) return dock.state();
  return null;
}

function updateVoiceDockButton() {
  const btn = $('chat-vc-btn');
  const bar = $('dm-voice-bar');
  if (bar) show(bar, false);
  if (!btn) return;
  const dock = voiceDockState() || {};
  const activeHere = dock.active && String(dock.conversationId) === String(state.activeId);
  btn.classList.toggle('is-vc-active', Boolean(activeHere));
  btn.title = activeHere ? 'Leave voice call' : 'Start or join voice call';
}

function updatePrivateVoiceUi() {
  const bar = $('dm-voice-bar');
  const btn = $('chat-vc-btn');
  const statusEl = $('dm-voice-status');
  const peersEl = $('dm-voice-peers');
  const titleEl = $('dm-voice-title');
  const muteBtn = $('dm-vc-mute');
  const deafBtn = $('dm-vc-deafen');
  if (parentVoiceDock() || window.MoonVoiceDock?.enabled) {
    updateVoiceDockButton();
    return;
  }
  const vc = state.vc;
  const activeHere = vc.joined && String(vc.conversationId) === String(state.activeId);
  if (btn) {
    btn.classList.toggle('is-vc-active', activeHere);
    btn.title = activeHere ? 'Leave P2P voice call' : 'Start or join P2P voice call';
  }
  if (!bar) return;
  show(bar, vc.joined);
  if (!vc.joined) return;
  const conv = conversationById(vc.conversationId) || state.activeConversation;
  if (titleEl) titleEl.textContent = 'P2P Voice · ' + (conv ? conversationName(conv) : 'Private Call');
  if (statusEl) {
    const count = vc.peers.size;
    statusEl.textContent = vc.deafened
      ? `Deafened · ${count} in call`
      : vc.muted
        ? `Muted · ${count} in call`
        : `Connected P2P · ${count} in call`;
  }
  if (peersEl) {
    peersEl.innerHTML = [...vc.peers.values()]
      .map(p => `<span class="dm-voice-peer-pill">${escapeHtml(p.username || 'User')}${String(p.peerId) === String(vc.peerId) ? ' (you)' : ''}</span>`)
      .join('');
  }
  if (muteBtn) muteBtn.textContent = vc.muted ? 'Unmute' : 'Mute';
  if (deafBtn) deafBtn.textContent = vc.deafened ? 'Undeafen' : 'Deafen';
}

function cleanupPeerConnection(remoteId) {
  const vc = state.vc;
  const entry = vc.pcs.get(remoteId);
  if (entry) {
    try { entry.pc.close(); } catch {}
    if (entry.audio) {
      try { entry.audio.srcObject = null; entry.audio.remove(); } catch {}
    }
    vc.pcs.delete(remoteId);
  }
  vc.pendingCandidates.delete(remoteId);
  vc.makingOffer.delete(remoteId);
}

async function sendVoiceSignal(to, type, payload) {
  const vc = state.vc;
  if (!vc.joined || !vc.room || !vc.peerId) return;
  try {
    await api('/api/beta/voice/' + encodeURIComponent(vc.room) + '/signal', {
      method: 'POST',
      body: JSON.stringify({ peerId: vc.peerId, to, type, payload })
    });
  } catch {}
}

function getOrCreatePeer(remoteId) {
  const vc = state.vc;
  const existing = vc.pcs.get(remoteId);
  if (existing) return existing;
  const pc = new RTCPeerConnection({ iceServers: vc.iceServers });
  const audio = document.createElement('audio');
  audio.autoplay = true;
  audio.muted = vc.deafened;
  const container = $('dm-voice-audio');
  if (container) container.appendChild(audio);

  if (vc.stream) {
    vc.stream.getTracks().forEach(track => pc.addTrack(track, vc.stream));
  }
  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      sendVoiceSignal(remoteId, 'candidate', {
        candidate: ev.candidate.candidate,
        sdpMid: ev.candidate.sdpMid,
        sdpMLineIndex: ev.candidate.sdpMLineIndex
      });
    }
  };
  pc.ontrack = (ev) => {
    if (ev.streams && ev.streams[0]) {
      audio.srcObject = ev.streams[0];
      audio.muted = vc.deafened;
      audio.play().catch(() => {});
    }
  };
  pc.onnegotiationneeded = async () => {
    if (!vc.joined) return;
    try {
      vc.makingOffer.set(remoteId, true);
      await pc.setLocalDescription();
      await sendVoiceSignal(remoteId, 'offer', {
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp
      });
    } catch {} finally {
      vc.makingOffer.set(remoteId, false);
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      cleanupPeerConnection(remoteId);
    }
  };
  const ctx = { pc, audio };
  vc.pcs.set(remoteId, ctx);
  return ctx;
}

function syncVoiceRoster(peersList) {
  const vc = state.vc;
  if (!vc.joined) return;
  const next = new Map();
  for (const p of peersList || []) {
    if (p && p.peerId) next.set(String(p.peerId), p);
  }
  vc.peers = next;
  for (const id of vc.pcs.keys()) {
    if (!next.has(id)) cleanupPeerConnection(id);
  }
  for (const id of next.keys()) {
    if (id !== vc.peerId && !vc.pcs.has(id)) {
      getOrCreatePeer(id);
    }
  }
  updatePrivateVoiceUi();
}

async function handleVoiceSignal(sig) {
  const vc = state.vc;
  if (!vc.joined || !sig || sig.from === vc.peerId) return;
  const idNum = Number(sig.id) || 0;
  // Signals can arrive out of order, so remember the ones already handled.
  if (idNum) {
    if (vc.seenSigIds.has(idNum)) return;
    vc.seenSigIds.add(idNum);
    while (vc.seenSigIds.size > 1000) vc.seenSigIds.delete(vc.seenSigIds.values().next().value);
    vc.lastSigId = Math.max(vc.lastSigId, idNum);
  }
  const { pc } = getOrCreatePeer(sig.from);
  const polite = String(vc.peerId) < String(sig.from);
  try {
    if (sig.type === 'offer' && sig.payload) {
      const offerCollision = vc.makingOffer.get(sig.from) || pc.signalingState !== 'stable';
      if (offerCollision && !polite) return;
      await pc.setRemoteDescription(sig.payload);
      await pc.setLocalDescription();
      await sendVoiceSignal(sig.from, 'answer', {
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp
      });
      const q = vc.pendingCandidates.get(sig.from) || [];
      vc.pendingCandidates.delete(sig.from);
      for (const c of q) await pc.addIceCandidate(c).catch(() => {});
    } else if (sig.type === 'answer' && sig.payload) {
      if (pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(sig.payload);
        const q = vc.pendingCandidates.get(sig.from) || [];
        vc.pendingCandidates.delete(sig.from);
        for (const c of q) await pc.addIceCandidate(c).catch(() => {});
      }
    } else if (sig.type === 'candidate' && sig.payload) {
      if (pc.remoteDescription) {
        await pc.addIceCandidate(sig.payload).catch(() => {});
      } else {
        const q = vc.pendingCandidates.get(sig.from) || [];
        if (q.length < 64) { q.push(sig.payload); vc.pendingCandidates.set(sig.from, q); }
      }
    }
  } catch {}
}

async function pollVoiceInbox() {
  const vc = state.vc;
  if (!vc.joined || !vc.room || !vc.peerId) return;
  try {
    const data = await api('/api/beta/voice/' + encodeURIComponent(vc.room) + '/inbox?peerId=' + encodeURIComponent(vc.peerId) + '&since=' + Math.max(0, vc.lastSigId - 100));
    if (Array.isArray(data.peers)) syncVoiceRoster(data.peers);
    for (const sig of data.signals || []) {
      await handleVoiceSignal(sig);
    }
  } catch {}
}

async function leavePrivateVoice() {
  const vc = state.vc;
  const oldRoom = vc.room;
  const oldPeer = vc.peerId;
  vc.joined = false;
  vc.conversationId = null;
  vc.room = null;
  vc.peerId = null;
  vc.muted = false;
  vc.deafened = false;
  vc.lastSigId = 0;
  vc.seenSigIds.clear();
  vc.peers.clear();
  if (vc.pollTimer) { clearInterval(vc.pollTimer); vc.pollTimer = null; }
  if (vc.events) { try { vc.events.close(); } catch {} vc.events = null; }
  for (const id of [...vc.pcs.keys()]) cleanupPeerConnection(id);
  if (vc.stream) {
    vc.stream.getTracks().forEach(t => t.stop());
    vc.stream = null;
  }
  updatePrivateVoiceUi();
  if (oldRoom && oldPeer) {
    try {
      await api('/api/beta/voice/' + encodeURIComponent(oldRoom) + '/leave', {
        method: 'POST',
        body: JSON.stringify({ peerId: oldPeer })
      });
    } catch {}
  }
}

async function joinPrivateVoice(conversationId) {
  if (!conversationId) return;
  if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    toast('WebRTC voice is not supported in this browser.', 'error');
    return;
  }
  if (state.vc.joined) await leavePrivateVoice();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    toast('Microphone permission is required for P2P voice.', 'error');
    return;
  }
  const room = privateVoiceRoom(conversationId);
  try {
    const ice = await api('/api/beta/voice/ice').catch(() => ({}));
    if (Array.isArray(ice?.iceServers) && ice.iceServers.length) {
      state.vc.iceServers = ice.iceServers;
    }
    const username = (state.me && (state.me.displayName || state.me.username)) || 'User';
    const joined = await api('/api/beta/voice/' + encodeURIComponent(room) + '/join', {
      method: 'POST',
      body: JSON.stringify({
        username,
        platform: 'web',
        guildId: 'dm:' + conversationId,
        channelId: conversationId
      })
    });
    state.vc.joined = true;
    state.vc.conversationId = String(conversationId);
    state.vc.room = room;
    state.vc.peerId = joined.peerId;
    state.vc.stream = stream;
    state.vc.lastSigId = 0;
    state.vc.seenSigIds.clear();
    syncVoiceRoster(joined.peers || []);

    const ev = new EventSource('/api/beta/voice/' + encodeURIComponent(room) + '/events?peerId=' + encodeURIComponent(joined.peerId), { withCredentials: true });
    ev.onmessage = (msg) => {
      try {
        const d = JSON.parse(msg.data);
        if ((d.type === 'snapshot' || d.type === 'roster') && Array.isArray(d.peers)) {
          syncVoiceRoster(d.peers);
        } else if (d.type === 'signal' && d.signal) {
          handleVoiceSignal(d.signal);
        }
      } catch {}
    };
    state.vc.events = ev;
    state.vc.pollTimer = setInterval(pollVoiceInbox, 2500);
    updatePrivateVoiceUi();
  } catch (error) {
    stream.getTracks().forEach(t => t.stop());
    await leavePrivateVoice();
    toast(error.message || 'Could not start P2P voice call.', 'error');
  }
}

function togglePrivateVoice() {
  if (!state.activeId) return;
  const conv = conversationById(state.activeId) || state.activeConversation;
  const label = conv ? conversationName(conv) : 'Private call';
  if (parentVoiceDock()) {
    window.parent.postMessage({
      type: 'moonvoice:toggle',
      conversationId: state.activeId,
      label
    }, window.location.origin);
    return;
  }
  if (window.MoonVoiceDock?.enabled) {
    window.MoonVoiceDock.toggle({ conversationId: state.activeId, label });
    return;
  }
  if (state.vc.joined && String(state.vc.conversationId) === String(state.activeId)) {
    leavePrivateVoice();
  } else {
    joinPrivateVoice(state.activeId);
  }
}

function updateChatHead() {
  const conv = state.activeConversation;
  if (!conv) return;
  const title = $('chat-title');
  if (title) title.textContent = conversationName(conv);
  const titleWrap = title && title.parentElement;
  if (titleWrap) {
    titleWrap.querySelector('#chat-rename-btn')?.remove();
    if (conv.type === 'group' && state.myRole === 'admin') {
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.id = 'chat-rename-btn';
      renameBtn.className = 'msg-btn msg-btn-sm';
      renameBtn.textContent = 'Rename';
      renameBtn.title = 'Rename group';
      renameBtn.addEventListener('click', renameGroup);
      titleWrap.appendChild(renameBtn);
    }
  }
  const avatar = $('chat-avatar');
  if (avatar) avatar.innerHTML = avatarMarkup(
    conv.type === 'dm' ? (conv.otherUser || { displayName: conversationName(conv) }) : { displayName: conversationName(conv), avatar: conv.avatar }
  ).replace(/^<span[^>]*>|<\/span>$/g, '');
  const presence = $('chat-presence');
  if (!presence) return;
  if (conv.type === 'dm' && conv.otherUser) {
    const status = state.presence.get(String(conv.otherUser.id)) || 'offline';
    presence.textContent = status === 'online' ? 'Online' : status === 'idle' ? 'Idle' : 'Offline';
    presence.classList.toggle('is-online', status === 'online');
  } else {
    presence.textContent = (conv.memberCount || state.members.length || 0) + ' members';
    presence.classList.remove('is-online');
  }
  updatePrivateVoiceUi();
}

function messageAttachmentMarkup(attachment) {
  const url = safeAttachmentUrl(attachment.url);
  if (!url) return '';
  const filename = escapeHtml(attachment.filename || 'file');
  const mime = String(attachment.mimeType || '');
  const size = formatBytes(attachment.sizeBytes);
  if (mime.startsWith('image/')) {
    return `<button type="button" class="msg-image-btn" data-action="lightbox" data-url="${escapeHtml(url)}" data-name="${filename}" aria-label="Open ${filename}">
      <img class="msg-image" src="${escapeHtml(url)}" alt="${filename}" loading="lazy" />
    </button>`;
  }
  if (mime.startsWith('video/')) {
    return `<video class="msg-video" src="${escapeHtml(url)}" controls preload="metadata" aria-label="${filename}"></video>`;
  }
  if (mime.startsWith('audio/')) {
    return `<audio class="msg-audio" src="${escapeHtml(url)}" controls preload="metadata" aria-label="${filename}"></audio>`;
  }
  return `<a class="msg-file" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
    <i data-lucide="file" aria-hidden="true"></i>
    <span>${filename}</span>
    <small>${escapeHtml(size)}</small>
  </a>`;
}

function messageActionsMarkup(message) {
  return `<div class="msg-actions" role="group" aria-label="Message actions">
    <button type="button" class="msg-action msg-action-labelled" data-action="reply" title="Reply" aria-label="Reply"><i data-lucide="reply"></i><span>Reply</span></button>
    <button type="button" class="msg-action msg-action-labelled" data-action="react" title="React" aria-label="React"><i data-lucide="smile-plus"></i><span>React</span></button>
    <button type="button" class="msg-action msg-action-labelled" data-action="more" title="More actions" aria-label="More actions" aria-haspopup="menu"><i data-lucide="more-horizontal"></i><span>More</span></button>
  </div>`;
}

function messageReceiptMarkup(message) {
  if (!message.mine) return '';
  if (message.failed) return '<span class="msg-receipt">Failed to send</span>';
  if (message.pending) return '<span class="msg-receipt">Sending...</span>';
  if (Array.isArray(message.seenBy) && message.seenBy.length) {
    const avatars = message.seenBy.slice(0, 3).map((entry) => {
      const id = typeof entry === 'object' ? (entry.userId || entry.id) : entry;
      const member = state.members.find(m => String(m.id) === String(id)) || (typeof entry === 'object' ? entry : null);
      const url = safeHttpUrl(member && member.avatar);
      const label = (member && (member.displayName || member.username)) || 'Seen';
      return `<span class="msg-receipt-avatar" title="Seen by ${escapeHtml(label)}">${url ? `<img src="${escapeHtml(url)}" alt="" />` : escapeHtml(initials(label))}</span>`;
    }).join('');
    return `<span class="seen">Seen</span><span class="msg-receipt-avatars">${avatars}</span>`;
  }
  if (Array.isArray(message.deliveredTo) && message.deliveredTo.length) {
    return '✓✓ Delivered';
  }
  return '✓ Sent';
}

function messageMarkup(message) {
  const mine = Boolean(message.mine);
  const sender = message.sender || {};
  const reactions = Array.isArray(message.reactions) ? message.reactions : [];
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  const files = attachments.map(messageAttachmentMarkup).join('');
  const reply = message.replyTo
    ? `<button type="button" class="msg-reply-quote" data-action="jump-message" data-message-id="${escapeHtml(message.replyTo.id)}" aria-label="Jump to replied message">
        <strong>${escapeHtml((message.replyTo.sender && (message.replyTo.sender.displayName || message.replyTo.sender.username)) || 'Message')}</strong>
        ${escapeHtml(message.replyTo.deleted ? 'Message deleted' : (message.replyTo.content || 'Attachment'))}
      </button>`
    : '';
  const forwarded = message.forwardedFrom
    ? `<span class="msg-forwarded">Forwarded from ${escapeHtml(message.forwardedFrom)}</span>`
    : '';
  const content = message.content ? linkify(message.content) : '';
  const chipMarkup = reactions.map(reaction => `<button type="button" class="reaction-chip${reaction.mine ? ' mine' : ''}" data-action="react-toggle" data-emoji="${escapeHtml(reaction.emoji)}" aria-label="${escapeHtml(reaction.emoji)} reaction">${escapeHtml(reaction.emoji)} <span>${Number(reaction.count) || 0}</span></button>`).join('');
  const meta = `<div class="msg-meta">
      ${mine ? '' : `<strong>${escapeHtml(sender.displayName || sender.username || 'Unknown')}</strong>`}
      <span>${escapeHtml(formatTime(message.createdAt))}</span>
      ${message.editedAt ? '<span class="msg-edited">edited</span>' : ''}
      ${message.pinned ? '<i data-lucide="pin" class="msg-pin-icon" aria-label="Pinned"></i>' : ''}
    </div>`;
  return `<div class="msg-row${mine ? ' mine' : ''}${message.pending ? ' is-pending' : ''}${message.failed ? ' is-failed' : ''}" data-message-id="${escapeHtml(message.id)}" tabindex="-1">
    ${mine ? '' : avatarMarkup(sender)}
    <div class="msg-stack">
      ${meta}
      <div class="msg-bubble${message.deletedAt ? ' is-deleted' : ''}">
        ${forwarded}
        ${reply}
        ${content ? `<span class="msg-text">${content}</span>` : ''}
        ${files ? `<div class="msg-attachments">${files}</div>` : ''}
        ${message.deletedAt ? '<span class="msg-deleted-note">This message was deleted.</span>' : ''}
      </div>
      ${chipMarkup ? `<div class="msg-reactions">${chipMarkup}</div>` : ''}
      <div class="msg-foot">
        ${message.mine ? `<span class="msg-receipt">${messageReceiptMarkup(message)}</span>` : ''}
        ${messageActionsMarkup(message)}
      </div>
    </div>
  </div>`;
}

// The "Load older" row lives inside #message-list; keep the node so the
// list.innerHTML rewrite below cannot destroy it (and its click handler).
let loadOlderNode = null;

function renderMessages() {
  const list = $('message-list');
  if (!list) return;
  const loadWrap = $('msg-load-older') || loadOlderNode;
  if (loadWrap) { loadOlderNode = loadWrap; show(loadWrap, state.hasMore); }
  let html = '';
  let day = '';
  for (const message of state.messages) {
    const nextDay = formatDay(message.createdAt);
    if (nextDay && nextDay !== day) {
      day = nextDay;
      html += `<div class="msg-day">${escapeHtml(day)}</div>`;
    }
    html += messageMarkup(message);
  }
  if (!state.messages.length) {
    html = '<div class="msg-list-empty"><p>No messages yet</p></div>';
  }
  list.innerHTML = html;
  if (loadOlderNode) list.prepend(loadOlderNode);
  refreshIcons();
  updateScrollButton();
}

function isNearBottom() {
  const list = $('message-list');
  if (!list) return true;
  return list.scrollHeight - list.scrollTop - list.clientHeight < 140;
}

function scrollToBottom(smooth) {
  const list = $('message-list');
  if (!list) return;
  list.scrollTo({ top: list.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  state.scrollUnread = 0;
  const badge = $('msg-scroll-badge');
  if (badge) { badge.textContent = ''; show(badge, false); }
  updateScrollButton();
}

function updateScrollButton() {
  const button = $('msg-scroll-bottom');
  if (!button) return;
  show(button, state.messages.length > 0 && !isNearBottom());
  const badge = $('msg-scroll-badge');
  if (badge) {
    badge.textContent = state.scrollUnread > 0 ? String(state.scrollUnread) : '';
    show(badge, state.scrollUnread > 0);
  }
}

function mergeMessages(incoming) {
  const map = new Map(state.messages.map(message => [Number(message.id), message]));
  for (const message of incoming) {
    map.set(Number(message.id), message);
  }
  state.messages = [...map.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

async function loadMessages(conversationId, before) {
  const list = $('message-list');
  const previousHeight = list ? list.scrollHeight : 0;
  const previousTop = list ? list.scrollTop : 0;
  if (!before && list && !state.messages.length) {
    list.innerHTML = Array.from({ length: 4 }, (_, index) => `<div class="msg-skeleton-row${index % 2 ? ' mine' : ''}" aria-hidden="true">
      <div class="msg-skeleton msg-skeleton-bubble"></div>
    </div>`).join('');
  }
  const query = before ? '?before=' + encodeURIComponent(before) + '&limit=50' : '?limit=50';
  const data = await api('/api/messages/conversations/' + encodeURIComponent(conversationId) + '/messages' + query);
  if (String(state.activeId) !== String(conversationId)) return;
  const messages = Array.isArray(data.messages) ? data.messages : [];
  if (before) {
    mergeMessages(messages);
    renderMessages();
    if (list) list.scrollTop = list.scrollHeight - previousHeight + previousTop;
  } else {
    state.messages = messages;
    state.hasMore = Boolean(data.hasMore);
    renderMessages();
    scrollToBottom(false);
  }
  state.hasMore = Boolean(data.hasMore);
  const loadWrap = $('msg-load-older') || loadOlderNode;
  if (loadWrap) show(loadWrap, state.hasMore);
}

async function loadConversationDetails(conversationId) {
  const data = await api('/api/messages/conversations/' + encodeURIComponent(conversationId));
  // Another chat was opened while this one loaded.
  if (String(state.activeId) !== String(conversationId)) return;
  state.activeConversation = data.conversation;
  state.members = Array.isArray(data.members) ? data.members : [];
  state.myRole = data.myRole || 'member';
  state.detailsMedia = [];
  state.detailsPins = [];
  state.detailsLoadedFor = null;
  updateChatHead();
  renderDetails();
}

async function selectConversation(conversationId, options) {
  const opts = options || {};
  if (!conversationId) return;
  if (String(state.activeId) !== String(conversationId)) {
    state.typingUsers.clear();
    state.replyTo = null;
    state.editing = null;
    state.scrollUnread = 0;
    addMemberOpen = false;
    renderComposerContext();
  }
  state.activeId = String(conversationId);
  const conv = conversationById(conversationId);
  if (conv) {
    state.activeConversation = conv;
    state.conversation = conv;
  }
  const shell = $('messages-shell');
  if (shell) shell.classList.add('chat-open');
  show($('msg-empty'), false);
  show($('msg-active'), true);
  renderConversationList();
  const url = new URL(window.location.href);
  url.searchParams.set('c', String(conversationId));
  if (!opts.keepInvite) url.searchParams.delete('invite');
  if (opts.noFocus) {
    history.replaceState({ conversationId: String(conversationId) }, '', url.pathname + url.search);
  } else {
    // Push (not replace) so mobile browser/phone back returns to the
    // conversation list via popstate instead of leaving the page.
    history.pushState({ conversationId: String(conversationId) }, '', url.pathname + url.search);
    state.historyDepth += 1;
  }
  try {
    await loadConversationDetails(conversationId);
    await loadMessages(conversationId, null);
    if (String(state.activeId) !== String(conversationId)) return;
    markConversationRead();
    if (!opts.noFocus) {
      const input = $('composer-input');
      if (input && window.innerWidth > 820) input.focus();
    }
  } catch (error) {
    toast(error.message, 'error');
    if (error.status === 401) window.location.assign('/?auth_required=1');
  }
}

function closeActiveConversation() {
  state.activeId = null;
  state.activeConversation = null;
  state.messages = [];
  state.members = [];
  state.replyTo = null;
  state.editing = null;
  addMemberOpen = false;
  renderComposerContext();
  show($('msg-active'), false);
  show($('msg-empty'), true);
  const shell = $('messages-shell');
  if (shell) {
    shell.classList.remove('chat-open');
    shell.classList.remove('details-open');
  }
  show($('details-backdrop'), false);
  renderConversationList();
  const url = new URL(window.location.href);
  url.searchParams.delete('c');
  history.replaceState({}, '', url.pathname + url.search);
}

function markConversationRead() {
  if (!state.activeId) return;
  const last = state.messages[state.messages.length - 1];
  if (!last) return;
  const conv = conversationById(state.activeId);
  if (conv && !conv.unreadCount) {
    /* still send the first read receipt for the visible page */
  }
  api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/read', {
    method: 'POST',
    body: JSON.stringify({ messageId: Number(last.id) })
  }).then(() => {
    if (conv) {
      conv.unreadCount = 0;
      renderConversationList();
      setTitleUnread();
    }
  }).catch(() => {});
}

function renderTyping() {
  const el = $('msg-typing');
  if (!el) return;
  const names = [...state.typingUsers.values()].slice(0, 3);
  if (!names.length) {
    el.textContent = '';
    show(el, false);
    return;
  }
  const text = names.length === 1
    ? names[0] + ' is typing'
    : names.length === 2
      ? names[0] + ' and ' + names[1] + ' are typing'
      : names[0] + ', ' + names[1] + ' and others are typing';
  el.innerHTML = escapeHtml(text) + '<span class="typing-dots"><span></span><span></span><span></span></span>';
  show(el, true);
}

function noteTypingUser(user) {
  if (!user || !user.id) return;
  if (String(user.id) === String(state.me.discordUserId)) return;
  const id = String(user.id);
  state.typingUsers.set(id, user.displayName || user.username || 'Someone');
  if (state.typingTimers.has(id)) clearTimeout(state.typingTimers.get(id));
  state.typingTimers.set(id, setTimeout(() => {
    state.typingUsers.delete(id);
    state.typingTimers.delete(id);
    renderTyping();
  }, 4500));
  renderTyping();
}

function sendSocket(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return false;
  try {
    state.ws.send(JSON.stringify(payload));
    return true;
  } catch (e) {
    return false;
  }
}

function connectSocket() {
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  setConnStatus('Connecting...', '');
  let socket;
  try {
    socket = new WebSocket(protocol + '//' + window.location.host + '/ws/messages');
  } catch (e) {
    scheduleSocketReconnect();
    return;
  }
  state.ws = socket;
  socket.addEventListener('open', () => {
    state.wsAttempts = 0;
    if (state.wsWasOpen) catchUpAfterReconnect();
    state.wsWasOpen = true;
    setConnStatus('Live', 'live');
    sendSocket({ type: 'delivered' });
    if (state.wsPingTimer) clearInterval(state.wsPingTimer);
    state.wsPingTimer = setInterval(() => sendSocket({ type: 'ping' }), 25000);
  });
  socket.addEventListener('message', (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch (e) { return; }
    handleSocketEvent(data);
  });
  socket.addEventListener('close', () => {
    if (state.wsPingTimer) clearInterval(state.wsPingTimer);
    state.wsPingTimer = null;
    setConnStatus('Reconnecting...', 'down');
    scheduleSocketReconnect();
  });
  socket.addEventListener('error', () => {
    try { socket.close(); } catch (e) { /* ignore */ }
  });
}

// Messages, edits and reads that happened while the connection was down are not
// sent again, so fetch the current state once.
function catchUpAfterReconnect() {
  loadConversations().catch(() => {});
  const conversationId = state.activeId;
  if (!conversationId) return;
  api('/api/messages/conversations/' + encodeURIComponent(conversationId) + '/messages?limit=50').then((data) => {
    if (String(state.activeId) !== String(conversationId)) return;
    const fresh = Array.isArray(data.messages) ? data.messages : [];
    if (!fresh.length) return;
    const stick = isNearBottom();
    const newest = state.messages.length ? Number(state.messages[state.messages.length - 1].id) : 0;
    const missed = fresh.filter((m) => Number(m.id) > newest && !m.mine).length;
    if (newest && Number(fresh[0].id) > newest && data.hasMore) {
      // More was missed than one page holds: start again from the newest page,
      // so no gap stays hidden in the middle.
      state.messages = fresh;
      state.hasMore = true;
      show($('msg-load-older') || loadOlderNode, true);
    } else {
      mergeMessages(fresh);
    }
    renderMessages();
    if (stick) scrollToBottom(false);
    else if (missed) { state.scrollUnread += missed; updateScrollButton(); }
    if (stick && document.visibilityState === 'visible') markConversationRead();
  }).catch(() => {});
}

function scheduleSocketReconnect() {
  if (state.wsTimer) return;
  const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(state.wsAttempts, 5)));
  state.wsAttempts += 1;
  state.wsTimer = setTimeout(() => {
    state.wsTimer = null;
    connectSocket();
  }, delay);
}

function handleSocketEvent(event) {
  if (!event || !event.type) return;
  switch (event.type) {
    case 'hello': {
      state.presence.clear();
      Object.entries(event.presence || {}).forEach(([id, status]) => state.presence.set(String(id), status));
      renderConversationList();
      updateChatHead();
      break;
    }
    case 'presence': {
      state.presence.set(String(event.userId), event.status || 'offline');
      renderConversationList();
      updateChatHead();
      break;
    }
    case 'typing': {
      if (String(event.conversationId) === String(state.activeId)) {
        if (event.isTyping) noteTypingUser(event.user);
        else {
          state.typingUsers.delete(String(event.user && event.user.id));
          renderTyping();
        }
      }
      break;
    }
    case 'read.updated': {
      // Only my own read clears my unread badge, also when I read the chat on
      // another device; others reading just update receipts.
      const mineRead = !event.readerId || String(event.readerId) === String(state.me && state.me.discordUserId);
      const conv = conversationById(event.conversationId);
      if (conv && mineRead) {
        conv.unreadCount = 0;
        renderConversationList();
        setTitleUnread();
      }
      if (String(event.conversationId) === String(state.activeId)) refreshReceipts();
      break;
    }
    case 'delivered.updated': {
      refreshReceipts();
      break;
    }
    case 'message.created': {
      handleIncomingMessage(event.message, event.conversationId);
      break;
    }
    case 'message.updated': {
      const message = event.message;
      if (!message) break;
      const index = state.messages.findIndex(item => Number(item.id) === Number(message.id));
      if (index >= 0) {
        // The server payload is relative to the editor; keep my own `mine` flag.
        state.messages[index] = { ...message, mine: state.messages[index].mine };
      }
      if (String(message.conversationId) === String(state.activeId)) {
        const stick = isNearBottom();
        renderMessages();
        if (stick) scrollToBottom(false);
      }
      updateConversationFromMessage(message);
      break;
    }
    case 'message.deleted': {
      state.messages = state.messages.filter(message => Number(message.id) !== Number(event.messageId));
      if (String(event.conversationId) === String(state.activeId)) renderMessages();
      const conv = conversationById(event.conversationId);
      if (conv && conv.lastMessage && Number(conv.lastMessage.id) === Number(event.messageId)) {
        conv.lastMessage = { id: Number(event.messageId), content: '', kind: 'deleted', senderId: null, createdAt: event.deletedAt || Date.now(), deleted: true };
      }
      renderConversationList();
      break;
    }
    case 'message.reactions': {
      const index = state.messages.findIndex(item => Number(item.id) === Number(event.messageId));
      if (index >= 0) {
        state.messages[index].reactions = event.reactions || [];
        if (String(event.conversationId) === String(state.activeId)) renderMessages();
      }
      break;
    }
    case 'message.pinned':
    case 'message.unpinned': {
      const message = state.messages.find(item => Number(item.id) === Number(event.messageId));
      if (message) {
        message.pinned = event.type === 'message.pinned';
        if (String(event.conversationId) === String(state.activeId)) renderMessages();
      }
      if (String(event.conversationId) === String(state.activeId)) {
        state.detailsLoadedFor = null;
        if (state.activeConversation && document.querySelector('.msg-shell.details-open')) loadDetailsExtras();
      }
      break;
    }
    case 'conversation.created': {
      upsertConversation(event.conversation);
      break;
    }
    case 'conversation.updated': {
      if (event.conversation) upsertConversation(event.conversation);
      if (event.leftUserId && String(event.leftUserId) === String(state.me.discordUserId)) {
        removeConversation(event.conversationId);
        if (String(event.conversationId) === String(state.activeId)) closeActiveConversation();
        break;
      }
      if (String(event.conversationId || (event.conversation && event.conversation.id)) === String(state.activeId)) {
        loadConversationDetails(state.activeId).catch(() => {});
      }
      break;
    }
    case 'conversation.removed': {
      removeConversation(event.conversationId);
      if (String(event.conversationId) === String(state.activeId)) closeActiveConversation();
      break;
    }
    case 'conversation.members': {
      if (String(event.conversationId) === String(state.activeId)) {
        loadConversationDetails(state.activeId).catch(() => {});
      }
      break;
    }
    default:
      break;
  }
}

function handleIncomingMessage(message, fallbackConversationId) {
  if (!message) return;
  const conversationId = String(message.conversationId || fallbackConversationId || '');
  if (String(conversationId) === String(state.activeId)) {
    const exists = state.messages.some(item => Number(item.id) === Number(message.id));
    if (!exists) {
      const stick = isNearBottom();
      state.messages.push(message);
      state.messages.sort((a, b) => Number(a.id) - Number(b.id));
      renderMessages();
      if (stick || message.mine) scrollToBottom(false);
      else {
        state.scrollUnread += 1;
        updateScrollButton();
      }
      if (message.mine || (stick && document.visibilityState === 'visible')) markConversationRead();
    }
  }
  updateConversationFromMessage(message);
}

function updateConversationFromMessage(message) {
  if (!message) return;
  const conv = conversationById(message.conversationId);
  if (!conv) {
    loadConversations().catch(() => {});
    return;
  }
  const previousLast = conv.lastMessage && Number(conv.lastMessage.id);
  if (!previousLast || Number(message.id) >= previousLast) {
    conv.lastMessage = {
      id: Number(message.id),
      content: message.deletedAt ? '' : (message.content || ''),
      kind: message.deletedAt ? 'deleted' : (message.kind || 'text'),
      senderId: message.sender && message.sender.id,
      createdAt: message.createdAt,
      deleted: Boolean(message.deletedAt)
    };
    conv.updatedAt = message.createdAt || Date.now();
    if ((!previousLast || Number(message.id) > previousLast)
      && String(message.conversationId) !== String(state.activeId)
      && !message.mine) {
      conv.unreadCount = (Number(conv.unreadCount) || 0) + 1;
    }
  }
  sortConversations();
  renderConversationList();
  setTitleUnread();
}

function refreshReceipts() {
  if (!state.activeId) return;
  api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/messages?limit=50')
    .then((data) => {
      const byId = new Map((data.messages || []).map(message => [Number(message.id), message]));
      let changed = false;
      state.messages = state.messages.map((message) => {
        const fresh = byId.get(Number(message.id));
        if (!fresh) return message;
        changed = changed || JSON.stringify(fresh.seenBy) !== JSON.stringify(message.seenBy)
          || JSON.stringify(fresh.deliveredTo) !== JSON.stringify(message.deliveredTo);
        return Object.assign({}, message, { seenBy: fresh.seenBy, deliveredTo: fresh.deliveredTo });
      });
      if (changed && isNearBottom()) renderMessages();
    })
    .catch(() => {});
}

function renderComposerContext() {
  const reply = $('composer-reply');
  const edit = $('composer-edit');
  const input = $('composer-input');
  if (state.editing) {
    show(reply, false);
    show(edit, true);
    const text = $('composer-edit-text');
    if (text) text.textContent = state.editing.content || 'Attachment';
    if (input) {
      input.value = state.editing.content || '';
      autoGrow();
      input.focus();
    }
  } else if (state.replyTo) {
    show(edit, false);
    show(reply, true);
    const name = $('composer-reply-name');
    const text = $('composer-reply-text');
    const sender = state.replyTo.sender || {};
    if (name) name.textContent = sender.displayName || sender.username || 'message';
    if (text) text.textContent = state.replyTo.content || 'Attachment';
    if (input) input.focus();
  } else {
    show(reply, false);
    show(edit, false);
    if (input && input.dataset.wasEditing === '1') {
      input.value = '';
      input.dataset.wasEditing = '0';
    }
  }
  if (state.editing) {
    if (input) input.dataset.wasEditing = '1';
  } else if (input) {
    input.dataset.wasEditing = '0';
  }
}

function startReply(message) {
  state.editing = null;
  state.replyTo = message;
  renderComposerContext();
}

function startEdit(message) {
  if (!message.mine) return;
  state.replyTo = null;
  state.editing = message;
  renderComposerContext();
}

function cancelComposerContext() {
  const input = $('composer-input');
  if (state.editing && input) {
    input.value = '';
    input.dataset.wasEditing = '0';
  }
  state.replyTo = null;
  state.editing = null;
  renderComposerContext();
  show($('composer-edit'), false);
  show($('composer-reply'), false);
  autoGrow();
}

function autoGrow() {
  const input = $('composer-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(150, input.scrollHeight) + 'px';
}

function renderPendingAttachments() {
  const wrap = $('composer-attachments');
  if (!wrap) return;
  wrap.innerHTML = state.pendingAttachments.map((attachment, index) => `
    <span class="attachment-chip">
      <i data-lucide="${String(attachment.mimeType || '').startsWith('image/') ? 'image' : String(attachment.mimeType || '').startsWith('audio/') ? 'mic' : 'file'}" aria-hidden="true"></i>
      <span>${escapeHtml(attachment.filename || 'file')}</span>
      <button type="button" data-remove-attachment="${index}" aria-label="Remove ${escapeHtml(attachment.filename || 'file')}"><i data-lucide="x"></i></button>
    </span>`).join('');
  refreshIcons();
}

function imageDimensions(file) {
  return new Promise((resolve) => {
    if (!String(file.type || '').startsWith('image/')) return resolve({});
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({ width: image.naturalWidth || null, height: image.naturalHeight || null });
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      resolve({});
      URL.revokeObjectURL(url);
    };
    image.src = url;
  });
}

function uploadFile(file, extra) {
  return new Promise((resolve, reject) => {
    const meta = extra || {};
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/messages/uploads');
    xhr.withCredentials = true;
    const progress = $('composer-progress');
    const progressBar = $('composer-progress-bar');
    const progressLabel = $('composer-progress-label');
    show(progress, true);
    if (progressLabel) progressLabel.textContent = 'Uploading ' + file.name + '...';
    if (progressBar) progressBar.style.width = '0%';
    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || !progressBar) return;
      progressBar.style.width = Math.round((event.loaded / event.total) * 100) + '%';
    });
    xhr.addEventListener('load', () => {
      show(progress, false);
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.attachment) resolve(data.attachment);
      else reject(new Error(data.error || 'Upload failed.'));
    });
    xhr.addEventListener('error', () => {
      show(progress, false);
      reject(new Error('Upload failed. Check your connection and try again.'));
    });
    const form = new FormData();
    form.append('file', file);
    if (meta.kind) form.append('kind', meta.kind);
    if (meta.width) form.append('width', String(meta.width));
    if (meta.height) form.append('height', String(meta.height));
    if (meta.durationMs) form.append('durationMs', String(Math.round(meta.durationMs)));
    xhr.send(form);
  });
}

async function handleFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  if (state.editing) {
    toast('Finish editing before adding attachments.', 'error');
    return;
  }
  if (state.pendingAttachments.length + list.length > MAX_ATTACHMENTS) {
    toast('You can attach up to ' + MAX_ATTACHMENTS + ' files.', 'error');
    return;
  }
  for (const file of list) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast(file.name + ' is larger than 25 MB.', 'error');
      continue;
    }
    try {
      const dimensions = await imageDimensions(file);
      const attachment = await uploadFile(file, dimensions);
      state.pendingAttachments.push(attachment);
      renderPendingAttachments();
    } catch (error) {
      toast(error.message, 'error');
    }
  }
  const input = $('composer-file');
  if (input) input.value = '';
}

function composerPayload() {
  return state.pendingAttachments.map((attachment) => ({
    id: attachment.id,
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    width: attachment.width,
    height: attachment.height,
    durationMs: attachment.durationMs,
    url: attachment.url
  }));
}

async function sendMessage() {
  if (!state.activeId || state.sending) return;
  const input = $('composer-input');
  const content = String(input && input.value || '').trim();
  if (state.editing) {
    if (!content) return toast('Write something before saving.', 'error');
    state.sending = true;
    setComposerBusy(true);
    try {
      const data = await api('/api/messages/messages/' + encodeURIComponent(state.editing.id), {
        method: 'PATCH',
        body: JSON.stringify({ content })
      });
      const index = state.messages.findIndex(item => Number(item.id) === Number(data.message.id));
      if (index >= 0) state.messages[index] = data.message;
      renderMessages();
      cancelComposerContext();
      toast('Message updated.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.sending = false;
      setComposerBusy(false);
    }
    return;
  }
  if (!content && !state.pendingAttachments.length) return;
  const targetConversationId = state.activeId;
  const replySnapshot = state.replyTo;
  const attachmentsSnapshot = state.pendingAttachments.slice();
  const payload = {
    content,
    replyToId: replySnapshot ? Number(replySnapshot.id) : null,
    attachments: composerPayload()
  };
  const tempId = 'tmp-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6);
  // Sending the same thing again after an error reuses its ID, so the server can
  // tell a repeat from a new message.
  const sendKey = JSON.stringify([targetConversationId, payload]);
  payload.clientId = state.failedSend && state.failedSend.key === sendKey ? state.failedSend.clientId : tempId;
  state.failedSend = { key: sendKey, clientId: payload.clientId };
  const optimistic = {
    id: tempId,
    conversationId: targetConversationId,
    content,
    kind: attachmentsSnapshot.length ? 'attachment' : 'text',
    mine: true,
    pending: true,
    createdAt: Date.now(),
    sender: {
      id: state.me && state.me.discordUserId,
      username: state.me && state.me.username,
      displayName: state.me && state.me.displayName,
      avatar: state.me && state.me.avatar
    },
    replyTo: replySnapshot ? {
      id: replySnapshot.id,
      content: replySnapshot.content,
      sender: replySnapshot.sender
    } : null,
    attachments: attachmentsSnapshot,
    reactions: []
  };
  state.messages.push(optimistic);
  if (input) input.value = '';
  state.pendingAttachments = [];
  renderPendingAttachments();
  state.replyTo = null;
  renderComposerContext();
  autoGrow();
  renderMessages();
  scrollToBottom(true);

  state.sending = true;
  setComposerBusy(true);
  try {
    const data = await api('/api/messages/conversations/' + encodeURIComponent(targetConversationId) + '/messages', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const message = data.message;
    state.failedSend = null;
    state.messages = state.messages.filter(item => String(item.id) !== tempId);
    if (message && !state.messages.some(item => Number(item.id) === Number(message.id))) {
      state.messages.push(message);
      state.messages.sort((a, b) => Number(a.id) - Number(b.id));
    }
    renderMessages();
    scrollToBottom(true);
    updateConversationFromMessage(message);
    markConversationRead();
    sendTyping(false);
  } catch (error) {
    const sameChat = String(state.activeId) === String(targetConversationId);
    if (sameChat && input && !input.value.trim() && !state.pendingAttachments.length && !state.editing) {
      // Everything goes back into the box, so Send tries the same message again.
      state.messages = state.messages.filter(item => String(item.id) !== tempId);
      input.value = content;
      state.pendingAttachments = attachmentsSnapshot;
      state.replyTo = replySnapshot;
      renderPendingAttachments();
      renderComposerContext();
      autoGrow();
      renderMessages();
      toast('Not sent: ' + error.message + ' Your message is still in the box.', 'error');
    } else {
      const failed = state.messages.find(item => String(item.id) === tempId);
      if (failed) {
        failed.pending = false;
        failed.failed = true;
      }
      renderMessages();
      toast(error.message, 'error');
    }
  } finally {
    state.sending = false;
    setComposerBusy(false);
    if (input) input.focus();
  }
}

function setComposerBusy(busy) {
  const button = $('composer-send');
  if (button) {
    button.disabled = busy;
    button.setAttribute('aria-busy', busy ? 'true' : 'false');
  }
}

function sendTyping(isTyping) {
  if (!state.activeId) return;
  const now = Date.now();
  if (isTyping && now - state.lastTypingSent < 1800) return;
  if (isTyping) state.lastTypingSent = now;
  sendSocket({ type: 'typing', conversationId: state.activeId, isTyping: Boolean(isTyping) });
}

function noteComposerTyping() {
  sendTyping(true);
  if (state.typingStopTimer) clearTimeout(state.typingStopTimer);
  state.typingStopTimer = setTimeout(() => sendTyping(false), 3200);
}

function openModal(options) {
  if (state.modalClose) state.modalClose();
  const opts = options || {};
  const root = $('modal-root');
  if (!root) return null;
  root.innerHTML = `<div class="msg-modal-backdrop" data-modal-backdrop>
    <div class="msg-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(opts.title || 'Dialog')}">
      <div class="msg-modal-head">
        <h2>${escapeHtml(opts.title || '')}</h2>
        <button type="button" class="msg-icon-btn" data-modal-close aria-label="Close"><i data-lucide="x"></i></button>
      </div>
      <div class="msg-modal-body">${opts.body || ''}</div>
      ${opts.footer ? `<div class="msg-modal-foot">${opts.footer}</div>` : ''}
    </div>
  </div>`;

  const backdrop = root.querySelector('[data-modal-backdrop]');
  const close = () => {
    if (!root.innerHTML) return;
    root.innerHTML = '';
    document.removeEventListener('keydown', onKey);
    state.modalClose = null;
  };
  const onKey = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  state.modalClose = close;
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  root.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', close));
  document.addEventListener('keydown', onKey);
  refreshIcons();
  const focusTarget = root.querySelector('.msg-input, .msg-modal-body button, .msg-modal-foot button');
  if (focusTarget) setTimeout(() => focusTarget.focus(), 20);
  return { root, close };
}

function confirmDialog(title, message, confirmLabel, danger) {
  return confirmAction({
    title,
    body: message,
    confirmLabel: confirmLabel || 'Confirm',
    danger: Boolean(danger),
  });
}

function avatarFieldMarkup(inputId, value, labelText = 'Group avatar URL') {
  const current = String(value || '');
  return `<div class="msg-avatar-field">
    <div class="msg-avatar-field-preview" data-avatar-preview="${escapeHtml(inputId)}">${avatarMarkup({ displayName: 'Group', avatar: current }, 'large')}</div>
    <div class="msg-avatar-field-main">
      <label class="msg-modal-label" for="${escapeHtml(inputId)}">${escapeHtml(labelText)} <span class="details-empty">(optional)</span></label>
      <input class="msg-input" id="${escapeHtml(inputId)}" maxlength="500" placeholder="https://... image URL" value="${escapeHtml(current)}" autocomplete="off" />
      <div class="msg-avatar-field-actions">
        <input type="file" id="${escapeHtml(inputId)}-file" accept="image/*" hidden />
        <button type="button" class="msg-btn msg-btn-sm" data-avatar-upload="${escapeHtml(inputId)}">Upload image</button>
        <button type="button" class="msg-btn msg-btn-sm" data-avatar-clear="${escapeHtml(inputId)}">Remove</button>
      </div>
      <p class="msg-modal-hint">Paste an image link or upload a PNG, JPG, GIF or WebP up to 25 MB. The preview updates before you save.</p>
    </div>
  </div>`;
}

function wireAvatarField(root, inputId) {
  const input = root.querySelector('#' + CSS.escape(inputId));
  const preview = root.querySelector(`[data-avatar-preview="${CSS.escape(inputId)}"]`);
  const fileInput = root.querySelector('#' + CSS.escape(inputId + '-file'));
  const uploadBtn = root.querySelector(`[data-avatar-upload="${CSS.escape(inputId)}"]`);
  const clearBtn = root.querySelector(`[data-avatar-clear="${CSS.escape(inputId)}"]`);
  const refresh = () => {
    if (!preview) return;
    preview.innerHTML = avatarMarkup({ displayName: 'Group', avatar: input ? input.value.trim() : '' }, 'large');
  };
  input?.addEventListener('input', refresh);
  if (uploadBtn && fileInput) uploadBtn.addEventListener('click', () => fileInput.click());
  if (fileInput) {
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (!String(file.type || '').startsWith('image/')) {
        toast('Choose an image file.', 'warning');
        fileInput.value = '';
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        toast(file.name + ' is larger than 25 MB.', 'error');
        fileInput.value = '';
        return;
      }
      if (uploadBtn) { uploadBtn.disabled = true; uploadBtn.textContent = 'Uploading...'; }
      try {
        const dimensions = await imageDimensions(file);
        const attachment = await uploadFile(file, dimensions);
        if (input) input.value = new URL(attachment.url, location.origin).href;
        refresh();
        toast('Image uploaded. Save to use it as the group avatar.', 'success');
      } catch (error) {
        toast(error.message || 'Upload failed.', 'error');
      } finally {
        if (uploadBtn) { uploadBtn.disabled = false; uploadBtn.textContent = 'Upload image'; }
        fileInput.value = '';
      }
    });
  }
  if (clearBtn) clearBtn.addEventListener('click', () => { if (input) input.value = ''; refresh(); });
  refresh();
  return { input, refresh };
}

async function openReactionPicker(message) {
  const allEmoji = [...new Set([...QUICK_REACTIONS, ...COMPOSER_EMOJI])];
  const modal = openModal({
    title: 'React to message',
    body: `<div class="emoji-grid">${allEmoji.map(emoji => `<button type="button" class="emoji-btn" data-emoji="${escapeHtml(emoji)}" aria-label="React with ${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>`).join('')}</div>
      <label class="msg-modal-label" for="reaction-custom-emoji">Or type any emoji</label>
      <div class="invite-link-row">
        <input class="msg-input" id="reaction-custom-emoji" maxlength="16" placeholder="Paste or type an emoji" autocomplete="off" />
        <button type="button" class="msg-btn msg-btn-primary" id="reaction-custom-add">React</button>
      </div>`,
    footer: '<button type="button" class="msg-btn" data-modal-close>Cancel</button>'
  });
  if (!modal) return;
  const chosen = async (emoji) => {
    const value = String(emoji || '').trim();
    if (!value) return;
    modal.close();
    await toggleReaction(message, value);
  };
  modal.root.querySelectorAll('[data-emoji]').forEach(button => {
    button.addEventListener('click', () => chosen(button.getAttribute('data-emoji')));
  });
  const customInput = modal.root.querySelector('#reaction-custom-emoji');
  const customAdd = modal.root.querySelector('#reaction-custom-add');
  if (customInput && customAdd) {
    customAdd.addEventListener('click', () => chosen(customInput.value));
    customInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); chosen(customInput.value); }
    });
  }
  modal.root.querySelectorAll('.msg-modal-foot [data-modal-close]').forEach(button => {
    button.addEventListener('click', () => modal.close());
  });
}

async function toggleReaction(message, emoji) {
  try {
    const data = await api('/api/messages/messages/' + encodeURIComponent(message.id) + '/reactions', {
      method: 'POST',
      body: JSON.stringify({ emoji })
    });
    const index = state.messages.findIndex(item => Number(item.id) === Number(message.id));
    if (index >= 0) {
      state.messages[index].reactions = data.reactions || [];
      renderMessages();
    }
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function copyMessage(message) {
  const text = message.content || (message.attachments && message.attachments[0] && message.attachments[0].filename) || '';
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard.', 'success');
  } catch (e) {
    toast('Could not copy this message.', 'error');
  }
}

async function pinMessage(message) {
  try {
    await api('/api/messages/messages/' + encodeURIComponent(message.id) + '/pin', {
      method: message.pinned ? 'DELETE' : 'POST'
    });
    message.pinned = !message.pinned;
    renderMessages();
    toast(message.pinned ? 'Message pinned.' : 'Message unpinned.', 'success');
    if (state.detailsLoadedFor) {
      state.detailsLoadedFor = null;
      loadDetailsExtras();
    }
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function deleteMessage(message) {
  const modal = openModal({
    title: 'Delete message',
    body: `<p class="msg-modal-copy">Remove this message from your own view. This does not affect anyone else's copy.</p>
      ${message.mine ? `<div class="msg-modal-danger" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);display:grid;gap:8px">
        <strong>Danger zone</strong>
        <p class="msg-modal-copy">Deleting for everyone removes the message for every person in this conversation. This cannot be undone.</p>
        <div><button type="button" class="msg-btn msg-btn-danger" data-scope-all>Delete for everyone...</button></div>
      </div>` : ''}`,
    footer: `<button type="button" class="msg-btn" data-cancel>Cancel</button>
      <button type="button" class="msg-btn msg-btn-primary" data-scope-me>Delete for me</button>`
  });
  if (!modal) return;
  const finish = () => modal.close();
  modal.root.querySelector('[data-cancel]').addEventListener('click', finish);
  modal.root.querySelector('[data-scope-me]').addEventListener('click', async () => {
    finish();
    await performDelete(message, 'me');
  });
  modal.root.querySelector('[data-scope-all]')?.addEventListener('click', async () => {
    finish();
    const ok = await confirmAction({
      title: 'Delete for everyone?',
      body: 'This message will be removed for everyone in this conversation. This cannot be undone.',
      confirmLabel: 'Delete for everyone',
      danger: true,
    });
    if (!ok) return;
    await performDelete(message, 'everyone');
  });
}

async function performDelete(message, scope) {
  try {
    await api('/api/messages/messages/' + encodeURIComponent(message.id) + '?scope=' + encodeURIComponent(scope), { method: 'DELETE' });
    state.messages = state.messages.filter(item => Number(item.id) !== Number(message.id));
    renderMessages();
    toast(scope === 'me' ? 'Message removed for you.' : 'Message deleted for everyone.', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function openForward(message) {
  const conversations = state.conversations;
  const modal = openModal({
    title: 'Forward message',
    body: conversations.length
      ? `<div class="msg-search-row"><i data-lucide="search" aria-hidden="true"></i><input class="msg-input" id="forward-search" type="search" placeholder="Search conversations" aria-label="Search conversations" autocomplete="off" /></div>
        <div class="forward-list" id="forward-list">${conversations.map(conv => `
          <label class="user-choice" data-forward-row data-search="${escapeHtml(`${conversationName(conv)} ${conv.otherUser && conv.otherUser.username || ''}`.toLowerCase())}">
            ${avatarMarkup(conv.otherUser || { displayName: conversationName(conv), avatar: conv.avatar })}
            <span class="user-choice-info"><strong>${escapeHtml(conversationName(conv))}</strong><span>${escapeHtml(conv.type === 'group' ? 'Group chat' : 'Direct message')}</span></span>
            <input type="checkbox" value="${escapeHtml(conv.id)}" data-forward-target />
          </label>`).join('')}</div>
        <p class="modal-empty" id="forward-empty" hidden>No conversations match that search.</p>`
      : '<p class="modal-empty">Start a conversation first.</p>',
    footer: `<button type="button" class="msg-btn" data-cancel>Cancel</button>
      <button type="button" class="msg-btn msg-btn-primary" data-forward disabled>Forward</button>`
  });
  if (!modal) return;
  modal.root.querySelector('[data-cancel]').addEventListener('click', () => modal.close());
  const button = modal.root.querySelector('[data-forward]');
  const syncForwardState = () => {
    const anyChecked = modal.root.querySelectorAll('[data-forward-target]:checked').length > 0;
    button.disabled = !anyChecked;
  };
  modal.root.querySelectorAll('[data-forward-target]').forEach(input => input.addEventListener('change', syncForwardState));
  const forwardSearch = modal.root.querySelector('#forward-search');
  if (forwardSearch) {
    forwardSearch.addEventListener('input', () => {
      const q = forwardSearch.value.trim().toLowerCase();
      let visible = 0;
      modal.root.querySelectorAll('[data-forward-row]').forEach(row => {
        const match = !q || (row.getAttribute('data-search') || '').includes(q);
        row.hidden = !match;
        if (match) visible += 1;
      });
      const empty = modal.root.querySelector('#forward-empty');
      if (empty) empty.hidden = visible > 0 || !q;
    });
  }
  button.addEventListener('click', async () => {
    const targets = Array.from(modal.root.querySelectorAll('[data-forward-target]:checked')).map(input => input.value);
    if (!targets.length) return toast('Choose at least one chat.', 'error');
    button.disabled = true;
    try {
      await api('/api/messages/messages/' + encodeURIComponent(message.id) + '/forward', {
        method: 'POST',
        body: JSON.stringify({ conversationIds: targets })
      });
      modal.close();
      toast('Message forwarded.', 'success');
      loadConversations().catch(() => {});
    } catch (error) {
      button.disabled = false;
      toast(error.message, 'error');
    }
  });
}

function openLightbox(url, name) {
  const root = $('modal-root');
  if (!root) return;
  const src = safeAttachmentUrl(url);
  if (!src) return;
  root.innerHTML = `<div class="lightbox" data-lightbox>
    <button type="button" class="msg-icon-btn lightbox-close" data-lightbox-close aria-label="Close image"><i data-lucide="x"></i></button>
    <img src="${escapeHtml(src)}" alt="${escapeHtml(name || 'Image')}" />
  </div>`;
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  root.querySelector('[data-lightbox]').addEventListener('click', (event) => {
    if (event.target === root.querySelector('[data-lightbox]') || event.target.closest('[data-lightbox-close]')) close();
  });
  refreshIcons();
}

function scrollToMessage(messageId) {
  const row = document.querySelector('.msg-row[data-message-id="' + String(messageId) + '"]');
  if (row) {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.add('is-highlight');
    setTimeout(() => row.classList.remove('is-highlight'), 1800);
    return true;
  }
  return false;
}

async function jumpToMessage(messageId) {
  if (scrollToMessage(messageId)) return;
  try {
    await loadMessages(state.activeId, Number(messageId) + 1);
    setTimeout(() => scrollToMessage(messageId), 30);
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderSearchResults(messages) {
  const wrap = $('message-search-results');
  if (!wrap) return;
  if (!messages.length) {
    wrap.innerHTML = '<p class="modal-empty">No messages found.</p>';
    return;
  }
  wrap.innerHTML = messages.map(message => `
    <button type="button" class="search-result" data-jump="${escapeHtml(message.id)}">
      <strong>${escapeHtml((message.sender && (message.sender.displayName || message.sender.username)) || 'Unknown')}</strong>
      <span>${escapeHtml((message.content || 'Attachment').slice(0, 160))}</span>
    </button>`).join('');
}

function runMessageSearch() {
  const input = $('message-search-input');
  if (!input || !state.activeId) return;
  const query = input.value.trim();
  if (state.searchTimer) clearTimeout(state.searchTimer);
  if (!query) {
    renderSearchResults([]);
    return;
  }
  state.searchTimer = setTimeout(async () => {
    try {
      const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/messages/search?q=' + encodeURIComponent(query));
      renderSearchResults(Array.isArray(data.messages) ? data.messages : []);
    } catch (error) {
      toast(error.message, 'error');
    }
  }, 280);
}

async function loadDetailsExtras() {
  if (!state.activeId) return;
  if (state.detailsLoadedFor === state.activeId) return;
  const conversationId = state.activeId;
  try {
    const [mediaData, pinsData] = await Promise.all([
      api('/api/messages/conversations/' + encodeURIComponent(conversationId) + '/media'),
      api('/api/messages/conversations/' + encodeURIComponent(conversationId) + '/pins')
    ]);
    if (String(state.activeId) !== String(conversationId)) return;
    state.detailsMedia = Array.isArray(mediaData.media) ? mediaData.media : [];
    state.detailsPins = Array.isArray(pinsData.messages) ? pinsData.messages : [];
    state.detailsLoadedFor = conversationId;
    renderDetails();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderDetails() {
  const body = $('details-body');
  if (!body) return;
  const conv = state.activeConversation;
  if (!conv) {
    body.innerHTML = '<p class="details-empty">Select a conversation to view details.</p>';
    return;
  }
  const isGroup = conv.type === 'group';
  const admin = isGroup && state.myRole === 'admin';
  const otherId = !isGroup && conv.otherUser ? String(conv.otherUser.id || '') : '';
  const otherBlocked = Boolean(otherId && state.blocks.has(otherId));
  const media = state.detailsMedia;
  const pins = state.detailsPins;
  const invite = conv.inviteCode;
  const memberRows = state.members.map(member => {
    const memberIsMe = String(member.id) === String(state.me.discordUserId);
    const memberName = member.displayName || member.username || 'member';
    const actions = admin && !memberIsMe ? `<span class="member-actions">
      <button type="button" class="msg-btn msg-btn-sm" data-member-menu="${escapeHtml(member.id)}" aria-haspopup="menu" aria-label="More actions for ${escapeHtml(memberName)}">&#8943; More</button>
    </span>` : '';
    return `<div class="member-row">
      ${avatarMarkup(member)}
      <span class="member-info"><strong>${escapeHtml(member.displayName || member.username || 'Unknown')}${memberIsMe ? ' (you)' : ''}</strong><span>@${escapeHtml(member.username || 'user')}</span></span>
      ${member.role === 'admin' ? '<span class="member-role">Admin</span>' : ''}
      ${actions}
    </div>`;
  }).join('');

  body.innerHTML = `
    <div class="details-hero">
      ${avatarMarkup(isGroup ? { displayName: conversationName(conv), avatar: conv.avatar } : (conv.otherUser || { displayName: conversationName(conv) }), 'large')}
      <h3>${escapeHtml(conversationName(conv))}</h3>
      <p>${isGroup ? escapeHtml((conv.memberCount || state.members.length) + ' members') : escapeHtml(conv.otherUser && conv.otherUser.username ? '@' + conv.otherUser.username : 'Direct message')}</p>
      ${admin ? `<div class="details-actions">
        <button type="button" class="msg-btn" data-daction="rename"><i data-lucide="pencil"></i> Rename</button>
        <button type="button" class="msg-btn" data-daction="avatar"><i data-lucide="image"></i> Avatar</button>
      </div>` : ''}
    </div>

    ${isGroup ? `<section class="details-section">
      <h4>Members <span>${state.members.length}</span></h4>
      <div class="details-member-list">${memberRows || '<p class="details-empty">No members found.</p>'}</div>
      ${admin ? `<button type="button" class="msg-btn details-add-member" data-daction="add-member" aria-expanded="${addMemberOpen ? 'true' : 'false'}" aria-controls="details-add-member-panel"><i data-lucide="user-plus"></i> ${addMemberOpen ? 'Close add member' : 'Add member'}</button>
        ${addMemberOpen ? `<div class="details-add-member-panel" id="details-add-member-panel">
          <label class="msg-modal-label" for="member-search-input">Add member</label>
          <div class="msg-search-row"><i data-lucide="search" aria-hidden="true"></i><input class="msg-input" id="member-search-input" placeholder="Search people by name or Discord ID" autocomplete="off" /></div>
          <div class="modal-user-results" id="member-search-results"><p class="modal-empty">Loading people...</p></div>
        </div>` : ''}` : ''}
    </section>` : `<section class="details-section">
      <h4>Member</h4>
      <div class="details-member-list">${memberRows}</div>
      ${otherId ? `<div class="details-actions">
        <button type="button" class="msg-btn${otherBlocked ? '' : ' msg-btn-danger'}" data-daction="${otherBlocked ? 'unblock' : 'block'}" data-user="${escapeHtml(otherId)}"><i data-lucide="${otherBlocked ? 'user-check' : 'user-x'}"></i> ${otherBlocked ? 'Unblock' : 'Block'}</button>
      </div>
      <p class="details-empty">${otherBlocked ? "You can't message or call each other while blocked." : 'Blocked people cannot message, call or find you.'}</p>` : ''}
    </section>`}

    ${isGroup ? `<section class="details-section" id="details-invite-section">
      <h4>Invite</h4>
      ${invite
        ? `<div class="invite-box">
            <code class="invite-code">${escapeHtml(location.origin + '/messages?invite=' + invite)}</code>
            <div class="details-actions">
              <button type="button" class="msg-btn" data-daction="copy-invite"><i data-lucide="copy"></i> Copy link</button>
              ${admin ? '<button type="button" class="msg-btn" data-daction="rotate-invite"><i data-lucide="refresh-cw"></i> New link</button>' : ''}
            </div>
          </div>`
        : admin
          ? '<button type="button" class="msg-btn" data-daction="rotate-invite"><i data-lucide="link"></i> Create invite link</button>'
          : '<p class="details-empty">Only group admins can share an invite link.</p>'}
    </section>` : ''}

    <section class="details-section" id="details-pins-section">
      <h4>Pinned <span>${pins.length}</span></h4>
      ${pins.length ? pins.map(message => `
        <button type="button" class="pin-item" data-jump="${escapeHtml(message.id)}">
          <strong>${escapeHtml((message.sender && (message.sender.displayName || message.sender.username)) || 'Unknown')}</strong>
          <span>${escapeHtml(message.content || 'Attachment')}</span>
        </button>`).join('') : '<p class="details-empty">No pinned messages yet.</p>'}
    </section>

    <section class="details-section" id="details-media-section">
      <h4>Media &amp; Files <span>${media.length}</span></h4>
      ${media.some(item => String(item.mimeType || '').startsWith('image/')) ? `<div class="media-grid">${media.filter(item => String(item.mimeType || '').startsWith('image/')).slice(0, 12).map(item => {
        const url = safeAttachmentUrl(item.url);
        return url ? `<button type="button" class="media-thumb" data-daction="lightbox" data-url="${escapeHtml(url)}" data-name="${escapeHtml(item.filename || 'Image')}"><img src="${escapeHtml(url)}" alt="${escapeHtml(item.filename || 'Image')}" loading="lazy" /></button>` : '';
      }).join('')}</div>` : ''}
      ${media.some(item => !String(item.mimeType || '').startsWith('image/')) ? `<div class="details-file-list">${media.filter(item => !String(item.mimeType || '').startsWith('image/')).slice(0, 12).map(item => {
        const url = safeAttachmentUrl(item.url);
        return url ? `<a class="details-file-row" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><i data-lucide="file"></i><span>${escapeHtml(item.filename || 'File')}</span><small>${escapeHtml(formatBytes(item.sizeBytes))}</small></a>` : '';
      }).join('')}</div>` : ''}
      ${!media.length ? '<p class="details-empty">No shared media or files yet.</p>' : ''}
    </section>

    ${isGroup ? `<section class="details-section">
      <h4>Danger zone</h4>
      <button type="button" class="msg-btn msg-btn-danger" data-daction="leave"><i data-lucide="log-out"></i> Leave group</button>
    </section>` : ''}
  `;
  refreshIcons();
  if (isGroup && admin && addMemberOpen) wireInlineAddMember();
}

async function loadInlineAddMemberResults(query) {
  const results = $('member-search-results');
  if (!results) return;
  const existing = new Set(state.members.map(member => String(member.id)));
  try {
    const users = (await searchUsers(query)).filter(user => !existing.has(String(user.id)));
    if (!results.isConnected) return;
    results.innerHTML = users.length
      ? users.map(user => userChoiceMarkup(user, false)).join('')
      : '<p class="modal-empty">No more people found.</p>';
    refreshIcons();
  } catch (error) {
    if (!results.isConnected) return;
    results.innerHTML = '<p class="modal-empty">' + escapeHtml(error.message) + '</p>';
  }
}

function wireInlineAddMember() {
  const search = $('member-search-input');
  const results = $('member-search-results');
  if (!search || !results) return;
  search.addEventListener('input', () => {
    if (addMemberSearchTimer) clearTimeout(addMemberSearchTimer);
    addMemberSearchTimer = setTimeout(() => loadInlineAddMemberResults(search.value.trim()), 250);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      addMemberOpen = false;
      renderDetails();
    }
  });
  loadInlineAddMemberResults('');
  setTimeout(() => { try { search.focus(); } catch {} }, 0);
}

function openDetails(focusSection) {
  const shell = $('messages-shell');
  if (!shell || !state.activeConversation) return;
  shell.classList.add('details-open');
  show($('details-backdrop'), true);
  loadDetailsExtras();
  renderDetails();
  if (focusSection) {
    setTimeout(() => {
      const section = document.getElementById(focusSection);
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  }
}

function closeDetails() {
  const shell = $('messages-shell');
  if (shell) shell.classList.remove('details-open');
  show($('details-backdrop'), false);
}

async function rotateInvite() {
  const ok = await confirmAction({
    title: 'Create a new invite link?',
    body: 'The current invite link stops working immediately. Anyone with the old link will not be able to join.',
    confirmLabel: 'New link',
  });
  if (!ok) return false;
  try {
    const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/invite', { method: 'POST' });
    if (state.activeConversation) state.activeConversation.inviteCode = data.inviteCode;
    renderDetails();
    toast('New invite link created.', 'success');
    return true;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
}

async function copyInvite() {
  const code = state.activeConversation && state.activeConversation.inviteCode;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(location.origin + '/messages?invite=' + code);
    toast('Invite link copied.', 'success');
  } catch (e) {
    toast('Could not copy the invite link.', 'error');
  }
}

async function renameGroup() {
  const current = state.activeConversation && state.activeConversation.name || conversationName(state.activeConversation);
  const modal = openModal({
    title: 'Rename group',
    body: `<label class="msg-modal-label" for="group-rename-input">Group name</label>
      <input class="msg-input" id="group-rename-input" maxlength="64" value="${escapeHtml(current)}" autocomplete="off" />
      <p class="msg-modal-hint">This name is shown to everyone in the group.</p>`,
    footer: `<button type="button" class="msg-btn" data-cancel>Cancel</button>
      <button type="button" class="msg-btn msg-btn-primary" data-save-name>Save name</button>`
  });
  if (!modal) return;
  const input = modal.root.querySelector('#group-rename-input');
  const saveBtn = modal.root.querySelector('[data-save-name]');
  modal.root.querySelector('[data-cancel]').addEventListener('click', () => modal.close());
  const submit = async () => {
    const name = input ? input.value.trim() : '';
    if (!name) {
      toast('Enter a group name.', 'warning');
      if (input) input.focus();
      return;
    }
    if (name === current) { modal.close(); return; }
    if (saveBtn) saveBtn.disabled = true;
    try {
      const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId), {
        method: 'PATCH',
        body: JSON.stringify({ name })
      });
      modal.close();
      state.activeConversation = data.conversation;
      state.members = data.members || state.members;
      updateChatHead();
      renderDetails();
      upsertConversation(data.conversation);
      toast('Group renamed.', 'success');
    } catch (error) {
      if (saveBtn) saveBtn.disabled = false;
      toast(error.message, 'error');
    }
  };
  saveBtn?.addEventListener('click', submit);
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); submit(); }
  });
  setTimeout(() => { input?.focus(); input?.select(); }, 30);
}

async function leaveGroup() {
  const ok = await confirmDialog('Leave group', 'You will stop receiving messages from this group. Continue?', 'Leave', true);
  if (!ok) return;
  try {
    await api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/leave', { method: 'POST' });
    removeConversation(state.activeId);
    closeActiveConversation();
    toast('You left the group.', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function removeMember(userId) {
  const member = state.members.find(item => String(item.id) === String(userId));
  const ok = await confirmDialog('Remove member', 'Remove ' + ((member && (member.displayName || member.username)) || 'this member') + ' from the group?', 'Remove', true);
  if (!ok) return;
  try {
    const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/members/' + encodeURIComponent(userId), { method: 'DELETE' });
    state.members = data.members || state.members;
    state.activeConversation = data.conversation || state.activeConversation;
    renderDetails();
    updateChatHead();
    toast('Member removed.', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function setMemberRole(userId, role) {
  const member = state.members.find(item => String(item.id) === String(userId));
  const name = (member && (member.displayName || member.username)) || 'This member';
  const ok = await confirmAction({
    title: role === 'admin' ? `Make ${name} an admin?` : `Remove admin from ${name}?`,
    body: role === 'admin'
      ? `${name} will be able to rename the group, edit its avatar, manage members and create invite links.`
      : `${name} will keep chatting in the group but will no longer be able to manage it.`,
    confirmLabel: role === 'admin' ? 'Make admin' : 'Remove admin',
  });
  if (!ok) return;
  try {
    const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/members/' + encodeURIComponent(userId), {
      method: 'PATCH',
      body: JSON.stringify({ role })
    });
    state.members = data.members || state.members;
    state.activeConversation = data.conversation || state.activeConversation;
    renderDetails();
    toast(role === 'admin' ? 'Member promoted to admin.' : 'Admin role removed.', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function editGroupAvatar() {
  const current = (state.activeConversation && state.activeConversation.avatar) || '';
  const modal = openModal({
    title: 'Group avatar',
    body: `<p class="msg-modal-copy">Choose the image shown for this group in the conversation list and chat header.</p>
      ${avatarFieldMarkup('group-avatar-edit', current)}`,
    footer: `<button type="button" class="msg-btn" data-cancel>Cancel</button>
      <button type="button" class="msg-btn msg-btn-primary" data-save-avatar>Save avatar</button>`
  });
  if (!modal) return;
  const { input } = wireAvatarField(modal.root, 'group-avatar-edit');
  const saveBtn = modal.root.querySelector('[data-save-avatar]');
  modal.root.querySelector('[data-cancel]').addEventListener('click', () => modal.close());
  const submit = async () => {
    const avatar = input ? input.value.trim() : '';
    if (avatar && !safeHttpUrl(avatar)) {
      toast('Enter an http(s) image URL or upload an image.', 'warning');
      if (input) input.focus();
      return;
    }
    if (avatar === current) { modal.close(); return; }
    if (saveBtn) saveBtn.disabled = true;
    try {
      const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId), {
        method: 'PATCH',
        body: JSON.stringify({ avatar })
      });
      modal.close();
      state.activeConversation = data.conversation;
      state.members = data.members || state.members;
      updateChatHead();
      renderDetails();
      upsertConversation(data.conversation);
      toast('Group avatar updated.', 'success');
    } catch (error) {
      if (saveBtn) saveBtn.disabled = false;
      toast(error.message, 'error');
    }
  };
  saveBtn?.addEventListener('click', submit);
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); submit(); }
  });
}

function userChoiceMarkup(user, selected) {
  return `<button type="button" class="user-choice${selected ? ' is-selected' : ''}" data-user-id="${escapeHtml(user.id)}">
    ${avatarMarkup(user)}
    <span class="user-choice-info"><strong>${escapeHtml(user.displayName || user.username || 'Unknown')}</strong><span>@${escapeHtml(user.username || 'user')}</span></span>
    ${selected ? '<span class="user-choice-check"><i data-lucide="check"></i></span>' : ''}
  </button>`;
}

async function searchUsers(query) {
  const data = await api('/api/messages/users/search?q=' + encodeURIComponent(query || ''));
  return Array.isArray(data.users) ? data.users : [];
}

async function openInviteModal() {
  const activeGroup = state.activeConversation && state.activeConversation.type === 'group'
    ? state.activeConversation
    : null;
  const activeUrl = activeGroup && activeGroup.inviteCode
    ? location.origin + '/messages?invite=' + activeGroup.inviteCode
    : '';

  const initialTab = activeGroup ? 'share' : 'join';
  const tabButton = (id, label) => `<button type="button" role="tab" class="invite-tab" id="invite-tab-${id}" data-invite-tab="${id}" aria-selected="${initialTab === id}" aria-controls="invite-panel-${id}">${label}</button>`;
  const modal = openModal({
    title: 'Group Invite Links',
    body: `<div class="invite-tabs" role="tablist" aria-label="Invite options">
        ${tabButton('join', 'Join')}
        ${tabButton('share', 'Share')}
        ${tabButton('create', 'Create')}
      </div>
      <div class="invite-panel${initialTab === 'join' ? '' : ' hidden'}" id="invite-panel-join" data-invite-panel="join" role="tabpanel" aria-labelledby="invite-tab-join">
        <div class="invite-modal-section">
          <label class="msg-modal-label" for="join-invite-input">Join with an invite link or code</label>
          <div class="invite-link-row">
            <input class="msg-input" id="join-invite-input" placeholder="Paste invite code or link" autocomplete="off" />
            <button type="button" class="msg-btn msg-btn-primary" id="join-invite-submit">Join</button>
          </div>
          <p class="msg-modal-hint">Paste a full invite link or just the code. The invite code is read from the link for you.</p>
          <p class="msg-modal-hint" id="join-invite-preview" hidden></p>
        </div>
      </div>
      <div class="invite-panel${initialTab === 'share' ? '' : ' hidden'}" id="invite-panel-share" data-invite-panel="share" role="tabpanel" aria-labelledby="invite-tab-share">
        ${activeGroup ? `<div class="invite-modal-section">
          <label class="msg-modal-label" for="active-invite-url">Invite link for ${escapeHtml(conversationName(activeGroup))}</label>
          <div class="invite-link-row">
            <input class="msg-input" id="active-invite-url" readonly value="${escapeHtml(activeUrl || 'No invite link yet')}" />
            <button type="button" class="msg-btn" id="copy-active-invite"${activeUrl ? '' : ' disabled'}>Copy</button>
            ${state.myRole === 'admin' ? '<button type="button" class="msg-btn" id="rotate-active-invite">New Link</button>' : ''}
          </div>
          <p class="msg-modal-hint">Anyone with this link can join this group. New Link replaces the old one.</p>
        </div>` : '<p class="msg-modal-copy">Open a group conversation to copy or rotate its invite link.</p>'}
      </div>
      <div class="invite-panel${initialTab === 'create' ? '' : ' hidden'}" id="invite-panel-create" data-invite-panel="create" role="tabpanel" aria-labelledby="invite-tab-create">
        <div class="invite-modal-section">
          <label class="msg-modal-label" for="create-invite-group-name">Create a new invite link</label>
          <div class="invite-link-row">
            <input class="msg-input" id="create-invite-group-name" maxlength="64" placeholder="Group name (e.g. Party Squad)" autocomplete="off" />
            <button type="button" class="msg-btn msg-btn-primary" id="create-invite-group-btn">Create Link</button>
          </div>
          <p class="msg-modal-hint">Creates a new empty group with an invite link you can share.</p>
        </div>
      </div>`,
    footer: '<button type="button" class="msg-btn" data-modal-close>Close</button>'
  });
  if (!modal) return;
  modal.root.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', () => modal.close()));

  const selectInviteTab = (tab) => {
    modal.root.querySelectorAll('[data-invite-tab]').forEach(button => {
      const on = button.getAttribute('data-invite-tab') === tab;
      button.setAttribute('aria-selected', on ? 'true' : 'false');
      button.classList.toggle('is-active', on);
    });
    modal.root.querySelectorAll('[data-invite-panel]').forEach(panel => {
      panel.classList.toggle('hidden', panel.getAttribute('data-invite-panel') !== tab);
    });
  };
  modal.root.querySelectorAll('[data-invite-tab]').forEach(button => {
    button.addEventListener('click', () => selectInviteTab(button.getAttribute('data-invite-tab')));
  });
  selectInviteTab(initialTab);

  const joinBtn = modal.root.querySelector('#join-invite-submit');
  const joinInput = modal.root.querySelector('#join-invite-input');
  const joinPreview = modal.root.querySelector('#join-invite-preview');
  const parseInviteCode = (raw) => {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (value.includes('invite=')) return value.split('invite=').pop().split('&')[0];
    return value;
  };
  const updateJoinPreview = () => {
    if (!joinPreview || !joinInput) return;
    const code = parseInviteCode(joinInput.value);
    if (!code) { joinPreview.hidden = true; joinPreview.textContent = ''; return; }
    joinPreview.hidden = false;
    joinPreview.textContent = `Invite code: ${code}`;
  };
  joinInput?.addEventListener('input', updateJoinPreview);
  if (joinBtn && joinInput) {
    const submitJoin = async () => {
      const code = parseInviteCode(joinInput.value);
      if (!code) return toast('Enter an invite code or link.', 'warning');
      joinBtn.disabled = true;
      try {
        const joined = await api('/api/messages/invites/' + encodeURIComponent(code) + '/join', { method: 'POST' });
        modal.close();
        upsertConversation(joined.conversation);
        await loadConversations();
        await selectConversation(joined.conversation.id);
        toast('Joined group', 'success');
      } catch (error) {
        joinBtn.disabled = false;
        toast(error.message || 'Invalid invite link.', 'error');
      }
    };
    joinBtn.addEventListener('click', submitJoin);
    joinInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); submitJoin(); }
    });
  }

  const copyActiveBtn = modal.root.querySelector('#copy-active-invite');
  const activeUrlInput = modal.root.querySelector('#active-invite-url');
  if (copyActiveBtn && activeUrlInput) {
    copyActiveBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(activeUrlInput.value);
        toast('Invite link copied.', 'success');
      } catch {
        toast('Could not copy link.', 'error');
      }
    });
  }

  const rotateBtn = modal.root.querySelector('#rotate-active-invite');
  if (rotateBtn && activeUrlInput && activeGroup) {
    rotateBtn.addEventListener('click', async () => {
      const rotated = await rotateInvite();
      if (!rotated) return;
      const updated = state.activeConversation && state.activeConversation.inviteCode
        ? location.origin + '/messages?invite=' + state.activeConversation.inviteCode
        : '';
      activeUrlInput.value = updated;
      if (copyActiveBtn) copyActiveBtn.disabled = !updated;
      if (updated) {
        try { await navigator.clipboard.writeText(updated); } catch {}
      }
    });
  }

  const createBtn = modal.root.querySelector('#create-invite-group-btn');
  const createInput = modal.root.querySelector('#create-invite-group-name');
  if (createBtn && createInput) {
    createBtn.addEventListener('click', async () => {
      const groupName = createInput.value.trim() || 'Invite Group';
      createBtn.disabled = true;
      try {
        const data = await api('/api/messages/conversations/group', {
          method: 'POST',
          body: JSON.stringify({ name: groupName, memberIds: [], allowEmpty: true })
        });
        const code = data.conversation && data.conversation.inviteCode;
        const shareUrl = code ? location.origin + '/messages?invite=' + code : '';
        if (shareUrl) {
          try { await navigator.clipboard.writeText(shareUrl); } catch {}
        }
        modal.close();
        upsertConversation(data.conversation);
        await selectConversation(data.conversation.id);
        toast(shareUrl ? 'Group created & invite link copied' : 'Group created', 'success');
      } catch (error) {
        createBtn.disabled = false;
        toast(error.message || 'Could not create invite group.', 'error');
      }
    });
  }
}

async function openNewDM() {
  const modal = openModal({
    title: 'New direct message',
    body: `<div class="msg-search-row"><i data-lucide="search"></i><input class="msg-input" id="dm-user-search" placeholder="Search by name or Discord ID" autocomplete="off" /></div>
      <div class="modal-user-results" id="dm-user-results"><p class="modal-empty">Loading people...</p></div>`,
    footer: '<button type="button" class="msg-btn" data-modal-close>Cancel</button>'
  });
  if (!modal) return;
  modal.root.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', () => modal.close()));
  const results = modal.root.querySelector('#dm-user-results');
  const search = modal.root.querySelector('#dm-user-search');
  const load = async (query) => {
    try {
      const users = await searchUsers(query);
      results.innerHTML = users.length
        ? users.map(user => userChoiceMarkup(user, false)).join('')
        : '<p class="modal-empty">No people found.</p>';
      refreshIcons();
    } catch (error) {
      results.innerHTML = '<p class="modal-empty">' + escapeHtml(error.message) + '</p>';
    }
  };
  results.addEventListener('click', async (event) => {
    const choice = event.target.closest('[data-user-id]');
    if (!choice) return;
    const userId = choice.getAttribute('data-user-id');
    choice.classList.add('is-selected');
    try {
      const data = await api('/api/messages/conversations/dm', {
        method: 'POST',
        body: JSON.stringify({ userId })
      });
      modal.close();
      upsertConversation(data.conversation);
      await selectConversation(data.conversation.id);
    } catch (error) {
      choice.classList.remove('is-selected');
      toast(error.message, 'error');
    }
  });
  let timer = null;
  search.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => load(search.value.trim()), 250);
  });
  load('');
}

async function openNewGroup() {
  const selected = new Map();
  const modal = openModal({
    title: 'New group chat',
    body: `<label class="msg-modal-label" for="group-name">Group name <span class="details-empty">(optional)</span></label>
      <input class="msg-input" id="group-name" maxlength="64" placeholder="The Moon Squad" />
      ${avatarFieldMarkup('group-avatar', '')}
      <p class="msg-modal-hint" id="group-create-hint">Add a group name or pick at least one person to enable Create group.</p>
      <div class="selected-chips" id="group-selected"></div>
      <div class="msg-search-row"><i data-lucide="search"></i><input class="msg-input" id="group-user-search" placeholder="Search people to add" autocomplete="off" /></div>
      <div class="modal-user-results" id="group-user-results"><p class="modal-empty">Loading people...</p></div>`,
    footer: `<button type="button" class="msg-btn" data-modal-close>Cancel</button>
      <button type="button" class="msg-btn msg-btn-primary" data-create-group aria-describedby="group-create-hint" disabled>Create group</button>`
  });
  if (!modal) return;
  modal.root.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', () => modal.close()));
  const results = modal.root.querySelector('#group-user-results');
  const search = modal.root.querySelector('#group-user-search');
  const chips = modal.root.querySelector('#group-selected');
  const createButton = modal.root.querySelector('[data-create-group]');
  const nameInputEl = modal.root.querySelector('#group-name');
  const createHint = modal.root.querySelector('#group-create-hint');
  const avatarField = wireAvatarField(modal.root, 'group-avatar');
  const updateCreateBtn = () => {
    const hasName = Boolean(nameInputEl && nameInputEl.value.trim().length > 0);
    const disabled = selected.size === 0 && !hasName;
    createButton.disabled = disabled;
    if (createHint) {
      createHint.textContent = disabled
        ? 'Add a group name or pick at least one person to enable Create group.'
        : 'Ready to create your group.';
    }
  };
  if (nameInputEl) {
    nameInputEl.addEventListener('input', updateCreateBtn);
  }
  const renderChips = () => {
    chips.innerHTML = [...selected.values()].map(user => `<span class="selected-chip">${escapeHtml(user.displayName || user.username)}<button type="button" data-remove-user="${escapeHtml(user.id)}" aria-label="Remove"><i data-lucide="x"></i></button></span>`).join('');
    updateCreateBtn();
    refreshIcons();
  };
  chips.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-user]');
    if (!button) return;
    selected.delete(button.getAttribute('data-remove-user'));
    renderChips();
    const choices = results.querySelectorAll('[data-user-id]');
    choices.forEach(choice => {
      if (selected.has(choice.getAttribute('data-user-id'))) choice.classList.add('is-selected');
      else choice.classList.remove('is-selected');
    });
  });
  const load = async (query) => {
    try {
      const users = await searchUsers(query);
      results.innerHTML = users.length
        ? users.map(user => userChoiceMarkup(user, selected.has(String(user.id)))).join('')
        : '<p class="modal-empty">No people found.</p>';
      refreshIcons();
    } catch (error) {
      results.innerHTML = '<p class="modal-empty">' + escapeHtml(error.message) + '</p>';
    }
  };
  results.addEventListener('click', (event) => {
    const choice = event.target.closest('[data-user-id]');
    if (!choice) return;
    const userId = choice.getAttribute('data-user-id');
    const user = { id: userId, displayName: choice.querySelector('strong')?.textContent || 'User', username: (choice.querySelector('.user-choice-info span')?.textContent || '').replace(/^@/, '') };
    if (selected.has(userId)) selected.delete(userId);
    else selected.set(userId, user);
    renderChips();
    choice.classList.toggle('is-selected', selected.has(userId));
  });
  let timer = null;
  search.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => load(search.value.trim()), 250);
  });
  createButton.addEventListener('click', async () => {
    const nameInput = modal.root.querySelector('#group-name');
    const avatarValue = avatarField.input ? avatarField.input.value.trim() : '';
    if (avatarValue && !safeHttpUrl(avatarValue)) {
      toast('Enter an http(s) image URL or upload an image.', 'warning');
      avatarField.input.focus();
      return;
    }
    createButton.disabled = true;
    try {
      const data = await api('/api/messages/conversations/group', {
        method: 'POST',
        body: JSON.stringify({
          name: nameInput ? nameInput.value.trim() : '',
          avatar: avatarValue,
          memberIds: [...selected.keys()],
          allowEmpty: selected.size === 0
        })
      });
      modal.close();
      upsertConversation(data.conversation);
      await selectConversation(data.conversation.id);
    } catch (error) {
      createButton.disabled = false;
      toast(error.message, 'error');
    }
  });
  renderChips();
  load('');
}

async function addMemberToGroup(userId) {
  if (!state.activeId || !userId) return;
  try {
    const data = await api('/api/messages/conversations/' + encodeURIComponent(state.activeId) + '/members', {
      method: 'POST',
      body: JSON.stringify({ userId })
    });
    state.members = data.members || state.members;
    state.activeConversation = data.conversation || state.activeConversation;
    state.detailsLoadedFor = null;
    addMemberOpen = false;
    updateChatHead();
    renderDetails();
    loadDetailsExtras();
    toast('Member added.', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function openInvite(code) {
  try {
    const data = await api('/api/messages/invites/' + encodeURIComponent(code));
    const invite = data.invite || {};
    const modal = openModal({
      title: 'Join group chat',
      body: `<div class="invite-preview">
        ${avatarMarkup({ displayName: invite.name || 'Group chat', avatar: invite.avatar }, 'large')}
        <h3>${escapeHtml(invite.name || 'Group chat')}</h3>
        <p>${escapeHtml(String(invite.memberCount || 0))} members</p>
      </div>`,
      footer: `<button type="button" class="msg-btn" data-modal-close>Not now</button>
        <button type="button" class="msg-btn msg-btn-primary" data-join-invite>Join group</button>`
    });
    if (!modal) return;
    modal.root.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', () => modal.close()));
    modal.root.querySelector('[data-join-invite]').addEventListener('click', async () => {
      try {
        const joined = await api('/api/messages/invites/' + encodeURIComponent(code) + '/join', { method: 'POST' });
        modal.close();
        upsertConversation(joined.conversation);
        await loadConversations();
        await selectConversation(joined.conversation.id, { keepInvite: true });
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        history.replaceState({ conversationId: joined.conversation.id }, '', url.pathname + url.search);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  } catch (error) {
    toast(error.message, 'error');
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    history.replaceState({}, '', url.pathname + url.search);
  }
}

function openMessageMoreMenu(anchor, message) {
  const items = [
    { label: 'Copy text', onSelect: () => copyMessage(message) },
    { label: message.pinned ? 'Unpin' : 'Pin', onSelect: () => pinMessage(message) },
    { label: 'Forward', onSelect: () => openForward(message) },
  ];
  if (message.mine) items.push({ label: 'Edit', onSelect: () => startEdit(message) });
  if (message.mine) items.push({ label: 'Delete', danger: true, onSelect: () => deleteMessage(message) });
  moreMenu(anchor, items);
}

function bindMessageListEvents() {
  const list = $('message-list');
  if (!list) return;
  list.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const row = actionEl.closest('.msg-row');
    if (!row) return;
    const message = state.messages.find(item => Number(item.id) === Number(row.getAttribute('data-message-id')));
    if (!message) return;
    const action = actionEl.getAttribute('data-action');
    if (action === 'reply') startReply(message);
    else if (action === 'react') openReactionPicker(message);
    else if (action === 'more') openMessageMoreMenu(actionEl, message);
    else if (action === 'react-toggle') toggleReaction(message, actionEl.getAttribute('data-emoji'));
    else if (action === 'copy') copyMessage(message);
    else if (action === 'pin') pinMessage(message);
    else if (action === 'edit') startEdit(message);
    else if (action === 'delete') deleteMessage(message);
    else if (action === 'forward') openForward(message);
    else if (action === 'lightbox') openLightbox(actionEl.getAttribute('data-url'), actionEl.getAttribute('data-name'));
    else if (action === 'jump-message') jumpToMessage(actionEl.getAttribute('data-message-id'));
  });
  list.addEventListener('scroll', updateScrollButton, { passive: true });
}

function bindEvents() {
  const convList = $('conversation-list');
  if (convList) {
    convList.addEventListener('click', (event) => {
      if (event.target.closest('#clear-conv-filters')) {
        state.search = '';
        state.filter = 'all';
        const searchEl = $('conv-search');
        if (searchEl) searchEl.value = '';
        document.querySelectorAll('[data-filter]').forEach(tab => {
          const active = tab.getAttribute('data-filter') === 'all';
          tab.classList.toggle('is-active', active);
          tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        renderConversationList();
        return;
      }
      const item = event.target.closest('[data-conv]');
      if (item) selectConversation(item.getAttribute('data-conv'));
    });
  }

  document.querySelectorAll('[data-filter]').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-filter]').forEach(item => {
        const active = item === tab;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      state.filter = tab.getAttribute('data-filter');
      renderConversationList();
    });
  });

  const convSearch = $('conv-search');
  if (convSearch) {
    convSearch.addEventListener('input', () => {
      state.search = convSearch.value;
      renderConversationList();
    });
  }

  const invitesBtn = $('msg-invites');
  if (invitesBtn) invitesBtn.addEventListener('click', openInviteModal);
  const newDm = $('msg-new-dm');
  if (newDm) newDm.addEventListener('click', openNewDM);
  const newGroup = $('msg-new-group');
  if (newGroup) newGroup.addEventListener('click', openNewGroup);
  const emptyNew = $('msg-empty-new');
  if (emptyNew) emptyNew.addEventListener('click', openNewDM);

  const vcBtn = $('chat-vc-btn');
  if (vcBtn) vcBtn.addEventListener('click', togglePrivateVoice);
  const vcMuteBtn = $('dm-vc-mute');
  if (vcMuteBtn) vcMuteBtn.addEventListener('click', () => {
    state.vc.muted = !state.vc.muted;
    if (state.vc.stream) {
      state.vc.stream.getAudioTracks().forEach(t => { t.enabled = !state.vc.muted; });
    }
    updatePrivateVoiceUi();
  });
  const vcDeafBtn = $('dm-vc-deafen');
  if (vcDeafBtn) vcDeafBtn.addEventListener('click', () => {
    state.vc.deafened = !state.vc.deafened;
    state.vc.pcs.forEach(entry => {
      if (entry.audio) entry.audio.muted = state.vc.deafened;
    });
    // Deafen also silences the mic (as the voice dock does); undeafen restores it.
    if (state.vc.deafened) {
      state.vc.mutedBeforeDeafen = state.vc.muted;
      state.vc.muted = true;
    } else {
      state.vc.muted = Boolean(state.vc.mutedBeforeDeafen);
    }
    if (state.vc.stream) {
      state.vc.stream.getAudioTracks().forEach(t => { t.enabled = !state.vc.muted; });
    }
    updatePrivateVoiceUi();
  });
  const vcLeaveBtn = $('dm-vc-leave');
  if (vcLeaveBtn) vcLeaveBtn.addEventListener('click', leavePrivateVoice);
  window.addEventListener('beforeunload', () => {
    if (state.vc.joined) leavePrivateVoice();
  });

  const logoutBtn = $('msg-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      if (state.vc.joined) leavePrivateVoice();
      try {
        await api('/api/account/logout', { method: 'POST' });
      } catch { /* clear local state and redirect regardless */ }
      if (state.wsPingTimer) {
        clearInterval(state.wsPingTimer);
        state.wsPingTimer = null;
      }
      if (state.ws) {
        try { state.ws.close(); } catch { /* ignore */ }
      }
      window.location.assign('/?tab=signin');
    });
  }

  const back = $('msg-back');
  if (back) back.addEventListener('click', () => {
    if (state.historyDepth > 0) {
      history.back();
    } else {
      closeActiveConversation();
    }
  });

  window.addEventListener('popstate', (event) => {
    if (state.historyDepth > 0) state.historyDepth -= 1;
    const cid = event.state?.conversationId ? String(event.state.conversationId) : null;
    if (cid && cid !== String(state.activeId || '')) {
      selectConversation(cid, { noFocus: true, keepInvite: true });
    } else if (!cid && state.activeId) {
      closeActiveConversation();
    }
  });

  const detailsBtn = $('chat-details-btn');
  if (detailsBtn) detailsBtn.addEventListener('click', () => openDetails());
  const detailsClose = $('details-close');
  if (detailsClose) detailsClose.addEventListener('click', closeDetails);
  const detailsBackdrop = $('details-backdrop');
  if (detailsBackdrop) detailsBackdrop.addEventListener('click', closeDetails);

  const pinsBtn = $('chat-pins-btn');
  if (pinsBtn) {
    pinsBtn.addEventListener('click', () => {
      openDetails();
      state.detailsLoadedFor = null;
      loadDetailsExtras().then(() => {
        const section = $('details-pins-section');
        if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }).catch(() => {});
    });
  }

  const searchBtn = $('chat-search-btn');
  if (searchBtn) {
    searchBtn.addEventListener('click', () => {
      const panel = $('message-search-panel');
      show(panel, !panel || panel.classList.contains('hidden'));
      const input = $('message-search-input');
      if (input && panel && !panel.classList.contains('hidden')) input.focus();
    });
  }
  const searchClose = $('message-search-close');
  if (searchClose) searchClose.addEventListener('click', () => {
    show($('message-search-panel'), false);
    const results = $('message-search-results');
    if (results) results.innerHTML = '';
  });
  const searchInput = $('message-search-input');
  if (searchInput) searchInput.addEventListener('input', runMessageSearch);
  const searchResults = $('message-search-results');
  if (searchResults) {
    searchResults.addEventListener('click', (event) => {
      const item = event.target.closest('[data-jump]');
      if (item) jumpToMessage(item.getAttribute('data-jump'));
    });
  }

  const loadOlder = $('load-older');
  if (loadOlder) {
    loadOlder.addEventListener('click', async () => {
      if (!state.activeId || !state.messages.length) return;
      loadOlder.disabled = true;
      try {
        await loadMessages(state.activeId, state.messages[0].id);
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        loadOlder.disabled = false;
      }
    });
  }

  const scrollBottom = $('msg-scroll-bottom');
  if (scrollBottom) scrollBottom.addEventListener('click', () => scrollToBottom(true));

  const detailsBody = $('details-body');
  if (detailsBody) {
    detailsBody.addEventListener('click', (event) => {
      const addChoice = event.target.closest('#member-search-results [data-user-id]');
      if (addChoice) {
        addMemberToGroup(addChoice.getAttribute('data-user-id'));
        return;
      }
      const memberMenuBtn = event.target.closest('[data-member-menu]');
      if (memberMenuBtn) {
        event.preventDefault();
        const userId = memberMenuBtn.getAttribute('data-member-menu');
        const member = state.members.find(item => String(item.id) === String(userId));
        if (!member) return;
        const items = [];
        if (member.role !== 'admin') items.push({ label: 'Make admin', onSelect: () => setMemberRole(userId, 'admin') });
        else items.push({ label: 'Remove admin', onSelect: () => setMemberRole(userId, 'member') });
        items.push({ label: 'Remove member', danger: true, onSelect: () => removeMember(userId) });
        moreMenu(memberMenuBtn, items);
        return;
      }
      const actionEl = event.target.closest('[data-daction]');
      if (actionEl) {
        const action = actionEl.getAttribute('data-daction');
        const userId = actionEl.getAttribute('data-user');
        if (action === 'rename') renameGroup();
        else if (action === 'avatar') editGroupAvatar();
        else if (action === 'add-member') { addMemberOpen = !addMemberOpen; renderDetails(); }
        else if (action === 'remove') removeMember(userId);
        else if (action === 'promote') setMemberRole(userId, 'admin');
        else if (action === 'demote') setMemberRole(userId, 'member');
        else if (action === 'copy-invite') copyInvite();
        else if (action === 'rotate-invite') rotateInvite();
        else if (action === 'block') blockUser(userId);
        else if (action === 'unblock') unblockUser(userId);
        else if (action === 'lightbox') openLightbox(actionEl.getAttribute('data-url'), actionEl.getAttribute('data-name'));
        else if (action === 'leave') leaveGroup();
        return;
      }
      const jump = event.target.closest('[data-jump]');
      if (jump) jumpToMessage(jump.getAttribute('data-jump'));
    });
  }

  const composer = $('composer-input');
  if (composer) {
    composer.addEventListener('input', () => {
      autoGrow();
      noteComposerTyping();
    });
    composer.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendMessage();
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelComposerContext();
      }
    });
    composer.addEventListener('paste', (event) => {
      const items = Array.from((event.clipboardData && event.clipboardData.files) || []);
      if (items.length) {
        event.preventDefault();
        handleFiles(items);
      }
    });
  }
  const send = $('composer-send');
  if (send) send.addEventListener('click', sendMessage);
  const replyClose = $('composer-reply-close');
  if (replyClose) replyClose.addEventListener('click', cancelComposerContext);
  const editClose = $('composer-edit-close');
  if (editClose) editClose.addEventListener('click', cancelComposerContext);

  const attach = $('composer-attach');
  const fileInput = $('composer-file');
  if (attach && fileInput) {
    attach.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => handleFiles(fileInput.files));
  }
  const attachments = $('composer-attachments');
  if (attachments) {
    attachments.addEventListener('click', (event) => {
      const button = event.target.closest('[data-remove-attachment]');
      if (!button) return;
      state.pendingAttachments.splice(Number(button.getAttribute('data-remove-attachment')), 1);
      renderPendingAttachments();
    });
  }

  const emojiButton = $('composer-emoji');
  const emojiPanel = $('emoji-panel');
  if (emojiButton && emojiPanel) {
    emojiPanel.innerHTML = COMPOSER_EMOJI.map(emoji => `<button type="button" class="emoji-btn" data-composer-emoji="${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>`).join('');
    emojiButton.addEventListener('click', () => show(emojiPanel, emojiPanel.classList.contains('hidden')));
    emojiPanel.addEventListener('click', (event) => {
      const button = event.target.closest('[data-composer-emoji]');
      if (!button || !composer) return;
      const emoji = button.getAttribute('data-composer-emoji');
      const start = composer.selectionStart || composer.value.length;
      const end = composer.selectionEnd || start;
      composer.value = composer.value.slice(0, start) + emoji + composer.value.slice(end);
      composer.selectionStart = composer.selectionEnd = start + emoji.length;
      composer.focus();
      autoGrow();
      show(emojiPanel, false);
    });
    document.addEventListener('click', (event) => {
      if (emojiPanel.classList.contains('hidden')) return;
      if (emojiPanel.contains(event.target) || emojiButton.contains(event.target)) return;
      show(emojiPanel, false);
    });
  }

  const voice = $('composer-voice');
  if (voice) voice.addEventListener('click', toggleVoiceRecording);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.activeId && isNearBottom()) markConversationRead();
  });

  window.addEventListener('hashchange', () => {});
  window.addEventListener('beforeunload', () => {
    if (state.ws) {
      try { state.ws.close(1000, 'Leaving'); } catch (e) { /* ignore */ }
    }
  });
}

async function toggleVoiceRecording() {
  if (state.voice && state.voice.recording) {
    stopVoiceRecording();
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    toast('Voice recording is not supported by this browser.', 'error');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
      .find(type => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) || '';
    const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
    const chunks = [];
    const voiceState = { recorder, stream, chunks, startedAt: Date.now(), recording: true };
    state.voice = voiceState;
    const status = $('voice-status');
    const button = $('composer-voice');
    if (button) button.classList.add('is-recording');
    const timer = setInterval(() => {
      if (!state.voice || !state.voice.recording) {
        clearInterval(timer);
        return;
      }
      if (status) {
        const seconds = Math.floor((Date.now() - voiceState.startedAt) / 1000);
        status.textContent = 'Recording ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' - tap the microphone to stop.';
      }
    }, 250);
    voiceState.timer = timer;
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener('stop', async () => {
      voiceState.recording = false;
      clearInterval(timer);
      stream.getTracks().forEach(track => track.stop());
      if (button) button.classList.remove('is-recording');
      if (status) { status.textContent = 'Uploading voice note...'; }
      const durationMs = Date.now() - voiceState.startedAt;
      const mime = recorder.mimeType || 'audio/webm';
      const extension = mime.includes('ogg') ? 'ogg' : 'webm';
      const blob = new Blob(chunks, { type: mime });
      state.voice = null;
      if (!blob.size) {
        if (status) status.textContent = '';
        show(status, false);
        return;
      }
      try {
        const file = new File([blob], 'voice-' + Date.now() + '.' + extension, { type: mime.split(';')[0] });
        const attachment = await uploadFile(file, { kind: 'audio', durationMs });
        state.pendingAttachments.push(attachment);
        renderPendingAttachments();
        if (status) status.textContent = 'Voice note ready. Press send.';
        setTimeout(() => { show(status, false); }, 2500);
      } catch (error) {
        if (status) status.textContent = error.message;
        toast(error.message, 'error');
      }
    });
    recorder.start();
    if (status) {
      status.textContent = 'Recording 0:00 - tap the microphone to stop.';
      show(status, true);
    }
  } catch (error) {
    toast('Microphone access was blocked. Allow it in your browser settings.', 'error');
  }
}

function stopVoiceRecording() {
  if (!state.voice || !state.voice.recorder) return;
  try { state.voice.recorder.stop(); } catch (e) { /* ignore */ }
  if (state.voice.stream) state.voice.stream.getTracks().forEach(track => track.stop());
  const status = $('voice-status');
  if (status) status.textContent = 'Preparing voice note...';
}

async function init() {
  if (window.parent && window.parent !== window) document.body.classList.add('is-embedded');
  bindEvents();
  bindMessageListEvents();
  try {
    const data = await api('/api/account/me');
    if (!data.authenticated) throw Object.assign(new Error('Sign in required.'), { status: 401 });
    state.me = data.user;
  } catch (error) {
    show($('messages-loading'), false);
    show($('messages-gate'), true);
    return;
  }

  show($('messages-loading'), false);
  show($('messages-gate'), false);
  show($('messages-shell'), true);
  renderMe();
  await loadBlocks();
  try {
    await loadConversations();
  } catch (error) {
    toast(error.message, 'error');
  }
  connectSocket();

  const params = new URLSearchParams(window.location.search);
  const invite = params.get('invite');
  if (invite) {
    openInvite(invite);
    return;
  }
  const conversationId = params.get('c') || params.get('conversationId');
  if (conversationId && conversationById(conversationId)) {
    selectConversation(conversationId, { noFocus: true });
  } else if (state.conversations.length) {
    selectConversation(state.conversations[0].id, { noFocus: true });
  }
  window.addEventListener('moonvoice:change', (event) => {
    state.dockRemote = event.detail || null;
    updatePrivateVoiceUi();
  });
  window.addEventListener('load', refreshIcons);
  updatePrivateVoiceUi();
  refreshIcons();
}

init().catch((error) => {
  show($('messages-loading'), false);
  show($('messages-gate'), true);
  toast(error.message || 'Could not open messages.', 'error');
});
