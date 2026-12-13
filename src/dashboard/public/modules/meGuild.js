import { State, $, escHtml, api, initIcons, toast, setLoading, openOverlay } from '../core.js';
import { navigate } from '../app.js';

// M2: Me > My guild and rewards. Current guild, weekly points, roster and
// rewards links, plus discovery and join requests with IGN + note.
// Reuses the existing APIs only:
//   GET  /api/guild-rewards/my-guilds
//   GET  /api/guilds/:id/activity/my-status
//   GET  /api/servers/discover
//   POST /api/servers/:id/join-request        { reason }
//   POST /api/guilds/:id/activity/membership/request

function initials(name) {
  const clean = String(name || '').trim();
  return clean ? clean.slice(0, 2).toUpperCase() : '?';
}

function statusChip(status) {
  const map = {
    member: ['chip-success', 'Member'],
    approved: ['chip-success', 'Approved'],
    pending: ['chip-warning', 'Pending'],
  };
  const [cls, label] = map[status] || ['chip-info', 'Open'];
  return `<span class="chip ${cls}">${label}</span>`;
}

function policyChip(policy) {
  if (policy === 'disable_joining') return '<span class="chip chip-danger">Closed</span>';
  if (policy === 'allow_automatically') return '<span class="chip chip-info">Open</span>';
  return '<span class="chip chip-warning">Request</span>';
}

function stepList(status) {
  const requested = ['pending', 'approved'].includes(status) || status === 'member';
  const approved = ['approved', 'member'].includes(status);
  const member = status === 'member';
  return `<ol class="me-steps" aria-label="Membership progress">
    <li class="${requested ? 'done' : ''}"><span class="n">${requested ? '&#10003;' : '1'}</span>Requested</li>
    <li class="${approved ? 'done' : ''}"><span class="n">${approved ? '&#10003;' : '2'}</span>Approved</li>
    <li class="${member ? 'cur' : ''}" ${member ? 'aria-current="step"' : ''}><span class="n">3</span>Member</li>
  </ol>`;
}

function findGuildSheet(server, ign, onSent) {
  const noteField = `
    <div class="me-field">
      <label for="mg-ign">Your in-game name (IGN)</label>
      <input id="mg-ign" class="input" maxlength="30" value="${escHtml(ign || '')}" />
      <span class="me-help">Use the exact name from your weekly screenshot.</span>
    </div>
    <div class="me-field">
      <label for="mg-note">Note for the admin (optional)</label>
      <input id="mg-note" class="input" maxlength="200" placeholder="Healer main, active weekends" />
    </div>`;
  openOverlay({
    title: `Join ${server.name || 'this server'}`,
    bodyHtml: `
      <p class="me-muted me-xs">You stay in your current guild until an admin approves this request.</p>
      ${noteField}
    `,
    confirmLabel: 'Send join request',
    cancelLabel: 'Not yet',
    initialFocus: '#mg-ign',
    onConfirm: async () => {
      const ignValue = String($('mg-ign')?.value || '').trim();
      if (!ignValue) {
        toast('Set your in-game name first.', 'warning');
        return false;
      }
      const note = String($('mg-note')?.value || '').trim();
      const reason = `IGN: ${ignValue}${note ? ` - ${note}` : ''}`;
      const res = await api(`/api/servers/${encodeURIComponent(server.id)}/join-request`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      if (res && (res.success || res.request || res.status)) {
        toast('Request sent. We will notify you when an admin decides.', 'success');
        onSent?.();
        return true;
      }
      toast(res?.error || 'Could not send the join request.', 'error');
      return false;
    },
  });
}

function requestMembership(guild, onDone) {
  const button = document.activeElement;
  if (button) button.disabled = true;
  api(`/api/guilds/${encodeURIComponent(guild.id)}/activity/membership/request`, {
    method: 'POST',
    body: JSON.stringify({}),
  }).then((res) => {
    if (res?.membership) {
      toast(res.membership.status === 'pending'
        ? 'Request sent. A server admin needs to accept you.'
        : 'Guild membership updated.', 'success');
      onDone?.();
    } else {
      toast(res?.error || 'Could not send the guild request.', 'error');
      if (button) button.disabled = false;
    }
  });
}

export async function renderMeGuild() {
  setLoading();
  const [profileRes, guildsRes, discoverRes] = await Promise.allSettled([
    api('/api/user/profile'),
    api('/api/guild-rewards/my-guilds'),
    api('/api/servers/discover'),
  ]);

  const pc = $('page-content');
  if (!pc) return;

  if (guildsRes.status === 'rejected' || !guildsRes.value) {
    pc.innerHTML = `
      <div class="me-page">
        <div class="page-head"><h1>My guild and rewards</h1><p>Your current guild, points and join requests.</p></div>
        <div class="me-card" role="alert"><h2>Could not load your guilds</h2><p class="me-muted">The server did not answer. Your membership has not changed.</p><button type="button" class="btn btn-primary" id="mg-retry">Try again</button></div>
      </div>`;
    $('mg-retry')?.addEventListener('click', () => renderMeGuild());
    return;
  }

  const guildData = guildsRes.value || {};
  const myGuilds = Array.isArray(guildData.guilds) ? guildData.guilds : [];
  const approved = myGuilds.filter((g) => g && g.approved);
  const mainGuild = approved.find((g) => String(g.id) === String(guildData.resolvedMainGuildId)) || approved[0] || null;
  const joinable = myGuilds.filter((g) => g && g.joined && !g.approved);
  const profile = profileRes.status === 'fulfilled' ? (profileRes.value?.profile || {}) : {};

  let myStatus = null;
  if (mainGuild) {
    myStatus = await api(`/api/guilds/${encodeURIComponent(mainGuild.id)}/activity/my-status`).catch(() => null);
  }
  const weekly = myStatus?.weekly || null;
  const points = weekly?.weekly_activity_table ?? weekly?.last_week_activity ?? null;
  const rank = weekly?.activity_rank ?? null;

  const servers = discoverRes.status === 'fulfilled' && discoverRes.value && Array.isArray(discoverRes.value.servers)
    ? discoverRes.value.servers.filter((s) => s.botPresent)
    : [];
  const discoverFailed = discoverRes.status === 'rejected' || !discoverRes.value;

  const currentCard = mainGuild
    ? `<section class="me-card">
        <div class="me-hero">
          <span class="me-avatar" aria-hidden="true">${escHtml(initials(mainGuild.name))}</span>
          <div class="me-hero-main">
            <h2>${escHtml(mainGuild.name || 'Guild')}</h2>
            <div class="me-muted">Current guild${mainGuild.leader ? ' &middot; You lead this guild' : ' &middot; Role Member'}</div>
          </div>
          ${statusChip(mainGuild.membershipStatus === 'approved' ? 'member' : mainGuild.membershipStatus)}
        </div>
        ${stepList(mainGuild.membershipStatus === 'approved' ? 'member' : 'pending')}
        <div class="me-list">
          <div class="me-row"><span class="me-row-main"><span class="me-row-title">This week${points != null ? ` &middot; ${escHtml(String(points))} points` : ''}</span><span class="me-row-desc">${rank != null ? `Rank ${escHtml(String(rank))} in ${escHtml(mainGuild.name || 'your guild')}` : 'Weekly activity appears after the week locks.'}</span></span></div>
          <div class="me-row"><span class="me-row-main"><span class="me-row-title">Membership</span><span class="me-row-desc">${mainGuild.joined ? 'Joined the server' : 'Approved for rewards'}</span></span></div>
        </div>
        <div class="me-actions">
          <button type="button" class="btn btn-secondary" id="mg-rewards">View my rewards</button>
          <a class="btn btn-ghost" href="/guild/${encodeURIComponent(mainGuild.id)}">Open roster</a>
        </div>
      </section>`
    : `<section class="me-card">
        <h2>No guild yet</h2>
        <p class="me-muted">You can browse guilds and read the Wiki. Rewards, guild events and guild chat unlock after an admin approves your first join request.</p>
        <div class="me-actions"><a class="btn btn-secondary" href="/guild-public">Browse public guilds</a><button type="button" class="btn btn-ghost" id="mg-focus-find">Find a server</button></div>
      </section>`;

  const joinableRows = joinable.map((g) => {
    const status = g.membershipStatus === 'pending' ? 'pending' : 'approved';
    return `<div class="me-row">
      <span class="me-row-main"><span class="me-row-title">${escHtml(g.name || g.id)}</span><span class="me-row-desc">${g.membershipStatus === 'pending' ? 'Waiting for a server admin to review your request.' : g.membershipStatus === 'rejected' ? 'Your last request was declined. You can ask again.' : 'Ask the server admin to accept you for guild rewards.'}</span></span>
      ${statusChip(status)}
      <button type="button" class="btn ${g.membershipStatus === 'pending' ? 'btn-secondary' : 'btn-primary'} btn-sm" data-mg-request="${escHtml(g.id)}" ${g.membershipStatus === 'pending' ? 'disabled' : ''}>${g.membershipStatus === 'pending' ? 'Waiting' : 'Request to join'}</button>
    </div>`;
  }).join('');

  pc.innerHTML = `
    <div class="me-page">
      <button type="button" class="btn btn-ghost btn-sm me-back" id="mg-back"><i data-lucide="chevron-left"></i> Back to Me</button>
      <div class="page-head"><h1>My guild and rewards</h1><p>Your current guild, points and rewards for this week.</p></div>

      <div class="me-grid">
        <div class="me-page">
          ${currentCard}
          ${joinableRows ? `<section class="me-card"><h2>Your guild requests</h2><div class="me-list">${joinableRows}</div></section>` : ''}
          <details class="me-card me-details">
            <summary>What if I am not in a guild yet?</summary>
            <p class="me-muted me-xs">You can still browse guilds and read the Wiki. Rewards, guild events and guild chat unlock after an admin approves your first join request, usually within a day.</p>
          </details>
        </div>

        <section class="me-card" id="mg-find">
          <h2>Find a server</h2>
          <p class="me-muted me-xs">Search by guild name, then send your in-game name and a short note. An admin approves new members.</p>
          <div class="me-field">
            <label for="mg-search">Guild name</label>
            <input id="mg-search" class="input" type="search" placeholder="Search guilds" autocomplete="off" />
            <span class="me-help">Not sure? Ask your guild leader for the exact name.</span>
          </div>
          <div class="me-list" id="mg-server-list">
            ${discoverFailed ? '<p class="me-muted me-xs">Could not load the public server list. Try again shortly.</p>' : ''}
            ${servers.map((s) => {
              const policy = s.joiningPolicy?.policy || 'request_to_join';
              const status = s.userStatus || 'none';
              const isMember = s.hasJoined || status === 'member';
              const pending = status === 'pending';
              const action = isMember
                ? `<a class="btn btn-secondary btn-sm" href="${s.id ? `/guild/${encodeURIComponent(s.id)}` : '/guild-public'}">Open</a>`
                : pending
                  ? '<button type="button" class="btn btn-secondary btn-sm" disabled>Waiting</button>'
                  : policy === 'disable_joining'
                    ? '<span class="chip chip-danger">Closed</span>'
                    : `<button type="button" class="btn btn-primary btn-sm" data-mg-join="${escHtml(s.id)}" data-mg-name="${escHtml(s.name || '')}">${policy === 'allow_automatically' ? 'Join' : 'Request'}</button>`;
              return `<div class="me-row" data-mg-server-row data-name="${escHtml(String(s.name || '').toLowerCase())}">
                <span class="me-row-main"><span class="me-row-title">${escHtml(s.name || 'Guild')}</span><span class="me-row-desc">${Number(s.memberCount || 0)} members${isMember ? ' &middot; You are a member' : ''}</span></span>
                ${isMember ? statusChip('member') : pending ? statusChip('pending') : status === 'approved' ? statusChip('approved') : policyChip(policy)}
                ${action}
              </div>`;
            }).join('')}
            ${!discoverFailed && !servers.length ? '<p class="me-muted me-xs">No public guilds yet. Ask a guild leader for an invite, or check back later.</p>' : ''}
          </div>
        </section>
      </div>
    </div>`;

  initIcons?.(pc);

  $('mg-back')?.addEventListener('click', () => navigate('me'));
  $('mg-rewards')?.addEventListener('click', () => navigate('guild-rewards'));
  $('mg-focus-find')?.addEventListener('click', () => $('mg-search')?.focus());

  pc.querySelectorAll('[data-mg-request]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const guildId = btn.getAttribute('data-mg-request');
      const guild = joinable.find((g) => String(g.id) === guildId);
      if (guild) requestMembership(guild, () => renderMeGuild());
    });
  });

  pc.querySelectorAll('[data-mg-join]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const server = servers.find((s) => String(s.id) === btn.getAttribute('data-mg-join'));
      if (!server) return;
      findGuildSheet(server, profile.game_username || '', () => renderMeGuild());
    });
  });

  $('mg-search')?.addEventListener('input', (event) => {
    const query = String(event.target.value || '').trim().toLowerCase();
    pc.querySelectorAll('[data-mg-server-row]').forEach((row) => {
      const name = row.getAttribute('data-name') || '';
      row.hidden = Boolean(query) && !name.includes(query);
    });
  });
}
