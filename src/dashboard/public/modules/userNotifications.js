import { State, $, escHtml, api, initIcons, toast, setLoading, showDestructiveConfirm, showUndoToast } from '../core.js';
import { navigate } from '../app.js';
import { emptyStateHtml, errorStateHtml, offlineBannerHtml, isOffline } from '../js/list-state.js';
import { browserNotificationPermission, requestBrowserNotificationPermission } from '../js/liveNotifications.js';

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

function renderInboxBody() {
  const rows = inboxFiltered();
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
      return `<div class="me-notif-row ${unread ? 'is-unread' : ''}" data-notif-row="${escHtml(String(row.id))}">
        <span class="me-avatar me-avatar-sm" aria-hidden="true"><i data-lucide="${unread ? 'bell' : 'bell-off'}"></i></span>
        <span class="me-row-main">
          <span class="me-row-title">${escHtml(row.title || label || 'Notification')}</span>
          <span class="me-row-desc">${escHtml(row.message || '')}${row.createdAt ? ` &middot; ${escHtml(timeAgo(row.createdAt))}` : ''}</span>
        </span>
        ${unread ? '<span class="me-unread-dot" aria-hidden="true"></span><span class="chip chip-danger">Unread</span>' : '<span class="chip">Read</span>'}
        <span class="me-notif-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-notif-open="${escHtml(String(row.id))}">Open</button>
          <button type="button" class="btn btn-ghost btn-sm" data-notif-dismiss="${escHtml(String(row.id))}" aria-label="Dismiss notification, ${escHtml(row.title || label)}">Dismiss</button>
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
    <div class="me-notif-actions">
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

  $('notif-inbox-body').querySelectorAll('[data-notif-dismiss]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-notif-dismiss');
      btn.disabled = true;
      const res = await api('/api/notifications/history', { method: 'DELETE', body: JSON.stringify({ id }) });
      if (res?.success) {
        inboxRows = inboxRows.filter((n) => String(n.id) !== String(id));
        renderInboxBody();
      } else {
        toast(res?.error || 'Could not dismiss that notification.', 'error');
        btn.disabled = false;
      }
    });
  });

  $('notif-mark-all')?.addEventListener('click', async () => {
    const res = await api('/api/notifications/history/read', { method: 'POST', body: JSON.stringify({ all: true }) });
    if (res?.success) {
      inboxRows = inboxRows.map((n) => ({ ...n, isRead: true }));
      inboxUnread = 0;
      toast('All notifications marked read.', 'success');
      renderInboxBody();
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
    renderInboxBody();
  });
}

export async function renderUserNotifications() {
  setLoading();
  const history = await api('/api/notifications/history?limit=100').catch(() => null);
  const pc = $('page-content');
  if (!pc) return;
  if (!history) {
    pc.innerHTML = `<div class="me-page">
      <div class="page-head"><h1>Notifications</h1><p>Unread mentions, voice invites and system updates in one inbox.</p></div>
      ${errorStateHtml({ title: "Couldn't load notifications", detail: 'The server did not answer. Your inbox is not affected.', retryAction: 'me.notifications.retry' })}
    </div>`;
    $('page-content').querySelector('[data-click="me.notifications.retry"]')?.addEventListener('click', () => renderUserNotifications());
    return;
  }

  inboxRows = Array.isArray(history.notifications) ? history.notifications : [];
  inboxUnread = Number(history.unread || inboxRows.filter((n) => !n.isRead).length) || 0;

  pc.innerHTML = `
    <div class="me-page">
      ${isOffline() ? offlineBannerHtml({ message: "You're offline - showing saved notifications." }) : ''}
      <button type="button" class="btn btn-ghost btn-sm me-back" id="notif-back"><i data-lucide="chevron-left"></i> Back to Me</button>
      <div class="page-head"><div class="me-sec-head"><h1>Notifications</h1><span class="chip ${inboxUnread ? 'chip-danger' : ''}">${inboxUnread} unread</span></div><p>Unread mentions, voice invites and system updates in one inbox.</p></div>
      <div id="notif-inbox-body"></div>
    </div>`;

  $('notif-back')?.addEventListener('click', () => navigate('me'));
  renderInboxBody();
}

// ---- Notification settings ----

let settingsState = null;
let saveTimer = null;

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

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettingsNow, 350);
}

async function saveSettingsNow() {
  saveTimer = null;
  if (!settingsState) return;
  const res = await api('/api/notifications/settings', {
    method: 'PUT',
    body: JSON.stringify(settingsState),
  }).catch(() => null);
  if (!res?.success) toast('Could not save notification settings. Try again.', 'error');
  else window.dispatchEvent(new CustomEvent('moon-notifications:settings-changed'));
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

function segControl(label, path, options, value) {
  return `<div class="me-field"><span class="me-row-title">${escHtml(label)}</span>
    <div class="me-seg" role="tablist" aria-label="${escHtml(label)}">
      ${options.map(([val, text]) => `<button type="button" role="tab" aria-selected="${String(value) === String(val)}" data-ns-level="${escHtml(path)}" data-value="${escHtml(String(val))}">${escHtml(text)}</button>`).join('')}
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

function renderSettingsBody() {
  const s = settingsState;
  const categories = s.categories || {};
  const catKeys = [...new Set([...CATEGORY_ORDER, ...Object.keys(categories)])].filter((key) => categories[key]);
  const quiet = s.smartRules?.quietHours || {};
  const voice = s.voiceOverlay || {};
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
    return `<div class="me-row me-cat">
      <span class="me-row-main me-cat-basis"><span class="me-row-title">${escHtml(label)}</span><span class="me-row-desc">${escHtml(desc)}</span></span>
      <span class="me-cat-tools">
        ${miniToggle(`categories.${key}.enabled`, 'Enabled', cat.enabled !== false)}
        ${miniToggle(`categories.${key}.sound`, 'Sound', cat.sound !== false)}
        ${miniToggle(`categories.${key}.native`, 'Native push', cat.native !== false)}
        ${miniToggle(`categories.${key}.inApp`, 'In-app', cat.inApp !== false)}
        <span class="me-seg" role="tablist" aria-label="${escHtml(label)} level">
          ${[['all', 'All'], ['mentions', 'Mentions'], ['none', 'None']].map(([val, text]) => `<button type="button" role="tab" aria-selected="${level === val}" data-ns-cat-level="categories.${escHtml(key)}.level" data-value="${val}">${text}</button>`).join('')}
        </span>
      </span>
    </div>`;
  }).join('');

  const channelRows = channels.length
    ? channels.map((channel) => {
      const key = `${channel.guildId}:${channel.channelId}`;
      const level = levelMap.get(key) || 'default';
      const muted = muteMap.has(key);
      return `<div class="me-row me-cat">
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
      ? `${levels.map((l) => `<div class="me-row"><span class="me-row-main"><span class="me-row-title">#${escHtml(l.channelId)}</span><span class="me-row-desc">Saved level: ${escHtml(l.level)}</span></span></div>`).join('')}
         ${mutes.map((m) => `<div class="me-row"><span class="me-row-main"><span class="me-row-title">#${escHtml(m.channelId)}</span><span class="me-row-desc">Muted</span></span></div>`).join('')}`
      : '<p class="me-muted me-xs">No guild channels found. Open Chat > Servers once, then return here.</p>';

  $('notif-settings-body').innerHTML = `
    <div class="me-grid">
      <div class="me-page">
        <section class="me-card">
          <h2>General</h2>
          <div class="me-list">
            ${toggleButton('masterEnabled', 'All notifications', 'Master switch for every category on this page', s.masterEnabled !== false)}
            ${toggleButton('inAppEnabled', 'In-app banners', 'Banners inside MoonStomper', s.inAppEnabled !== false)}
            ${toggleButton('mobilePushEnabled', 'Mobile push', 'Lock-screen alerts on your phone', s.mobilePushEnabled !== false)}
            ${toggleButton('desktopNativeEnabled', 'Desktop notifications', 'Windows and browser alerts', s.desktopNativeEnabled !== false)}
            ${toggleButton('badgeEnabled', 'Badge count', 'Show unread count on the app icon', s.badgeEnabled !== false)}
            ${toggleButton('soundEnabled', 'Notification sound', 'Play a sound for new alerts', s.soundEnabled !== false)}
          </div>
          ${segControl('Sound volume', 'soundVolume', [[0.3, 'Low'], [0.7, 'Medium'], [1, 'High']], s.soundVolume)}
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="ns-test-sound">Test sound</button>
            <button type="button" class="btn btn-secondary" id="ns-browser-perm" ${browserNotificationPermission() === 'default' ? '' : 'disabled'}>${escHtml(browserPermLabel(browserNotificationPermission()))}</button>
          </div>
          ${toggleButton('historyEnabled', 'Keep notification history', 'Store alerts in your inbox', s.historyEnabled !== false)}
          ${segControl('Banner duration', 'durationSeconds', [[5, '5 seconds'], [10, '10 seconds'], [60, 'Stay until dismissed']], s.durationSeconds)}
          ${segControl('Banner position', 'position', [['top-right', 'Top right'], ['top-left', 'Top left'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left']], s.position)}
        </section>

        <section class="me-card">
          <h2>Quiet hours and smart rules</h2>
          <div class="me-list">
            ${toggleButton('smartRules.dnd', 'Do not disturb', 'Silences every alert until you turn this off', Boolean(s.smartRules?.dnd), { icon: 'moon' })}
            ${toggleButton('smartRules.quietHours.enabled', 'Quiet hours', 'Silence alerts during the hours below', Boolean(quiet.enabled), { icon: 'clock' })}
            ${toggleButton('smartRules.muteActiveChannel', 'Mute when the app is active', 'Stay quiet while you are already looking at the app', s.smartRules?.muteActiveChannel !== false)}
            ${toggleButton('smartRules.suppressWhenDiscordActive', 'Suppress when Discord is active', 'Avoid duplicate alerts when Discord is in front', s.smartRules?.suppressWhenDiscordActive !== false)}
          </div>
          <div class="me-grid" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
            <div class="me-field"><label for="ns-quiet-start">Quiet from</label><input id="ns-quiet-start" class="input" type="time" value="${escHtml(quiet.start || '22:00')}" data-ns-input="smartRules.quietHours.start" /></div>
            <div class="me-field"><label for="ns-quiet-end">Quiet until</label><input id="ns-quiet-end" class="input" type="time" value="${escHtml(quiet.end || '08:00')}" data-ns-input="smartRules.quietHours.end" /></div>
          </div>
          <p class="me-help">Quiet hours can cross midnight. Mentions still arrive silently in your inbox.</p>
          ${segControl('Rate limit', 'smartRules.rateLimitMaxPerMin', [[5, '5 per min'], [20, '20 per min'], [100, 'No limit']], s.smartRules?.rateLimitMaxPerMin)}
          ${segControl('Group duplicates', 'smartRules.deduplicateSeconds', [[0, 'Never'], [10, '10 seconds'], [60, '1 minute']], s.smartRules?.deduplicateSeconds)}
        </section>
      </div>

      <div class="me-page">
        <section class="me-card">
          <h2>Categories</h2>
          <p class="me-muted me-xs">Each category has its own enabled, sound, native push, in-app and level controls. Level None keeps the item in your inbox with no alert.</p>
          <div class="me-list">${categoryRows}</div>
        </section>

        <section class="me-card">
          <h2>Channels</h2>
          <p class="me-muted me-xs">Per-channel level for guild chat. Muting a channel keeps its messages in Chat, with no banner or sound.</p>
          <div class="me-list">${channelRows}</div>
        </section>

        <section class="me-card">
          <h2>Voice overlay</h2>
          <div class="me-list">
            ${toggleButton('voiceOverlay.enabled', 'Show voice overlay', 'Floating list of people speaking in voice', voice.enabled !== false, { icon: 'users' })}
            ${toggleButton('voiceOverlay.inAppEnabled', 'Overlay inside the app', 'Show the overlay on top of MoonStomper pages', voice.inAppEnabled !== false)}
            ${toggleButton('voiceOverlay.onlyWhenConnected', 'Only while connected', 'Hide the overlay when you are not in voice', voice.onlyWhenConnected !== false)}
            ${toggleButton('voiceOverlay.showMicStatus', 'Show microphone status', 'Show who is muted or deafened', voice.showMicStatus !== false)}
          </div>
          ${segControl('Overlay size', 'voiceOverlay.size', [['compact', 'Compact'], ['medium', 'Medium'], ['large', 'Large']], voice.size)}
          ${segControl('Overlay opacity', 'voiceOverlay.opacity', [[0.5, '50 percent'], [0.75, '75 percent'], [1, '100 percent']], voice.opacity)}
        </section>

        <section class="me-card">
          <h2>Appearance</h2>
          <div class="me-list">
            ${toggleButton('appearance.compact', 'Compact notifications', 'Use less space for each alert', Boolean(appearance.compact), { icon: 'layout' })}
            ${toggleButton('appearance.showAvatar', 'Show avatars', 'Show the sender avatar on alerts', appearance.showAvatar !== false)}
            ${toggleButton('appearance.showTimestamp', 'Show timestamps', 'Show when each alert arrived', appearance.showTimestamp !== false)}
            ${toggleButton('appearance.animations', 'Animations', 'Slide and fade alerts in', appearance.animations !== false)}
          </div>
          <p class="me-help">Diagnostics and the reset button live in Me &gt; Advanced.</p>
        </section>
      </div>
    </div>`;

  const body = $('notif-settings-body');
  initIcons?.(body);

  body.querySelectorAll('[data-ns-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const path = btn.getAttribute('data-ns-toggle');
      const next = !getPath(s, path);
      setPath(s, path, next);
      applyToggleUi(btn, next);
      scheduleSave();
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
      scheduleSave();
    });
  });

  body.querySelectorAll('[data-ns-input]').forEach((input) => {
    input.addEventListener('change', () => {
      setPath(s, input.getAttribute('data-ns-input'), input.value);
      scheduleSave();
    });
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
    const list = Array.isArray(servers) ? servers.slice(0, 3) : [];
    const channels = [];
    for (const server of list) {
      const rows = await api(`/api/beta/servers/${encodeURIComponent(server.id)}/channels`).catch(() => null);
      const items = Array.isArray(rows) ? rows : (rows?.channels || []);
      for (const channel of items.slice(0, 12)) {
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
  const [settingsRes, levelsRes, mutesRes] = await Promise.allSettled([
    api('/api/notifications/settings'),
    api('/api/notifications/levels'),
    api('/api/notifications/mutes'),
  ]);
  const pc = $('page-content');
  if (!pc) return;

  if (settingsRes.status === 'rejected' || !settingsRes.value?.settings) {
    pc.innerHTML = `<div class="me-page">
      <div class="page-head"><h1>Notification settings</h1><p>Choose what alerts you, where, and how loudly.</p></div>
      ${errorStateHtml({ title: "Couldn't load notification settings", detail: 'The server did not answer. Your saved settings are not affected.', retryAction: 'me.notifications.settings-retry' })}
    </div>`;
    $('page-content').querySelector('[data-click="me.notifications.settings-retry"]')?.addEventListener('click', () => renderNotificationSettings());
    return;
  }

  settingsState = settingsRes.value.settings;
  window.__nsLevels = levelsRes.status === 'fulfilled' ? (levelsRes.value?.levels || []) : [];
  window.__nsMutes = mutesRes.status === 'fulfilled' ? (mutesRes.value?.mutes || []) : [];

  pc.innerHTML = `
    <div class="me-page">
      <button type="button" class="btn btn-ghost btn-sm me-back" id="ns-back"><i data-lucide="chevron-left"></i> Back to Notifications</button>
      <div class="page-head"><h1>Notification settings</h1><p>Choose what alerts you, where, and how loudly. Toggles save straight away.</p></div>
      <div id="notif-settings-body"><div class="skeleton-page" aria-hidden="true"><div class="skeleton-block" style="height:120px;width:100%"></div></div></div>
    </div>`;

  $('ns-back')?.addEventListener('click', () => navigate('user-notifications'));
  await loadChannels();
  renderSettingsBody();
}
