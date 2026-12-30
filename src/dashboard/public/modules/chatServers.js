import { State, $, toast, escHtml, initIcons } from '../core.js';
import { getNavigationSignal } from '../app.js';
import { showDestructiveConfirm } from '../js/overlay.js';
import { skeletonHtml, emptyStateHtml, errorStateHtml, offlineBannerHtml, isOffline } from '../js/list-state.js';

// C2: Chat > Servers guild mirror inside the website shell.
// Reuses the beta API unchanged (src/dashboard/routes/beta.js):
//   GET    /api/beta/servers
//   GET    /api/beta/servers/:guildId/channels
//   GET    /api/beta/servers/:guildId/members            (mention autocomplete)
//   GET    /api/beta/servers/:guildId/:channelId/messages?limit=&before=&after=
//   POST   /api/beta/servers/:guildId/:channelId/messages { content, reply_to }
//   PATCH  /api/beta/servers/:guildId/:channelId/messages/:messageId
//   DELETE /api/beta/servers/:guildId/:channelId/messages/:messageId
//   GET    /api/beta/stream?guild=&channel=             (SSE, same payloads)
//   POST   /api/beta/translate { q, to, from }           GET /api/beta/translate/langs
//   GET    /api/beta/unfurl?url=
//   GET/POST /api/notifications/channel-read            (read watermark)
// The beta API has no reaction or file-upload endpoint for server
// channels (beta/shared/chat.js renders media links instead), so none
// is invented here; media URLs render as embeds and GIF links unfurl.

export function serversUrl() { return '/api/beta/servers'; }
export function channelsUrl(guildId) { return `/api/beta/servers/${encodeURIComponent(guildId)}/channels`; }
export function membersUrl(guildId) { return `/api/beta/servers/${encodeURIComponent(guildId)}/members`; }
export function messagesUrl(guildId, channelId, params = '') {
  return `/api/beta/servers/${encodeURIComponent(guildId)}/${encodeURIComponent(channelId)}/messages${params}`;
}
export function messageUrl(guildId, channelId, messageId) {
  return messagesUrl(guildId, channelId, `/${encodeURIComponent(messageId)}`);
}
export function streamUrl(guildId, channelId, lastMessageId = '') {
  const url = `/api/beta/stream?guild=${encodeURIComponent(guildId)}&channel=${encodeURIComponent(channelId)}`;
  // The server first sends everything newer than this message.
  return lastMessageId ? `${url}&last_event_id=${encodeURIComponent(lastMessageId)}` : url;
}
export function snowCompare(a, b) {
  const sa = String(a || ''), sb = String(b || '');
  if (sa === sb) return 0;
  if (!sa) return -1;
  if (!sb) return 1;
  if (sa.length !== sb.length) return sa.length - sb.length;
  return sa < sb ? -1 : 1;
}
export function sortMessages(rows) {
  return [...(rows || [])].sort((x, y) => {
    const bySnow = snowCompare(x.message_id, y.message_id);
    if (bySnow) return bySnow;
    return (Number(x.created_at) || 0) - (Number(y.created_at) || 0);
  });
}
export function isOwnMessage(msg, user) {
  if (!msg || !user) return false;
  if (msg.author_id != null && user.userId != null) return String(msg.author_id) === String(user.userId);
  return !!user.username && msg.username === user.username;
}

const guildKey = 'ms_chat_guild';
const channelKey = (g) => `ms_chat_channel_${g}`;

let servers = [];
let guildId = '';
let channels = [];
let channelId = '';
let members = [];
let messages = [];
let replyTo = null;
let editId = '';
let lastReadId = '0';
let evtSource = null;
let streamRetryTimer = null;
let streamRetries = 0;
let markReadTimer = null;
let langEntries = null;
const translateLangKey = 'ms_cs_translate_lang';
let translateLang = (() => { try { return localStorage.getItem(translateLangKey) || 'en'; } catch { return 'en'; } })();
const translateCache = new Map();
const shownTranslation = new Set();
function translateKey(mid, lang = translateLang) { return `${urlSafe(mid)}|${String(lang || 'en')}`; }
function urlSafe(v) { return String(v == null ? '' : v); }

let voiceChannels = [];
let voiceConnectedId = null;
let activeKind = 'text';
let selectedVoiceChannelId = '';
let voiceBridge = { loading: false, error: '', channelId: null, channelName: null, connected: false };
let searchQuery = '';
let pendingNew = 0;
let notifyPref = { level: 'all', scope: 'default' };
let voiceEventsWired = false;

function draftKey(g, c) { return `ms_server_draft_${g}_${c}`; }
function readDraft(g, c) { try { return sessionStorage.getItem(draftKey(g, c)) || ''; } catch { return ''; } }
function writeDraft(g, c, value) {
  try {
    if (value) sessionStorage.setItem(draftKey(g, c), value);
    else sessionStorage.removeItem(draftKey(g, c));
  } catch {}
}
function activeVoiceState() {
  return window.MoonVoiceDock?.enabled ? window.MoonVoiceDock.state() : null;
}
function isInVoiceChannel(channelIdValue) {
  const dock = activeVoiceState();
  return Boolean(dock?.active && dock.kind === 'server' && String(dock.channelId) === String(channelIdValue));
}

export function stopChatServersStream() {
  if (evtSource) { try { evtSource.close(); } catch {} evtSource = null; }
  if (streamRetryTimer) { clearTimeout(streamRetryTimer); streamRetryTimer = null; }
  if (markReadTimer) { clearTimeout(markReadTimer); markReadTimer = null; }
}

async function fetchJson(url, options) {
  const res = await fetch(url, { credentials: 'include', ...options }).catch(() => {
    throw new Error('No connection. Check your internet and try again.');
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}

// Discord-style inline markdown on already-escaped text. Text inside links is
// left alone so URLs keep their underscores and asterisks.
function applyMarkdown(html) {
  const codes = [];
  let h = html.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  let anchor = 0;
  h = h.split(/(<[^>]+>)/g).map((part) => {
    if (part.startsWith('<')) {
      if (/^<a[\s>]/i.test(part)) anchor += 1;
      else if (/^<\/a>/i.test(part)) anchor = Math.max(0, anchor - 1);
      return part;
    }
    if (anchor) return part;
    return part
      .replace(/\*\*([^*\n][^*]*?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/__([^_\n]+?)__/g, '<u>$1</u>')
      .replace(/~~([^~\n]+?)~~/g, '<s>$1</s>');
  }).join('');
  return h.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code class="cs-code">${codes[Number(i)]}</code>`);
}

function renderContent(content) {
  let h = escHtml(content || '');
  h = h.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, (full, pre, url) => {
    const clean = url.replace(/[.,!?;:)\]]+$/, '');
    const trail = url.slice(clean.length);
    if (/\.(png|jpe?g|gif|webp|svg)(\?[^\s<]*)?$/i.test(clean)) {
      return `${pre}<a href="${clean}" target="_blank" rel="noopener"><img loading="lazy" class="cs-embed" src="${clean}" alt="Attachment" /></a>${trail}`;
    }
    if (/\.(mp4|webm|mov)(\?[^\s<]*)?$/i.test(clean)) {
      return `${pre}<video class="cs-embed" src="${clean}" controls preload="metadata" playsinline></video>${trail}`;
    }
    if (/(tenor|giphy)/i.test(clean)) {
      return `${pre}<a href="${clean}" target="_blank" rel="noopener" data-unfurl="${clean}">${clean}</a>${trail}`;
    }
    return `${pre}<a href="${clean}" target="_blank" rel="noopener">${clean}</a>${trail}`;
  });
  h = h.replace(/(^|\s)@([^\s<@]+)/g, '$1<span class="cs-mention">@$2</span>');
  return applyMarkdown(h).replace(/\n/g, '<br>');
}

function shortTime(ms) {
  if (!ms) return '';
  return new Date(Number(ms)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function dayLabel(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function avatarHtml(m) {
  const name = m.username || 'Member';
  if (m.avatar && /^https?:\/\//i.test(String(m.avatar))) {
    return `<img class="cs-avatar" src="${escHtml(m.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  }
  return `<span class="cs-avatar cs-avatar-fallback" aria-hidden="true">${escHtml(initials(name))}</span>`;
}

function scrollToBottom(box) {
  if (box) box.scrollTop = box.scrollHeight;
}

function updateJumpPill(nearBottom) {
  const pill = $('cs-jump-latest');
  if (!pill) return;
  if (nearBottom) pendingNew = 0;
  const show = pendingNew > 0 && !nearBottom;
  pill.classList.toggle('hidden', !show);
  pill.textContent = pendingNew > 0 ? `${pendingNew} new message${pendingNew === 1 ? '' : 's'} ↓` : 'Jump to latest ↓';
}

function renderMessages(keepScroll) {
  const box = $('cs-messages');
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 250;
  const visibleMessages = searchQuery
    ? messages.filter((m) => String(m.content || '').toLowerCase().includes(searchQuery) || String(m.username || '').toLowerCase().includes(searchQuery))
    : messages;
  if (!messages.length) {
    box.innerHTML = emptyStateHtml({
      title: 'No messages yet',
      detail: 'Say hello in this channel. Messages mirror Discord both ways.',
    });
    updateJumpPill(true);
    return;
  }
  if (!visibleMessages.length) {
    box.innerHTML = emptyStateHtml({
      title: 'No matching messages',
      detail: `Nothing in this channel matches "${searchQuery}".`,
      actionLabel: 'Clear search',
      action: 'chat.servers.clear-search',
    });
    wireRetry(box, () => {
      searchQuery = '';
      const el = $('cs-search');
      if (el) el.value = '';
      renderMessages(false);
    });
    updateJumpPill(true);
    return;
  }
  const byMid = new Map(messages.filter((m) => m.message_id).map((m) => [String(m.message_id), m]));
  let dividerDone = false;
  let prev = null;
  box.innerHTML = visibleMessages.map((m) => {
    const mid = String(m.message_id || '');
    const mine = isOwnMessage(m, State.user);
    const ts = Number(m.created_at) || 0;
    let divider = '';
    if (ts && (!prev || new Date(ts).toDateString() !== new Date(Number(prev.created_at) || 0).toDateString())) {
      divider += `<div class="cs-day" role="separator"><span>${escHtml(dayLabel(ts))}</span></div>`;
    }
    if (!dividerDone && lastReadId !== '0' && mid && snowCompare(mid, lastReadId) > 0) {
      divider += '<div class="cs-divider" role="separator"><span>New</span></div>';
      dividerDone = true;
    }
    let reply = '';
    if (m.reply_to && byMid.get(String(m.reply_to))) {
      const r = byMid.get(String(m.reply_to));
      reply = `<div class="cs-replyref"><b>${escHtml(r.username || 'Member')}</b> ${escHtml(String(r.content || '').slice(0, 80))}</div>`;
    } else if (m.reply_to) {
      const who = m.reply_author || 'Member';
      const what = m.reply_content ? ` ${escHtml(String(m.reply_content).slice(0, 80))}` : '';
      reply = `<div class="cs-replyref"><b>${escHtml(who)}</b>${what}</div>`;
    }
    // Same author within 7 minutes on the same day continues the previous block.
    const grouped = Boolean(prev && !divider && !reply
      && String(prev.author_id || prev.username) === String(m.author_id || m.username)
      && ts && Number(prev.created_at) && ts - Number(prev.created_at) < 7 * 60 * 1000);
    prev = m;
    const editing = editId && mid === editId;
    const bodyHtml = editing
      ? `<div class="cs-editbox"><label class="sr-only" for="cs-edit-${escHtml(mid)}">Edit your message</label><textarea id="cs-edit-${escHtml(mid)}" class="cs-input" rows="2" maxlength="2000">${escHtml(m.content || '')}</textarea><div class="cs-actions cs-actions-open"><button type="button" class="btn btn-primary btn-sm" data-cs="save-edit" data-mid="${escHtml(mid)}">Save changes</button><button type="button" class="btn btn-ghost btn-sm" data-cs="cancel-edit">Cancel</button></div></div>`
      : `<div class="cs-text">${renderContent(m.content)}</div>`;
    const trKey = translateKey(mid);
    const translated = shownTranslation.has(trKey) && translateCache.get(trKey)
      ? `<div class="cs-translation"><b>Translation:</b> ${escHtml(translateCache.get(trKey))}</div>` : '';
    const own = mine && mid && !editing
      ? `<button type="button" class="btn btn-ghost btn-sm" data-cs="edit" data-mid="${escHtml(mid)}" aria-label="Edit your message">Edit</button><button type="button" class="btn btn-ghost btn-sm" data-cs="delete" data-mid="${escHtml(mid)}" aria-label="Delete your message">Delete</button>` : '';
    const nameColor = /^#[0-9a-f]{6}$/i.test(String(m.color || '')) ? ` style="color:${escHtml(m.color)}"` : '';
    const gutter = grouped
      ? `<span class="cs-gutter-time" title="${escHtml(ts ? new Date(ts).toLocaleString() : '')}">${escHtml(shortTime(ts))}</span>`
      : avatarHtml(m);
    const head = grouped ? '' : `<div class="cs-meta"><span class="cs-who"${nameColor}>${escHtml(m.username || 'Member')}</span>${mine ? '<span class="chip acc">You</span>' : ''}<time class="cs-when" title="${escHtml(ts ? new Date(ts).toLocaleString() : '')}">${escHtml(shortTime(ts))}</time></div>`;
    return `${divider}<article tabindex="0" class="cs-msg${mine ? ' cs-mine' : ''}${grouped ? ' cs-grouped' : ''}" data-mid="${escHtml(mid)}">
      <div class="cs-gutter">${gutter}</div>
      <div class="cs-body">
        ${reply}${head}
        ${bodyHtml}${translated}
      </div>
      <div class="cs-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-cs="reply" data-mid="${escHtml(mid)}" data-user="${escHtml(m.username || 'Member')}" data-snippet="${escHtml(String(m.content || '').slice(0, 60))}">Reply</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cs="translate" data-mid="${escHtml(mid)}" aria-expanded="${shownTranslation.has(trKey)}">${shownTranslation.has(trKey) ? 'Hide translation' : 'Translate'}</button>
        ${own}
      </div>
    </article>`;
  }).join('');
  if (!keepScroll || nearBottom) scrollToBottom(box);
  updateJumpPill(nearBottom);
  resolveUnfurls(box);
}

async function resolveUnfurls(root) {
  const links = root.querySelectorAll ? root.querySelectorAll('a[data-unfurl]:not([data-done])') : [];
  for (const a of links) {
    a.dataset.done = '1';
    try {
      const j = await fetchJson(`/api/beta/unfurl?url=${encodeURIComponent(a.dataset.unfurl)}`);
      if (!j.url) continue;
      const tag = j.type === 'video'
        ? `<video class="cs-embed" src="${escHtml(j.url)}" controls preload="metadata" playsinline autoplay muted loop></video>`
        : `<img loading="lazy" class="cs-embed" src="${escHtml(j.url)}" alt="GIF" />`;
      a.outerHTML = tag;
    } catch {}
  }
}

function scheduleMarkRead() {
  const latest = messages.length ? String(messages[messages.length - 1].message_id || '') : '';
  if (!latest || latest === '0') return;
  if (markReadTimer) clearTimeout(markReadTimer);
  markReadTimer = setTimeout(async () => {
    if (document.hidden || !document.hasFocus()) return;
    try {
      await fetchJson('/api/notifications/channel-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId, channelId, lastReadId: latest }),
      });
      lastReadId = latest;
    } catch {}
  }, 600);
}

async function loadReadMark() {
  lastReadId = '0';
  if (!guildId || !channelId) return;
  try {
    const data = await fetchJson(`/api/notifications/channel-read?guild=${encodeURIComponent(guildId)}&channel=${encodeURIComponent(channelId)}`);
    if (data && data.lastReadId) lastReadId = String(data.lastReadId);
  } catch {}
}

function renderReplyBar() {
  const bar = $('cs-replybar');
  if (!bar) return;
  if (!replyTo) { bar.innerHTML = ''; bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  bar.innerHTML = `<span>Replying to <b>${escHtml(replyTo.user || 'Member')}</b>: ${escHtml(replyTo.snippet || '')}</span><button type="button" class="btn btn-ghost btn-sm" id="cs-reply-cancel">Cancel reply</button>`;
  $('cs-reply-cancel')?.addEventListener('click', () => { replyTo = null; renderReplyBar(); });
}

function renderChannelPane() {
  const list = $('cs-channels');
  const convTitle = $('cs-conv-title');
  if (list) {
    if (!channels.length) {
      list.innerHTML = emptyStateHtml({ title: 'No channels to show', detail: 'This server has no text channels you can open.' });
    } else {
      list.innerHTML = channels.map((c) => `
        <button type="button" class="btn btn-ghost cs-channel${activeKind === 'text' && c.id === channelId ? ' is-active' : ''}" data-cs-channel="${escHtml(c.id)}" aria-current="${activeKind === 'text' && c.id === channelId}" aria-label="Open channel ${escHtml(c.name || '')}"${c.topic ? ` title="${escHtml(String(c.topic).slice(0, 200))}"` : ''}>
          <span># ${escHtml(c.name || c.id)}</span>
        </button>`).join('');
      list.querySelectorAll('[data-cs-channel]').forEach((btn) => {
        btn.addEventListener('click', () => openTextChannel(btn.dataset.csChannel));
      });
    }
  }
  renderVoiceChannelPane();
  if (convTitle && activeKind === 'text') {
    const cur = channels.find((c) => c.id === channelId);
    convTitle.textContent = cur ? `# ${cur.name}` : 'Server chat';
  }
}

function renderVoiceChannelPane() {
  const list = $('cs-voice-channels');
  if (!list) return;
  if (!voiceChannels.length) {
    list.innerHTML = '<p class="cs-vc-empty muted">No voice channels available.</p>';
    return;
  }
  list.innerHTML = voiceChannels.map((c) => {
    const active = activeKind === 'voice' && String(c.id) === String(selectedVoiceChannelId);
    const joinedHere = isInVoiceChannel(c.id);
    const botHere = String(voiceConnectedId || '') === String(c.id);
    const count = Number(c.userCount) || 0;
    return `<button type="button" class="btn btn-ghost cs-channel cs-voice-channel${active ? ' is-active' : ''}${joinedHere ? ' is-joined' : ''}" data-cs-voice="${escHtml(c.id)}" aria-current="${active}" aria-label="Open voice channel ${escHtml(c.name || '')}">
      <span class="cs-vc-name"><i data-lucide="volume-2" aria-hidden="true"></i> ${escHtml(c.name || c.id)}${botHere ? ' <span class="chip acc">Bot</span>' : ''}${joinedHere ? ' <span class="chip acc">Joined</span>' : ''}</span>
      ${count ? `<span class="cs-vc-count">${count}</span>` : ''}
    </button>`;
  }).join('');
  list.querySelectorAll('[data-cs-voice]').forEach((btn) => {
    btn.addEventListener('click', () => openVoiceChannel(btn.dataset.csVoice));
  });
  initIcons(list);
}

function updateStageVisibility() {
  const voice = activeKind === 'voice';
  $('cs-conv-pane')?.classList.toggle('is-voice', voice);
  $('cs-voice-stage')?.classList.toggle('hidden', !voice);
  $('cs-notify-wrap')?.classList.toggle('hidden', voice);
  $('cs-lang-wrap')?.classList.toggle('hidden', voice);
}

function openMobileConversation() {
  const layout = document.querySelector('.cs-layout');
  if (!layout) return;
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 767px)').matches) {
    layout.classList.add('is-conv-open');
  }
}

async function openTextChannel(id) {
  if (!id) return;
  openMobileConversation();
  if (activeKind === 'voice') {
    activeKind = 'text';
    selectedVoiceChannelId = '';
    updateStageVisibility();
    renderChannelPane();
  }
  if (String(id) !== String(channelId)) {
    await selectChannel(id);
  } else {
    renderNotifyControl();
    renderMessages(false);
    // Opening a voice channel ended the live updates of this one.
    if (!evtSource) startStream();
  }
}

function openVoiceChannel(id) {
  if (!id) return;
  openMobileConversation();
  selectedVoiceChannelId = String(id);
  activeKind = 'voice';
  stopChatServersStream();
  updateStageVisibility();
  renderChannelPane();
  renderVoiceStage();
}

async function loadVoiceChannels(gid) {
  voiceChannels = [];
  voiceConnectedId = null;
  try {
    const data = await fetchJson(`/api/beta/voice/discord/channels?guildId=${encodeURIComponent(gid)}`);
    voiceChannels = Array.isArray(data.channels) ? data.channels : [];
    voiceConnectedId = data.connectedChannelId || null;
    voiceBridge = { loading: false, error: '', channelId: data.connectedChannelId || null, channelName: data.connectedChannelName || null, connected: Boolean(data.connectedChannelId) };
  } catch (e) {
    voiceBridge = { loading: false, error: e.message || 'Voice channels unavailable', channelId: null, channelName: null, connected: false };
  }
}

function voiceStatusLabel(dock) {
  if (!dock?.active) return 'Not connected';
  if (dock.connecting) return 'Connecting...';
  if (dock.deafened) return `Deafened - ${dock.peers.length} in room`;
  if (dock.muted) return `Muted - ${dock.peers.length} in room`;
  return `Connected - ${dock.peers.length} in room`;
}

function renderVoiceStage() {
  if (activeKind !== 'voice') return;
  const host = $('cs-voice-stage');
  if (!host) return;
  const channel = voiceChannels.find((c) => String(c.id) === String(selectedVoiceChannelId));
  const name = channel?.name || 'Voice channel';
  const dock = activeVoiceState();
  const joined = isInVoiceChannel(selectedVoiceChannelId);
  const title = $('cs-conv-title');
  if (title) title.textContent = name;
  const dockEnabled = Boolean(window.MoonVoiceDock?.enabled);
  const peers = dock?.peers || [];
  const selfName = State.user?.username || 'You';
  const roster = joined
    ? `<li class="cs-vc-peer${dock.selfSpeaking ? ' is-speaking' : ''}"><span class="vd-avatar" aria-hidden="true">${escHtml(initials(selfName))}</span><span class="vd-peer-main"><b>${escHtml(selfName)}</b><span class="vd-muted">${dock.deafened ? 'Deafened' : dock.muted ? 'Muted' : dock.selfSpeaking ? 'Speaking now' : 'Listening'}</span></span><span class="chip chip-brand">You</span></li>` +
      peers.map((peer) => `<li class="cs-vc-peer${peer.speaking ? ' is-speaking' : ''}"><span class="vd-avatar" aria-hidden="true">${escHtml(initials(peer.username))}</span><span class="vd-peer-main"><b>${escHtml(peer.username || 'User')}</b><span class="vd-muted">${peer.speaking ? 'Speaking now' : 'Listening'}</span></span></li>`).join('')
    : `<li class="vd-muted">${Number(channel?.userCount) > 0 ? `${Number(channel.userCount)} in this channel on Discord. Join to talk.` : 'Join to see who is here.'}</li>`;
  const bridgeChannels = voiceChannels.map((c) => `<option value="${escHtml(c.id)}"${String(c.id) === String(voiceBridge.channelId || selectedVoiceChannelId) ? ' selected' : ''}>${escHtml(c.name || c.id)}</option>`).join('');
  const canBridge = ['owner', 'server_admin'].includes(String(State.user?.role || ''));
  host.innerHTML = `
    <div class="cs-vs-head">
      <div>
        <h3 class="cs-vs-title"><i data-lucide="volume-2" aria-hidden="true"></i> ${escHtml(name)}</h3>
        <p class="cs-vs-status">${escHtml(voiceStatusLabel(dock))}${dockEnabled ? '' : ' &middot; voice dock disabled in this browser'}</p>
      </div>
      <div class="cs-vs-actions">
        ${joined
          ? `<button type="button" class="btn btn-secondary" data-vc-action="mute">${dock.muted ? 'Unmute' : 'Mute'}</button>
             <button type="button" class="btn btn-secondary" data-vc-action="deafen">${dock.deafened ? 'Undeafen' : 'Deafen'}</button>
             <button type="button" class="btn btn-ghost" data-vc-action="settings">Audio &amp; devices</button>
             <button type="button" class="btn btn-danger" data-vc-action="leave">Leave voice</button>`
          : `<button type="button" class="btn btn-primary" data-vc-action="join" ${dockEnabled ? '' : 'disabled'}>Join voice</button>`}
      </div>
    </div>
    <div class="cs-vs-card">
      <p class="vd-kicker">In this voice channel</p>
      <ul class="vd-peers">${roster}</ul>
    </div>
    ${canBridge ? `<div class="cs-vs-card">
      <p class="vd-kicker"><i data-lucide="bot" aria-hidden="true"></i> Discord Voice Bridge</p>
      <p class="vd-help">${voiceBridge.connected
        ? `Bot is connected to <b>#${escHtml(voiceBridge.channelName || voiceBridge.channelId || '')}</b>.`
        : 'Bot is not in a voice channel for this server.'}</p>
      ${voiceBridge.error ? `<p class="cs-vs-error" role="alert">${escHtml(voiceBridge.error)}</p>` : ''}
      <div class="cs-vs-bridge-row">
        <label class="cs-langlabel" for="vc-bridge-channel">Bridge voice channel</label>
        <select id="vc-bridge-channel" class="cs-langsel">${bridgeChannels || '<option value="">No voice channels</option>'}</select>
        <button type="button" class="btn btn-secondary btn-sm" data-vc-action="bridge-connect" ${voiceBridge.loading ? 'disabled' : ''}>Connect Bot</button>
        <button type="button" class="btn btn-ghost btn-sm" data-vc-action="bridge-disconnect" ${voiceBridge.connected ? '' : 'disabled'}>Disconnect Bot</button>
      </div>
      <p class="vd-help">Discord allows one bot bridge per server; P2P mesh voice in this channel works without the bot.</p>
    </div>` : ''}`;
  host.querySelectorAll('[data-vc-action]').forEach((btn) => {
    btn.addEventListener('click', () => onVoiceAction(btn.dataset.vcAction));
  });
  initIcons(host);
}

async function onVoiceAction(action) {
  const dock = window.MoonVoiceDock;
  if (action === 'join') {
    if (!dock?.enabled) { toast('Voice is disabled in this browser.', 'warning'); return; }
    const channel = voiceChannels.find((c) => String(c.id) === String(selectedVoiceChannelId));
    await dock.joinServer({ guildId, channelId: selectedVoiceChannelId, label: channel?.name || 'Voice channel' });
    return;
  }
  if (action === 'leave') { await dock?.leave?.(); return; }
  if (action === 'mute') { await dock?.toggleMute?.(); return; }
  if (action === 'deafen') { await dock?.toggleDeafen?.(); return; }
  if (action === 'settings') { dock?.openSheet?.(); return; }
  if (action === 'bridge-connect') {
    const channelSel = $('vc-bridge-channel');
    const channelIdValue = channelSel?.value || selectedVoiceChannelId;
    if (!guildId || !channelIdValue) return;
    voiceBridge = { ...voiceBridge, loading: true, error: '' };
    renderVoiceStage();
    let actionError = '';
    try {
      await fetchJson('/api/beta/voice/discord/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId, channelId: channelIdValue }),
      });
      toast('Bot connected to voice channel.', 'success');
    } catch (e) {
      actionError = e.message || 'Could not connect the bot.';
      toast(actionError, 'error');
    }
    const g = guildId;
    await loadVoiceChannels(g);
    if (guildId === g) {
      if (actionError) voiceBridge = { ...voiceBridge, error: actionError };
      renderVoiceChannelPane();
      renderVoiceStage();
    }
    return;
  }
  if (action === 'bridge-disconnect') {
    voiceBridge = { ...voiceBridge, loading: true, error: '' };
    renderVoiceStage();
    let actionError = '';
    try {
      await fetchJson('/api/beta/voice/discord/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId }),
      });
      toast('Bot disconnecting from voice (10s grace).', 'success');
    } catch (e) {
      actionError = e.message || 'Could not disconnect the bot.';
      toast(actionError, 'error');
    }
    const g = guildId;
    await loadVoiceChannels(g);
    if (guildId === g) {
      if (actionError) voiceBridge = { ...voiceBridge, error: actionError };
      renderVoiceChannelPane();
      renderVoiceStage();
    }
  }
}

function renderNotifyControl() {
  const sel = $('cs-notify-level');
  if (!sel) return;
  const scope = notifyPref.scope || 'default';
  const level = notifyPref.level || 'all';
  sel.value = scope === 'channel' ? level : 'default';
  sel.title = `Channel notifications: ${level} (${scope})`;
}

async function loadNotifyPref() {
  notifyPref = { level: 'all', scope: 'default' };
  if (!guildId || !channelId) { renderNotifyControl(); return; }
  try {
    const data = await fetchJson(`/api/notifications/levels?guild=${encodeURIComponent(guildId)}&channel=${encodeURIComponent(channelId)}`);
    if (data?.effective) notifyPref = data.effective;
  } catch {}
  renderNotifyControl();
}

async function onNotifyChange(event) {
  const value = event.target?.value || 'default';
  if (!guildId || !channelId) return;
  try {
    if (value === 'default') {
      await fetchJson('/api/notifications/levels', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guild: guildId, channel: channelId }),
      });
    } else {
      await fetchJson('/api/notifications/levels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId, channelId, level: value }),
      });
    }
    toast('Channel notification level saved.', 'success');
  } catch (e) {
    toast(e.message || 'Could not save notification level', 'error');
  }
  await loadNotifyPref();
}

if (typeof window !== 'undefined' && !voiceEventsWired) {
  voiceEventsWired = true;
  window.addEventListener('moonvoice:change', () => {
    if (activeKind === 'voice' && $('cs-voice-stage')) renderVoiceStage();
    const list = $('cs-voice-channels');
    if (list && (voiceChannels.length || guildId)) renderVoiceChannelPane();
  });
}

function renderServerPane() {
  const wrap = $('cs-servers');
  if (!wrap) return;
  const current = servers.find((s) => String(s.id) === String(guildId));
  const nameEl = $('cs-server-name');
  if (nameEl) nameEl.textContent = current?.name || 'Servers';
  wrap.innerHTML = servers.map((s) => `
    <button type="button" class="cs-server${s.id === guildId ? ' is-active' : ''}" data-cs-guild="${escHtml(s.id)}" aria-current="${s.id === guildId}" aria-label="Switch to ${escHtml(s.name || '')}" title="${escHtml(s.name || '')}">${escHtml(initials(s.name))}</button>
  `).join('');
  wrap.querySelectorAll('[data-cs-guild]').forEach((btn) => {
    btn.addEventListener('click', () => selectServer(btn.dataset.csGuild));
  });
}

function startStream() {
  stopChatServersStream();
  if (!guildId || !channelId || typeof EventSource === 'undefined') return;
  try {
    const newest = [...messages].reverse().find((m) => /^\d+$/.test(String(m.message_id || '')));
    evtSource = new EventSource(streamUrl(guildId, channelId, newest?.message_id), { withCredentials: true });
  } catch { return; }
  evtSource.onopen = () => { streamRetries = 0; };
  // Leaving the page ends the stream; it would otherwise stay open until the next message.
  getNavigationSignal()?.addEventListener('abort', stopChatServersStream, { once: true });
  evtSource.onmessage = (ev) => {
    if (!$('cs-messages')) { stopChatServersStream(); return; }
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg) return;
    if (msg.type === 'edit' || msg.edited) {
      const i = messages.findIndex((m) => String(m.message_id) === String(msg.message_id));
      if (i >= 0) { messages[i] = { ...messages[i], ...msg }; renderMessages(true); }
      return;
    }
    if (msg.deleted || msg.type === 'delete') {
      messages = messages.filter((m) => String(m.message_id) !== String(msg.message_id));
      renderMessages(true);
      return;
    }
    if (msg.message_id && messages.some((m) => String(m.message_id) === String(msg.message_id))) return;
    const box = $('cs-messages');
    const near = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 250;
    if (!near) pendingNew += 1;
    messages = sortMessages([...messages, msg]);
    renderMessages(false);
    scheduleMarkRead();
  };
  evtSource.onerror = () => {
    if (!$('cs-messages')) { stopChatServersStream(); return; }
    // The browser reconnects by itself, except after an error answer (server
    // restart, too many streams): then the live updates would stay off.
    if (evtSource?.readyState !== 2 || streamRetryTimer) return;
    streamRetryTimer = setTimeout(() => {
      streamRetryTimer = null;
      if ($('cs-messages') && activeKind === 'text') startStream();
    }, Math.min(60000, 3000 * 2 ** streamRetries));
    streamRetries += 1;
  };
}

async function loadMessages() {
  const box = $('cs-messages');
  if (box) box.innerHTML = skeletonHtml({ lines: 5 });
  const rows = await fetchJson(messagesUrl(guildId, channelId, '?limit=50'));
  messages = sortMessages(Array.isArray(rows) ? rows : []);
  editId = '';
  replyTo = null;
  renderReplyBar();
  const draftInput = $('cs-input');
  if (draftInput) {
    draftInput.value = readDraft(guildId, channelId);
    autoGrowComposer(draftInput);
  }
  renderMessages(false);
  scheduleMarkRead();
}

async function loadOlder() {
  if (!messages.length) return;
  const oldest = messages[0].message_id;
  if (!oldest) return;
  const btn = $('cs-loadolder');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading...'; }
  try {
    const rows = await fetchJson(messagesUrl(guildId, channelId, `?limit=50&before=${encodeURIComponent(oldest)}`));
    const older = sortMessages(Array.isArray(rows) ? rows : []);
    const known = new Set(messages.map((m) => String(m.message_id)));
    const added = older.filter((m) => !known.has(String(m.message_id)));
    messages = sortMessages([...added, ...messages]);
    renderMessages(true);
    if (!added.length) toast('There are no older messages in this channel.', 'info');
  } catch (e) {
    toast(e.message || 'Could not load older messages', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Load older messages'; }
  }
}

// Retry for a failed history load: re-run the load for the channel on screen.
async function reloadActiveChannel() {
  if (!guildId || !channelId) return;
  const g = guildId;
  const c = channelId;
  try {
    await loadReadMark();
    await loadMessages();
    if (guildId === g && channelId === c) startStream();
  } catch (e) {
    if (guildId !== g || channelId !== c) return;
    const box = $('cs-messages');
    if (box) box.innerHTML = errorStateHtml({ title: 'Chat could not load', detail: e.message || 'The server did not answer.', retryLabel: 'Try again', retryAction: 'chat.servers.retry' });
    wireRetry($('cs-messages'), () => reloadActiveChannel());
  }
}

async function selectChannel(id) {
  if (!id || id === channelId) return;
  channelId = String(id);
  searchQuery = '';
  pendingNew = 0;
  const searchEl = $('cs-search');
  if (searchEl) searchEl.value = '';
  try { localStorage.setItem(channelKey(guildId), channelId); } catch {}
  renderChannelPane();
  loadNotifyPref();
  const startGuild = guildId;
  const startChannel = channelId;
  try {
    await loadReadMark();
    await loadMessages();
    if (guildId !== startGuild || channelId !== startChannel) return;
    startStream();
  } catch (e) {
    const box = $('cs-messages');
    if (guildId !== startGuild || channelId !== startChannel) return;
    if (box) box.innerHTML = errorStateHtml({ title: 'Chat could not load', detail: e.message || 'The server did not answer.', retryLabel: 'Try again', retryAction: 'chat.servers.retry' });
    wireRetry($('cs-messages'), () => reloadActiveChannel());
  }
}

async function selectServer(id) {
  if (!id) return;
  guildId = String(id);
  try { localStorage.setItem(guildKey, guildId); } catch {}
  stopChatServersStream();
  renderServerPane();
  const chanBox = $('cs-channels');
  if (chanBox) chanBox.innerHTML = skeletonHtml({ lines: 4 });
  const requestedGuild = guildId;
  activeKind = 'text';
  selectedVoiceChannelId = '';
  searchQuery = '';
  pendingNew = 0;
  updateStageVisibility();
  const vcBox = $('cs-voice-channels');
  if (vcBox) vcBox.innerHTML = skeletonHtml({ lines: 2 });
  const [chanData, memData] = await Promise.allSettled([
    fetchJson(channelsUrl(guildId)),
    fetchJson(membersUrl(guildId)),
    loadVoiceChannels(guildId),
  ]);
  if (guildId !== requestedGuild) return; // a newer server was picked meanwhile
  if (chanData.status !== 'fulfilled') {
    // Drop the previous server's channel so Send never pairs the two.
    channelId = '';
    messages = [];
    stopChatServersStream();
    const box = $('cs-channels');
    if (box) box.innerHTML = errorStateHtml({ title: 'Channels could not load', detail: chanData.reason?.message || 'Try again.', retryLabel: 'Try again', retryAction: 'chat.servers.retry-server' });
    wireRetry(box, () => selectServer(requestedGuild));
    const msgBox = $('cs-messages');
    if (msgBox) msgBox.innerHTML = emptyStateHtml({ title: 'Pick a channel', detail: 'Channels for this server could not load yet.' });
    toast(chanData.reason?.message || 'Failed to load channels', 'error');
    return;
  }
  channels = (chanData.value.channels || []).filter((c) => c.type === 'text' || c.type === 'announcement');
  members = memData.status === 'fulfilled' ? (memData.value.members || []) : [];
  const saved = (() => { try { return localStorage.getItem(channelKey(guildId)); } catch { return null; } })();
  channelId = channels.some((c) => c.id === saved) ? saved : (channels[0]?.id || '');
  renderChannelPane();
  loadNotifyPref();
  if (!channelId) {
    const box = $('cs-messages');
    if (box) box.innerHTML = emptyStateHtml({ title: 'No channels to show', detail: 'Pick another server, or ask an admin to add a text channel.' });
    return;
  }
  const loadedChannel = channelId;
  try {
    await loadReadMark();
    await loadMessages();
    if (guildId !== requestedGuild || channelId !== loadedChannel) return;
    startStream();
  } catch (e) {
    if (guildId !== requestedGuild || channelId !== loadedChannel) return;
    const box = $('cs-messages');
    if (box) box.innerHTML = errorStateHtml({ title: 'Chat could not load', detail: e.message || 'The server did not answer.', retryLabel: 'Try again', retryAction: 'chat.servers.retry' });
    wireRetry(box, () => reloadActiveChannel());
  }
}

function wireRetry(root, fn) {
  if (!root) return;
  const btn = root.querySelector('[data-click]');
  if (btn) btn.addEventListener('click', () => { fn(); });
}

async function loadLangs(selectEl) {
  if (!selectEl) return;
  try {
    if (!langEntries?.length) {
      const data = await fetchJson('/api/beta/translate/langs');
      const langs = data.langs || {};
      langEntries = Array.isArray(langs) ? langs.map((l) => [l.code || l, l.name || l]) : Object.entries(langs);
    }
    const entries = langEntries;
    if (entries.length) {
      const saved = entries.some(([code]) => String(code) === String(translateLang)) ? translateLang : 'en';
      translateLang = saved;
      selectEl.innerHTML = entries.map(([code, name]) => `<option value="${escHtml(code)}"${String(code) === String(saved) ? ' selected' : ''}>${escHtml(name || code)}</option>`).join('');
    }
  } catch {}
}

function mentionState(input) {
  const pos = input.selectionStart ?? input.value.length;
  const before = input.value.slice(0, pos);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  const token = before.slice(at + 1);
  if (/\s/.test(token) || token.length > 32) return null;
  return { at, end: pos, query: token.toLowerCase() };
}

let mentionIndex = 0;
let mentionButtons = [];

function hideMentionBox() {
  const box = $('cs-mentionbox');
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
  mentionButtons = [];
  mentionIndex = 0;
}

function updateMentionHighlight() {
  mentionButtons.forEach((btn, index) => {
    const active = index === mentionIndex;
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.classList.toggle('is-active', active);
  });
}

function applyMention(input, btn) {
  const box = $('cs-mentionbox');
  if (!input || !btn) return;
  const st = mentionState(input);
  if (!st) { hideMentionBox(); return; }
  input.value = input.value.slice(0, st.at) + `@${btn.dataset.mention} ` + input.value.slice(st.end);
  hideMentionBox();
  input.focus();
}

function renderMentions(input) {
  const box = $('cs-mentionbox');
  if (!box || !input) return;
  const st = mentionState(input);
  if (!st || !members.length) { hideMentionBox(); return; }
  const matches = members.filter((m) => {
    const name = String(m.displayName || m.username || '').toLowerCase();
    const uname = String(m.username || '').toLowerCase();
    return name.includes(st.query) || uname.includes(st.query);
  }).slice(0, 8);
  if (!matches.length) { hideMentionBox(); return; }
  box.classList.remove('hidden');
  box.setAttribute('role', 'listbox');
  box.innerHTML = matches.map((m) => `<button type="button" role="option" aria-selected="false" class="btn btn-ghost cs-mention-item" data-mention="${escHtml(m.displayName || m.username || '')}">${escHtml(m.displayName || m.username || '')} <span class="xs muted">${escHtml(m.username || '')}</span></button>`).join('');
  mentionButtons = [...box.querySelectorAll('[data-mention]')];
  mentionIndex = 0;
  updateMentionHighlight();
  mentionButtons.forEach((btn) => {
    btn.addEventListener('click', () => applyMention(input, btn));
  });
}

let sendingNow = false;

async function sendMessage() {
  const input = $('cs-input');
  const sendBtn = $('cs-send');
  const content = (input?.value || '').trim();
  if (!content) return;
  if (!guildId || !channelId) { toast('Pick a channel first', 'warning'); return; }
  if (sendingNow) return; // Enter + button + slow Discord must not post twice
  sendingNow = true;
  if (sendBtn) sendBtn.disabled = true;
  try {
    const payload = { content: content.slice(0, 2000), idempotency_key: `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` };
    if (replyTo) {
      payload.reply_to = replyTo.id;
      payload.reply_author = replyTo.user;
      payload.reply_content = replyTo.snippet;
    }
    const saved = await fetchJson(messagesUrl(guildId, channelId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    input.value = '';
    autoGrowComposer(input);
    writeDraft(guildId, channelId, '');
    replyTo = null;
    renderReplyBar();
    if (saved && saved.message_id) {
      if (!messages.some((m) => String(m.message_id) === String(saved.message_id))) {
        messages = sortMessages([...messages, saved]);
      }
      renderMessages(false);
      scheduleMarkRead();
    } else {
      await loadMessages();
    }
  } catch (e) {
    toast(e.message || 'Could not send message', 'error');
  } finally {
    sendingNow = false;
    if (sendBtn) sendBtn.disabled = false;
    input?.focus();
  }
}

async function saveEdit(mid) {
  const ta = document.getElementById(`cs-edit-${CSS.escape(mid)}`) || $(`cs-edit-${mid}`);
  const content = (ta?.value || '').trim();
  if (!content || !mid) return;
  try {
    const saved = await fetchJson(messageUrl(guildId, channelId, mid), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 2000) }),
    });
    const i = messages.findIndex((m) => String(m.message_id) === String(mid));
    if (i >= 0) messages[i] = { ...messages[i], ...(saved && saved.message_id ? saved : { content }) };
    editId = '';
    renderMessages(true);
    toast('Message updated', 'success');
  } catch (e) {
    toast(e.message || 'Could not update message', 'error');
  }
}

async function deleteMessage(mid) {
  const row = messages.find((m) => String(m.message_id) === String(mid));
  const preview = row ? String(row.content || '').slice(0, 80) : '';
  const ok = await showDestructiveConfirm({
    title: 'Delete this message?',
    bodyText: preview ? `"${preview}" will be removed for everyone in this channel.` : 'This message will be removed for everyone in this channel.',
    losses: ['Your message will be removed for everyone in this channel.'],
    confirmLabel: 'Delete message',
  });
  if (!ok) return;
  try {
    await fetchJson(messageUrl(guildId, channelId, mid), { method: 'DELETE' });
    messages = messages.filter((m) => String(m.message_id) !== String(mid));
    renderMessages(true);
    toast('Message deleted', 'success');
  } catch (e) {
    toast(e.message || 'Could not delete message', 'error');
  }
}

async function toggleTranslate(mid) {
  if (!mid) return;
  const to = $('cs-lang')?.value || translateLang || 'en';
  translateLang = to;
  const key = translateKey(mid, to);
  if (shownTranslation.has(key)) { shownTranslation.delete(key); renderMessages(true); return; }
  const row = messages.find((m) => String(m.message_id) === String(mid));
  if (!row) return;
  if (!translateCache.has(key)) {
    try {
      const out = await fetchJson('/api/beta/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: String(row.content || ''), to, from: 'auto' }),
      });
      if (out && out.text && !out.same) translateCache.set(key, out.text);
      else translateCache.set(key, out?.text || '(same language)');
    } catch (e) {
      toast(e.message || 'Translation failed', 'error');
      return;
    }
  }
  shownTranslation.add(key);
  renderMessages(true);
}

function autoGrowComposer(el) {
  const input = el || $('cs-input');
  if (!input) return;
  input.style.height = 'auto';
  const next = Math.min(input.scrollHeight || 40, 140);
  input.style.height = `${Math.max(40, next)}px`;
  input.style.overflowY = input.scrollHeight > 140 ? 'auto' : 'hidden';
}

function wireConversation(root) {
  root.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cs]');
    if (!btn) return;
    const mid = btn.dataset.mid || '';
    if (btn.dataset.cs === 'reply') {
      replyTo = { id: mid, user: btn.dataset.user || 'Member', snippet: btn.dataset.snippet || '' };
      renderReplyBar();
      $('cs-input')?.focus();
    } else if (btn.dataset.cs === 'edit') {
      editId = mid;
      renderMessages(true);
      const ta = document.getElementById(`cs-edit-${CSS.escape(mid)}`);
      ta?.focus();
    } else if (btn.dataset.cs === 'cancel-edit') {
      editId = '';
      renderMessages(true);
    } else if (btn.dataset.cs === 'save-edit') {
      saveEdit(mid);
    } else if (btn.dataset.cs === 'delete') {
      deleteMessage(mid);
    } else if (btn.dataset.cs === 'translate') {
      toggleTranslate(mid);
    }
  });
  $('cs-send')?.addEventListener('click', sendMessage);
  const input = $('cs-input');
  input?.addEventListener('keydown', (e) => {
    const box = $('cs-mentionbox');
    const mentionsOpen = Boolean(box && !box.classList.contains('hidden') && mentionButtons.length);
    if (mentionsOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        mentionIndex = (mentionIndex + 1) % mentionButtons.length;
        updateMentionHighlight();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        mentionIndex = (mentionIndex - 1 + mentionButtons.length) % mentionButtons.length;
        updateMentionHighlight();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        hideMentionBox();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyMention(input, mentionButtons[mentionIndex]);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  input?.addEventListener('blur', () => {
    setTimeout(() => {
      const box = $('cs-mentionbox');
      if (box && !box.matches(':hover')) hideMentionBox();
    }, 120);
  });
  input?.addEventListener('input', () => {
    autoGrowComposer(input);
    renderMentions(input);
    if (guildId && channelId) writeDraft(guildId, channelId, input.value);
  });
  $('cs-loadolder')?.addEventListener('click', loadOlder);
  $('cs-search')?.addEventListener('input', (e) => {
    searchQuery = String(e.target.value || '').trim().toLowerCase();
    pendingNew = 0;
    renderMessages(false);
  });
  const searchToggle = $('cs-search-toggle');
  const searchBox = $('cs-search-box');
  const convHead = root.querySelector('.cs-conv-head');
  const setSearchOpen = (open) => {
    if (!searchBox) return;
    searchBox.classList.toggle('hidden', !open);
    searchToggle?.setAttribute('aria-expanded', String(open));
    convHead?.classList.toggle('is-searching', open);
    if (open) {
      $('cs-search')?.focus();
    } else {
      const searchEl = $('cs-search');
      if (searchEl && searchEl.value) {
        searchEl.value = '';
        searchQuery = '';
        renderMessages(false);
      }
    }
  };
  searchToggle?.addEventListener('click', () => setSearchOpen(Boolean(searchBox?.classList.contains('hidden'))));
  $('cs-search-close')?.addEventListener('click', () => { setSearchOpen(false); searchToggle?.focus(); });
  const settingsToggle = $('cs-settings-toggle');
  const settingsPop = $('cs-settings-pop');
  const setSettingsOpen = (open) => {
    if (!settingsPop) return;
    settingsPop.classList.toggle('hidden', !open);
    settingsToggle?.setAttribute('aria-expanded', String(open));
  };
  settingsToggle?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSettingsOpen(settingsPop?.classList.contains('hidden'));
  });
  settingsPop?.addEventListener('click', (e) => e.stopPropagation());
  root.addEventListener('click', () => setSettingsOpen(false));
  settingsPop?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { setSettingsOpen(false); settingsToggle?.focus(); }
  });
  const layout = root.querySelector('.cs-layout');
  $('cs-back-btn')?.addEventListener('click', () => layout?.classList.remove('is-conv-open'));
  const channelsBtn = $('cs-channels-btn');
  channelsBtn?.addEventListener('click', () => {
    const open = Boolean(layout?.classList.toggle('is-channels-open'));
    channelsBtn.setAttribute('aria-expanded', String(open));
  });
  $('cs-notify-level')?.addEventListener('change', onNotifyChange);
  $('cs-lang')?.addEventListener('change', (e) => {
    translateLang = e.target.value || 'en';
    try { localStorage.setItem(translateLangKey, translateLang); } catch {}
    renderMessages(true);
  });
  const messagesEl = $('cs-messages');
  messagesEl?.addEventListener('scroll', () => {
    const near = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 250;
    if (near && pendingNew) { pendingNew = 0; }
    updateJumpPill(near);
  }, { passive: true });
  $('cs-jump-latest')?.addEventListener('click', () => {
    pendingNew = 0;
    const box = $('cs-messages');
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    updateJumpPill(true);
  });
  loadLangs($('cs-lang'));
}

export async function renderChatServers(root) {
  // Mount contract: route renderers paint into #page-content. The Chat
  // shell passes its segment body; standalone calls fall back to it.
  const mount = root || $('chat-shell-body') || $('page-content');
  if (!mount) return;
  root = mount;
  stopChatServersStream();
  replyTo = null;
  editId = '';
  root.innerHTML = `
    ${isOffline() ? offlineBannerHtml() : ''}
    <div class="cs-layout">
      <aside class="cs-rail" aria-label="Servers">
        <div id="cs-servers" class="cs-servers" role="group" aria-label="Switch server">${skeletonHtml({ lines: 2 })}</div>
      </aside>
      <section id="cs-sidebar-col" class="cs-pane cs-sidebar" aria-label="Servers and channels">
        <div class="cs-channel-head">
          <h2 id="cs-server-name" class="cs-server-name">Servers</h2>
        </div>
        <div class="kicker cs-group-label">Text channels</div>
        <div id="cs-channels" class="cs-channels">${skeletonHtml({ lines: 4 })}</div>
        <div class="kicker cs-group-label">Voice channels</div>
        <div id="cs-voice-channels" class="cs-channels cs-vc-list">${skeletonHtml({ lines: 2 })}</div>
      </section>
      <section id="cs-conv-pane" class="cs-pane cs-conv" aria-label="Server conversation">
        <div class="cs-conv-head">
          <button type="button" id="cs-back-btn" class="cs-icon-btn cs-back-btn" aria-label="Back to channels" title="Back to channels"><i data-lucide="arrow-left" aria-hidden="true"></i></button>
          <button type="button" id="cs-channels-btn" class="cs-icon-btn cs-channels-btn" aria-label="Show channels" title="Channels" aria-expanded="false" aria-controls="cs-sidebar-col"><i data-lucide="hash" aria-hidden="true"></i></button>
          <h2 id="cs-conv-title">Server chat</h2>
          <span class="chip info">Discord mirror</span>
          <div id="cs-search-box" class="cs-search-box hidden">
            <label class="sr-only" for="cs-search">Search this channel</label>
            <input type="search" id="cs-search" class="cs-input cs-search" placeholder="Search this channel" autocomplete="off" />
            <button type="button" id="cs-search-close" class="cs-icon-btn" aria-label="Close search" title="Close search"><i data-lucide="x" aria-hidden="true"></i></button>
          </div>
          <div class="cs-conv-tools">
            <button type="button" id="cs-search-toggle" class="cs-icon-btn" aria-label="Search this channel" title="Search this channel" aria-expanded="false" aria-controls="cs-search-box"><i data-lucide="search" aria-hidden="true"></i></button>
            <div class="cs-settings cs-text-only">
            <button type="button" id="cs-settings-toggle" class="cs-icon-btn" aria-label="Channel settings" title="Notifications and translation" aria-haspopup="true" aria-expanded="false" aria-controls="cs-settings-pop"><i data-lucide="settings" aria-hidden="true"></i></button>
            <div id="cs-settings-pop" class="cs-settings-pop hidden" role="group" aria-label="Channel settings">
            <span id="cs-notify-wrap" class="cs-notify-wrap cs-text-only">
              <label class="cs-langlabel" for="cs-notify-level">Notify</label>
              <select id="cs-notify-level" class="cs-langsel" aria-label="Channel notification level">
                <option value="default">Use default</option>
                <option value="all">All messages</option>
                <option value="mentions">Mentions only</option>
                <option value="none">None</option>
              </select>
            </span>
            <span id="cs-lang-wrap" class="cs-notify-wrap cs-text-only">
              <label class="cs-langlabel" for="cs-lang">Translate to</label>
              <select id="cs-lang" class="cs-langsel" aria-label="Translation language"><option value="en" selected>English</option></select>
            </span>
            </div>
            </div>
          </div>
        </div>
        <div id="cs-voice-stage" class="cs-voice-stage hidden"></div>
        <div id="cs-text-stage">
          <div class="cs-msg-wrap cs-text-only">
            <div class="cs-loadolder-row"><button type="button" class="btn btn-ghost btn-sm" id="cs-loadolder">Load older messages</button></div>
            <div id="cs-messages" class="cs-messages" role="log" aria-live="polite" aria-label="Messages">${skeletonHtml({ lines: 5 })}</div>
            <button type="button" class="cs-jump hidden" id="cs-jump-latest">Jump to latest &#8595;</button>
          </div>
          <div id="cs-replybar" class="cs-replybar hidden cs-text-only" role="status"></div>
          <div id="cs-mentionbox" class="cs-mentionbox hidden cs-text-only" aria-label="Mention suggestions"></div>
          <form class="cs-composer cs-text-only" id="cs-form">
            <div class="cs-composer-row">
              <label class="sr-only" for="cs-input">Message channel</label>
              <textarea id="cs-input" class="cs-input" rows="1" maxlength="2000" placeholder="Message this channel..." autocomplete="off"></textarea>
              <button type="button" class="btn btn-primary" id="cs-send">Send</button>
            </div>
            <p class="help">Enter sends, Shift+Enter adds a line. Messages mirror Discord both ways.</p>
          </form>
        </div>
      </section>
    </div>`;
  initIcons(root);
  wireConversation(root);
  $('cs-form')?.addEventListener('submit', (e) => { e.preventDefault(); sendMessage(); });

  let list = null;
  try {
    list = await fetchJson(serversUrl());
  } catch (e) {
    const wrap = $('cs-servers');
    if (wrap) wrap.innerHTML = errorStateHtml({ title: 'Servers could not load', detail: e.message || 'The server did not answer.', retryLabel: 'Try again', retryAction: 'chat.servers.retry-servers' });
    const ch = $('cs-channels');
    if (ch) ch.innerHTML = '';
    const msgs = $('cs-messages');
    if (msgs) msgs.innerHTML = errorStateHtml({ title: 'Chat could not load', detail: 'Check your connection, then try again. Drafts are safe on this device.', retryLabel: 'Try again', retryAction: 'chat.servers.retry' });
    wireRetry($('cs-servers'), () => renderChatServers(root));
    wireRetry($('cs-messages'), () => renderChatServers(root));
    return;
  }
  servers = Array.isArray(list) ? list : [];
  if (!servers.length) {
    const wrap = $('cs-servers');
    if (wrap) wrap.innerHTML = emptyStateHtml({ title: 'No servers yet', detail: 'Servers you belong to will appear here once the bot can see them.' });
    const ch = $('cs-channels');
    if (ch) ch.innerHTML = '';
    const msgs = $('cs-messages');
    if (msgs) msgs.innerHTML = emptyStateHtml({ title: 'No channels to show', detail: 'Join a server in Discord, then return here.' });
    return;
  }
  const savedGuild = (() => { try { return localStorage.getItem(guildKey); } catch { return null; } })();
  guildId = servers.some((s) => String(s.id) === String(savedGuild)) ? String(savedGuild) : String(servers[0].id);
  renderServerPane();
  await selectServer(guildId);
}
