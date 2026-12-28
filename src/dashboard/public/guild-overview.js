import { weekText, weekRangeText } from './js/reward-week.js';

const root = document.getElementById('guild-overview-root');
const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function guildIdFromPath() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  return parts[0] === 'guild' || parts[0] === 'guild-overview' ? parts[1] || '' : '';
}

function pointsOf(m) {
  return m?.last_week_activity ?? m?.weekly_activity_table ?? null;
}

function stateHtml(title, text, spinner = false, actionHtml = '') {
  return `<div class="go-state">${spinner ? '<div class="go-spinner"></div>' : ''}<h2>${esc(title)}</h2><p>${esc(text)}</p>${actionHtml}</div>`;
}

const RETRY_ACTION = '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px;"><button type="button" class="go-back" data-go-retry>Retry</button><a class="go-back" href="/home">Home</a></div>';
let currentWeek = '';

function field(label, value) {
  if (value === null || value === undefined || value === '') return '';
  return `<div class="go-field"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
}

function cardHtml(member, guildName) {
  if (!member) return '<div class="go-card"><div class="go-personal"><div class="go-empty">Select a member.</div></div></div>';
  const c = member.card || {};
  const ign = member.ign || 'Unknown';
  const initial = (ign.trim().charAt(0) || '?').toUpperCase();
  return `<div class="go-card">
    <div class="go-card-head">
      <div class="go-card-name">${esc(ign)}</div>
      <div class="go-card-sub">
        ${member.position ? `<span class="go-badge">${esc(member.position)}</span>` : ''}
        <span>${esc(c.guild_name || guildName || '')}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:12px;">
        <span class="go-avatar">${esc(initial)}</span>
        <span class="go-card-level">${esc(c.avatar_level ?? member.level ?? '—')}</span>
      </div>
    </div>
    <div class="go-personal">
      <div class="go-personal-title">Personal Info</div>
      ${field('Region', c.region)}
      ${field('Language', c.language)}
      ${field('Days Joined', c.days_joined_days != null ? `${c.days_joined_days}d` : c.days_joined_raw)}
      ${field('Weekly Activity', c.weekly_activity_current ?? pointsOf(member))}
      ${field('Weekly Treasure Tokens', c.weekly_treasure_tokens)}
      ${field('Total Treasure Tokens', c.total_treasure_tokens)}
      ${field('Position', member.position)}
      ${field('Weekly Clears', c.weekly_clears ?? member.hero_realm_clears)}
      ${field('Last Week’s Clears', c.last_week_clears)}
      ${field('Skyward Bond', c.skyward_bond)}
      ${field('Highest Floor', c.highest_floor)}
      ${field('Guild (in-game)', c.guild_name)}
    </div>
  </div>`;
}

function weekPickerHtml(data) {
  const weeks = Array.isArray(data.available_weeks) ? [...data.available_weeks] : [];
  for (const w of [data.week_key, data.current_week]) if (w && !weeks.includes(w)) weeks.push(w);
  weeks.sort((a, b) => b.localeCompare(a));
  if (weeks.length < 2) return `· ${esc(weekText(data.week_key, data.current_week))}`;
  return `· <label class="go-week">Week
      <select id="go-week" aria-label="Choose week">
        ${weeks.map((w) => `<option value="${esc(w)}"${w === data.week_key ? ' selected' : ''}>${esc(weekText(w, data.current_week))}</option>`).join('')}
      </select>
    </label>`;
}

function bindWeekPicker() {
  document.getElementById('go-week')?.addEventListener('change', (event) => showWeek(event.target.value || ''));
}

function showWeek(week) {
  const url = new URL(window.location.href);
  if (week) url.searchParams.set('week', week); else url.searchParams.delete('week');
  window.history.replaceState(null, '', url);
  load(week);
}

function syncManageLink(data) {
  const canManage = data?.canManage === true;
  const manageLink = document.getElementById('go-manage');
  const homeLink = document.getElementById('go-home');
  if (manageLink) manageLink.hidden = !canManage;
  if (homeLink) homeLink.hidden = canManage;
}

function render(data) {
  syncManageLink(data);
  const members = data.members || [];
  const footer = data.footer || {};
  const stats = data.stats || {};
  const guildName = data.guild_name || 'Guild';
  if (!members.length) {
    const older = data.latest_week && data.latest_week !== data.week_key ? data.latest_week : null;
    root.innerHTML = `<div style="margin-bottom:10px;color:var(--ds-text-muted);font-size:14px;">${esc(guildName)} ${weekPickerHtml(data)}</div>`
      + (older
        ? stateHtml('No screenshots for this week yet', 'The roster fills up as members upload their guild screenshot.', false,
          `<div style="margin-top:12px;"><button class="go-back" type="button" id="go-older">Show ${esc(weekRangeText(older))}</button></div>`)
        : stateHtml('No guild roster for this week', 'A leader has to accept a member screenshot before the roster appears.', false, RETRY_ACTION));
    bindWeekPicker();
    document.getElementById('go-older')?.addEventListener('click', () => showWeek(older));
    wireRetry();
    return;
  }

  let selected = members.find((m) => m.is_selected) || members[0];
  let filter = '';

  const statsHtml = `<div class="go-stats">
    <div class="go-stat"><b>${esc(stats.total_seen ?? members.length)}</b><span>Members seen</span></div>
    <div class="go-stat"><b>${esc(stats.registered ?? '—')}</b><span>Registered</span></div>
    <div class="go-stat"><b>${esc(stats.avg_level ?? '—')}</b><span>Avg level</span></div>
    <div class="go-stat"><b>${esc(stats.total_clears ?? '—')}</b><span>Total clears</span></div>
  </div>`;

  root.innerHTML = `
    <div class="go-subheader">
      <b class="go-subheader-name">${esc(guildName)}</b>
      ${weekPickerHtml(data)}
      · ${esc(data.counts?.screenshots ?? 0)} screenshot(s) read
      <label class="go-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>
        <input id="go-search" type="search" aria-label="Search member by name" placeholder="Search member by name" autocomplete="off" />
      </label>
    </div>
    <div class="go-layout">
      <div class="go-main">
        ${statsHtml}
        <div class="go-table-wrap">
          <div class="go-table-head">
            <div>Member Name</div><div>Positions</div><div>Level</div>
            <div>Weekly Activity</div><div>Weekly Hero’s Realm Clears</div>
          </div>
          <div class="go-table-body" id="go-body"></div>
          <div class="go-footer">
            <span>Members ${esc(footer.members_current ?? '—')}/${esc(footer.members_total ?? '—')}</span>
            <span>Apprentice ${esc(footer.apprentice_current ?? '—')}/${esc(footer.apprentice_total ?? '—')}</span>
          </div>
        </div>
      </div>
      <aside id="go-card">${cardHtml(selected, guildName)}</aside>
    </div>`;

  const body = document.getElementById('go-body');
  const card = document.getElementById('go-card');

  const paint = () => {
    const q = filter.trim().toLowerCase();
    const list = q ? members.filter((m) => String(m.ign || '').toLowerCase().includes(q)) : members;
    if (!selected || !list.includes(selected)) selected = list[0] || null;
    body.innerHTML = list.length ? list.map((m) => {
      const pts = pointsOf(m);
      const initial = (String(m.ign || '?').trim().charAt(0) || '?').toUpperCase();
      return `<div class="go-row${m === selected ? ' sel' : ''}" data-idx="${members.indexOf(m)}">
        <div class="go-name"><span class="go-avatar">${esc(initial)}</span><span class="go-ign">${esc(m.ign || 'Unknown')}</span>${m.verified ? '<span class="go-check" title="Verified MoonStomper player" aria-label="Verified">✓</span>' : ''}</div>
        <div>${m.position ? `<span class="go-badge">${esc(m.position)}</span>` : ''}</div>
        <div class="go-num">${esc(m.level ?? '—')}</div>
        <div class="go-num">${pts != null ? esc(Number(pts).toLocaleString()) : '—'}</div>
        <div class="go-num">${esc(m.hero_realm_clears ?? '—')}</div>
      </div>`;
    }).join('') : '<div class="go-empty"><b>No member matches that name.</b>Try a shorter search.</div>';
    body.querySelectorAll('.go-row').forEach((row) => {
      row.addEventListener('click', () => {
        selected = members[Number(row.dataset.idx)] || null;
        paint();
        card.innerHTML = cardHtml(selected, guildName);
      });
    });
  };

  document.getElementById('go-search')?.addEventListener('input', (event) => {
    filter = event.target.value || '';
    paint();
    card.innerHTML = cardHtml(selected, guildName);
  });
  bindWeekPicker();
  paint();
  card.innerHTML = cardHtml(selected, guildName);
}

function wireRetry() {
  document.querySelectorAll('[data-go-retry]').forEach((btn) => {
    btn.addEventListener('click', () => load(currentWeek));
  });
}

let loadSeq = 0;
async function load(week = new URLSearchParams(window.location.search).get('week') || '') {
  currentWeek = week;
  const seq = ++loadSeq;
  const guildId = guildIdFromPath();
  if (!guildId) {
    root.innerHTML = stateHtml('Guild not found', 'Open a guild from the MoonStomper dashboard.', false, '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px;"><a class="go-back" href="/home">Home</a><a class="go-back" href="/guild-public">Browse guilds</a></div>');
    return;
  }
  root.innerHTML = stateHtml('Loading guild overview…', week ? 'Reading that week\'s member snapshot.' : 'Reading the latest member snapshot.', true);
  try {
    const query = /^\d{4}-W\d{2}$/.test(week) ? `?week=${encodeURIComponent(week)}` : '';
    const res = await fetch(`/api/public/guilds/${encodeURIComponent(guildId)}/roster${query}`, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => null);
    if (seq !== loadSeq || !root.isConnected) return;
    if (!res.ok) {
      root.innerHTML = stateHtml('Guild not available', data?.error || 'This guild is not public.', false, RETRY_ACTION);
      wireRetry();
      return;
    }
    render(data);
  } catch {
    if (seq !== loadSeq || !root.isConnected) return;
    root.innerHTML = stateHtml('Could not load guild', 'Check your connection and try again.', false, RETRY_ACTION);
    wireRetry();
  }
}

document.getElementById('go-manage')?.addEventListener('click', (event) => {
  let sameSiteManage = false;
  try {
    const ref = document.referrer ? new URL(document.referrer) : null;
    sameSiteManage = Boolean(ref) && ref.origin === window.location.origin && /\/manage/.test(ref.pathname);
  } catch {}
  if (sameSiteManage && window.history.length > 1) {
    event.preventDefault();
    window.history.back();
  }
});

// Back goes to the page the visitor came from; opened directly (shared link),
// it falls back to the MoonStomper home page.
document.getElementById('go-back')?.addEventListener('click', (event) => {
  let sameSite = false;
  try { sameSite = Boolean(document.referrer) && new URL(document.referrer).origin === window.location.origin; } catch {}
  if (sameSite && window.history.length > 1) {
    event.preventDefault();
    window.history.back();
  }
});

load();
