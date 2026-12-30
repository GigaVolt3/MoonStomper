// Live web notifications: one SSE connection to /api/notifications/stream,
// in-app banners, notification sound, browser Notification popups and unread
// badge sync. Replaces the beta shell notification stream on the website.

import { notificationTarget } from './notificationTargets.js';
import { loadNotificationSettings, forgetNotificationSettings } from './notificationSettings.js';

let source = null;
let currentUser = null;
let navigateFn = null;
let prefs = {
  masterEnabled: true,
  inAppEnabled: true,
  desktopNativeEnabled: true,
  soundEnabled: true,
  soundVolume: 0.7,
  durationSeconds: 8,
  position: 'top-right',
  compact: false,
  quietWhenActive: true,
};
let unreadCount = 0;
let reconnectTimer = null;
let initialized = false;

function clampDuration(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 8;
  return Math.max(3, Math.min(120, v));
}

async function loadPrefs() {
  try {
    const s = await loadNotificationSettings();
    if (!s) return;
    prefs.masterEnabled = s.masterEnabled !== false;
    prefs.inAppEnabled = s.inAppEnabled !== false;
    prefs.desktopNativeEnabled = s.desktopNativeEnabled !== false;
    prefs.soundEnabled = s.soundEnabled !== false;
    prefs.soundVolume = typeof s.soundVolume === 'number' ? s.soundVolume : 0.7;
    prefs.durationSeconds = clampDuration(s.durationSeconds || 8);
    prefs.position = ['top-right', 'top-left', 'bottom-right', 'bottom-left'].includes(s.position) ? s.position : 'top-right';
    prefs.compact = Boolean(s.appearance?.compact);
    prefs.quietWhenActive = s.smartRules?.muteActiveChannel !== false;
    updateBannersPosition();
  } catch {}
}

function bannerHost() {
  let host = document.getElementById('moon-notif-banners');
  if (!host) {
    host = document.createElement('div');
    host.id = 'moon-notif-banners';
    host.className = 'mn-banners mn-pos-top-right';
    host.setAttribute('role', 'region');
    host.setAttribute('aria-live', 'polite');
    host.setAttribute('aria-label', 'Notifications');
    document.body.appendChild(host);
  }
  return host;
}

function updateBannersPosition() {
  const host = document.getElementById('moon-notif-banners');
  if (!host) return;
  host.className = `mn-banners mn-pos-${prefs.position}${prefs.compact ? ' is-compact' : ''}`;
}

function updateUnreadBadge(count) {
  unreadCount = Math.max(0, Number(count) || 0);
  document.querySelectorAll('[data-unread-badge]').forEach((node) => {
    let badge = node.querySelector('.mn-unread-badge');
    if (!unreadCount) { if (badge) badge.remove(); return; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'mn-unread-badge';
      node.appendChild(badge);
    }
    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    badge.setAttribute('aria-label', `${unreadCount} unread notifications`);
  });
}

function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, prefs.soundVolume)) * 0.22;
    gain.connect(ctx.destination);
    [660, 880].forEach((freq, index) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, now + index * 0.12);
      env.gain.linearRampToValueAtTime(1, now + index * 0.12 + 0.02);
      env.gain.exponentialRampToValueAtTime(0.001, now + index * 0.12 + 0.22);
      osc.connect(env);
      env.connect(gain);
      osc.start(now + index * 0.12);
      osc.stop(now + index * 0.12 + 0.24);
    });
    setTimeout(() => { try { ctx.close(); } catch {} }, 700);
  } catch {}
}

async function markRead(id) {
  if (!id) return;
  try {
    await fetch('/api/notifications/history/read', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
  } catch {}
}

function openNotification(row) {
  if (!row) return;
  if (!row.isRead) {
    row.isRead = true;
    markRead(row.id);
  }
  const target = notificationTarget(row) || 'user-notifications';
  if (typeof navigateFn === 'function') navigateFn(target);
  else window.location.href = `/?page=${encodeURIComponent(target)}`;
}

function showBanner(row) {
  if (!prefs.inAppEnabled || !prefs.masterEnabled) return;
  const host = bannerHost();
  const card = document.createElement('div');
  card.className = 'mn-banner';
  card.setAttribute('role', 'alert');
  const title = String(row.title || 'Notification');
  const message = String(row.message || '');
  card.innerHTML = `
    <div class="mn-banner-main">
      <p class="mn-banner-title"></p>
      <p class="mn-banner-msg"></p>
    </div>
    <div class="mn-banner-actions">
      <button type="button" class="mn-banner-btn" data-mn-open>Open</button>
      <button type="button" class="mn-banner-btn" data-mn-close aria-label="Dismiss notification">&#215;</button>
    </div>`;
  card.querySelector('.mn-banner-title').textContent = title;
  card.querySelector('.mn-banner-msg').textContent = message;
  const remove = () => { clearTimeout(timer); card.remove(); };
  const timer = setTimeout(remove, prefs.durationSeconds >= 60 ? 60000 : prefs.durationSeconds * 1000);
  card.querySelector('[data-mn-close]').addEventListener('click', (event) => {
    event.stopPropagation();
    remove();
  });
  card.querySelector('[data-mn-open]').addEventListener('click', () => {
    remove();
    openNotification(row);
  });
  host.appendChild(card);
  while (host.children.length > 4) host.firstElementChild?.remove();
  return remove;
}

function maybeNativeNotification(row) {
  if (!prefs.desktopNativeEnabled || !prefs.masterEnabled) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(String(row.title || 'MoonStomper'), {
      body: String(row.message || ''),
      icon: currentUser?.avatar || undefined,
      tag: row.id ? String(row.id) : undefined,
    });
    n.onclick = () => {
      try { window.focus(); } catch {}
      n.close();
      openNotification(row);
    };
  } catch {}
}

function isOpenConversation(row) {
  const id = row?.deepLink?.conversationId || row?.conversationId;
  if (!id) return false;
  const frame = document.querySelector('iframe.chat-messages-frame');
  try {
    // The messages page keeps the open conversation in its own address.
    return new URLSearchParams(frame?.contentWindow?.location?.search || '').get('c') === String(id);
  } catch { return false; }
}

function handleIncoming(notification, quiet) {
  if (!notification) return;
  if (quiet) return; // quiet_notif only updates the unread badge via state events
  const delivery = notification.delivery || {};
  if (!prefs.masterEnabled) return;
  // "Mute when the app is active": while this page is in front, a banner is
  // enough, and a conversation that is already open needs nothing at all.
  const looking = prefs.quietWhenActive && document.visibilityState === 'visible' && document.hasFocus();
  if (delivery.alert !== false && !(looking && isOpenConversation(notification))) {
    if (delivery.inApp !== false) showBanner(notification);
    if (prefs.soundEnabled && delivery.sound !== false && !looking) playChime();
    if (delivery.native !== false && !looking) maybeNativeNotification(notification);
  }
  window.dispatchEvent(new CustomEvent('moon-notifications:incoming', { detail: notification }));
}

function connect() {
  stopSource();
  if (typeof EventSource === 'undefined' || !currentUser) return;
  try {
    source = new EventSource('/api/notifications/stream', { withCredentials: true });
  } catch {
    scheduleReconnect();
    return;
  }
  source.onmessage = (event) => {
    let data = null;
    try { data = JSON.parse(event.data); } catch { return; }
    if (!data) return;
    if (data.type === 'state' && typeof data.unread === 'number') {
      updateUnreadBadge(data.unread);
    } else if (data.type === 'notif') {
      handleIncoming(data.notification, false);
    } else if (data.type === 'quiet_notif') {
      handleIncoming(data.notification, true);
    }
  };
  source.onerror = () => {
    scheduleReconnect();
  };
}

function stopSource() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (source) {
    try { source.close(); } catch {}
    source = null;
  }
}

function scheduleReconnect() {
  stopSource();
  if (!initialized || !currentUser) return;
  reconnectTimer = setTimeout(connect, 5000);
}

export function initLiveNotifications(user, options = {}) {
  if (!user || user.isGuest) return;
  if (initialized && currentUser?.userId === user.userId) {
    if (options.navigate) navigateFn = options.navigate;
    return;
  }
  stopLiveNotifications();
  initialized = true;
  currentUser = user;
  navigateFn = typeof options.navigate === 'function' ? options.navigate : null;
  loadPrefs();
  fetch('/api/notifications/unread', { credentials: 'include' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => { if (data && typeof data.unread === 'number') updateUnreadBadge(data.unread); })
    .catch(() => {});
  connect();
  if (!window.__moonLiveNotifWired) {
    window.__moonLiveNotifWired = true;
    window.addEventListener('moon-notifications:settings-changed', () => { forgetNotificationSettings(); loadPrefs(); });
  }
  refreshBadgeMount();
}

export function stopLiveNotifications() {
  initialized = false;
  currentUser = null;
  stopSource();
  updateUnreadBadge(0);
}

function refreshBadgeMount() {
  // Nav is rebuilt on navigation; re-apply the badge after buildNav.
  if (unreadCount > 0) updateUnreadBadge(unreadCount);
}

export function browserNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission || 'default';
}

export async function requestBrowserNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    window.dispatchEvent(new CustomEvent('moon-notifications:permission', { detail: result }));
    return result;
  } catch {
    return 'denied';
  }
}

export function liveNotificationState() {
  return { unread: unreadCount, prefs: { ...prefs }, active: Boolean(source) };
}
