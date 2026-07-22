import { $, el, api, State, toast, showPromptDialog, initIcons } from '../core.js';
import { navigate } from '../app.js';

export async function renderGuildEvents() {
  const container = $('page-content');
  container.innerHTML = '';
  
  if (!State.currentGuildId) { navigate('guild-select'); return; }
  const guildId = State.currentGuildId;

  var header = el('div', 'card');
  header.className = 'card';
  header.innerHTML = '<div class="items-center justify-between"><div><div class="section-title">Events & Templates</div><p class="text-secondary text-sm">Manage server events, signups, and custom templates.</p></div><div class="flex gap-8"><button class="btn btn-primary" id="btn-create-event"><i data-lucide="plus"></i> Create Event</button><button class="btn btn-secondary" id="btn-create-template"><i data-lucide="layout"></i> New Template</button></div></div>';
  container.appendChild(header);

  var grid = el('div', 'flex-col gap-8');
  
  // Events Section
  const eventsCard = el('div', 'card');
  eventsCard.style.gridColumn = '1 / -1';
  eventsCard.innerHTML = `
    <h3>Upcoming Events</h3>
    <div class="table-responsive" style="margin-top: 15px;">
      <table class="table" id="events-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Date & Time</th>
            <th>Channel</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="5">Loading events...</td></tr>
        </tbody>
      </table>
    </div>
  `;
  grid.appendChild(eventsCard);

  // Templates Section
  const templatesCard = el('div', 'card');
  templatesCard.style.gridColumn = '1 / -1';
  templatesCard.innerHTML = `
    <h3>Event Templates</h3>
    <div class="table-responsive" style="margin-top: 15px;">
      <table class="table" id="templates-table">
        <thead>
          <tr>
            <th>Template Name</th>
            <th>Roles Configured</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="3">Loading templates...</td></tr>
        </tbody>
      </table>
    </div>
  `;
  grid.appendChild(templatesCard);
  
  container.appendChild(grid);
  
  initIcons();

  // Load Data
  await loadEvents(guildId);
  await loadTemplates(guildId);

  // Bind Buttons
  $('btn-create-event').addEventListener('click', async () => {
    const title = await showPromptDialog("Enter Event Title:");
    if (!title) return;
    const res = await api(`/api/guild/${guildId}/events`, {
      method: 'POST',
      body: JSON.stringify({ title })
    });
    if (res && res.success) {
      toast('Event created!');
      loadEvents(guildId);
    }
  });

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
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: var(--text-muted);">No events found.</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  for (const ev of events) {
    const tr = el('tr');
    tr.innerHTML = `
      <td style="font-weight: 500;">${ev.title}</td>
      <td>${new Date(ev.timestamp).toLocaleString()}</td>
      <td>${ev.channel_id ? `<span class="badge" style="background:rgba(88,101,242,0.2); color:#5865F2;">#${ev.channel_id}</span>` : 'N/A'}</td>
      <td><span class="badge ${ev.status === 'published' ? 'success' : 'warning'}">${ev.status}</span></td>
      <td>
        <button class="btn btn-sm btn-secondary" onclick="alert('Manage Event ID: ${ev.id}')">Manage</button>
      </td>
    `;
    tbody.appendChild(tr);
  }
}

async function loadTemplates(guildId) {
  const tbody = document.querySelector('#templates-table tbody');
  if (!tbody) return;
  
  const templates = await api(`/api/guild/${guildId}/event-templates`);
  if (!templates || templates.length === 0) {
    tbody.innerHTML = '<tr><td colspan="3" style="text-align:center; color: var(--text-muted);">No custom templates found.</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  for (const tpl of templates) {
    const tr = el('tr');
    const roleCount = Array.isArray(tpl.roles) ? tpl.roles.length : 0;
    tr.innerHTML = `
      <td style="font-weight: 500;">${tpl.name}</td>
      <td>${roleCount} roles</td>
      <td>
        <button class="btn btn-sm btn-secondary" onclick="alert('Edit Template ID: ${tpl.id}')">Edit</button>
      </td>
    `;
    tbody.appendChild(tr);
  }
}
