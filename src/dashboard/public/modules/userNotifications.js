import { State, $, escHtml, api, initIcons, toast, setLoading, showDestructiveConfirm } from '../core.js';
import { navigate } from '../app.js';
import { emptyStateHtml, errorStateHtml, offlineBannerHtml, isOffline } from '../js/list-state.js';
import { browserNotificationPermission, requestBrowserNotificationPermission } from '../js/liveNotifications.js';
import { pageHeader, undoToast, moreMenu, confirmAction } from '../js/ui-kit.js';
import { sortNewestFirst, firstDateMs } from './dateSort.js';

// M4: Notifications inbox + notification settings.
// Inbox: GET/DELETE /api/notifications/history, POST history/read.
// Settings: GET/POST /api/notifications/settings, levels and mutes.
// Diagnostics and reset live on Me > Advanced (M4/M6).

let inboxRows = [];
let inboxTab = 'all';
let inboxUnread = 0;

const CATEGORY_META = {
  mention: ['Mentions', 'Someone replies to or mentions you'],
  message: ['Chat messages', 'New messages in guild channels'],
  dm: ['Direct messages', 'Private messages and whispers'],
  reply: ['Replies', 'Replies to your messages'],
  reaction: ['Reactions', 'Someone reacts to your message'],
  vc_call: ['Voice calls', 'Voice invites and calls'],
  vc_activity: ['Voice activity', 'People joining and leaving voice'],
  announcement: ['Announcements', 'Official server-wide announcements'],
  events: ['Events', 'New events and lineup changes'],
  tournaments: ['Tournaments', 'Rounds, pairings and results'],
  wiki: ['Wiki updates', 'New guides and approved edits'],
  membership_requests: ['Membership requests', 'Join requests for your servers'],
  join_request_decisions: ['Join decisions', 'Approvals and declines for your requests'],
  system: ['System alerts', 'Updates, sign-ins and safety notices'],
  app_updates: ['App updates', 'New releases and patch notes'],
  friend_request: ['Friend requests', 'New friend requests'],
};

const CATEGORY_ORDER = [
  'mention', 'message', 'dm', 'reply', 'reaction', 'vc_call', 'vc_activity',
  'announcement', 'events', 'tournaments', 'wiki', 'membership_requests',
  'join_request_decisions', 'system', 'app_updates', 'friend_request',
];

function categoryMeta(key) {
  return CATEGORY_META[key] || [String(key || 'Update'), ''];
}

function timeAgo(ts) {
  const then = Number(ts) || 0;
  if (!then) return '';
  const diff = Math.max(0, Date.now() - then);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(then).toLocaleDateString();
}

function bucketFor(row) {
  const category = String(row?.category || row?.subType || '').toLowerCase();
  if (category.startsWith('vc_') || category === 'voice') return 'voice';
  if (['mention', 'reply', 'dm', 'message', 'reaction', 'friend_request'].includes(category)) return 'mentions';
  return 'system';
}

function targetFor(row) {
  const link = row?.deepLink || {};
  const view = String(link.view || '').toLowerCase();
  if (view === 'chat') {
    if (link.conversationId) return `chat?dm=1&conversationId=${encodeURIComponent(link.conversationId)}`;
    return 'chat';
  }
  if (view === 'event' || view === 'events' || row?.category === 'events') return 'user-events';
  if (view === 'wiki' || row?.category === 'wiki') return 'wiki';
  if (view === 'rewards' || view === 'guild-rewards') return 'guild-rewards';
  if (view === 'profile') return 'user-profile';
  if (view === 'messages') return 'chat?dm=1';
  if (row?.category === 'dm') return 'chat?dm=1';
  return null;
}

function inboxFiltered() {
  if (inboxTab === 'all') return inboxRows;
  return inboxRows.filter((row) => bucketFor(row) === inboxTab);
}

function tabCounts() {
  const counts = { all: inboxRows.length, mentions: 0, voice: 0, system: 0 };
  for (const row of inboxRows) counts[bucketFor(row)] += 1;
  return counts;
}

const DISMISS_UNDO_MS = 10000;

function isInboxMounted() {
  return State.currentPage === 'user-notifications' && Boolean($('notif-inbox-body'));
}

function updateUnreadChip() {
  const chip = $('notif-unread-chip');
  if (!chip) return;
  chip.className = 'chip ' + (inboxUnread ? 'chip-danger' : '');
  chip.textContent = `${inboxUnread} unread`;
}

function dismissNotification(id) {
  const index = inboxRows.findIndex((n) => String(n.id) === String(id));
  if (index < 0) return;
  const row = inboxRows[index];
  const wasUnread = !row.isRead;
  inboxRows = inboxRows.filter((n) => String(n.id) !== String(id));
  if (wasUnread) inboxUnread = Math.max(0, inboxUnread - 1);
  if (isInboxMounted()) renderInboxBody();

  let settled = false;
  let commitStarted = false;
  let timer = null;
  let remaining = DISMISS_UNDO_MS;
  let startedAt = 0;

  const restoreRow = () => {
    const at = Math.min(index, inboxRows.length);
    inboxRows = [...inboxRows.slice(0, at), row, ...inboxRows.slice(at)];
    if (wasUnread) inboxUnread += 1;
    if (isInboxMounted()) renderInboxBody();
  };
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const commit = async () => {
    if (settled || commitStarted) return;
    commitStarted = true;
    clearTimer();
    const res = await api('/api/notifications/history', { method: 'DELETE', body: JSON.stringify({ id }) }).catch(() => null);
    if (!res?.success && !settled) {
      settled = true;
      restoreRow();
      toast(res?.error || 'Could not dismiss that notification.', 'error');
    }
  };
  const arm = () => {
    clearTimer();
    startedAt = Date.now();
    timer = setTimeout(commit, Math.max(0, remaining));
  };
  const pause = () => {
    if (!timer) return;
    clearTimer();
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
  };
  const resume = () => {
    if (!settled && !commitStarted && remaining > 0) arm();
  };

  undoToast('Notification dismissed.', () => {
    if (settled) return;
    if (commitStarted) {
      toast('That notification was already removed.', 'error');
      return;
    }
    settled = true;
    clearTimer();
    restoreRow();
  }, { timeoutMs: DISMISS_UNDO_MS });

  // Keep the delete in step with the toast: hovering, focusing or dismissing
  // the toast controls when (or whether) the server delete runs.
  const container = $('toast-container');
  const toastEl = container ? container.lastElementChild : null;
  if (toastEl) {
    toastEl.addEventListener('mouseenter', pause);
    toastEl.addEventListener('mouseleave', resume);
    toastEl.addEventListener('focusin', pause);
    toastEl.addEventListener('focusout', (event) => {
      if (!toastEl.contains(event.relatedTarget)) resume();
    });
    toastEl.querySelector('.toast-dismiss')?.addEventListener('click', () => { commit(); });
  }
  arm();
}

function formatNotifMessage(raw) {
  const text = String(raw || '');
  if (!text) return '';
  return text.replace(/https?:\/\/[^\s<>'"]+/gi, (url) => {
    const clean = url.replace(/[.,);!?]+$/, '');
    const trail = url.slice(clean.length);
    let parsed = null;
    try { parsed = new URL(clean); } catch {}
    const host = (parsed?.hostname || '').toLowerCase();
    const path = (parsed?.pathname || '').toLowerCase();
    const isImageExt = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(path);
    const isImageCdn = /(^|\.)(cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net|i\.imgur\.com|imgur\.com)$/.test(host)
      && (isImageExt || path.includes('/attachments/') || path.includes('/external/') || path.includes('/avatars/'));
    if (isImageExt || isImageCdn) return `Image${trail}`;
    if (clean.length > 42) {
      const shortPath = parsed && parsed.pathname && parsed.pathname !== '/'
        ? parsed.pathname.slice(0, 18) + (parsed.pathname.length > 18 ? '…' : '')
        : '';
      return `${host || clean.slice(0, 24)}${shortPath || '…'}${trail}`;
    }
    return clean + trail;
  });
}

function renderInboxBody() {
  updateUnreadChip();
  const rows = sortNewestFirst(
    inboxFiltered(),
    (row) => firstDateMs(row, ['created_at', 'createdAt', 'timestamp', 'updated_at', 'updatedAt']),
    (row) => String(row?.id ?? '')
  );
  const counts = tabCounts();
  const tabs = [
    ['all', `All (${counts.all})`],
    ['mentions', `Mentions (${counts.mentions})`],
    ['voice', `Voice (${counts.voice})`],
    ['system', `System (${counts.system})`],
  ];
  const list = rows.length
    ? rows.map((row) => {
      const [label] = categoryMeta(row.category || row.subType);
      const unread = !row.isRead;
      const target = targetFor(row);
      const title = row.title || label || 'Notification';
      const bodyText = formatNotifMessage(row.message || '');
      return `<div class="me-notif-row ${unread ? 'is-unread' : ''}" data-notif-row="${escHtml(String(row.id))}">
        <div class="me-notif-top">
          <span class="me-avatar me-avatar-sm" aria-hidden="true"><i data-lucide="${unread ? 'bell' : 'bell-off'}"></i></span>
          <span class="me-row-main">
            <span class="me-notif-title-row">
              <span class="me-row-title">${escHtml(title)}</span>
              ${unread ? '<span class="me-unread-dot" aria-hidden="true"></span><span class="chip chip-danger">Unread</span>' : '<span class="chip">Read</span>'}
            </span>
            <span class="me-row-desc me-notif-desc">${escHtml(bodyText)}${row.createdAt ? ` &middot; ${escHtml(timeAgo(row.createdAt))}` : ''}</span>
          </span>
        </div>
        <span class="me-notif-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-notif-open="${escHtml(String(row.id))}" ${target ? '' : 'disabled title="This notification has no page to open" aria-label="Open (no destination) ' + escHtml(title) + '"'}>Open</button>
          <button type="button" class="btn btn-ghost btn-sm" data-notif-more="${escHtml(String(row.id))}" aria-haspopup="menu" aria-label="More actions for ${escHtml(title)}"><i data-lucide="more-horizontal" aria-hidden="true"></i> More</button>
        </span>
      </div>`;
    }).join('')
    : emptyStateHtml({
      title: inboxTab === 'all' ? 'No notifications yet' : `No ${inboxTab} notifications`,
      detail: 'New mentions, voice invites and system updates will appear here. Nothing is wrong; quiet categories may be filtering everything.',
      actionLabel: 'Open notification settings',
      action: 'me.notifications.settings',
    });

  $('notif-inbox-body').innerHTML = `
    <div class="me-tabs" role="tablist" aria-label="Notification filter">
      ${tabs.map(([id, label]) => `<button type="button" role="tab" aria-selected="${inboxTab === id}" data-ntab="${id}">${label}</button>`).join('')}
    </div>
    <div class="me-notif-actions me-inbox-tools">
      <button type="button" class="btn btn-secondary" id="notif-mark-all" ${inboxUnread ? '' : 'disabled'}>Mark all read</button>
      <button type="button" class="btn btn-ghost" id="notif-clear">Clear read history</button>
      <button type="button" class="btn btn-ghost" id="notif-settings">Notification settings</button>
    </div>
    <div class="me-card"><div class="me-list">${list}</div></div>`;

  initIcons?.($('notif-inbox-body'));

  $('notif-inbox-body').querySelector('[data-click="me.notifications.settings"]')?.addEventListener('click', () => navigate('notification-settings'));
  $('notif-settings')?.addEventListener('click', () => navigate('notification-settings'));

  $('notif-inbox-body').querySelectorAll('[data-ntab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      inboxTab = btn.getAttribute('data-ntab') || 'all';
      renderInboxBody();
    });
  });

  $('notif-inbox-body').querySelectorAll('[data-notif-open]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-notif-open');
      const row = inboxRows.find((n) => String(n.id) === String(id));
      if (!row) return;
      if (!row.isRead) {
        row.isRead = true;
        inboxUnread = Math.max(0, inboxUnread - 1);
        api('/api/notifications/history/read', { method: 'POST', body: JSON.stringify({ id: row.id }) }).catch(() => {});
      }
      const target = targetFor(row);
      if (target) navigate(target);
      else renderInboxBody();
    });
  });

  $('notif-inbox-body').querySelectorAll('[data-notif-more]').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const id = btn.getAttribute('data-notif-more');
      moreMenu(btn, [{
        label: 'Dismiss',
        danger: true,
        onSelect: () => dismissNotification(id),
      }]);
    });
  });

  $('notif-mark-all')?.addEventListener('click', async () => {
    const res = await api('/api/notifications/history/read', { method: 'POST', body: JSON.stringify({ all: true }) });
    if (res?.success) {
      inboxRows = inboxRows.map((n) => ({ ...n, isRead: true }));
      inboxUnread = 0;
      toast('All notifications marked read.', 'success');
      if (isInboxMounted()) renderInboxBody();
    } else {
      toast(res?.error || 'Could not mark notifications read.', 'error');
    }
  });

  $('notif-clear')?.addEventListener('click', async () => {
    const read = inboxRows.filter((n) => n.isRead);
    if (!read.length) { toast('Nothing to clear - all notifications are unread.', 'info'); return; }
    const ok = await showDestructiveConfirm({
      title: 'Clear notification history?',
      body: 'Read notifications are removed. Unread notifications stay in your inbox.',
      losses: [`${read.length} read notification${read.length === 1 ? '' : 's'}`, 'Cleared items cannot be restored after you confirm'],
      confirmLabel: 'Clear history',
    });
    if (!ok) return;
    let cleared = 0;
    for (const row of read) {
      const res = await api('/api/notifications/history', { method: 'DELETE', body: JSON.stringify({ id: row.id }) }).catch(() => null);
      if (res?.success) cleared += 1;
    }
    inboxRows = inboxRows.filter((n) => !n.isRead);
    toast(cleared ? `Notification history cleared (${cleared}).` : 'Could not clear notification history.', cleared ? 'success' : 'error');
    if (isInboxMounted()) renderInboxBody();
  });
}

export async function renderUserNotifications() {
  setLoading();
  const history = await api('/api/notifications/history?limit=100').catch(() => null);
  if (State.currentPage !== 'user-notifications') return;
  const pc = $('page-content');
  if (!pc) return;
  if (!history) {
    pc.innerHTML = `<div class="me-page">
      <div id="notif-header"></div>
      ${errorStateHtml({ title: "Couldn't load your inbox", detail: 'The server did not answer. Your inbox is not affected.', retryAction: 'me.notifications.retry' })}
    </div>`;
    $('notif-header')?.appendChild(pageHeader({
      title: 'Inbox',
    }));
    $('page-content').querySelector('[data-click="me.notifications.retry"]')?.addEventListener('click', () => renderUserNotifications());
    return;
  }

  inboxRows = Array.isArray(history.notifications) ? history.notifications : [];
  inboxUnread = Number(history.unread || inboxRows.filter((n) => !n.isRead).length) || 0;

  pc.innerHTML = `
    <div class="me-page">
      ${isOffline() ? offlineBannerHtml({ message: "You're offline - showing saved notifications." }) : ''}
      <div id="notif-header"></div>
      <div id="notif-inbox-body"></div>
    </div>`;

  $('notif-header')?.appendChild(pageHeader({
    title: 'Inbox',
  }));
  // Keep the unread count visible next to the page title.
  const headTitle = $('notif-header')?.querySelector('.page-header-main');
  if (headTitle) {
    const chip = document.createElement('span');
    chip.id = 'notif-unread-chip';
    chip.className = 'chip ' + (inboxUnread ? 'chip-danger' : '');
    chip.textContent = `${inboxUnread} unread`;
    chip.style.marginTop = '4px';
    headTitle.appendChild(chip);
  }
  renderInboxBody();
}

// ---- Notification settings ----

let settingsState = null;
let settingsBaseline = null;
let settingsDirty = false;
let saveTimer = null;

function cloneSettings(obj) {
  try { return JSON.parse(JSON.stringify(obj || {})); } catch { return {}; }
}

async function confirmDiscardSettings() {
  if (!settingsDirty) return true;
  const ok = await confirmAction({
    title: 'Discard unsaved changes?',
    body: 'Your notification settings changes were not saved. Leaving this page will discard them.',
    confirmLabel: 'Discard changes',
    danger: true,
  });
  if (ok) settingsDirty = false;
  return Boolean(ok);
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (settingsDirty && State.currentPage === 'notification-settings') {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  document.addEventListener('click', async (event) => {
    if (State.currentPage !== 'notification-settings' || !settingsDirty) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const navEl = target.closest('.nav-item[data-route], [data-click="app.navigate"], a[href]');
    if (!navEl) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!(await confirmDiscardSettings())) return;
    const clickAction = navEl.getAttribute('data-click');
    const page = clickAction === 'app.navigate' ? navEl.getAttribute('data-page') : navEl.getAttribute('data-route');
    if (page) navigate(page);
    else if (navEl.tagName === 'A') window.location.assign(navEl.getAttribute('href') || '/');
  }, true);
  // Browser Back/Forward also leaves the page; guard it like a click so
  // unsaved notification settings are confirmed or restored.
  window.addEventListener('popstate', (event) => {
    if (State.currentPage !== 'notification-settings' || !settingsDirty) return;
    event.stopImmediatePropagation();
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    const target = (event.state && event.state.pageId)
      ? event.state.pageId
      : (path !== '/'
        ? path.slice(1) + window.location.search
        : (window.location.hash ? window.location.hash.substring(1) : 'home'));
    confirmDiscardSettings().then((ok) => {
      if (ok) navigate(target || 'home', false);
      else history.pushState({ pageId: 'notification-settings' }, document.title, '/notification-settings');
    });
  }, true);
}

function getPath(obj, path) {
  return String(path).split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

function setPath(obj, path, value) {
  const parts = String(path).split('.');
  let node = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (node[parts[i]] == null || typeof node[parts[i]] !== 'object') node[parts[i]] = {};
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
}

function markDirty() {
  settingsDirty = true;
  const bar = $('ns-save-bar');
  if (bar) bar.hidden = false;
  const btn = $('ns-save');
  if (!btn) return;
  btn.disabled = false;
  btn.textContent = 'Save changes';
}

async function saveSettingsNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!settingsState) return;
  const btn = $('ns-save');
  if (btn) btn.disabled = true;
  // Quiet hours follow this person's clock; the server runs in UTC.
  if (settingsState.smartRules?.quietHours) {
    settingsState.smartRules.quietHours.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  }
  const res = await api('/api/notifications/settings', {
    method: 'PUT',
    body: JSON.stringify(settingsState),
  }).catch(() => null);
  if (btn) { btn.disabled = false; btn.textContent = 'Save changes'; }
  if (!res?.success) toast('Could not save notification settings. Try again.', 'error');
  else {
    settingsDirty = false;
    settingsBaseline = cloneSettings(settingsState);
    const bar = $('ns-save-bar');
    if (bar) bar.hidden = true;
    toast('Notification settings saved.', 'success');
    window.dispatchEvent(new CustomEvent('moon-notifications:settings-changed'));
  }
}

function browserPermLabel(perm) {
  if (perm === 'granted') return 'Browser notifications enabled';
  if (perm === 'denied') return 'Blocked in browser settings';
  if (perm === 'unsupported') return 'Not supported in this browser';
  return 'Enable browser notifications';
}

function toggleButton(path, label, desc, checked, { icon = 'bell', danger = false } = {}) {
  return `<button type="button" class="me-row ${danger ? 'me-row-danger' : ''}" role="switch" aria-checked="${checked}" data-ns-toggle="${escHtml(path)}">
    <span class="me-row-icon" aria-hidden="true"><i data-lucide="${escHtml(icon)}"></i></span>
    <span class="me-row-main"><span class="me-row-title">${escHtml(label)}</span>${desc ? `<span class="me-row-desc">${escHtml(desc)}</span>` : ''}</span>
    <span class="me-switch" aria-hidden="true"><i></i></span>
  </button>`;
}

function miniToggle(path, label, checked) {
  return `<button type="button" class="btn ${checked ? 'btn-secondary' : 'btn-ghost'} btn-sm" data-ns-toggle="${escHtml(path)}" data-mini="1" aria-pressed="${checked}">${escHtml(label)} ${checked ? 'On' : 'Off'}</button>`;
}

function nearestOptionValue(options, value) {
  if (options.some(([val]) => String(val) === String(value))) return String(value);
  const num = Number(value);
  if (Number.isFinite(num) && value !== '' && value != null) {
    const numericOpts = options.map(([val]) => Number(val)).filter((n) => Number.isFinite(n));
    if (numericOpts.length === options.length && options.length > 0) {
      let best = options[0][0];
      let bestDist = Math.abs(Number(best) - num);
      for (const [val] of options) {
        const dist = Math.abs(Number(val) - num);
        if (dist < bestDist) { best = val; bestDist = dist; }
      }
      return String(best);
    }
  }
  return String(value);
}

function segControl(label, path, options, value) {
  const selectedVal = nearestOptionValue(options, value);
  return `<div class="me-field"><span class="me-row-title">${escHtml(label)}</span>
    <div class="me-seg" role="tablist" aria-label="${escHtml(label)}">
      ${options.map(([val, text]) => `<button type="button" role="tab" aria-selected="${selectedVal === String(val)}" data-ns-level="${escHtml(path)}" data-value="${escHtml(String(val))}">${escHtml(text)}</button>`).join('')}
    </div>
  </div>`;
}

function applyToggleUi(btn, checked) {
  btn.setAttribute('aria-checked', checked ? 'true' : 'false');
  if (btn.hasAttribute('data-mini')) {
    btn.setAttribute('aria-pressed', checked ? 'true' : 'false');
    btn.classList.toggle('btn-secondary', checked);
    btn.classList.toggle('btn-ghost', !checked);
    const label = btn.textContent.replace(/\s+(On|Off)$/, '');
    btn.textContent = `${label} ${checked ? 'On' : 'Off'}`;
  }
}

let openCategory = '';

function renderSettingsBody() {
  const s = settingsState;
  const categories = s.categories || {};
  const catKeys = [...new Set([...CATEGORY_ORDER, ...Object.keys(categories)])].filter((key) => categories[key]);
  const quiet = s.smartRules?.quietHours || {};
  const appearance = s.appearance || {};
  const levels = window.__nsLevels || [];
  const mutes = window.__nsMutes || [];
  const channels = window.__nsChannels || [];
  const levelMap = new Map(levels.map((l) => [`${l.guildId}:${l.channelId}`, l.level]));
  const muteMap = new Set(mutes.map((m) => `${m.guildId}:${m.channelId}`));

  const categoryRows = catKeys.map((key) => {
    const [label, desc] = categoryMeta(key);
    const cat = categories[key] || {};
    const level = cat.level || 'all';
    const open = openCategory === key;
    const summary = [
      cat.enabled === false ? 'Off' : 'On',
      level === 'mentions' ? 'Mentions only' : level === 'none' ? 'No alerts' : 'All alerts',
    ].join(' &middot; ');
    return `<div class="me-cat-row">
      <button type="button" class="me-row me-cat me-cat-toggle" data-ns-cat-toggle="${escHtml(key)}" aria-expanded="${open}" aria-controls="ns-cat-panel-${escHtml(key)}">
        <span class="me-row-main me-cat-basis"><span class="me-row-title">${escHtml(label)}</span><span class="me-row-desc">${escHtml(desc)}</span></span>
        <span class="me-row-desc">${summary}</span>
        <span class="me-row-chevron" aria-hidden="true">${open ? '&#9662;' : '&#9656;'}</span>
      </button>
      ${open ? `<div class="me-cat-panel" id="ns-cat-panel-${escHtml(key)}" style="padding:8px 8px 12px 44px;display:grid;gap:8px">
        <div class="me-list">
          ${toggleButton(`categories.${key}.enabled`, 'Enabled', 'Turn this notification category on or off', cat.enabled !== false, { icon: 'power' })}
          ${toggleButton(`categories.${key}.sound`, 'Sound', 'Play the notification sound for this category', cat.sound !== false, { icon: 'volume-2' })}
          ${toggleButton(`categories.${key}.native`, 'Native push', 'Send a desktop or mobile push notification', cat.native !== false, { icon: 'smartphone' })}
          ${toggleButton(`categories.${key}.inApp`, 'In-app', 'Show an in-app banner', cat.inApp !== false, { icon: 'layers' })}
        </div>
        <span class="me-row-title">Alert level</span>
        <span class="me-seg" role="tablist" aria-label="${escHtml(label)} level">
          ${[['all', 'All'], ['mentions', 'Mentions'], ['none', 'None']].map(([val, text]) => `<button type="button" role="tab" aria-selected="${level === val}" data-ns-cat-level="categories.${escHtml(key)}.level" data-value="${val}">${text}</button>`).join('')}
        </span>
        <p class="me-help">Level None keeps the item in your inbox with no alert.</p>
      </div>` : ''}
    </div>`;
  }).join('');

  const channelRows = channels.length
    ? channels.map((channel) => {
      const key = `${channel.guildId}:${channel.channelId}`;
      const level = levelMap.get(key) || 'default';
      const muted = muteMap.has(key);
      return `<div class="me-row me-cat ns-channel-row" data-channel-search="${escHtml(`${channel.guildName || ''} ${channel.name || ''}`.toLowerCase())}">
        <span class="me-row-main me-cat-basis"><span class="me-row-title">#${escHtml(channel.name || channel.channelId)}</span><span class="me-row-desc">${escHtml(channel.guildName || 'Guild')}${muted ? ' &middot; Muted' : ''}</span></span>
        <span class="me-cat-tools">
          <span class="me-seg" role="tablist" aria-label="${escHtml(channel.name || 'Channel')} level">
            ${[['all', 'All'], ['mentions', 'Mentions'], ['none', 'None'], ['default', 'Default']].map(([val, text]) => `<button type="button" role="tab" aria-selected="${level === val}" data-ns-channel-level="${escHtml(key)}" data-value="${val}">${text}</button>`).join('')}
          </span>
          <button type="button" class="btn ${muted ? 'btn-secondary' : 'btn-ghost'} btn-sm" data-ns-channel-mute="${escHtml(key)}" data-guild="${escHtml(channel.guildId)}" data-channel="${escHtml(channel.channelId)}" aria-pressed="${muted}">${muted ? 'Unmute channel' : 'Mute channel'}</button>
        </span>
      </div>`;
    }).join('')
    : levels.length || mutes.length
      ? `${levels.map((l) => `<div class="me-row ns-channel-row"><span class="me-row-main"><span class="me-row-title">#${escHtml(l.channelId)}</span><span class="me-row-desc">Saved level: ${escHtml(l.level)}</span></span></div>`).join('')}
         ${mutes.map((m) => `<div class="me-row ns-channel-row"><span class="me-row-main"><span class="me-row-title">#${escHtml(m.channelId)}</span><span class="me-row-desc">Muted</span></span></div>`).join('')}`
      : '<p class="me-muted me-xs">No guild channels found. Open Chat &gt; Servers once, then return here.</p>';

  $('notif-settings-body').innerHTML = `
    <div class="me-grid">
      <div class="me-page">
        <section class="me-card">
          <h2>General</h2>
          <div class="me-list">
            ${toggleButton('masterEnabled', 'All notifications', 'Master switch for every category on this page', s.masterEnabled !== false, { icon: 'bell' })}
            ${toggleButton('inAppEnabled', 'In-app banners', 'Banners inside MoonStomper', s.inAppEnabled !== false, { icon: 'layers' })}
            ${toggleButton('mobilePushEnabled', 'Mobile push', 'Lock-screen alerts on your phone', s.mobilePushEnabled !== false, { icon: 'smartphone' })}
            ${toggleButton('desktopNativeEnabled', 'Desktop notifications', 'Windows and browser alerts', s.desktopNativeEnabled !== false, { icon: 'monitor' })}
            ${toggleButton('badgeEnabled', 'Badge count', 'Show unread count on the app icon', s.badgeEnabled !== false, { icon: 'hash' })}
            ${toggleButton('soundEnabled', 'Notification sound', 'Play a sound for new alerts', s.soundEnabled !== false, { icon: 'volume-2' })}
          </div>
          ${segControl('Sound volume', 'soundVolume', [[0.3, 'Low'], [0.7, 'Medium'], [1, 'High']], s.soundVolume)}
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="ns-test-sound">Test sound</button>
            <button type="button" class="btn btn-secondary" id="ns-browser-perm" ${browserNotificationPermission() === 'default' ? '' : 'disabled'}>${escHtml(browserPermLabel(browserNotificationPermission()))}</button>
          </div>
          ${toggleButton('historyEnabled', 'Keep notification history', 'Store alerts in your inbox', s.historyEnabled !== false, { icon: 'history' })}
          ${segControl('Banner duration', 'durationSeconds', [[5, '5 seconds'], [10, '10 seconds'], [60, 'Stay until dismissed']], s.durationSeconds)}
          ${segControl('Banner position', 'position', [['top-right', 'Top right'], ['top-left', 'Top left'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left']], s.position)}
        </section>

        <section class="me-card">
          <h2>Quiet hours and smart rules</h2>
          <div class="me-list">
            ${toggleButton('smartRules.dnd', 'Do not disturb', 'Silences every alert until you turn this off', Boolean(s.smartRules?.dnd), { icon: 'moon' })}
            ${toggleButton('smartRules.quietHours.enabled', 'Quiet hours', 'Silence alerts during the hours below', Boolean(quiet.enabled), { icon: 'clock' })}
            ${toggleButton('smartRules.muteActiveChannel', 'Mute when the app is active', 'Stay quiet while you are already looking at the app', s.smartRules?.muteActiveChannel !== false, { icon: 'eye-off' })}
            ${toggleButton('smartRules.suppressWhenDiscordActive', 'Suppress when Discord is active', 'Avoid duplicate alerts when Discord is in front', s.smartRules?.suppressWhenDiscordActive !== false, { icon: 'bell-off' })}
          </div>
          <div class="me-grid" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
            <div class="me-field"><label for="ns-quiet-start">Quiet from</label><input id="ns-quiet-start" class="input" type="time" value="${escHtml(quiet.start || '22:00')}" data-ns-input="smartRules.quietHours.start" ${quiet.enabled ? '' : 'disabled'} /></div>
            <div class="me-field"><label for="ns-quiet-end">Quiet until</label><input id="ns-quiet-end" class="input" type="time" value="${escHtml(quiet.end || '08:00')}" data-ns-input="smartRules.quietHours.end" ${quiet.enabled ? '' : 'disabled'} /></div>
          </div>
          <p class="me-help">Quiet hours can cross midnight. Mentions still arrive silently in your inbox.</p>
          ${segControl('Rate limit', 'smartRules.rateLimitMaxPerMin', [[5, '5 per min'], [20, '20 per min'], [100, 'No limit']], s.smartRules?.rateLimitMaxPerMin)}
          ${segControl('Group duplicates', 'smartRules.deduplicateSeconds', [[0, 'Never'], [10, '10 seconds'], [60, '1 minute']], s.smartRules?.deduplicateSeconds)}
        </section>
      </div>

      <div class="me-page">
        <section class="me-card">
          <h2>Categories</h2>
          <p class="me-muted me-xs">Open a category to change its controls. Level None keeps the item in your inbox with no alert.</p>
          <div class="me-list">${categoryRows}</div>
        </section>

        <section class="me-card">
          <h2>Channels</h2>
          <p class="me-muted me-xs">Per-channel level for guild chat. Muting a channel keeps its messages in Chat, with no banner or sound.</p>
          <div class="me-field">
            <label class="sr-only" for="ns-channel-search">Search channels</label>
            <input id="ns-channel-search" class="input" type="search" placeholder="Search channels by name or server" autocomplete="off" />
          </div>
          <p id="ns-channel-empty" class="me-muted me-xs" hidden>No channels match that search.</p>
          <div class="me-list" id="ns-channel-list">${channelRows}</div>
        </section>

        <section class="me-card">
          <h2>Voice overlay</h2>
          <p class="me-muted me-xs">Voice overlay visibility, size, opacity and the voice dock bar live in the Voice room sheet under Audio &amp; devices while you are in a voice channel. Your saved voice preferences are kept.</p>
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="ns-open-voice">Open voice controls in Chat</button>
          </div>
        </section>

        <section class="me-card">
          <h2>Appearance</h2>
          <div class="me-list">
            ${toggleButton('appearance.compact', 'Compact notifications', 'Use less space for each alert', Boolean(appearance.compact), { icon: 'layout' })}
            ${toggleButton('appearance.showAvatar', 'Show avatars', 'Show the sender avatar on alerts', appearance.showAvatar !== false, { icon: 'user' })}
            ${toggleButton('appearance.showTimestamp', 'Show timestamps', 'Show when each alert arrived', appearance.showTimestamp !== false, { icon: 'clock' })}
            ${toggleButton('appearance.animations', 'Animations', 'Slide and fade alerts in', appearance.animations !== false, { icon: 'sparkles' })}
          </div>
          <p class="me-help">Diagnostics and the reset button live in Me &gt; Settings &gt; Developer.</p>
        </section>
      </div>
    </div>
    <div class="me-save-bar" id="ns-save-bar" ${settingsDirty ? '' : 'hidden'} role="region" aria-label="Unsaved changes">
      <span class="me-save-bar-label">Unsaved changes</span>
      <button type="button" class="btn btn-secondary" id="ns-cancel">Undo</button>
      <button type="button" class="btn btn-primary" id="ns-save">Save changes</button>
    </div>`;

  const body = $('notif-settings-body');
  initIcons?.(body);

  body.querySelectorAll('[data-ns-cat-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-ns-cat-toggle');
      openCategory = openCategory === key ? '' : key;
      renderSettingsBody();
    });
  });

  body.querySelectorAll('[data-ns-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const path = btn.getAttribute('data-ns-toggle');
      const next = !getPath(s, path);
      setPath(s, path, next);
      applyToggleUi(btn, next);
      if (path === 'smartRules.quietHours.enabled') {
        body.querySelectorAll('[data-ns-input^="smartRules.quietHours."]').forEach((input) => { input.disabled = !next; });
      }
      markDirty();
      if (openCategory && path.startsWith(`categories.${openCategory}.`)) {
        renderSettingsBody(); // refresh the category summary chip
        const reopened = $('notif-settings-body')?.querySelector(`[data-ns-cat-toggle="${CSS.escape(openCategory)}"]`);
        if (reopened) reopened.focus();
      }
    });
  });

  body.querySelectorAll('[data-ns-level], [data-ns-cat-level]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const path = btn.getAttribute('data-ns-level') || btn.getAttribute('data-ns-cat-level');
      const value = btn.getAttribute('data-value');
      let parsed = value;
      if (/^-?\d+(\.\d+)?$/.test(value)) parsed = Number(value);
      setPath(s, path, parsed);
      const group = btn.parentElement;
      group.querySelectorAll('[role="tab"]').forEach((tab) => tab.setAttribute('aria-selected', tab === btn ? 'true' : 'false'));
      markDirty();
    });
  });

  body.querySelectorAll('[data-ns-input]').forEach((input) => {
    input.addEventListener('change', () => {
      setPath(s, input.getAttribute('data-ns-input'), input.value);
      markDirty();
    });
  });

  $('ns-channel-search')?.addEventListener('input', (event) => {
    const q = String(event.target.value || '').trim().toLowerCase();
    let visible = 0;
    body.querySelectorAll('.ns-channel-row').forEach((row) => {
      const hay = row.getAttribute('data-channel-search') || '';
      const match = !q || hay.includes(q);
      row.hidden = !match;
      if (match) visible += 1;
    });
    const empty = $('ns-channel-empty');
    if (empty) empty.hidden = visible > 0 || !q;
  });

  $('ns-save')?.addEventListener('click', () => { saveSettingsNow(); });
  $('ns-cancel')?.addEventListener('click', async () => {
    if (!(await confirmDiscardSettings())) return;
    if (settingsBaseline) settingsState = cloneSettings(settingsBaseline);
    openCategory = '';
    renderSettingsBody();
    toast('Unsaved changes discarded.', 'info');
  });
  $('ns-open-voice')?.addEventListener('click', async () => {
    if (!(await confirmDiscardSettings())) return;
    navigate('chat?tab=servers');
  });

  body.querySelectorAll('[data-ns-channel-level]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [guildId, channelId] = String(btn.getAttribute('data-ns-channel-level')).split(':');
      const level = btn.getAttribute('data-value');
      const res = await api('/api/notifications/levels', {
        method: 'POST',
        body: JSON.stringify({ guildId, channelId, level }),
      }).catch(() => null);
      if (res?.success) {
        btn.parentElement.querySelectorAll('[role="tab"]').forEach((tab) => tab.setAttribute('aria-selected', tab === btn ? 'true' : 'false'));
        toast('Channel level saved.', 'success');
      } else {
        toast(res?.error || 'Could not save the channel level.', 'error');
      }
    });
  });

  body.querySelectorAll('[data-ns-channel-mute]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const guildId = btn.getAttribute('data-guild');
      const channelId = btn.getAttribute('data-channel');
      const muted = btn.getAttribute('aria-pressed') !== 'true';
      const res = await api('/api/notifications/mutes', {
        method: 'POST',
        body: JSON.stringify({ guildId, channelId, muted }),
      }).catch(() => null);
      if (res?.success) {
        btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
        btn.textContent = muted ? 'Unmute channel' : 'Mute channel';
        btn.classList.toggle('btn-secondary', muted);
        btn.classList.toggle('btn-ghost', !muted);
        toast(muted ? 'Channel muted.' : 'Channel unmuted.', 'success');
      } else {
        toast(res?.error || 'Could not update the channel mute.', 'error');
      }
    });
  });

  $('ns-test-sound')?.addEventListener('click', async () => {
    const res = await api('/api/notifications/test', { method: 'POST', body: JSON.stringify({ category: 'mention' }) }).catch(() => null);
    toast(res?.success ? 'Test notification sent.' : (res?.error || 'Could not send a test notification.'), res?.success ? 'success' : 'error');
  });

  $('ns-browser-perm')?.addEventListener('click', async () => {
    const btn = $('ns-browser-perm');
    const result = await requestBrowserNotificationPermission();
    if (btn) {
      btn.textContent = browserPermLabel(result);
      btn.disabled = result !== 'default';
    }
    if (result === 'granted') {
      toast('Browser notifications enabled.', 'success');
      const res = await api('/api/notifications/test', { method: 'POST', body: JSON.stringify({ category: 'mention' }) }).catch(() => null);
      if (res?.success) toast('Test notification sent.', 'success');
    } else if (result === 'denied') {
      toast('Blocked in browser settings.', 'warning');
    }
  });
}

async function loadChannels() {
  window.__nsChannels = [];
  try {
    const servers = await api('/api/beta/servers');
    const list = Array.isArray(servers) ? servers : [];
    const channels = [];
    for (const server of list) {
      const rows = await api(`/api/beta/servers/${encodeURIComponent(server.id)}/channels`).catch(() => null);
      const items = Array.isArray(rows) ? rows : (rows?.channels || []);
      for (const channel of items) {
        if (channel.type && ![0, 5].includes(channel.type)) continue;
        channels.push({
          guildId: String(server.id),
          guildName: server.name || '',
          channelId: String(channel.id || channel.channelId),
          name: channel.name || channel.channelId || channel.id,
        });
      }
    }
    window.__nsChannels = channels;
  } catch {
    window.__nsChannels = [];
  }
}

export async function renderNotificationSettings() {
  setLoading();
  settingsDirty = false;
  const [settingsRes, levelsRes, mutesRes] = await Promise.allSettled([
    api('/api/notifications/settings'),
    api('/api/notifications/levels'),
    api('/api/notifications/mutes'),
  ]);
  if (State.currentPage !== 'notification-settings') return;
  const pc = $('page-content');
  if (!pc) return;

  if (settingsRes.status === 'rejected' || !settingsRes.value?.settings) {
    pc.innerHTML = `<div class="me-page">
      <div id="ns-header"></div>
      ${errorStateHtml({ title: "Couldn't load notification settings", detail: 'The server did not answer. Your saved settings are not affected.', retryAction: 'me.notifications.settings-retry' })}
    </div>`;
    $('ns-header')?.appendChild(pageHeader({
      title: 'Notification settings',
    }));
    $('page-content').querySelector('[data-click="me.notifications.settings-retry"]')?.addEventListener('click', () => renderNotificationSettings());
    return;
  }

  settingsState = settingsRes.value.settings;
  settingsBaseline = cloneSettings(settingsState);
  settingsDirty = false;
  window.__nsLevels = levelsRes.status === 'fulfilled' ? (levelsRes.value?.levels || []) : [];
  window.__nsMutes = mutesRes.status === 'fulfilled' ? (mutesRes.value?.mutes || []) : [];

  pc.innerHTML = `
    <div class="me-page">
      <div id="ns-header"></div>
      <p class="me-help">Choose what alerts you, where, and how loudly.</p>
      <div id="notif-settings-body"><div class="skeleton-page" aria-hidden="true"><div class="skeleton-block" style="height:120px;width:100%"></div></div></div>
    </div>`;

  $('ns-header')?.appendChild(pageHeader({
    title: 'Notification settings',
  }));
  openCategory = '';
  await loadChannels();
  if (State.currentPage !== 'notification-settings') return;
  renderSettingsBody();
}
