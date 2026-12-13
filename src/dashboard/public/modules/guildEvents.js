import { $, el, api, State, toast, showPromptDialog, showOverlayConfirm, showDestructiveConfirm, closeBackdrop, enhanceModal, initIcons, formatBrowserLocalTime } from '../core.js';
import { navigate } from '../app.js';
import { escapeHtml, eventRowHtml } from '../js/render-safe.js';
import { delegate } from '../js/delegated.js';
import { listErrorHtml } from '../js/list-state.js';




delegate('error', {
  'guild.events.icon-fallback': (element) => { element.replaceWith(''); },
  'guild.events.hide-broken-icon': (element) => { element.style.display = 'none'; },
});

let cachedChannelsAndRoles = { channels: [], roles: [] };



let lastEventsLoad = null;



delegate('click', {
  'guild.events.retry-page': () => renderGuildEvents(),
  'guild.events.new': () => openEventEditorModal(State.currentGuildId, null),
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

export async function renderGuildEvents() {
  const container = $('page-content');
  if (!container) return;

  const currentToken = ++renderToken;
  container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading event creation system...</p></div>';




  const guildsResponse = await api('/api/my-guilds');
  if (currentToken !== renderToken) return;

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
      </div>
    `;
    return;
  }


  if (!State.currentGuildId || !guilds.some(g => g.id === State.currentGuildId)) {
    State.currentGuildId = guilds[0].id;
  }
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
      <button class="btn btn-primary" id="btn-create-event"><i data-lucide="plus"></i> Create Event</button>
      <button class="btn btn-secondary" id="btn-create-template"><i data-lucide="layout"></i> New Template</button>
      <button class="btn btn-secondary" id="btn-event-library"><i data-lucide="image"></i> Library</button>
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
    <div id="history-type-tabs" class="flex gap-2" style="display:flex; padding:8px 16px; border-bottom:1px solid var(--border); flex-wrap:wrap;" role="group" aria-label="Event type filter">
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
    tabActiveBtn.className = 'btn btn-sm btn-primary';
    tabActiveBtn.setAttribute('aria-pressed', 'true');
    tabHistoryBtn.className = 'btn btn-sm btn-secondary';
    tabHistoryBtn.setAttribute('aria-pressed', 'false');
    loadEvents(guildId, 'active');
  });

  tabHistoryBtn.addEventListener('click', () => {
    currentEventFilter = 'history';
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
  if (currentToken !== renderToken) return;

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

  $('btn-create-template')?.addEventListener('click', async () => {
    const targetGuildId = State.currentGuildId;
    const name = await showPromptDialog("Enter Template Name:");
    if (!name) return;
    const res = await api(`/api/guild/${targetGuildId}/event-templates`, {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    if (res && res.success) {
      toast('Template created');
      loadTemplates(targetGuildId);
    }
  });

  $('btn-manage-library')?.addEventListener('click', () => {
    openEmojiAndStickerPicker('', () => {}, { title: 'Emoji & stickers library' });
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

function getBrowserTimezoneInfo() {
  try {
    const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const offsetMin = -new Date().getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const hrs = String(Math.floor(absMin / 60)).padStart(2, '0');
    const mins = String(absMin % 60).padStart(2, '0');
    const offsetStr = `UTC${sign}${hrs}:${mins}`;
    return tzName ? `${tzName} (${offsetStr})` : offsetStr;
  } catch (e) {
    return 'Your Local Time';
  }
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
    const isPast = ev.start_time ? (ev.start_time < now) : (ev.timestamp < now);
    if (filterMode === 'history') {
      if (!(isPast || ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted')) return false;

      if (currentHistoryType !== 'all') {
        const evType = ev.event_type || 'standard';
        if (evType !== currentHistoryType) return false;
      }
      return true;
    }

    if (ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted') return false;
    if (currentHistoryType !== 'all' && (ev.event_type || 'standard') !== currentHistoryType) return false;
    if (!isPast || ev.status === 'paused') return true;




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
        : '<button type="button" class="btn btn-primary btn-sm" data-click="guild.events.new">Create event</button>'}
    </td></tr>`;
    return;
  }


  events.sort((a, b) => {
    const tA = a.start_time || a.timestamp;
    const tB = b.start_time || b.timestamp;
    return filterMode === 'history' ? (tB - tA) : (tA - tB);
  });

  tbody.innerHTML = '';
  for (const ev of events) {
    const tr = el('tr');
    const startTimeStr = formatBrowserLocalTime(ev.start_time || ev.timestamp);
    const capStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} (Unlimited)`;
    const waitlistStr = ev.waitlist_count > 0 ? ` <span class="badge badge-warning" style="margin-left:4px;">Waitlist: ${ev.waitlist_count}</span>` : '';
    const channelName = cachedChannelsAndRoles.channels.find(c => c.id === ev.channel_id)?.name || ev.channel_id;

    const isPaused = ev.status === 'paused';
    const isPast = ev.start_time ? (ev.start_time < now) : (ev.timestamp < now);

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
    tbody.appendChild(tr);
  }


  tbody.querySelectorAll('.btn-edit-event').forEach(btn => {
    btn.addEventListener('click', () => openEventEditorModal(guildId, btn.dataset.id));
  });

  tbody.querySelectorAll('.btn-roster-event').forEach(btn => {
    btn.addEventListener('click', () => openRosterModal(guildId, btn.dataset.id));
  });

  tbody.querySelectorAll('.btn-pause-event').forEach(btn => {
    btn.addEventListener('click', async () => {
      const ev = allEvents.find(e => e.id === btn.dataset.id);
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
    });
  });

  tbody.querySelectorAll('.btn-delete-event').forEach(btn => {
    btn.addEventListener('click', async () => {
      const ev = allEvents.find(e => e.id === btn.dataset.id);
      if (await showDestructiveConfirm({
        title: 'Delete this event?',
        bodyText: ev ? `"${ev.title}" will be removed for everyone signed up.` : 'This event will be removed for everyone signed up.',
        losses: ['The event', 'Its sign-ups and roster', 'Pending reminders for signed-up members'],
        confirmLabel: 'Delete event',
      })) {
        const res = await api(`/api/guild/${guildId}/events/${btn.dataset.id}`, { method: 'DELETE' });
        if (res && res.success) {
          toast('Event deleted');
          loadEvents(guildId, filterMode);
        }
      }
    });
  });
}

async function openEventEditorModal(guildId, eventId) {
  let event = {
    title: '', description: '', channel_id: '', banner_url: '', embed_color: 'var(--color-discord-500)',
    start_time: formatDateTimeLocal(Date.now() + 86400000),
    end_time: '', max_participants: 0, allow_waitlist: true, require_approval: false,
    auto_role_id: '', auto_channel_type: 'none', custom_fields: []
  };

  if (eventId) {
    const details = await api(`/api/guild/${guildId}/events/${eventId}`);
    if (details && details.event) {
      event = {
        ...details.event,
        start_time: details.event.start_time || details.event.timestamp ? formatDateTimeLocal(details.event.start_time || details.event.timestamp) : '',
        end_time: details.event.end_time ? formatDateTimeLocal(details.event.end_time) : '',
        custom_fields: details.customFields || [],
        event_roles: details.eventRoles || []
      };
    }
  }
  let defaultDuration = '02:00';
  if (eventId && event.end_time && event.start_time) {
    const startMs = new Date(event.start_time).getTime();
    const endMs = new Date(event.end_time).getTime();
    if (!isNaN(startMs) && !isNaN(endMs) && endMs > startMs) {
      const totalMins = Math.floor((endMs - startMs) / 60000);
      const hrs = String(Math.floor(totalMins / 60)).padStart(2, '0');
      const mins = String(totalMins % 60).padStart(2, '0');
      defaultDuration = `${hrs}:${mins}`;
    }
  }

  const backdrop = el('div', 'modal-backdrop');

  const modal = el('div', 'modal modal-lg modal-event-editor');


  const guildTemplates = await api(`/api/guild/${guildId}/event-templates`) || [];

  const channelOptionsHtml = cachedChannelsAndRoles.channels.map(c => `<option value="${escapeHtml(c.id)}" ${event.channel_id === c.id ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('');
  const roleOptionsHtml = cachedChannelsAndRoles.roles.map(r => `<option value="${escapeHtml(r.id)}" ${event.auto_role_id === r.id ? 'selected' : ''}>@${escapeHtml(r.name)}</option>`).join('');
  const templateOptionsHtml = guildTemplates.map(t => `<option value="${escapeHtml(t.id)}" ${event.template_id === t.id ? 'selected' : ''}>${escapeHtml(t.name)} (${Array.isArray(t.roles) ? t.roles.length : 0} roles)</option>`).join('');

  const browserTzStr = getBrowserTimezoneInfo();

  modal.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title">${eventId ? 'Edit Event Configuration' : 'Create New Event'}</h2>
      <button class="modal-close" id="editor-close-x" aria-label="Close">✕</button>
    </div>

    <div class="modal-body">
    <form id="event-editor-form">

      <!-- ── Basic Info ──────────────────────────────────────────── -->
      <div class="form-grid">
        <div class="form-group span-2">
          <label class="form-label" for="evt-title">Event Title *</label>
          <input type="text" class="input" id="evt-title" value="${escapeHtml(event.title)}" required placeholder="e.g. Weekly Server Raid / Community Night">
        </div>
        <div class="form-group span-2">
          <label class="form-label" for="evt-desc">Description</label>
          <textarea class="input" id="evt-desc" rows="3" placeholder="Provide details, rules, or instructions...">${escapeHtml(event.description || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label class="form-label" for="evt-type">Event Type *</label>
          <select class="input" id="evt-type">
            <option value="standard" ${event.event_type === 'standard' || !event.event_type ? 'selected' : ''}>Standard Guild Event</option>
            <option value="giveaway" ${event.event_type === 'giveaway' ? 'selected' : ''}>Giveaway (Random Winner)</option>
            <option value="tournament" ${event.event_type === 'tournament' ? 'selected' : ''}>Tournament (PvP Matchmaking)</option>
          </select>
        </div>

        <div id="evt-type-options-container" class="form-panel form-panel-danger span-2" style="display:${event.event_type && event.event_type !== 'standard' ? 'block' : 'none'}; margin-top:0;">
          <div id="evt-giveaway-options" class="form-grid" style="display:${event.event_type === 'giveaway' ? 'grid' : 'none'};">
            <div class="form-group">
              <label class="form-label" for="evt-giveaway-reward">Prize / Reward</label>
              <input type="text" class="input" id="evt-giveaway-reward" value="${escapeHtml(event.reward || '')}" placeholder="e.g. 500 Gold / Discord Nitro / Special Title">
            </div>
            <div class="form-group">
              <label class="form-label" for="evt-giveaway-winners">Number of Winners</label>
              <input type="number" class="input" id="evt-giveaway-winners" value="${event.winner_count || 1}" min="1">
            </div>
          </div>
          <div id="evt-tournament-options" class="form-grid" style="display:${event.event_type === 'tournament' ? 'grid' : 'none'};">
            <div class="form-group">
              <label class="form-label" for="evt-tournament-format">Tournament Format (PvP)</label>
              <select class="input" id="evt-tournament-format">
                <option value="1v1" ${event.tournament_format === '1v1' || !event.tournament_format ? 'selected' : ''}>1v1 (Duel / Pairs)</option>
                <option value="1v1v1" ${event.tournament_format === '1v1v1' ? 'selected' : ''}>1v1v1 (3-way Free-For-All)</option>
                <option value="3v3" ${event.tournament_format === '3v3' ? 'selected' : ''}>3v3 (Teams of 3)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="evt-tournament-lives">Player Lives &amp; Elimination Rules</label>
              <select class="input" id="evt-tournament-lives">
                <option value="1" ${!event.max_lives || event.max_lives === 1 ? 'selected' : ''}>1 Life (Single Elimination — Knockout on 1st Loss)</option>
                <option value="2" ${event.max_lives === 2 ? 'selected' : ''}>2 Lives (Double Elimination — Knockout on 2nd Loss)</option>
                <option value="3" ${event.max_lives === 3 ? 'selected' : ''}>3 Lives (Triple Elimination — Knockout on 3rd Loss)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="evt-tournament-reward">Championship Reward</label>
              <input type="text" class="input" id="evt-tournament-reward" value="${escapeHtml(event.reward || '')}" placeholder="e.g. Champion Trophy + 2,000 Gold">
            </div>
          </div>
        </div>
      </div>

      <!-- ── Template Section ────────────────────────────────────── -->
      <div class="form-panel form-panel-brand">

        <!-- Template header / selector -->
        <div class="form-panel-header">
          <div style="flex:1;">
            <div class="form-panel-title">Event Template</div>
            <div class="form-panel-desc">Choose a saved template to auto-fill registration roles, or configure manually below.</div>
          </div>
          <select class="input" id="evt-template" style="min-width:220px;">
            <option value="">— No Template / Manual Setup —</option>
            ${templateOptionsHtml}
          </select>
        </div>

        <!-- Template body: all other settings -->
        <div class="form-panel-body form-grid">

          <div class="form-group">
            <label class="form-label" for="evt-start">
              Start Date &amp; Time * <span class="field-note">(your timezone: ${escapeHtml(browserTzStr)})</span>
            </label>
            <input type="datetime-local" class="input" id="evt-start" value="${event.start_time}" required>
            <span class="field-hint">Select date &amp; time in your local time; it will be converted globally for all Discord users.</span>
          </div>

          <div class="form-group">
            <label class="form-label" for="evt-duration">Active Duration (24h Format: HH:MM) *</label>
            <input type="text" class="input" id="evt-duration" value="${defaultDuration}" placeholder="e.g. 02:00 (2h) or 24:00 (24h)">
            <span class="field-hint">Active duration in HH:MM (e.g. 01:30 for 1h30m, 02:00 for 2h, 24:00 for 24h)</span>
          </div>

          <div class="form-group">
            <label class="form-label" for="evt-channel">Announcement Channel</label>
            <select class="input" id="evt-channel">
              <option value="">-- Do Not Post to Channel --</option>
              ${channelOptionsHtml}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label" for="evt-role">Auto-Assign Discord Role</label>
            <select class="input" id="evt-role">
              <option value="">-- No Auto-Role --</option>
              ${roleOptionsHtml}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label" for="evt-capacity">Max Participants (0 = Unlimited)</label>
            <input type="number" class="input" id="evt-capacity" value="${event.max_participants || 0}" min="0">
          </div>

          <div class="form-group">
            <label class="form-label" for="evt-banner">Banner Image URL</label>
            <input type="url" class="input" id="evt-banner" value="${escapeHtml(event.banner_url || '')}" placeholder="https://...">
          </div>

          <div class="checkbox-row">
            <input type="checkbox" id="evt-waitlist" ${event.allow_waitlist ? 'checked' : ''}>
            <label for="evt-waitlist">Enable Waitlist when Full</label>
          </div>

          <div class="checkbox-row">
            <input type="checkbox" id="evt-approval" ${event.require_approval ? 'checked' : ''}>
            <label for="evt-approval">Require Host Approval for Signups</label>
          </div>

          <div class="checkbox-row form-panel form-panel-warning span-2" style="padding:0.65rem 0.9rem; margin-top:0;">
            <input type="checkbox" id="evt-ping-everyone" ${event.ping_everyone ? 'checked' : ''}>
            <label for="evt-ping-everyone" style="font-weight:700; color:var(--warning); cursor:pointer;">Mention @everyone when posting/updating event embed in Discord channel</label>
          </div>

          <!-- ── Event Channel Configuration ─────────────────────── -->
          <div id="evt-channel-config-wrapper" class="form-panel form-panel-brand span-2" style="margin-top:0.25rem;">
            <div class="checkbox-row" style="margin-bottom:0.6rem;">
              <input type="checkbox" id="evt-channel-enable">
              <label for="evt-channel-enable" style="font-weight:700; font-size:0.95rem;">Enable Event Channel (Connect participants in text/voice)</label>
            </div>
            <div id="evt-channel-options" style="display:none; padding-top:0.25rem; border-top:1px solid var(--brand-border);">
              <!-- Text channel row -->
              <div style="margin-top:0.65rem;">
                <div class="checkbox-row" style="margin-bottom:0.5rem;">
                  <input type="checkbox" id="evt-ch-text-enable">
                  <label for="evt-ch-text-enable">Text Channel</label>
                </div>
                <div id="evt-ch-text-options" style="display:none; margin-left:1.5rem; flex-direction:column; gap:0.5rem;">
                  <div class="flex gap-4">
                    <label class="checkbox-row">
                      <input type="radio" name="evt-ch-text-mode" value="temp" checked> Create Temp Channel
                    </label>
                    <label class="checkbox-row">
                      <input type="radio" name="evt-ch-text-mode" value="dedicated"> Use Dedicated Channel
                    </label>
                  </div>
                  <div id="evt-ch-text-dedicated" style="display:none;">
                    <select class="input" id="evt-ch-text-channel">
                      <option value="">-- Select Text Channel --</option>
                      ${cachedChannelsAndRoles.channels.filter(c => c.type === 0 || c.type === undefined).map(c => `<option value="${escapeHtml(c.id)}">#${escapeHtml(c.name)}</option>`).join('')}
                    </select>
                  </div>
                </div>
              </div>
              <!-- Voice channel row -->
              <div style="margin-top:0.75rem;">
                <div class="checkbox-row" style="margin-bottom:0.5rem;">
                  <input type="checkbox" id="evt-ch-voice-enable">
                  <label for="evt-ch-voice-enable">Voice Channel</label>
                </div>
                <div id="evt-ch-voice-options" style="display:none; margin-left:1.5rem; flex-direction:column; gap:0.5rem;">
                  <div class="flex gap-4">
                    <label class="checkbox-row">
                      <input type="radio" name="evt-ch-voice-mode" value="temp" checked> Create Temp Channel
                    </label>
                    <label class="checkbox-row">
                      <input type="radio" name="evt-ch-voice-mode" value="dedicated"> Use Dedicated Channel
                    </label>
                  </div>
                  <div id="evt-ch-voice-dedicated" style="display:none;">
                    <select class="input" id="evt-ch-voice-channel">
                      <option value="">-- Select Voice Channel --</option>
                      ${cachedChannelsAndRoles.channels.filter(c => c.type === 2).map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- ── Advanced Recurrence / Repeat Section ───────────────── -->
          <div class="form-panel span-2" style="margin-top:0.25rem;">
            <div class="form-panel-header">
              <div style="font-weight:700; font-size:0.95rem; display:flex; align-items:center; gap:0.4rem;">
                <span>Advanced Event Recurrence</span>
                <span class="text-muted" style="font-size:0.75rem; font-weight:normal;">(Optional - Schedule repeating events)</span>
              </div>
            </div>

            <div class="form-panel-body form-grid">
              <div class="form-group">
                <label class="form-label" for="evt-recurrence-type">Repeat Frequency</label>
                <select class="input" id="evt-recurrence-type">
                  <option value="none" ${event.recurrence_type === 'none' || !event.recurrence_type ? 'selected' : ''}>No Repeat (One-Time Event)</option>
                  <option value="weekly" ${event.recurrence_type === 'weekly' ? 'selected' : ''}>Weekly</option>
                  <option value="biweekly" ${event.recurrence_type === 'biweekly' ? 'selected' : ''}>Bi-weekly (Every 2 weeks)</option>
                  <option value="monthly" ${event.recurrence_type === 'monthly' ? 'selected' : ''}>Monthly</option>
                </select>
              </div>

              <div class="form-group">
                <label class="form-label" for="evt-recurrence-weeks">Duration in Weeks (0 = Every week indefinitely)</label>
                <input type="number" class="input" id="evt-recurrence-weeks" min="0" max="52" value="${event.recurrence_weeks || 0}">
              </div>              <div id="recurrence-days-container" class="span-2" style="margin-top:0.4rem;">
                <label class="form-label" style="font-size:0.88rem;">Select Event Weekdays (Tick all days this event takes place on)</label>
                <div class="day-pill-grid">
                  ${
                    [
                      { id: 'Mon', name: 'Monday' },
                      { id: 'Tue', name: 'Tuesday' },
                      { id: 'Wed', name: 'Wednesday' },
                      { id: 'Thu', name: 'Thursday' },
                      { id: 'Fri', name: 'Friday' },
                      { id: 'Sat', name: 'Saturday' },
                      { id: 'Sun', name: 'Sunday' }
                    ].map(day => {
                      const isChecked = Array.isArray(event.recurrence_days) && (event.recurrence_days.includes(day.id) || event.recurrence_days.includes(day.name));
                      return `
                        <label class="day-pill">
                          <input type="checkbox" class="evt-rec-day" value="${day.id}" ${isChecked ? 'checked' : ''}>
                          <span>${day.name}</span>
                        </label>
                      `;
                    }).join('')}
                </div>
              </div>

              ${eventId && event.recurrence_type && event.recurrence_type !== 'none' ? `
              <div class="form-group span-2" style="margin-top:0.4rem; padding-top:0.75rem; border-top:1px solid var(--brand-border);">
                <label class="form-label" style="font-size:0.88rem;">Apply Changes To</label>
                <div class="flex gap-4" style="flex-wrap:wrap; margin-top:0.35rem;">
                  <label class="checkbox-row">
                    <input type="radio" name="evt-apply-scope" value="series" checked>
                    <span>All sessions in this series <span class="text-muted">(recommended)</span></span>
                  </label>
                  <label class="checkbox-row">
                    <input type="radio" name="evt-apply-scope" value="this">
                    <span>Only this session</span>
                  </label>
                </div>
                <span class="field-hint">Per-session state (status, start time, winners, podium) is never overwritten either way.</span>
              </div>
              ` : ''}
            </div>
          </div>

          <!-- Role-Based Registration -->
          <div class="form-section">
            <div class="form-section-header">
              <div>
                <div class="form-section-title">Role-Based Registration (Classes)</div>
                <div class="form-section-desc">Set role names and click the icon button to pick standard emojis, or upload custom server stickers / emoji!</div>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" id="btn-add-event-role">Add Role</button>
            </div>
            <div id="event-roles-container" class="flex flex-col" style="gap:0.5rem;"></div>
          </div>

          <!-- Custom Registration Fields -->
          <div class="form-section">
            <div class="form-section-header">
              <div class="form-section-title">Custom Registration Fields</div>
              <button type="button" class="btn btn-sm btn-secondary" id="btn-add-field">Add Field</button>
            </div>
            <div id="custom-fields-container" class="flex flex-col" style="gap:0.65rem;"></div>
          </div>

        </div><!-- /template body -->
      </div><!-- /template section -->

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="editor-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save &amp; Sync Event</button>
      </div>
    </form>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let fieldsState = [...(event.custom_fields || [])];
  let eventRolesState = [...(event.event_roles || [])];

  initChannelConfigUI(modal, event);

  const recTypeSel = modal.querySelector('#evt-recurrence-type');
  modal.querySelectorAll('.evt-rec-day').forEach(cb => {
    cb.addEventListener('change', () => {
      const anyChecked = modal.querySelectorAll('.evt-rec-day:checked').length > 0;
      if (anyChecked && recTypeSel.value === 'none') {
        recTypeSel.value = 'weekly';
      }
    });
  });

  const evtTypeSel = modal.querySelector('#evt-type');
  const typeOptsWrapper = modal.querySelector('#evt-type-options-container');
  const giveawayOpts = modal.querySelector('#evt-giveaway-options');
  const tournamentOpts = modal.querySelector('#evt-tournament-options');

  evtTypeSel.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'standard') {
      typeOptsWrapper.style.display = 'none';
      giveawayOpts.style.display = 'none';
      tournamentOpts.style.display = 'none';
    } else if (val === 'giveaway') {
      typeOptsWrapper.style.display = 'block';
      giveawayOpts.style.display = 'grid';
      tournamentOpts.style.display = 'none';
    } else if (val === 'tournament') {
      typeOptsWrapper.style.display = 'block';
      giveawayOpts.style.display = 'none';
      tournamentOpts.style.display = 'grid';
    }
  });


  modal.querySelector('#evt-template').addEventListener('change', (e) => {
    const tplId = e.target.value;
    if (!tplId) return;
    const tpl = guildTemplates.find(t => t.id === tplId);
    if (!tpl || !Array.isArray(tpl.roles) || tpl.roles.length === 0) return;
    const existingNames = new Set(eventRolesState.map(r => r.name));
    for (const r of tpl.roles) {
      if (!existingNames.has(r.name)) {
        eventRolesState.push({ name: r.name, emoji: r.emoji || '', max_slots: r.max || 0 });
      }
    }
    renderEventRolesUI();
    toast(`Loaded ${tpl.roles.length} roles from template "${tpl.name}"`);
  });

  function renderEventRolesUI() {
    const container = modal.querySelector('#event-roles-container');
    container.innerHTML = '';
    if (eventRolesState.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">No registration roles added. Users will see Register / Tentative / Late / Decline buttons.</p>';
      return;
    }
    eventRolesState.forEach((r, idx) => {
      const row = el('div', 'editor-row role-editor-row');

      const iconDisplayHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escapeHtml(r.emoji)}" alt="Sticker" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" data-error="guild.events.icon-fallback" />`
        : `<span style="font-size:1.3rem;">${escapeHtml(r.emoji || '')}</span>`;

      row.innerHTML = `
        <button type="button" class="btn btn-secondary btn-open-role-picker role-picker-btn" data-idx="${idx}" title="Click to select Emoji or Custom Sticker Icon">
          ${iconDisplayHtml}
          <span class="text-muted" style="font-size:0.65rem;">▼</span>
        </button>
        <input type="text" class="input role-name" value="${escapeHtml(r.name)}" placeholder="Role name (e.g. Tank, Healer, DPS)">
        <div class="flex gap-2 items-center">
          <span class="text-muted text-xs" style="white-space:nowrap;">Max Slots:</span>
          <input type="number" class="input role-slots input-narrow" value="${r.max_slots || 0}" min="0" placeholder="0=∞">
          <span class="text-muted text-xs">0 = unlimited</span>
        </div>
        <button type="button" class="btn btn-sm btn-danger btn-remove-event-role" data-idx="${idx}">Remove</button>
      `;

      row.querySelector('.role-name').addEventListener('input', e => { eventRolesState[idx].name = e.target.value; });
      row.querySelector('.role-slots').addEventListener('input', e => { eventRolesState[idx].max_slots = parseInt(e.target.value, 10) || 0; });

      row.querySelector('.btn-open-role-picker').addEventListener('click', () => {
        openEmojiAndStickerPicker(r.emoji, (selectedIcon) => {
          eventRolesState[idx].emoji = selectedIcon;
          renderEventRolesUI();
        });
      });

      row.querySelector('.btn-remove-event-role').addEventListener('click', () => {
        eventRolesState.splice(idx, 1);
        renderEventRolesUI();
      });
      container.appendChild(row);
    });
  }

  renderEventRolesUI();

  modal.querySelector('#btn-add-event-role').addEventListener('click', () => {
    eventRolesState.push({ name: '', emoji: '', max_slots: 0 });
    renderEventRolesUI();

    modal.querySelector('#event-roles-container').lastElementChild?.scrollIntoView({ behavior: 'smooth' });
  });

  function renderFieldsUI() {
    const container = modal.querySelector('#custom-fields-container');
    container.innerHTML = '';
    if (fieldsState.length === 0) {
      container.innerHTML = '<p class="text-secondary text-sm" style="color:var(--text-muted);">No custom fields added yet. Click "Add Custom Field" to collect extra info from signups!</p>';
      return;
    }

    fieldsState.forEach((f, idx) => {
      const fieldCard = el('div', 'editor-row field-editor-row');
      fieldCard.innerHTML = `
        <input type="text" class="input field-label" value="${escapeHtml(f.label || '')}" placeholder="Field Label (e.g. In-Game Class / IGN)">
        <select class="input field-type">
          <option value="text" ${f.field_type === 'text' ? 'selected' : ''}>Short Text</option>
          <option value="textarea" ${f.field_type === 'textarea' ? 'selected' : ''}>Long Text</option>
          <option value="number" ${f.field_type === 'number' ? 'selected' : ''}>Number</option>
          <option value="select" ${f.field_type === 'select' ? 'selected' : ''}>Dropdown Choices</option>
        </select>
        <label class="checkbox-row" style="font-size:0.85rem; gap:0.25rem;">
          <input type="checkbox" class="field-required" ${f.required ? 'checked' : ''}> Required
        </label>
        <button type="button" class="btn btn-sm btn-danger btn-remove-field" data-idx="${idx}">Remove</button>
      `;

      fieldCard.querySelector('.field-label').addEventListener('input', (e) => { fieldsState[idx].label = e.target.value; });
      fieldCard.querySelector('.field-type').addEventListener('change', (e) => { fieldsState[idx].field_type = e.target.value; });
      fieldCard.querySelector('.field-required').addEventListener('change', (e) => { fieldsState[idx].required = e.target.checked; });
      fieldCard.querySelector('.btn-remove-field').addEventListener('click', () => {
        fieldsState.splice(idx, 1);
        renderFieldsUI();
      });

      container.appendChild(fieldCard);
    });
  }

  renderFieldsUI();

  modal.querySelector('#btn-add-field').addEventListener('click', () => {
    fieldsState.push({ label: '', field_type: 'text', required: false, options: [] });
    renderFieldsUI();
  });

  let cleanupModalEnhance = null;
  const closeModal = () => { if (cleanupModalEnhance) cleanupModalEnhance(); closeBackdrop(backdrop); };
  cleanupModalEnhance = enhanceModal(backdrop, closeModal);
  modal.querySelector('#editor-close-x').addEventListener('click', closeModal);
  modal.querySelector('#editor-cancel').addEventListener('click', closeModal);

  modal.querySelector('#event-editor-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitBtn = modal.querySelector('button[type="submit"]');
    const originalBtnText = submitBtn ? submitBtn.innerHTML : 'Save &amp; Sync Event';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = 'Saving &amp; Syncing to Discord...';
    }

    try {
      let recType = modal.querySelector('#evt-recurrence-type').value;
      const recWeeks = parseInt(modal.querySelector('#evt-recurrence-weeks').value, 10) || 0;
      const recDays = Array.from(modal.querySelectorAll('.evt-rec-day:checked')).map(cb => cb.value);

      if (recDays.length > 0 && recType === 'none') {
        recType = 'weekly';
      }

      const startVal = modal.querySelector('#evt-start').value;
      let startTimeISO = null;
      let endTimeISO = null;

      if (startVal) {
        const startDt = new Date(startVal);
        if (!isNaN(startDt.getTime())) {
          startTimeISO = startDt.toISOString();
          const durationStr = modal.querySelector('#evt-duration').value.trim();
          if (durationStr) {
            const parts = durationStr.split(':');
            const hours = parseInt(parts[0], 10) || 0;
            const mins = parseInt(parts[1], 10) || 0;
            const durationMs = ((hours * 60) + mins) * 60 * 1000;

            if (durationMs > 0) {
              endTimeISO = new Date(startDt.getTime() + durationMs).toISOString();
            }
          }
        }
      }

      const payload = {
        title: modal.querySelector('#evt-title').value.trim(),
        description: modal.querySelector('#evt-desc').value.trim(),
        template_id: modal.querySelector('#evt-template')?.value || null,
        event_type: evtTypeSel.value,
        reward: evtTypeSel.value === 'giveaway' ? modal.querySelector('#evt-giveaway-reward').value.trim() : (evtTypeSel.value === 'tournament' ? modal.querySelector('#evt-tournament-reward').value.trim() : null),
        winner_count: evtTypeSel.value === 'giveaway' ? (parseInt(modal.querySelector('#evt-giveaway-winners').value, 10) || 1) : 1,
        tournament_format: evtTypeSel.value === 'tournament' ? modal.querySelector('#evt-tournament-format').value : '1v1',
        max_lives: evtTypeSel.value === 'tournament' ? (parseInt(modal.querySelector('#evt-tournament-lives')?.value, 10) || 1) : 1,
        start_time: startTimeISO,
        end_time: endTimeISO,
        channel_id: modal.querySelector('#evt-channel').value,
        auto_role_id: modal.querySelector('#evt-role').value,
        max_participants: parseInt(modal.querySelector('#evt-capacity').value, 10) || 0,
        banner_url: modal.querySelector('#evt-banner').value.trim() || null,
        allow_waitlist: modal.querySelector('#evt-waitlist').checked,
        require_approval: modal.querySelector('#evt-approval').checked,
        ping_everyone: modal.querySelector('#evt-ping-everyone').checked ? 1 : 0,
        channel_config: getChannelConfigFromModal(modal),
        recurrence_type: recType,
        recurrence_weeks: recWeeks,
        recurrence_days: recDays,
        custom_fields: fieldsState,
        apply_to: modal.querySelector('input[name="evt-apply-scope"]:checked')?.value || 'series'
      };

      let res;
      if (eventId) {
        res = await api(`/api/guild/${guildId}/events/${eventId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        res = await api(`/api/guild/${guildId}/events`, { method: 'POST', body: JSON.stringify(payload) });
      }

      if (res && res.success) {
        const savedEventId = eventId || res.id;

        if (savedEventId && eventRolesState.length >= 0) {
          const validRoles = eventRolesState.filter(r => r.name && r.name.trim());
          await api(`/api/guild/${guildId}/events/${savedEventId}/roles`, {
            method: 'PUT',
            body: JSON.stringify({ roles: validRoles, apply_to: payload.apply_to })
          });
        }
        toast(eventId ? (payload.apply_to === 'this' ? 'Event updated (this session only) & synced to Discord' : 'Event updated & synced to Discord') : 'Event created & published');
        closeModal();
        loadEvents(guildId);
      } else {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnText;
        }
        toast('Failed to save event: ' + (res?.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalBtnText;
      }
      toast('Error saving event: ' + err.message, 'error');
    }
  });
}

async function openRosterModal(guildId, eventId) {
  let details = await api(`/api/guild/${guildId}/events/${eventId}`);
  if (!details || !details.event) {
    const pub = await api(`/api/events/${eventId}/roster`);
    if (pub && pub.event) {
      details = { event: pub.event, participants: pub.participants || [], customFields: pub.customFields || [], formResponses: [] };
    } else {
      window.open(`/roster/${eventId}`, '_blank');
      return;
    }
  }

  const { event, participants = [], customFields = [], formResponses = [] } = details;

  const responseMap = {};
  for (const r of formResponses) {
    if (!responseMap[r.user_id]) responseMap[r.user_id] = {};
    responseMap[r.user_id][r.field_id] = r.response_value;
  }

  const backdrop = el('div', 'modal-backdrop');

  const modal = el('div', 'modal modal-xl');

  const fieldHeaders = customFields.map(f => `<th scope="col">${escapeHtml(f.label)}</th>`).join('');

  let rosterRowsHtml = '';
  if (participants.length === 0) {
    rosterRowsHtml = `<tr><td colspan="${6 + customFields.length}" style="text-align:center; padding:20px; color:var(--text-muted);">No registrations yet.</td></tr>`;
  } else {
    rosterRowsHtml = participants.map(p => {
      const fieldCells = customFields.map(f => `<td>${escapeHtml(responseMap[p.user_id]?.[f.id] || '-')}</td>`).join('');
      const approvalStatus = p.approval_status || 'approved';
      const isCheckedIn = Boolean(p.check_in_time);

      const displayName = p.game_username
        ? `${escapeHtml(p.game_username)} <span class="text-secondary text-sm">(@${escapeHtml(p.username || 'user')})</span>`
        : `@${escapeHtml(p.username || 'user')}`;

      return `
        <tr>
          <td style="font-weight:600;">${displayName}</td>
          <td><span class="badge ${p.status === 'accepted' ? 'success' : (p.status === 'waitlist' ? 'warning' : 'secondary')}">${p.status}</span></td>
          <td>${p.role_selected ? `<span class="badge info">${escapeHtml(p.role_selected)}</span>` : '-'}</td>
          <td><span class="badge ${approvalStatus === 'approved' ? 'success' : (approvalStatus === 'pending' ? 'warning' : 'danger')}">${approvalStatus}</span></td>
          <td>${isCheckedIn ? 'Checked-in' : 'Not checked'}</td>
          ${fieldCells}
          <td style="text-align:right;">
            <div style="display:flex; gap:4px; justify-content:flex-end;">
              ${approvalStatus === 'pending' ? `<button class="btn btn-sm btn-success btn-approve-user" data-uid="${p.user_id}">Approve</button>` : ''}
              <button class="btn btn-sm btn-secondary btn-checkin-user" data-uid="${p.user_id}">${isCheckedIn ? 'Uncheck' : 'Check-In'}</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  const tourneyLinkBtnHtml = event.event_type === 'tournament'
    ? `<a href="/tournament/${eventId}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-danger">View Tournament Page & Brackets ↗</a>`
    : '';

  modal.innerHTML = `
    <div class="modal-header" style="flex-wrap:wrap;">
      <div>
        <h2 class="modal-title">Participant Roster: ${escapeHtml(event.title)}</h2>
        <p class="text-secondary text-sm">Total Registrations: ${participants.length}</p>
      </div>
      <div class="flex gap-2" style="flex-wrap:wrap;">
        ${tourneyLinkBtnHtml}
        <a href="/roster/${eventId}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">View Public Roster ↗</a>
        <a href="/api/guild/${guildId}/events/${eventId}/export?format=csv" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Export CSV</a>
        <a href="/api/guild/${guildId}/events/${eventId}/export?format=json" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Export JSON</a>
        <button class="modal-close" id="roster-close" aria-label="Close">✕</button>
      </div>
    </div>

    <div class="modal-body">
    <div class="table-responsive">
      <table class="table">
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
    </div>
  `;

  if (event.event_type === 'tournament') {
    const judgesList = await api(`/api/guild/${guildId}/events/${eventId}/judges`) || [];
    const judgesSection = el('div', 'form-panel form-panel-danger');
    judgesSection.style.margin = '0 1.75rem 1.5rem';
    judgesSection.innerHTML = `
      <div class="form-panel-header">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <span class="form-panel-title">Tournament Judges Management</span>
          <span class="text-muted" style="font-size:0.8rem; font-weight:normal;">(Judges can generate matches and declare match winners)</span>
        </div>
      </div>
      <div class="form-panel-body">
        <div class="judge-add-row">
          <input type="text" class="input" id="judge-user-id-input" placeholder="Enter Discord User ID to assign as Judge">
          <button type="button" class="btn btn-sm btn-primary" id="btn-add-judge-submit">Add Judge</button>
        </div>
        <div id="judges-chips-container" class="chip-row">
          ${judgesList.length > 0 ? judgesList.map(j => `
            <span class="chip">
              <span>ID: ${j}</span>
              <button type="button" class="btn-remove-judge chip-del" data-uid="${j}" aria-label="Remove judge">✕</button>
            </span>
          `).join('') : '<span class="text-muted text-sm">No judges assigned yet.</span>'}
        </div>
      </div>
    `;
    modal.appendChild(judgesSection);

    judgesSection.querySelector('#btn-add-judge-submit').addEventListener('click', async () => {
      const inputVal = judgesSection.querySelector('#judge-user-id-input').value.trim();
      if (!inputVal) return toast('Enter a valid user ID.', 'error');
      const res = await api(`/api/guild/${guildId}/events/${eventId}/judges`, {
        method: 'POST',
        body: JSON.stringify({ userId: inputVal })
      });
      if (res && res.success) {
        toast('Judge assigned successfully');
        closeModal();
        openRosterModal(guildId, eventId);
      } else {
        toast('Failed to assign judge', 'error');
      }
    });

    judgesSection.querySelectorAll('.btn-remove-judge').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const res = await api(`/api/guild/${guildId}/events/${eventId}/judges/${uid}`, { method: 'DELETE' });
        if (res && res.success) {
          toast('Judge removed');
          closeModal();
          openRosterModal(guildId, eventId);
        }
      });
    });
  }

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let cleanupModalEnhance = null;
  const closeModal = () => { if (cleanupModalEnhance) cleanupModalEnhance(); closeBackdrop(backdrop); };
  cleanupModalEnhance = enhanceModal(backdrop, closeModal);
  modal.querySelector('#roster-close').addEventListener('click', closeModal);

  modal.querySelectorAll('.btn-approve-user').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api(`/api/guild/${guildId}/events/${eventId}/participants/${btn.dataset.uid}`, {
        method: 'PUT',
        body: JSON.stringify({ approval_status: 'approved', auto_role_id: event.auto_role_id })
      });
      if (res && res.success) {
        toast('Participant approved');
        closeModal();
        openRosterModal(guildId, eventId);
      }
    });
  });

  modal.querySelectorAll('.btn-checkin-user').forEach(btn => {
    btn.addEventListener('click', async () => {
      const p = participants.find(part => part.user_id === btn.dataset.uid);
      const isCheckedIn = Boolean(p?.check_in_time);

      const res = await api(`/api/guild/${guildId}/events/${eventId}/participants/${btn.dataset.uid}`, {
        method: 'PUT',
        body: JSON.stringify({
          approval_status: p?.approval_status || 'approved',
          check_in_time: isCheckedIn ? null : Date.now()
        })
      });
      if (res && res.success) {
        toast(isCheckedIn ? 'Check-in toggled off' : 'User checked-in');
        closeModal();
        openRosterModal(guildId, eventId);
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
        <td data-label="Count" style="color:var(--text-muted); font-size:0.85rem; white-space:nowrap;">${roleCount} role${roleCount !== 1 ? 's' : ''}</td>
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

async function openTemplateEditorModal(guildId, tpl) {
  const backdrop = el('div', 'modal-backdrop');

  const modal = el('div', 'modal modal-md');

  modal.innerHTML = `
    <div class="modal-header">
      <div>
        <h2 class="modal-title">Edit Template</h2>
        <p class="text-muted" style="font-size:0.82rem;margin:3px 0 0;">Define reusable roles that can be applied to any event.</p>
      </div>
      <button class="modal-close" id="tpl-close" aria-label="Close">✕</button>
    </div>

    <div class="modal-body">
      <div class="form-group">
        <label class="form-label" for="tpl-name">Template Name</label>
        <input type="text" class="input" id="tpl-name" value="${escapeHtml(tpl.name)}">
      </div>

      <div class="form-section-header" style="margin-bottom:0.65rem;">
        <div>
          <div class="form-section-title">Roles</div>
          <div class="form-section-desc">Users will pick one of these when registering for an event that uses this template.</div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" id="tpl-add-role">Add Role</button>
      </div>

      <div id="tpl-roles-container" class="flex flex-col" style="gap:0.5rem;min-height:40px;"></div>

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="tpl-cancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="tpl-save">Save Template</button>
      </div>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);


  let rolesState = (Array.isArray(tpl.roles) ? tpl.roles : []).map(r => ({ ...r }));

  function renderRolesUI() {
    const container = modal.querySelector('#tpl-roles-container');
    container.innerHTML = '';
    if (rolesState.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">No roles yet. Click <strong>Add role</strong> to define who can sign up for events using this template.</p>';
      return;
    }
    rolesState.forEach((r, idx) => {
      const row = el('div', 'editor-row tpl-editor-row');

      const roleIconBtnHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escapeHtml(r.emoji)}" alt="Icon" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" data-error="guild.events.icon-fallback" />`
        : `<span style="font-size:1.2rem;">${escapeHtml(r.emoji || '')}</span>`;

      row.innerHTML = `
        <button type="button" class="btn btn-secondary btn-tpl-pick-emoji" title="Pick Role Icon / Custom Sticker" style="padding:0.25rem; width:40px; height:38px; display:flex; align-items:center; justify-content:center;">
          ${roleIconBtnHtml}
        </button>
        <input type="text" class="input r-name" value="${escapeHtml(r.name || '')}" placeholder="Role name (e.g. Tank, Healer, DPS)">
        <div class="flex gap-1 items-center">
          <input type="number" class="input r-max input-narrow" value="${r.max || r.max_slots || 0}" min="0" title="Max slots (0 = unlimited)">
          <span class="text-muted text-xs" style="white-space:nowrap;">max</span>
        </div>
        <div class="flex gap-1 items-center">
          <input type="checkbox" class="r-required" id="r-req-${idx}" ${r.required ? 'checked' : ''}>
          <label for="r-req-${idx}" class="text-muted text-xs">Req.</label>
        </div>
        <button type="button" class="btn btn-sm btn-danger r-del">Remove</button>
      `;

      row.querySelector('.btn-tpl-pick-emoji').addEventListener('click', () => {
        openEmojiAndStickerPicker(r.emoji, (selectedIcon) => {
          rolesState[idx].emoji = selectedIcon;
          renderRolesUI();
        });
      });

      row.querySelector('.r-name').addEventListener('input', e => { rolesState[idx].name = e.target.value; });
      row.querySelector('.r-max').addEventListener('input', e => { rolesState[idx].max = parseInt(e.target.value, 10) || 0; });
      row.querySelector('.r-required').addEventListener('change', e => { rolesState[idx].required = e.target.checked; });
      row.querySelector('.r-del').addEventListener('click', () => { rolesState.splice(idx, 1); renderRolesUI(); });
      container.appendChild(row);
    });
  }

  renderRolesUI();

  modal.querySelector('#tpl-add-role').addEventListener('click', () => {
    rolesState.push({ name: '', emoji: '', max: 0 });
    renderRolesUI();
    modal.querySelector('#tpl-roles-container').lastElementChild?.scrollIntoView({ behavior: 'smooth' });
  });

  let cleanupModalEnhance = null;
  const closeModal = () => { if (cleanupModalEnhance) cleanupModalEnhance(); closeBackdrop(backdrop); };
  cleanupModalEnhance = enhanceModal(backdrop, closeModal);
  modal.querySelector('#tpl-close').addEventListener('click', closeModal);
  modal.querySelector('#tpl-cancel').addEventListener('click', closeModal);

  modal.querySelector('#tpl-save').addEventListener('click', async () => {
    const name = modal.querySelector('#tpl-name').value.trim();
    if (!name) { toast('Template name is required', 'error'); return; }
    const validRoles = rolesState.filter(r => r.name && r.name.trim()).map(r => ({
      name: r.name.trim(),
      emoji: r.emoji || '',
      max: r.max || 0,
      required: r.required || false
    }));
    const res = await api(`/api/guild/${guildId}/event-templates/${tpl.id}`, {
      method: 'PUT',
      body: JSON.stringify({ name, roles: validRoles })
    });
    if (res && res.success) {
      toast(`Template "${name}" saved with ${validRoles.length} role(s)`);
      closeModal();
      loadTemplates(guildId);
    }
  });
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

          btn.addEventListener('click', () => {
            onSelectCallback(item.emoji);
            closeModal();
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

        btn.addEventListener('click', () => {
          onSelectCallback(item.emoji);
          closeModal();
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
