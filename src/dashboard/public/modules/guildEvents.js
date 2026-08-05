import { $, el, api, State, toast, showPromptDialog, initIcons } from '../core.js';
import { navigate } from '../app.js';

let cachedChannelsAndRoles = { channels: [], roles: [] };

let renderToken = 0;

export async function renderGuildEvents() {
  const container = $('page-content');
  if (!container) return;

  const currentToken = ++renderToken;
  container.innerHTML = '<div class="card" style="padding:30px; text-align:center;">Loading event creation system...</div>';

  // Fetch managed/accessible servers for the user
  const guilds = await api('/api/my-guilds') || [];
  if (currentToken !== renderToken) return;

  if (!guilds || guilds.length === 0) {
    container.innerHTML = `
      <div class="card" style="padding:40px; text-align:center;">
        <div style="font-size:3rem; margin-bottom:12px;">🏰</div>
        <h2 style="font-size:1.4rem; font-weight:700;">No Managed Servers Found</h2>
        <p class="text-secondary" style="margin-top:8px;">You must be a Server Owner or Server Admin to manage events for a server.</p>
      </div>
    `;
    return;
  }

  // Ensure currentGuildId is set to a valid guild
  if (!State.currentGuildId || !guilds.some(g => g.id === State.currentGuildId)) {
    State.currentGuildId = guilds[0].id;
  }
  let guildId = State.currentGuildId;

  container.innerHTML = '';

  // Header Card with Server Selection Dropdown
  const header = el('div', 'card');
  const serverOptionsHtml = guilds.map(g =>
    `<option value="${g.id}" ${g.id === guildId ? 'selected' : ''}>🏰 ${escapeHtml(g.name)}</option>`
  ).join('');

  header.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:16px; flex-wrap:wrap;">
      <div>
        <div class="section-title" style="font-size:1.4rem; font-weight:700;">📅 Event Creation</div>
        <p class="text-secondary text-sm" style="margin-top:4px;">Manage custom server events, registration fields, participant rosters, waitlists, and exports.</p>
      </div>
      <div style="display:flex; gap:12px; align-items:center; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-weight:600; white-space:nowrap; font-size:0.9rem;">Server:</label>
          <select id="event-server-select" class="input" style="min-width:200px; padding:6px 12px; font-weight:600; background:var(--bg-input,#1a1b1e); color:var(--text-normal,#fff); border:1px solid var(--border,#333); border-radius:6px;">
            ${serverOptionsHtml}
          </select>
        </div>
        <button class="btn btn-primary" id="btn-create-event"><i data-lucide="plus"></i> Create Event</button>
        <button class="btn btn-secondary" id="btn-create-template"><i data-lucide="layout"></i> New Template</button>
      </div>
    </div>
  `;
  container.appendChild(header);

  const grid = el('div', 'flex-col gap-8');
  grid.style.display = 'flex';
  grid.style.flexDirection = 'column';
  grid.style.gap = '20px';
  grid.style.marginTop = '20px';
  
  // Events Card
  const eventsCard = el('div', 'card');
  eventsCard.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
      <h3 style="margin:0;">📅 Server Events</h3>
      <div style="display:flex; gap:6px;">
        <button class="btn btn-sm btn-primary" id="filter-tab-active">Upcoming &amp; Active</button>
        <button class="btn btn-sm btn-secondary" id="filter-tab-history">📜 Event History</button>
      </div>
    </div>
    <div class="table-responsive">
      <table class="table" id="events-table">
        <thead>
          <tr>
            <th>Event Title</th>
            <th>Start Time</th>
            <th>Signups / Capacity</th>
            <th>Channel</th>
            <th>Status</th>
            <th style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="6" style="text-align:center; padding:20px;">Loading events...</td></tr>
        </tbody>
      </table>
    </div>
  `;
  grid.appendChild(eventsCard);

  let currentEventFilter = 'active'; // 'active' or 'history'
  const tabActiveBtn = eventsCard.querySelector('#filter-tab-active');
  const tabHistoryBtn = eventsCard.querySelector('#filter-tab-history');

  tabActiveBtn.addEventListener('click', () => {
    currentEventFilter = 'active';
    tabActiveBtn.className = 'btn btn-sm btn-primary';
    tabHistoryBtn.className = 'btn btn-sm btn-secondary';
    loadEvents(guildId, 'active');
  });

  tabHistoryBtn.addEventListener('click', () => {
    currentEventFilter = 'history';
    tabActiveBtn.className = 'btn btn-sm btn-secondary';
    tabHistoryBtn.className = 'btn btn-sm btn-primary';
    loadEvents(guildId, 'history');
  });

  // Templates Card
  const templatesCard = el('div', 'card');
  templatesCard.innerHTML = `
    <h3>Event Templates</h3>
    <div class="table-responsive" style="margin-top: 15px;">
      <table class="table" id="templates-table">
        <thead>
          <tr>
            <th>Template Name</th>
            <th>Roles Preview</th>
            <th>Count</th>
            <th style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="4" style="text-align:center; padding:20px;">Loading templates...</td></tr>
        </tbody>
      </table>
    </div>
  `;
  grid.appendChild(templatesCard);
  
  container.appendChild(grid);
  initIcons();

  // Parallel Data Loading with Promise.all — 3x faster tab switching
  const [chanRoles, allEventsData, tplData] = await Promise.all([
    api(`/api/guild/${guildId}/channels-and-roles`),
    api(`/api/guild/${guildId}/events`),
    api(`/api/guild/${guildId}/event-templates`)
  ]);
  if (currentToken !== renderToken) return;

  cachedChannelsAndRoles = chanRoles || { channels: [], roles: [] };

  // Render events table & templates from pre-fetched parallel data
  loadEvents(guildId, 'active', allEventsData || []);
  loadTemplates(guildId, tplData || []);

  // Bind Server Selector Dropdown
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
      loadEvents(selectedGuildId, 'active', evData || []);
      loadTemplates(selectedGuildId, tpData || []);
    });
  }

  // Bind Header Action Buttons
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
      toast('Template created!');
      loadTemplates(targetGuildId);
    }
  });
}

function formatBrowserLocalTime(ts) {
  if (!ts) return 'TBD';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return 'TBD';

  const day = String(d.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = monthNames[d.getMonth()];
  const year = d.getFullYear();
  let timeStr = '';
  try {
    timeStr = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  let tzName = '';
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(d);
    const tzPart = parts.find(p => p.type === 'timeZoneName');
    if (tzPart) tzName = tzPart.value;
  } catch (e) {}

  return `${day} ${month} ${year}, ${timeStr}${tzName ? ' (' + tzName + ')' : ''}`;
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
  
  const allEvents = preFetched || await api(`/api/guild/${guildId}/events`) || [];
  const now = Date.now();

  const events = allEvents.filter(ev => {
    const isPast = ev.start_time ? (ev.start_time < now) : (ev.timestamp < now);
    if (filterMode === 'history') {
      return isPast || ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted';
    }
    // 'active' mode shows upcoming events or published/paused events that aren't completed/cancelled/deleted
    if (ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted') return false;
    return !isPast || ev.status === 'paused' || (ev.recurrence_type && ev.recurrence_type !== 'none');
  });

  if (!events || events.length === 0) {
    const emptyMsg = filterMode === 'history' 
      ? 'No past event history found for this server.' 
      : 'No upcoming active events found. Click "Create Event" to build one!';
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color: var(--text-muted); padding:20px;">${emptyMsg}</td></tr>`;
    return;
  }

  // Sort History newest-first, Active soonest-first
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
    const waitlistStr = ev.waitlist_count > 0 ? ` <span class="badge warning" style="margin-left:4px;">Waitlist: ${ev.waitlist_count}</span>` : '';
    const channelName = cachedChannelsAndRoles.channels.find(c => c.id === ev.channel_id)?.name || ev.channel_id;

    const isPaused = ev.status === 'paused';
    const isPast = ev.start_time ? (ev.start_time < now) : (ev.timestamp < now);

    let rowStyle = '';
    let statusBadgeHtml = '';

    if (ev.status === 'completed') {
      statusBadgeHtml = '<span class="badge success" style="background:rgba(46,204,113,0.2); color:#2ecc71; border:1px solid rgba(46,204,113,0.4);">🏆 Completed</span>';
      rowStyle = 'background: rgba(46, 204, 113, 0.03);';
    } else if (ev.status === 'cancelled') {
      statusBadgeHtml = '<span class="badge danger" style="background:rgba(231,76,60,0.2); color:#e74c3c; border:1px solid rgba(231,76,60,0.4);">❌ Cancelled</span>';
      rowStyle = 'background: rgba(231, 76, 60, 0.03);';
    } else if (ev.status === 'deleted') {
      statusBadgeHtml = '<span class="badge secondary" style="background:rgba(149,165,166,0.2); color:#95a5a6; border:1px solid rgba(149,165,166,0.4);">🗑️ Archived</span>';
      rowStyle = 'background: rgba(149, 165, 166, 0.03);';
    } else if (isPaused) {
      statusBadgeHtml = '<span class="badge danger" style="background:rgba(231,76,60,0.2); color:#e74c3c; border:1px solid rgba(231,76,60,0.4);">⏸️ Suspended / Paused</span>';
      rowStyle = 'background: rgba(231, 76, 60, 0.05);';
    } else if (isPast || filterMode === 'history') {
      statusBadgeHtml = '<span class="badge warning" style="background:rgba(241,196,15,0.2); color:#f39c12; border:1px solid rgba(241,196,15,0.4);">📜 Past Event</span>';
      rowStyle = 'background: rgba(241, 196, 15, 0.05);';
    } else {
      statusBadgeHtml = `<span class="badge success">${ev.status}</span>`;
      rowStyle = 'background: rgba(46, 204, 113, 0.03);';
    }

    if (rowStyle) tr.style.cssText = rowStyle;

    const togglePauseBtnHtml = isPaused
      ? `<button class="btn btn-sm btn-success btn-pause-event" data-id="${ev.id}" title="Resume event signups">▶️ Resume</button>`
      : `<button class="btn btn-sm btn-warning btn-pause-event" data-id="${ev.id}" title="Pause event signups">⏸️ Pause</button>`;

    const typeBadgeHtml = ev.event_type === 'tournament'
      ? ' <span class="badge" style="background:rgba(231,76,60,0.2); color:#ff6b6b; border:1px solid rgba(231,76,60,0.4);">⚔️ Tournament</span>'
      : (ev.event_type === 'giveaway' ? ' <span class="badge" style="background:rgba(241,196,15,0.2); color:#f39c12; border:1px solid rgba(241,196,15,0.4);">🎉 Giveaway</span>' : '');

    const tourneyMatchBtnHtml = ev.event_type === 'tournament'
      ? `<a href="/tournament/${ev.id}" target="_blank" class="btn btn-sm btn-primary" style="background:#e74c3c; border-color:#e74c3c; text-decoration:none; display:inline-flex; align-items:center; gap:4px;" title="View Live Match Progress & Brackets">⚔️ Matches & Brackets ↗</a>`
      : '';

    tr.innerHTML = `
      <td style="font-weight: 600;">${escapeHtml(ev.title)}${typeBadgeHtml}</td>
      <td>${startTimeStr}</td>
      <td><span class="badge info">${capStr}</span>${waitlistStr}</td>
      <td>${ev.channel_id ? `<span class="badge" style="background:rgba(88,101,242,0.2); color:#5865F2;">#${escapeHtml(channelName)}</span>` : '<span style="color:var(--text-muted);">Not posted</span>'}</td>
      <td>${statusBadgeHtml}</td>
      <td style="text-align:right;">
        <div style="display:flex; gap:6px; justify-content:flex-end; align-items:center;">
          ${tourneyMatchBtnHtml}
          <button class="btn btn-sm btn-secondary btn-edit-event" data-id="${ev.id}">⚙️ Edit</button>
          <a href="/roster/${ev.id}" target="_blank" class="btn btn-sm btn-primary" style="text-decoration:none; display:inline-flex; align-items:center; gap:4px;">👥 Roster ↗</a>
          <button class="btn btn-sm btn-secondary btn-roster-event" data-id="${ev.id}" title="Manage Approvals & Attendance Check-ins">🛠️ Admin Roster</button>
          ${togglePauseBtnHtml}
          <button class="btn btn-sm btn-danger btn-delete-event" data-id="${ev.id}">🗑️</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  }

  // Bind Table Buttons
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
      if (!confirm(`Are you sure you want to ${actionName} "${ev.title}"?`)) return;

      const res = await api(`/api/guild/${guildId}/events/${ev.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus })
      });
      if (res && res.success) {
        toast(`Event ${newStatus === 'paused' ? 'paused and put on hold' : 'resumed'}!`);
        loadEvents(guildId, filterMode);
      }
    });
  });

  tbody.querySelectorAll('.btn-delete-event').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (confirm("Are you sure you want to delete this event? This action cannot be undone.")) {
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
    title: '', description: '', channel_id: '', banner_url: '', embed_color: '#5865F2',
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

  const backdrop = el('div');
  backdrop.className = 'modal-backdrop';
  backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.7); z-index:9999; display:flex; align-items:center; justify-content:center; padding:20px;';

  const modal = el('div');
  modal.className = 'card';
  modal.style.cssText = 'max-width:800px; width:100%; max-height:90vh; overflow-y:auto; background:var(--bg-surface, #1e1f22); color:var(--text-normal, #fff); padding:24px; border-radius:12px; box-shadow:0 8px 32px rgba(0,0,0,0.5);';

  // Load guild templates for the template selector
  const guildTemplates = await api(`/api/guild/${guildId}/event-templates`) || [];

  const channelOptionsHtml = cachedChannelsAndRoles.channels.map(c => `<option value="${c.id}" ${event.channel_id === c.id ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('');
  const roleOptionsHtml = cachedChannelsAndRoles.roles.map(r => `<option value="${r.id}" ${event.auto_role_id === r.id ? 'selected' : ''}>@${escapeHtml(r.name)}</option>`).join('');
  const templateOptionsHtml = guildTemplates.map(t => `<option value="${t.id}" ${event.template_id === t.id ? 'selected' : ''}>${escapeHtml(t.name)} (${Array.isArray(t.roles) ? t.roles.length : 0} roles)</option>`).join('');

  const browserTzStr = getBrowserTimezoneInfo();

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
      <h2 style="font-size:1.3rem; font-weight:700;">${eventId ? 'Edit Event Configuration' : 'Create New Event'}</h2>
      <button class="btn btn-sm btn-secondary" id="editor-close-x">✖</button>
    </div>

    <form id="event-editor-form">

      <!-- ── Basic Info ──────────────────────────────────────────── -->
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:16px;">
        <div style="grid-column:1 / -1;">
          <label style="font-weight:600; display:block; margin-bottom:4px;">Event Title *</label>
          <input type="text" class="input" id="evt-title" value="${escapeHtml(event.title)}" required placeholder="e.g. Weekly Server Raid / Community Night" style="width:100%; padding:8px 12px; border-radius:6px;">
        </div>
        <div style="grid-column:1 / -1;">
          <label style="font-weight:600; display:block; margin-bottom:4px;">Description</label>
          <textarea class="input" id="evt-desc" rows="3" placeholder="Provide details, rules, or instructions..." style="width:100%; padding:8px 12px; border-radius:6px;">${escapeHtml(event.description || '')}</textarea>
        </div>
        <div style="grid-column:1 / -1;">
          <label style="font-weight:600; display:block; margin-bottom:4px;">Event Type *</label>
          <select class="input" id="evt-type" style="width:100%; padding:8px 12px; border-radius:6px;">
            <option value="standard" ${event.event_type === 'standard' || !event.event_type ? 'selected' : ''}>📅 Standard Guild Event</option>
            <option value="giveaway" ${event.event_type === 'giveaway' ? 'selected' : ''}>🎉 Giveaway (Random Winner)</option>
            <option value="tournament" ${event.event_type === 'tournament' ? 'selected' : ''}>⚔️ Tournament (PvP Matchmaking)</option>
          </select>
        </div>

        <div id="evt-type-options-container" style="grid-column:1 / -1; display:${event.event_type && event.event_type !== 'standard' ? 'block' : 'none'}; background:rgba(231,76,60,0.06); border:1px solid rgba(231,76,60,0.25); border-radius:8px; padding:14px;">
          <div id="evt-giveaway-options" style="display:${event.event_type === 'giveaway' ? 'grid' : 'none'}; grid-template-columns:1fr 1fr; gap:16px;">
            <div>
              <label style="font-weight:600; display:block; margin-bottom:4px;">🎁 Prize / Reward</label>
              <input type="text" class="input" id="evt-giveaway-reward" value="${escapeHtml(event.reward || '')}" placeholder="e.g. 500 Gold / Discord Nitro / Special Title" style="width:100%; padding:8px 12px; border-radius:6px;">
            </div>
            <div>
              <label style="font-weight:600; display:block; margin-bottom:4px;">🏆 Number of Winners</label>
              <input type="number" class="input" id="evt-giveaway-winners" value="${event.winner_count || 1}" min="1" style="width:100%; padding:8px 12px; border-radius:6px;">
            </div>
          </div>
          <div id="evt-tournament-options" style="display:${event.event_type === 'tournament' ? 'grid' : 'none'}; grid-template-columns:1fr 1fr; gap:16px;">
            <div>
              <label style="font-weight:600; display:block; margin-bottom:4px;">🎮 Tournament Format (PvP)</label>
              <select class="input" id="evt-tournament-format" style="width:100%; padding:8px 12px; border-radius:6px;">
                <option value="1v1" ${event.tournament_format === '1v1' || !event.tournament_format ? 'selected' : ''}>1v1 (Duel / Pairs)</option>
                <option value="1v1v1" ${event.tournament_format === '1v1v1' ? 'selected' : ''}>1v1v1 (3-way Free-For-All)</option>
                <option value="3v3" ${event.tournament_format === '3v3' ? 'selected' : ''}>3v3 (Teams of 3)</option>
              </select>
            </div>
            <div>
              <label style="font-weight:600; display:block; margin-bottom:4px;">💥 Player Lives & Elimination Rules</label>
              <select class="input" id="evt-tournament-lives" style="width:100%; padding:8px 12px; border-radius:6px;">
                <option value="1" ${!event.max_lives || event.max_lives === 1 ? 'selected' : ''}>1 Life (Single Elimination — Knockout on 1st Loss)</option>
                <option value="2" ${event.max_lives === 2 ? 'selected' : ''}>2 Lives (Double Elimination — Knockout on 2nd Loss)</option>
                <option value="3" ${event.max_lives === 3 ? 'selected' : ''}>3 Lives (Triple Elimination — Knockout on 3rd Loss)</option>
              </select>
            </div>
            <div>
              <label style="font-weight:600; display:block; margin-bottom:4px;">🏆 Championship Reward</label>
              <input type="text" class="input" id="evt-tournament-reward" value="${escapeHtml(event.reward || '')}" placeholder="e.g. Champion Trophy + 2,000 Gold" style="width:100%; padding:8px 12px; border-radius:6px;">
            </div>
          </div>
        </div>
      </div>

      <!-- ── Template Section ────────────────────────────────────── -->
      <div style="margin:24px 0 0; border:1px solid rgba(88,101,242,0.35); border-radius:10px; overflow:hidden;">

        <!-- Template header / selector -->
        <div style="background:rgba(88,101,242,0.12); padding:14px 18px; display:flex; align-items:center; gap:14px; border-bottom:1px solid rgba(88,101,242,0.25);">
          <span style="font-size:1.15rem;">📐</span>
          <div style="flex:1;">
            <div style="font-weight:700; font-size:1rem;">Event Template</div>
            <div style="font-size:0.8rem; color:var(--text-muted);">Choose a saved template to auto-fill registration roles, or configure manually below.</div>
          </div>
          <select class="input" id="evt-template" style="padding:7px 12px; border-radius:6px; min-width:220px; background:var(--bg-input,#1a1b1e);">
            <option value="">— No Template / Manual Setup —</option>
            ${templateOptionsHtml}
          </select>
        </div>

        <!-- Template body: all other settings -->
        <div style="padding:18px; display:grid; grid-template-columns:1fr 1fr; gap:16px;">

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">
              Start Date &amp; Time * 
              <span style="font-size:0.75rem; color:#5865F2; font-weight:700; margin-left:4px;">(📍 Your Timezone: ${escapeHtml(browserTzStr)})</span>
            </label>
            <input type="datetime-local" class="input" id="evt-start" value="${event.start_time}" required style="width:100%; padding:8px 12px; border-radius:6px;">
            <span style="font-size:0.72rem; color:var(--text-muted); margin-top:3px; display:block;">Select date & time in your local time; it will be converted globally for all Discord users.</span>
          </div>

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">Active Duration (24h Format: HH:MM) *</label>
            <input type="text" class="input" id="evt-duration" value="${defaultDuration}" placeholder="e.g. 02:00 (2h) or 24:00 (24h)" style="width:100%; padding:8px 12px; border-radius:6px;">
            <span style="font-size:0.75rem; color:var(--text-muted); margin-top:2px; display:block;">Active duration in HH:MM (e.g. 01:30 for 1h30m, 02:00 for 2h, 24:00 for 24h)</span>
          </div>

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">Announcement Channel</label>
            <select class="input" id="evt-channel" style="width:100%; padding:8px 12px; border-radius:6px;">
              <option value="">-- Do Not Post to Channel --</option>
              ${channelOptionsHtml}
            </select>
          </div>

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">Auto-Assign Discord Role</label>
            <select class="input" id="evt-role" style="width:100%; padding:8px 12px; border-radius:6px;">
              <option value="">-- No Auto-Role --</option>
              ${roleOptionsHtml}
            </select>
          </div>

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">Max Participants (0 = Unlimited)</label>
            <input type="number" class="input" id="evt-capacity" value="${event.max_participants || 0}" min="0" style="width:100%; padding:8px 12px; border-radius:6px;">
          </div>

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">Banner Image URL</label>
            <input type="url" class="input" id="evt-banner" value="${escapeHtml(event.banner_url || '')}" placeholder="https://..." style="width:100%; padding:8px 12px; border-radius:6px;">
          </div>

          <div style="display:flex; align-items:center; gap:8px;">
            <input type="checkbox" id="evt-waitlist" ${event.allow_waitlist ? 'checked' : ''}>
            <label for="evt-waitlist" style="font-weight:600;">Enable Waitlist when Full</label>
          </div>

          <div style="display:flex; align-items:center; gap:8px;">
            <input type="checkbox" id="evt-approval" ${event.require_approval ? 'checked' : ''}>
            <label for="evt-approval" style="font-weight:600;">Require Host Approval for Signups</label>
          </div>

          <div style="grid-column:1 / -1; display:flex; align-items:center; gap:8px; background:rgba(241,196,15,0.08); padding:10px 14px; border-radius:8px; border:1px solid rgba(241,196,15,0.25);">
            <input type="checkbox" id="evt-ping-everyone" ${event.ping_everyone ? 'checked' : ''} style="width:16px; height:16px;">
            <label for="evt-ping-everyone" style="font-weight:700; color:#f39c12; cursor:pointer;">📢 Mention @everyone when posting/updating event embed in Discord channel</label>
          </div>

          <!-- ── Event Channel Configuration ─────────────────────── -->
          <div id="evt-channel-config-wrapper" style="grid-column:1 / -1; background:rgba(88,101,242,0.06); border:1px solid rgba(88,101,242,0.25); border-radius:8px; padding:14px; margin-top:4px;">
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">
              <input type="checkbox" id="evt-channel-enable" style="width:16px; height:16px;">
              <label for="evt-channel-enable" style="font-weight:700; font-size:0.95rem; cursor:pointer;">🔗 Enable Event Channel (Connect participants in text/voice)</label>
            </div>
            <div id="evt-channel-options" style="display:none; padding-top:4px; border-top:1px solid rgba(88,101,242,0.2);">
              <!-- Text channel row -->
              <div style="margin-top:10px;">
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
                  <input type="checkbox" id="evt-ch-text-enable" style="width:15px; height:15px;">
                  <label for="evt-ch-text-enable" style="font-weight:600; cursor:pointer;">💬 Text Channel</label>
                </div>
                <div id="evt-ch-text-options" style="display:none; margin-left:24px; display:flex; flex-direction:column; gap:8px;">
                  <div style="display:flex; gap:16px;">
                    <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                      <input type="radio" name="evt-ch-text-mode" value="temp" checked> Create Temp Channel
                    </label>
                    <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                      <input type="radio" name="evt-ch-text-mode" value="dedicated"> Use Dedicated Channel
                    </label>
                  </div>
                  <div id="evt-ch-text-dedicated" style="display:none;">
                    <select class="input" id="evt-ch-text-channel" style="width:100%; padding:7px 10px; border-radius:6px;">
                      <option value="">-- Select Text Channel --</option>
                      ${cachedChannelsAndRoles.channels.filter(c => c.type === 0 || c.type === undefined).map(c => `<option value="${c.id}">#${escapeHtml(c.name)}</option>`).join('')}
                    </select>
                  </div>
                </div>
              </div>
              <!-- Voice channel row -->
              <div style="margin-top:12px;">
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
                  <input type="checkbox" id="evt-ch-voice-enable" style="width:15px; height:15px;">
                  <label for="evt-ch-voice-enable" style="font-weight:600; cursor:pointer;">🔊 Voice Channel</label>
                </div>
                <div id="evt-ch-voice-options" style="display:none; margin-left:24px; display:flex; flex-direction:column; gap:8px;">
                  <div style="display:flex; gap:16px;">
                    <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                      <input type="radio" name="evt-ch-voice-mode" value="temp" checked> Create Temp Channel
                    </label>
                    <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
                      <input type="radio" name="evt-ch-voice-mode" value="dedicated"> Use Dedicated Channel
                    </label>
                  </div>
                  <div id="evt-ch-voice-dedicated" style="display:none;">
                    <select class="input" id="evt-ch-voice-channel" style="width:100%; padding:7px 10px; border-radius:6px;">
                      <option value="">-- Select Voice Channel --</option>
                      ${cachedChannelsAndRoles.channels.filter(c => c.type === 2).map(c => `<option value="${c.id}">🔊 ${escapeHtml(c.name)}</option>`).join('')}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- ── Advanced Recurrence / Repeat Section ───────────────── -->
          <div style="grid-column:1 / -1; background:rgba(255,255,255,0.03); border:1px solid rgba(88,101,242,0.25); border-radius:8px; padding:14px; margin-top:4px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <div style="font-weight:700; font-size:0.95rem; display:flex; align-items:center; gap:6px;">
                <span>🔄 Advanced Event Recurrence</span>
                <span style="font-size:0.75rem; color:var(--text-muted); font-weight:normal;">(Optional - Schedule repeating events)</span>
              </div>
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
              <div>
                <label style="font-weight:600; display:block; font-size:0.85rem; margin-bottom:4px;">Repeat Frequency</label>
                <select class="input" id="evt-recurrence-type" style="width:100%; padding:7px 10px; border-radius:6px;">
                  <option value="none" ${event.recurrence_type === 'none' || !event.recurrence_type ? 'selected' : ''}>No Repeat (One-Time Event)</option>
                  <option value="weekly" ${event.recurrence_type === 'weekly' ? 'selected' : ''}>Weekly</option>
                  <option value="biweekly" ${event.recurrence_type === 'biweekly' ? 'selected' : ''}>Bi-weekly (Every 2 weeks)</option>
                  <option value="monthly" ${event.recurrence_type === 'monthly' ? 'selected' : ''}>Monthly</option>
                </select>
              </div>

              <div>
                <label style="font-weight:600; display:block; font-size:0.85rem; margin-bottom:4px;">Duration in Weeks (0 = Every week indefinitely)</label>
                <input type="number" class="input" id="evt-recurrence-weeks" min="0" max="52" value="${event.recurrence_weeks || 0}" style="width:100%; padding:7px 10px; border-radius:6px;">
              </div>

              <div id="recurrence-days-container" style="grid-column:1 / -1; margin-top:6px;">
                <label style="font-weight:600; display:block; font-size:0.88rem; margin-bottom:6px;">Select Event Weekdays (Tick all days this event takes place on)</label>
                <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(130px, 1fr)); gap:8px;">
                  ${[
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
                      <label style="display:flex; align-items:center; gap:8px; background:rgba(255,255,255,0.06); padding:8px 12px; border-radius:8px; border:1px solid var(--border,#333); font-size:0.88rem; font-weight:600; cursor:pointer;">
                        <input type="checkbox" class="evt-rec-day" value="${day.id}" ${isChecked ? 'checked' : ''} style="width:16px; height:16px;">
                        <span>📅 ${day.name}</span>
                      </label>
                    `;
                  }).join('')}
                </div>
              </div>
            </div>
          </div>

          <!-- Role-Based Registration -->
          <div style="grid-column:1 / -1; border-top:1px solid var(--border,#333); padding-top:16px; margin-top:4px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <div>
                <div style="font-size:1rem; font-weight:700;">🎭 Role-Based Registration (Classes)</div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Set role names and click the icon button to pick standard emojis or custom server stickers!</div>
              </div>
              <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-sm btn-secondary" id="btn-add-event-role">➕ Add Role</button>
              </div>
            </div>
            <div id="event-roles-container" style="display:flex; flex-direction:column; gap:8px;"></div>
          </div>

          <!-- Custom Registration Fields -->
          <div style="grid-column:1 / -1; border-top:1px solid var(--border,#333); padding-top:16px; margin-top:4px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <div style="font-size:1rem; font-weight:700;">📋 Custom Registration Fields</div>
              <button type="button" class="btn btn-sm btn-secondary" id="btn-add-field">➕ Add Field</button>
            </div>
            <div id="custom-fields-container" style="display:flex; flex-direction:column; gap:10px;"></div>
          </div>

        </div><!-- /template body -->
      </div><!-- /template section -->

      <div style="display:flex; justify-content:flex-end; gap:12px; margin-top:24px;">
        <button type="button" class="btn btn-secondary" id="editor-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save &amp; Sync Event</button>
      </div>
    </form>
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

  // ── Template selector: when a template is chosen, auto-load its roles ──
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
      const row = el('div');
      row.style.cssText = 'display:grid; grid-template-columns:auto 1fr 1fr auto; gap:10px; align-items:center; background:rgba(255,255,255,0.04); padding:10px 12px; border-radius:8px;';
      
      const iconDisplayHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escapeHtml(r.emoji)}" alt="Sticker" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" />`
        : `<span style="font-size:1.3rem;">${escapeHtml(r.emoji || '🎭')}</span>`;

      row.innerHTML = `
        <button type="button" class="btn btn-secondary btn-open-role-picker" data-idx="${idx}" title="Click to select Emoji or Custom Sticker Icon" style="display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:6px 12px; border-radius:8px; min-width:65px;">
          ${iconDisplayHtml}
          <span style="font-size:0.65rem; opacity:0.7;">▼</span>
        </button>
        <input type="text" class="input role-name" value="${escapeHtml(r.name)}" placeholder="Role name (e.g. Tank, Healer, DPS)" style="padding:6px 10px;">
        <div style="display:flex; align-items:center; gap:6px;">
          <span style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">Max Slots:</span>
          <input type="number" class="input role-slots" value="${r.max_slots || 0}" min="0" placeholder="0=∞" style="padding:6px 8px; width:70px;">
          <span style="font-size:0.75rem; color:var(--text-muted);">0 = unlimited</span>
        </div>
        <button type="button" class="btn btn-sm btn-danger btn-remove-event-role" data-idx="${idx}">🗑️</button>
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
    // Scroll to role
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
      const fieldCard = el('div');
      fieldCard.style.cssText = 'background:rgba(255,255,255,0.05); padding:12px; border-radius:8px; display:grid; grid-template-columns:2fr 1fr 1fr auto; gap:10px; align-items:center;';
      fieldCard.innerHTML = `
        <input type="text" class="input field-label" value="${escapeHtml(f.label || '')}" placeholder="Field Label (e.g. In-Game Class / IGN)" style="padding:6px 10px;">
        <select class="input field-type" style="padding:6px 10px;">
          <option value="text" ${f.field_type === 'text' ? 'selected' : ''}>Short Text</option>
          <option value="textarea" ${f.field_type === 'textarea' ? 'selected' : ''}>Long Text</option>
          <option value="number" ${f.field_type === 'number' ? 'selected' : ''}>Number</option>
          <option value="select" ${f.field_type === 'select' ? 'selected' : ''}>Dropdown Choices</option>
        </select>
        <label style="display:flex; align-items:center; gap:4px; font-size:0.85rem;">
          <input type="checkbox" class="field-required" ${f.required ? 'checked' : ''}> Required
        </label>
        <button type="button" class="btn btn-sm btn-danger btn-remove-field" data-idx="${idx}">🗑️</button>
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

  const closeModal = () => { if (backdrop.isConnected) backdrop.remove(); };
  modal.querySelector('#editor-close-x').addEventListener('click', closeModal);
  modal.querySelector('#editor-cancel').addEventListener('click', closeModal);

  modal.querySelector('#event-editor-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitBtn = modal.querySelector('button[type="submit"]');
    const originalBtnText = submitBtn ? submitBtn.innerHTML : 'Save &amp; Sync Event';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '⏳ Saving &amp; Syncing to Discord...';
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
        custom_fields: fieldsState
      };

      let res;
      if (eventId) {
        res = await api(`/api/guild/${guildId}/events/${eventId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        res = await api(`/api/guild/${guildId}/events`, { method: 'POST', body: JSON.stringify(payload) });
      }

      if (res && res.success) {
        const savedEventId = eventId || res.id;
        // Save event roles separately
        if (savedEventId && eventRolesState.length >= 0) {
          const validRoles = eventRolesState.filter(r => r.name && r.name.trim());
          await api(`/api/guild/${guildId}/events/${savedEventId}/roles`, {
            method: 'PUT',
            body: JSON.stringify({ roles: validRoles })
          });
        }
        toast(eventId ? '✅ Event updated & synced to Discord!' : '✅ Event created & published!');
        closeModal();
        loadEvents(guildId);
      } else {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnText;
        }
        toast('❌ Failed to save event: ' + (res?.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalBtnText;
      }
      toast('❌ Error saving event: ' + err.message, 'error');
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

  const backdrop = el('div');
  backdrop.className = 'modal-backdrop';
  backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.7); z-index:9999; display:flex; align-items:center; justify-content:center; padding:20px;';

  const modal = el('div');
  modal.className = 'card';
  modal.style.cssText = 'max-width:1000px; width:100%; max-height:90vh; overflow-y:auto; background:var(--bg-surface, #1e1f22); color:var(--text-normal, #fff); padding:24px; border-radius:12px;';

  const fieldHeaders = customFields.map(f => `<th>${escapeHtml(f.label)}</th>`).join('');

  let rosterRowsHtml = '';
  if (participants.length === 0) {
    rosterRowsHtml = `<tr><td colspan="${6 + customFields.length}" style="text-align:center; padding:20px; color:var(--text-muted);">No registrations yet.</td></tr>`;
  } else {
    rosterRowsHtml = participants.map(p => {
      const fieldCells = customFields.map(f => `<td>${escapeHtml(responseMap[p.user_id]?.[f.id] || '-')}</td>`).join('');
      const approvalStatus = p.approval_status || 'approved';
      const isCheckedIn = Boolean(p.check_in_time);

      return `
        <tr>
          <td style="font-weight:600;">${escapeHtml(p.username)} <span class="text-secondary text-sm">(${p.user_id})</span></td>
          <td><span class="badge ${p.status === 'accepted' ? 'success' : (p.status === 'waitlist' ? 'warning' : 'secondary')}">${p.status}</span></td>
          <td>${p.role_selected ? `<span class="badge info">${escapeHtml(p.role_selected)}</span>` : '-'}</td>
          <td><span class="badge ${approvalStatus === 'approved' ? 'success' : (approvalStatus === 'pending' ? 'warning' : 'danger')}">${approvalStatus}</span></td>
          <td>${isCheckedIn ? '✅ Checked-in' : '❌ Not checked'}</td>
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
    ? `<a href="/tournament/${eventId}" target="_blank" class="btn btn-sm btn-primary" style="background:#e74c3c; border-color:#e74c3c;">⚔️ View Tournament Page & Brackets ↗</a>`
    : '';

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
      <div>
        <h2 style="font-size:1.3rem; font-weight:700;">👥 Participant Roster: ${escapeHtml(event.title)}</h2>
        <p class="text-secondary text-sm">Total Registrations: ${participants.length}</p>
      </div>
      <div style="display:flex; gap:8px;">
        ${tourneyLinkBtnHtml}
        <a href="/roster/${eventId}" target="_blank" class="btn btn-sm btn-primary">🌐 View Public Roster ↗</a>
        <a href="/api/guild/${guildId}/events/${eventId}/export?format=csv" target="_blank" class="btn btn-sm btn-secondary">📥 Export CSV</a>
        <a href="/api/guild/${guildId}/events/${eventId}/export?format=json" target="_blank" class="btn btn-sm btn-secondary">📄 Export JSON</a>
        <button class="btn btn-sm btn-secondary" id="roster-close">✖</button>
      </div>
    </div>

    <div class="table-responsive">
      <table class="table">
        <thead>
          <tr>
            <th>User</th>
            <th>Status</th>
            <th>Role</th>
            <th>Approval</th>
            <th>Attendance</th>
            ${fieldHeaders}
            <th style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rosterRowsHtml}
        </tbody>
      </table>
    </div>
  `;

  if (event.event_type === 'tournament') {
    const judgesList = await api(`/api/guild/${guildId}/events/${eventId}/judges`) || [];
    const judgesSection = el('div');
    judgesSection.style.cssText = 'margin-top:20px; padding:16px; background:rgba(231,76,60,0.08); border:1px solid rgba(231,76,60,0.3); border-radius:10px;';
    judgesSection.innerHTML = `
      <div style="font-weight:700; font-size:1.05rem; margin-bottom:8px; display:flex; align-items:center; gap:8px;">
        <span>⚖️ Tournament Judges Management</span>
        <span style="font-size:0.8rem; color:var(--text-muted); font-weight:normal;">(Judges can generate matches and declare match winners)</span>
      </div>
      <div style="display:flex; gap:10px; margin-bottom:12px;">
        <input type="text" class="input" id="judge-user-id-input" placeholder="Enter Discord User ID to assign as Judge" style="flex:1; padding:6px 12px; border-radius:6px;">
        <button type="button" class="btn btn-sm btn-primary" id="btn-add-judge-submit">➕ Add Judge</button>
      </div>
      <div id="judges-chips-container" style="display:flex; flex-wrap:wrap; gap:8px;">
        ${judgesList.length > 0 ? judgesList.map(j => `
          <div style="background:rgba(255,255,255,0.08); padding:6px 12px; border-radius:20px; display:inline-flex; align-items:center; gap:8px; font-weight:600; font-size:0.88rem;">
            <span>👤 ID: ${j}</span>
            <button type="button" class="btn-remove-judge" data-uid="${j}" style="background:none; border:none; color:#e74c3c; cursor:pointer; font-weight:bold;">✖</button>
          </div>
        `).join('') : '<span style="color:var(--text-muted); font-size:0.85rem;">No judges assigned yet.</span>'}
      </div>
    `;
    modal.appendChild(judgesSection);

    judgesSection.querySelector('#btn-add-judge-submit').addEventListener('click', async () => {
      const inputVal = judgesSection.querySelector('#judge-user-id-input').value.trim();
      if (!inputVal) return toast('Please enter a valid User ID', 'error');
      const res = await api(`/api/guild/${guildId}/events/${eventId}/judges`, {
        method: 'POST',
        body: JSON.stringify({ userId: inputVal })
      });
      if (res && res.success) {
        toast('✅ Judge assigned successfully!');
        closeModal();
        openRosterModal(guildId, eventId);
      } else {
        toast('❌ Failed to assign judge', 'error');
      }
    });

    judgesSection.querySelectorAll('.btn-remove-judge').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const res = await api(`/api/guild/${guildId}/events/${eventId}/judges/${uid}`, { method: 'DELETE' });
        if (res && res.success) {
          toast('✅ Judge removed!');
          closeModal();
          openRosterModal(guildId, eventId);
        }
      });
    });
  }

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const closeModal = () => document.body.removeChild(backdrop);
  modal.querySelector('#roster-close').addEventListener('click', closeModal);

  modal.querySelectorAll('.btn-approve-user').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api(`/api/guild/${guildId}/events/${eventId}/participants/${btn.dataset.uid}`, {
        method: 'PUT',
        body: JSON.stringify({ approval_status: 'approved', auto_role_id: event.auto_role_id })
      });
      if (res && res.success) {
        toast('Participant approved!');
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
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:var(--text-muted); padding:20px;">No templates yet. Click "New Template" to create one.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    for (const tpl of templates) {
      const tr = el('tr');
      const roleCount = Array.isArray(tpl.roles) ? tpl.roles.length : 0;
      const rolePreview = Array.isArray(tpl.roles) && tpl.roles.length > 0
        ? tpl.roles.slice(0, 4).map(r => `<span style="background:rgba(88,101,242,0.2);border:1px solid rgba(88,101,242,0.4);border-radius:12px;padding:2px 9px;font-size:0.78rem;">${escapeHtml((r.emoji || '') + ' ' + r.name)}</span>`).join(' ') + (tpl.roles.length > 4 ? ` <span style="color:var(--text-muted);font-size:0.8rem;">+${tpl.roles.length - 4} more</span>` : '')
        : '<span style="color:var(--text-muted);font-size:0.85rem;">No roles — click Edit to add</span>';

      tr.innerHTML = `
        <td style="font-weight:600;">${escapeHtml(tpl.name)}</td>
        <td>${rolePreview}</td>
        <td style="color:var(--text-muted); font-size:0.85rem; white-space:nowrap;">${roleCount} role${roleCount !== 1 ? 's' : ''}</td>
        <td style="text-align:right;">
          <div style="display:flex; gap:6px; justify-content:flex-end;">
            <button class="btn btn-sm btn-primary btn-tpl-edit" data-id="${tpl.id}">✏️ Edit</button>
            <button class="btn btn-sm btn-danger btn-tpl-delete" data-id="${tpl.id}" data-name="${escapeHtml(tpl.name)}">🗑️</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    }

    // Bind Edit buttons
    tbody.querySelectorAll('.btn-tpl-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const tpl = templates.find(t => t.id === btn.dataset.id);
        if (tpl) openTemplateEditorModal(guildId, tpl);
      });
    });

    // Bind Delete buttons
    tbody.querySelectorAll('.btn-tpl-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm(`Delete template "${btn.dataset.name}"? This cannot be undone.`)) return;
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
  const backdrop = el('div');
  backdrop.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.75);z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px;';

  const modal = el('div');
  modal.className = 'card';
  modal.style.cssText = 'max-width:680px;width:100%;max-height:88vh;overflow-y:auto;background:var(--bg-surface,#1e1f22);color:var(--text-normal,#fff);padding:24px;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,0.6);';

  modal.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;">
      <div>
        <h2 style="font-size:1.2rem;font-weight:700;margin:0;">✏️ Edit Template</h2>
        <p style="font-size:0.82rem;color:var(--text-muted);margin:3px 0 0;">Define reusable roles that can be applied to any event.</p>
      </div>
      <button class="btn btn-sm btn-secondary" id="tpl-close">✖</button>
    </div>

    <div style="margin-bottom:16px;">
      <label style="font-weight:600;display:block;margin-bottom:5px;">Template Name</label>
      <input type="text" class="input" id="tpl-name" value="${escapeHtml(tpl.name)}" style="width:100%;padding:8px 12px;border-radius:6px;">
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <div>
        <div style="font-weight:700;">🎭 Roles</div>
        <div style="font-size:0.8rem;color:var(--text-muted);">Users will pick one of these when registering for an event that uses this template.</div>
      </div>
      <button type="button" class="btn btn-sm btn-primary" id="tpl-add-role">➕ Add Role</button>
    </div>

    <div id="tpl-roles-container" style="display:flex;flex-direction:column;gap:8px;min-height:40px;"></div>

    <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:22px;">
      <button type="button" class="btn btn-secondary" id="tpl-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="tpl-save">💾 Save Template</button>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  // Deep-clone roles so we don't mutate the original
  let rolesState = (Array.isArray(tpl.roles) ? tpl.roles : []).map(r => ({ ...r }));

  function renderRolesUI() {
    const container = modal.querySelector('#tpl-roles-container');
    container.innerHTML = '';
    if (rolesState.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">No roles yet. Click ➕ Add Role to define who can sign up for events using this template.</p>';
      return;
    }
    rolesState.forEach((r, idx) => {
      const row = el('div');
      row.style.cssText = 'display:grid;grid-template-columns:44px 1fr 110px 70px 36px;gap:8px;align-items:center;background:rgba(255,255,255,0.04);padding:10px 12px;border-radius:8px;';

      const roleIconBtnHtml = r.emoji && (r.emoji.startsWith('http') || r.emoji.startsWith('/uploads') || r.emoji.startsWith('/api/stickers') || r.emoji.startsWith('data:'))
        ? `<img src="${escapeHtml(r.emoji)}" alt="Icon" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" />`
        : `<span style="font-size:1.2rem;">${escapeHtml(r.emoji || '🎭')}</span>`;

      row.innerHTML = `
        <button type="button" class="btn btn-secondary btn-tpl-pick-emoji" title="Pick Role Icon / Custom Sticker" style="padding:4px; width:40px; height:38px; display:flex; align-items:center; justify-content:center;">
          ${roleIconBtnHtml}
        </button>
        <input type="text" class="input r-name" value="${escapeHtml(r.name || '')}" placeholder="Role name (e.g. Tank, Healer, DPS)" style="padding:6px 10px;">
        <div style="display:flex;align-items:center;gap:4px;">
          <input type="number" class="input r-max" value="${r.max || r.max_slots || 0}" min="0" style="padding:6px 6px;width:60px;" title="Max slots (0 = unlimited)">
          <span style="font-size:0.72rem;color:var(--text-muted);white-space:nowrap;">max</span>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <input type="checkbox" class="r-required" id="r-req-${idx}" ${r.required ? 'checked' : ''}>
          <label for="r-req-${idx}" style="font-size:0.8rem;color:var(--text-muted);">Req.</label>
        </div>
        <button type="button" class="btn btn-sm btn-danger r-del">🗑️</button>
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

  const closeModal = () => { if (backdrop.isConnected) backdrop.remove(); };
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
      toast(`Template "${name}" saved with ${validRoles.length} role(s)!`);
      closeModal();
      loadTemplates(guildId);
    }
  });
}


function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function openEmojiAndStickerPicker(currentVal, onSelectCallback) {
  const backdrop = el('div');
  backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:20px;';

  const modal = el('div', 'card');
  modal.style.cssText = 'max-width:540px; width:100%; max-height:85vh; overflow:hidden; display:flex; flex-direction:column; background:var(--bg-surface, #1e1f22); color:var(--text-normal, #fff); padding:20px; border-radius:12px; box-shadow:0 8px 32px rgba(0,0,0,0.6);';

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
      <h3 style="font-size:1.15rem; font-weight:700; margin:0;">🎭 Select Role Icon / Custom Sticker</h3>
      <button class="btn btn-sm btn-secondary" id="picker-close-x">✖</button>
    </div>

    <!-- Tab Navigation Buttons -->
    <div style="display:flex; gap:8px; border-bottom:1px solid var(--border,#333); padding-bottom:10px; margin-bottom:12px;">
      <button class="btn btn-sm btn-primary" id="picker-tab-emojis" style="flex:1;">😀 Standard Emojis</button>
      <button class="btn btn-sm btn-secondary" id="picker-tab-stickers" style="flex:1;">🖼️ Custom Server Stickers</button>
    </div>

    <!-- Tab Content 1: Standard Emojis -->
    <div id="picker-content-emojis" style="display:flex; flex-direction:column; flex:1; overflow:hidden;">
      <input type="text" id="emoji-search-input" class="input" placeholder="🔍 Search emojis (e.g. Tank, Healer, Shield, Sword)..." style="width:100%; padding:8px 12px; margin-bottom:12px; border-radius:6px;">
      <div id="emoji-grid-container" style="flex:1; overflow-y:auto; display:grid; grid-template-columns:repeat(auto-fill, minmax(42px, 1fr)); gap:8px; padding-right:4px;"></div>
    </div>

    <!-- Tab Content 2: Custom Server Stickers -->
    <div id="picker-content-stickers" style="display:none; flex-direction:column; flex:1; overflow:hidden;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; gap:8px;">
        <span style="font-size:0.85rem; color:var(--text-muted);" id="sticker-limit-info">Loading stickers...</span>
        <button class="btn btn-sm btn-success" id="btn-upload-sticker">➕ Upload Sticker</button>
        <input type="file" id="sticker-file-input" accept="image/*" style="display:none;">
      </div>
      <div id="stickers-grid-container" style="flex:1; overflow-y:auto; display:grid; grid-template-columns:repeat(auto-fill, minmax(80px, 1fr)); gap:12px; padding-right:4px;"></div>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const closeModal = () => { if (backdrop.isConnected) backdrop.remove(); };
  modal.querySelector('#picker-close-x').addEventListener('click', closeModal);

  // Curated RPG, Combat, Gaming & Symbol Emoji Categories
  const EMOJI_CATEGORIES = [
    {
      name: '⚔️ RPG & Combat',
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
      name: '🎮 Gaming & Badges',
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
      name: '😃 Symbols & Reactions',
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
        const catHeader = el('div');
        catHeader.style.cssText = 'grid-column:1/-1; font-weight:700; font-size:0.85rem; color:var(--text-muted); margin-top:8px; margin-bottom:2px;';
        catHeader.textContent = cat.name;
        emojiGrid.appendChild(catHeader);

        cat.emojis.forEach(item => {
          const btn = el('button');
          btn.type = 'button';
          btn.style.cssText = 'font-size:1.6rem; font-family:"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Symbol", sans-serif; background:rgba(255,255,255,0.06); border:1px solid var(--border,#333); border-radius:8px; width:44px; height:44px; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; transform:translateZ(0); will-change:transform; user-select:none; line-height:1;';
          btn.textContent = item.emoji;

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
        emojiGrid.innerHTML = `<div style="grid-column:1/-1; text-align:center; color:var(--text-muted); padding:20px;">No emojis found for "${escapeHtml(query)}"</div>`;
        return;
      }
      list.forEach(item => {
        const btn = el('button');
        btn.type = 'button';
        btn.style.cssText = 'font-size:1.6rem; font-family:"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Symbol", sans-serif; background:rgba(255,255,255,0.06); border:1px solid var(--border,#333); border-radius:8px; width:44px; height:44px; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; transform:translateZ(0); will-change:transform; user-select:none; line-height:1;';
        btn.textContent = item.emoji;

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

  // Tab Switching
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

  // Load & Upload Stickers
  async function loadStickersUI() {
    const stickersGrid = modal.querySelector('#stickers-grid-container');
    const infoText = modal.querySelector('#sticker-limit-info');
    stickersGrid.innerHTML = '<div style="grid-column:1/-1; text-align:center; color:var(--text-muted); padding:20px;">Loading custom stickers...</div>';

    const stickers = await api('/api/stickers') || [];
    const currentGuildStickers = stickers.filter(s => s.guild_id === State.currentGuildId);
    
    infoText.textContent = `Server Stickers: ${currentGuildStickers.length}/10 uploaded`;

    stickersGrid.innerHTML = '';
    if (stickers.length === 0) {
      stickersGrid.innerHTML = `
        <div style="grid-column:1/-1; text-align:center; color:var(--text-muted); padding:20px;">
          <div style="font-size:2rem; margin-bottom:6px;">🖼️</div>
          <div>No custom stickers uploaded yet.</div>
          <div style="font-size:0.75rem; margin-top:4px;">Server Owners / Admins can upload up to 10 custom sticker icons per server!</div>
        </div>
      `;
      return;
    }

    stickers.forEach(st => {
      const isOwner = State.user?.role === 'owner';
      const isUploader = String(st.uploaded_by) === String(State.user?.userId);
      const canDelete = isOwner || isUploader;

      const card = el('div');
      card.style.cssText = 'background:rgba(255,255,255,0.06); border:1px solid var(--border,#333); border-radius:8px; padding:8px; text-align:center; cursor:pointer; position:relative; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px;';
      card.innerHTML = `
        <img src="${escapeHtml(st.image_url)}" alt="${escapeHtml(st.name)}" style="width:40px; height:40px; object-fit:cover; border-radius:6px;" />
        <span style="font-size:0.72rem; color:var(--text-normal,#ddd); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:70px;">${escapeHtml(st.name)}</span>
        ${canDelete ? `<button class="btn-del-sticker" data-id="${st.id}" title="Delete Sticker" style="position:absolute; top:2px; right:2px; background:rgba(231,76,60,0.8); color:#fff; border:none; border-radius:50%; width:18px; height:18px; font-size:0.65rem; cursor:pointer; display:flex; align-items:center; justify-content:center;">✖</button>` : ''}
      `;

      card.addEventListener('click', (e) => {
        if (e.target.classList.contains('btn-del-sticker')) return;
        onSelectCallback(st.image_url);
        closeModal();
      });

      const delBtn = card.querySelector('.btn-del-sticker');
      if (delBtn) {
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm(`Delete sticker "${st.name}"?`)) return;
          const res = await api(`/api/stickers/${st.id}`, { method: 'DELETE' });
          if (res && res.success) {
            toast('Sticker deleted.');
            loadStickersUI();
          } else {
            toast(res?.error || 'Failed to delete sticker.', 'error');
          }
        });
      }

      stickersGrid.appendChild(card);
    });
  }

  // Handle Sticker File Upload
  const btnUpload = modal.querySelector('#btn-upload-sticker');
  const fileInput = modal.querySelector('#sticker-file-input');

  btnUpload.addEventListener('click', () => {
    fileInput.click();
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);
    formData.append('guild_id', State.currentGuildId || 'global');
    formData.append('name', file.name.replace(/\.[^/.]+$/, ''));

    toast('Uploading sticker...');
    try {
      // Auth is the httpOnly jwt_token cookie — sent automatically on same-origin
      // fetch. (An older build sent a stale localStorage 'Bearer null' header
      // that shadowed the cookie and made every upload 401.)
      const res = await fetch('/api/stickers/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast('Sticker uploaded successfully!');
        loadStickersUI();
      } else {
        toast(data.error || 'Upload failed', 'error');
      }
    } catch (e) {
      toast('Failed to upload sticker', 'error');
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

  // Populate initial values if event.channel_config exists
  let cfg = null;
  if (event && event.channel_config) {
    try {
      cfg = typeof event.channel_config === 'string' ? JSON.parse(event.channel_config) : event.channel_config;
    } catch (_) {}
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

