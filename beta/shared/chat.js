import { setActiveContext, fetchChannelLevels, setChannelNotifyLevel, CHANNEL_LEVEL_LABELS, subscribeNotifications } from './notifications.js?v=43';
import { getPrefs, hasIncoming, requestTranslation, translateOutgoing, langName, setPref, setAuto, ensureLangs, KEY_IN, KEY_OUT } from './translate.js?v=45';

let SITE = '';
export function setSite(url) { SITE = url; }

let servers = [];
let serverId = localStorage.getItem('ms_beta_server') || '';
let dmMode = new URLSearchParams(location.search).get('dm') === '1';
let dmUnreadCount = 0;
let channels = [];
let channelId = '';
let channelDef = null;
let myColor = null;
let lastId = 0;
let oldestId = 0;
let hasMore = true;
let evt = null;
let pollId = null;
let replyTo = null;
let replyToUser = '';
let replyToSnippet = '';
let serverMembers = [];
let serverRoles = [];
let mentionIdx = 0;
let mentionMatches = [];
let mentionStart = -1;
let mentionEnd = -1;
let me = '';
let myAvatar = '';
let unread = 0;
let belowCount = 0;
let offlineQueue = [];
try { offlineQueue = JSON.parse(localStorage.getItem('ms_beta_queue') || '[]'); } catch {}
const byMid = new Map();


let channelLastRead = '0';
let maxSeenMid = '0';
let minSeenMid = '0';
let markReadTimer = null;


function snowLessEq(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb) return false;
  if (sa.length !== sb.length) return sa.length < sb.length;
  return sa <= sb;
}

function snowMax(a, b) {
  if (!a || a === '0') return String(b || '0');
  if (!b || b === '0') return String(a);
  return snowLessEq(a, b) ? String(b) : String(a);
}

function snowMin(a, b) {
  if (!a || a === '0') return String(b || '0');
  if (!b || b === '0') return String(a);
  return snowLessEq(a, b) ? String(a) : String(b);
}

async function fetchChannelRead() {
  channelLastRead = '0';
  if (!SITE || !serverId || !channelId) return;
  try {
    const res = await fetch(`${SITE}/api/notifications/channel-read?guild=${encodeURIComponent(serverId)}&channel=${encodeURIComponent(channelId)}`, { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.lastReadId) channelLastRead = String(data.lastReadId);
  } catch {}
}

function scheduleMarkRead(extraMid) {
  if (extraMid) maxSeenMid = snowMax(maxSeenMid, extraMid);

  const guild = serverId;
  const chan = channelId;
  const mid = maxSeenMid;



  if (!document.hidden) setReadMark(guild, chan, mid);
  if (markReadTimer) clearTimeout(markReadTimer);
  markReadTimer = setTimeout(() => postChannelRead(guild, chan, mid), 600);
}

async function postChannelRead(guild, chan, mid) {
  markReadTimer = null;
  if (!SITE || !guild || !chan || !mid || mid === '0') return;
  if (document.hidden || !document.hasFocus()) return;
  try {

    const m = document.getElementById('messages');
    if (!m || typeof m.getClientRects !== 'function' || m.getClientRects().length === 0) return;
    await fetch(SITE + '/api/notifications/channel-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ guildId: guild, channelId: chan, lastReadId: mid })
    });


  } catch {}
}

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));




function linkify(h) {
  return h.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, (full, pre, url) => {
    const clean = url.replace(/[.,!?;:)\]]+$/, '');
    const trail = url.slice(clean.length);
    const low = clean.toLowerCase();


    if (low.includes('/stickers/') || low.includes('.discordapp.com/stickers/') || low.includes('.discordapp.net/stickers/')) {
      return `${pre}<div class="media-wrap sticker-wrap"><img loading="lazy" class="embed sticker" src="${clean}" alt="Sticker" onerror="this.onerror=null;this.replaceWith(document.createTextNode('[sticker]'))" /></div>${trail}`;
    }


    const isImage = /\.(png|jpe?g|gif|webp|svg|bmp)(\?[^\s<]*)?(#[^\s<]*)?$/i.test(clean) ||
                    /(cdn|media)\.discordapp\.(com|net)\/attachments\/.+\.(png|jpe?g|gif|webp)/i.test(clean);
    if (isImage) {
      return `${pre}<div class="media-wrap"><a href="${clean}" target="_blank" rel="noopener"><img loading="lazy" class="embed" src="${clean}" alt="Image" onerror="this.onerror=null;this.replaceWith(document.createTextNode('[image load failed]'))" /></a></div>${trail}`;
    }


    const isVideo = /\.(mp4|webm|mov|mkv)(\?[^\s<]*)?(#[^\s<]*)?$/i.test(clean) ||
                    /(cdn|media)\.discordapp\.(com|net)\/attachments\/.+\.(mp4|webm|mov)/i.test(clean);
    if (isVideo) {
      return `${pre}<div class="media-wrap"><video class="embed" src="${clean}" controls preload="metadata" playsinline></video></div>${trail}`;
    }


    const isAudio = /\.(mp3|ogg|wav|m4a|aac|flac)(\?[^\s<]*)?(#[^\s<]*)?$/i.test(clean) ||
                    /(cdn|media)\.discordapp\.(com|net)\/attachments\/.+\.(mp3|ogg|wav|m4a|aac|flac)/i.test(clean);
    if (isAudio) {
      return `${pre}<div class="media-wrap"><audio class="embed-audio" src="${clean}" controls preload="metadata"></audio></div>${trail}`;
    }

    let host = '';
    try { host = new URL(clean).hostname.toLowerCase(); } catch {}
    if (host.includes('tenor.') || host.includes('giphy.')) {
      return `${pre}<a href="${clean}" target="_blank" rel="noopener" data-unfurl="${clean}">${clean} <span class="gif-tag">GIF</span></a>${trail}`;
    }
    return `${pre}<a href="${clean}" target="_blank" rel="noopener">${clean}</a>${trail}`;
  });
}

function md(s) {
  let h = esc(s);
  h = h.replace(/```([\s\S]*?)```/g, (_, c) => `<pre class="codeblock">${c}</pre>`);
  h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  h = h.replace(/(^|\W)\*([^*\n]+)\*/g, '$1<i>$2</i>');
  h = linkify(h);
  h = h.replace(/(^|\s)#([a-z0-9-]+)/gi, '$1<span class="chn">#$2</span>');
  h = h.replace(/(^|\s)@([^\s<@]+)/g, '$1<span class="mention">@$2</span>');
  return h.replace(/\n/g, '<br>');
}



async function resolveUnfurls(root) {
  const links = root.querySelectorAll ? root.querySelectorAll('a[data-unfurl]:not([data-done])') : [];
  for (const a of links) {
    a.dataset.done = '1';
    try {
      const res = await fetch(SITE + '/api/beta/unfurl?url=' + encodeURIComponent(a.dataset.unfurl), { credentials: 'include' });
      if (!res.ok) continue;
      const j = await res.json();
      if (!j.url) continue;
      const tag = j.type === 'video'
        ? `<video class="embed" src="${esc(j.url)}" controls preload="metadata" playsinline autoplay muted loop></video>`
        : `<img loading="lazy" class="embed" src="${esc(j.url)}" alt="GIF" />`;
      const wrap = document.createElement('span');
      wrap.innerHTML = tag;
      a.replaceWith(wrap);
      const box = $('messages');
      if (box && box.scrollHeight - box.scrollTop - box.clientHeight < 200) box.scrollTop = box.scrollHeight;
    } catch {}
  }
}




function readMarkKey(g, c) { return `ms_beta_read_${g}_${c}`; }
function getReadMark(g, c) {
  try { return localStorage.getItem(readMarkKey(g, c)) || ''; } catch { return ''; }
}
function setReadMark(g, c, mid) {
  try { if (g && c && mid && mid !== '0') localStorage.setItem(readMarkKey(g, c), String(mid)); } catch {}
}
function paintChannelUnread(li, c) {
  if (!li || !c) return;
  let show = false;
  if (c.id !== channelId && c.lastMessageId) {
    const mark = getReadMark(serverId, c.id);
    if (!mark) {
      setReadMark(serverId, c.id, c.lastMessageId);
    } else if (mark !== String(c.lastMessageId) && snowLessEq(mark, c.lastMessageId)) {
      show = true;
    }
  }
  li.classList.toggle('unread', show);
}

function showErr(msg) {
  const e = $('chat-err');
  if (!msg) { e.classList.add('hidden'); e.textContent = ''; return; }
  e.classList.remove('hidden');
  e.textContent = msg;
}

function tickHaptic() {
  try { window.Capacitor?.Plugins?.Haptics?.impact?.({ style: 'LIGHT' }); } catch {}
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

function avatarHtml(m, mine) {
  const label = esc((m.username || 'M')[0].toUpperCase());
  let src = mine ? (myAvatar || m.avatar) : m.avatar;
  if (src && src.includes('cdn.discordapp.com') && !src.includes('size=')) {
    src = src.includes('?') ? src + '&size=64' : src + '?size=64';
  }
  if (src) return `<img class="av" src="${esc(src)}" alt="" loading="lazy" onerror="this.outerHTML='<span class=\\'av fb\\'>${label}</span>'" />`;
  return `<span class="av fb">${label}</span>`;
}

function bubble(m) {
  const when = m.created_at ? new Date(m.created_at).toLocaleString() : '';


  const contentMention = me && m.content && (m.content.toLowerCase().includes('@' + me.toLowerCase()) || m.content.includes('@everyone') || m.content.includes('@here'));
  const mentioned = contentMention && (!m.message_id || !snowLessEq(m.message_id, channelLastRead));
  const mine = me && (m.author_id === myId() || m.username === me);
  const color = m.color ? ` style="color:${esc(m.color)}"` : '';
  let reply = '';
  if (m.reply_to && byMid.get(m.reply_to)) {
    const r = byMid.get(m.reply_to);
    reply = `<div class="replyref" data-jump="${esc(m.reply_to)}" title="Jump to message">↩ <b>${esc(r.username || 'Member')}</b>: ${esc(String(r.content || '').slice(0, 80))}</div>`;
  } else if (m.reply_to) {
    reply = `<div class="replyref" data-jump="${esc(m.reply_to)}" title="Jump to message">↩ <i>reply to message</i></div>`;
  }
  const mid = esc(m.message_id || '');
  const u = esc(m.username || 'Member');
  const snip = esc(String(m.content || '').slice(0, 60));


  const isPending = !!m.pending;
  const replyBtn = mid ? `<button class="btn-reply" data-reply="${mid}" data-user="${u}" data-snippet="${snip}" title="Reply">↩</button>` : '';
  const trBtn = (mid && hasIncoming()) ? `<button class="btn-tr" data-translate="${mid}" title="Translate">🌐</button>` : '';


  const ownBtns = mine && mid
    ? `<button class="btn-edit" data-edit="${mid}" title="Edit message">✎</button><button class="btn-del" data-del="${mid}" title="Delete message">🗑</button>`
    : '';
  return `<div class="msg${mentioned ? ' mentioned' : ''}${mine ? ' mine' : ''}${isPending ? ' pending' : ''}" data-id="${m.id}" data-mid="${mid}"${isPending ? ` data-pending="${esc(m.pending)}"` : ''}>${reply}<div class="row" data-mention="${u}">${avatarHtml(m, mine)}<div class="body"><div class="meta"><span class="who"${color} data-mention="${u}" title="Click to mention">${u}</span><span class="when">${isPending ? '<span class="sending-tag">sending…</span>' : esc(when)}</span><span class="acts">${replyBtn}${trBtn}${ownBtns}</span></div><div class="text">${md(m.content)}</div></div></div></div>`;
}

function myId() {
  try { return document.body.dataset.uid || ''; } catch { return ''; }
}

function dayDivider(ts) {
  const d = new Date(ts).toDateString();
  if (dayDivider._last === d) return '';
  dayDivider._last = d;
  return `<div class="day-div">${esc(d)}</div>`;
}

function paintJumpPill(away) {
  const pill = $('jump-latest');
  if (!pill) return;
  pill.hidden = !away;
  const count = $('jump-latest-count');
  if (count) count.textContent = belowCount > 0 ? `${belowCount} new · ` : '';
}

function appendMessages(rows, replace = false) {
  const box = $('messages');
  if (replace) { box.innerHTML = ''; dayDivider._last = ''; byMid.clear(); maxSeenMid = '0'; minSeenMid = '0'; belowCount = 0; }
  let atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 250;
  let added = 0;
  for (const m of rows) {

    if (m.message_id && byMid.has(m.message_id) && !replace) continue;
    if (m.message_id) byMid.set(m.message_id, m);
    if (m.message_id) { maxSeenMid = snowMax(maxSeenMid, m.message_id); minSeenMid = snowMin(minSeenMid, m.message_id); }
    if (!m.message_id && m.id && m.id <= lastId && !replace) continue;
    if (m.created_at) box.insertAdjacentHTML('beforeend', dayDivider(m.created_at));
    box.insertAdjacentHTML('beforeend', bubble(m));
    if (!m.pending) added++;
    if (m.id) { lastId = Math.max(lastId, m.id); if (!oldestId) oldestId = m.id; else oldestId = Math.min(oldestId, m.id); }
    if (!replace && !m.pending && document.hidden) { unread++; document.title = `(${unread}) MoonStomper Chat`; }
  }
  if (maxSeenMid !== '0') scheduleMarkRead();
  if (replace || atBottom) { box.scrollTop = box.scrollHeight; belowCount = 0; paintJumpPill(false); }
  else if (added > 0) { belowCount += added; paintJumpPill(true); }
  const more = $('btn-more');
  if (more) more.hidden = !hasMore;
  if (added > 0 || replace) autoTranslateEligible(box.querySelectorAll('.msg'));
  resolveUnfurls(box);
}

function msgApiUrl(mid) {
  return `${SITE}/api/beta/servers/${encodeURIComponent(serverId)}/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(mid)}`;
}

function msgUrl(after = 0, before = 0, limit = 50) {
  let u = `${SITE}/api/beta/servers/${encodeURIComponent(serverId)}/${encodeURIComponent(channelId)}/messages?limit=${limit}`;
  if (after) u += `&after=${after}`;
  if (before) u += `&before=${before}`;
  return u;
}

async function deleteOwnMessage(mid) {
  if (!mid || !serverId || !channelId) return;
  const row = byMid.get(mid);
  const preview = row ? String(row.content || '').slice(0, 80) : '';
  if (!window.confirm(`Delete this message?${preview ? '\n\n"' + preview + '"' : ''}`)) return;
  try {
    const res = await fetch(msgApiUrl(mid), { method: 'DELETE', credentials: 'include' });
    if (res.status === 401) { showErr('Login on the Main Website tab first, then chat here.'); return; }
    if (res.status === 403) { showErr('You can only delete your own messages.'); return; }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      showErr(j.error || 'Delete failed.');
      return;
    }
    deleteMessageFromDom(mid);
  } catch { showErr('Delete failed — offline?'); }
}


function startInlineEdit(msgEl, mid) {
  if (!msgEl || !mid) return;
  if (document.querySelector('.msg .edit-wrap')) return;
  const row = byMid.get(mid);
  const textEl = msgEl.querySelector('.text');
  if (!textEl) return;
  const original = row ? String(row.content || '') : textEl.textContent;
  const wrap = document.createElement('div');
  wrap.className = 'edit-wrap';
  wrap.innerHTML = `<textarea class="edit-input" maxlength="2000" aria-label="Edit message"></textarea>
    <div class="edit-row"><button class="edit-save">Save</button><button class="edit-cancel">Cancel</button></div>`;
  const input = wrap.querySelector('.edit-input');
  input.value = original;
  const prevHtml = textEl.innerHTML;
  textEl.innerHTML = '';
  textEl.appendChild(wrap);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  const cancel = () => { textEl.innerHTML = prevHtml; };
  wrap.querySelector('.edit-cancel').addEventListener('click', cancel);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.stopPropagation(); cancel(); return; }
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); wrap.querySelector('.edit-save').click(); }
  });
  wrap.querySelector('.edit-save').addEventListener('click', async () => {
    const content = input.value.trim();
    if (!content) { showErr('Message cannot be empty.'); return; }
    if (content === original.trim()) { cancel(); return; }
    try {
      const res = await fetch(msgApiUrl(mid), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      if (res.status === 401) { showErr('Login on the Main Website tab first, then chat here.'); return; }
      if (res.status === 403) { showErr('You can only edit your own messages.'); return; }
      if (res.status === 429) { showErr('Slow down — rate limited.'); return; }
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        showErr(j.error || 'Edit failed.');
        return;
      }
      const updated = await res.json().catch(() => null);
      if (updated && updated.content) {
        if (row) { row.content = updated.content; byMid.set(mid, row); }
        textEl.innerHTML = md(updated.content) + ' <span class="edited-tag">(edited)</span>';
        const el = textEl.closest('.msg');
        if (el) clearTr(el);
      } else {
        textEl.innerHTML = prevHtml;
      }
    } catch { showErr('Edit failed — offline?'); }
  });
}

function updateRailSelection() {
  const dmBtn = $('dm-home-btn');
  if (dmBtn) dmBtn.classList.toggle('active', dmMode);
  document.querySelectorAll('#server-list li[data-server-id]').forEach((li) => {
    li.classList.toggle('active', !dmMode && li.dataset.serverId === serverId);
  });
}

function paintDmBadge() {
  const badge = document.querySelector('#dm-home-btn .dm-badge');
  if (!badge) return;
  if (dmUnreadCount > 0) {
    badge.textContent = dmUnreadCount > 99 ? '99+' : String(dmUnreadCount);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

async function refreshDmUnread() {
  try {
    const res = await fetch((SITE || '') + '/api/messages/conversations', { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data?.conversations) ? data.conversations : [];
    dmUnreadCount = list.reduce((sum, c) => sum + (Number(c.unreadCount) || 0), 0);
    paintDmBadge();
  } catch {}
}

function setDmMode(on) {
  dmMode = Boolean(on);
  const viewChat = $('view-chat');
  const dmPane = $('dm-pane');
  const dmFrame = $('dm-frame');
  if (viewChat) viewChat.classList.toggle('dm-mode', dmMode);
  if (dmPane) dmPane.hidden = !dmMode;
  if (dmMode) {
    $('channels')?.classList.remove('open');
    $('chan-backdrop')?.classList.remove('show');
    if (dmFrame && (!dmFrame.getAttribute('src') || dmFrame.getAttribute('src') === 'about:blank')) {
      dmFrame.src = (SITE || '') + '/messages?embedded=1';
    }
  }
  updateRailSelection();
}

async function loadServers() {
  try {
    showErr(null);
    const res = await fetch(SITE + '/api/beta/servers', { credentials: 'include' });
    if (res.status === 401) { showErr('Login on the Main Website tab first, then chat here.'); return; }
    if (res.status === 503) { showErr('Bot is starting — retrying…'); setTimeout(loadServers, 4000); return; }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      showErr(j.error || `Server list unavailable (${res.status}).`);
      return;
    }
    servers = await res.json();
    const rail = $('server-list');
    rail.innerHTML = '';

    const dmLi = document.createElement('li');
    dmLi.id = 'dm-home-btn';
    dmLi.className = 'dm-home-btn';
    dmLi.title = 'Direct Messages & Group Chats';
    dmLi.innerHTML = '<span aria-hidden="true">💬</span><span class="dm-badge" hidden>0</span>';
    dmLi.addEventListener('click', () => setDmMode(true));
    rail.appendChild(dmLi);

    if (servers.length) {
      const sep = document.createElement('li');
      sep.className = 'rail-sep';
      sep.setAttribute('aria-hidden', 'true');
      rail.appendChild(sep);
    }

    paintDmBadge();
    refreshDmUnread();

    if (!servers.length) {
      setDmMode(true);
      return;
    }
    showErr(null);
    if (!servers.some(s => s.id === serverId)) serverId = servers[0].id;
    for (const s of servers) {
      const li = document.createElement('li');
      li.dataset.serverId = s.id;
      const label = esc(s.name || '?');
      li.innerHTML = s.icon
        ? `<img src="${esc(s.icon)}" alt="${label}" title="${label}" loading="lazy" />`
        : `<span class="srv-fb" title="${label}">${label[0].toUpperCase()}</span>`;
      li.title = s.name || '';
      li.addEventListener('click', () => selectServer(s.id));
      rail.appendChild(li);
    }
    updateRailSelection();
    localStorage.setItem('ms_beta_server', serverId);
    channelId = localStorage.getItem('ms_beta_channel_' + serverId) || localStorage.getItem('ms_beta_channel') || '';
    if (dmMode) {
      setDmMode(true);
    } else {
      setDmMode(false);
      await loadChannels();
    }
  } catch {
    showErr('Cannot reach community chat. Offline or server updating.');
  }
}

async function selectServer(id) {
  serverId = id;
  localStorage.setItem('ms_beta_server', id);
  setDmMode(false);
  channelId = localStorage.getItem('ms_beta_channel_' + id) || '';
  loadMembers();
  await loadChannels();
}

const memberCache = new Map();
async function loadMembers() {
  if (!serverId || !SITE) return;
  const cached = memberCache.get(serverId);
  if (cached && Date.now() - cached.ts < 120000) {
    serverMembers = cached.members;
    serverRoles = cached.roles;
    return;
  }
  try {
    const res = await fetch(SITE + `/api/beta/servers/${encodeURIComponent(serverId)}/members`, { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      serverMembers = data.members || [];
      serverRoles = data.roles || [];
      memberCache.set(serverId, { members: serverMembers, roles: serverRoles, ts: Date.now() });
    }
  } catch {}
}

async function loadChannels() {
  if (!serverId || !SITE) return;
  try {
    showErr(null);
    loadMembers();
    const res = await fetch(SITE + `/api/beta/servers/${encodeURIComponent(serverId)}/channels`, { credentials: 'include' });
    if (res.status === 401) { showErr('Login on the Main Website tab first, then chat here.'); return; }
    if (res.status === 403) { showErr('No access to this server.'); return; }
    if (res.status === 503) { showErr('Bot is starting — retrying…'); setTimeout(loadChannels, 4000); return; }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      showErr(j.error || `Channels unavailable (${res.status}).`);
      return;
    }
    const data = await res.json();
    channels = data.channels || [];
    myColor = data.myColor || null;
    const ul = $('channel-list');
    ul.innerHTML = '';
    if (!channels.length) { showErr('No readable text channels on this server.'); return; }
    showErr(null);
    const savedChan = channelId || localStorage.getItem('ms_beta_channel_' + serverId) || localStorage.getItem('ms_beta_channel') || '';
    if (savedChan && channels.some(c => c.id === savedChan)) {
      channelId = savedChan;
    } else if (!channels.some(c => c.id === channelId)) {
      channelId = channels[0].id;
    }
    for (const c of channels) {
      const li = document.createElement('li');
      li.innerHTML = `<span class="unread-dot" aria-hidden="true"></span><span># ${esc(c.name)}</span>${c.nsfw ? ' 🔞' : ''}${c.canSend ? '' : ' 🔒'}`;
      li.title = c.topic || '';
      li.classList.toggle('active', c.id === channelId);
      paintChannelUnread(li, c);
      li.addEventListener('click', () => switchChannel(c.id));
      ul.appendChild(li);
    }
    localStorage.setItem('ms_beta_channel_' + serverId, channelId);
    localStorage.setItem('ms_beta_channel', channelId);
    channelDef = channels.find(c => c.id === channelId) || channels[0];
    setActiveContext({ guildId: serverId, channelId });
    paintHead();
    replyTo = null; renderReplyBar();
    closeStream();
    await loadHistory();
    openStream();
    flushQueue();
  } catch { showErr('Channels unavailable — retrying…'); }
}


let notifLevel = 'all';
let notifLevelScope = 'default';

const NOTIF_LEVEL_BADGE = {
  all: '🔔 All',
  mentions: '@ Mentions',
  none: '🔕 Muted'
};

async function refreshNotifBell() {
  const btn = document.getElementById('chat-notif-btn');
  if (!btn || !serverId || !channelId) return;
  const gid = serverId, cid = channelId;
  const data = await fetchChannelLevels({ guildId: gid, channelId: cid });
  if (gid !== serverId || cid !== channelId) return;
  const lvl = data.effective?.level || 'all';
  notifLevel = lvl;
  notifLevelScope = data.effective?.scope || 'default';
  btn.textContent = NOTIF_LEVEL_BADGE[lvl] || ('🔔 ' + (CHANNEL_LEVEL_LABELS[lvl] || lvl));
  btn.style.opacity = notifLevelScope === 'default' ? '0.6' : '1';
  btn.title = `Notifications: ${CHANNEL_LEVEL_LABELS[lvl] || lvl}` +
    (notifLevelScope === 'default' ? ' (default)' : ` (${notifLevelScope} override)`) +
    ' — click to change';
}

function closeNotifMenu() {
  document.getElementById('chat-notif-menu')?.remove();
}

function openNotifMenu() {
  closeNotifMenu();
  const btn = document.getElementById('chat-notif-btn');
  if (!btn) return;
  const opts = ['all', 'mentions', 'none', 'default'];

  const current = notifLevelScope === 'channel' ? notifLevel : 'default';
  const menu = document.createElement('div');
  menu.id = 'chat-notif-menu';
  menu.innerHTML = opts.map(v => {
    const label = v === 'default' ? 'Use default' : CHANNEL_LEVEL_LABELS[v];
    return `<button data-lvl="${v}" style="display:flex;justify-content:space-between;gap:12px;width:100%;background:transparent;border:0;color:var(--text);text-align:left;padding:7px 10px;font-size:13px;cursor:pointer;border-radius:6px;">` +
      `<span>${label}</span><span style="color:#23a55a;">${v === current ? '✓' : ''}</span></button>`;
  }).join('') +
    `<div style="font-size:11px;color:var(--dim);padding:4px 10px 2px;border-top:1px solid var(--border);margin-top:2px;">Effective: ${CHANNEL_LEVEL_LABELS[notifLevel] || notifLevel}</div>`;
  menu.style.cssText = 'position:fixed;background:#0b0e13;border:1px solid var(--border);border-radius:8px;padding:4px;display:flex;flex-direction:column;gap:1px;z-index:1200;min-width:180px;box-shadow:0 8px 24px rgba(0,0,0,.45);';
  document.body.appendChild(menu);
  const r = btn.getBoundingClientRect();
  menu.style.top = (r.bottom + 6) + 'px';
  menu.style.left = Math.max(8, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-lvl]');
    if (!b) return;
    const level = b.dataset.lvl;
    closeNotifMenu();
    const res = await setChannelNotifyLevel({ guildId: serverId, channelId, level });
    if (res.ok) refreshNotifBell();
  });
}

function paintHead() {
  const srv = servers.find(s => s.id === serverId);
  $('chat-title').textContent = '# ' + (channelDef?.name || 'chat');
  $('chat-topic').textContent = (srv ? srv.name + ' — ' : '') + (channelDef?.topic || '');
  refreshNotifBell();
  const input = $('send-input');
  if (input) {
    input.placeholder = channelDef?.canSend === false
      ? 'Read-only channel…'
      : 'Message #' + (channelDef?.name || 'chat') + '…';
    input.disabled = channelDef?.canSend === false;
    const draft = sessionStorage.getItem('ms_beta_draft_' + channelId) || '';
    input.value = draft;
    input.style.height = 'auto';
    if (draft) input.style.height = Math.min(input.scrollHeight, 132) + 'px';
  }
}





const isMobileLayout = () => window.matchMedia('(max-width:720px)').matches;

function openChannelDrawer() {
  if (!isMobileLayout()) return;
  document.getElementById('channels')?.classList.add('open');
  document.getElementById('chan-backdrop')?.classList.add('show');
  document.getElementById('chat-back-btn')?.setAttribute('aria-expanded', 'true');
}

function closeChannelDrawer() {
  document.getElementById('channels')?.classList.remove('open');
  document.getElementById('chan-backdrop')?.classList.remove('show');
  document.getElementById('chat-back-btn')?.setAttribute('aria-expanded', 'false');
}

document.getElementById('chat-back-btn')?.addEventListener('click', openChannelDrawer);
document.getElementById('chan-backdrop')?.addEventListener('click', closeChannelDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeChannelDrawer(); });




let drawerSwipe = null;
document.addEventListener('touchstart', (e) => {
  if (!isMobileLayout() || e.touches.length !== 1) return;
  const t = e.touches[0];
  const open = document.getElementById('channels')?.classList.contains('open');
  if (!open && t.clientX <= 28) drawerSwipe = { x0: t.clientX, y0: t.clientY, canOpen: true };
  else if (open) drawerSwipe = { x0: t.clientX, y0: t.clientY, canOpen: false };
  else drawerSwipe = null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!drawerSwipe) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - drawerSwipe.x0;
  const dy = Math.abs(t.clientY - drawerSwipe.y0);
  if (dy < 60 && Math.abs(dx) > 64) {
    if (drawerSwipe.canOpen) openChannelDrawer();
    else closeChannelDrawer();
  }
  drawerSwipe = null;
}, { passive: true });

function switchChannel(id) {
  closeChannelDrawer();
  closeNotifMenu();

  if (markReadTimer) {
    clearTimeout(markReadTimer);
    markReadTimer = null;
    postChannelRead(serverId, channelId, maxSeenMid);
  }
  if (channelId && $('send-input')) {
    const curVal = $('send-input').value;
    if (curVal) sessionStorage.setItem('ms_beta_draft_' + channelId, curVal);
    else sessionStorage.removeItem('ms_beta_draft_' + channelId);
  }
  channelId = id;
  localStorage.setItem('ms_beta_channel_' + serverId, id);
  localStorage.setItem('ms_beta_channel', id);
  setActiveContext({ guildId: serverId, channelId: id });
  try { window.MoonStomperNative?.setActiveChannel?.(serverId || '', id || ''); } catch {}
  document.querySelectorAll('#channel-list li').forEach(li => li.classList.toggle('active', li.textContent.includes(channels.find(c => c.id === id)?.name || '')));
  channelDef = channels.find(c => c.id === id) || null;


  setReadMark(serverId, id, (channelDef && channelDef.lastMessageId) || maxSeenMid);
  document.querySelectorAll('#channel-list li').forEach(li => li.classList.remove('unread'));
  paintHead();
  replyTo = null; renderReplyBar();
  closeStream();
  loadHistory().then(openStream);
}

async function loadHistory() {
  try {
    showErr(null);

    const [res] = await Promise.all([
      fetch(msgUrl(), { credentials: 'include' }),
      fetchChannelRead()
    ]);
    if (res.status === 401) { showErr('Login on the Main Website tab first, then chat here.'); return; }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      showErr(j.error || `History unavailable (${res.status}).`);
      return;
    }
    const rows = await res.json();
    lastId = 0; oldestId = 0; hasMore = rows.length >= 50;
    unread = 0; document.title = 'MoonStomper Chat (Beta)';
    appendMessages(rows, true);
    armScrollTopLoader();
  } catch { showErr('History unavailable — retrying…'); }
}

let loadingMore = false;
async function loadMore() {
  if (loadingMore || !hasMore || minSeenMid === '0') return;
  loadingMore = true;
  const box = $('messages');
  const prevH = box.scrollHeight;
  try {

    const res = await fetch(msgUrl(0, minSeenMid), { credentials: 'include' });
    if (!res.ok) return;
    const rows = await res.json();
    if (!rows.length) { hasMore = false; $('btn-more').hidden = true; return; }
    hasMore = rows.length >= 50;
    const frag = document.createElement('div');
    dayDivider._last = '';
    for (const m of rows) {
      if (m.message_id && byMid.has(m.message_id)) continue;
      if (m.message_id) { byMid.set(m.message_id, m); minSeenMid = snowMin(minSeenMid, m.message_id); }
      if (m.id) oldestId = oldestId ? Math.min(oldestId, m.id) : m.id;
      frag.insertAdjacentHTML('beforeend', bubble(m));
    }

    const sentinel = document.getElementById('chat-top-sentinel');
    if (sentinel && sentinel.parentNode === box) sentinel.after(frag);
    else box.prepend(frag);
    box.scrollTop = box.scrollHeight - prevH;
  } catch {} finally { loadingMore = false; }
}

let scrollTopObserver = null;



function armScrollTopLoader() {
  const box = $('messages');
  if (!box) return;
  let sentinel = document.getElementById('chat-top-sentinel');
  if (!sentinel) {
    sentinel = document.createElement('div');
    sentinel.id = 'chat-top-sentinel';
    sentinel.setAttribute('aria-hidden', 'true');
    box.prepend(sentinel);
  } else {
    box.prepend(sentinel);
  }
  if (!('IntersectionObserver' in window)) return;
  if (scrollTopObserver) scrollTopObserver.disconnect();
  scrollTopObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) loadMore();
    }
  }, { root: box, rootMargin: '200px 0px 0px 0px' });
  scrollTopObserver.observe(sentinel);
}

function renderReplyBar() {
  const bar = $('reply-bar');
  if (!replyTo) {
    if (bar) bar.hidden = true;
    replyToUser = '';
    replyToSnippet = '';
    return;
  }
  const target = byMid.get(replyTo);
  const user = target?.username || replyToUser || 'Member';
  const snippet = target?.content || replyToSnippet || '';
  if (bar) {
    bar.hidden = false;
    const txt = snippet ? `: <i>"${esc(snippet.slice(0, 45))}${snippet.length > 45 ? '…' : ''}"</i>` : '';
    bar.querySelector('span').innerHTML = `Replying to <b>@${esc(user)}</b>${txt}`;
  }
}


function clearTr(el) {
  if (!el) return;
  el.querySelector('.tr-line')?.remove();
  delete el.dataset.tr;
  delete el.dataset.trTo;
  delete el.dataset.trAutoFailed;
  el.querySelector('.btn-tr')?.classList.remove('active');
}

function renderTrLine(el, p, r) {
  const textEl = el.querySelector('.text');
  if (!textEl) return;
  clearTr(el);
  const from = r.detected ? langName(r.detected) : langName(p.inFrom);
  const label = r.same ? `${langName(p.inTo)} (no change)` : `${from} → ${langName(p.inTo)}`;
  const div = document.createElement('div');
  div.className = 'tr-line';
  div.innerHTML = `<span class="tr-tag">🌐 ${esc(label)}</span><div class="tr-text">${md(r.text)}</div>`;
  textEl.after(div);
  el.dataset.tr = '1';
  el.dataset.trTo = p.inTo;
  el.querySelector('.btn-tr')?.classList.add('active');
}

function renderTrPending(el) {
  const textEl = el.querySelector('.text');
  if (!textEl || el.querySelector('.tr-line')) return;
  const div = document.createElement('div');
  div.className = 'tr-line tr-loading';
  div.innerHTML = '<span class="tr-tag">🌐 Translating…</span><div class="tr-skel"><i></i><i></i></div>';
  textEl.after(div);
}

async function toggleTr(el, opts = {}) {
  if (!el) return;
  if (el.dataset.tr) { clearTr(el); return; }
  const m = byMid.get(el.dataset.mid);
  const p = getPrefs();
  if (!m || !m.content || !p.inTo) return;
  delete el.dataset.trAutoFailed;
  el.dataset.tr = 'pending';
  renderTrPending(el);
  const r = await requestTranslation(m.content, { to: p.inTo, from: p.inFrom });
  if (!el.isConnected || el.dataset.tr !== 'pending') return;
  if (!r || r.error) {
    clearTr(el);
    if (opts.auto) { el.dataset.trAutoFailed = '1'; return; }
    showErr(r?.error || 'Translation failed.');
    return;
  }
  if (opts.auto && r.same) {
    clearTr(el);
    el.dataset.trAutoFailed = '1';
    return;
  }
  renderTrLine(el, p, r);
}

function autoTranslateEligible(els) {
  const p = getPrefs();
  if (!p.auto || !p.inTo) return;
  const eligible = [...els].filter((el) => el && !el.dataset.tr && !el.dataset.trAutoFailed
    && !el.classList.contains('mine') && !el.hasAttribute('data-pending')
    && el.dataset.mid && byMid.get(el.dataset.mid)?.content?.trim());
  // Latest 10 only: the translate endpoint is rate-limited, and older
  // messages stay one 🌐 tap away.
  eligible.slice(-10).forEach((el) => toggleTr(el, { auto: true }));
}

function syncTrBar() {
  const p = getPrefs();
  const inSel = document.getElementById('tr-in');
  const outSel = document.getElementById('tr-out2');
  const autoEl = document.getElementById('tr-auto');
  if (inSel) inSel.value = p.inTo;
  if (outSel) outSel.value = p.outTo;
  if (autoEl) { autoEl.checked = p.auto; autoEl.disabled = !p.inTo; }
}

function initTrBar() {
  const inSel = document.getElementById('tr-in');
  const outSel = document.getElementById('tr-out2');
  const autoEl = document.getElementById('tr-auto');
  if (!inSel || !outSel || !autoEl) return;
  inSel.addEventListener('change', () => setPref(KEY_IN, inSel.value));
  outSel.addEventListener('change', () => setPref(KEY_OUT, outSel.value));
  autoEl.addEventListener('change', () => setAuto(autoEl.checked));
  syncTrBar();
  ensureLangs().then((langs) => {
    const opts = '<option value="">Off</option>' + Object.entries(langs)
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
    inSel.innerHTML = opts;
    outSel.innerHTML = opts;
    syncTrBar();
  }).catch(() => syncTrBar());
}



function refreshTrButtons() {
  const p = getPrefs();
  const on = !!p.inTo;
  document.querySelectorAll('#messages .msg').forEach(el => {
    const acts = el.querySelector('.acts');
    const btn = el.querySelector('.btn-tr');
    if (!on) {
      if (btn) btn.remove();
      clearTr(el);
    } else if (acts && !btn) {
      acts.insertAdjacentHTML('beforeend', `<button class="btn-tr" data-translate="${esc(el.dataset.mid || '')}" title="Translate">🌐</button>`);
    } else if (el.dataset.tr === '1' && el.dataset.trTo !== p.inTo) {
      clearTr(el);
    }
  });
  if (on) autoTranslateEligible(document.querySelectorAll('#messages .msg'));
}

function insertMention(name) {
  const input = $('send-input');
  if (!input) return;
  const tag = `@${name} `;
  if (mentionStart >= 0 && mentionEnd >= mentionStart) {
    const val = input.value;
    input.value = val.slice(0, mentionStart) + tag + val.slice(mentionEnd);
    input.selectionStart = input.selectionEnd = mentionStart + tag.length;
  } else {
    input.value = (input.value ? input.value.trimEnd() + ' ' : '') + tag;
    input.selectionStart = input.selectionEnd = input.value.length;
  }
  hideMentionAutocomplete();
  input.focus();
}

function hideMentionAutocomplete() {
  const box = $('mention-autocomplete');
  if (box) box.hidden = true;
  mentionMatches = [];
  mentionIdx = 0;
  mentionStart = -1;
  mentionEnd = -1;
}

function checkMentionAutocomplete() {
  const input = $('send-input');
  const box = $('mention-autocomplete');
  if (!input || !box) return;
  const val = input.value;
  const pos = input.selectionStart || 0;
  const left = val.slice(0, pos);
  const match = left.match(/(?:^|\s)@([a-zA-Z0-9_\-\.]{0,32})$/);
  if (!match) {
    hideMentionAutocomplete();
    return;
  }
  const q = match[1].toLowerCase();
  mentionStart = pos - match[1].length - 1;
  mentionEnd = pos;

  const matches = [];
  if ('everyone'.startsWith(q)) matches.push({ type: 'builtin', name: 'everyone', tag: 'notify all members' });
  if ('here'.startsWith(q)) matches.push({ type: 'builtin', name: 'here', tag: 'notify online members' });
  for (const r of serverRoles) {
    if (r.name && r.name.toLowerCase().includes(q)) {
      matches.push({ type: 'role', name: r.name, color: r.color, tag: 'role' });
      if (matches.length >= 10) break;
    }
  }
  for (const m of serverMembers) {
    const d = m.displayName || m.username;
    const u = m.username;
    if ((d && d.toLowerCase().includes(q)) || (u && u.toLowerCase().includes(q))) {
      matches.push({ type: 'member', name: d, username: u, avatar: m.avatar, color: m.color, isBot: m.isBot });
      if (matches.length >= 15) break;
    }
  }

  mentionMatches = matches;
  if (!matches.length) {
    hideMentionAutocomplete();
    return;
  }
  mentionIdx = Math.min(mentionIdx, matches.length - 1);
  if (mentionIdx < 0) mentionIdx = 0;
  renderMentionAutocomplete();
}

function renderMentionAutocomplete() {
  const box = $('mention-autocomplete');
  if (!box) return;
  box.hidden = false;
  box.innerHTML = '';
  mentionMatches.forEach((item, idx) => {
    const div = document.createElement('div');
    div.className = 'mention-item' + (idx === mentionIdx ? ' active' : '');
    let av = '';
    if (item.type === 'member') {
      av = item.avatar
        ? `<img class="m-av" src="${esc(item.avatar)}" alt="" />`
        : `<span class="m-av fb">${esc((item.name || 'M')[0].toUpperCase())}</span>`;
    } else if (item.type === 'role') {
      av = `<span class="m-av fb" style="color:${esc(item.color || '#58a6ff')}">🛡</span>`;
    } else {
      av = `<span class="m-av fb">📢</span>`;
    }
    const colorStyle = item.color ? ` style="color:${esc(item.color)}"` : '';
    const userHint = item.username && item.username !== item.name ? ` (@${esc(item.username)})` : '';
    div.innerHTML = `${av}<span class="m-name"${colorStyle}>@${esc(item.name)}</span><span class="m-tag">${esc(item.tag || userHint)}</span>`;
    div.addEventListener('click', () => {
      insertMention(item.name);
    });
    box.appendChild(div);
  });
}

function saveQueue() {
  try { localStorage.setItem('ms_beta_queue', JSON.stringify(offlineQueue)); } catch {}
}

async function flushQueue() {
  if (!offlineQueue.length || !SITE || !serverId || !channelId) return;
  const pending = [...offlineQueue]; offlineQueue = []; saveQueue();
  for (const p of pending) {
    if (p.guild !== serverId || p.channel !== channelId) { offlineQueue.push(p); continue; }
    try {
      await fetch(msgUrl().split('?')[0], { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: p.content, reply_to: p.reply_to }) });
    } catch { offlineQueue.push(p); }
  }
  saveQueue();
  if (offlineQueue.length) showErr(`Offline: ${offlineQueue.length} message(s) queued — will retry.`);
}

let streamRetry = 0;
let streamRetryTimer = null;
let channelSwitchSeq = 0;

function deleteMessageFromDom(mid) {
  if (!mid) return;
  byMid.delete(mid);
  const el = document.querySelector(`.msg[data-mid="${CSS.escape(mid)}"]`);
  if (el) el.remove();
}

function updateMessageInDom(m) {
  if (!m || !m.message_id) return;
  const existing = byMid.get(m.message_id);
  if (existing) {
    existing.content = m.content;
    byMid.set(m.message_id, existing);
  }
  const el = document.querySelector(`.msg[data-mid="${CSS.escape(m.message_id)}"]`);
  if (el) {
    const textEl = el.querySelector('.text');
    if (textEl) textEl.innerHTML = md(m.content) + ' <span class="edited-tag">(edited)</span>';
    clearTr(el);
  }
}

function openStream() {
  if (!serverId || !channelId) return;
  closeStream();
  if (streamRetryTimer) { clearTimeout(streamRetryTimer); streamRetryTimer = null; }
  try {
    const streamUrl = `${SITE}/api/beta/stream?guild=${encodeURIComponent(serverId)}&channel=${encodeURIComponent(channelId)}`;
    evt = new EventSource(streamUrl, { withCredentials: true });
    evt.onopen = () => {
      streamRetry = 0;
      showErr(null);

      if (pollId) { clearInterval(pollId); pollId = null; }

      if (maxSeenMid && maxSeenMid !== '0') {
        fetch(msgUrl(maxSeenMid), { credentials: 'include' })
          .then(r => r.ok ? r.json() : [])
          .then(appendMessages)
          .catch(() => {});
      }
    };
    evt.onmessage = ev => {
      try {
        const data = JSON.parse(ev.data);


        if (data && data.type === 'edit') { updateMessageInDom(data); return; }
        if (data && data.type === 'delete') { deleteMessageFromDom(data.message_id); return; }
        appendMessages([data]);
      } catch {}
    };
    evt.onerror = () => {

      try { evt?.close(); } catch {}
      evt = null;
      startPoll(5000);
      if (!streamRetryTimer && serverId && channelId) {
        const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(streamRetry, 5)));
        streamRetry += 1;
        streamRetryTimer = setTimeout(() => {
          streamRetryTimer = null;
          if (serverId && channelId) openStream();
        }, delay);
      }
    };
  } catch {
    startPoll(5000);
  }
}

function closeStream() {
  if (streamRetryTimer) { clearTimeout(streamRetryTimer); streamRetryTimer = null; }
  try { evt?.close(); } catch {}
  evt = null;
  if (pollId) { clearInterval(pollId); pollId = null; }
}

function startPoll(everyMs = 5000) {
  if (pollId) return;
  const pollFn = async () => {
    try {
      const res = await fetch(msgUrl(maxSeenMid && maxSeenMid !== '0' ? maxSeenMid : 0), { credentials: 'include' });
      if (res.ok) {
        showErr(null);
        appendMessages(await res.json());
      }
    } catch {}
  };
  pollId = setInterval(pollFn, everyMs);
  if (pollId.unref) pollId.unref();
}

export function initChat() {
  try {
    me = document.querySelector('#drop-name')?.textContent || '';
    myAvatar = document.querySelector('#user-btn img')?.src || '';
  } catch {}
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      unread = 0;
      document.title = 'MoonStomper Chat (Beta)';

      if (!evt && serverId && channelId) {
        openStream();
      } else if (serverId && channelId && maxSeenMid && maxSeenMid !== '0') {
        fetch(msgUrl(maxSeenMid), { credentials: 'include' })
          .then(r => r.ok ? r.json() : [])
          .then(appendMessages)
          .catch(() => {});
      }

      if (serverId && channelId && maxSeenMid !== '0') scheduleMarkRead();
    } else {

      if (pollId) {
        clearInterval(pollId);
        pollId = null;
        startPoll(45000);
      }
    }
  });
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission?.(); } catch {}
  $('messages').addEventListener('click', ev => {
    const d = ev.target.closest('[data-del]');
    if (d && d.dataset.del) {
      ev.stopPropagation();
      deleteOwnMessage(d.dataset.del);
      return;
    }
    const ed = ev.target.closest('[data-edit]');
    if (ed && ed.dataset.edit) {
      ev.stopPropagation();
      startInlineEdit(ed.closest('.msg'), ed.dataset.edit);
      return;
    }
    const t = ev.target.closest('[data-translate]');
    if (t) {
      ev.stopPropagation();
      toggleTr(t.closest('.msg'));
      return;
    }
    const r = ev.target.closest('[data-reply]');
    if (r && r.dataset.reply) {
      replyTo = r.dataset.reply;
      replyToUser = r.dataset.user || '';
      replyToSnippet = r.dataset.snippet || '';
      renderReplyBar();
      $('send-input').focus();
      return;
    }
    const j = ev.target.closest('[data-jump]');
    if (j && j.dataset.jump) {
      const mid = j.dataset.jump;
      const el = document.querySelector(`#messages .msg[data-mid="${mid}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('flash-target');
        void el.offsetWidth;
        el.classList.add('flash-target');
        setTimeout(() => el.classList.remove('flash-target'), 1600);
      }
      return;
    }
    const who = ev.target.closest('[data-mention]');
    if (who && who.dataset.mention) {
      insertMention(who.dataset.mention);
      return;
    }
  });
  $('reply-cancel')?.addEventListener('click', () => { replyTo = null; renderReplyBar(); });
  document.getElementById('chat-notif-btn')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (document.getElementById('chat-notif-menu')) closeNotifMenu();
    else openNotifMenu();
  });
  document.addEventListener('click', closeNotifMenu);
  $('btn-more')?.addEventListener('click', loadMore);
  // Discord parity: only the message list scrolls; pill appears when away
  // from the latest messages and jumps back in one tap.
  const msgBox = $('messages');
  let pillAway = false;
  msgBox?.addEventListener('scroll', () => {
    const away = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight > 300;
    if (away !== pillAway) { pillAway = away; if (!away) belowCount = 0; paintJumpPill(away); }
    else if (away && belowCount > 0) paintJumpPill(true);
  }, { passive: true });
  $('jump-latest')?.addEventListener('click', () => {
    if (!msgBox) return;
    msgBox.scrollTo({ top: msgBox.scrollHeight, behavior: 'smooth' });
    belowCount = 0;
    pillAway = false;
    paintJumpPill(false);
  });
  $('chat-search-toggle')?.addEventListener('click', () => {
    const pane = $('chat-pane');
    const open = pane?.classList.toggle('tools-open') ?? false;
    $('chat-search-toggle')?.setAttribute('aria-expanded', String(open));
    if (open) $('chat-search')?.focus();
  });
  window.addEventListener('ms-tr-prefs', () => { refreshTrButtons(); syncTrBar(); });
  initTrBar();
  $('chat-search')?.addEventListener('input', ev => {
    const q = ev.target.value.toLowerCase();
    document.querySelectorAll('#messages .msg').forEach(el => {
      el.style.display = !q || el.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });
  const inputEl = $('send-input');

  const autogrow = () => {
    if (!inputEl) return;
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 132) + 'px';
  };
  inputEl?.addEventListener('input', () => {
    autogrow();
    checkMentionAutocomplete();
    if (channelId && inputEl) {
      const v = inputEl.value;
      if (v) sessionStorage.setItem('ms_beta_draft_' + channelId, v);
      else sessionStorage.removeItem('ms_beta_draft_' + channelId);
    }
  });
  inputEl?.addEventListener('keydown', ev => {
    const box = $('mention-autocomplete');
    if (!box || box.hidden || !mentionMatches.length) {


      if (ev.key === 'Enter' && !ev.shiftKey && window.matchMedia('(pointer: fine)').matches) {
        ev.preventDefault();
        $('send-form')?.requestSubmit();
      }
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      mentionIdx = (mentionIdx + 1) % mentionMatches.length;
      renderMentionAutocomplete();
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      mentionIdx = (mentionIdx - 1 + mentionMatches.length) % mentionMatches.length;
      renderMentionAutocomplete();
      return;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      if (mentionMatches[mentionIdx]) {
        ev.preventDefault();
        insertMention(mentionMatches[mentionIdx].name);
        return;
      }
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      hideMentionAutocomplete();
      return;
    }
  });
  document.addEventListener('click', ev => {
    if (!ev.target.closest('#mention-autocomplete') && !ev.target.closest('#send-input')) {
      hideMentionAutocomplete();
    }
  });
  $('send-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const input = $('send-input');
    let content = input.value.trim();
    if (!content || !serverId || !channelId) return;


    if (getPrefs().outTo) {
      try { content = (await translateOutgoing(content)) || content; } catch {}
    }
    input.value = '';
    input.style.height = 'auto';
    sessionStorage.removeItem('ms_beta_draft_' + channelId);
    tickHaptic();
    const payload = { guild: serverId, channel: channelId, content, reply_to: replyTo };
    replyTo = null; renderReplyBar();



    const pendingId = 'pending-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const pendingRow = {
      id: 0, guild_id: serverId, channel_id: channelId, message_id: null,
      author_id: myId(), username: me || getMe(), avatar: myAvatar || null, color: myColor,
      content, reply_to: payload.reply_to, created_at: Date.now(), pending: pendingId,
    };
    appendMessages([pendingRow]);
    { const box = $('messages'); if (box) { box.scrollTop = box.scrollHeight; belowCount = 0; paintJumpPill(false); } }
    const dropPending = () => {
      byMid.delete(pendingId);
      document.querySelector(`.msg[data-pending="${CSS.escape(pendingId)}"]`)?.remove();
    };

    const restoreDraft = () => {
      const inputEl = $('send-input');
      if (inputEl && !inputEl.value) {
        inputEl.value = content;
        inputEl.style.height = 'auto';
        inputEl.style.height = Math.min(inputEl.scrollHeight, 132) + 'px';
      }
    };
    try {
      const res = await fetch(msgUrl().split('?')[0], {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: payload.content, reply_to: payload.reply_to })
      });
      if (res.status === 401) { dropPending(); restoreDraft(); showErr('Login on the Main Website tab first, then chat here.'); offlineQueue.push(payload); saveQueue(); return; }
      if (res.status === 429) { dropPending(); restoreDraft(); showErr('Slow down — rate limited.'); return; }
      if (res.status === 403) { dropPending(); restoreDraft(); const j = await res.json().catch(() => ({})); showErr(j.error || 'Cannot send here.'); return; }
      if (!res.ok) throw new Error('send ' + res.status);
      showErr(offlineQueue.length ? `Offline queue: ${offlineQueue.length} left` : null);
      const m = await res.json();
      dropPending();
      if (m && m.message_id) appendMessages([m]);
    } catch { dropPending(); restoreDraft(); offlineQueue.push(payload); saveQueue(); showErr('Send failed — queued offline, will retry.'); }
  });
  window.__moonstomperSelectChannel = (id) => switchChannel(id);
  window.__moonstomperSwitchServer = (id) => selectServer(id);


  window.__moonstomperMarkChannelRead = (channelIdHint, midHint) => {
    if (channelIdHint && channelIdHint !== channelId) return;
    if (!serverId || !channelId) return;
    scheduleMarkRead(midHint);
  };
  window.addEventListener('focus', () => {
    if (serverId && channelId && maxSeenMid !== '0') scheduleMarkRead();
  });


  try {
    subscribeNotifications((n) => {
      if (!n || !n.channelId || n.channelId === channelId) return;
      const gid = (n.guild && typeof n.guild === 'object') ? n.guild.id : n.guild;
      if (gid && gid !== serverId) return;
      const idx = channels.findIndex(x => x.id === n.channelId);
      if (idx < 0) return;
      if (n.messageId) channels[idx].lastMessageId = snowMax(channels[idx].lastMessageId, n.messageId);
      const li = document.querySelectorAll('#channel-list li')[idx];
      if (li) paintChannelUnread(li, channels[idx]);
    });
  } catch {}
  loadServers();
  window.addEventListener('message', (e) => {
    const f = $('dm-frame');
    if (f && e.source === f.contentWindow && e.data?.type === 'ms-dm-unread') {
      dmUnreadCount = Number(e.data.unread) || 0;
      paintDmBadge();
    }
  });
  window.addEventListener('beforeunload', closeStream);
  window.addEventListener('online', flushQueue);
  setInterval(flushQueue, 15000);
}

export function getMe() { return me || document.querySelector('#drop-name')?.textContent || 'Member'; }

export async function navigateToChannel(targetGuildId, targetChannelId) {
  if (targetGuildId && targetGuildId !== serverId) {
    await selectServer(targetGuildId);
  }
  if (targetChannelId && targetChannelId !== channelId) {
    switchChannel(targetChannelId);
  }
}
