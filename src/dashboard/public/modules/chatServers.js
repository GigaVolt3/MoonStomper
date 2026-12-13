import { State, $, toast, escHtml } from '../core.js';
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
export function streamUrl(guildId, channelId) {
  return `/api/beta/stream?guild=${encodeURIComponent(guildId)}&channel=${encodeURIComponent(channelId)}`;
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
let markReadTimer = null;
let langsLoaded = false;
const translateCache = new Map();
const shownTranslation = new Set();

export function stopChatServersStream() {
  if (evtSource) { try { evtSource.close(); } catch {} evtSource = null; }
  if (markReadTimer) { clearTimeout(markReadTimer); markReadTimer = null; }
}

async function fetchJson(url, options) {
  const res = await fetch(url, { credentials: 'include', ...options });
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

function renderMessages(keepScroll) {
  const box = $('cs-messages');
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 250;
  if (!messages.length) {
    box.innerHTML = emptyStateHtml({
      title: 'No messages yet',
      detail: 'Say hello in this channel. Messages mirror Discord both ways.',
    });
    return;
  }
  const byMid = new Map(messages.filter((m) => m.message_id).map((m) => [String(m.message_id), m]));
  let dividerDone = false;
  let prev = null;
  box.innerHTML = messages.map((m) => {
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
    const translated = shownTranslation.has(mid) && translateCache.get(mid)
      ? `<div class="cs-translation"><b>Translation:</b> ${escHtml(translateCache.get(mid))}</div>` : '';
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
        <button type="button" class="btn btn-ghost btn-sm" data-cs="translate" data-mid="${escHtml(mid)}" aria-expanded="${shownTranslation.has(mid)}">${shownTranslation.has(mid) ? 'Hide translation' : 'Translate'}</button>
        ${own}
      </div>
    </article>`;
  }).join('');
  if (!keepScroll || nearBottom) scrollToBottom(box);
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
  if (!list) return;
  if (!channels.length) {
    list.innerHTML = emptyStateHtml({ title: 'No channels to show', detail: 'This server has no text channels you can open.' });
    if (convTitle) convTitle.textContent = 'Server chat';
    return;
  }
  list.innerHTML = channels.map((c) => `
    <button type="button" class="btn btn-ghost cs-channel${c.id === channelId ? ' is-active' : ''}" data-cs-channel="${escHtml(c.id)}" aria-current="${c.id === channelId}" aria-label="Open channel ${escHtml(c.name || '')}"${c.topic ? ` title="${escHtml(String(c.topic).slice(0, 200))}"` : ''}>
      <span># ${escHtml(c.name || c.id)}</span>
    </button>`).join('');
  list.querySelectorAll('[data-cs-channel]').forEach((btn) => {
    btn.addEventListener('click', () => selectChannel(btn.dataset.csChannel));
  });
  const cur = channels.find((c) => c.id === channelId);
  if (convTitle) convTitle.textContent = cur ? `# ${cur.name}` : 'Server chat';
}

function renderServerPane() {
  const wrap = $('cs-servers');
  if (!wrap) return;
  wrap.innerHTML = servers.map((s) => `
    <button type="button" class="cs-server${s.id === guildId ? ' is-active' : ''}" data-cs-guild="${escHtml(s.id)}" aria-current="${s.id === guildId}" aria-label="Switch to ${escHtml(s.name || '')}">${escHtml(initials(s.name))}</button>
  `).join('');
  wrap.querySelectorAll('[data-cs-guild]').forEach((btn) => {
    btn.addEventListener('click', () => selectServer(btn.dataset.csGuild));
  });
}

function startStream() {
  stopChatServersStream();
  if (!guildId || !channelId || typeof EventSource === 'undefined') return;
  try {
    evtSource = new EventSource(streamUrl(guildId, channelId), { withCredentials: true });
  } catch { return; }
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
    messages = sortMessages([...messages, msg]);
    renderMessages(false);
    scheduleMarkRead();
  };
  evtSource.onerror = () => {
    if (!$('cs-messages')) stopChatServersStream();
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
    messages = sortMessages([...older.filter((m) => !known.has(String(m.message_id))), ...messages]);
    renderMessages(true);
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
  try { localStorage.setItem(channelKey(guildId), channelId); } catch {}
  renderChannelPane();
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
  const [chanData, memData] = await Promise.allSettled([
    fetchJson(channelsUrl(guildId)),
    fetchJson(membersUrl(guildId)),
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
  if (langsLoaded || !selectEl) return;
  langsLoaded = true;
  try {
    const data = await fetchJson('/api/beta/translate/langs');
    const langs = data.langs || {};
    const entries = Array.isArray(langs) ? langs.map((l) => [l.code || l, l.name || l]) : Object.entries(langs);
    if (entries.length) {
      selectEl.innerHTML = entries.map(([code, name]) => `<option value="${escHtml(code)}"${code === 'en' ? ' selected' : ''}>${escHtml(name || code)}</option>`).join('');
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

function renderMentions(input) {
  const box = $('cs-mentionbox');
  if (!box || !input) return;
  const st = mentionState(input);
  if (!st || !members.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  const matches = members.filter((m) => {
    const name = String(m.displayName || m.username || '').toLowerCase();
    const uname = String(m.username || '').toLowerCase();
    return name.includes(st.query) || uname.includes(st.query);
  }).slice(0, 8);
  if (!matches.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.innerHTML = matches.map((m) => `<button type="button" class="btn btn-ghost cs-mention-item" data-mention="${escHtml(m.displayName || m.username || '')}">${escHtml(m.displayName || m.username || '')} <span class="xs muted">${escHtml(m.username || '')}</span></button>`).join('');
  box.querySelectorAll('[data-mention]').forEach((btn) => {
    btn.addEventListener('click', () => {
      input.value = input.value.slice(0, st.at) + `@${btn.dataset.mention} ` + input.value.slice(st.end);
      box.classList.add('hidden');
      box.innerHTML = '';
      input.focus();
    });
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
  if (shownTranslation.has(mid)) { shownTranslation.delete(mid); renderMessages(true); return; }
  const row = messages.find((m) => String(m.message_id) === String(mid));
  if (!row) return;
  if (!translateCache.has(mid)) {
    const to = $('cs-lang')?.value || 'en';
    try {
      const out = await fetchJson('/api/beta/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: String(row.content || ''), to, from: 'auto' }),
      });
      if (out && out.text && !out.same) translateCache.set(mid, out.text);
      else translateCache.set(mid, out?.text || '(same language)');
    } catch (e) {
      toast(e.message || 'Translation failed', 'error');
      return;
    }
  }
  shownTranslation.add(mid);
  renderMessages(true);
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
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  input?.addEventListener('input', () => renderMentions(input));
  $('cs-loadolder')?.addEventListener('click', loadOlder);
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
      <section class="card cs-pane cs-sidebar" aria-label="Servers and channels">
        <div class="kicker">Servers</div>
        <div id="cs-servers" class="cs-servers" role="group" aria-label="Switch server">${skeletonHtml({ lines: 2 })}</div>
        <div class="kicker">Text channels</div>
        <div id="cs-channels" class="cs-channels">${skeletonHtml({ lines: 4 })}</div>
      </section>
      <section class="card cs-pane" aria-label="Server conversation">
        <div class="cs-conv-head">
          <h2 id="cs-conv-title">Server chat</h2>
          <span class="chip info">Discord mirror</span>
        </div>
        <div class="cs-loadolder-row"><button type="button" class="btn btn-secondary btn-sm" id="cs-loadolder">Load older messages</button></div>
        <div id="cs-messages" class="cs-messages" role="log" aria-live="polite" aria-label="Messages">${skeletonHtml({ lines: 5 })}</div>
        <div id="cs-replybar" class="cs-replybar hidden" role="status"></div>
        <div id="cs-mentionbox" class="cs-mentionbox hidden" aria-label="Mention suggestions"></div>
        <form class="cs-composer" id="cs-form">
          <label class="sr-only" for="cs-input">Message channel</label>
          <textarea id="cs-input" class="cs-input" rows="2" maxlength="2000" placeholder="Message this channel..." autocomplete="off"></textarea>
          <div class="cs-composer-row">
            <label class="cs-langlabel" for="cs-lang">Translate to</label>
            <select id="cs-lang" class="cs-langsel" aria-label="Translation language"><option value="en" selected>English</option></select>
            <button type="button" class="btn btn-primary" id="cs-send">Send</button>
          </div>
          <p class="help">Enter sends, Shift+Enter adds a line. Messages mirror Discord both ways.</p>
        </form>
      </section>
    </div>`;
  wireConversation(root);
  $('cs-form')?.addEventListener('submit', (e) => { e.preventDefault(); sendMessage(); });

  let list = null;
  try {
    list = await fetchJson(serversUrl());
  } catch (e) {
    const wrap = $('cs-servers');
    if (wrap) wrap.innerHTML = errorStateHtml({ title: 'Servers could not load', detail: e.message || 'The server did not answer.' });
    const ch = $('cs-channels');
    if (ch) ch.innerHTML = '';
    const msgs = $('cs-messages');
    if (msgs) msgs.innerHTML = errorStateHtml({ title: 'Chat could not load', detail: 'Check your connection, then try again. Drafts are safe on this device.' });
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
