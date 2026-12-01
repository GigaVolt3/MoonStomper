export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render untrusted release-note Markdown as safe HTML.
 *
 * Escapes the whole string first, then applies a deliberately small subset
 * of Markdown (headings, bold, italic, inline code, unordered lists). No
 * links, raw HTML, or attribute interpolation is supported.
 */
export function releaseNotesHtml(value) {
  const lines = escapeHtml(value).split(/\r?\n/);
  let html = '';
  let inList = false;

  const inline = (text) => text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) { html += '</ul>'; inList = false; }
      html += '<br>';
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<div style="font-weight:700;margin:0.65rem 0 0.25rem;">${inline(heading[2])}</div>`;
      continue;
    }

    const item = trimmed.match(/^[-*]\s+(.+)$/);
    if (item) {
      if (!inList) { html += '<ul style="margin:0.25rem 0 0.5rem 1.25rem;padding:0;">'; inList = true; }
      html += `<li>${inline(item[1])}</li>`;
      continue;
    }

    if (inList) { html += '</ul>'; inList = false; }
    html += inline(line) + '<br>';
  }

  if (inList) html += '</ul>';
  return html;
}

function badge(text, type = 'gray') {
  return `<span class="badge badge-${type}">${escapeHtml(text)}</span>`;
}







export function guildHeaderHtml({ icon, name, memberCountLabel, approvalStatus, modules = [] }) {
  const safeName = escapeHtml(name);
  const avatar = icon
    ? `<img src="${escapeHtml(icon)}" class="profile-avatar" alt="${safeName}" style="border-radius:12px" data-error="guild.avatar.fallback" /><div class="profile-avatar" style="border-radius:12px;display:none;align-items:center;justify-content:center;font-size:2rem;background:var(--bg-overlay)">🏰</div>`
    : `<div class="profile-avatar" style="border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:2rem;background:var(--bg-overlay)">🏰</div>`;
  const moduleBadges = modules.map((key) => badge(key, 'blue')).join('');
  return `
    <div class="profile-header mb-2">
      ${avatar}
      <div>
        <div class="profile-name">${safeName}</div>
        <div class="profile-username">${escapeHtml(memberCountLabel)} members</div>
        <div class="profile-badges">
          ${badge(approvalStatus, approvalStatus === 'approved' ? 'green' : 'yellow')}
          ${moduleBadges}
        </div>
      </div>
    </div>
  `;
}








export function eventRowHtml(ev, opts) {
  const {
    startTimeStr = '',
    channelName = '',
    capStr = '',
    waitlistStr = '',
    statusBadgeHtml = '',
    isPaused = false,
  } = opts || {};
  const id = escapeHtml(ev.id);

  const togglePauseBtnHtml = isPaused
    ? `<button class="btn btn-sm btn-success btn-pause-event" data-id="${id}" title="Resume event signups">▶️ Resume</button>`
    : `<button class="btn btn-sm btn-warning btn-pause-event" data-id="${id}" title="Pause event signups">⏸️ Pause</button>`;

  const typeBadgeHtml = ev.event_type === 'tournament'
    ? ' <span class="badge badge-danger">⚔️ Tournament</span>'
    : (ev.event_type === 'giveaway' ? ' <span class="badge badge-warning">🎉 Giveaway</span>' : '');

  const tourneyMatchBtnHtml = ev.event_type === 'tournament'
    ? `<a href="/tournament/${id}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-danger" title="View Live Match Progress & Brackets">⚔️ Matches & Brackets ↗</a>`
    : '';

  return `
      <td data-label="Event" style="font-weight: 600;">${escapeHtml(ev.title)}${typeBadgeHtml}</td>
      <td data-label="Start Time">${startTimeStr}</td>
      <td data-label="Signups"><span class="badge badge-info">${capStr}</span>${waitlistStr}</td>
      <td data-label="Channel">${ev.channel_id ? `<span class="badge badge-brand">#${escapeHtml(channelName)}</span>` : '<span class="text-muted">Not posted</span>'}</td>
      <td data-label="Status">${statusBadgeHtml}</td>
      <td data-label="Actions" style="text-align:right;">
        <div class="flex gap-2 justify-end items-center">
          ${tourneyMatchBtnHtml}
          <button class="btn btn-sm btn-secondary btn-edit-event" data-id="${id}" title="Edit">⚙️ Edit</button>
          <a href="/roster/${id}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary" title="Roster">👥 Roster ↗</a>
          <button class="btn btn-sm btn-secondary btn-roster-event" data-id="${id}" title="Manage Approvals & Attendance Check-ins">🛠️ Admin Roster</button>
          ${togglePauseBtnHtml}
          <button class="btn btn-sm btn-danger btn-delete-event" data-id="${id}" title="Delete">🗑️</button>
        </div>
      </td>
  `;
}


export function wikiNavItemHtml(page) {
  return '<span class="nav-item-text">' + escapeHtml(page.title)
    + (page.status === 'draft' ? ' <span style="font-size:0.7em;opacity:0.7;">(Draft)</span>' : '')
    + '</span><span class="nav-item-indicator"></span>';
}


export function uploadedFileRowHtml(expectedName) {
  return '<span style="color:var(--green);">\u2713 ' + escapeHtml(expectedName) + ' uploaded</span>';
}
