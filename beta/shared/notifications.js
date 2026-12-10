export const DEFAULT_NOTIFICATION_SETTINGS = {
  masterEnabled: true,
  inAppEnabled: true,
  desktopNativeEnabled: true,
  mobilePushEnabled: true,
  soundEnabled: true,
  soundVolume: 0.8,
  badgeEnabled: true,
  historyEnabled: true,
  previewEnabled: true,
  autoDismiss: true,
  durationSeconds: 5,
  maxVisible: 5,
  position: 'bottom-right',
  appearance: {
    compact: false,
    showAvatar: true,
    showTimestamp: true,
    theme: 'dark',
    transparency: 0.92,
    animations: true
  },
  voiceOverlay: {
    enabled: true,
    inAppEnabled: true,
    systemPiPEnabled: true,
    onlyWhenConnected: true,
    showChannel: true,
    showServer: true,
    showAvatars: true,
    showMicStatus: true,
    showDeafenStatus: true,
    showSpeaking: true,
    showQuality: true,
    showCount: true,
    autoCollapse: true,
    rememberPosition: true,
    edgeSnapping: true,
    opacity: 0.95,
    size: 'medium',
    position: { x: null, y: null }
  },
  smartRules: {
    dnd: false,
    quietHours: { enabled: false, start: '22:00', end: '08:00' },
    muteActiveChannel: true,

    suppressWhenDiscordActive: true,
    deduplicateSeconds: 10,
    rateLimitMaxPerMin: 20
  },
  categories: {
    dm: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    mention: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    message: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    reply: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    reaction: { enabled: true, sound: false, native: false, inApp: true, level: 'all' },
    vc_call: { enabled: true, sound: true, native: true, inApp: true, level: 'urgent' },
    vc_activity: { enabled: true, sound: false, native: false, inApp: true, level: 'important' },
    announcement: { enabled: true, sound: true, native: true, inApp: true, level: 'all' },
    system: { enabled: true, sound: true, native: true, inApp: true, level: 'important' },
    friend_request: { enabled: true, sound: true, native: true, inApp: true, level: 'all' }
  }
};

let settings = { ...DEFAULT_NOTIFICATION_SETTINGS };
let siteUrl = '';
let activeChannelId = '';
let activeGuildId = '';
let audioCtx = null;
let serverUnread = 0;
let localUnread = 0;
const historyList = [];
const seenIds = new Set();
const presentedIds = new Set();


function markPresented(id) {
  if (!id || presentedIds.has(id)) return false;
  presentedIds.add(id);
  if (presentedIds.size > 200) {
    const it = presentedIds.values();
    for (let i = 0; i < 80; i++) {
      const v = it.next().value;
      if (v !== undefined) presentedIds.delete(v);
    }
  }
  return true;
}
const dedupeMap = new Map();
const rateLimitTimestamps = [];
const listeners = new Set();
let streamSource = null;
let streamStarted = false;
let streamRetry = 0;
let nativeWired = false;

function totalUnread() {
  return serverUnread + localUnread;
}

export function setSite(url) {
  siteUrl = url;
}

export function setActiveContext({ guildId = '', channelId = '' } = {}) {
  activeGuildId = guildId;
  activeChannelId = channelId;
}




function mergeDeep(target, source) {
  if (!source || typeof source !== 'object') return target;
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      if (!target[key] || typeof target[key] !== 'object') target[key] = {};
      mergeDeep(target[key], source[key]);
    } else if (source[key] !== undefined) {
      target[key] = source[key];
    }
  }
  return target;
}




function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

let lastInAppSoundAt = 0;
const IN_APP_SOUND_MIN_GAP_MS = 8000;

export function playNotificationSound(soundType = 'mention') {
  if (!settings.masterEnabled || !settings.soundEnabled) return;



  const nowMs = Date.now();
  if (soundType !== 'vc_call' && nowMs - lastInAppSoundAt < IN_APP_SOUND_MIN_GAP_MS) return;
  lastInAppSoundAt = nowMs;
  const vol = Math.max(0, Math.min(1, settings.soundVolume ?? 0.8));
  if (vol <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(vol * 0.45, now);
  masterGain.connect(ctx.destination);

  function tone(freq, start, dur, type = 'sine') {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + start);
    g.gain.setValueAtTime(0.001, now + start);
    g.gain.exponentialRampToValueAtTime(1, now + start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(now + start);
    osc.stop(now + start + dur + 0.05);
  }

  switch (soundType) {
    case 'mention':

      tone(783.99, 0, 0.15, 'sine');
      tone(1046.50, 0.08, 0.28, 'sine');
      break;
    case 'message':

      tone(523.25, 0, 0.09, 'sine');
      tone(659.25, 0.04, 0.12, 'sine');
      break;
    case 'vc_join':

      tone(523.25, 0, 0.12, 'triangle');
      tone(659.25, 0.08, 0.12, 'triangle');
      tone(783.99, 0.16, 0.25, 'triangle');
      break;
    case 'vc_leave':

      tone(783.99, 0, 0.12, 'triangle');
      tone(622.25, 0.08, 0.12, 'triangle');
      tone(523.25, 0.16, 0.25, 'triangle');
      break;
    case 'vc_call':

      tone(880, 0, 0.15, 'sine');
      tone(987.77, 0.12, 0.15, 'sine');
      tone(880, 0.24, 0.25, 'sine');
      break;
    case 'mute':

      tone(280, 0, 0.05, 'triangle');
      break;
    case 'unmute':

      tone(560, 0, 0.05, 'triangle');
      break;
    default:
      tone(600, 0, 0.12, 'sine');
  }
}




function shouldNotify(notif) {
  if (!settings.masterEnabled) return { allowed: false, reason: 'master_disabled' };


  if (settings.smartRules?.dnd && notif.priority !== 'urgent') {
    return { allowed: false, reason: 'dnd_active' };
  }


  if (settings.smartRules?.quietHours?.enabled && notif.priority !== 'urgent') {
    try {
      const now = new Date();
      const curMinutes = now.getHours() * 60 + now.getMinutes();
      const [sh, sm] = (settings.smartRules.quietHours.start || '22:00').split(':').map(Number);
      const [eh, em] = (settings.smartRules.quietHours.end || '08:00').split(':').map(Number);
      const startMin = sh * 60 + sm;
      const endMin = eh * 60 + em;
      let inQuiet = false;
      if (startMin <= endMin) {
        inQuiet = curMinutes >= startMin && curMinutes < endMin;
      } else {
        inQuiet = curMinutes >= startMin || curMinutes < endMin;
      }
      if (inQuiet) return { allowed: false, reason: 'quiet_hours' };
    } catch {}
  }


  const catKey = notif.subType || notif.category;
  const catCfg = settings.categories?.[catKey] || settings.categories?.[notif.category];
  if (catCfg && catCfg.enabled === false) {
    return { allowed: false, reason: 'category_disabled' };
  }



  if (catCfg && catCfg.inApp === false) {
    return { allowed: true, suppressToast: true, reason: 'category_inapp_off' };
  }


  if (settings.smartRules?.muteActiveChannel && notif.channel?.id && notif.channel.id === activeChannelId) {
    if (notif.subType !== 'mention' && notif.priority !== 'urgent') {
      return { allowed: false, suppressToast: true, reason: 'active_channel' };
    }
  }


  const dedupeWindowMs = (settings.smartRules?.deduplicateSeconds ?? 10) * 1000;
  const hashKey = `${notif.category}:${notif.channel?.id || ''}:${notif.sender?.username || ''}:${notif.title}:${notif.message}`;
  const nowMs = Date.now();
  if (dedupeMap.has(hashKey)) {
    const prevTs = dedupeMap.get(hashKey);
    if (nowMs - prevTs < dedupeWindowMs) {
      return { allowed: false, reason: 'duplicate' };
    }
  }
  dedupeMap.set(hashKey, nowMs);

  if (dedupeMap.size > 200) {
    for (const [k, v] of dedupeMap.entries()) {
      if (nowMs - v > 60000) dedupeMap.delete(k);
    }
  }


  const maxPerMin = settings.smartRules?.rateLimitMaxPerMin ?? 20;
  const oneMinAgo = nowMs - 60000;
  while (rateLimitTimestamps.length > 0 && rateLimitTimestamps[0] < oneMinAgo) {
    rateLimitTimestamps.shift();
  }
  if (rateLimitTimestamps.length >= maxPerMin && notif.priority !== 'urgent') {
    return { allowed: false, reason: 'rate_limited' };
  }
  rateLimitTimestamps.push(nowMs);

  return { allowed: true };
}




function getStackContainer() {
  let stack = document.getElementById('notif-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'notif-stack';
    stack.className = 'notif-stack';
    stack.setAttribute('data-position', settings.position || 'bottom-right');
    stack.setAttribute('role', 'region');
    stack.setAttribute('aria-label', 'Notifications');
    document.body.appendChild(stack);
  }
  return stack;
}

function updateStackPosition() {
  const stack = document.getElementById('notif-stack');
  if (stack) {
    stack.setAttribute('data-position', settings.position || 'bottom-right');
  }
}




function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}




function showInAppCard(notif) {
  if (!settings.inAppEnabled) return;
  const stack = getStackContainer();
  const maxCards = Math.max(1, settings.maxVisible ?? 5);


  while (stack.children.length >= maxCards) {
    const oldest = stack.children[0];
    oldest.remove();
  }

  const card = document.createElement('div');
  card.className = `notif-card ${settings.appearance?.compact ? 'compact' : ''}`;
  card.setAttribute('data-id', notif.id);
  card.setAttribute('data-category', notif.category);
  card.setAttribute('data-priority', notif.priority || 'normal');
  card.setAttribute('role', 'alert');

  const senderName = notif.sender?.username || 'Member';
  const initial = (senderName[0] || 'M').toUpperCase();
  const avatarSrc = notif.sender?.avatar;
  const avatarHtml = settings.appearance?.showAvatar !== false
    ? (avatarSrc
        ? `<img class="notif-avatar" src="${esc(avatarSrc)}" alt="" onerror="this.outerHTML='<div class=\\'notif-avatar\\'>${initial}</div>'" />`
        : `<div class="notif-avatar">${initial}</div>`)
    : '';

  const timeStr = settings.appearance?.showTimestamp !== false
    ? new Date(notif.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';


  let displayMessage = notif.message;
  if (shouldMask(notif)) {
    displayMessage = 'New message received.';
  }


  const sourceLabel = notif.channel?.name ? `#${notif.channel.name}` : (notif.guild?.name || '');


  let actionsHtml = '';
  if (Array.isArray(notif.actions) && notif.actions.length > 0) {
    actionsHtml = '<div class="notif-actions">';
    for (const act of notif.actions) {
      actionsHtml += `<button type="button" class="notif-btn ${esc(act.style || 'secondary')}" data-action="${esc(act.action)}">${esc(act.label)}</button>`;
    }
    actionsHtml += '</div>';
  }

  card.innerHTML = `
    <div class="notif-header">
      <div class="notif-meta-left">
        ${avatarHtml}
        <div class="notif-title-wrap">
          <div class="notif-title">${esc(notif.title || senderName)}</div>
          ${sourceLabel ? `<div class="notif-source">${esc(sourceLabel)}</div>` : ''}
        </div>
      </div>
      <div class="notif-meta-right">
        ${timeStr ? `<span class="notif-time">${esc(timeStr)}</span>` : ''}
        <button class="notif-dismiss-btn" title="Dismiss" aria-label="Dismiss">&times;</button>
      </div>
    </div>
    <div class="notif-body">${esc(displayMessage)}</div>
    ${actionsHtml}
    ${settings.autoDismiss !== false ? '<div class="notif-progress"></div>' : ''}
  `;


  stack.appendChild(card);


  let timer = null;
  let remainingMs = (notif.timeoutMs || (settings.durationSeconds ?? 5) * 1000);
  let startTime = Date.now();

  function dismiss() {
    if (timer) clearTimeout(timer);
    card.classList.add('dismissing');
    card.addEventListener('animationend', () => card.remove(), { once: true });
    setTimeout(() => card.remove(), 300);
  }

  function startTimer() {
    if (settings.autoDismiss === false || notif.priority === 'urgent') return;
    const prog = card.querySelector('.notif-progress');
    if (prog) {
      prog.style.animationDuration = `${remainingMs}ms`;
    }
    startTime = Date.now();
    timer = setTimeout(dismiss, remainingMs);
  }

  function pauseTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      remainingMs -= (Date.now() - startTime);
      const prog = card.querySelector('.notif-progress');
      if (prog) prog.style.animationPlayState = 'paused';
    }
  }

  function resumeTimer() {
    if (remainingMs > 0) {
      const prog = card.querySelector('.notif-progress');
      if (prog) prog.style.animationPlayState = 'running';
      startTimer();
    } else {
      dismiss();
    }
  }

  card.addEventListener('mouseenter', pauseTimer);
  card.addEventListener('mouseleave', resumeTimer);


  let startX = 0;
  let currentX = 0;
  let isSwiping = false;

  card.addEventListener('touchstart', (e) => {
    startX = e.touches[0].clientX;
    isSwiping = true;
    pauseTimer();
  }, { passive: true });

  card.addEventListener('touchmove', (e) => {
    if (!isSwiping) return;
    currentX = e.touches[0].clientX;
    const diffX = currentX - startX;
    if (Math.abs(diffX) > 10) {
      card.style.transform = `translateX(${diffX}px)`;
      card.style.opacity = `${Math.max(0.2, 1 - Math.abs(diffX) / 220)}`;
    }
  }, { passive: true });

  card.addEventListener('touchend', () => {
    if (!isSwiping) return;
    isSwiping = false;
    const diffX = currentX - startX;
    if (Math.abs(diffX) > 80) {

      dismiss();
    } else {

      card.style.transform = '';
      card.style.opacity = '';
      resumeTimer();
    }
  });


  card.querySelector('.notif-dismiss-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    dismiss();
  });

  card.querySelectorAll('.notif-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const actionName = btn.dataset.action;
      handleNotificationAction(actionName, notif);
      dismiss();
    });
  });

  card.addEventListener('click', () => {
    handleDeepLink(notif.deepLink);
    dismiss();
  });

  startTimer();
}




function handleNotificationAction(actionName, notif) {
  if (actionName === 'join_vc') {

    window.__moonstomperSwitchView?.('voice');
    window.__moonstomperJoinVoice?.();
  } else if (actionName === 'view') {
    handleDeepLink(notif.deepLink);
  } else if (actionName === 'dismiss') {

  }
}

export function handleDeepLink(deepLink) {
  if (!deepLink) return;
  if (deepLink.view) {
    // Web shell only has chat/voice/main (setView blanks on unknown views).
    // App DM/call deep links (view 'messages') land on main; the DM surface
    // itself lives in the Flutter app.
    const view = deepLink.view === 'messages' ? 'main' : deepLink.view;
    window.__moonstomperSwitchView?.(view);
  }
  if (deepLink.channelId && window.__moonstomperSelectChannel) {
    window.__moonstomperSelectChannel(deepLink.channelId);
  }
  if (deepLink.messageId) {

    setTimeout(() => {
      try {
        const el = document.querySelector(`#messages .msg[data-mid="${deepLink.messageId}"]`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('flash-target');
          setTimeout(() => el.classList.remove('flash-target'), 1600);
        }
      } catch {}
    }, 500);
  }
}




function dispatchNativeNotification(notif) {
  if (!settings.desktopNativeEnabled && !settings.mobilePushEnabled) return;

  const title = notif.title || notif.sender?.username || 'MoonStomper';
  let body = notif.message;
  if (shouldMask(notif)) {
    body = 'New message received.';
  }


  if (window.Capacitor?.Plugins?.LocalNotifications?.schedule) {
    try {
      const id = stableNotifId(notif.id);
      window.Capacitor.Plugins.LocalNotifications.schedule({
        notifications: [{
          title,
          body,
          id,
          channelId: 'messages',
          smallIcon: 'ic_stat_moon',
          iconColor: '#fbbf24',
          extra: notif.deepLink || {}
        }]
      }).catch?.((err) => {
        console.warn('[Notifications] LocalNotifications schedule failed:', err);
      });
      window.Capacitor?.Plugins?.Haptics?.impact?.({ style: 'LIGHT' });
      return;
    } catch (err) {
      console.warn('[Notifications] LocalNotifications error:', err);
    }
  }


  if (window.chrome?.webview?.postMessage) {
    try {
      window.chrome.webview.postMessage(JSON.stringify({
        cmd: 'notify',
        title,
        message: body,
        category: notif.category,
        deepLink: notif.deepLink || null,
        notifId: notif.id || null
      }));
      return;
    } catch {}
  }


  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, {
        body,
        icon: notif.sender?.avatar || '/favicon.ico',
        tag: notif.id,
        silent: !settings.soundEnabled
      });
      n.onclick = () => {
        window.focus();
        handleDeepLink(notif.deepLink);
        n.close();
      };
    } catch {}
  }
}





function shouldMask(notif) {
  if (settings.previewEnabled !== false) return false;
  const c = notif.category;
  return c === 'messaging' || c === 'mention' || c === 'reply' || c === 'dm';
}





function stableNotifId(str) {
  let h = 5381;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) ^ s.charCodeAt(i)) >>> 0;
  return (h % 1000000000) || 1;
}




function mapServerRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    category: r.category || 'messaging',
    subType: r.subType || r.category || 'message',
    title: r.title || '',
    message: r.message || '',
    sender: r.sender || null,
    guild: r.guild || null,
    channel: r.channel || null,
    priority: r.priority || 'normal',
    actions: Array.isArray(r.actions) ? r.actions : [],
    deepLink: r.deepLink || null,
    timestamp: Number(r.timestamp || r.createdAt || Date.now()),
    isRead: !!r.isRead,
    delivery: r.delivery || { alert: true },
    messageId: r.messageId || null,
    channelId: r.channelId || (r.channel && r.channel.id) || null
  };
}

function recordHistory(notif) {
  if (!notif || settings.historyEnabled === false) return;
  if (seenIds.has(notif.id)) return;
  seenIds.add(notif.id);
  historyList.unshift(notif);
  while (historyList.length > 100) {
    const drop = historyList.pop();
    if (drop) seenIds.delete(drop.id);
  }
}

function mergeHistory(items) {
  for (const r of items || []) {
    const notif = mapServerRow(r);
    if (!notif || !notif.id) continue;
    const idx = historyList.findIndex((h) => h.id === notif.id);
    if (idx >= 0) historyList[idx] = notif;
    else { historyList.push(notif); seenIds.add(notif.id); }
  }
  historyList.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  while (historyList.length > 100) {
    const drop = historyList.pop();
    if (drop) seenIds.delete(drop.id);
  }
}





function isViewingChannel(notif) {
  if (!notif.channelId || notif.channelId !== activeChannelId) return false;
  if (document.hidden || !document.hasFocus()) return false;
  try {
    const m = document.getElementById('messages');
    if (!m || typeof m.getClientRects !== 'function' || m.getClientRects().length === 0) return false;
  } catch { return false; }
  return true;
}




function playSoundFor(notif) {
  if (!settings.masterEnabled || !settings.soundEnabled) return;
  const catKey = notif.subType || notif.category;
  const catCfg = settings.categories?.[catKey] || settings.categories?.[notif.category];
  if (catCfg && catCfg.sound === false) return;
  let soundName = 'mention';
  if (notif.category === 'voice' || notif.subType === 'vc_call') soundName = 'vc_call';
  else if (notif.subType === 'vc_join') soundName = 'vc_join';
  else if (notif.subType === 'vc_leave') soundName = 'vc_leave';
  else if (notif.subType === 'message' || notif.subType === 'dm') soundName = 'message';
  playNotificationSound(soundName);
}






function presentFromServer(raw) {
  const notif = mapServerRow(raw);
  if (!notif || !notif.id) return null;



  if (!markPresented(notif.id)) {
    updateBellBadge();
    return notif;
  }


  recordHistory(notif);


  if (notif.delivery && notif.delivery.alert === false) {
    updateBellBadge();
    return notif;
  }


  if (isViewingChannel(notif)) {
    try { window.__moonstomperMarkChannelRead?.(notif.channelId, notif.messageId); } catch {}
    updateBellBadge();
    return notif;
  }


  const rule = shouldNotify(notif);
  if (!rule.allowed) {
    updateBellBadge();
    return notif;
  }


  playSoundFor(notif);
  if (!rule.suppressToast) showInAppCard(notif);

  if (document.hidden || !document.hasFocus()) dispatchNativeNotification(notif);
  updateBellBadge();

  for (const fn of listeners) {
    try { fn(notif); } catch {}
  }
  return notif;
}




async function syncUnreadFromServer() {
  if (!siteUrl) return;
  try {
    const res = await fetch(siteUrl + '/api/notifications/unread', { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data.unread === 'number') serverUnread = data.unread;
    if (data && Array.isArray(data.notifications)) mergeHistory(data.notifications);
    updateBellBadge();
  } catch {}
}

async function fetchHistoryFromServer() {
  if (!siteUrl) return;
  try {
    const res = await fetch(siteUrl + '/api/notifications/history?limit=50', { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && Array.isArray(data.notifications)) mergeHistory(data.notifications);
    if (data && typeof data.unread === 'number') serverUnread = data.unread;
    updateBellBadge();
  } catch {}
}

async function postHistoryRead(body) {
  if (!siteUrl) return null;
  try {
    const res = await fetch(siteUrl + '/api/notifications/history/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data.unread === 'number') serverUnread = data.unread;
    updateBellBadge();
    return data;
  } catch { return null; }
}

async function clearHistoryOnServer() {
  if (!siteUrl) return;
  try {
    await fetch(siteUrl + '/api/notifications/history', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ all: true })
    });
    serverUnread = 0;
    updateBellBadge();
  } catch {}
}





function connectNotificationStream() {
  if (!siteUrl || streamStarted || typeof EventSource === 'undefined') return;
  streamStarted = true;
  let es;
  try {
    es = new EventSource(siteUrl + '/api/notifications/stream', { withCredentials: true });
  } catch {
    streamStarted = false;
    return;
  }
  streamSource = es;

  es.onopen = () => {
    streamRetry = 0;
    syncUnreadFromServer();
  };

  es.onmessage = (ev) => {
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }
    if (!data || typeof data !== 'object') return;
    if (data.type === 'state') {
      if (typeof data.unread === 'number') {
        serverUnread = data.unread;
        updateBellBadge();
      }
    } else if (data.type === 'notif') {
      presentFromServer(data.notification);
    } else if (data.type === 'ready') {
      syncUnreadFromServer();
    }
  };

  es.onerror = () => {
    try { es.close(); } catch {}
    streamSource = null;
    streamStarted = false;
    const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(streamRetry, 5)));
    streamRetry += 1;
    setTimeout(connectNotificationStream, delay);
  };
}








let pushTokenSynced = false;
let pushSyncInFlight = false;
let pushRetryTimer = 0;
let pushRetryAttempt = 0;
let pushPermWarned = false;
const PUSH_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000, 300000];

function schedulePushRetry() {
  if (pushTokenSynced || pushRetryTimer) return;
  const delay = PUSH_RETRY_DELAYS_MS[Math.min(pushRetryAttempt, PUSH_RETRY_DELAYS_MS.length - 1)];
  pushRetryAttempt += 1;
  pushRetryTimer = setTimeout(() => {
    pushRetryTimer = 0;
    ensurePushToken();
  }, delay);
}

function postTokenToServer(token) {
  if (!siteUrl) {
    schedulePushRetry();
    return Promise.resolve(false);
  }
  return fetch(siteUrl + '/api/notifications/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ token, platform: 'android' })
  }).then((res) => {
    if (res.ok) {
      pushTokenSynced = true;
      pushRetryAttempt = 0;
      console.log('[Notifications] push token registered');
      return true;
    }
    console.warn('[Notifications] push token POST failed:', res.status);
    schedulePushRetry();
    return false;
  }).catch((e) => {
    console.warn('[Notifications] push token POST error:', e && e.message);
    schedulePushRetry();
    return false;
  });
}

async function ensurePushToken() {
  const pn = window.Capacitor?.Plugins?.PushNotifications;
  if (!pn || pushTokenSynced || pushSyncInFlight) return;

  const cachedTok = (() => { try { return localStorage.getItem('moonstomper_fcm_token'); } catch { return null; } })();
  if (cachedTok && !pushTokenSynced) {
    postTokenToServer(cachedTok);
  }

  pushSyncInFlight = true;
  try {


    await pn.createChannel?.({ id: 'messages', name: 'Messages', importance: 'MAX', sound: 'default' }).catch?.(() => {});
    let perm = await pn.checkPermissions?.();
    if (perm?.receive !== 'granted') perm = await pn.requestPermissions?.();
    if (perm?.receive !== 'granted') {
      console.warn('[Notifications] notification permission denied — push disabled', perm);
      if (!pushPermWarned) {
        pushPermWarned = true;
        try {
          showInAppCard({
            id: 'push_perm_warn',
            category: 'messaging',
            subType: 'system',
            title: 'Notifications blocked',
            message: 'Android is blocking notifications for this app — enable them in system settings to get alerts when the app is closed.',
            timestamp: Date.now(),
            isRead: false
          });
        } catch {}
      }
      schedulePushRetry();
      return;
    }

    await pn.register?.();
  } catch (e) {
    console.warn('[Notifications] push registration failed:', e && e.message);
    schedulePushRetry();
  } finally {
    pushSyncInFlight = false;
  }
}





function wireNativeListeners() {
  if (nativeWired || typeof window === 'undefined') return;
  nativeWired = true;

  try {
    const ln = window.Capacitor?.Plugins?.LocalNotifications;
    if (ln) {

      ln.createChannel?.({
        id: 'messages',
        name: 'Messages',
        description: 'Chat and mentions notifications',
        importance: 5,
        visibility: 1,
        sound: 'default',
        vibration: true,
      })?.catch?.(() => {});
      ln.checkPermissions?.().then((perm) => {
        if (perm?.display !== 'granted') ln.requestPermissions?.().catch?.(() => {});
      })?.catch?.(() => {});
      ln.addListener?.('localNotificationActionPerformed', (ev) => {
        const extra = ev?.notification?.extra;
        if (extra && typeof extra === 'object' && Object.keys(extra).length) handleDeepLink(extra);
      })?.catch?.(() => {});
    }
  } catch {}

  try {
    const pn = window.Capacitor?.Plugins?.PushNotifications;
    if (!pn) {
      console.warn('[Notifications] PushNotifications plugin missing in this build');
      return;
    }




    pn.addListener?.('pushNotificationReceived', (ev) => {
      try {
        const data = ev?.notification?.data || {};
        const row = typeof data.payload === 'string' ? JSON.parse(data.payload) : null;
        if (row) presentFromServer(row);
      } catch {}
    })?.catch?.(() => {});



    pn.addListener?.('pushNotificationActionPerformed', (ev) => {
      try {
        const data = ev?.notification?.data || {};
        const row = typeof data.payload === 'string' ? JSON.parse(data.payload) : null;
        if (row?.id) markPresented(row.id);
        if (row?.deepLink) handleDeepLink(row.deepLink);
        else if (data.deepLink) handleDeepLink(JSON.parse(data.deepLink));
      } catch {}
    })?.catch?.(() => {});


    pn.addListener?.('registration', (ev) => {
      const tok = ev?.value || ev?.token;
      if (tok) {
        try { localStorage.setItem('moonstomper_fcm_token', tok); } catch {}
        postTokenToServer(tok);
      }
    })?.catch?.(() => {});

    pn.addListener?.('registrationError', (err) => {
      console.warn('[Notifications] push registration error:', err);
      schedulePushRetry();
    })?.catch?.(() => {});

    ensurePushToken();
  } catch {}
}






const GAP_ALERT_MAX_AGE_MS = 15 * 60 * 1000;
let hiddenAt = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const since = hiddenAt;
    hiddenAt = 0;


    ensurePushToken();
    if (!since || !siteUrl) return;
    (async () => {
      try {
        const res = await fetch(siteUrl + '/api/notifications/unread', { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json();
        if (data && typeof data.unread === 'number') serverUnread = data.unread;
        const floor = Date.now() - GAP_ALERT_MAX_AGE_MS;
        for (const r of data.notifications || []) {
          const row = mapServerRow(r);
          if (!row || !row.id) continue;
          if (row.timestamp < Math.max(since, floor)) continue;
          presentFromServer(row);
        }
        updateBellBadge();
      } catch {}
    })();
  });
}




export function notify(payload) {
  const notif = {
    id: payload.id || 'notif_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    category: payload.category || 'messaging',
    subType: payload.subType || payload.category || 'message',
    title: payload.title || '',
    message: payload.message || '',
    sender: payload.sender || null,
    guild: payload.guild || null,
    channel: payload.channel || null,
    priority: payload.priority || 'normal',
    actions: payload.actions || [],
    deepLink: payload.deepLink || null,
    timeoutMs: payload.timeoutMs || 0,
    timestamp: payload.timestamp || Date.now(),
    isRead: false
  };

  const rule = shouldNotify(notif);
  if (!rule.allowed) {
    return null;
  }


  playSoundFor(notif);


  if (!rule.suppressToast) {
    showInAppCard(notif);
  }



  const isNativeMobile = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.Plugins?.LocalNotifications);
  if (document.hidden || !document.hasFocus() || (isNativeMobile && !isViewingChannel(notif))) {
    dispatchNativeNotification(notif);
  }


  if (settings.historyEnabled !== false) {
    recordHistory(notif);
    localUnread++;
    updateBellBadge();
  }


  for (const fn of listeners) {
    try { fn(notif); } catch {}
  }

  return notif;
}




export function getSettings() {
  return JSON.parse(JSON.stringify(settings));
}

export async function updateSettings(newSettings) {
  settings = mergeDeep(settings, newSettings);
  updateStackPosition();
  try {
    localStorage.setItem('moonstomper_notif_settings', JSON.stringify(settings));
  } catch {}


  if (siteUrl) {
    try {
      await fetch(siteUrl + '/api/notifications/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ settings })
      });
    } catch {}
  }
  return settings;
}





export const CHANNEL_LEVEL_LABELS = {
  all: 'All messages',
  mentions: 'Only @mentions',
  none: 'Nothing',
  default: 'Use default'
};

export async function fetchChannelLevels({ guildId = '', channelId = '' } = {}) {
  const q = new URLSearchParams();
  if (guildId) q.set('guild', guildId);
  if (channelId) q.set('channel', channelId);
  try {
    const res = await fetch(siteUrl + '/api/notifications/levels?' + q.toString(), { credentials: 'include' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } catch (err) {
    console.warn('[Notifications] failed to load levels:', err.message || err);
    return { levels: [], effective: null };
  }
}

export async function setChannelNotifyLevel({ guildId, channelId, level }) {
  try {
    const res = await fetch(siteUrl + '/api/notifications/levels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ guildId, channelId, level })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'HTTP ' + res.status);
    return { ok: true, level: body.level ?? null };
  } catch (err) {
    console.warn('[Notifications] failed to set level:', err.message || err);
    return { ok: false, error: err.message || String(err) };
  }
}

export async function resetSettings() {
  settings = JSON.parse(JSON.stringify(DEFAULT_NOTIFICATION_SETTINGS));
  updateStackPosition();
  try {
    localStorage.removeItem('moonstomper_notif_settings');
  } catch {}
  if (siteUrl) {
    try {
      await fetch(siteUrl + '/api/notifications/settings/reset', {
        method: 'POST',
        credentials: 'include'
      });
    } catch {}
  }
  return settings;
}

export async function initNotificationService(options = {}) {



  if (options.site && siteUrl && options.site !== siteUrl) {
    try { streamSource?.close(); } catch {}
    streamSource = null;
    streamStarted = false;
    streamRetry = 0;
  }
  if (options.site) siteUrl = options.site;


  try {
    const cached = localStorage.getItem('moonstomper_notif_settings');
    if (cached) {
      settings = mergeDeep(settings, JSON.parse(cached));
    }
  } catch {}

  updateStackPosition();


  if (siteUrl) {
    try {
      const res = await fetch(siteUrl + '/api/notifications/settings', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        if (data && data.settings) {
          settings = mergeDeep(settings, data.settings);
          localStorage.setItem('moonstomper_notif_settings', JSON.stringify(settings));
          updateStackPosition();
        }
      }
    } catch {}
  }

  wireNotificationDrawer();


  if (siteUrl) {
    await syncUnreadFromServer();
    connectNotificationStream();
    wireNativeListeners();
    ensurePushToken();
  }
}




export async function requestNativePermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const perm = await Notification.requestPermission();
    return perm;
  } catch {
    return 'denied';
  }
}




function updateBellBadge() {
  const badge = document.getElementById('notif-badge');
  if (!badge) return;
  const total = totalUnread();
  if (total > 0 && settings.badgeEnabled !== false) {
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

export function openNotificationCenter() {
  const drawer = document.getElementById('notif-drawer-backdrop');
  if (!drawer) return;
  drawer.hidden = false;
  const activeTab = drawer.querySelector('.notif-tab.active')?.dataset.tab || 'all';


  historyList.forEach((n) => { n.isRead = true; });
  localUnread = 0;
  serverUnread = 0;
  updateBellBadge();
  renderHistoryItems(activeTab);
  postHistoryRead({ all: true });

  fetchHistoryFromServer().finally(() => renderHistoryItems(
    drawer.querySelector('.notif-tab.active')?.dataset.tab || activeTab
  ));
}

export function closeNotificationCenter() {
  const drawer = document.getElementById('notif-drawer-backdrop');
  if (drawer) drawer.hidden = true;
}

function wireNotificationDrawer() {
  let backdrop = document.getElementById('notif-drawer-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'notif-drawer-backdrop';
    backdrop.className = 'notif-drawer-backdrop';
    backdrop.hidden = true;
    backdrop.innerHTML = `
      <div class="notif-drawer" role="dialog" aria-label="Notification Center">
        <div class="notif-drawer-head">
          <h3>🔔 Notifications</h3>
          <div class="notif-drawer-actions">
            <button id="notif-mark-read" class="notif-action-icon" title="Mark all read">✓</button>
            <button id="notif-clear-all" class="notif-action-icon" title="Clear history">🗑</button>
            <button id="notif-drawer-close" class="notif-action-icon" title="Close">&times;</button>
          </div>
        </div>
        <div class="notif-drawer-tabs">
          <button class="notif-tab active" data-tab="all">All</button>
          <button class="notif-tab" data-tab="mention">Mentions</button>
          <button class="notif-tab" data-tab="voice">Voice</button>
          <button class="notif-tab" data-tab="system">System</button>
        </div>
        <div class="notif-drawer-list" id="notif-drawer-list"></div>
      </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.addEventListener('click', (e) => {
      if (e.target.id === 'notif-drawer-backdrop') closeNotificationCenter();
    });
    backdrop.querySelector('#notif-drawer-close')?.addEventListener('click', closeNotificationCenter);

    backdrop.querySelectorAll('.notif-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        backdrop.querySelectorAll('.notif-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        renderHistoryItems(tab.dataset.tab);
      });
    });

    backdrop.querySelector('#notif-mark-read')?.addEventListener('click', () => {
      historyList.forEach((n) => { n.isRead = true; });
      localUnread = 0;
      serverUnread = 0;
      updateBellBadge();
      postHistoryRead({ all: true });
      const activeTab = backdrop.querySelector('.notif-tab.active')?.dataset.tab || 'all';
      renderHistoryItems(activeTab);
    });

    backdrop.querySelector('#notif-clear-all')?.addEventListener('click', () => {
      historyList.length = 0;
      seenIds.clear();
      localUnread = 0;
      serverUnread = 0;
      updateBellBadge();
      clearHistoryOnServer();
      const activeTab = backdrop.querySelector('.notif-tab.active')?.dataset.tab || 'all';
      renderHistoryItems(activeTab);
    });
  }
}

function renderHistoryItems(filter = 'all') {
  const list = document.getElementById('notif-drawer-list');
  if (!list) return;

  const filtered = historyList.filter((n) => {
    if (filter === 'all') return true;
    if (filter === 'mention') return n.subType === 'mention';
    if (filter === 'voice') return n.category === 'voice' || n.subType === 'vc_call';
    if (filter === 'system') return n.category === 'system' || n.category === 'application';
    return true;
  });

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="notif-empty-state">
        <span>📭</span>
        <p>No notifications yet</p>
      </div>
    `;
    return;
  }

  list.innerHTML = filtered.map((n) => `
    <div class="notif-item ${n.isRead ? '' : 'unread'}" data-id="${esc(n.id)}">
      <div class="notif-item-top">
        <span class="notif-item-title">${esc(n.title || n.sender?.username || 'Notice')}</span>
        <span class="notif-item-time">${new Date(n.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      <div class="notif-item-msg">${esc(n.message)}</div>
    </div>
  `).join('');

  list.querySelectorAll('.notif-item').forEach((item) => {
    item.addEventListener('click', () => {
      const found = historyList.find((x) => x.id === item.dataset.id);
      if (found) {
        found.isRead = true;
        updateBellBadge();
        postHistoryRead({ id: found.id });
        handleDeepLink(found.deepLink);
        closeNotificationCenter();
        const activeTab = document.querySelector('#notif-drawer-backdrop .notif-tab.active')?.dataset.tab || 'all';
        renderHistoryItems(activeTab);
      }
    });
  });
}

export function subscribeNotifications(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}









window.MoonStomperHandleDeepLink = function (link) {
  if (!link || typeof link !== 'object') return;
  try {
    if (link.deepLink && typeof link.deepLink === 'object') handleDeepLink(link.deepLink);
    handleDeepLink({
      view: link.view || undefined,
      guildId: link.guildId || undefined,
      channelId: link.channelId || undefined,
      messageId: link.messageId || undefined
    });
  } catch {}
};

window.MoonStomperNavigateChannel = function (guildId, channelId, messageId) {
  try {
    handleDeepLink({ guildId: guildId || undefined, channelId: channelId || undefined, messageId: messageId || undefined });
  } catch {}
};

window.MoonStomperMarkPresented = function (id) {
  try { markPresented(id); } catch {}
};

window.MoonStomperHasPresented = function (id) {
  return !!(id && presentedIds.has(id));
};
