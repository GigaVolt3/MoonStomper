import { $, el, api, State, toast, showPromptDialog, initIcons } from '../core.js';
import { navigate } from '../app.js';

let cachedChannelsAndRoles = { channels: [], roles: [] };

export async function renderGuildEvents() {
  const container = $('page-content');
  container.innerHTML = '';
  
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  const guildId = State.currentGuildId;

  // Header Card
  const header = el('div', 'card');
  header.innerHTML = `
    <div class="items-center justify-between" style="display:flex; justify-content:space-between; align-items:center;">
      <div>
        <div class="section-title" style="font-size:1.4rem; font-weight:700;">📅 Advanced Event System</div>
        <p class="text-secondary text-sm" style="margin-top:4px;">Manage custom server events, registration fields, participant rosters, waitlists, and exports.</p>
      </div>
      <div class="flex gap-8" style="display:flex; gap:8px;">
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
    <h3>Upcoming & Active Events</h3>
    <div class="table-responsive" style="margin-top: 15px;">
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

  // Role Library Card
  const roleLibCard = el('div', 'card');
  roleLibCard.id = 'role-library-card';
  roleLibCard.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
      <div>
        <h3 style="margin:0;">🎭 Role Library</h3>
        <p class="text-secondary text-sm" style="margin-top:4px;">Define reusable registration roles (e.g. Tank, Healer, DPS). Attach these to events for role-based signups.</p>
      </div>
      <button class="btn btn-sm btn-primary" id="btn-add-guild-role">➕ Add Role</button>
    </div>
    <div id="role-library-list" style="display:flex; flex-wrap:wrap; gap:8px; min-height:40px;">
      <span style="color:var(--text-muted); font-size:0.9rem;">Loading...</span>
    </div>
  `;
  grid.appendChild(roleLibCard);
  
  container.appendChild(grid);
  initIcons();

  // Load Channels & Roles Cache for Selectors
  cachedChannelsAndRoles = await api(`/api/guild/${guildId}/channels-and-roles`) || { channels: [], roles: [] };

  // Load Main Data
  await loadEvents(guildId);
  await loadTemplates(guildId);
  await loadRoleLibrary(guildId);

  // Bind Header Action Buttons
  $('btn-create-event').addEventListener('click', () => openEventEditorModal(guildId, null));

  $('btn-create-template').addEventListener('click', async () => {
    const name = await showPromptDialog("Enter Template Name:");
    if (!name) return;
    const res = await api(`/api/guild/${guildId}/event-templates`, {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    if (res && res.success) {
      toast('Template created!');
      loadTemplates(guildId);
    }
  });
}

async function loadEvents(guildId) {
  const tbody = document.querySelector('#events-table tbody');
  if (!tbody) return;
  
  const events = await api(`/api/guild/${guildId}/events`);
  if (!events || events.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color: var(--text-muted); padding:20px;">No events found. Click "Create Event" to build one!</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  for (const ev of events) {
    const tr = el('tr');
    const startTimeStr = ev.start_time || ev.timestamp ? new Date(ev.start_time || ev.timestamp).toLocaleString() : 'TBD';
    const capStr = ev.max_participants > 0 ? `${ev.participant_count}/${ev.max_participants}` : `${ev.participant_count} (Unlimited)`;
    const waitlistStr = ev.waitlist_count > 0 ? ` <span class="badge warning" style="margin-left:4px;">Waitlist: ${ev.waitlist_count}</span>` : '';
    const channelName = cachedChannelsAndRoles.channels.find(c => c.id === ev.channel_id)?.name || ev.channel_id;

    tr.innerHTML = `
      <td style="font-weight: 600;">${escapeHtml(ev.title)}</td>
      <td>${startTimeStr}</td>
      <td><span class="badge info">${capStr}</span>${waitlistStr}</td>
      <td>${ev.channel_id ? `<span class="badge" style="background:rgba(88,101,242,0.2); color:#5865F2;">#${escapeHtml(channelName)}</span>` : '<span style="color:var(--text-muted);">Not posted</span>'}</td>
      <td><span class="badge ${ev.status === 'published' ? 'success' : 'secondary'}">${ev.status}</span></td>
      <td style="text-align:right;">
        <div style="display:flex; gap:6px; justify-content:flex-end;">
          <button class="btn btn-sm btn-secondary btn-edit-event" data-id="${ev.id}">⚙️ Edit</button>
          <button class="btn btn-sm btn-primary btn-roster-event" data-id="${ev.id}">👥 Roster</button>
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

  tbody.querySelectorAll('.btn-delete-event').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (confirm("Are you sure you want to delete this event? This action cannot be undone.")) {
        const res = await api(`/api/guild/${guildId}/events/${btn.dataset.id}`, { method: 'DELETE' });
        if (res && res.success) {
          toast('Event deleted');
          loadEvents(guildId);
        }
      }
    });
  });
}

async function openEventEditorModal(guildId, eventId) {
  let event = {
    title: '', description: '', channel_id: '', banner_url: '', embed_color: '#5865F2',
    start_time: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
    end_time: '', max_participants: 0, allow_waitlist: true, require_approval: false,
    auto_role_id: '', auto_channel_type: 'none', custom_fields: []
  };

  if (eventId) {
    const details = await api(`/api/guild/${guildId}/events/${eventId}`);
    if (details && details.event) {
      event = {
        ...details.event,
        start_time: details.event.start_time || details.event.timestamp ? new Date(details.event.start_time || details.event.timestamp).toISOString().slice(0, 16) : '',
        end_time: details.event.end_time ? new Date(details.event.end_time).toISOString().slice(0, 16) : '',
        custom_fields: details.customFields || [],
        event_roles: details.eventRoles || []
      };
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
  const templateOptionsHtml = guildTemplates.map(t => `<option value="${t.id}">${escapeHtml(t.name)} (${Array.isArray(t.roles) ? t.roles.length : 0} roles)</option>`).join('');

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
            <label style="font-weight:600; display:block; margin-bottom:4px;">Start Date &amp; Time *</label>
            <input type="datetime-local" class="input" id="evt-start" value="${event.start_time}" required style="width:100%; padding:8px 12px; border-radius:6px;">
          </div>

          <div>
            <label style="font-weight:600; display:block; margin-bottom:4px;">End Date &amp; Time</label>
            <input type="datetime-local" class="input" id="evt-end" value="${event.end_time}" style="width:100%; padding:8px 12px; border-radius:6px;">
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

          <!-- Role-Based Registration -->
          <div style="grid-column:1 / -1; border-top:1px solid var(--border,#333); padding-top:16px; margin-top:4px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <div>
                <div style="font-size:1rem; font-weight:700;">🎭 Role-Based Registration</div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Roles users pick when registering. Replaces Register button with a select menu on Discord.</div>
              </div>
              <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-sm btn-secondary" id="btn-pick-guild-role">📋 Library</button>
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

  // Load guild library roles for the picker
  const guildLibRoles = await api(`/api/guild/${guildId}/event-guild-roles`) || [];

  // ── Template selector: when a template is chosen, auto-load its roles ──
  modal.querySelector('#evt-template').addEventListener('change', (e) => {
    const tplId = e.target.value;
    if (!tplId) return;
    const tpl = guildTemplates.find(t => t.id === tplId);
    if (!tpl || !Array.isArray(tpl.roles) || tpl.roles.length === 0) return;
    // Merge template roles into eventRolesState (don't wipe existing manual ones)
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
      row.style.cssText = 'display:grid; grid-template-columns:auto 1fr 1fr auto auto; gap:8px; align-items:center; background:rgba(255,255,255,0.04); padding:10px 12px; border-radius:8px;';
      row.innerHTML = `
        <span style="font-size:1.3rem; cursor:pointer; width:36px; text-align:center;" class="role-emoji-display" title="Click to set emoji">${r.emoji || '🎭'}</span>
        <input type="text" class="input role-name" value="${escapeHtml(r.name)}" placeholder="Role name (e.g. Tank, Healer, DPS)" style="padding:6px 10px;">
        <div style="display:flex; align-items:center; gap:6px;">
          <span style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">Max Slots:</span>
          <input type="number" class="input role-slots" value="${r.max_slots || 0}" min="0" placeholder="0=∞" style="padding:6px 8px; width:70px;">
          <span style="font-size:0.75rem; color:var(--text-muted);">0 = unlimited</span>
        </div>
        <input type="text" class="input role-emoji-input" value="${r.emoji || ''}" placeholder="Emoji" style="padding:6px 8px; width:70px;">
        <button type="button" class="btn btn-sm btn-danger btn-remove-event-role" data-idx="${idx}">🗑️</button>
      `;
      row.querySelector('.role-name').addEventListener('input', e => { eventRolesState[idx].name = e.target.value; });
      row.querySelector('.role-slots').addEventListener('input', e => { eventRolesState[idx].max_slots = parseInt(e.target.value, 10) || 0; });
      row.querySelector('.role-emoji-input').addEventListener('input', e => {
        eventRolesState[idx].emoji = e.target.value.trim();
        row.querySelector('.role-emoji-display').textContent = e.target.value.trim() || '🎭';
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

  modal.querySelector('#btn-pick-guild-role').addEventListener('click', () => {
    if (guildLibRoles.length === 0) {
      toast('No roles in your Role Library yet. Add some using the Role Library section below the events table.', 'info');
      return;
    }
    // Show a quick picker
    const picker = el('div');
    picker.style.cssText = 'background:var(--bg-card,#2b2d31); border:1px solid var(--border,#333); border-radius:8px; padding:12px; position:absolute; z-index:10001; display:flex; flex-wrap:wrap; gap:8px; max-width:400px; box-shadow:0 4px 20px rgba(0,0,0,0.5);';
    guildLibRoles.forEach(gr => {
      const chip = el('button');
      chip.type = 'button';
      chip.style.cssText = 'background:rgba(88,101,242,0.2); border:1px solid #5865F2; border-radius:20px; padding:4px 14px; color:#fff; cursor:pointer; font-size:0.9rem;';
      chip.textContent = `${gr.emoji || '🎭'} ${gr.name}`;
      chip.onclick = () => {
        // Only add if not already present
        if (!eventRolesState.some(r => r.name === gr.name)) {
          eventRolesState.push({ name: gr.name, emoji: gr.emoji || '', max_slots: 0, guild_role_id: gr.id });
          renderEventRolesUI();
        }
        picker.remove();
      };
      picker.appendChild(chip);
    });
    const closePickerBtn = el('button');
    closePickerBtn.type = 'button';
    closePickerBtn.textContent = '✖ Close';
    closePickerBtn.style.cssText = 'width:100%; margin-top:4px; padding:4px; background:transparent; border:none; color:var(--text-muted); cursor:pointer;';
    closePickerBtn.onclick = () => picker.remove();
    picker.appendChild(closePickerBtn);
    modal.querySelector('#btn-pick-guild-role').after(picker);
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

    const payload = {
      title: modal.querySelector('#evt-title').value.trim(),
      description: modal.querySelector('#evt-desc').value.trim(),
      start_time: modal.querySelector('#evt-start').value,
      end_time: modal.querySelector('#evt-end').value || null,
      channel_id: modal.querySelector('#evt-channel').value,
      auto_role_id: modal.querySelector('#evt-role').value,
      max_participants: parseInt(modal.querySelector('#evt-capacity').value, 10) || 0,
      banner_url: modal.querySelector('#evt-banner').value.trim() || null,
      allow_waitlist: modal.querySelector('#evt-waitlist').checked,
      require_approval: modal.querySelector('#evt-approval').checked,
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
      toast(eventId ? 'Event updated & synced to Discord!' : 'Event created & published!');
      closeModal();
      loadEvents(guildId);
    }
  });
}

async function openRosterModal(guildId, eventId) {
  const details = await api(`/api/guild/${guildId}/events/${eventId}`);
  if (!details || !details.event) return toast('Failed to load roster', 'error');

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

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
      <div>
        <h2 style="font-size:1.3rem; font-weight:700;">👥 Participant Roster: ${escapeHtml(event.title)}</h2>
        <p class="text-secondary text-sm">Total Registrations: ${participants.length}</p>
      </div>
      <div style="display:flex; gap:8px;">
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

async function loadRoleLibrary(guildId) {
  const list = document.querySelector('#role-library-list');
  const addBtn = document.querySelector('#btn-add-guild-role');
  if (!list) return;

  const roles = await api(`/api/guild/${guildId}/event-guild-roles`) || [];

  function renderRoles(rolesArr) {
    list.innerHTML = '';
    if (rolesArr.length === 0) {
      list.innerHTML = '<span style="color:var(--text-muted); font-size:0.9rem;">No roles yet. Click ➕ Add Role to create your first reusable registration role.</span>';
      return;
    }
    rolesArr.forEach(role => {
      const chip = el('div');
      chip.style.cssText = 'display:inline-flex; align-items:center; gap:8px; background:rgba(88,101,242,0.15); border:1px solid rgba(88,101,242,0.4); border-radius:20px; padding:6px 14px; font-size:0.9rem;';
      chip.innerHTML = `
        <span style="font-size:1.2rem;">${role.emoji || '🎭'}</span>
        <strong>${escapeHtml(role.name)}</strong>
        <button class="btn-del-role" data-id="${role.id}" style="background:none; border:none; cursor:pointer; color:var(--text-muted); padding:0; font-size:1rem; line-height:1;" title="Remove from library">✖</button>
      `;
      chip.querySelector('.btn-del-role').addEventListener('click', async () => {
        if (!confirm(`Remove "${role.name}" from the role library?`)) return;
        const res = await api(`/api/guild/${guildId}/event-guild-roles/${role.id}`, { method: 'DELETE' });
        if (res && res.success) {
          toast(`Removed "${role.name}" from library`);
          loadRoleLibrary(guildId);
        }
      });
      list.appendChild(chip);
    });
  }

  renderRoles(roles);

  if (addBtn) {
    addBtn.onclick = async () => {
      const name = await showPromptDialog('Role Name (e.g. Tank, Healer, DPS):');
      if (!name || !name.trim()) return;
      const emoji = await showPromptDialog('Emoji for this role (optional, e.g. 🛡️ or leave blank):');
      const res = await api(`/api/guild/${guildId}/event-guild-roles`, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), emoji: emoji?.trim() || null })
      });
      if (res && res.success) {
        toast(`Added "${name}" to Role Library!`);
        loadRoleLibrary(guildId);
      }
    };
  }
}

function loadTemplates(guildId) {
  const tbody = document.querySelector('#templates-table tbody');
  if (!tbody) return;

  api(`/api/guild/${guildId}/event-templates`).then(templates => {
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
  });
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
      row.innerHTML = `
        <input type="text" class="input r-emoji" value="${escapeHtml(r.emoji || '')}" placeholder="🎭" style="padding:6px 4px;text-align:center;font-size:1.1rem;">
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
      row.querySelector('.r-emoji').addEventListener('input', e => { rolesState[idx].emoji = e.target.value.trim(); });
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
