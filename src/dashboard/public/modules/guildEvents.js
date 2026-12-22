import { $, el, api, State, toast, showOverlayConfirm, showDestructiveConfirm, openOverlay, closeBackdrop, enhanceModal, initIcons, formatBrowserLocalTime } from '../core.js';
import { navigate } from '../app.js';
import { escapeHtml, eventRowHtml } from '../js/render-safe.js';
import { delegate } from '../js/delegated.js';
import { listErrorHtml } from '../js/list-state.js';
import { confirmAction, moreMenu } from '../js/ui-kit.js';
import { getItemTimeMs, sortNewestFirst, sortSoonestFirst } from './eventSort.js';
import {
  FIELDS, EVENT_TYPES, TYPE_LABELS, MESSAGES,
  defaults, stepHeading, isFieldVisible, computePhase, lockReason, getFieldLocks,
  validateStep, validateAll, allowedStatusTransitions, buildPayload, buildRolesPayload,
  buildRemindersPayload, buildTemplateLayout, buildTemplateFromValues, applyTemplate,
  switchType, confirmCopy, parseDateTime, normalizeChannelConfig, normalizePodium
} from '../js/eventEditorModel.js';




delegate('error', {
  'guild.events.icon-fallback': (element) => { element.replaceWith(''); },
  'guild.events.hide-broken-icon': (element) => { element.style.display = 'none'; },
});

let cachedChannelsAndRoles = { channels: [], roles: [] };



let lastEventsLoad = null;



if (typeof document !== 'undefined') {
  document.addEventListener('events:changed', (ev) => {
    const detail = (ev && ev.detail) || {};
    // Route may be guild-events or its manage-events alias: key off the table itself.
    if (!document.querySelector('#events-table tbody')) return;
    if (!lastEventsLoad) return;
    if (detail.guildId && String(detail.guildId) !== String(lastEventsLoad.guildId)) return;
    loadEvents(lastEventsLoad.guildId, lastEventsLoad.filterMode);
  });
}

delegate('click', {
  'guild.events.retry-page': () => renderGuildEvents(),
  'guild.events.new': () => openEventEditorModal(State.currentGuildId, null),
  'guild.events.new-tournament': () => openEventEditorModal(State.currentGuildId, null, { type: 'tournament' }),
  'guild.events.clear-type': () => {
    currentHistoryType = 'all';
    const mode = lastEventsLoad?.filterMode || 'active';
    loadEvents(State.currentGuildId, mode);
  },
  'guild.events.retry-table': () => {
    if (lastEventsLoad) loadEvents(lastEventsLoad.guildId, lastEventsLoad.filterMode);
  },
});

let renderToken = 0;



let currentHistoryType = 'all';

// Deep link from the tournament page's "Edit event": ?guild=<id>&edit=<eventId>&return=/tournament/<id>
function readEditDeepLink() {
  try {
    const q = new URLSearchParams(window.location.search);
    const ret = q.get('return') || '';
    return {
      guild: q.get('guild') || '',
      edit: q.get('edit') || '',
      // Only same-site tournament pages: never an open redirect.
      returnTo: /^\/tournament\/[A-Za-z0-9_-]+$/.test(ret) ? ret : '',
    };
  } catch { return { guild: '', edit: '', returnTo: '' }; }
}

// Opens the editor for a deep link, then sends the user back where they came
// from. If the save turned the event into a non-tournament (or it is gone),
// the tournament page would 404, so fall back to the tournaments list.
function openDeepLinkedEditor(deepLink) {
  try { window.history.replaceState(window.history.state, '', window.location.pathname); } catch { /* keep URL */ }
  return openEventEditorModal(deepLink.guild, deepLink.edit).then(async (result) => {
    if (!deepLink.returnTo) return;
    if (result && result.saved) {
      try {
        const r = await fetch('/api/tournament/' + encodeURIComponent(deepLink.edit), { credentials: 'include', cache: 'no-store' });
        if (r.status === 404) { window.location.assign('/user-events?segment=tournaments'); return; }
      } catch { /* fall through to the tournament page */ }
    }
    window.location.assign(deepLink.returnTo);
  });
}

export async function renderGuildEvents() {
  const container = $('page-content');
  if (!container) return;

  const currentToken = ++renderToken;
  const routeAtStart = State.currentPage;
  container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading event creation system...</p></div>';




  const deepLink = readEditDeepLink();
  // ?create=1 opens the create form straight away, then leaves a clean URL.
  const openCreate = new URLSearchParams(window.location.search).get('create') === '1';
  const guildsResponse = await api('/api/my-guilds');
  if (currentToken !== renderToken || State.currentPage !== routeAtStart) return;

  // Judges and event creators can edit an event without being server admins
  // (the editor checks per-event access). They have no server list here, so
  // open the editor straight away instead of the admin-only page.
  const adminGuilds = Array.isArray(guildsResponse) ? guildsResponse : [];
  if (deepLink.edit && deepLink.guild && !adminGuilds.some(g => g.id === deepLink.guild)) {
    container.innerHTML = '<div class="loading-spinner-wrap"><p>Opening the event editor...</p></div>';
    openDeepLinkedEditor(deepLink);
    return;
  }

  if (guildsResponse === null) {
    container.innerHTML = listErrorHtml({
      title: 'Could not load your servers',
      detail: 'The server list request failed, so this page cannot tell whether you manage any servers. This is usually a restart or a cold start, not a permission change.',
      retryAction: 'guild.events.retry-page',
    });
    return;
  }

  const guilds = Array.isArray(guildsResponse) ? guildsResponse : [];
  if (guilds.length === 0) {
    container.innerHTML = `
      <div class="card demo-card">
        <div class="demo-card-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg></div>
        <h2>No Managed Servers Found</h2>
        <p class="demo-card-desc">Only server admins can manage events for a server.</p>
        <div style="margin-top:12px;"><a href="/user-events" class="btn btn-secondary">Browse events</a></div>
      </div>
    `;
    return;
  }


  if (deepLink.guild && guilds.some(g => g.id === deepLink.guild)) {
    State.currentGuildId = deepLink.guild;
  }
  if (!deepLink.guild && State.user?.role !== 'owner') {
    const profileGuildId = await loadProfileGuildId();
    if (profileGuildId && guilds.some(g => String(g.id) === String(profileGuildId))) {
      State.currentGuildId = profileGuildId;
    }
  }
  if (!State.currentGuildId || !guilds.some(g => g.id === State.currentGuildId)) {
    State.currentGuildId = guilds[0].id;
  }
  cachedGuildsList = guilds;
  let guildId = State.currentGuildId;

  container.innerHTML = '';


  const header = el('div', 'page-header');
  const serverOptionsHtml = guilds.map(g => {
    const displayName = g.name && g.name !== 'Unknown' ? g.name : 'Select a server';
    return `<option value="${escapeHtml(g.id)}" ${g.id === guildId ? 'selected' : ''}>${escapeHtml(displayName)}</option>`;
  }).join('');

  header.innerHTML = `
    <div class="page-header-actions">
      <label class="filter-label" for="event-server-select">Server</label>
      <select id="event-server-select" class="input" style="min-width:200px; font-weight:600;">
        ${serverOptionsHtml}
      </select>
      <button class="btn btn-primary" id="btn-create-event"><i data-lucide="plus"></i> Create event</button>
      <button class="btn btn-secondary" id="btn-create-tournament"><i data-lucide="trophy"></i> Create tournament</button>
    </div>
  `;
  container.appendChild(header);

  const grid = el('div', 'stack');


  const eventsCard = el('div', 'card');
  eventsCard.innerHTML = `
    <div class="card-header">
      <h3 class="card-header-title">Server Events</h3>
      <div class="flex gap-2">
        <button class="btn btn-sm btn-primary" id="filter-tab-active" aria-pressed="true">Upcoming &amp; Active</button>
        <button class="btn btn-sm btn-secondary" id="filter-tab-history" aria-pressed="false">Event History</button>
      </div>
    </div>
    <div id="history-type-tabs" class="flex gap-2" style="display:none; padding:8px 16px; border-bottom:1px solid var(--border); flex-wrap:wrap;" role="group" aria-label="Event type filter">
      <button class="btn btn-sm btn-primary" data-history-type="all" aria-pressed="true">All types</button>
      <button class="btn btn-sm btn-secondary" data-history-type="standard" aria-pressed="false">Standard</button>
      <button class="btn btn-sm btn-secondary" data-history-type="giveaway" aria-pressed="false">Giveaway</button>
      <button class="btn btn-sm btn-secondary" data-history-type="tournament" aria-pressed="false">Tournament</button>
    </div>
    <div class="table-responsive table-responsive-cards">
      <table class="table" id="events-table">
        <thead>
          <tr>
            <th scope="col">Event Title</th>
            <th scope="col">Start Time</th>
            <th scope="col">Signups / Capacity</th>
            <th scope="col">Channel</th>
            <th scope="col">Status</th>
            <th scope="col" style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="6" style="text-align:center; padding:20px;">Loading events...</td></tr>
        </tbody>
      </table>
    </div>
  `;
  grid.appendChild(eventsCard);

  let currentEventFilter = 'active';
  const tabActiveBtn = eventsCard.querySelector('#filter-tab-active');
  const tabHistoryBtn = eventsCard.querySelector('#filter-tab-history');
  const historyTabsEl = eventsCard.querySelector('#history-type-tabs');

  function syncHistoryTypeTabStyles() {
    if (!historyTabsEl) return;
    historyTabsEl.querySelectorAll('button[data-history-type]').forEach(btn => {
      const selected = btn.dataset.historyType === currentHistoryType;
      btn.className = 'btn btn-sm ' + (selected ? 'btn-primary' : 'btn-secondary');
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  tabActiveBtn.addEventListener('click', () => {
    currentEventFilter = 'active';
    currentHistoryType = 'all';
    if (historyTabsEl) historyTabsEl.style.display = 'none';
    syncHistoryTypeTabStyles();
    tabActiveBtn.className = 'btn btn-sm btn-primary';
    tabActiveBtn.setAttribute('aria-pressed', 'true');
    tabHistoryBtn.className = 'btn btn-sm btn-secondary';
    tabHistoryBtn.setAttribute('aria-pressed', 'false');
    loadEvents(guildId, 'active');
  });

  tabHistoryBtn.addEventListener('click', () => {
    currentEventFilter = 'history';
    if (historyTabsEl) historyTabsEl.style.display = 'flex';
    tabActiveBtn.className = 'btn btn-sm btn-secondary';
    tabActiveBtn.setAttribute('aria-pressed', 'false');
    tabHistoryBtn.className = 'btn btn-sm btn-primary';
    tabHistoryBtn.setAttribute('aria-pressed', 'true');
    syncHistoryTypeTabStyles();
    loadEvents(guildId, 'history');
  });

  if (historyTabsEl) {
    historyTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-history-type]');
      if (!btn) return;
      currentHistoryType = btn.dataset.historyType;
      syncHistoryTypeTabStyles();
      loadEvents(guildId, currentEventFilter);
    });
  }


  const templatesCard = el('div', 'card');
  templatesCard.innerHTML = `
    <div class="card-header">
      <h3 class="card-header-title">Event Templates</h3>
      <button class="btn btn-sm btn-secondary" id="btn-create-template"><i data-lucide="layout"></i> New Template</button>
    </div>
    <div class="table-responsive table-responsive-cards">
      <table class="table" id="templates-table">
        <thead>
          <tr>
            <th scope="col">Template Name</th>
            <th scope="col">Roles Preview</th>
            <th scope="col">Count</th>
            <th scope="col" style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="4" style="text-align:center; padding:20px;">Loading templates...</td></tr>
        </tbody>
      </table>
    </div>
  `;
  grid.appendChild(templatesCard);

  const libraryCard = el('div', 'card');
  libraryCard.innerHTML = `
    <div class="card-header">
      <h3 class="card-header-title">Library</h3>
      <button class="btn btn-sm btn-secondary" id="btn-manage-library"><i data-lucide="image"></i> Manage emoji &amp; stickers</button>
    </div>
    <div id="events-library-summary" style="padding:12px 16px;color:var(--text-muted);">Loading library…</div>
  `;
  grid.appendChild(libraryCard);

  container.appendChild(grid);
  initIcons();


  const [chanRoles, allEventsData, tplData] = await Promise.all([
    api(`/api/guild/${guildId}/channels-and-roles`),
    api(`/api/guild/${guildId}/events`),
    api(`/api/guild/${guildId}/event-templates`)
  ]);
  if (currentToken !== renderToken || State.currentPage !== routeAtStart) return;

  cachedChannelsAndRoles = chanRoles || { channels: [], roles: [] };



  loadEvents(guildId, 'active', allEventsData);
  loadTemplates(guildId, tplData || []);


  const serverSelect = $('event-server-select');
  if (serverSelect) {
    serverSelect.addEventListener('change', async (e) => {
      const selectedGuildId = e.target.value;
      State.currentGuildId = selectedGuildId;
      guildId = selectedGuildId;

      const [cRoles, evData, tpData] = await Promise.all([
        api(`/api/guild/${selectedGuildId}/channels-and-roles`),
        api(`/api/guild/${selectedGuildId}/events`),
        api(`/api/guild/${selectedGuildId}/event-templates`)
      ]);
      cachedChannelsAndRoles = cRoles || { channels: [], roles: [] };
      loadEvents(selectedGuildId, 'active', evData);
      loadTemplates(selectedGuildId, tpData || []);
      loadLibrarySummary(selectedGuildId);
    });
  }


  $('btn-create-event')?.addEventListener('click', () => openEventEditorModal(State.currentGuildId, null));
  $('btn-create-tournament')?.addEventListener('click', () => openEventEditorModal(State.currentGuildId, null, { type: 'tournament' }));

  if (deepLink.edit && deepLink.guild === State.currentGuildId) {
    openDeepLinkedEditor(deepLink);
  }
  if (openCreate) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('create');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    } catch { /* keep URL */ }
    openEventEditorModal(State.currentGuildId, null);
  }

  $('btn-create-template')?.addEventListener('click', () => {
    openTemplateEditorModal(State.currentGuildId, null);
  });

  $('btn-manage-library')?.addEventListener('click', () => {
    openEmojiAndStickerPicker('', () => {}, { title: 'Emoji & stickers library', manageMode: true });
  });

  loadLibrarySummary(guildId);
  async function loadLibrarySummary(targetGuildId) {
    const box = document.getElementById('events-library-summary');
    if (!box) return;
    const [all, discordEmojis] = await Promise.all([
      api('/api/stickers').catch(() => null),
      targetGuildId !== 'global' ? api(`/api/emoji/list?guild_id=${encodeURIComponent(targetGuildId)}`).catch(() => null) : Promise.resolve(null),
    ]);
    if (!box.isConnected) return;
    if (!Array.isArray(all) && !discordEmojis) {
      box.innerHTML = '<span role="alert">Could not load the library.</span> <button class="btn btn-secondary btn-sm" type="button" data-library-retry>Retry</button>';
      box.querySelector('[data-library-retry]')?.addEventListener('click', () => loadLibrarySummary(targetGuildId));
      return;
    }
    const items = (all || []).filter((s) => String(s.guild_id) === String(targetGuildId));
    const emojiCount = items.filter((s) => s.kind === 'emoji').length + (discordEmojis?.emojis?.length || 0);
    const stickerCount = items.filter((s) => s.kind !== 'emoji').length;
    box.innerHTML = `<div class="flex gap-2 flex-wrap">
      <span class="chip chip-brand">${emojiCount} emoji</span>
      <span class="chip">${stickerCount} sticker${stickerCount === 1 ? '' : 's'}</span>
      <span class="chip chip-muted">Role icons for events and announcements</span>
    </div>
    <p class="field-hint" style="margin-top:8px;">Uploads are stored per server. Open the library to upload an emoji or remove an uploaded one.</p>`;
  }
}

function formatDateTimeLocal(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${mins}`;
}

// Local time is converted in each viewer's browser; never print the zone
// name or offset, since that hints at a person's region/country.
function getBrowserTimezoneInfo() {
  return 'your local time';
}

async function loadEvents(guildId, filterMode = 'active', preFetched = null) {
  const tbody = document.querySelector('#events-table tbody');
  if (!tbody) return;

  lastEventsLoad = { guildId, filterMode };
  const eventsResponse = preFetched || await api(`/api/guild/${guildId}/events`);


  if (!Array.isArray(eventsResponse)) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center" data-label="" style="padding:20px;">
      <div style="color:var(--danger);font-weight:600;margin-bottom:10px;">Could not load this server's events.</div>
      <button type="button" class="btn btn-secondary btn-sm" data-click="guild.events.retry-table">Retry</button>
    </td></tr>`;
    return;
  }
  const allEvents = eventsResponse;
  const now = Date.now();

  const events = allEvents.filter(ev => {
    const isPast = getItemTimeMs(ev) < now;
    if (filterMode === 'history') {
      if (!(isPast || ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted')) return false;

      if (currentHistoryType !== 'all') {
        const evType = ev.event_type || 'standard';
        if (evType !== currentHistoryType) return false;
      }
      return true;
    }

    if (ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted') return false;
    if (filterMode === 'history' && currentHistoryType !== 'all' && (ev.event_type || 'standard') !== currentHistoryType) return false;
    if (!isPast) return true;
    if (ev.status === 'paused') return false;




    if (ev.recurrence_type && ev.recurrence_type !== 'none') {
      const seriesId = ev.series_id || ev.id;
      const hasFutureSession = allEvents.some(o =>
        o.id !== ev.id &&
        (o.series_id || o.id) === seriesId &&
        (o.start_time || o.timestamp || 0) > now &&
        o.status !== 'completed' && o.status !== 'cancelled' && o.status !== 'deleted'
      );
      return !hasFutureSession;
    }
    return false;
  });

  if (!events || events.length === 0) {
    const filtered = currentHistoryType !== 'all';
    const emptyMsg = filtered
      ? `No ${currentHistoryType} events match this filter.`
      : (filterMode === 'history' ? 'No past event history found for this server.' : 'No upcoming active events found.');
    tbody.innerHTML = `<tr><td colspan="6" class="text-center" data-label="" style="padding:20px;">
      <div style="color:var(--text-muted);margin-bottom:10px;">${emptyMsg}</div>
      ${filtered
        ? '<button type="button" class="btn btn-secondary btn-sm" data-click="guild.events.clear-type">Show all types</button>'
        : '<button type="button" class="btn btn-primary btn-sm" data-click="guild.events.new">Create event</button><button type="button" class="btn btn-secondary btn-sm" data-click="guild.events.new-tournament"><i data-lucide="trophy"></i> Create tournament</button>'}
    </td></tr>`;
    return;
  }


  const orderedEvents = filterMode === 'history'
    ? sortNewestFirst(events)
    : sortSoonestFirst(events);

  tbody.innerHTML = '';
  for (const ev of orderedEvents) {
    const tr = el('tr');
    const startTimeStr = formatBrowserLocalTime(ev.start_time || ev.timestamp);
    const capStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} (Unlimited)`;
    const waitlistStr = ev.waitlist_count > 0 ? ` <span class="badge badge-warning" style="margin-left:4px;">Waitlist: ${ev.waitlist_count}</span>` : '';
    const knownChannel = cachedChannelsAndRoles.channels.find(c => String(c.id) === String(ev.channel_id));
    const channelName = knownChannel?.name || '';

    const isPaused = ev.status === 'paused';
    const isPast = getItemTimeMs(ev) < now;

    let rowTint = '';
    let statusBadgeHtml = '';

    if (ev.status === 'completed') {
      statusBadgeHtml = '<span class="badge badge-success">Completed</span>';
      rowTint = 'row-tint-green';
    } else if (ev.status === 'cancelled') {
      statusBadgeHtml = '<span class="badge badge-danger">Cancelled</span>';
      rowTint = 'row-tint-red';
    } else if (ev.status === 'deleted') {
      statusBadgeHtml = '<span class="badge badge-secondary">Archived</span>';
      rowTint = 'row-tint-gray';
    } else if (isPaused) {
      statusBadgeHtml = '<span class="badge badge-danger">Suspended / Paused</span>';
      rowTint = 'row-tint-red';
    } else if (isPast || filterMode === 'history') {
      statusBadgeHtml = '<span class="badge badge-warning">Past Event</span>';
      rowTint = 'row-tint-yellow';
    } else {
      statusBadgeHtml = `<span class="badge badge-success">${escapeHtml(ev.status)}</span>`;
      rowTint = 'row-tint-green';
    }

    if (rowTint) tr.className = rowTint;

    tr.innerHTML = eventRowHtml(ev, {
      startTimeStr,
      channelName,
      capStr,
      waitlistStr,
      statusBadgeHtml,
      isPaused,
    });
    if (ev.channel_id) {
      const channelCell = tr.querySelector('td[data-label="Channel"]');
      if (channelCell) {
        channelCell.innerHTML = knownChannel?.name
          ? `<span class="badge badge-brand">#${escapeHtml(knownChannel.name)}</span>`
          : `<span class="text-muted" title="${escapeHtml(ev.channel_id)}">Unknown channel</span>`;
      }
    }
    const rosterBtn = tr.querySelector('.btn-roster-event');
    if (rosterBtn) rosterBtn.textContent = 'Roster';
    tbody.appendChild(tr);
  }


  const pauseOrResumeEvent = async (ev) => {
    if (!ev) return;
    const newStatus = ev.status === 'paused' ? 'published' : 'paused';
    const actionName = newStatus === 'paused' ? 'hold/pause' : 'resume';
    if (!(await showOverlayConfirm({
      title: newStatus === 'paused' ? 'Pause this event?' : 'Resume this event?',
      bodyText: `Are you sure you want to ${actionName} "${ev.title}"?`,
      confirmLabel: newStatus === 'paused' ? 'Pause event' : 'Resume event',
    }))) return;

    const res = await api(`/api/guild/${guildId}/events/${ev.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: newStatus })
    });
    if (res && res.success) {
      toast(`Event ${newStatus === 'paused' ? 'paused and put on hold' : 'resumed'}`);
      loadEvents(guildId, filterMode);
    }
  };

  const announceEventAgain = async (ev) => {
    if (!ev) return;
    if (!ev.channel_id) {
      toast('Pick a Discord announcement channel in Edit event first.', 'error');
      return;
    }
    const ok = await showOverlayConfirm({
      title: ev.message_id ? 'Announce this event again?' : 'Announce this event in Discord?',
      bodyText: `Posts the full event embed and buttons for "${ev.title}" in the selected channel.${ev.ping_everyone ? ' This will ping @everyone.' : ''}`,
      confirmLabel: ev.message_id ? 'Announce again' : 'Announce',
    });
    if (!ok) return;
    try {
      const res = await api(`/api/guild/${guildId}/events/${ev.id}/announce`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res && res.success) {
        toast('Announcement posted in Discord');
        loadEvents(guildId, filterMode);
      }
    } catch (err) {
      toast((err && err.message) || 'Could not post the announcement in Discord.', 'error');
    }
  };

  const deleteEvent = async (ev) => {
    const ok = await confirmAction({
      title: 'Delete this event?',
      body: ev
        ? `"${ev.title}" will be removed for everyone signed up. This also removes its sign-ups, roster and pending reminders.`
        : 'This event will be removed for everyone signed up, along with its sign-ups, roster and pending reminders.',
      confirmLabel: 'Delete event',
      danger: true,
    });
    if (!ok) return;
    const res = await api(`/api/guild/${guildId}/events/${ev?.id}`, { method: 'DELETE' });
    if (res && res.success) {
      toast('Event deleted');
      loadEvents(guildId, filterMode);
    }
  };

  tbody.querySelectorAll('.btn-edit-event').forEach(btn => {
    btn.addEventListener('click', () => openEventEditorModal(guildId, btn.dataset.id));
  });

  tbody.querySelectorAll('.btn-roster-event').forEach(btn => {
    btn.addEventListener('click', () => openRosterModal(guildId, btn.dataset.id));
  });

  tbody.querySelectorAll('.btn-event-more').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ev = allEvents.find(item => item.id === btn.dataset.id);
      if (!ev) return;
      const isPaused = ev.status === 'paused';
      const items = [
        { label: isPaused ? 'Resume' : 'Pause', onSelect: () => { void pauseOrResumeEvent(ev); } },
        { label: 'View public roster', onSelect: () => { window.location.assign(`/roster/${encodeURIComponent(ev.id)}`); } },
      ];
      if (ev.event_type === 'tournament') {
        items.push({ label: 'View bracket', onSelect: () => { window.location.assign(`/tournament/${encodeURIComponent(ev.id)}`); } });
      }
      items.push({ label: ev.message_id ? 'Announce again in Discord' : 'Announce in Discord', onSelect: () => { void announceEventAgain(ev); } });
      items.push({ label: 'Delete', danger: true, onSelect: () => { void deleteEvent(ev); } });
      moreMenu(btn, items);
    });
  });
}

const EDITOR_FIELD_MAP = Object.fromEntries(FIELDS.map((f) => [f.id, f]));
const DEFAULT_EMBED_COLOR = defaults().embed_color;
const EDITOR_STEP_LABEL_FALLBACK = {
  basics: 'Basics', details: 'Details', schedule: 'Schedule', signups: 'Signups & roles',
  typeSpecific: 'Tournament and giveaway', channels: 'Channels & announcements', advanced: 'Advanced'
};
const EDITOR_STEPS = [
  { id: 'basics', label: 'Basics', heading: 'Basics', required: true },
  { id: 'details', label: 'Details', heading: 'Details', optional: true },
  { id: 'schedule', label: 'Schedule', heading: 'Schedule', optional: true },
  { id: 'signups', label: 'Signups & roles', heading: 'Signups & roles', optional: true },
  { id: 'typeSpecific', label: 'Tournament and giveaway', heading: 'Tournament and giveaway', optional: true },
  { id: 'channels', label: 'Channels & announcements', heading: 'Channels & announcements', optional: true },
  { id: 'advanced', label: 'Advanced', heading: 'Advanced', optional: true },
];
const EDITOR_PODIUM_INPUT_IDS = { '1st': 'evt-podium-1st', '2nd': 'evt-podium-2nd', '3rd': 'evt-podium-3rd' };
let cachedGuildsList = [];
let cachedProfileGuildIdPromise = null;
function loadProfileGuildId() {
  if (!cachedProfileGuildIdPromise) {
    cachedProfileGuildIdPromise = api('/api/guild-rewards/my-guilds')
      .then((r) => (r && (r.resolvedMainGuildId || r.mainGuildId)) || null)
      .catch(() => null);
  }
  return cachedProfileGuildIdPromise;
}

async function editorRequest(url, { method = 'GET', body } = {}) {
  try {
    const opts = { method, cache: 'no-store', credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) return { ok: false, status: res.status, data, error: (data && data.error) || `HTTP ${res.status}` };
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e && e.message) || 'Network error' };
  }
}

function editorFieldMeta(id) { return EDITOR_FIELD_MAP[id] || null; }
function deepCloneValues(value) {
  try { return JSON.parse(JSON.stringify(value)); } catch { return { ...value }; }
}
function validHexColor(value) { return /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim()); }
function toBooleanFlagValue(value) { return value === true || value === 1 || value === '1' || value === 'true'; }
function parseJsonValue(raw) {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}
function displayStatusValue(raw) {
  const s = String(raw || '').toLowerCase();
  if (['active', 'in_progress', 'open'].includes(s)) return 'published';
  return s || 'published';
}
function statusTextFor(s) {
  return { published: 'Published', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled', deleted: 'Deleted' }[String(s || '').toLowerCase()] || String(s || 'Published');
}
function parsePodiumValue(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  let val = raw;
  if (typeof val === 'string') { try { val = JSON.parse(val); } catch { return null; } }
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const out = { '1st': String(val['1st'] || ''), '2nd': String(val['2nd'] || ''), '3rd': String(val['3rd'] || '') };
  return (out['1st'] || out['2nd'] || out['3rd']) ? out : null;
}
function formatCustomMessagesForInput(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return JSON.stringify(parsed, null, 2);
    } catch { /* keep raw */ }
    return raw;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    try { return JSON.stringify(raw, null, 2); } catch { return ''; }
  }
  return '';
}
function parseEventWinnerList(ev) {
  if (!ev) return [];
  for (const src of [ev.winners, ev.winners_json]) {
    if (src === null || src === undefined || src === '') continue;
    let val = src;
    if (typeof src === 'string') { try { val = JSON.parse(src); } catch { continue; } }
    if (Array.isArray(val)) return val;
  }
  return [];
}
function winnerDisplayLabel(w) {
  if (w && typeof w === 'object') return w.username || w.display || w.user_id || w.userId || 'Winner';
  return String(w ?? 'Winner');
}
function normalizeRoleRowsFromServer(rows) {
  return (Array.isArray(rows) ? rows : []).map((raw) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      guild_role_id: r.guild_role_id ? String(r.guild_role_id) : null,
      name: String(r.name || ''),
      emoji: String(r.emoji || ''),
      max_slots: Math.max(0, parseInt(r.max_slots ?? r.max, 10) || 0)
    };
  });
}
function normalizeCustomFieldRowsFromServer(fields) {
  return (Array.isArray(fields) ? fields : []).map((raw, idx) => {
    const f = raw && typeof raw === 'object' ? raw : {};
    let opts = f.options !== undefined ? f.options : f.options_json;
    if (typeof opts === 'string') { try { opts = JSON.parse(opts); } catch { opts = []; } }
    if (!Array.isArray(opts)) opts = [];
    const vrRaw = f.validation_rules !== undefined ? f.validation_rules : f.validation_rules_json;
    let vrStr = '{}';
    if (typeof vrRaw === 'string' && vrRaw.trim()) vrStr = vrRaw;
    else if (vrRaw && typeof vrRaw === 'object') vrStr = JSON.stringify(vrRaw, null, 2);
    const row = {
      label: String(f.label || ''),
      field_type: ['text', 'textarea', 'number', 'select'].includes(f.field_type) ? f.field_type : 'text',
      required: toBooleanFlagValue(f.required),
      options: opts.map((x) => String(x ?? '')).filter((x) => x !== ''),
      field_key: String(f.field_key || `field_${idx}`),
      validation_rules: vrStr
    };
    if (f.id !== undefined && f.id !== null && f.id !== '') row.id = f.id;
    return row;
  });
}
function normalizeReminderRowsFromServer(rows) {
  return (Array.isArray(rows) ? rows : []).map((raw) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const status = String(r.status || '').toLowerCase();
    const sent = status === 'sent' || Boolean(r.sent_at);
    const row = {
      remind_at: r.remind_at ? formatDateTimeLocal(r.remind_at) : '',
      target_role_id: r.target_role_id || null,
      status,
      sent_at: r.sent_at || null,
      sent
    };
    if (r.id !== undefined && r.id !== null && r.id !== '') row.id = r.id;
    return row;
  });
}
function fallbackCanManageGuild(guildId) {
  const user = State.user || {};
  if (user.role === 'owner') return true;
  if (user.role === 'server_admin') {
    const managed = Array.isArray(user.managedGuilds) ? user.managedGuilds.map(String) : [];
    if (managed.length === 0) return true;
    return managed.includes(String(guildId));
  }
  return false;
}
async function loadEditorBootstrap(guildId, eventId) {
  const out = {
    details: null,
    channelsAndRoles: null,
    templates: null,
    roleLibrary: null,
    canManageGuild: fallbackCanManageGuild(guildId),
    missing: {},
    matches: []
  };
  if (eventId) {
    const detailRes = await editorRequest(`/api/guild/${guildId}/events/${eventId}`);
    if (detailRes.ok && detailRes.data && detailRes.data.event) {
      const d = detailRes.data;
      out.details = d;
      if (d.channelsAndRoles && Array.isArray(d.channelsAndRoles.channels)) out.channelsAndRoles = d.channelsAndRoles;
      else out.missing.channelsAndRoles = true;
      if (Array.isArray(d.templates)) out.templates = d.templates;
      else out.missing.templates = true;
      if (Array.isArray(d.roleLibrary)) out.roleLibrary = d.roleLibrary;
      else out.missing.roleLibrary = true;
      if (typeof d.canManageGuild === 'boolean') out.canManageGuild = d.canManageGuild;
      else { out.missing.canManageGuild = true; out.canManageGuild = false; }
    }
  }
  const jobs = [];
  if (!out.channelsAndRoles) {
    jobs.push(editorRequest(`/api/guild/${guildId}/channels-and-roles`).then((r) => {
      if (r.ok && r.data && Array.isArray(r.data.channels)) { out.channelsAndRoles = r.data; delete out.missing.channelsAndRoles; }
      else out.missing.channelsAndRoles = true;
    }));
  }
  if (!out.templates) {
    jobs.push(editorRequest(`/api/guild/${guildId}/event-templates`).then((r) => {
      if (r.ok && Array.isArray(r.data)) { out.templates = r.data; delete out.missing.templates; }
      else out.missing.templates = true;
    }));
  }
  if (!out.roleLibrary) {
    jobs.push(editorRequest(`/api/guild/${guildId}/event-guild-roles`).then((r) => {
      if (r.ok && Array.isArray(r.data)) { out.roleLibrary = r.data; delete out.missing.roleLibrary; }
      else out.missing.roleLibrary = true;
    }));
  }
  await Promise.all(jobs);
  if (!out.channelsAndRoles) out.channelsAndRoles = { channels: [], roles: [] };
  if (!out.templates) out.templates = [];
  if (!out.roleLibrary) out.roleLibrary = [];
  if (eventId && out.details) {
    const ev = out.details.event || {};
    if ((ev.event_type || 'standard') === 'tournament') {
      const tRes = await editorRequest(`/api/tournament/${eventId}`);
      if (tRes.ok && tRes.data && Array.isArray(tRes.data.matches)) out.matches = tRes.data.matches;
    }
  }
  return out;
}
function buildInitialEditorValues(bootstrap, mode, createType = 'standard') {
  const libRows = (bootstrap.roleLibrary || []).map((r) => ({ id: r.id, name: r.name || '', emoji: r.emoji || '', color: r.color || '' }));
  if (mode === 'create' || !bootstrap.details || !bootstrap.details.event) {
    const type = EVENT_TYPES.includes(createType) ? createType : 'standard';
    const v = defaults(type, { now: Date.now() });
    v.role_library = libRows;
    v.template_name = `${TYPE_LABELS[type]} template`;
    v.template_roles = [];
    return v;
  }
  const details = bootstrap.details;
  const ev = details.event || {};
  const type = EVENT_TYPES.includes(ev.event_type) ? ev.event_type : 'standard';
  const v = defaults(type);
  v.title = ev.title || '';
  v.description = ev.description || '';
  v.template_id = ev.template_id || null;
  v.status = displayStatusValue(ev.status);
  v.start_time = formatDateTimeLocal(ev.start_time || ev.timestamp) || v.start_time;
  let dH = 0;
  let dM = 0;
  if (ev.end_time) {
    const startMs = parseDateTime(ev.start_time || ev.timestamp);
    const endMs = parseDateTime(ev.end_time);
    if (startMs !== null && endMs !== null && endMs > startMs) {
      const total = Math.round((endMs - startMs) / 60000);
      dH = Math.floor(total / 60);
      dM = total % 60;
    }
  }
  v.duration_hours = dH;
  v.duration_minutes = dM;
  v.end_time = ev.end_time ? formatDateTimeLocal(ev.end_time) : null;
  v.reg_open_time = ev.reg_open_time ? formatDateTimeLocal(ev.reg_open_time) : null;
  v.reg_close_time = ev.reg_close_time ? formatDateTimeLocal(ev.reg_close_time) : null;
  v.recurrence_type = ev.recurrence_type || 'none';
  const recDays = parseJsonValue(ev.recurrence_days);
  v.recurrence_days = Array.isArray(recDays) ? recDays.map(String) : [];
  const weeks = Number(ev.recurrence_weeks) || 0;
  v.recurrence_weeks = weeks;
  v.recurrence_weeks_indefinite = weeks === 0;
  v.recurrence_indefinite = weeks === 0;
  v.apply_to = 'series';
  const maxP = Number(ev.max_participants) || 0;
  v.max_participants = maxP > 0 ? maxP : 0;
  v.max_participants_unlimited = !(maxP > 0);
  v.allow_waitlist = ev.allow_waitlist !== 0 && ev.allow_waitlist !== false;
  v.require_approval = Boolean(ev.require_approval);
  v.roles = normalizeRoleRowsFromServer(details.eventRoles || details.event_roles || []);
  v.custom_fields = normalizeCustomFieldRowsFromServer(details.customFields || details.custom_fields || []);
  v.role_library = libRows;
  v.reward = ev.reward || '';
  v.winner_count = Math.max(1, Number(ev.winner_count) || 1);
  v.tournament_format = ['1v1', '1v1v1', '3v3'].includes(ev.tournament_format) ? ev.tournament_format : '1v1';
  v.team_mode = ev.team_mode === 'fixed' ? 'fixed' : 'random';
  v.max_lives = Number(ev.max_lives) > 0 ? Number(ev.max_lives) : 1;
  v.placement_mode = ev.placement_mode === 'none' ? 'none' : 'podium_only';
  v.judges = (Array.isArray(details.judges) ? details.judges : [])
    .map((j) => (j && typeof j === 'object') ? String(j.user_id ?? j.id ?? j) : String(j))
    .filter(Boolean);
  v.podium_json = parsePodiumValue(ev.podium_json ?? details.podium ?? null);
  v.channel_id = ev.channel_id || '';
  v.auto_role_id = ev.auto_role_id || null;
  v.auto_channel_type = ['none', 'thread', 'channel'].includes(ev.auto_channel_type) ? ev.auto_channel_type : 'none';
  v.channel_config = normalizeChannelConfig(ev.channel_config);
  v.banner_url = ev.banner_url || null;
  v.embed_color = validHexColor(ev.embed_color) ? String(ev.embed_color).trim() : DEFAULT_EMBED_COLOR;
  v.ping_everyone = toBooleanFlagValue(ev.ping_everyone);
  v.reminders = normalizeReminderRowsFromServer(details.reminders || []);
  v.custom_messages_json = formatCustomMessagesForInput(ev.custom_messages_json);
  v.template_roles = v.roles.map((r) => ({ name: r.name, emoji: r.emoji, max: r.max_slots || 0, required: false }));
  v.template_name = `${v.title || TYPE_LABELS[type]} template`;
  v._autoTemplateTitle = v.title || '';
  v.include_settings_in_template = true;
  return v;
}

export async function openEventEditorModal(guildId, eventId = null, options = {}) {
  const opts = options || {};
  const initialGuildId = guildId || State.currentGuildId;
  if (!initialGuildId) {
    toast('Choose a server first.', 'error');
    return { saved: false, eventId: null };
  }
  let currentGuildId = String(initialGuildId);
  let currentEventId = eventId ? String(eventId) : null;
  let mode = currentEventId ? 'edit' : 'create';

  let guildServers = Array.isArray(opts.guilds)
    ? opts.guilds.filter((g) => g && g.id)
    : cachedGuildsList.slice();
  // New events/tournaments can only be created in the guild selected on
  // the user's profile; the server picker is locked to it (owners exempt).
  if (!currentEventId && State.user?.role !== 'owner') {
    const profileGuildId = await loadProfileGuildId();
    const profileServer = profileGuildId
      ? guildServers.find((g) => String(g.id) === String(profileGuildId))
      : null;
    if (profileServer) {
      guildServers = [profileServer];
      currentGuildId = String(profileGuildId);
    }
  }

  const bootstrap = await loadEditorBootstrap(currentGuildId, currentEventId);
  if (currentEventId && !bootstrap.details) {
    toast('Could not load this event.', 'error');
    return { saved: false, eventId: currentEventId };
  }

  let values = buildInitialEditorValues(bootstrap, mode, opts.type);
  const TYPE_NOUN = { standard: 'event', giveaway: 'giveaway', tournament: 'tournament' };
  const editorHeading = () => `${mode === 'edit' ? 'Edit' : 'Create'} ${TYPE_NOUN[values && values.event_type] || 'event'}`;
  const titlePlaceholder = () => ({
    tournament: 'Weekly 3v3 Cup',
    giveaway: 'Weekend Gold Giveaway',
  })[values && values.event_type] || 'Weekly Server Raid / Community Night';
  let originalValues = deepCloneValues(values);
  let baselineValues = JSON.stringify(values);
  let dirty = false;
  let serverEvent = bootstrap.details ? bootstrap.details.event : null;
  let participants = bootstrap.details && Array.isArray(bootstrap.details.participants) ? bootstrap.details.participants : [];
  let formResponses = bootstrap.details && Array.isArray(bootstrap.details.formResponses) ? bootstrap.details.formResponses : [];
  let matches = Array.isArray(bootstrap.matches) ? bootstrap.matches : [];
  let channelsAndRoles = bootstrap.channelsAndRoles || { channels: [], roles: [] };
  let templates = Array.isArray(bootstrap.templates) ? bootstrap.templates : [];
  let missing = bootstrap.missing || {};
  let canManageGuild = Boolean(bootstrap.canManageGuild);
  let phase = mode === 'edit' ? computePhase({ event: serverEvent, participants, matches }) : 'P0';
  let originalJudges = Array.isArray(values.judges) ? values.judges.slice() : [];
  let rolesSnapshot = JSON.stringify(buildRolesPayload(values, { applyTo: 'series' }).roles);
  let remindersSnapshot = JSON.stringify(buildRemindersPayload(values).reminders);
  // Basics holds the required fields only; every other step is optional.
  let stepIndex = 0;
  let errors = [];
  let saveError = '';
  let failedSection = null;
  let saving = false;
  let judgeInputError = '';
  let judgeAddHint = '';
  let templateWarnings = '';
  let pendingRolesWrite = false;
  let pendingRemindersWrite = false;
  let summaryExpanded = false;
  let settled = false;
  let resolver = null;
  const resultPromise = new Promise((resolve) => { resolver = resolve; });
  function resolveResult(result) {
    if (settled) return;
    settled = true;
    resolver(result);
  }
  let cleanupModalEnhance = null;

  function serverNameFor(gid) {
    const fromOpts = (Array.isArray(opts.guilds) ? opts.guilds : []).find((g) => g && String(g.id) === String(gid));
    if (fromOpts) return fromOpts.name || fromOpts.id;
    const fromCached = guildServers.find((g) => g && String(g.id) === String(gid));
    if (fromCached) return fromCached.name || fromCached.id;
    if (opts.serverName) return opts.serverName;
    return `Server ${gid}`;
  }
  function subtitleText() {
    return `${serverNameFor(currentGuildId)} - ${TYPE_LABELS[values.event_type] || 'Standard'}`;
  }
  function markDirty() { dirty = true; }
  function isDirty() { return dirty || JSON.stringify(values) !== baselineValues; }
  function activeRegistrations() {
    return participants.filter((p) => !p || typeof p !== 'object' || String(p.status || '').toLowerCase() !== 'declined');
  }
  function approvedParticipants() {
    return activeRegistrations().filter((p) => String((p && p.approval_status) || 'approved').toLowerCase() === 'approved');
  }
  function acceptedPoolCount() {
    return participants.filter((p) => p && String(p.status || '').toLowerCase() === 'accepted' && String((p && p.approval_status) || 'approved').toLowerCase() === 'approved').length;
  }
  function registrantsForRole(name) {
    if (!name) return 0;
    return activeRegistrations().filter((p) => p && String(p.role_selected || '') === String(name)).length;
  }
  function savedAnswersForField(field) {
    if (!field || !field.id) return 0;
    return formResponses.filter((r) => r && String(r.field_id) === String(field.id)).length;
  }
  function endMsFromValues(v) {
    const s = parseDateTime(v.start_time);
    const h = Number(v.duration_hours);
    const m = Number(v.duration_minutes);
    if (s === null || !Number.isFinite(h) || !Number.isFinite(m)) return null;
    const dur = (h * 60 + m) * 60000;
    return dur > 0 ? s + dur : null;
  }
  function podiumShown() {
    return mode === 'edit' && values.event_type === 'tournament' && (phase === 'P3' || phase === 'P4');
  }
  function isApplyToShown() {
    return mode === 'edit' && values.recurrence_type && values.recurrence_type !== 'none';
  }
  function podiumHasValue(raw) {
    const obj = parsePodiumValue(raw);
    return Boolean(obj && (obj['1st'] || obj['2nd'] || obj['3rd']));
  }
  function isPodiumChanged() {
    const cur = normalizePodium(values.podium_json || {});
    const orig = normalizePodium(originalValues.podium_json ?? (serverEvent && serverEvent.podium_json) ?? {});
    return JSON.stringify(cur) !== JSON.stringify(orig);
  }
  function terminalReadOnly() {
    if (phase !== 'P4') return false;
    const completedTournamentPodium = values.event_type === 'tournament' && serverEvent && serverEvent.status === 'completed' && isPodiumChanged();
    return !completedTournamentPodium;
  }
  function hasWinnersDrawn() { return parseEventWinnerList(serverEvent).length > 0; }
  function templateCanApply() {
    return mode === 'edit' && (phase === 'P0' || phase === 'P1') && activeRegistrations().length === 0 && !hasWinnersDrawn();
  }
  function durationChangedFromOriginal() {
    return endMsFromValues(values) !== endMsFromValues(originalValues);
  }
  function seriesForcedThis() {
    if (!bootstrap.details) return false;
    if (bootstrap.details.seriesForcedThis === true || bootstrap.details.forceApplyToThis === true) return true;
    return false;
  }
  function validationCtx() {
    return {
      now: Date.now(),
      mode,
      phase,
      original: originalValues,
      originalEvent: serverEvent,
      originalStatus: serverEvent ? serverEvent.status : undefined,
      currentStatus: serverEvent ? serverEvent.status : undefined,
      bracketStarted: phase === 'P3',
      eventType: values.event_type,
      existingMaxLives: serverEvent ? serverEvent.max_lives : undefined,
      originalMaxLives: serverEvent ? serverEvent.max_lives : undefined,
      originalEndMs: endMsFromValues(originalValues),
      endChanged: durationChangedFromOriginal(),
      seriesForcedThis: seriesForcedThis(),
      roleLibrary: values.role_library || []
    };
  }
  function lockCtx() {
    const curStart = parseDateTime(values.start_time);
    const durMins = (Number(values.duration_hours) || 0) * 60 + (Number(values.duration_minutes) || 0);
    const curEnd = curStart !== null && durMins > 0 ? curStart + durMins * 60000 : null;
    const origEnd = endMsFromValues(originalValues);
    const endChanged = curEnd !== origEnd;
    const existingPodium = podiumHasValue(originalValues.podium_json ?? (serverEvent && serverEvent.podium_json));
    const podiumChanged = isPodiumChanged();
    const regCloseMs = values.reg_close_time ? parseDateTime(values.reg_close_time) : null;
    const regCloseChanged = String(values.reg_close_time || '') !== String(originalValues.reg_close_time || '');
    const approved = approvedParticipants().length;
    const capacityLower = values.max_participants_unlimited !== true && Number(values.max_participants) >= 0 && Number(values.max_participants) < approved;
    const roleLower = (values.roles || []).some((r) => Number(r.max_slots) > 0 && Number(r.max_slots) < registrantsForRole(r.name));
    const currentStatus = displayStatusValue(serverEvent ? serverEvent.status : '');
    const desiredStatus = String(values.status || '').toLowerCase();
    return {
      values,
      mode,
      isEdit: mode === 'edit',
      phase,
      eventType: values.event_type,
      type: values.event_type,
      status: serverEvent ? serverEvent.status : undefined,
      currentStatus: serverEvent ? serverEvent.status : undefined,
      originalStatus: serverEvent ? serverEvent.status : undefined,
      original: serverEvent,
      originalEvent: serverEvent,
      eventId: currentEventId,
      completed: Boolean(serverEvent && serverEvent.status === 'completed'),
      cancelled: Boolean(serverEvent && ['cancelled', 'deleted'].includes(serverEvent.status)),
      completedTournament: values.event_type === 'tournament' && Boolean(serverEvent && serverEvent.status === 'completed'),
      selectedRoleRegistrants: 0,
      selectedRoleCount: 0,
      savedFieldAnswers: 0,
      existingPodium,
      hasExistingPodium: existingPodium,
      replacingPodium: existingPodium && podiumChanged,
      lowerCapacity: capacityLower,
      capacityBelowApproved: capacityLower,
      lowerRoleSlots: roleLower,
      roleSlotsBelowAssigned: roleLower,
      closeInPast: phase === 'P2' && regCloseChanged && regCloseMs !== null && regCloseMs <= Date.now(),
      regCloseInPast: regCloseChanged && regCloseMs !== null && regCloseMs <= Date.now(),
      pausing: currentStatus === 'published' && desiredStatus === 'paused',
      desiredStatus,
      posted: Boolean(serverEvent && (serverEvent.message_id || serverEvent.discord_message_id || serverEvent.embed_message_id)),
      channelChanged: String(values.channel_id || '') !== String(originalValues.channel_id || ''),
      templateReplaces: false,
      existingRecurrenceType: serverEvent ? serverEvent.recurrence_type : undefined,
      bracketStarted: phase === 'P3',
      endChanged,
      originalEndMs: origEnd
    };
  }

  const backdrop = el('div', 'modal-backdrop');
  const modal = el('div', 'modal modal-lg modal-event-editor');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `
    <div class="modal-header">
      <div>
        <h2 class="modal-title" id="evt-editor-title">${editorHeading()}</h2>
        <p class="evt-modal-subtitle" id="evt-editor-subtitle"></p>
      </div>
      <button type="button" class="modal-close" id="editor-close-x" aria-label="Close">✕</button>
    </div>
    <div class="modal-body">
      <form id="event-editor-form" class="event-editor-steps" novalidate>
        <nav class="event-editor-stepper" id="evt-stepper" aria-label="Event editor steps"></nav>
        <div id="evt-save-error" class="evt-save-error" role="alert" hidden></div>
        <div id="evt-step-container"></div>
        <div class="event-editor-footer sticky-footer">
          <div class="evt-footer-left">
            <button type="button" class="btn btn-secondary" id="evt-save-template">Save as template</button>
            <span class="field-hint evt-footer-hint" id="evt-save-template-hint" hidden>Server admins only</span>
          </div>
          <div class="evt-footer-right">
            <span class="field-hint evt-footer-hint" id="evt-terminal-hint" hidden>No changes can be saved.</span>
            <button type="button" class="btn btn-secondary" id="evt-back">Back</button>
            <button type="button" class="btn btn-secondary" id="evt-next">Next</button>
            <button type="submit" class="btn btn-primary" id="evt-save">Save</button>
          </div>
        </div>
      </form>
    </div>
  `;
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  function currentLocks() {
    return getFieldLocks(phase, lockCtx());
  }
  function errFor(fieldId, path) {
    if (path) {
      const exact = errors.find((e) => e.fieldId === fieldId && e.path === path);
      if (exact) return exact;
      return errors.find((e) => e.fieldId === fieldId && e.path === fieldId);
    }
    return errors.find((e) => e.fieldId === fieldId);
  }
  function errorHtmlFor(fieldId, id, path) {
    const err = errFor(fieldId, path);
    return err ? `<div class="field-error evt-field-error" id="${id}-error" role="alert">${escapeHtml(err.message)}</div>` : '';
  }
  function ariaFor(fieldId, id, path, hintRendered) {
    const err = errFor(fieldId, path);
    const ids = [];
    if (hintRendered) ids.push(`${id}-hint`);
    if (err) ids.push(`${id}-error`);
    let out = '';
    if (ids.length) out += ` aria-describedby="${ids.join(' ')}"`;
    if (err) out += ' aria-invalid="true"';
    return out;
  }
  function fieldLock(fieldId) {
    const locks = currentLocks();
    return locks[fieldId] || { state: 'edit', locked: false, confirm: false, reason: null };
  }
  function reasonHtml(reason) {
    return reason ? `<p class="field-lock-reason">${escapeHtml(reason)}</p>` : '';
  }
  function lockReasonFor(fieldId, overrides = {}) {
    return lockReason(fieldId, phase, { ...lockCtx(), ...overrides });
  }
  function renderHeader() {
    const title = modal.querySelector('#evt-editor-title');
    if (title) title.textContent = editorHeading();
    const sub = modal.querySelector('#evt-editor-subtitle');
    if (sub) sub.textContent = subtitleText();
  }
  function renderSaveError() {
    const banner = modal.querySelector('#evt-save-error');
    if (!banner) return;
    if (saveError) { banner.hidden = false; banner.textContent = saveError; }
    else { banner.hidden = true; banner.textContent = ''; }
  }
  function failedStepForSection(section) {
    if (section === 'roles') return 'signups';
    if (section === 'reminders') return 'advanced';
    if (section === 'judges') return 'typeSpecific';
    return null;
  }
  function editorStepIdForError(err) {
    if (!err) return 'basics';
    if (['E1', 'B1', 'B4', 'S1'].includes(err.fieldId)) return 'basics';
    if (['B2', 'B3'].includes(err.fieldId)) return 'details';
    return err.step || 'basics';
  }
  function validateEditorStep(stepId) {
    const ctx = validationCtx();
    if (stepId === 'basics') {
      const stepErrors = [
        ...validateStep('type', values, ctx).errors,
        ...validateStep('basics', values, ctx).errors,
        ...validateStep('schedule', values, ctx).errors.filter((e) => e.fieldId === 'S1'),
      ];
      return { valid: stepErrors.length === 0, errors: stepErrors };
    }
    if (stepId === 'details') return { valid: true, errors: [] };
    return validateStep(stepId, values, ctx);
  }
  function renderStepper() {
    const nav = modal.querySelector('#evt-stepper');
    if (!nav) return;
    const failedStep = failedStepForSection(failedSection);
    const first = EDITOR_STEPS[0];
    const firstActive = stepIndex === 0;
    const firstCls = `evt-step${firstActive ? ' is-active' : ''}${failedStep === first.id ? ' has-error' : ''}`;
    const firstBtn = `<button type="button" class="${firstCls}" data-step-index="0" data-step-id="${escapeHtml(first.id)}"${firstActive ? ' aria-current="step"' : ''}>1. ${escapeHtml(first.label)}</button>`;
    const more = EDITOR_STEPS.slice(1).map((s, i) => {
      const idx = i + 1;
      const active = idx === stepIndex;
      const complete = idx < stepIndex;
      const cls = `evt-step${active ? ' is-active' : ''}${complete ? ' is-complete' : ''}${failedStep === s.id ? ' has-error' : ''}`;
      const label = EDITOR_STEP_LABEL_FALLBACK[s.id] || s.label;
      return `<button type="button" class="${cls}" data-step-index="${idx}" data-step-id="${escapeHtml(s.id)}"${active ? ' aria-current="step"' : ''}>${escapeHtml(`${idx + 1}. ${label} (optional)`)}</button>`;
    }).join('');
    nav.innerHTML = `${firstBtn}<div class="evt-more-options" role="group" aria-label="More options"><span class="evt-more-options-label">More options</span>${more}</div>`;
  }
  function updateFooter() {
    const backBtn = modal.querySelector('#evt-back');
    const nextBtn = modal.querySelector('#evt-next');
    const saveBtn = modal.querySelector('#evt-save');
    const tplBtn = modal.querySelector('#evt-save-template');
    const tplHint = modal.querySelector('#evt-save-template-hint');
    const terminalHint = modal.querySelector('#evt-terminal-hint');
    if (backBtn) {
      backBtn.hidden = stepIndex === 0;
      backBtn.disabled = saving || stepIndex === 0;
    }
    if (nextBtn) {
      nextBtn.hidden = stepIndex === EDITOR_STEPS.length - 1;
      nextBtn.disabled = saving || stepIndex === EDITOR_STEPS.length - 1;
    }
    if (tplBtn) tplBtn.disabled = saving || !canManageGuild;
    if (tplHint) tplHint.hidden = canManageGuild;
    const readOnly = terminalReadOnly();
    const basicsValid = validateEditorStep('basics').valid;
    if (saveBtn) {
      saveBtn.disabled = saving || readOnly || (stepIndex === 0 && !basicsValid);
      saveBtn.textContent = saving ? 'Saving...' : (stepIndex === 0 ? (mode === 'create' ? 'Save event' : 'Save changes') : 'Save');
    }
    if (terminalHint) terminalHint.hidden = !readOnly;
  }
  function focusFirstInvalid(errList) {
    if (!errList || !errList.length) return;
    const err = errList[0];
    const nodes = Array.from(modal.querySelectorAll('[data-field-path], [data-field-id]'));
    let target = null;
    for (const node of nodes) {
      if (err.path && node.dataset.fieldPath === err.path) { target = node; break; }
    }
    if (!target) {
      for (const node of nodes) {
        if (!node.dataset.fieldPath && node.dataset.fieldId === err.fieldId) { target = node; break; }
      }
    }
    if (!target) {
      for (const node of nodes) {
        if (node.dataset.fieldId === err.fieldId) { target = node; break; }
      }
    }
    if (!target) return;
    let focusEl = target;
    if (target.getAttribute('role') === 'radiogroup' || target.tagName === 'DIV') {
      const checked = target.querySelector('[role="radio"][aria-checked="true"]:not([disabled]), input:checked:not([disabled])');
      const first = checked || target.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
      if (first) focusEl = first;
    }
    try { focusEl.focus({ preventScroll: false }); } catch { /* noop */ }
  }
  function renderStep() {
    const container = modal.querySelector('#evt-step-container');
    if (!container) return;
    const stepId = EDITOR_STEPS[stepIndex].id;
    let html = '';
    if (stepId === 'basics') html = renderBasicsStep();
    else if (stepId === 'details') html = renderDetailsStep();
    else if (stepId === 'schedule') html = renderScheduleStep();
    else if (stepId === 'signups') html = renderSignupsStep();
    else if (stepId === 'typeSpecific') html = renderTypeSpecificStep();
    else if (stepId === 'channels') html = renderChannelsStep();
    else if (stepId === 'advanced') html = renderAdvancedStep();
    const failedStep = failedStepForSection(failedSection);
    const failedBanner = failedStep === stepId
      ? `<div class="evt-section-error" role="alert">Failed to save ${escapeHtml(failedSection)}. Press Save to retry.</div>`
      : '';
    const heading = stepId === 'typeSpecific' ? stepHeading('typeSpecific', values.event_type) : (EDITOR_STEPS[stepIndex].heading || EDITOR_STEPS[stepIndex].label);
    const summaryHtml = errors.length
      ? `<div class="form-panel form-panel-danger evt-error-summary" id="evt-error-summary" role="alert"><div class="form-panel-title">Fix these fields before continuing</div><ul>${errors.map((e) => `<li>${escapeHtml(e.message)}</li>`).join('')}</ul></div>`
      : '';
    container.innerHTML = `
      <section class="form-section event-editor-step" data-editor-step="${escapeHtml(stepId)}" aria-labelledby="evt-step-heading">
        <div class="form-section-header">
          <h3 class="form-section-title" id="evt-step-heading">${escapeHtml(heading)}</h3>
        </div>
        ${failedBanner}
        ${summaryHtml}
        ${html}
      </section>
    `;
    bindStepEvents(stepId);
  }
  function renderAll() {
    renderHeader();
    renderStepper();
    renderStep();
    renderSaveError();
    updateFooter();
  }

  function placeholderDescription() {
    if (values.event_type === 'giveaway') return 'How to enter and when winners are drawn';
    if (values.event_type === 'tournament') return 'Rules, check-in instructions, match format';
    return 'What happens, where to meet, what to bring';
  }
  function optionsHtmlFromMeta(fieldId, selected) {
    const meta = editorFieldMeta(fieldId);
    return (meta && Array.isArray(meta.options) ? meta.options : []).map((o) => {
      const val = String(o.value);
      const sel = String(selected ?? '') === val ? ' selected' : '';
      return `<option value="${escapeHtml(val)}"${sel}>${escapeHtml(o.label || val)}</option>`;
    }).join('');
  }
  function renderTypeStep() {
    const meta = editorFieldMeta('E1') || {};
    const lock = fieldLock('E1');
    const disabled = lock.locked ? ' disabled' : '';
    const cards = (meta.options || []).map((o) => {
      const checked = values.event_type === o.value;
      return `<button type="button" class="evt-type-card" role="radio" aria-checked="${checked ? 'true' : 'false'}" data-type-value="${escapeHtml(o.value)}"${disabled}>
        <span class="evt-type-card-title">${escapeHtml(o.label)}</span>
        <span class="evt-type-card-desc">${escapeHtml(o.description || '')}</span>
      </button>`;
    }).join('');
    const err = errFor('E1');
    return `
      <div class="evt-type-cards" id="evt-type" role="radiogroup" aria-label="Event type" data-field-id="E1"${err ? ' aria-describedby="evt-type-error" aria-invalid="true"' : ''}>
        ${cards}
      </div>
      ${reasonHtml(lock.reason)}
      ${errorHtmlFor('E1', 'evt-type')}
    `;
  }
  function renderBasicsStep() {
    const lockB1 = fieldLock('B1');
    const lockB4 = fieldLock('B4');
    const lockS1 = fieldLock('S1');
    let guildFieldHtml = '';
    if (mode === 'create' && guildServers.length > 1) {
      const optsHtml = guildServers.map((g) => `<option value="${escapeHtml(g.id)}"${String(g.id) === String(currentGuildId) ? ' selected' : ''}>${escapeHtml(g.name || g.id)}</option>`).join('');
      guildFieldHtml = `
        <div class="form-group evt-guild-selector">
          <label class="form-label" for="evt-guild-select">Server</label>
          <select class="input" id="evt-guild-select" name="guild_id">${optsHtml}</select>
          <span class="field-hint" id="evt-guild-select-hint">Changing the server reloads its channels, roles and templates.</span>
        </div>`;
    }
    const statusLockReason = lockB4.reason || '';
    let statusControl = '';
    if (mode === 'edit' && phase === 'P4') {
      const label = statusTextFor(serverEvent ? serverEvent.status : values.status);
      statusControl = `<div class="evt-status-readonly"><span class="badge">${escapeHtml(label)}</span></div>`;
    } else if (mode === 'edit') {
      const rawStatus = serverEvent ? serverEvent.status : values.status;
      const allowed = allowedStatusTransitions(rawStatus, { mode: 'edit' });
      const currentNorm = displayStatusValue(rawStatus);
      const options = allowed.slice();
      if (!options.includes(currentNorm)) options.unshift(currentNorm);
      const optsHtml = options.map((s) => `<option value="${escapeHtml(s)}"${String(values.status || '') === s ? ' selected' : ''}>${escapeHtml(statusTextFor(s))}</option>`).join('');
      const disabled = lockB4.locked ? ' disabled' : '';
      const hint = (String(values.status || '') === 'paused' && currentNorm !== 'paused')
        ? 'Pausing asks for confirmation when you press Save.'
        : '';
      const hintId = hint ? 'evt-status-hint' : '';
      statusControl = `<select class="input" id="evt-status" name="status"${disabled} data-field-id="B4"${ariaFor('B4', 'evt-status', null, Boolean(hintId))}>${optsHtml}</select>
        ${hint ? `<span class="field-hint" id="evt-status-hint">${escapeHtml(hint)}</span>` : ''}
        ${errorHtmlFor('B4', 'evt-status')}
        ${reasonHtml(statusLockReason)}`;
    }
    const titleDisabled = lockB1.locked ? ' disabled' : '';
    const startDisabled = lockS1.locked ? ' disabled' : '';
    const tz = getBrowserTimezoneInfo();
    return `
      <div class="form-grid">
        ${guildFieldHtml}
        <div class="form-group span-2">
          <span class="form-label">Event type</span>
          ${renderTypeStep()}
        </div>
        <div class="form-group span-2">
          <label class="form-label" for="evt-title">Title</label>
          <input type="text" class="input" id="evt-title" name="title" maxlength="120" value="${escapeHtml(values.title || '')}" placeholder="${escapeHtml(titlePlaceholder())}"${titleDisabled} data-field-id="B1"${ariaFor('B1', 'evt-title', null, false)}>
          ${errorHtmlFor('B1', 'evt-title')}
          ${reasonHtml(lockB1.reason)}
        </div>
        <div class="form-group span-2">
          <label class="form-label" for="evt-start">Start date and time <span class="field-note">(your timezone: ${escapeHtml(tz)})</span></label>
          <input type="datetime-local" class="input" id="evt-start" name="start_time" value="${escapeHtml(values.start_time || '')}"${startDisabled} required data-field-id="S1"${ariaFor('S1', 'evt-start', null, true)}>
          <span class="field-hint" id="evt-start-hint">Select date &amp; time in your local time; it will be converted globally for all Discord users.</span>
          ${errorHtmlFor('S1', 'evt-start')}
          ${reasonHtml(lockS1.reason)}
        </div>
        ${mode === 'edit' ? `<div class="form-group span-2" data-evt-b4>
          <label class="form-label" for="evt-status">Status</label>
          ${statusControl}
        </div>` : ''}
      </div>
    `;
  }
  function renderDetailsStep() {
    const lockB2 = fieldLock('B2');
    const lockB3 = fieldLock('B3');
    const templateOptions = (templates || []).map((t) => {
      const roleCount = Array.isArray(t.roles) ? t.roles.length : 0;
      const selected = String(values.template_id || '') === String(t.id) ? ' selected' : '';
      return `<option value="${escapeHtml(t.id)}"${selected}>${escapeHtml(t.name || 'Template')} (${roleCount} roles)</option>`;
    }).join('');
    const templateMissingHint = missing.templates ? '<span class="field-hint">Templates could not be loaded.</span>' : '';
    const templateHint = templateMissingHint || (mode === 'edit'
      ? '<span class="field-hint">Selecting a template records it on Save. Use Apply template to copy its settings.</span>'
      : '<span class="field-hint">Selecting a template applies its saved settings and roles.</span>');
    const showApply = mode === 'edit' && String(values.template_id || '') !== '' && String(values.template_id || '') !== String(originalValues.template_id || '');
    const canApply = templateCanApply();
    const applyHint = showApply && !canApply
      ? '<span class="field-hint" id="evt-apply-template-hint">Template cannot be applied after signups start.</span>'
      : '';
    const applyBtnHtml = showApply
      ? `<button type="button" class="btn btn-secondary btn-sm" id="evt-apply-template"${canApply ? '' : ' disabled'}>Apply template</button>${applyHint}`
      : '';
    const descDisabled = lockB2.locked ? ' disabled' : '';
    const templateDisabled = lockB3.locked ? ' disabled' : '';
    return `
      <div class="form-grid">
        <div class="form-group span-2">
          <label class="form-label" for="evt-desc">Description</label>
          <textarea class="input" id="evt-desc" name="description" rows="5" placeholder="${escapeHtml(placeholderDescription())}"${descDisabled} data-field-id="B2"${ariaFor('B2', 'evt-desc', null, false)}>${escapeHtml(values.description || '')}</textarea>
          <span class="field-hint">Player-facing rules and instructions live here.</span>
          ${reasonHtml(lockB2.reason)}
        </div>
        <div class="form-group span-2">
          <label class="form-label" for="evt-template">Template</label>
          <select class="input" id="evt-template" name="template_id"${templateDisabled} data-field-id="B3"${ariaFor('B3', 'evt-template', null, Boolean(templateMissingHint))}>
            <option value=""${!values.template_id ? ' selected' : ''}>Start blank / No template</option>
            ${templateOptions}
          </select>
          ${templateHint}
          ${applyBtnHtml}
          ${errorHtmlFor('B3', 'evt-template')}
          ${reasonHtml(lockB3.reason)}
        </div>
        ${mode === 'create' ? `<div class="form-group span-2" data-evt-b4>
          <span class="form-label">Status</span>
          <div class="evt-status-readonly"><span class="badge badge-success">Published</span></div>
          <span class="field-hint" id="evt-status-hint">Events and tournaments are published immediately and post to Discord when an announcement channel is selected.</span>
        </div>` : ''}
      </div>
    `;
  }
  function renderScheduleStep() {
    const locks = currentLocks();
    const getLock = (id) => locks[id] || { locked: false, reason: null };
    const s1 = getLock('S1');
    const s2 = getLock('S2');
    const s3 = getLock('S3');
    const s4 = getLock('S4');
    const s5 = getLock('S5');
    const s6 = getLock('S6');
    const s7 = getLock('S7');
    const s8 = getLock('S8');
    const dis = (l) => (l.locked ? ' disabled' : '');
    const tz = getBrowserTimezoneInfo();
    const startStr = values.start_time || '';
    const endMs = endMsFromValues(values);
    const endPreview = endMs !== null
      ? `Ends: ${escapeHtml(formatDateTimeLocal(endMs))} (${escapeHtml(tz)})`
      : 'No end time (0h 0m).';
    const recOptions = optionsHtmlFromMeta('S5', values.recurrence_type || 'none');
    const recDays = Array.isArray(values.recurrence_days) ? values.recurrence_days : [];
    const weekdays = [
      { id: 'Mon', name: 'Monday' }, { id: 'Tue', name: 'Tuesday' }, { id: 'Wed', name: 'Wednesday' },
      { id: 'Thu', name: 'Thursday' }, { id: 'Fri', name: 'Friday' }, { id: 'Sat', name: 'Saturday' }, { id: 'Sun', name: 'Sunday' }
    ];
    const dayPills = weekdays.map((d) => {
      const checked = recDays.includes(d.id) || recDays.includes(d.name);
      return `<label class="day-pill"><input type="checkbox" class="evt-rec-day" value="${d.id}"${checked ? ' checked' : ''}${dis(s6)}><span>${d.name}</span></label>`;
    }).join('');
    const weeksIndefinite = values.recurrence_weeks_indefinite !== false && values.recurrence_indefinite !== false;
    const recurrenceExtra = (values.recurrence_type || 'none') !== 'none' ? `
      <div class="form-group span-2">
        <label class="form-label" for="evt-recurrence-days">Repeat weekdays</label>
        <div id="evt-recurrence-days" class="day-pill-grid" role="group" aria-label="Repeat weekdays" data-field-id="S6"${ariaFor('S6', 'evt-recurrence-days', null, false)}>${dayPills}</div>
        ${errorHtmlFor('S6', 'evt-recurrence-days')}
        ${reasonHtml(s6.reason)}
      </div>
      <div class="form-group">
        <label class="form-label" for="evt-recurrence-weeks">Repeat ends after</label>
        <div class="flex gap-2 items-center flex-wrap">
          <input type="number" class="input" id="evt-recurrence-weeks" name="recurrence_weeks" min="0" max="52" value="${Number(values.recurrence_weeks) || 0}"${weeksIndefinite || s7.locked ? ' disabled' : ''} data-field-id="S7"${ariaFor('S7', 'evt-recurrence-weeks', null, true)} style="width:110px;">
          <label class="checkbox-row"><input type="checkbox" id="evt-recurrence-weeks-unlimited"${weeksIndefinite ? ' checked' : ''}${dis(s7)}> <span>Indefinitely</span></label>
        </div>
        <span class="field-hint" id="evt-recurrence-weeks-hint">Enter a whole number of 0-52 weeks (0 = indefinitely).</span>
        ${errorHtmlFor('S7', 'evt-recurrence-weeks')}
        ${reasonHtml(s7.reason)}
      </div>` : '';
    const applyToShown = isFieldVisible('S8', values, mode, validationCtx());
    const forcedThis = seriesForcedThis();
    const applyToHtml = applyToShown ? `
      <div class="form-group span-2">
        <label class="form-label" for="evt-apply-scope-series">Apply changes to</label>
        <div class="evt-radio-group" id="evt-apply-scope" role="radiogroup" aria-labelledby="evt-apply-scope-series" data-field-id="S8"${ariaFor('S8', 'evt-apply-scope', null, true)}>
          <label class="checkbox-row"><input type="radio" name="evt-apply-scope" value="series"${(values.apply_to || 'series') === 'series' ? ' checked' : ''}${forcedThis || s8.locked ? ' disabled' : ''}> <span>All sessions in this series</span></label>
          <label class="checkbox-row"><input type="radio" name="evt-apply-scope" value="this"${values.apply_to === 'this' ? ' checked' : ''}${s8.locked ? ' disabled' : ''}> <span>Only this session</span></label>
        </div>
        <span class="field-hint" id="evt-apply-scope-hint">Per-session details (status, start/end, winners, podium) are never overwritten.${forcedThis ? ' A sibling session already has registrations or a started bracket, so only this session can be updated.' : ''}</span>
        ${errorHtmlFor('S8', 'evt-apply-scope')}
        ${reasonHtml(s8.reason)}
      </div>` : '';
    return `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="evt-start">Start date and time <span class="field-note">(your timezone: ${escapeHtml(tz)})</span></label>
          <input type="datetime-local" class="input" id="evt-start" name="start_time" value="${escapeHtml(startStr)}"${dis(s1)} required data-field-id="S1"${ariaFor('S1', 'evt-start', null, true)}>
          <span class="field-hint" id="evt-start-hint">Select date &amp; time in your local time; it will be converted globally for all Discord users.</span>
          ${errorHtmlFor('S1', 'evt-start')}
          ${reasonHtml(s1.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-duration-hours">Duration (hours and minutes)</label>
          <input type="hidden" id="evt-duration" value="${String(Number(values.duration_hours) || 0).padStart(2, '0')}:${String(Number(values.duration_minutes) || 0).padStart(2, '0')}">
          <div class="flex gap-2 items-center flex-wrap">
            <input type="number" class="input" id="evt-duration-hours" name="duration_hours" value="${Number(values.duration_hours) || 0}" min="0" max="48" aria-label="Duration hours" style="width:88px;"${dis(s2)} data-field-id="S2"${ariaFor('S2', 'evt-duration-hours', null, true)}>
            <span class="text-muted text-sm">hours</span>
            <input type="number" class="input" id="evt-duration-minutes" name="duration_minutes" value="${Number(values.duration_minutes) || 0}" min="0" max="59" aria-label="Duration minutes" style="width:88px;"${dis(s2)} data-field-id="S2"${ariaFor('S2', 'evt-duration-minutes', null, true)}>
            <span class="text-muted text-sm">minutes</span>
          </div>
          <span class="field-hint" id="evt-duration-hint">0h 0m means no end time. <span id="evt-end-preview">${endPreview}</span></span>
          ${errorHtmlFor('S2', 'evt-duration')}
          ${reasonHtml(s2.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-reg-open">Registration opens</label>
          <div class="flex gap-2 items-center flex-wrap">
            <input type="datetime-local" class="input" id="evt-reg-open" name="reg_open_time" value="${escapeHtml(values.reg_open_time || '')}"${dis(s3)} data-field-id="S3"${ariaFor('S3', 'evt-reg-open', null, true)}>
            <button type="button" class="btn btn-sm btn-secondary" id="evt-reg-open-clear" data-clear-field="reg_open_time"${dis(s3)}>Clear</button>
          </div>
          <span class="field-hint" id="evt-reg-open-hint">Optional. Before this time signups are shown as not open.</span>
          ${errorHtmlFor('S3', 'evt-reg-open')}
          ${reasonHtml(s3.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-reg-close">Registration closes</label>
          <div class="flex gap-2 items-center flex-wrap">
            <input type="datetime-local" class="input" id="evt-reg-close" name="reg_close_time" value="${escapeHtml(values.reg_close_time || '')}"${dis(s4)} data-field-id="S4"${ariaFor('S4', 'evt-reg-close', null, true)}>
            <button type="button" class="btn btn-sm btn-secondary" id="evt-reg-close-clear" data-clear-field="reg_close_time"${dis(s4)}>Clear</button>
          </div>
          <span class="field-hint" id="evt-reg-close-hint">Setting a past time while signups are open asks for confirmation on Save.</span>
          ${errorHtmlFor('S4', 'evt-reg-close')}
          ${reasonHtml(s4.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-recurrence-type">Repeat frequency</label>
          <select class="input" id="evt-recurrence-type" name="recurrence_type"${dis(s5)} data-field-id="S5"${ariaFor('S5', 'evt-recurrence-type', null, false)}>${recOptions}</select>
          ${errorHtmlFor('S5', 'evt-recurrence-type')}
          ${reasonHtml(s5.reason)}
        </div>
        ${recurrenceExtra}
        ${applyToHtml}
      </div>
    `;
  }
  function renderSignupsStep() {
    const locks = currentLocks();
    const r1 = locks.R1 || { locked: false, reason: null };
    const r2 = locks.R2 || { locked: false, reason: null };
    const r3 = locks.R3 || { locked: false, reason: null };
    const capUnlimited = values.max_participants_unlimited !== false;
    const dis = (l) => (l.locked ? ' disabled' : '');
    const capHintExtra = (values.event_type === 'tournament' && values.tournament_format === '3v3')
      ? ' 3v3 counts individual players; a team needs 3.' : '';
    const approvalHint = activeRegistrations().length > 0 || phase === 'P2' || phase === 'P3'
      ? '<span class="field-hint">Existing approvals do not change; new signups need approval.</span>' : '';
    const rolesLockedReason = (locks.R4 && locks.R4.reason) || null;
    const roleRowsHtml = (values.roles || []).map((r, idx) => {
      const path = (sub) => `roles[${idx}].${sub}`;
      const selectedCount = registrantsForRole(r.name);
      const overrides = { selectedRoleRegistrants: selectedCount };
      const libLock = lockReasonFor('R4', overrides) || rolesLockedReason;
      const nameLock = lockReasonFor('R5', overrides) || rolesLockedReason;
      const iconLock = lockReasonFor('R6', overrides) || rolesLockedReason;
      const slotsLock = lockReasonFor('R7', overrides) || rolesLockedReason;
      const orderLock = lockReasonFor('R8', overrides) || rolesLockedReason;
      const removeReason = selectedCount > 0 ? (lockReasonFor('R5', overrides) || rolesLockedReason) : rolesLockedReason;
      const libOptions = [`<option value=""${!r.guild_role_id ? ' selected' : ''}>Custom role</option>`]
        .concat((values.role_library || []).map((lib) => `<option value="${escapeHtml(lib.id)}"${String(r.guild_role_id || '') === String(lib.id) ? ' selected' : ''}>${escapeHtml(lib.name || 'Library role')}</option>`));
      if (r.guild_role_id && !(values.role_library || []).some((lib) => String(lib.id) === String(r.guild_role_id))) {
        libOptions.push(`<option value="${escapeHtml(r.guild_role_id)}" selected>Library role (unavailable)</option>`);
      }
      const iconHtml = r.emoji && (String(r.emoji).startsWith('http') || String(r.emoji).startsWith('/uploads') || String(r.emoji).startsWith('/api/stickers') || String(r.emoji).startsWith('data:'))
        ? `<img src="${escapeHtml(r.emoji)}" alt="Role icon" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" data-error="guild.events.icon-fallback" />`
        : `<span class="evt-emoji-preview">${escapeHtml(r.emoji || '')}</span>`;
      const slotsUnlimited = !(Number(r.max_slots) > 0);
      const name = r.name || 'role';
      return `
        <div class="evt-repeater-row evt-role-row" data-role-row="${idx}">
          <div class="evt-row-field">
            <label class="form-label" for="evt-role-lib-${idx}">Library role link</label>
            <select class="input role-library-link" id="evt-role-lib-${idx}"${libLock ? ' disabled' : ''} data-field-id="R4" data-field-path="${escapeHtml(path('guild_role_id'))}"${ariaFor('R4', `evt-role-lib-${idx}`, path('guild_role_id'), false)}>${libOptions.join('')}</select>
            ${errorHtmlFor('R4', `evt-role-lib-${idx}`, path('guild_role_id'))}
            ${reasonHtml(libLock)}
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-role-name-${idx}">Role name</label>
            <input type="text" class="input role-name" id="evt-role-name-${idx}" value="${escapeHtml(r.name || '')}" placeholder="Tank / Healer / DPS"${nameLock ? ' disabled' : ''} data-field-id="R5" data-field-path="${escapeHtml(path('name'))}"${ariaFor('R5', `evt-role-name-${idx}`, path('name'), false)}>
            ${errorHtmlFor('R5', `evt-role-name-${idx}`, path('name'))}
            ${reasonHtml(nameLock)}
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-role-icon-${idx}">Role icon</label>
            <div class="flex gap-2 items-center flex-wrap">
              <button type="button" class="btn btn-secondary btn-open-role-picker role-picker-btn" id="evt-role-icon-${idx}" data-idx="${idx}" aria-label="Select role icon"${iconLock ? ' disabled' : ''}>${iconHtml}</button>
              <button type="button" class="btn btn-sm btn-secondary btn-clear-role-emoji" data-idx="${idx}"${iconLock || !r.emoji ? ' disabled' : ''}>Clear</button>
            </div>
            ${reasonHtml(iconLock)}
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-role-slots-${idx}">Max slots</label>
            <div class="flex gap-2 items-center flex-wrap">
              <input type="number" class="input role-slots" id="evt-role-slots-${idx}" min="0" value="${Number(r.max_slots) || 0}" placeholder="0=unlimited"${slotsUnlimited || slotsLock ? ' disabled' : ''} data-field-id="R7" data-field-path="${escapeHtml(path('max_slots'))}"${ariaFor('R7', `evt-role-slots-${idx}`, path('max_slots'), false)} style="width:100px;">
              <label class="checkbox-row"><input type="checkbox" class="role-slots-unlimited"${slotsUnlimited ? ' checked' : ''}${slotsLock ? ' disabled' : ''}> <span>Unlimited</span></label>
            </div>
            ${errorHtmlFor('R7', `evt-role-slots-${idx}`, path('max_slots'))}
            ${reasonHtml(slotsLock)}
          </div>
          <div class="evt-row-actions">
            <button type="button" class="btn btn-sm btn-secondary btn-role-up" data-idx="${idx}" aria-label="Move ${escapeHtml(name)} up" title="Move up"${idx === 0 || orderLock ? ' disabled' : ''}>↑</button>
            <button type="button" class="btn btn-sm btn-secondary btn-role-down" data-idx="${idx}" aria-label="Move ${escapeHtml(name)} down" title="Move down"${idx === (values.roles || []).length - 1 || orderLock ? ' disabled' : ''}>↓</button>
            <button type="button" class="btn btn-sm btn-danger btn-remove-event-role" data-idx="${idx}" aria-label="Remove role ${escapeHtml(name)}"${removeReason ? ' disabled' : ''}>Remove</button>
          </div>
        </div>`;
    }).join('');
    const libraryRows = (values.role_library || []).map((lib, idx) => {
      const libDisabled = !canManageGuild ? ' disabled' : '';
      const preview = lib.emoji && (String(lib.emoji).startsWith('http') || String(lib.emoji).startsWith('/uploads') || String(lib.emoji).startsWith('/api/stickers') || String(lib.emoji).startsWith('data:'))
        ? `<img src="${escapeHtml(lib.emoji)}" alt="Library role icon" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" data-error="guild.events.icon-fallback" />`
        : `<span class="evt-emoji-preview">${escapeHtml(lib.emoji || '')}</span>`;
      const colorVal = validHexColor(lib.color) ? String(lib.color).trim() : DEFAULT_EMBED_COLOR;
      return `
        <div class="evt-repeater-row evt-library-row" data-library-row="${idx}">
          <div class="evt-row-field">
            <label class="form-label" for="evt-lib-name-${idx}">Library role name</label>
            <input type="text" class="input lib-name" id="evt-lib-name-${idx}" value="${escapeHtml(lib.name || '')}"${libDisabled} data-field-id="R9" data-field-path="${escapeHtml(`role_library[${idx}].name`)}"${ariaFor('R9', `evt-lib-name-${idx}`, `role_library[${idx}].name`, false)}>
            ${errorHtmlFor('R9', `evt-lib-name-${idx}`, `role_library[${idx}].name`)}
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-lib-emoji-${idx}">Library role emoji</label>
            <button type="button" class="btn btn-secondary btn-lib-picker role-picker-btn" id="evt-lib-emoji-${idx}" data-idx="${idx}" aria-label="Select library role emoji"${libDisabled}>${preview}</button>
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-lib-color-${idx}">Library role colour</label>
            <div class="flex gap-2 items-center flex-wrap">
              <input type="color" class="input evt-color-input lib-color" id="evt-lib-color-${idx}" value="${escapeHtml(colorVal)}"${libDisabled} aria-label="Library role colour picker">
              <input type="text" class="input lib-color-hex" id="evt-lib-color-hex-${idx}" value="${escapeHtml(lib.color || '')}" placeholder="Library role colour hex"${libDisabled} data-field-id="R11" data-field-path="${escapeHtml(`role_library[${idx}].color`)}"${ariaFor('R11', `evt-lib-color-${idx}`, `role_library[${idx}].color`, false)} style="width:120px;">
            </div>
            ${errorHtmlFor('R11', `evt-lib-color-${idx}`, `role_library[${idx}].color`)}
          </div>
          <div class="evt-row-actions">
            <button type="button" class="btn btn-sm btn-primary btn-lib-save" data-idx="${idx}"${libDisabled}>Save</button>
            <button type="button" class="btn btn-sm btn-danger btn-lib-delete" data-idx="${idx}"${libDisabled}>Delete</button>
          </div>
        </div>`;
    }).join('');
    const libraryHint = missing.roleLibrary
      ? '<p class="field-hint">Role library could not be loaded.</p>'
      : (!canManageGuild ? '<p class="field-hint evt-server-admins-only">Server admins only</p>' : '');
    const fieldsLockedReason = (locks.R12 && locks.R12.reason) || null;
    const fieldRowsHtml = (values.custom_fields || []).map((f, idx) => {
      const path = (sub) => `custom_fields[${idx}].${sub}`;
      const savedAnswers = savedAnswersForField(f);
      const answersOverride = { savedFieldAnswers: savedAnswers };
      const labelLock = lockReasonFor('R12', answersOverride) || fieldsLockedReason;
      const typeLock = lockReasonFor('R13', answersOverride) || fieldsLockedReason;
      const reqLock = lockReasonFor('R14', answersOverride) || fieldsLockedReason;
      const optionsLock = lockReasonFor('R15', answersOverride) || fieldsLockedReason;
      const keyLock = lockReasonFor('R16', answersOverride) || fieldsLockedReason;
      const rulesLock = lockReasonFor('R17', answersOverride) || fieldsLockedReason;
      const orderLock = lockReasonFor('R18', answersOverride) || fieldsLockedReason;
      const removeLock = savedAnswers > 0 ? (lockReasonFor('R13', answersOverride) || fieldsLockedReason) : fieldsLockedReason;
      const isSelect = f.field_type === 'select';
      const choicesHtml = isSelect ? `
        <div class="evt-row-field span-2">
          <label class="form-label">Dropdown choices</label>
          <div class="field-choices">
            ${(f.options || []).map((opt, optIdx) => `<div class="flex gap-2 items-center field-choice-row"><input type="text" class="input field-choice-input" value="${escapeHtml(opt)}" placeholder="Choice ${optIdx + 1}"${optionsLock ? ' disabled' : ''} data-field-id="R15" data-field-path="${escapeHtml(path('options'))}"><button type="button" class="btn btn-sm btn-secondary btn-remove-choice" data-idx="${idx}" data-opt="${optIdx}"${optionsLock ? ' disabled' : ''} aria-label="Remove choice">Remove</button></div>`).join('')}
          </div>
          <button type="button" class="btn btn-sm btn-secondary btn-add-field-choice" data-idx="${idx}"${optionsLock ? ' disabled' : ''}>Add choice</button>
          ${errorHtmlFor('R15', `evt-field-type-${idx}-choices`, path('options'))}
          ${reasonHtml(optionsLock)}
        </div>` : '';
      return `
        <div class="evt-repeater-row evt-field-row" data-field-row="${idx}">
          <div class="evt-row-field">
            <label class="form-label" for="evt-field-label-${idx}">Field label</label>
            <input type="text" class="input field-label" id="evt-field-label-${idx}" value="${escapeHtml(f.label || '')}" placeholder="In-Game Name"${labelLock ? ' disabled' : ''} data-field-id="R12" data-field-path="${escapeHtml(path('label'))}"${ariaFor('R12', `evt-field-label-${idx}`, path('label'), false)}>
            ${errorHtmlFor('R12', `evt-field-label-${idx}`, path('label'))}
            ${reasonHtml(labelLock)}
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-field-type-${idx}">Field type</label>
            <select class="input field-type" id="evt-field-type-${idx}"${typeLock ? ' disabled' : ''} data-field-id="R13" data-field-path="${escapeHtml(path('field_type'))}"${ariaFor('R13', `evt-field-type-${idx}`, path('field_type'), false)}>${optionsHtmlFromMeta('R13', f.field_type || 'text')}</select>
            ${errorHtmlFor('R13', `evt-field-type-${idx}`, path('field_type'))}
            ${reasonHtml(typeLock)}
          </div>
          <div class="evt-row-field">
            <label class="checkbox-row" for="evt-field-required-${idx}"><input type="checkbox" class="field-required" id="evt-field-required-${idx}"${f.required ? ' checked' : ''}${reqLock ? ' disabled' : ''}> <span>Required</span></label>
            ${savedAnswers > 0 ? '<span class="field-hint">Changes to Required apply to future signups only.</span>' : ''}
            ${reasonHtml(reqLock)}
          </div>
          ${choicesHtml}
          <details class="evt-disclosure field-advanced span-2">
            <summary>Advanced</summary>
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="evt-field-key-${idx}">Field key (advanced)</label>
                <input type="text" class="input field-key" id="evt-field-key-${idx}" value="${escapeHtml(f.field_key || '')}" placeholder="field_${idx}"${keyLock ? ' disabled' : ''} data-field-id="R16" data-field-path="${escapeHtml(path('field_key'))}"${ariaFor('R16', `evt-field-key-${idx}`, path('field_key'), false)}>
                ${errorHtmlFor('R16', `evt-field-key-${idx}`, path('field_key'))}
                ${reasonHtml(keyLock)}
              </div>
              <div class="form-group">
                <label class="form-label" for="evt-field-rules-${idx}">Validation rules (advanced)</label>
                <textarea class="input field-validation-rules" id="evt-field-rules-${idx}" rows="2" placeholder='{"min": 1}'${rulesLock ? ' disabled' : ''} data-field-id="R17" data-field-path="${escapeHtml(path('validation_rules'))}"${ariaFor('R17', `evt-field-rules-${idx}`, path('validation_rules'), true)}>${escapeHtml(typeof f.validation_rules === 'string' ? f.validation_rules : JSON.stringify(f.validation_rules || {}, null, 2))}</textarea>
                <span class="field-hint" id="evt-field-rules-${idx}-hint">Stored with the field. No validator runs these yet.</span>
                ${errorHtmlFor('R17', `evt-field-rules-${idx}`, path('validation_rules'))}
                ${reasonHtml(rulesLock)}
              </div>
            </div>
          </details>
          <div class="evt-row-actions">
            <button type="button" class="btn btn-sm btn-secondary btn-field-up" data-idx="${idx}" aria-label="Move ${escapeHtml(f.label || 'field')} up" title="Move up"${idx === 0 || orderLock ? ' disabled' : ''}>↑</button>
            <button type="button" class="btn btn-sm btn-secondary btn-field-down" data-idx="${idx}" aria-label="Move ${escapeHtml(f.label || 'field')} down" title="Move down"${idx === (values.custom_fields || []).length - 1 || orderLock ? ' disabled' : ''}>↓</button>
            <button type="button" class="btn btn-sm btn-danger btn-remove-field" data-idx="${idx}" aria-label="Remove field ${escapeHtml(f.label || idx + 1)}"${removeLock ? ' disabled' : ''}>Remove</button>
          </div>
        </div>`;
    }).join('');
    return `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="evt-capacity">Max participants</label>
          <div class="flex gap-2 items-center flex-wrap">
            <input type="number" class="input" id="evt-capacity" name="max_participants" min="0" value="${Number(values.max_participants) || 0}"${capUnlimited || r1.locked ? ' disabled' : ''} data-field-id="R1"${ariaFor('R1', 'evt-capacity', null, true)} style="width:120px;">
            <label class="checkbox-row"><input type="checkbox" id="evt-capacity-unlimited"${capUnlimited ? ' checked' : ''}${dis(r1)}> <span>Unlimited</span></label>
          </div>
          <span class="field-hint" id="evt-capacity-hint">Leave Unlimited checked for no cap.${capHintExtra}</span>
          ${errorHtmlFor('R1', 'evt-capacity')}
          ${reasonHtml(r1.reason)}
        </div>
        <div class="form-group evt-toggle-field">
          <label class="checkbox-row" for="evt-waitlist"><input type="checkbox" id="evt-waitlist" name="allow_waitlist"${values.allow_waitlist !== false ? ' checked' : ''}${dis(r2)}> <span>Enable waitlist when full</span></label>
          <span class="field-hint">Applies to new signups only. Existing waitlisted people are not promoted or removed by toggling.</span>
          ${reasonHtml(r2.reason)}
        </div>
        <div class="form-group evt-toggle-field">
          <label class="checkbox-row" for="evt-approval"><input type="checkbox" id="evt-approval" name="require_approval"${values.require_approval ? ' checked' : ''}${dis(r3)}> <span>Require host approval for signups</span></label>
          ${approvalHint}
          ${reasonHtml(r3.reason)}
        </div>
      </div>
      <div class="form-section evt-subsection">
        <div class="form-section-header">
          <div>
            <h4 class="form-section-title">Registration roles</h4>
            <div class="form-section-desc">Set role names and choose an emoji or custom sticker icon.</div>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" id="btn-add-event-role"${rolesLockedReason ? ' disabled' : ''}>Add role</button>
        </div>
        ${rolesLockedReason ? `<p class="field-lock-reason">${escapeHtml(rolesLockedReason)}</p>` : ''}
        <div id="event-roles-container" class="flex flex-col evt-repeater-list">
          ${roleRowsHtml || '<p class="field-hint">No registration roles added. Users will see Register / Tentative / Late / Decline buttons.</p>'}
        </div>
      </div>
      <details class="evt-disclosure evt-subsection" id="role-library-panel">
        <summary>Role library</summary>
        ${libraryHint}
        <div class="flex flex-col gap-2">
          ${libraryRows || '<p class="field-hint">No saved library roles yet.</p>'}
        </div>
        <button type="button" class="btn btn-sm btn-secondary" id="btn-add-library-role"${!canManageGuild ? ' disabled' : ''}>Add library role</button>
      </details>
      <div class="form-section evt-subsection">
        <div class="form-section-header">
          <h4 class="form-section-title">Custom registration fields</h4>
          <button type="button" class="btn btn-sm btn-secondary" id="btn-add-field"${fieldsLockedReason ? ' disabled' : ''}>Add field</button>
        </div>
        ${fieldsLockedReason ? `<p class="field-lock-reason">${escapeHtml(fieldsLockedReason)}</p>` : ''}
        <div id="custom-fields-container" class="flex flex-col evt-repeater-list">
          ${fieldRowsHtml || '<p class="field-hint">No custom fields added yet. Add a field to collect extra info from signups.</p>'}
        </div>
      </div>
    `;
  }
  function describeTournamentWinners(ev) {
    const list = parseEventWinnerList(ev);
    if (list.length) return list.map(winnerDisplayLabel).join(', ');
    if (ev && ev.podium && typeof ev.podium === 'object') {
      const parts = ['1st', '2nd', '3rd'].map((k) => ev.podium[k]).filter(Boolean);
      if (parts.length) return parts.join(', ');
    }
    return '';
  }
  function renderTypeSpecificStep() {
    const locks = currentLocks();
    if (values.event_type === 'standard') {
      return `
        <div class="evt-info-card">
          <p>Standard events use Signups & roles for registration options and Channels & announcements for posting. Nothing extra to configure here.</p>
          <p class="field-hint">${(values.roles || []).length} registration role(s) and ${(values.custom_fields || []).length} custom field(s) configured.</p>
          <button type="button" class="btn btn-sm btn-secondary" data-goto-step="signups">Open Signups & roles</button>
        </div>`;
    }
    if (values.event_type === 'giveaway') {
      const g1 = locks.G1 || { locked: false, reason: null };
      const g2 = locks.G2 || { locked: false, reason: null };
      const winners = parseEventWinnerList(serverEvent);
      const isCompleted = phase === 'P4' || displayStatusValue(serverEvent ? serverEvent.status : '') === 'completed';
      const acceptedCount = acceptedPoolCount();
      let drawDisabledReason = '';
      if (winners.length > 0 || isCompleted) drawDisabledReason = 'Winners already drawn - a completed giveaway cannot be drawn again.';
      else if (acceptedCount <= 0) drawDisabledReason = 'No accepted entrants yet.';
      else if (isDirty()) drawDisabledReason = 'Save changes before drawing winners.';
      const drawPanel = mode === 'edit' ? `
        <div class="form-panel evt-draw-panel" id="evt-giveaway-draw-panel">
          <div class="form-panel-header"><div class="form-panel-title">Winners and draw</div></div>
          <div class="form-panel-body">
            <div class="evt-winner-chips">${winners.length ? winners.map((w) => `<span class="chip">${escapeHtml(winnerDisplayLabel(w))}</span>`).join('') : '<span class="field-hint">No winners yet.</span>'}</div>
            <div class="flex gap-2 items-center flex-wrap" style="margin-top:8px;">
              <button type="button" class="btn btn-danger" id="evt-giveaway-draw"${drawDisabledReason ? ' disabled' : ''}>Draw winners</button>
              ${drawDisabledReason ? `<span class="field-hint" id="evt-giveaway-draw-reason">${escapeHtml(drawDisabledReason)}</span>` : ''}
            </div>
            <p class="field-hint">Drawing winners completes the giveaway; it cannot be drawn again.</p>
          </div>
        </div>` : '<p class="field-hint">Winners are drawn after signups open.</p>';
      return `
        <div class="form-grid">
          <div class="form-group span-2">
            <label class="form-label" for="evt-giveaway-reward">Prize / Reward</label>
            <input type="text" class="input" id="evt-giveaway-reward" name="reward" value="${escapeHtml(values.reward || '')}" placeholder="500 Gold / Discord Nitro / Special Title"${g1.locked ? ' disabled' : ''} data-field-id="G1"${ariaFor('G1', 'evt-giveaway-reward', null, false)}>
            ${errorHtmlFor('G1', 'evt-giveaway-reward')}
            ${reasonHtml(g1.reason)}
          </div>
          <div class="form-group">
            <label class="form-label" for="evt-giveaway-winners">Number of winners</label>
            <input type="number" class="input" id="evt-giveaway-winners" name="winner_count" min="1" value="${Number(values.winner_count) || 1}"${g2.locked ? ' disabled' : ''} data-field-id="G2"${ariaFor('G2', 'evt-giveaway-winners', null, true)}>
            <span class="field-hint" id="evt-giveaway-winners-hint">If fewer accepted entrants exist, all are drawn.</span>
            ${errorHtmlFor('G2', 'evt-giveaway-winners')}
            ${reasonHtml(g2.reason)}
          </div>
          <div class="span-2">${drawPanel}</div>
        </div>`;
    }
    const t1 = locks.T1 || { locked: false, reason: null };
    const t2 = locks.T2 || { locked: false, reason: null };
    const t3 = locks.T3 || { locked: false, reason: null };
    const t4 = locks.T4 || { locked: false, reason: null };
    const t5 = locks.T5 || { locked: false, reason: null };
    const t6 = locks.T6 || { locked: false, reason: null };
    const t1Meta = editorFieldMeta('T1') || {};
    const formatCards = (t1Meta.options || []).map((o) => {
      const checked = values.tournament_format === o.value;
      return `<button type="button" class="evt-type-card evt-format-card" role="radio" aria-checked="${checked ? 'true' : 'false'}" data-format-value="${escapeHtml(o.value)}"${t1.locked ? ' disabled' : ''}><span class="evt-type-card-title">${escapeHtml(o.label)}</span></button>`;
    }).join('');
    const teamModeHtml = values.tournament_format === '3v3' ? `
      <div class="form-group span-2" data-evt-team-mode>
        <label class="form-label" id="evt-team-mode-label">Team formation</label>
        <div class="evt-segmented" id="evt-team-mode" role="radiogroup" aria-labelledby="evt-team-mode-label" data-field-id="T2"${ariaFor('T2', 'evt-team-mode', null, true)}>
          ${(editorFieldMeta('T2') && editorFieldMeta('T2').options ? editorFieldMeta('T2').options : []).map((o) => `<label class="evt-segment"><input type="radio" name="evt-team-mode" value="${escapeHtml(o.value)}"${values.team_mode === o.value ? ' checked' : ''}${t2.locked ? ' disabled' : ''}> <span>${escapeHtml(o.label)}</span></label>`).join('')}
        </div>
        <span class="field-hint" id="evt-team-mode-hint">Fixed: each player enters the same team name when registering. Random: players register solo and teams are drawn fresh each round.</span>
        ${errorHtmlFor('T2', 'evt-team-mode')}
        ${reasonHtml(t2.reason)}
      </div>` : '';
    const existingLives = Number(originalValues.max_lives) || 0;
    let livesOptions = optionsHtmlFromMeta('T3', Number(values.max_lives) || 1);
    if (existingLives > 3 && Number(values.max_lives) === existingLives) {
      livesOptions += `<option value="${existingLives}" selected>${existingLives} lives (imported)</option>`;
    }
    const judges = Array.isArray(values.judges) ? values.judges : [];
    const judgeErrorText = judgeInputError || (errFor('T6') ? errFor('T6').message : '');
    const judgeHintId = judgeAddHint ? 'evt-judge-hint' : (phase === 'P3' ? 'evt-judge-bracket-hint' : '');
    const judgeChips = judges.length
      ? judges.map((id) => `<span class="chip"><span>ID: ${escapeHtml(id)}</span><button type="button" class="btn-remove-judge chip-del" data-judge-id="${escapeHtml(id)}" aria-label="Remove judge ${escapeHtml(id)}"${t6.locked ? ' disabled' : ''}>✕</button></span>`).join('')
      : '<span class="field-hint">No judges assigned yet.</span>';
    const podiumHtml = podiumShown() ? (() => {
      const p = normalizePodium(values.podium_json || {});
      const pReason = lockReasonFor('T7');
      const suggestions = Array.from(new Set([
        ...activeRegistrations().map((pt) => pt && (pt.username || pt.game_username || pt.user_id)).filter(Boolean).map(String),
        ...(values.tournament_format === '3v3' ? activeRegistrations().map((pt) => pt && pt.team_id).filter(Boolean).map(String) : [])
      ]));
      const winnerSummary = describeTournamentWinners(serverEvent);
      return `
        <div class="form-panel span-2 evt-podium-panel" id="evt-podium-panel">
          <div class="form-panel-header"><div class="form-panel-title">Results and podium</div></div>
          <div class="form-panel-body">
            <div class="form-grid">
              ${['1st', '2nd', '3rd'].map((place) => {
                const label = place === '1st' ? '1st place' : (place === '2nd' ? '2nd place' : '3rd place');
                const id = EDITOR_PODIUM_INPUT_IDS[place] || `evt-podium-${place}`;
                return `<div class="form-group"><label class="form-label" for="${id}">${label}</label><input type="text" class="input evt-podium-input" id="${id}" name="podium_${place}" list="evt-podium-suggestions" value="${escapeHtml(p[place] || '')}"${pReason ? ' disabled' : ''} data-field-id="T7" data-podium-key="${place}"${ariaFor('T7', id, null, true)} placeholder="Player or team"></div>`;
              }).join('')}
            </div>
            <datalist id="evt-podium-suggestions">${suggestions.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('')}</datalist>
            <span class="field-hint" id="evt-podium-hint">Overrides the recorded podium. Does not change bracket matches or status.</span>
            <p class="field-hint">Champion / recorded winners: ${escapeHtml(winnerSummary || 'Not recorded yet.')}</p>
            ${errorHtmlFor('T7', 'evt-podium')}
            ${reasonHtml(pReason)}
          </div>
        </div>`;
    })() : '';
    return `
      <div class="form-grid">
        <div class="form-group span-2">
          <label class="form-label">Format</label>
          <div class="evt-type-cards evt-format-cards" id="evt-tournament-format" role="radiogroup" aria-label="Tournament format" data-field-id="T1"${errFor('T1') ? ' aria-describedby="evt-tournament-format-error" aria-invalid="true"' : ''}>${formatCards}</div>
          ${errorHtmlFor('T1', 'evt-tournament-format')}
          ${reasonHtml(t1.reason)}
        </div>
        ${teamModeHtml}
        <div class="form-group">
          <label class="form-label" for="evt-tournament-lives">Bracket type (lives / elimination)</label>
          <select class="input" id="evt-tournament-lives" name="max_lives"${t3.locked ? ' disabled' : ''} data-field-id="T3"${ariaFor('T3', 'evt-tournament-lives', null, false)}>${livesOptions}</select>
          ${errorHtmlFor('T3', 'evt-tournament-lives')}
          ${reasonHtml(t3.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-placement-mode">Placement matches</label>
          <select class="input" id="evt-placement-mode" name="placement_mode"${t4.locked ? ' disabled' : ''} data-field-id="T4"${ariaFor('T4', 'evt-placement-mode', null, false)}>${optionsHtmlFromMeta('T4', values.placement_mode || 'podium_only')}</select>
          ${errorHtmlFor('T4', 'evt-placement-mode')}
          ${reasonHtml(t4.reason)}
        </div>
        <div class="form-group span-2">
          <label class="form-label" for="evt-tournament-reward">Championship reward</label>
          <input type="text" class="input" id="evt-tournament-reward" name="reward" value="${escapeHtml(values.reward || '')}" placeholder="Champion Trophy + 2,000 Gold"${t5.locked ? ' disabled' : ''} data-field-id="T5">
          ${reasonHtml(t5.reason)}
        </div>
        <div class="form-group span-2 evt-judges-panel">
          <label class="form-label" for="evt-judge-input">Judges</label>
          ${phase === 'P3' ? '<p class="field-hint" id="evt-judge-bracket-hint">Judges can still be added or removed while the bracket runs.</p>' : ''}
          <div id="event-judges-container" class="chip-row">${judgeChips}</div>
          <div class="judge-add-row flex gap-2 items-center flex-wrap">
            <input type="text" class="input" id="evt-judge-input" name="judge_user_id" inputmode="numeric" pattern="[0-9]*" placeholder="Discord user ID (numbers only)"${t6.locked ? ' disabled' : ''} data-field-id="T6"${ariaFor('T6', 'evt-judge-input', null, Boolean(judgeHintId || judgeErrorText))} style="max-width:260px;">
            <button type="button" class="btn btn-sm btn-primary" id="evt-add-judge"${t6.locked ? ' disabled' : ''}>Add judge</button>
          </div>
          ${judgeAddHint ? `<span class="field-hint" id="evt-judge-hint">${escapeHtml(judgeAddHint)}</span>` : ''}
          ${judgeErrorText ? `<div class="field-error evt-field-error" id="evt-judge-input-error" role="alert">${escapeHtml(judgeErrorText)}</div>` : ''}
          ${reasonHtml(t6.reason)}
        </div>
        ${podiumHtml}
        <details class="evt-disclosure span-2" id="evt-tournament-facts">
          <summary>How this format runs</summary>
          <ul class="evt-facts-list">
            <li><strong>Team size:</strong> derived from Format; 3v3 is always 3 players per team. No configurable team size or max teams.</li>
            <li><strong>Healer cap:</strong> at most 1 healer per team, enforced by team formation. Healer flags (<code>is_healer</code>) and team names (<code>team_id</code>) are per participant (signup / 3v3 roles panel). Registration role slots are shared with Signups & roles.</li>
            <li><strong>Seeding / pairings:</strong> No manual seeding. First round is a random shuffle for 1v1/1v1v1; 3v3 uses fixed grouping or a random healer-balanced draw. Later rounds use rematch avoidance, like-vs-like healer composition and similar records. Manage or regenerate from Organizer tools.</li>
            <li><strong>Rounds / best-of:</strong> no round count or best-of setting. Elimination continues by lives; grand final and placement behavior are server-controlled. Placement matches are set above.</li>
            <li><strong>Cooldown:</strong> fixed 5 min back-to-back and 10 min before the grand final; per-match Skip cooldown is in Organizer tools.</li>
            <li><strong>Check-in:</strong> no check-in window or deadline setting. Per-participant check-in, DQ/reinstate and healer/team edits live in Roster and the 3v3 roles panel.</li>
            <li><strong>Rules:</strong> free text in Description.</li>
            <li><strong>Draw / verification:</strong> no extra giveaway options; Prize, winner count and draw are the full giveaway settings.</li>
          </ul>
        </details>
      </div>`;
  }
  function renderChannelsStep() {
    const locks = currentLocks();
    const getLock = (id) => locks[id] || { locked: false, reason: null };
    const c1 = getLock('C1');
    const c2 = getLock('C2');
    const c3 = getLock('C3');
    const c4 = getLock('C4');
    const c5 = getLock('C5');
    const c6 = getLock('C6');
    const c7 = getLock('C7');
    const c8 = getLock('C8');
    const c9 = getLock('C9');
    const c10 = getLock('C10');
    const c11 = getLock('C11');
    const c12 = getLock('C12');
    const dis = (l) => (l.locked ? ' disabled' : '');
    const channels = Array.isArray(channelsAndRoles.channels) ? channelsAndRoles.channels : [];
    const guildRoles = Array.isArray(channelsAndRoles.roles) ? channelsAndRoles.roles : [];
    const missingHint = missing.channelsAndRoles ? '<p class="field-hint">Channels and roles could not be loaded.</p>' : '';
    const channelOptions = [`<option value="">Do not post to a channel</option>`]
      .concat(channels.map((c) => `<option value="${escapeHtml(c.id)}"${String(values.channel_id || '') === String(c.id) ? ' selected' : ''}>#${escapeHtml(c.name || c.id)}</option>`));
    if (values.channel_id && !channels.some((c) => String(c.id) === String(values.channel_id))) {
      channelOptions.push(`<option value="${escapeHtml(values.channel_id)}" selected>#${escapeHtml(values.channel_id)}</option>`);
    }
    const roleOptions = [`<option value="">No auto-role</option>`]
      .concat(guildRoles.map((r) => `<option value="${escapeHtml(r.id)}"${String(values.auto_role_id || '') === String(r.id) ? ' selected' : ''}>@${escapeHtml(r.name || r.id)}</option>`));
    if (values.auto_role_id && !guildRoles.some((r) => String(r.id) === String(values.auto_role_id))) {
      roleOptions.push(`<option value="${escapeHtml(values.auto_role_id)}" selected>@${escapeHtml(values.auto_role_id)}</option>`);
    }
    const raw = rawChannelCfg();
    const textSide = raw.text;
    const voiceSide = raw.voice;
    const channelEnabled = Boolean(values.channel_config && typeof values.channel_config === 'object');
    const showC5 = channelEnabled;
    const showC6 = Boolean(channelEnabled && textSide);
    const textMode = (textSide && textSide.mode) || 'temp';
    const showC7 = Boolean(showC6 && textMode === 'dedicated');
    const showC8 = channelEnabled;
    const showC9 = Boolean(channelEnabled && voiceSide);
    const voiceMode = (voiceSide && voiceSide.mode) || 'temp';
    const showC10 = Boolean(showC9 && voiceMode === 'dedicated');
    const textChannels = channels.filter((c) => c && (c.type === 0 || c.type === undefined));
    const voiceChannels = (Array.isArray(channelsAndRoles.voiceChannels) ? channelsAndRoles.voiceChannels : [])
      .concat(channels.filter((c) => c && c.type === 2));
    const textChannelOpts = [`<option value="">Choose a text channel</option>`]
      .concat(textChannels.map((c) => `<option value="${escapeHtml(c.id)}"${String((textSide && textSide.channelId) || '') === String(c.id) ? ' selected' : ''}>#${escapeHtml(c.name || c.id)}</option>`)).join('');
    const voiceChannelOpts = [`<option value="">Choose a voice channel</option>`]
      .concat(voiceChannels.map((c) => `<option value="${escapeHtml(c.id)}"${String((voiceSide && voiceSide.channelId) || '') === String(c.id) ? ' selected' : ''}>${escapeHtml(c.name || c.id)}</option>`)).join('');
    const embedColor = validHexColor(values.embed_color) ? String(values.embed_color).trim() : DEFAULT_EMBED_COLOR;
    return `
      <div class="form-grid">
        ${missingHint}
        <div class="form-group">
          <label class="form-label" for="evt-channel">Announcement channel</label>
          <select class="input" id="evt-channel" name="channel_id"${dis(c1)} data-field-id="C1">${channelOptions.join('')}</select>
          ${reasonHtml(c1.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-role">Auto-assign Discord role</label>
          <select class="input" id="evt-role" name="auto_role_id"${dis(c2)} data-field-id="C2">${roleOptions.join('')}</select>
          ${reasonHtml(c2.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-auto-channel-type">Auto-created discussion</label>
          <select class="input" id="evt-auto-channel-type" name="auto_channel_type"${dis(c3)} data-field-id="C3"${ariaFor('C3', 'evt-auto-channel-type', null, true)}>${optionsHtmlFromMeta('C3', values.auto_channel_type || 'none')}</select>
          <span class="field-hint" id="evt-auto-channel-type-hint">${mode === 'edit' ? 'Saving this does not retroactively create a thread or channel.' : 'Runs after the announcement post is created.'}</span>
          ${errorHtmlFor('C3', 'evt-auto-channel-type')}
          ${reasonHtml(c3.reason)}
        </div>
        <div class="form-group evt-toggle-field">
          <label class="checkbox-row" for="evt-channel-enable"><input type="checkbox" id="evt-channel-enable" name="channel_config_enabled"${channelEnabled ? ' checked' : ''}${dis(c4)} data-field-id="C4"> <span>Enable event channels</span></label>
          <span class="field-hint">Existing temp channels are not deleted by turning this off.</span>
          ${reasonHtml(c4.reason)}
        </div>
        ${showC5 ? `
        <div class="form-panel span-2 evt-channel-panel">
          <div class="form-panel-body form-grid">
            <div class="form-group">
              <label class="checkbox-row" for="evt-ch-text-enable"><input type="checkbox" id="evt-ch-text-enable"${textSide ? ' checked' : ''}${dis(c5)} data-field-id="C5"> <span>Text channel</span></label>
              ${reasonHtml(c5.reason)}
            </div>
            ${showC6 ? `
            <div class="form-group">
              <label class="form-label">Text channel mode</label>
              <div class="evt-radio-group" id="evt-ch-text-mode" role="radiogroup" aria-label="Text channel mode" data-field-id="C6"${ariaFor('C6', 'evt-ch-text-mode', null, false)}>
                ${(editorFieldMeta('C6') && editorFieldMeta('C6').options ? editorFieldMeta('C6').options : []).map((o) => `<label class="checkbox-row"><input type="radio" name="evt-ch-text-mode" value="${escapeHtml(o.value)}"${textMode === o.value ? ' checked' : ''}${dis(c6)}> <span>${escapeHtml(o.label)}</span></label>`).join('')}
              </div>
              ${errorHtmlFor('C6', 'evt-ch-text-mode')}
              ${reasonHtml(c6.reason)}
            </div>` : ''}
            ${showC7 ? `
            <div class="form-group">
              <label class="form-label" for="evt-ch-text-channel">Text dedicated channel</label>
              <select class="input" id="evt-ch-text-channel"${dis(c7)} data-field-id="C7"${ariaFor('C7', 'evt-ch-text-channel', null, false)}>${textChannelOpts}</select>
              ${errorHtmlFor('C7', 'evt-ch-text-channel')}
              ${reasonHtml(c7.reason)}
            </div>` : ''}
          </div>
        </div>
        <div class="form-panel span-2 evt-channel-panel">
          <div class="form-panel-body form-grid">
            <div class="form-group">
              <label class="checkbox-row" for="evt-ch-voice-enable"><input type="checkbox" id="evt-ch-voice-enable"${voiceSide ? ' checked' : ''}${dis(c8)} data-field-id="C8"> <span>Voice channel</span></label>
              ${reasonHtml(c8.reason)}
            </div>
            ${showC9 ? `
            <div class="form-group">
              <label class="form-label">Voice channel mode</label>
              <div class="evt-radio-group" id="evt-ch-voice-mode" role="radiogroup" aria-label="Voice channel mode" data-field-id="C9"${ariaFor('C9', 'evt-ch-voice-mode', null, false)}>
                ${(editorFieldMeta('C9') && editorFieldMeta('C9').options ? editorFieldMeta('C9').options : []).map((o) => `<label class="checkbox-row"><input type="radio" name="evt-ch-voice-mode" value="${escapeHtml(o.value)}"${voiceMode === o.value ? ' checked' : ''}${dis(c9)}> <span>${escapeHtml(o.label)}</span></label>`).join('')}
              </div>
              ${errorHtmlFor('C9', 'evt-ch-voice-mode')}
              ${reasonHtml(c9.reason)}
            </div>` : ''}
            ${showC10 ? `
            <div class="form-group">
              <label class="form-label" for="evt-ch-voice-channel">Voice dedicated channel</label>
              <select class="input" id="evt-ch-voice-channel"${dis(c10)} data-field-id="C10"${ariaFor('C10', 'evt-ch-voice-channel', null, false)}>${voiceChannelOpts}</select>
              ${errorHtmlFor('C10', 'evt-ch-voice-channel')}
              ${reasonHtml(c10.reason)}
            </div>` : ''}
          </div>
        </div>` : ''}
        <div class="form-group">
          <label class="form-label" for="evt-banner">Banner image URL</label>
          <input type="url" class="input" id="evt-banner" name="banner_url" value="${escapeHtml(values.banner_url || '')}" placeholder="https://..."${dis(c11)} data-field-id="C11"${ariaFor('C11', 'evt-banner', null, false)}>
          ${errorHtmlFor('C11', 'evt-banner')}
          ${reasonHtml(c11.reason)}
        </div>
        <div class="form-group">
          <label class="form-label" for="evt-embed-color">Embed colour</label>
          <div class="flex gap-2 items-center flex-wrap">
            <input type="color" class="input evt-color-input" id="evt-embed-color" name="embed_color" value="${escapeHtml(embedColor)}"${dis(c12)} aria-label="Embed colour picker">
            <input type="text" class="input" id="evt-embed-color-hex" value="${escapeHtml(values.embed_color || embedColor)}" placeholder="Embed colour hex"${dis(c12)} data-field-id="C12"${ariaFor('C12', 'evt-embed-color-hex', null, false)} style="width:130px;">
            <span class="evt-color-swatch" id="evt-embed-swatch" style="background:${escapeHtml(embedColor)}" aria-hidden="true"></span>
          </div>
          ${errorHtmlFor('C12', 'evt-embed-color')}
          ${reasonHtml(c12.reason)}
        </div>
      </div>`;
  }
  function rawChannelCfg() {
    const cc = values.channel_config;
    if (!cc || typeof cc !== 'object') return { text: null, voice: null };
    return {
      text: cc.text && typeof cc.text === 'object' ? { ...cc.text } : null,
      voice: cc.voice && typeof cc.voice === 'object' ? { ...cc.voice } : null
    };
  }
  function renderAdvancedStep() {
    const locks = currentLocks();
    const a1 = locks.A1 || { locked: false, reason: null };
    const a4 = locks.A4 || { locked: false, reason: null };
    const reminderLock = lockReasonFor('A2') || (locks.A2 && locks.A2.reason) || null;
    const dis = (l) => (l.locked ? ' disabled' : '');
    const guildRoles = Array.isArray(channelsAndRoles.roles) ? channelsAndRoles.roles : [];
    const reminders = Array.isArray(values.reminders) ? values.reminders : [];
    const reminderRowsHtml = reminders.map((r, idx) => {
      if (r.sent || r.status === 'sent' || r.sent_at) {
        const when = r.sent_at ? formatDateTimeLocal(r.sent_at) : (r.remind_at || '');
        return `<div class="evt-repeater-row evt-reminder-row is-sent" data-reminder-row="${idx}"><span class="badge">Sent</span><span class="field-hint">${escapeHtml(formatDateTimeLocal(when) || when)}</span></div>`;
      }
      const roleOpts = [`<option value="">No role mention</option>`]
        .concat(guildRoles.map((role) => `<option value="${escapeHtml(role.id)}"${String(r.target_role_id || '') === String(role.id) ? ' selected' : ''}>@${escapeHtml(role.name || role.id)}</option>`));
      if (r.target_role_id && !guildRoles.some((role) => String(role.id) === String(r.target_role_id))) {
        roleOpts.push(`<option value="${escapeHtml(r.target_role_id)}" selected>@${escapeHtml(r.target_role_id)}</option>`);
      }
      return `
        <div class="evt-repeater-row evt-reminder-row" data-reminder-row="${idx}">
          <div class="evt-row-field">
            <label class="form-label" for="evt-reminder-time-${idx}">Reminder time</label>
            <input type="datetime-local" class="input reminder-time" id="evt-reminder-time-${idx}" value="${escapeHtml(r.remind_at || '')}"${reminderLock ? ' disabled' : ''} data-field-id="A2" data-field-path="${escapeHtml(`reminders[${idx}].remind_at`)}"${ariaFor('A2', `evt-reminder-time-${idx}`, `reminders[${idx}].remind_at`, false)}>
            ${errorHtmlFor('A2', `evt-reminder-time-${idx}`, `reminders[${idx}].remind_at`)}
          </div>
          <div class="evt-row-field">
            <label class="form-label" for="evt-reminder-role-${idx}">Reminder role mention</label>
            <select class="input reminder-role" id="evt-reminder-role-${idx}"${reminderLock ? ' disabled' : ''} data-field-id="A3" data-field-path="${escapeHtml(`reminders[${idx}].target_role_id`)}">${roleOpts.join('')}</select>
          </div>
          <div class="evt-row-actions">
            <button type="button" class="btn btn-sm btn-danger btn-remove-reminder" data-idx="${idx}"${reminderLock ? ' disabled' : ''} aria-label="Remove reminder">Remove</button>
          </div>
        </div>`;
    }).join('');
    const dangerHtml = mode === 'edit' && phase !== 'P4' ? `
      <div class="form-panel form-panel-danger evt-danger-zone" id="evt-danger-zone">
        <div class="form-panel-header"><div class="form-panel-title">Danger zone</div></div>
        <div class="form-panel-body">
          <p class="field-hint">Cancel the event without deleting registrations, winners or bracket history.</p>
          <button type="button" class="btn btn-danger" id="evt-cancel-event">Cancel event</button>
        </div>
      </div>` : '';
    return `
      <div class="form-grid">
        <div class="form-group span-2 evt-toggle-field">
          <label class="checkbox-row" for="evt-ping-everyone"><input type="checkbox" id="evt-ping-everyone" name="ping_everyone"${values.ping_everyone ? ' checked' : ''}${dis(a1)} data-field-id="A1"> <span>Mention @everyone</span></label>
          <span class="field-hint">Only applies when a new embed is posted; editing an existing post does not ping.</span>
          ${reasonHtml(a1.reason)}
        </div>
        <div class="form-section span-2 evt-subsection">
          <div class="form-section-header">
            <div>
              <h4 class="form-section-title">Reminders</h4>
              <div class="form-section-desc">Each row is a reminder time and optional role mention.</div>
            </div>
            <button type="button" class="btn btn-sm btn-secondary" id="evt-add-reminder"${reminderLock ? ' disabled' : ''}>Add reminder</button>
          </div>
          ${phase === 'P3' ? '<p class="field-hint">Bracket started - reminders are closed.</p>' : ''}
          ${reminderLock ? `<p class="field-lock-reason">${escapeHtml(reminderLock)}</p>` : ''}
          <div id="evt-reminders-container" class="flex flex-col evt-repeater-list">
            ${reminderRowsHtml || '<p class="field-hint">No reminders yet.</p>'}
          </div>
        </div>
        <details class="evt-disclosure span-2" id="evt-developer-disclosure">
          <summary>Developer</summary>
          <div class="form-group">
            <label class="form-label" for="evt-custom-messages">Custom messages (advanced JSON)</label>
            <textarea class="input" id="evt-custom-messages" name="custom_messages_json" rows="4"${dis(a4)} data-field-id="A4"${ariaFor('A4', 'evt-custom-messages', null, true)}>${escapeHtml(typeof values.custom_messages_json === 'string' ? values.custom_messages_json : JSON.stringify(values.custom_messages_json || {}, null, 2))}</textarea>
            <span class="field-hint" id="evt-custom-messages-hint">Stored for bot/custom integrations. No current bot feature reads this value.</span>
            ${errorHtmlFor('A4', 'evt-custom-messages')}
            ${reasonHtml(a4.reason)}
          </div>
        </details>
        ${dangerHtml}
      </div>`;
  }

  function emitEventsChanged(gid, eid) {
    try {
      if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('events:changed', { detail: { guildId: gid, eventId: eid } }));
      }
    } catch { /* noop */ }
  }
  function updateEndPreview() {
    const preview = modal.querySelector('#evt-end-preview');
    const hidden = modal.querySelector('#evt-duration');
    const endMs = endMsFromValues(values);
    if (preview) preview.textContent = endMs !== null
      ? `Ends: ${formatDateTimeLocal(endMs)} (${getBrowserTimezoneInfo()})`
      : 'No end time (0h 0m).';
    if (hidden) hidden.value = `${String(Number(values.duration_hours) || 0).padStart(2, '0')}:${String(Number(values.duration_minutes) || 0).padStart(2, '0')}`;
  }
  function refreshDrawState() {
    const panel = modal.querySelector('#evt-giveaway-draw-panel');
    if (!panel) return;
    const winners = parseEventWinnerList(serverEvent);
    const isCompleted = phase === 'P4' || displayStatusValue(serverEvent ? serverEvent.status : '') === 'completed';
    let reason = '';
    if (winners.length > 0 || isCompleted) reason = 'Winners already drawn - a completed giveaway cannot be drawn again.';
    else if (acceptedPoolCount() <= 0) reason = 'No accepted entrants yet.';
    else if (isDirty()) reason = 'Save changes before drawing winners.';
    const btn = panel.querySelector('#evt-giveaway-draw');
    if (btn) btn.disabled = Boolean(reason);
    const oldReason = panel.querySelector('#evt-giveaway-draw-reason');
    if (oldReason) oldReason.remove();
    if (reason && btn) {
      const span = document.createElement('span');
      span.className = 'field-hint';
      span.id = 'evt-giveaway-draw-reason';
      span.textContent = reason;
      btn.insertAdjacentElement('afterend', span);
    }
  }
  async function changeEventType(nextType) {
    if (nextType === values.event_type) return;
    const res = switchType(values, nextType, {
      mode,
      phase,
      eventType: values.event_type,
      participants,
      hasRegistrations: activeRegistrations().length > 0,
      activeRegistrations: activeRegistrations().length,
      bracketStarted: phase === 'P3',
      matches,
      hasWinners: hasWinnersDrawn(),
      winnersDrawn: hasWinnersDrawn()
    });
    if (res.blocked) { toast(res.blockedReason || res.reason || 'Cannot change event type.', 'error'); return; }
    if (res.confirm) {
      const ok = await confirmAction({
        title: res.confirm.title,
        body: res.confirm.body,
        confirmLabel: res.confirm.confirmLabel,
        danger: res.confirm.danger
      });
      if (!ok) return;
    }
    values = res.values;
    markDirty();
    errors = [];
    renderAll();
  }
  async function handleGuildSwitch(newGuildId) {
    if (!newGuildId || String(newGuildId) === String(currentGuildId)) return;
    currentGuildId = String(newGuildId);
    const bs = await loadEditorBootstrap(currentGuildId, null);
    channelsAndRoles = bs.channelsAndRoles || { channels: [], roles: [] };
    templates = Array.isArray(bs.templates) ? bs.templates : [];
    missing = bs.missing || {};
    canManageGuild = Boolean(bs.canManageGuild);
    values.role_library = (bs.roleLibrary || []).map((r) => ({ id: r.id, name: r.name || '', emoji: r.emoji || '', color: r.color || '' }));
    values.channel_id = '';
    values.auto_role_id = null;
    values.channel_config = null;
    values.roles = (values.roles || []).map((r) => ({ ...r, guild_role_id: null }));
    markDirty();
    renderAll();
  }
  async function applySelectedTemplate(template, { editApply = false } = {}) {
    if (!template) return false;
    if (editApply || isDirty()) {
      const copy = confirmCopy('applyTemplate', { name: template.name || 'Template' });
      const ok = await confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
      if (!ok) return false;
    }
    const res = applyTemplate(values, template, {
      channels: channelsAndRoles.channels,
      channelIds: (channelsAndRoles.channels || []).map((c) => c.id),
      guildRoles: channelsAndRoles.roles,
      libraryRoles: values.role_library || [],
      libraryRoleIds: (values.role_library || []).map((r) => r.id)
    });
    values = res.values;
    values.template_id = template.id || values.template_id;
    templateWarnings = Array.isArray(res.warnings) && res.warnings.length ? res.warnings.join(' ') : '';
    if (templateWarnings) toast(templateWarnings, 'warning');
    markDirty();
    return true;
  }
  function handleJudgeAdd() {
    if (fieldLock('T6').locked) return;
    const input = modal.querySelector('#evt-judge-input');
    const raw = String(input ? input.value : '').trim();
    if (!raw || !/^\d+$/.test(raw)) {
      judgeInputError = MESSAGES.T6;
      judgeAddHint = '';
      renderStep();
      return;
    }
    const judges = Array.isArray(values.judges) ? values.judges : [];
    if (judges.includes(raw)) {
      judgeInputError = '';
      judgeAddHint = 'Already a judge.';
      renderStep();
      return;
    }
    values.judges = [...judges, raw];
    judgeInputError = '';
    judgeAddHint = '';
    markDirty();
    renderStep();
  }
  async function handleJudgeRemove(id) {
    if (fieldLock('T6').locked) return;
    const copy = confirmCopy('removeJudge');
    const ok = await confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
    if (!ok) return;
    values.judges = (values.judges || []).filter((j) => String(j) !== String(id));
    markDirty();
    renderStep();
  }
  async function handleDrawWinners() {
    if (!currentEventId) return;
    const btn = modal.querySelector('#evt-giveaway-draw');
    if (btn && btn.disabled) return;
    const copy = confirmCopy('drawWinners', { winnerCount: Number(values.winner_count) || 1 });
    const ok = await confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
    if (!ok) return;
    const res = await editorRequest(`/api/events/${encodeURIComponent(currentEventId)}/giveaway/draw`, { method: 'POST', body: {} });
    if (!res.ok) { toast(res.error || 'Failed to draw winners.', 'error'); return; }
    const detailRes = await editorRequest(`/api/guild/${currentGuildId}/events/${currentEventId}`);
    if (detailRes.ok && detailRes.data && detailRes.data.event) {
      serverEvent = detailRes.data.event;
      participants = Array.isArray(detailRes.data.participants) ? detailRes.data.participants : participants;
      formResponses = Array.isArray(detailRes.data.formResponses) ? detailRes.data.formResponses : formResponses;
      const nextLib = values.role_library || [];
      values = buildInitialEditorValues({ details: detailRes.data, roleLibrary: nextLib, channelsAndRoles, templates }, 'edit');
      originalValues = deepCloneValues(values);
      baselineValues = JSON.stringify(values);
      rolesSnapshot = JSON.stringify(buildRolesPayload(values, { applyTo: 'series' }).roles);
      remindersSnapshot = JSON.stringify(buildRemindersPayload(values).reminders);
      originalJudges = Array.isArray(values.judges) ? values.judges.slice() : [];
      dirty = false;
      phase = computePhase({ event: serverEvent, participants, matches });
    } else {
      phase = 'P4';
      if (serverEvent) {
        serverEvent.status = 'completed';
        if (res.data && Array.isArray(res.data.winners)) serverEvent.winners_json = JSON.stringify(res.data.winners);
      }
    }
    emitEventsChanged(currentGuildId, currentEventId);
    toast('Winners drawn.');
    renderAll();
  }
  async function handleLibrarySave(idx) {
    if (!canManageGuild) return;
    const row = values.role_library[idx];
    if (!row) return;
    const libErrs = validateStep('signups', { ...values, roles: [], custom_fields: [] }, validationCtx()).errors
      .filter((e) => (e.fieldId === 'R9' || e.fieldId === 'R11') && String(e.path || '').startsWith(`role_library[${idx}]`));
    if (libErrs.length) { toast(libErrs[0].message, 'error'); return; }
    const norm = { name: String(row.name || '').trim(), emoji: row.emoji || null, color: String(row.color || '').trim() || null };
    const res = row.id
      ? await editorRequest(`/api/guild/${currentGuildId}/event-guild-roles/${encodeURIComponent(row.id)}`, { method: 'PUT', body: norm })
      : await editorRequest(`/api/guild/${currentGuildId}/event-guild-roles`, { method: 'POST', body: norm });
    if (!res.ok) { toast(res.error || 'Failed to save library role.', 'error'); return; }
    if (!row.id && res.data && res.data.id) row.id = res.data.id;
    row.name = norm.name;
    row.emoji = norm.emoji || '';
    row.color = norm.color || '';
    toast('Library role saved.');
    renderAll();
  }
  async function handleLibraryDelete(idx) {
    if (!canManageGuild) return;
    const row = values.role_library[idx];
    if (!row) return;
    if (row.id) {
      const linkCount = (values.roles || []).filter((r) => String(r.guild_role_id || '') === String(row.id)).length;
      const copy = confirmCopy('deleteLibraryRole', { name: row.name || 'this role', linkCount });
      const ok = await confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
      if (!ok) return;
      const res = await editorRequest(`/api/guild/${currentGuildId}/event-guild-roles/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      if (!res.ok) { toast(res.error || 'Failed to delete library role.', 'error'); return; }
      values.roles = (values.roles || []).map((r) => (String(r.guild_role_id || '') === String(row.id) ? { ...r, guild_role_id: null } : r));
    }
    values.role_library.splice(idx, 1);
    toast('Library role deleted.');
    renderAll();
  }
  async function handleCancelEvent() {
    const copy = confirmCopy('cancelEvent', { title: values.title || 'this event' });
    const ok = await confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
    if (!ok) return;
    const res = await editorRequest(`/api/guild/${currentGuildId}/events/${currentEventId}`, { method: 'DELETE' });
    if (!res.ok) { toast(res.error || 'Failed to cancel event.', 'error'); return; }
    toast('Event cancelled.');
    emitEventsChanged(currentGuildId, currentEventId);
    finishModal({ saved: true, eventId: currentEventId });
  }
  function bindStepEvents(stepId) {
    if (stepId === 'basics') {
      const group = modal.querySelector('#evt-type');
      if (group) {
        group.addEventListener('click', (e) => {
          const card = e.target.closest('[data-type-value]');
          if (!card || card.disabled) return;
          void changeEventType(card.dataset.typeValue);
        });
      }
      const guildSel = modal.querySelector('#evt-guild-select');
      if (guildSel) guildSel.addEventListener('change', (e) => { void handleGuildSwitch(e.target.value); });
      const titleInput = modal.querySelector('#evt-title');
      if (titleInput) titleInput.addEventListener('input', (e) => { values.title = e.target.value; markDirty(); updateFooter(); });
      const startInput = modal.querySelector('#evt-start');
      if (startInput) startInput.addEventListener('input', (e) => { values.start_time = e.target.value; markDirty(); updateEndPreview(); updateFooter(); });
      const statusSel = modal.querySelector('#evt-status');
      if (statusSel) {
        statusSel.addEventListener('change', (e) => {
          values.status = e.target.value;
          markDirty();
          renderStep();
        });
      }
      return;
    }
    if (stepId === 'details') {
      const descInput = modal.querySelector('#evt-desc');
      if (descInput) descInput.addEventListener('input', (e) => { values.description = e.target.value; markDirty(); });
      const tplSel = modal.querySelector('#evt-template');
      if (tplSel) {
        tplSel.addEventListener('change', async (e) => {
          const nextId = e.target.value || '';
          if (mode === 'edit') {
            values.template_id = nextId || null;
            markDirty();
            errors = errors.filter((err) => err.fieldId !== 'B3');
            renderStep();
            return;
          }
          if (!nextId) {
            values.template_id = null;
            markDirty();
            return;
          }
          const tpl = templates.find((t) => String(t.id) === String(nextId));
          if (!tpl) { values.template_id = nextId; markDirty(); return; }
          const applied = await applySelectedTemplate(tpl, { editApply: false });
          if (!applied) { renderStep(); return; }
          renderStep();
        });
      }
      const applyBtn = modal.querySelector('#evt-apply-template');
      if (applyBtn) {
        applyBtn.addEventListener('click', async () => {
          if (applyBtn.disabled) return;
          const tpl = templates.find((t) => String(t.id) === String(values.template_id));
          if (!tpl) { toast('Select a template to apply.', 'error'); return; }
          const applied = await applySelectedTemplate(tpl, { editApply: true });
          if (applied) { errors = []; renderStep(); updateFooter(); }
        });
      }
      const statusSel = modal.querySelector('#evt-status');
      if (statusSel) {
        statusSel.addEventListener('change', (e) => {
          values.status = e.target.value;
          markDirty();
          renderStep();
        });
      }
      return;
    }
    if (stepId === 'schedule') {
      const startInput = modal.querySelector('#evt-start');
      if (startInput) startInput.addEventListener('input', (e) => { values.start_time = e.target.value; markDirty(); updateEndPreview(); });
      const hoursInput = modal.querySelector('#evt-duration-hours');
      const minsInput = modal.querySelector('#evt-duration-minutes');
      if (hoursInput) hoursInput.addEventListener('input', (e) => { values.duration_hours = Math.max(0, parseInt(e.target.value, 10) || 0); markDirty(); updateEndPreview(); });
      if (minsInput) minsInput.addEventListener('input', (e) => { values.duration_minutes = Math.max(0, parseInt(e.target.value, 10) || 0); markDirty(); updateEndPreview(); });
      modal.querySelectorAll('[data-clear-field]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          const field = btn.getAttribute('data-clear-field');
          values[field] = null;
          const input = modal.querySelector(`#evt-${field === 'reg_open_time' ? 'reg-open' : 'reg-close'}`);
          if (input) input.value = '';
          markDirty();
        });
      });
      const recSel = modal.querySelector('#evt-recurrence-type');
      if (recSel) {
        recSel.addEventListener('change', (e) => {
          values.recurrence_type = e.target.value;
          markDirty();
          renderStep();
        });
      }
      const dayBoxes = Array.from(modal.querySelectorAll('.evt-rec-day'));
      dayBoxes.forEach((cb) => {
        cb.addEventListener('change', () => {
          const order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
          const checked = dayBoxes.filter((b) => b.checked).map((b) => b.value);
          values.recurrence_days = order.filter((d) => checked.includes(d));
          if (values.recurrence_days.length > 0 && (values.recurrence_type || 'none') === 'none') values.recurrence_type = 'weekly';
          markDirty();
          renderStep();
        });
      });
      const weeksInput = modal.querySelector('#evt-recurrence-weeks');
      if (weeksInput) weeksInput.addEventListener('input', (e) => { values.recurrence_weeks = Math.max(0, Math.min(52, parseInt(e.target.value, 10) || 0)); markDirty(); });
      const weeksCb = modal.querySelector('#evt-recurrence-weeks-unlimited');
      if (weeksCb) {
        weeksCb.addEventListener('change', (e) => {
          values.recurrence_weeks_indefinite = e.target.checked;
          values.recurrence_indefinite = e.target.checked;
          if (e.target.checked) values.recurrence_weeks = 0;
          else if (!(Number(values.recurrence_weeks) > 0)) values.recurrence_weeks = 4;
          markDirty();
          renderStep();
        });
      }
      modal.querySelectorAll('input[name="evt-apply-scope"]').forEach((radio) => {
        radio.addEventListener('change', (e) => {
          if (e.target.checked) { values.apply_to = e.target.value; markDirty(); }
        });
      });
      return;
    }
    if (stepId === 'signups') {
      const capInput = modal.querySelector('#evt-capacity');
      if (capInput) capInput.addEventListener('input', (e) => { values.max_participants = Math.max(0, parseInt(e.target.value, 10) || 0); markDirty(); });
      const capUnlimited = modal.querySelector('#evt-capacity-unlimited');
      if (capUnlimited) {
        capUnlimited.addEventListener('change', (e) => {
          values.max_participants_unlimited = e.target.checked;
          if (e.target.checked) values.max_participants = 0;
          else if (!(Number(values.max_participants) > 0)) values.max_participants = 10;
          markDirty();
          renderStep();
        });
      }
      const waitlistCb = modal.querySelector('#evt-waitlist');
      if (waitlistCb) waitlistCb.addEventListener('change', (e) => { values.allow_waitlist = e.target.checked; markDirty(); });
      const approvalCb = modal.querySelector('#evt-approval');
      if (approvalCb) approvalCb.addEventListener('change', (e) => { values.require_approval = e.target.checked; markDirty(); });
      const addRoleBtn = modal.querySelector('#btn-add-event-role');
      if (addRoleBtn) {
        addRoleBtn.addEventListener('click', () => {
          if (addRoleBtn.disabled) return;
          values.roles = Array.isArray(values.roles) ? values.roles : [];
          values.roles.push({ guild_role_id: null, name: '', emoji: '', max_slots: 0 });
          markDirty();
          renderStep();
          modal.querySelector('#event-roles-container')?.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
      modal.querySelectorAll('[data-role-row]').forEach((rowEl) => {
        const idx = Number(rowEl.dataset.roleRow);
        const role = values.roles[idx];
        if (!role) return;
        const libSel = rowEl.querySelector('.role-library-link');
        if (libSel) {
          libSel.addEventListener('change', (e) => {
            role.guild_role_id = e.target.value || null;
            if (role.guild_role_id) {
              const lib = (values.role_library || []).find((l) => String(l.id) === String(role.guild_role_id));
              if (lib) {
                if (!String(role.name || '').trim()) role.name = lib.name || '';
                if (!String(role.emoji || '').trim()) role.emoji = lib.emoji || '';
              }
            }
            markDirty();
            renderStep();
          });
        }
        const nameInput = rowEl.querySelector('.role-name');
        if (nameInput) nameInput.addEventListener('input', (e) => { role.name = e.target.value; markDirty(); });
        const pickerBtn = rowEl.querySelector('.btn-open-role-picker');
        if (pickerBtn) {
          pickerBtn.addEventListener('click', () => {
            if (pickerBtn.disabled) return;
            openEmojiAndStickerPicker(role.emoji || '', (icon) => { role.emoji = icon; markDirty(); renderStep(); });
          });
        }
        const clearIcon = rowEl.querySelector('.btn-clear-role-emoji');
        if (clearIcon) {
          clearIcon.addEventListener('click', () => { if (clearIcon.disabled) return; role.emoji = ''; markDirty(); renderStep(); });
        }
        const slotsInput = rowEl.querySelector('.role-slots');
        if (slotsInput) slotsInput.addEventListener('input', (e) => { role.max_slots = Math.max(0, parseInt(e.target.value, 10) || 0); markDirty(); });
        const slotsUnlimited = rowEl.querySelector('.role-slots-unlimited');
        if (slotsUnlimited) {
          slotsUnlimited.addEventListener('change', (e) => {
            if (e.target.checked) role.max_slots = 0;
            else if (!(Number(role.max_slots) > 0)) role.max_slots = 5;
            markDirty();
            renderStep();
          });
        }
        const upBtn = rowEl.querySelector('.btn-role-up');
        if (upBtn) upBtn.addEventListener('click', () => {
          if (upBtn.disabled || idx <= 0) return;
          const arr = values.roles;
          const tmp = arr[idx - 1]; arr[idx - 1] = arr[idx]; arr[idx] = tmp;
          markDirty(); renderStep();
        });
        const downBtn = rowEl.querySelector('.btn-role-down');
        if (downBtn) downBtn.addEventListener('click', () => {
          if (downBtn.disabled || idx >= values.roles.length - 1) return;
          const arr = values.roles;
          const tmp = arr[idx + 1]; arr[idx + 1] = arr[idx]; arr[idx] = tmp;
          markDirty(); renderStep();
        });
        const removeBtn = rowEl.querySelector('.btn-remove-event-role');
        if (removeBtn) removeBtn.addEventListener('click', () => {
          if (removeBtn.disabled) return;
          values.roles.splice(idx, 1);
          markDirty(); renderStep();
        });
      });
      modal.querySelectorAll('[data-library-row]').forEach((rowEl) => {
        const idx = Number(rowEl.dataset.libraryRow);
        const row = values.role_library[idx];
        if (!row) return;
        const nameInput = rowEl.querySelector('.lib-name');
        if (nameInput) nameInput.addEventListener('input', (e) => { row.name = e.target.value; markDirty(); });
        const picker = rowEl.querySelector('.btn-lib-picker');
        if (picker) picker.addEventListener('click', () => {
          if (picker.disabled) return;
          openEmojiAndStickerPicker(row.emoji || '', (icon) => { row.emoji = icon; markDirty(); renderStep(); });
        });
        const colorInput = rowEl.querySelector('.lib-color');
        const colorHex = rowEl.querySelector('.lib-color-hex');
        if (colorInput) colorInput.addEventListener('input', (e) => {
          row.color = e.target.value;
          if (colorHex) colorHex.value = e.target.value;
          markDirty();
        });
        if (colorHex) colorHex.addEventListener('input', (e) => {
          row.color = e.target.value;
          if (validHexColor(e.target.value) && colorInput) colorInput.value = e.target.value;
          markDirty();
        });
        const saveBtn = rowEl.querySelector('.btn-lib-save');
        if (saveBtn) saveBtn.addEventListener('click', () => { void handleLibrarySave(idx); });
        const delBtn = rowEl.querySelector('.btn-lib-delete');
        if (delBtn) delBtn.addEventListener('click', () => { void handleLibraryDelete(idx); });
      });
      const addLibBtn = modal.querySelector('#btn-add-library-role');
      if (addLibBtn) {
        addLibBtn.addEventListener('click', () => {
          if (addLibBtn.disabled) return;
          values.role_library = Array.isArray(values.role_library) ? values.role_library : [];
          values.role_library.push({ id: null, name: '', emoji: '', color: '' });
          markDirty();
          renderStep();
        });
      }
      const addFieldBtn = modal.querySelector('#btn-add-field');
      if (addFieldBtn) {
        addFieldBtn.addEventListener('click', () => {
          if (addFieldBtn.disabled) return;
          values.custom_fields = Array.isArray(values.custom_fields) ? values.custom_fields : [];
          values.custom_fields.push({
            label: '', field_type: 'text', required: false, options: [],
            field_key: `field_${values.custom_fields.length}`, validation_rules: '{}'
          });
          markDirty();
          renderStep();
          modal.querySelector('#custom-fields-container')?.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
      modal.querySelectorAll('[data-field-row]').forEach((rowEl) => {
        const idx = Number(rowEl.dataset.fieldRow);
        const f = values.custom_fields[idx];
        if (!f) return;
        const labelInput = rowEl.querySelector('.field-label');
        if (labelInput) labelInput.addEventListener('input', (e) => { f.label = e.target.value; markDirty(); });
        const typeSel = rowEl.querySelector('.field-type');
        if (typeSel) typeSel.addEventListener('change', (e) => { f.field_type = e.target.value; markDirty(); renderStep(); });
        const reqCb = rowEl.querySelector('.field-required');
        if (reqCb) reqCb.addEventListener('change', (e) => { f.required = e.target.checked; markDirty(); });
        rowEl.querySelectorAll('.field-choice-input').forEach((input, optIdx) => {
          input.addEventListener('input', (e) => {
            if (!Array.isArray(f.options)) f.options = [];
            f.options[optIdx] = e.target.value;
            markDirty();
          });
        });
        rowEl.querySelectorAll('.btn-remove-choice').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (btn.disabled) return;
            const optIdx = Number(btn.dataset.opt);
            if (Array.isArray(f.options)) f.options.splice(optIdx, 1);
            markDirty(); renderStep();
          });
        });
        const addChoice = rowEl.querySelector('.btn-add-field-choice');
        if (addChoice) addChoice.addEventListener('click', () => {
          if (addChoice.disabled) return;
          if (!Array.isArray(f.options)) f.options = [];
          f.options.push('');
          markDirty(); renderStep();
        });
        const keyInput = rowEl.querySelector('.field-key');
        if (keyInput) keyInput.addEventListener('input', (e) => { f.field_key = e.target.value; f._keyEdited = true; markDirty(); });
        const rulesInput = rowEl.querySelector('.field-validation-rules');
        if (rulesInput) rulesInput.addEventListener('input', (e) => { f.validation_rules = e.target.value; markDirty(); });
        const upBtn = rowEl.querySelector('.btn-field-up');
        if (upBtn) upBtn.addEventListener('click', () => {
          if (upBtn.disabled || idx <= 0) return;
          const arr = values.custom_fields;
          const tmp = arr[idx - 1]; arr[idx - 1] = arr[idx]; arr[idx] = tmp;
          markDirty(); renderStep();
        });
        const downBtn = rowEl.querySelector('.btn-field-down');
        if (downBtn) downBtn.addEventListener('click', () => {
          if (downBtn.disabled || idx >= values.custom_fields.length - 1) return;
          const arr = values.custom_fields;
          const tmp = arr[idx + 1]; arr[idx + 1] = arr[idx]; arr[idx] = tmp;
          markDirty(); renderStep();
        });
        const removeBtn = rowEl.querySelector('.btn-remove-field');
        if (removeBtn) removeBtn.addEventListener('click', () => {
          if (removeBtn.disabled) return;
          values.custom_fields.splice(idx, 1);
          markDirty(); renderStep();
        });
      });
      return;
    }
    if (stepId === 'typeSpecific') {
      const gotoBtn = modal.querySelector('[data-goto-step]');
      if (gotoBtn) gotoBtn.addEventListener('click', () => {
        const idx = EDITOR_STEPS.findIndex((s) => s.id === gotoBtn.getAttribute('data-goto-step'));
        if (idx >= 0) { errors = []; stepIndex = idx; renderAll(); }
      });
      const formatGroup = modal.querySelector('#evt-tournament-format');
      if (formatGroup) {
        formatGroup.addEventListener('click', (e) => {
          const card = e.target.closest('[data-format-value]');
          if (!card || card.disabled) return;
          const next = card.getAttribute('data-format-value');
          if (next === values.tournament_format) return;
          values.tournament_format = next;
          if (next !== '3v3') values.team_mode = 'random';
          errors = errors.filter((err) => !['T1', 'T2'].includes(err.fieldId));
          markDirty();
          renderStep();
        });
      }
      modal.querySelectorAll('input[name="evt-team-mode"]').forEach((radio) => {
        radio.addEventListener('change', (e) => { if (e.target.checked) { values.team_mode = e.target.value; markDirty(); } });
      });
      const livesSel = modal.querySelector('#evt-tournament-lives');
      if (livesSel) livesSel.addEventListener('change', (e) => { values.max_lives = parseInt(e.target.value, 10) || 1; markDirty(); });
      const placementSel = modal.querySelector('#evt-placement-mode');
      if (placementSel) placementSel.addEventListener('change', (e) => { values.placement_mode = e.target.value; markDirty(); });
      const tourneyReward = modal.querySelector('#evt-tournament-reward');
      if (tourneyReward) tourneyReward.addEventListener('input', (e) => { values.reward = e.target.value; markDirty(); });
      const giveawayReward = modal.querySelector('#evt-giveaway-reward');
      if (giveawayReward) giveawayReward.addEventListener('input', (e) => { values.reward = e.target.value; markDirty(); refreshDrawState(); });
      const giveawayWinners = modal.querySelector('#evt-giveaway-winners');
      if (giveawayWinners) giveawayWinners.addEventListener('input', (e) => { values.winner_count = Math.max(1, parseInt(e.target.value, 10) || 1); markDirty(); refreshDrawState(); });
      const judgeInput = modal.querySelector('#evt-judge-input');
      if (judgeInput) judgeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); handleJudgeAdd(); } });
      const addJudgeBtn = modal.querySelector('#evt-add-judge');
      if (addJudgeBtn) addJudgeBtn.addEventListener('click', () => { if (!addJudgeBtn.disabled) handleJudgeAdd(); });
      modal.querySelectorAll('.btn-remove-judge').forEach((btn) => {
        btn.addEventListener('click', () => { if (!btn.disabled) void handleJudgeRemove(btn.dataset.judgeId); });
      });
      const drawBtn = modal.querySelector('#evt-giveaway-draw');
      if (drawBtn) drawBtn.addEventListener('click', () => { void handleDrawWinners(); });
      const podiumInputs = Array.from(modal.querySelectorAll('.evt-podium-input'));
      podiumInputs.forEach((input) => {
        input.addEventListener('input', () => {
          const byKey = {};
          podiumInputs.forEach((inp) => { byKey[inp.dataset.podiumKey] = inp.value; });
          values.podium_json = { '1st': byKey['1st'] || '', '2nd': byKey['2nd'] || '', '3rd': byKey['3rd'] || '' };
          markDirty();
          updateFooter();
        });
      });
      return;
    }
    if (stepId === 'channels') {
      const channelSel = modal.querySelector('#evt-channel');
      if (channelSel) channelSel.addEventListener('change', (e) => { values.channel_id = e.target.value || ''; markDirty(); });
      const roleSel = modal.querySelector('#evt-role');
      if (roleSel) roleSel.addEventListener('change', (e) => { values.auto_role_id = e.target.value || null; markDirty(); });
      const autoType = modal.querySelector('#evt-auto-channel-type');
      if (autoType) autoType.addEventListener('change', (e) => { values.auto_channel_type = e.target.value; markDirty(); });
      const chEnable = modal.querySelector('#evt-channel-enable');
      if (chEnable) {
        chEnable.addEventListener('change', (e) => {
          values.channel_config = e.target.checked ? { text: null, voice: null } : null;
          markDirty();
          renderStep();
        });
      }
      const textEnable = modal.querySelector('#evt-ch-text-enable');
      if (textEnable) {
        textEnable.addEventListener('change', (e) => {
          const cfg = rawChannelCfg();
          if (e.target.checked) cfg.text = cfg.text || { mode: 'temp', channelId: '' };
          else cfg.text = null;
          values.channel_config = cfg;
          markDirty();
          renderStep();
        });
      }
      modal.querySelectorAll('input[name="evt-ch-text-mode"]').forEach((radio) => {
        radio.addEventListener('change', (e) => {
          if (!e.target.checked) return;
          const cfg = rawChannelCfg();
          cfg.text = cfg.text || { mode: 'temp', channelId: '' };
          cfg.text.mode = e.target.value;
          if (e.target.value !== 'dedicated') cfg.text.channelId = '';
          values.channel_config = cfg;
          markDirty();
          renderStep();
        });
      });
      const textChan = modal.querySelector('#evt-ch-text-channel');
      if (textChan) textChan.addEventListener('change', (e) => {
        const cfg = rawChannelCfg();
        cfg.text = cfg.text || { mode: 'dedicated', channelId: '' };
        cfg.text.channelId = e.target.value || '';
        values.channel_config = cfg;
        markDirty();
      });
      const voiceEnable = modal.querySelector('#evt-ch-voice-enable');
      if (voiceEnable) {
        voiceEnable.addEventListener('change', (e) => {
          const cfg = rawChannelCfg();
          if (e.target.checked) cfg.voice = cfg.voice || { mode: 'temp', channelId: '' };
          else cfg.voice = null;
          values.channel_config = cfg;
          markDirty();
          renderStep();
        });
      }
      modal.querySelectorAll('input[name="evt-ch-voice-mode"]').forEach((radio) => {
        radio.addEventListener('change', (e) => {
          if (!e.target.checked) return;
          const cfg = rawChannelCfg();
          cfg.voice = cfg.voice || { mode: 'temp', channelId: '' };
          cfg.voice.mode = e.target.value;
          if (e.target.value !== 'dedicated') cfg.voice.channelId = '';
          values.channel_config = cfg;
          markDirty();
          renderStep();
        });
      });
      const voiceChan = modal.querySelector('#evt-ch-voice-channel');
      if (voiceChan) voiceChan.addEventListener('change', (e) => {
        const cfg = rawChannelCfg();
        cfg.voice = cfg.voice || { mode: 'dedicated', channelId: '' };
        cfg.voice.channelId = e.target.value || '';
        values.channel_config = cfg;
        markDirty();
      });
      const banner = modal.querySelector('#evt-banner');
      if (banner) banner.addEventListener('input', (e) => { values.banner_url = e.target.value; markDirty(); });
      const embedColor = modal.querySelector('#evt-embed-color');
      const embedHex = modal.querySelector('#evt-embed-color-hex');
      const embedSwatch = modal.querySelector('#evt-embed-swatch');
      if (embedColor) embedColor.addEventListener('input', (e) => {
        values.embed_color = e.target.value;
        if (embedHex) embedHex.value = e.target.value;
        if (embedSwatch) embedSwatch.style.background = e.target.value;
        markDirty();
      });
      if (embedHex) embedHex.addEventListener('input', (e) => {
        values.embed_color = e.target.value;
        if (validHexColor(e.target.value)) {
          if (embedColor) embedColor.value = e.target.value;
          if (embedSwatch) embedSwatch.style.background = e.target.value;
        }
        markDirty();
      });
      return;
    }
    if (stepId === 'advanced') {
      const pingCb = modal.querySelector('#evt-ping-everyone');
      if (pingCb) pingCb.addEventListener('change', (e) => { values.ping_everyone = e.target.checked; markDirty(); });
      modal.querySelectorAll('[data-reminder-row]').forEach((rowEl) => {
        const idx = Number(rowEl.dataset.reminderRow);
        const row = values.reminders[idx];
        if (!row) return;
        const timeInput = rowEl.querySelector('.reminder-time');
        if (timeInput) timeInput.addEventListener('input', (e) => { row.remind_at = e.target.value; markDirty(); });
        const roleSel = rowEl.querySelector('.reminder-role');
        if (roleSel) roleSel.addEventListener('change', (e) => { row.target_role_id = e.target.value || null; markDirty(); });
        const removeBtn = rowEl.querySelector('.btn-remove-reminder');
        if (removeBtn) removeBtn.addEventListener('click', () => {
          if (removeBtn.disabled) return;
          values.reminders.splice(idx, 1);
          markDirty(); renderStep();
        });
      });
      const addReminderBtn = modal.querySelector('#evt-add-reminder');
      if (addReminderBtn) addReminderBtn.addEventListener('click', () => {
        if (addReminderBtn.disabled) return;
        values.reminders = Array.isArray(values.reminders) ? values.reminders : [];
        values.reminders.push({ remind_at: '', target_role_id: null });
        markDirty();
        renderStep();
      });
      const customMessages = modal.querySelector('#evt-custom-messages');
      if (customMessages) customMessages.addEventListener('input', (e) => { values.custom_messages_json = e.target.value; markDirty(); });
      const cancelBtn = modal.querySelector('#evt-cancel-event');
      if (cancelBtn) cancelBtn.addEventListener('click', () => { void handleCancelEvent(); });
      return;
    }
  }
  function openSaveAsTemplate() {
    if (!canManageGuild || saving) return;
    openTemplateEditorModal(currentGuildId, null, {
      source: 'editor',
      values: deepCloneValues(values),
      mode,
      canManageGuild,
      onSaved: (saved) => {
        if (!saved) return;
        if (saved.template) {
          const idx = templates.findIndex((t) => String(t.id) === String(saved.template.id));
          if (idx >= 0) templates[idx] = saved.template; else templates.push(saved.template);
        }
        if (saved.templateId) values.template_id = saved.templateId;
        markDirty();
        renderStep();
        updateFooter();
      }
    });
  }
  function handleStepperClick(e) {
    const btn = e.target.closest('[data-step-index]');
    if (!btn || saving) return;
    const idx = Number(btn.dataset.stepIndex);
    if (!Number.isInteger(idx) || idx === stepIndex) return;
    if (idx < stepIndex) {
      errors = [];
      stepIndex = idx;
      renderAll();
      return;
    }
    for (let i = 0; i < idx; i++) {
      const res = validateEditorStep(EDITOR_STEPS[i].id);
      if (!res.valid) {
        stepIndex = i;
        errors = res.errors;
        renderAll();
        focusFirstInvalid(errors);
        return;
      }
    }
    errors = [];
    stepIndex = idx;
    renderAll();
  }
  function handleBack() {
    if (saving) return;
    if (stepIndex > 0) {
      errors = [];
      stepIndex -= 1;
      renderAll();
    }
  }
  function handleNext() {
    if (saving) return;
    const stepId = EDITOR_STEPS[stepIndex].id;
    const res = validateEditorStep(stepId);
    if (!res.valid) {
      errors = res.errors;
      renderStep();
      focusFirstInvalid(errors);
      return;
    }
    errors = [];
    if (stepIndex < EDITOR_STEPS.length - 1) {
      stepIndex += 1;
      renderAll();
    }
  }
  async function askConfirmCopy(copy) {
    if (!copy) return true;
    return confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
  }
  async function confirmPendingChanges() {
    if (mode !== 'edit') return true;
    const origStatus = displayStatusValue(serverEvent ? serverEvent.status : '');
    const desiredStatus = String(values.status || '').toLowerCase();
    if (origStatus === 'published' && desiredStatus === 'paused') {
      if (!(await askConfirmCopy(confirmCopy('pauseEvent')))) return false;
    }
    if (phase === 'P2') {
      if (values.event_type === 'tournament' && String(values.team_mode) !== String(originalValues.team_mode)) {
        if (!(await askConfirmCopy(confirmCopy('teamModeChange', { teamMode: values.team_mode })))) return false;
      }
      if (values.event_type === 'tournament' && (Number(values.max_lives) !== Number(originalValues.max_lives) || String(values.placement_mode) !== String(originalValues.placement_mode))) {
        if (!(await askConfirmCopy(confirmCopy('bracketRulesChange')))) return false;
      }
      const approved = approvedParticipants().length;
      if (values.max_participants_unlimited !== true && Number(values.max_participants) >= 0 && Number(values.max_participants) < approved) {
        if (!(await askConfirmCopy(confirmCopy('lowerCapacity', { approvedCount: approved })))) return false;
      }
      for (const r of (values.roles || [])) {
        const assigned = registrantsForRole(r.name);
        if (Number(r.max_slots) > 0 && Number(r.max_slots) < assigned) {
          if (!(await askConfirmCopy(confirmCopy('lowerRoleSlots', { approvedCount: assigned, roleName: r.name })))) return false;
        }
      }
      const closeMs = values.reg_close_time ? parseDateTime(values.reg_close_time) : null;
      if (closeMs !== null && closeMs <= Date.now() && String(values.reg_close_time || '') !== String(originalValues.reg_close_time || '') && desiredStatus !== 'paused') {
        if (!(await askConfirmCopy(confirmCopy('closeSignupsNow', { registrants: activeRegistrations().length })))) return false;
      }
    }
    const posted = Boolean(serverEvent && (serverEvent.message_id || serverEvent.discord_message_id || serverEvent.embed_message_id));
    if (posted && String(values.channel_id || '') !== String(originalValues.channel_id || '')) {
      const newCh = (channelsAndRoles.channels || []).find((c) => String(c.id) === String(values.channel_id));
      const oldCh = (channelsAndRoles.channels || []).find((c) => String(c.id) === String(originalValues.channel_id));
      const copy = confirmCopy('changeChannel', {
        newChannel: newCh ? newCh.name : (values.channel_id || 'the new channel'),
        oldChannel: oldCh ? oldCh.name : (originalValues.channel_id || 'the old channel')
      });
      if (!(await askConfirmCopy(copy))) return false;
    }
    if (values.event_type === 'tournament' && podiumShown() && isPodiumChanged() && podiumHasValue(originalValues.podium_json ?? (serverEvent && serverEvent.podium_json))) {
      if (!(await askConfirmCopy(confirmCopy('replacePodium')))) return false;
    }
    return true;
  }
  async function refreshServerLockState() {
    if (!currentEventId) return;
    const detailRes = await editorRequest(`/api/guild/${currentGuildId}/events/${currentEventId}`);
    if (detailRes.ok && detailRes.data && detailRes.data.event) {
      serverEvent = detailRes.data.event;
      participants = Array.isArray(detailRes.data.participants) ? detailRes.data.participants : participants;
      formResponses = Array.isArray(detailRes.data.formResponses) ? detailRes.data.formResponses : formResponses;
      phase = computePhase({ event: serverEvent, participants, matches });
      renderAll();
    } else {
      updateFooter();
    }
  }
  function partialFailure(part, message, savedId, wasCreate) {
    saving = false;
    failedSection = part;
    if (part === 'roles') pendingRolesWrite = true;
    if (part === 'reminders') pendingRemindersWrite = true;
    dirty = true;
    saveError = `Event saved, but ${part} failed: ${message || 'Unknown error'}. Press Save to retry.`;
    renderAll();
    toast(saveError, 'error');
    return undefined;
  }
  async function handleSave() {
    if (saving) return;
    if (terminalReadOnly()) return;
    const all = validateAll(values, validationCtx());
    if (!all.valid) {
      const err = all.errors[0];
      const targetId = editorStepIdForError(err);
      const targetIndex = Math.max(0, EDITOR_STEPS.findIndex((s) => s.id === targetId));
      stepIndex = targetIndex;
      errors = all.errors.filter((e) => editorStepIdForError(e) === EDITOR_STEPS[targetIndex].id);
      renderAll();
      focusFirstInvalid(errors);
      return;
    }
    errors = [];
    if (!(await confirmPendingChanges())) return;
    saving = true;
    saveError = '';
    failedSection = null;
    updateFooter();
    renderStepper();
    const wasCreate = mode === 'create';
    try {
      const payloadCtx = {
        original: originalValues,
        originalEvent: serverEvent,
        originalStatus: serverEvent ? serverEvent.status : undefined,
        currentStatus: serverEvent ? serverEvent.status : undefined,
        event: serverEvent,
        phase,
        podiumShown: podiumShown(),
        podiumChanged: isPodiumChanged(),
        originalPodium: originalValues.podium_json ?? (serverEvent && serverEvent.podium_json),
        applyToShown: isApplyToShown(),
        applyTo: values.apply_to,
        bracketStarted: phase === 'P3',
        statusChanged: serverEvent ? displayStatusValue(values.status) !== displayStatusValue(serverEvent.status) : undefined
      };
      const payload = buildPayload(values, mode, payloadCtx);
      if (mode === 'edit' && isApplyToShown()) payload.apply_to = values.apply_to === 'this' ? 'this' : 'series';
      const rolesPayload = buildRolesPayload(values, { applyTo: payload.apply_to ?? values.apply_to });
      const remindersPayload = buildRemindersPayload(values);
      const currentRolesJson = JSON.stringify(rolesPayload.roles);
      const currentRemindersJson = JSON.stringify(remindersPayload.reminders);
      let finalId = currentEventId;
      if (wasCreate) {
        const postRes = await editorRequest(`/api/guild/${currentGuildId}/events`, { method: 'POST', body: payload });
        if (!postRes.ok) {
          saving = false;
          saveError = postRes.error || 'Failed to create event.';
          renderSaveError();
          updateFooter();
          toast(saveError, 'error');
          return;
        }
        finalId = postRes.data && postRes.data.id ? String(postRes.data.id) : null;
        if (!finalId) {
          saving = false;
          saveError = 'The server did not return the new event ID.';
          renderSaveError();
          updateFooter();
          toast(saveError, 'error');
          return;
        }
        currentEventId = finalId;
        mode = 'edit';
        const createdStatus = payload.status || 'published';
        serverEvent = {
          ...(serverEvent || {}),
          id: finalId,
          guild_id: currentGuildId,
          event_type: payload.event_type,
          status: createdStatus,
          start_time: payload.start_time,
          end_time: payload.end_time,
          recurrence_type: payload.recurrence_type,
          recurrence_days: payload.recurrence_days,
          recurrence_weeks: payload.recurrence_weeks,
          max_lives: payload.max_lives,
          tournament_format: payload.tournament_format,
          team_mode: payload.team_mode,
          placement_mode: payload.placement_mode,
          channel_id: payload.channel_id,
          template_id: payload.template_id,
          banner_url: payload.banner_url,
          embed_color: payload.embed_color,
          podium_json: payload.podium_json || null,
          custom_messages_json: payload.custom_messages_json
        };
        originalValues = deepCloneValues(values);
        phase = computePhase({ event: serverEvent, participants, matches });
        pendingRolesWrite = true;
        pendingRemindersWrite = true;
        renderAll();
      } else {
        const putRes = await editorRequest(`/api/guild/${currentGuildId}/events/${currentEventId}`, { method: 'PUT', body: payload });
        if (!putRes.ok) {
          saving = false;
          saveError = putRes.error || 'Failed to save event.';
          renderSaveError();
          updateFooter();
          renderStepper();
          toast(saveError, 'error');
          if (putRes.status === 409) await refreshServerLockState();
          return;
        }
        serverEvent = {
          ...(serverEvent || {}),
          ...payload,
          status: payload.status || (serverEvent ? serverEvent.status : displayStatusValue(values.status)),
          podium_json: payload.podium_json !== undefined ? payload.podium_json : (serverEvent ? serverEvent.podium_json : null)
        };
        originalValues = deepCloneValues(values);
        phase = computePhase({ event: serverEvent, participants, matches });
      }
      const doRoles = wasCreate || pendingRolesWrite || currentRolesJson !== rolesSnapshot;
      if (doRoles) {
        const r = await editorRequest(`/api/guild/${currentGuildId}/events/${finalId}/roles`, { method: 'PUT', body: rolesPayload });
        if (!r.ok) { partialFailure('roles', r.error, finalId, wasCreate); return; }
        pendingRolesWrite = false;
        rolesSnapshot = currentRolesJson;
      }
      const doReminders = wasCreate || pendingRemindersWrite || currentRemindersJson !== remindersSnapshot;
      if (doReminders) {
        const r = await editorRequest(`/api/events/${finalId}/reminders`, { method: 'PUT', body: remindersPayload });
        if (!r.ok) { partialFailure('reminders', r.error, finalId, wasCreate); return; }
        pendingRemindersWrite = false;
        remindersSnapshot = currentRemindersJson;
      }
      const currentJudgeIds = values.event_type === 'tournament' ? (Array.isArray(values.judges) ? values.judges.slice() : []) : [];
      const addedJudges = currentJudgeIds.filter((id) => !originalJudges.includes(id));
      const removedJudges = originalJudges.filter((id) => !currentJudgeIds.includes(id));
      for (const id of addedJudges) {
        const r = await editorRequest(`/api/tournament/${finalId}/judges`, { method: 'POST', body: { targetUserId: id } });
        if (!r.ok) { partialFailure('judges', r.error, finalId, wasCreate); return; }
      }
      for (const id of removedJudges) {
        const r = await editorRequest(`/api/tournament/${finalId}/judges/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!r.ok) { partialFailure('judges', r.error, finalId, wasCreate); return; }
      }
      saving = false;
      const toastMsg = wasCreate
        ? 'Event created and published.'
        : ((payload.apply_to === 'this' || (isApplyToShown() && values.apply_to === 'this')) ? 'Event updated for this session only.' : (values.channel_id ? 'Event updated and synced to Discord.' : 'Event updated.'));
      toast(toastMsg);
      emitEventsChanged(currentGuildId, finalId);
      finishModal({ saved: true, eventId: finalId });
    } catch (err) {
      saving = false;
      saveError = (err && err.message) ? err.message : 'Failed to save event.';
      renderSaveError();
      updateFooter();
      toast(saveError, 'error');
    }
  }
  function finishModal(result) {
    if (cleanupModalEnhance) {
      try { cleanupModalEnhance(); } catch { /* noop */ }
      cleanupModalEnhance = null;
    }
    closeBackdrop(backdrop);
    resolveResult(result);
  }
  async function requestClose() {
    if (saving) return false;
    if (isDirty()) {
      const copy = confirmCopy('discardUnsaved');
      const ok = await confirmAction({ title: copy.title, body: copy.body, confirmLabel: copy.confirmLabel, danger: copy.danger });
      if (!ok) return false;
    }
    finishModal({ saved: false, eventId: currentEventId || (eventId ? String(eventId) : null) });
    return true;
  }
  function attachModalEnhance() {
    if (cleanupModalEnhance) {
      try { cleanupModalEnhance(); } catch { /* noop */ }
      cleanupModalEnhance = null;
    }
    cleanupModalEnhance = enhanceModal(backdrop, () => {
      void (async () => {
        const closed = await requestClose();
        if (!closed) attachModalEnhance();
      })();
    });
  }
  modal.querySelector('#editor-close-x').addEventListener('click', () => { void requestClose(); });
  modal.querySelector('#evt-stepper').addEventListener('click', handleStepperClick);
  modal.querySelector('#evt-back').addEventListener('click', handleBack);
  modal.querySelector('#evt-next').addEventListener('click', handleNext);
  modal.querySelector('#evt-save-template').addEventListener('click', openSaveAsTemplate);
  modal.querySelector('#event-editor-form').addEventListener('submit', (e) => {
    e.preventDefault();
    void handleSave();
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) void requestClose();
  });
  renderAll();
  attachModalEnhance();
  return await resultPromise;
}


async function openRosterModal(guildId, eventId) {
  let details = await api('/api/guild/' + guildId + '/events/' + eventId);
  if (!details || !details.event) {
    const pub = await api('/api/events/' + eventId + '/roster');
    if (pub && pub.event) {
      details = { event: pub.event, participants: pub.participants || [], customFields: pub.customFields || [], formResponses: [] };
    } else {
      window.open('/roster/' + eventId, '_blank');
      return;
    }
  }

  const { event, participants = [], customFields = [], formResponses = [] } = details;

  const responseMap = {};
  for (const r of formResponses) {
    if (!responseMap[r.user_id]) responseMap[r.user_id] = {};
    responseMap[r.user_id][r.field_id] = r.response_value;
  }

  let judgesList = [];
  if (event.event_type === 'tournament') {
    const judgesRes = await api('/api/guild/' + guildId + '/events/' + eventId + '/judges', { silent: true });
    judgesList = Array.isArray(judgesRes) ? judgesRes : [];
  }

  const fieldHeaders = customFields.map((f) => '<th scope="col">' + escapeHtml(f.label) + '</th>').join('');

  let rosterRowsHtml = '';
  if (participants.length === 0) {
    rosterRowsHtml = '<tr><td data-label="" colspan="' + (6 + customFields.length) + '" style="text-align:center; padding:20px; color:var(--text-muted);">No registrations yet.</td></tr>';
  } else {
    rosterRowsHtml = participants.map((p) => {
      const fieldCells = customFields.map((f) => '<td data-label="' + escapeHtml(f.label) + '">' + escapeHtml(responseMap[p.user_id]?.[f.id] || '-') + '</td>').join('');
      const approvalStatus = p.approval_status || 'approved';
      const isCheckedIn = Boolean(p.check_in_time);
      const displayName = p.game_username
        ? escapeHtml(p.game_username) + ' <span class="text-secondary text-sm">(@' + escapeHtml(p.username || 'user') + ')</span>'
        : '@' + escapeHtml(p.username || 'user');
      return `
        <tr data-participant-row="${escapeHtml(p.user_id)}">
          <td data-label="User" style="font-weight:600;">${displayName}</td>
          <td data-label="Status"><span class="badge ${p.status === 'accepted' ? 'success' : (p.status === 'waitlist' ? 'warning' : 'secondary')}">${escapeHtml(p.status || '')}</span></td>
          <td data-label="Role">${p.role_selected ? '<span class="badge info">' + escapeHtml(p.role_selected) + '</span>' : '-'}</td>
          <td data-label="Approval" data-col="approval"><span class="badge ${approvalStatus === 'approved' ? 'success' : (approvalStatus === 'pending' ? 'warning' : 'danger')}">${escapeHtml(approvalStatus)}</span></td>
          <td data-label="Attendance" data-col="attendance">${isCheckedIn ? 'Checked-in' : 'Not checked'}</td>
          ${fieldCells}
          <td data-label="Actions" style="text-align:right;">
            <div style="display:flex; gap:4px; justify-content:flex-end;">
              ${approvalStatus === 'pending' ? '<button class="btn btn-sm btn-success btn-approve-user" data-uid="' + escapeHtml(p.user_id) + '">Approve</button>' : ''}
              <button class="btn btn-sm btn-secondary btn-checkin-user" data-uid="${escapeHtml(p.user_id)}">${isCheckedIn ? 'Uncheck' : 'Check-In'}</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  const tourneyLinkBtnHtml = event.event_type === 'tournament'
    ? '<a href="/tournament/' + eventId + '" class="btn btn-sm btn-secondary">View bracket</a>'
    : '';
  const judgesHtml = event.event_type === 'tournament' ? `
    <div class="form-panel form-panel-danger roster-judges">
      <div class="form-panel-header">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <span class="form-panel-title">Tournament Judges Management</span>
          <span class="text-muted" style="font-size:var(--fs-80); font-weight:normal;">(Judges can generate matches and declare match winners)</span>
        </div>
      </div>
      <div class="form-panel-body">
        <div class="judge-add-row">
          <input type="text" class="input" id="judge-user-id-input" placeholder="Enter Discord User ID to assign as Judge">
          <button type="button" class="btn btn-sm btn-primary" id="btn-add-judge-submit">Add Judge</button>
        </div>
        <div id="judges-chips-container" class="chip-row"></div>
      </div>
    </div>` : '';

  const bodyHtml = `
    <div class="roster-toolbar">
      <p class="text-secondary text-sm" style="margin:0;">Total Registrations: ${participants.length}</p>
      <div class="roster-actions">
        ${tourneyLinkBtnHtml}
        <a href="/roster/${eventId}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">View Public Roster ↗</a>
        <a href="/api/guild/${guildId}/events/${eventId}/export?format=csv" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Export CSV</a>
        <a href="/api/guild/${guildId}/events/${eventId}/export?format=json" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Export JSON</a>
      </div>
    </div>
    <div class="table-responsive table-responsive-cards roster-table-wrap">
      <table class="table roster-table">
        <thead>
          <tr>
            <th scope="col">User</th>
            <th scope="col">Status</th>
            <th scope="col">Role</th>
            <th scope="col">Approval</th>
            <th scope="col">Attendance</th>
            ${fieldHeaders}
            <th scope="col" style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rosterRowsHtml}
        </tbody>
      </table>
    </div>
    ${judgesHtml}
  `;

  const handle = openOverlay({
    title: 'Participant Roster: ' + event.title,
    bodyHtml,
    variant: 'dialog',
    size: 'xl',
  });
  handle.element.classList.add('roster-overlay');
  const modal = handle.element;

  if (event.event_type === 'tournament') {
    const judgesSection = modal.querySelector('.roster-judges');
    const judgesChips = modal.querySelector('#judges-chips-container');
    const renderJudgesChips = () => {
      judgesChips.innerHTML = judgesList.length > 0 ? judgesList.map((j) => `
        <span class="chip">
          <span>ID: ${escapeHtml(j)}</span>
          <button type="button" class="btn-remove-judge chip-del" data-uid="${escapeHtml(j)}" aria-label="Remove judge">✕</button>
        </span>
      `).join('') : '<span class="text-muted text-sm">No judges assigned yet.</span>';
      judgesChips.querySelectorAll('.btn-remove-judge').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.uid;
          if (!(await confirmAction({
            title: 'Remove this judge?',
            body: 'Judge ' + uid + ' loses access to generate matches and declare winners for this tournament.',
            confirmLabel: 'Remove judge',
            danger: true,
          }))) return;
          const res = await api('/api/guild/' + guildId + '/events/' + eventId + '/judges/' + uid, { method: 'DELETE' });
          if (res && res.success) {
            toast('Judge removed');
            await refreshJudges();
          } else {
            toast('Failed to remove judge', 'error');
          }
        });
      });
    };
    const refreshJudges = async () => {
      const list = await api('/api/guild/' + guildId + '/events/' + eventId + '/judges');
      judgesList = Array.isArray(list) ? list : [];
      renderJudgesChips();
    };
    renderJudgesChips();
    judgesSection.querySelector('#btn-add-judge-submit').addEventListener('click', async () => {
      const inputEl = judgesSection.querySelector('#judge-user-id-input');
      const inputVal = inputEl.value.trim();
      if (!inputVal) return toast('Enter a valid user ID.', 'error');
      const res = await api('/api/guild/' + guildId + '/events/' + eventId + '/judges', {
        method: 'POST',
        body: JSON.stringify({ userId: inputVal })
      });
      if (res && res.success) {
        toast('Judge assigned successfully');
        inputEl.value = '';
        await refreshJudges();
      } else {
        toast('Failed to assign judge', 'error');
      }
    });
  }

  modal.querySelectorAll('.btn-approve-user').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/guild/' + guildId + '/events/' + eventId + '/participants/' + btn.dataset.uid, {
        method: 'PUT',
        body: JSON.stringify({ approval_status: 'approved', auto_role_id: event.auto_role_id })
      });
      if (res && res.success) {
        const p = participants.find((part) => String(part.user_id) === String(btn.dataset.uid));
        if (p) p.approval_status = 'approved';
        const row = btn.closest('tr');
        const cell = row?.querySelector('[data-col="approval"]');
        if (cell) cell.innerHTML = '<span class="badge success">approved</span>';
        btn.remove();
        toast('Participant approved');
      } else {
        toast(res?.error || 'Failed to approve participant', 'error');
      }
    });
  });

  modal.querySelectorAll('.btn-checkin-user').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const p = participants.find((part) => String(part.user_id) === String(btn.dataset.uid));
      const isCheckedIn = Boolean(p?.check_in_time);
      const nextCheckIn = isCheckedIn ? null : Date.now();
      const res = await api('/api/guild/' + guildId + '/events/' + eventId + '/participants/' + btn.dataset.uid, {
        method: 'PUT',
        body: JSON.stringify({
          approval_status: p?.approval_status || 'approved',
          check_in_time: nextCheckIn
        })
      });
      if (res && res.success) {
        if (p) p.check_in_time = nextCheckIn;
        const row = btn.closest('tr');
        const cell = row?.querySelector('[data-col="attendance"]');
        if (cell) cell.textContent = nextCheckIn ? 'Checked-in' : 'Not checked';
        btn.textContent = nextCheckIn ? 'Uncheck' : 'Check-In';
        toast(nextCheckIn ? 'User checked-in' : 'Check-in toggled off');
      } else {
        toast(res?.error || 'Failed to update check-in', 'error');
      }
    });
  });
}

function loadTemplates(guildId, preFetched = null) {
  const tbody = document.querySelector('#templates-table tbody');
  if (!tbody) return;

  const renderData = (templates) => {
    if (!templates || templates.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center" data-label="" style="color:var(--text-muted); padding:20px;">No templates yet. Click "New Template" to create one.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    for (const tpl of templates) {
      const tr = el('tr');
      const roleCount = Array.isArray(tpl.roles) ? tpl.roles.length : 0;
      const rolePreview = Array.isArray(tpl.roles) && tpl.roles.length > 0
        ? `<div class="chip-row">` + tpl.roles.slice(0, 4).map(r => {
            const emojiHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
              ? `<img src="${escapeHtml(r.emoji)}" alt="" style="width:18px;height:18px;border-radius:3px;object-fit:cover;vertical-align:middle;margin-right:2px;" data-error="guild.events.hide-broken-icon" />`
              : `<span style="font-size:1rem;vertical-align:middle;margin-right:2px;">${escapeHtml(r.emoji || '')}</span>`;
            return `<span class="chip chip-brand">${emojiHtml}${escapeHtml(' ' + r.name)}</span>`;
          }).join('') + (tpl.roles.length > 4 ? `<span class="text-muted text-sm">+${tpl.roles.length - 4} more</span>` : '') + `</div>`
        : '<span class="text-muted text-sm">No roles — click Edit to add</span>';

      tr.innerHTML = `
        <td data-label="Template" style="font-weight:600;">${escapeHtml(tpl.name)}</td>
        <td data-label="Roles Preview">${rolePreview}</td>
        <td data-label="Count" style="color:var(--text-muted); font-size:var(--fs-85); white-space:nowrap;">${roleCount} role${roleCount !== 1 ? 's' : ''}</td>
        <td data-label="Actions" style="text-align:right;">
          <div class="flex gap-2 justify-end">
            <button class="btn btn-sm btn-secondary btn-tpl-edit" data-id="${escapeHtml(tpl.id)}">Edit</button>
            <button class="btn btn-sm btn-danger btn-tpl-delete" data-id="${escapeHtml(tpl.id)}" data-name="${escapeHtml(tpl.name)}">Delete</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    }


    tbody.querySelectorAll('.btn-tpl-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const tpl = templates.find(t => t.id === btn.dataset.id);
        if (tpl) openTemplateEditorModal(guildId, tpl);
      });
    });


    tbody.querySelectorAll('.btn-tpl-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await showDestructiveConfirm({
          title: 'Delete this template?',
          losses: [`The "${btn.dataset.name}" template and its saved setup`],
          confirmLabel: 'Delete template',
        }))) return;
        const res = await api(`/api/guild/${guildId}/event-templates/${btn.dataset.id}`, { method: 'DELETE' });
        if (res && res.success) {
          toast(`Template deleted`);
          loadTemplates(guildId);
        }
      });
    });
  };

  if (preFetched) {
    renderData(preFetched);
  } else {
    api(`/api/guild/${guildId}/event-templates`).then(renderData);
  }
}

async function openTemplateEditorModal(guildId, tpl, options = {}) {
  const opts = options || {};
  const fromEditor = opts.source === 'editor';
  const isNew = !tpl || !tpl.id;
  const sourceValues = fromEditor && opts.values ? opts.values : null;
  const template = isNew ? { name: '', roles: [], layout_config: {} } : tpl;
  // TP1: refresh the auto default ("<title or type> template") so it tracks
  // title/type edits made after the editor opened; keep a name the user typed.
  let templateSource = sourceValues;
  if (sourceValues) {
    const curName = String(sourceValues.template_name || '').trim();
    const autoNames = new Set(Object.values(TYPE_LABELS).map((l) => `${l} template`));
    if (!curName || autoNames.has(curName) || curName === `${String(sourceValues._autoTemplateTitle || '')} template`) {
      const label = TYPE_LABELS[sourceValues.event_type] || TYPE_LABELS.standard;
      templateSource = { ...sourceValues, template_name: `${String(sourceValues.title || '').trim() || label} template` };
    }
  }
  const prefill = templateSource ? buildTemplateFromValues(templateSource, {}) : null;
  const existingLayoutConfig = (!fromEditor && template.layout_config && typeof template.layout_config === 'object' && !Array.isArray(template.layout_config))
    ? JSON.parse(JSON.stringify(template.layout_config))
    : {};
  let rolesState = (Array.isArray(template.roles) ? template.roles : (prefill ? prefill.roles : [])).map((r) => ({
    name: (r && r.name) || '',
    emoji: (r && r.emoji) || '',
    max: Math.max(0, parseInt((r && (r.max ?? r.max_slots)) || 0, 10) || 0),
    required: Boolean(r && r.required)
  }));
  let includeSettings = sourceValues
    ? (sourceValues.include_settings_in_template !== false)
    : Boolean(existingLayoutConfig && existingLayoutConfig.preset);
  let templateErrors = [];
  const initialName = fromEditor ? (prefill ? prefill.name : '') : (template.name || '');
  const backdrop = el('div', 'modal-backdrop');
  const modal = el('div', 'modal modal-md modal-template-editor');
  modal.innerHTML = `
    <div class="modal-header">
      <div>
        <h2 class="modal-title">${fromEditor ? 'Save as template' : (isNew ? 'New Template' : 'Edit Template')}</h2>
        <p class="text-muted" style="font-size:var(--fs-82);margin:3px 0 0;">Define reusable roles that can be applied to any event.</p>
      </div>
      <button class="modal-close" id="tpl-close" aria-label="Close">✕</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label" for="tpl-name">Template name</label>
        <input type="text" class="input" id="tpl-name" name="template_name" maxlength="120" value="${escapeHtml(initialName)}" data-field-id="TP1">
        <div id="tpl-name-error" class="field-error" role="alert" hidden></div>
      </div>
      <div class="form-section-header" style="margin-bottom:0.65rem;">
        <div>
          <div class="form-section-title">Roles</div>
          <div class="form-section-desc">Users will pick one of these when registering for an event that uses this template.</div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" id="tpl-add-role">Add role</button>
      </div>
      <div id="tpl-roles-container" class="flex flex-col" style="gap:0.5rem;min-height:40px;"></div>
      <div class="form-group" style="margin-top:0.75rem;">
        <label class="checkbox-row" for="tpl-include-settings">
          <input type="checkbox" id="tpl-include-settings"${includeSettings ? ' checked' : ''}>
          <span>Include event settings in template</span>
        </label>
        <span class="field-hint">Saves a structured preset of the current event settings; title, description, banner, schedule, status, notes, judges, reminders and results are excluded.</span>
      </div>
      <div class="modal-actions modal-footer-sticky sticky-footer">
        <button type="button" class="btn btn-secondary" id="tpl-cancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="tpl-save">Save template</button>
      </div>
    </div>
  `;
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  function fieldErrorFor(fieldId, path) {
    return templateErrors.find((e) => e.fieldId === fieldId && (!path || e.path === path || e.path === fieldId)) || null;
  }
  function renderRolesUI() {
    const container = modal.querySelector('#tpl-roles-container');
    container.innerHTML = '';
    if (rolesState.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);font-size:var(--fs-85);">No roles yet. Click <strong>Add role</strong> to define who can sign up for events using this template.</p>';
      return;
    }
    rolesState.forEach((r, idx) => {
      const row = el('div', 'editor-row tpl-editor-row');
      const roleIconBtnHtml = r.emoji && (String(r.emoji).startsWith('http') || String(r.emoji).startsWith('/uploads') || String(r.emoji).startsWith('/api/stickers') || String(r.emoji).startsWith('data:'))
        ? `<img src="${escapeHtml(r.emoji)}" alt="Template role icon" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" data-error="guild.events.icon-fallback" />`
        : `<span class="evt-emoji-preview">${escapeHtml(r.emoji || '')}</span>`;
      const nameErr = fieldErrorFor('TP2', `roles[${idx}].name`);
      const maxErr = fieldErrorFor('TP4', `roles[${idx}].max`);
      row.innerHTML = `
        <button type="button" class="btn btn-secondary btn-tpl-pick-emoji" title="Pick role icon / custom sticker" aria-label="Template role emoji" style="padding:0.25rem; width:40px; height:38px; display:flex; align-items:center; justify-content:center;">
          ${roleIconBtnHtml}
        </button>
        <input type="text" class="input r-name" aria-label="Template role name" value="${escapeHtml(r.name || '')}" placeholder="Tank / Healer / DPS" data-field-id="TP2"${nameErr ? ' aria-invalid="true" aria-describedby="tpl-role-name-error-' + idx + '"' : ''}>
        <div class="flex gap-1 items-center">
          <input type="number" class="input r-max input-narrow" aria-label="Template role max slots" value="${r.max || 0}" min="0" title="Max slots (0 = unlimited)" data-field-id="TP4"${maxErr ? ' aria-invalid="true"' : ''}>
          <span class="text-muted text-xs" style="white-space:nowrap;">max</span>
        </div>
        <div class="flex gap-1 items-center">
          <input type="checkbox" class="r-required" id="r-req-${idx}" ${r.required ? 'checked' : ''}>
          <label for="r-req-${idx}" class="text-muted text-xs">Required</label>
        </div>
        <button type="button" class="btn btn-sm btn-danger r-del" aria-label="Remove template role">Remove</button>
        ${nameErr ? `<div class="field-error" id="tpl-role-name-error-${idx}" role="alert" style="grid-column:1/-1;">${escapeHtml(nameErr.message)}</div>` : ''}
        ${maxErr ? `<div class="field-error" role="alert" style="grid-column:1/-1;">${escapeHtml(maxErr.message)}</div>` : ''}
      `;
      row.querySelector('.btn-tpl-pick-emoji').addEventListener('click', () => {
        openEmojiAndStickerPicker(r.emoji, (selectedIcon) => {
          rolesState[idx].emoji = selectedIcon;
          renderRolesUI();
        });
      });
      row.querySelector('.r-name').addEventListener('input', (e) => { rolesState[idx].name = e.target.value; });
      row.querySelector('.r-max').addEventListener('input', (e) => { rolesState[idx].max = Math.max(0, parseInt(e.target.value, 10) || 0); });
      row.querySelector('.r-required').addEventListener('change', (e) => { rolesState[idx].required = e.target.checked; });
      row.querySelector('.r-del').addEventListener('click', () => { rolesState.splice(idx, 1); renderRolesUI(); });
      container.appendChild(row);
    });
  }
  function renderTemplateErrors() {
    const nameInput = modal.querySelector('#tpl-name');
    const nameErr = fieldErrorFor('TP1');
    const nameErrEl = modal.querySelector('#tpl-name-error');
    if (nameErrEl) {
      if (nameErr) { nameErrEl.hidden = false; nameErrEl.textContent = nameErr.message; }
      else { nameErrEl.hidden = true; nameErrEl.textContent = ''; }
    }
    if (nameInput) {
      if (nameErr) { nameInput.setAttribute('aria-invalid', 'true'); nameInput.setAttribute('aria-describedby', 'tpl-name-error'); }
      else { nameInput.removeAttribute('aria-invalid'); nameInput.removeAttribute('aria-describedby'); }
    }
    renderRolesUI();
  }
  renderRolesUI();

  modal.querySelector('#tpl-name').addEventListener('input', () => {
    if (templateErrors.length) { templateErrors = templateErrors.filter((e) => e.fieldId !== 'TP1'); renderTemplateErrors(); }
  });
  modal.querySelector('#tpl-add-role').addEventListener('click', () => {
    rolesState.push({ name: '', emoji: '', max: 0, required: false });
    renderRolesUI();
    modal.querySelector('#tpl-roles-container').lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  modal.querySelector('#tpl-include-settings').addEventListener('change', (e) => { includeSettings = e.target.checked; });

  let cleanupModalEnhance = null;
  let settled = false;
  let resolvePromise = null;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  const settle = (result) => {
    if (settled) return;
    settled = true;
    if (cleanupModalEnhance) { try { cleanupModalEnhance(); } catch { /* noop */ } cleanupModalEnhance = null; }
    closeBackdrop(backdrop);
    if (resolvePromise) resolvePromise(result);
  };
  function closeModal(savedResult) { settle(savedResult || { saved: false, templateId: null, template: null }); }
  cleanupModalEnhance = enhanceModal(backdrop, () => closeModal(null));
  modal.querySelector('#tpl-close').addEventListener('click', () => closeModal(null));
  modal.querySelector('#tpl-cancel').addEventListener('click', () => closeModal(null));

  modal.querySelector('#tpl-save').addEventListener('click', async () => {
    const name = modal.querySelector('#tpl-name').value.trim();
    const validationRoles = rolesState.map((r) => ({ name: r.name, emoji: r.emoji, max: r.max, required: r.required }));
    const validation = validateStep('template', { name, roles: validationRoles }, {});
    if (!validation.valid) {
      templateErrors = validation.errors;
      renderTemplateErrors();
      const firstField = validation.errors[0];
      const target = firstField && firstField.fieldId === 'TP1'
        ? modal.querySelector('#tpl-name')
        : modal.querySelector('#tpl-roles-container .r-name');
      if (target) try { target.focus(); } catch { /* noop */ }
      return;
    }
    templateErrors = [];
    const validRoles = rolesState
      .filter((r) => String(r.name || '').trim() !== '')
      .map((r) => ({ name: String(r.name).trim(), emoji: r.emoji || null, max: Math.max(0, parseInt(r.max, 10) || 0), required: Boolean(r.required) }));
    let layout_config = {};
    if (fromEditor) {
      layout_config = includeSettings
        ? buildTemplateLayout(sourceValues, { includeSettings: true })
        : {};
    } else if (isNew) {
      layout_config = {};
    } else {
      layout_config = includeSettings ? existingLayoutConfig : {};
    }
    const url = isNew
      ? `/api/guild/${guildId}/event-templates`
      : `/api/guild/${guildId}/event-templates/${template.id}`;
    const res = await editorRequest(url, {
      method: isNew ? 'POST' : 'PUT',
      body: { name, roles: validRoles, layout_config }
    });
    if (!res.ok) {
      toast(res.error || 'Failed to save template.', 'error');
      return;
    }
    const savedId = isNew ? (res.data && res.data.id ? res.data.id : null) : template.id;
    const savedTemplate = { id: savedId, name, roles: validRoles, layout_config };
    if (fromEditor) {
      toast('Template saved.');
      closeModal({ saved: true, templateId: savedId, template: savedTemplate });
      if (typeof opts.onSaved === 'function') opts.onSaved({ saved: true, templateId: savedId, template: savedTemplate });
    } else {
      toast(`Template "${name}" ${isNew ? 'created' : 'saved'} with ${validRoles.length} role(s)`);
      closeModal({ saved: true, templateId: savedId, template: savedTemplate });
      if (typeof opts.onSaved === 'function') opts.onSaved({ saved: true, templateId: savedId, template: savedTemplate });
      loadTemplates(guildId);
    }
  });
  return promise;
}


async function openEmojiAndStickerPicker(currentVal, onSelectCallback, options = {}) {
  const backdrop = el('div', 'modal-backdrop');

  const modal = el('div', 'modal modal-sm');
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.maxHeight = '85vh';
  modal.style.overflow = 'hidden';

  modal.innerHTML = `
    <div class="modal-header" style="padding:1.25rem 1.5rem;">
      <h3 class="modal-title">${escapeHtml(options.title || 'Select Role Icon / Custom Emoji')}</h3>
      <button class="modal-close" id="picker-close-x" aria-label="Close">✕</button>
    </div>

    <div style="padding:0 1.5rem; flex:1; display:flex; flex-direction:column; min-height:0;">
    <!-- Tab Navigation Buttons -->
    <div class="tab-row">
      <button class="btn btn-sm btn-primary" id="picker-tab-emojis">Standard Emojis</button>
      <button class="btn btn-sm btn-secondary" id="picker-tab-stickers">Custom Server Icons</button>
    </div>

    <!-- Tab Content 1: Standard Emojis -->
    <div id="picker-content-emojis" class="flex flex-col" style="flex:1; overflow:hidden;">
      <input type="text" id="emoji-search-input" class="input" placeholder="Search emojis (e.g. Tank, Healer, Shield, Sword)..." style="margin-bottom:0.75rem;">
      <div id="emoji-grid-container" class="picker-grid" style="flex:1; overflow-y:auto;"></div>
    </div>

    <!-- Tab Content 2: Custom Server Emojis -->
    <div id="picker-content-stickers" style="display:none; flex-direction:column; flex:1; overflow:hidden;">
      <div class="flex justify-between items-center" style="margin-bottom:0.6rem; gap:0.5rem;">
        <span class="text-muted text-sm" id="sticker-limit-info">Loading custom icons...</span>
        <button class="btn btn-sm btn-primary" id="btn-upload-emoji" title="Upload a custom server emoji — every server gets 50 emoji slots">Upload Emoji</button>
        <input type="file" id="emoji-file-input" accept="image/*" style="display:none;">
      </div>
      <div id="stickers-grid-container" class="sticker-grid" style="flex:1; overflow-y:auto;"></div>
    </div>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let cleanupModalEnhance = null;
  const closeModal = () => { if (cleanupModalEnhance) cleanupModalEnhance(); closeBackdrop(backdrop); };
  cleanupModalEnhance = enhanceModal(backdrop, closeModal);
  modal.querySelector('#picker-close-x').addEventListener('click', closeModal);

  const chooseIcon = (value, label) => {
    if (options.manageMode) {
      toast(`Selected ${label || value}. Use it from an event role or template.`);
      return;
    }
    onSelectCallback(value);
    closeModal();
  };


  const EMOJI_CATEGORIES = [
    {
      name: 'RPG & Combat',
      emojis: [
        { emoji: '🛡️', tags: 'shield tank defense guard paladin' },
        { emoji: '💚', tags: 'healer health green heart medic support' },
        { emoji: '⚔️', tags: 'dps swords fight combat attack warrior' },
        { emoji: '🏹', tags: 'ranged archer bow hunter ranger' },
        { emoji: '🔮', tags: 'mage magic orb wizard sorcerer' },
        { emoji: '🗡️', tags: 'dps rogue dagger assassin stealth' },
        { emoji: '🐉', tags: 'boss dragon raid monster' },
        { emoji: '🎯', tags: 'target mark sniper aim' },
        { emoji: '👑', tags: 'leader king crown main officer' },
        { emoji: '⭐', tags: 'star main core priority' },
        { emoji: '🔥', tags: 'fire flame dps burn' },
        { emoji: '❄️', tags: 'ice frost freeze dps' },
        { emoji: '⚡', tags: 'lightning shock zap burst' },
        { emoji: '💀', tags: 'death skull undead necromancer' },
        { emoji: '🧙', tags: 'wizard mage caster' },
        { emoji: '🧝', tags: 'elf ranger archer' },
        { emoji: '🥷', tags: 'ninja rogue assassin' },
        { emoji: '💥', tags: 'burst explosion nuke' },
        { emoji: '🩹', tags: 'bandage heal support' },
        { emoji: '🩸', tags: 'blood leech vampire' },
        { emoji: '🔱', tags: 'trident spear guard' },
        { emoji: '🪓', tags: 'axe berserker warrior' },
        { emoji: '📜', tags: 'scroll buff quest' },
        { emoji: '🧪', tags: 'potion buff alchemy' },
        { emoji: '🍖', tags: 'food buff feast' }
      ]
    },
    {
      name: 'Gaming & Badges',
      emojis: [
        { emoji: '🏆', tags: 'trophy mvp winner' },
        { emoji: '📌', tags: 'pin note' },
        { emoji: '🚀', tags: 'rocket fast rush' },
        { emoji: '💎', tags: 'gem diamond VIP' },
        { emoji: '🎲', tags: 'dice RNG roll' },
        { emoji: '🎮', tags: 'gamer controller gaming' },
        { emoji: '👾', tags: 'alien monster retro' },
        { emoji: '🤖', tags: 'bot robot automation' },
        { emoji: '👻', tags: 'ghost stealth shadow' },
        { emoji: '💣', tags: 'bomb demotion explode' },
        { emoji: '🥇', tags: 'gold first rank' },
        { emoji: '🥈', tags: 'silver second rank' },
        { emoji: '🥉', tags: 'bronze third rank' },
        { emoji: '🎖️', tags: 'medal flex honorable' },
        { emoji: '🚩', tags: 'flag capture goal' },
        { emoji: '🔑', tags: 'key unlock access' },
        { emoji: '🪙', tags: 'coin gold money' },
        { emoji: '🎁', tags: 'gift reward prize' }
      ]
    },
    {
      name: 'Symbols & Reactions',
      emojis: [
        { emoji: '✅', tags: 'check confirm yes' },
        { emoji: '❌', tags: 'cancel cross no' },
        { emoji: '❓', tags: 'question maybe help' },
        { emoji: '❗', tags: 'exclamation alert warning' },
        { emoji: '⚠️', tags: 'warning danger alert' },
        { emoji: '⛔', tags: 'stop forbidden restricted' },
        { emoji: '🔒', tags: 'lock closed private' },
        { emoji: '🔓', tags: 'unlock open public' },
        { emoji: '⏰', tags: 'clock time alarm' },
        { emoji: '📢', tags: 'announcement speaker info' },
        { emoji: '💬', tags: 'chat talk message' },
        { emoji: '👁️', tags: 'scout watch eye' }
      ]
    }
  ];

  const ALL_EMOJIS = EMOJI_CATEGORIES.flatMap(c => c.emojis);

  const emojiGrid = modal.querySelector('#emoji-grid-container');
  function renderEmojis(filter = '') {
    emojiGrid.innerHTML = '';
    const query = filter.toLowerCase().trim();

    if (!query) {
      EMOJI_CATEGORIES.forEach(cat => {
        const catHeader = el('div', 'emoji-cat-header');
        catHeader.textContent = cat.name;
        emojiGrid.appendChild(catHeader);

        cat.emojis.forEach(item => {
          const btn = el('button', 'emoji-btn');
          btn.type = 'button';
          btn.textContent = item.emoji;
          btn.setAttribute('aria-label', item.tags || item.emoji);
          btn.title = item.tags ? `${item.emoji} ${item.tags}` : item.emoji;

          btn.addEventListener('click', () => {
            chooseIcon(item.emoji, item.tags);
          });
          emojiGrid.appendChild(btn);
        });
      });
    } else {
      const list = ALL_EMOJIS.filter(item => item.emoji.includes(query) || item.tags.includes(query));
      if (list.length === 0) {
        emojiGrid.innerHTML = `<div class="emoji-cat-header" style="text-align:center; padding:20px;">No emojis found for "${escapeHtml(query)}"</div>`;
        return;
      }
      list.forEach(item => {
        const btn = el('button', 'emoji-btn');
        btn.type = 'button';
        btn.textContent = item.emoji;
        btn.setAttribute('aria-label', item.tags || item.emoji);
        btn.title = item.tags ? `${item.emoji} ${item.tags}` : item.emoji;

        btn.addEventListener('click', () => {
          chooseIcon(item.emoji, item.tags);
        });
        emojiGrid.appendChild(btn);
      });
    }
  }
  renderEmojis();

  modal.querySelector('#emoji-search-input').addEventListener('input', (e) => {
    renderEmojis(e.target.value);
  });


  const tabEmojisBtn = modal.querySelector('#picker-tab-emojis');
  const tabStickersBtn = modal.querySelector('#picker-tab-stickers');
  const contentEmojis = modal.querySelector('#picker-content-emojis');
  const contentStickers = modal.querySelector('#picker-content-stickers');

  tabEmojisBtn.addEventListener('click', () => {
    tabEmojisBtn.className = 'btn btn-sm btn-primary';
    tabStickersBtn.className = 'btn btn-sm btn-secondary';
    contentEmojis.style.display = 'flex';
    contentStickers.style.display = 'none';
  });

  tabStickersBtn.addEventListener('click', () => {
    tabEmojisBtn.className = 'btn btn-sm btn-secondary';
    tabStickersBtn.className = 'btn btn-sm btn-primary';
    contentEmojis.style.display = 'none';
    contentStickers.style.display = 'flex';
    loadStickersUI();
  });


  async function loadStickersUI() {
    const stickersGrid = modal.querySelector('#stickers-grid-container');
    const infoText = modal.querySelector('#sticker-limit-info');
    stickersGrid.innerHTML = '<div class="emoji-cat-header" style="text-align:center; padding:20px;">Loading custom icons...</div>';



    const activeGuildId = State.currentGuildId || 'global';




    const [all, discordEmojis] = await Promise.all([
      api('/api/stickers') || Promise.resolve([]),
      activeGuildId !== 'global'
        ? (api(`/api/emoji/list?guild_id=${encodeURIComponent(activeGuildId)}`) || Promise.resolve({ emojis: [] }))
        : Promise.resolve({ emojis: [] })
    ]);

    const guildItems = (all || []).filter(s => s.guild_id === activeGuildId);
    const emojis = guildItems.filter(s => s.kind === 'emoji');
    const stickers = guildItems.filter(s => s.kind !== 'emoji');



    const untracked = (discordEmojis && Array.isArray(discordEmojis.emojis) ? discordEmojis.emojis : [])
      .map(e => ({ ...e, untracked: true }));
    emojis.push(...untracked);

    infoText.textContent = `Custom Emojis: ${emojis.length}`;

    stickersGrid.innerHTML = '';
    if (guildItems.length === 0) {
      stickersGrid.innerHTML = `
        <div class="empty-state" style="padding:2rem 1rem;">
          <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>
          <div class="empty-title">No custom icons uploaded yet.</div>
          <div class="empty-sub">Upload an emoji (appears in Discord chat + role icons). Server Owners / Admins can add up to 50 emojis per server!</div>
        </div>
      `;
      return;
    }

    const renderIconCards = (title, items) => {
      if (items.length === 0) return;
      const header = el('div', 'emoji-cat-header');
      header.textContent = title;
      stickersGrid.appendChild(header);

      items.forEach(st => {
        const isEmoji = st.kind === 'emoji' || st.untracked;
        const isOwner = State.user?.role === 'owner';
        const isUploader = String(st.uploaded_by) === String(State.user?.userId);


        const isGuildAdmin = Array.isArray(State.user?.managedGuilds) && State.user.managedGuilds.includes(activeGuildId);
        const canDelete = isOwner || isUploader || (st.untracked && isGuildAdmin);

        const card = el('button', 'sticker-card');
        card.type = 'button';
        card.innerHTML = `
          <img src="${escapeHtml(st.image_url)}" alt="${escapeHtml(st.name)}" />
          <span class="sticker-name">${escapeHtml(isEmoji ? ':' + st.name + ':' : st.name)}${st.untracked ? '<em class="sticker-bot-tag" title="Created by the bot in Discord">bot</em>' : ''}</span>
          ${canDelete ? `<span class="btn-del-sticker" role="button" tabindex="0" data-id="${escapeHtml(st.id)}" title="${isEmoji ? 'Delete Emoji' : 'Delete Sticker'}" aria-label="Delete">✕</span>` : ''}
        `;

        card.addEventListener('click', (e) => {
          if (e.target.classList.contains('btn-del-sticker')) return;
          if (options.manageMode) {
            toast(`Selected custom icon "${st.name}". Use it from an event role or template.`);
            return;
          }
          onSelectCallback(st.image_url);
          closeModal();
        });

        const delBtn = card.querySelector('.btn-del-sticker');
        if (delBtn) {
          delBtn.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); delBtn.click(); }
          });
          delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!(await showDestructiveConfirm({
              title: `Delete this ${isEmoji ? 'emoji' : 'sticker'}?`,
              losses: [`The ${isEmoji ? 'emoji' : 'sticker'} "${st.name}"`],
              confirmLabel: `Delete ${isEmoji ? 'emoji' : 'sticker'}`,
            }))) return;


            const res = st.untracked
              ? await api(`/api/emoji/${encodeURIComponent(st.id)}?guild_id=${encodeURIComponent(activeGuildId)}`, { method: 'DELETE' })
              : await api(`/api/stickers/${st.id}`, { method: 'DELETE' });
            if (res && res.success) {
              toast(isEmoji ? 'Emoji deleted.' : 'Sticker deleted.');
              loadStickersUI();
            } else {
              toast(res?.error || `Failed to delete ${isEmoji ? 'emoji' : 'sticker'}.`, 'error');
            }
          });
        }

        stickersGrid.appendChild(card);
      });
    };

    renderIconCards('Custom server emojis', emojis);


    renderIconCards('Custom server stickers', stickers);
  }



  const btnEmoji = modal.querySelector('#btn-upload-emoji');
  const emojiInput = modal.querySelector('#emoji-file-input');
  let emojiUploading = false;

  btnEmoji.addEventListener('click', () => {
    if (emojiUploading) return;
    emojiInput.click();
  });

  emojiInput.addEventListener('change', async () => {
    const file = emojiInput.files[0];
    if (!file) return;

    if (!file.type || !file.type.startsWith('image/')) {
      toast('Invalid file type. Please choose an image (PNG, JPG, GIF, WebP, AVIF).', 'error');
      emojiInput.value = '';
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('File too large. Emoji images are limited to 8 MB.', 'error');
      emojiInput.value = '';
      return;
    }
    if (emojiUploading) return;
    emojiUploading = true;
    btnEmoji.disabled = true;
    btnEmoji.textContent = 'Uploading...';

    const formData = new FormData();
    formData.append('file', file);
    formData.append('guild_id', State.currentGuildId || 'global');
    formData.append('name', file.name.replace(/\.[^/.]+$/, ''));

    try {

      const res = await fetch('/api/emoji/upload', { method: 'POST', body: formData });
      let data = null;
      try { data = await res.json(); } catch {  }
      if (!data) {
        toast('Upload failed: the server returned an unexpected response.', 'error');
      } else if (res.ok && data.success) {
        toast(data.reused
          ? `Emoji already exists — reused :${data.emoji.name}:.`
          : `Emoji uploaded! Use :${data.emoji.name}: in Discord.`, data.reused ? 'warning' : 'success');

        loadStickersUI();
      } else {
        toast(data.error || 'Upload failed', 'error');
      }
    } catch (e) {
      toast('Upload failed: network or server error.', 'error');
    } finally {
      emojiUploading = false;
      btnEmoji.disabled = false;
      btnEmoji.textContent = 'Upload Emoji';
      emojiInput.value = '';
    }
  });
}

function initChannelConfigUI(modal, event) {
  const mainEnable = modal.querySelector('#evt-channel-enable');
  const mainOptions = modal.querySelector('#evt-channel-options');

  const textEnable = modal.querySelector('#evt-ch-text-enable');
  const textOptions = modal.querySelector('#evt-ch-text-options');
  const textDedicated = modal.querySelector('#evt-ch-text-dedicated');

  const voiceEnable = modal.querySelector('#evt-ch-voice-enable');
  const voiceOptions = modal.querySelector('#evt-ch-voice-options');
  const voiceDedicated = modal.querySelector('#evt-ch-voice-dedicated');

  if (!mainEnable || !mainOptions) return;

  mainEnable.addEventListener('change', () => {
    mainOptions.style.display = mainEnable.checked ? 'block' : 'none';
  });

  if (textEnable && textOptions) {
    textEnable.addEventListener('change', () => {
      textOptions.style.display = textEnable.checked ? 'flex' : 'none';
    });
  }

  modal.querySelectorAll('input[name="evt-ch-text-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (textDedicated) {
        textDedicated.style.display = modal.querySelector('input[name="evt-ch-text-mode"]:checked')?.value === 'dedicated' ? 'block' : 'none';
      }
    });
  });

  if (voiceEnable && voiceOptions) {
    voiceEnable.addEventListener('change', () => {
      voiceOptions.style.display = voiceEnable.checked ? 'flex' : 'none';
    });
  }

  modal.querySelectorAll('input[name="evt-ch-voice-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (voiceDedicated) {
        voiceDedicated.style.display = modal.querySelector('input[name="evt-ch-voice-mode"]:checked')?.value === 'dedicated' ? 'block' : 'none';
      }
    });
  });


  let cfg = null;
  if (event && event.channel_config) {
    try {
      cfg = typeof event.channel_config === 'string' ? JSON.parse(event.channel_config) : event.channel_config;
    } catch {}
  }

  if (cfg && (cfg.text || cfg.voice)) {
    mainEnable.checked = true;
    mainOptions.style.display = 'block';

    if (cfg.text && cfg.text.mode && cfg.text.mode !== 'none') {
      if (textEnable) textEnable.checked = true;
      if (textOptions) textOptions.style.display = 'flex';
      const textRadio = modal.querySelector(`input[name="evt-ch-text-mode"][value="${cfg.text.mode}"]`);
      if (textRadio) textRadio.checked = true;
      if (cfg.text.mode === 'dedicated') {
        if (textDedicated) textDedicated.style.display = 'block';
        if (cfg.text.channelId) {
          const textSel = modal.querySelector('#evt-ch-text-channel');
          if (textSel) textSel.value = cfg.text.channelId;
        }
      }
    }

    if (cfg.voice && cfg.voice.mode && cfg.voice.mode !== 'none') {
      if (voiceEnable) voiceEnable.checked = true;
      if (voiceOptions) voiceOptions.style.display = 'flex';
      const voiceRadio = modal.querySelector(`input[name="evt-ch-voice-mode"][value="${cfg.voice.mode}"]`);
      if (voiceRadio) voiceRadio.checked = true;
      if (cfg.voice.mode === 'dedicated') {
        if (voiceDedicated) voiceDedicated.style.display = 'block';
        if (cfg.voice.channelId) {
          const voiceSel = modal.querySelector('#evt-ch-voice-channel');
          if (voiceSel) voiceSel.value = cfg.voice.channelId;
        }
      }
    }
  }
}

function getChannelConfigFromModal(modal) {
  const mainEnable = modal.querySelector('#evt-channel-enable');
  if (!mainEnable || !mainEnable.checked) return null;

  const textEnable = modal.querySelector('#evt-ch-text-enable');
  const textMode = modal.querySelector('input[name="evt-ch-text-mode"]:checked')?.value || 'temp';
  const textChannelId = modal.querySelector('#evt-ch-text-channel')?.value || null;

  const voiceEnable = modal.querySelector('#evt-ch-voice-enable');
  const voiceMode = modal.querySelector('input[name="evt-ch-voice-mode"]:checked')?.value || 'temp';
  const voiceChannelId = modal.querySelector('#evt-ch-voice-channel')?.value || null;

  return {
    text: textEnable && textEnable.checked ? {
      mode: textMode,
      channelId: textMode === 'dedicated' ? textChannelId : null
    } : { mode: 'none', channelId: null },
    voice: voiceEnable && voiceEnable.checked ? {
      mode: voiceMode,
      channelId: voiceMode === 'dedicated' ? voiceChannelId : null
    } : { mode: 'none', channelId: null }
  };
}
