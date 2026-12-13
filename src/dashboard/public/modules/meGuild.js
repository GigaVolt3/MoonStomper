import { State, $, escHtml, api, initIcons, toast, setLoading, openOverlay } from '../core.js';
import { navigate } from '../app.js';
import { evaluateLocalCriteria, criteriaText } from './guildRewards.js';

// M2: Me > My guild and rewards. Current guild, weekly points, roster and
// rewards links, plus discovery and join requests with IGN + note.
// Reuses the existing APIs only:
//   GET  /api/guild-rewards/my-guilds
//   GET  /api/guilds/:id/activity/my-status
//   GET  /api/servers/discover
//   POST /api/servers/:id/join-request        { reason }
//   POST /api/guilds/:id/activity/membership/request
//   POST /api/guild-rewards/main-guild        { guildId }   (change guild)
//   GET  /api/guilds/:id/rewards/campaigns, /campaigns/:cid
//   POST /api/guilds/:id/rewards/claims, /claims/:claimId/withdraw (tick / untick)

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


const WITHDRAWABLE = ['applied', 'not_eligible', 'waitlisted', 'reserved', 'pending_confirmation'];
const HANDED_OUT = ['distributed', 'received'];

function claimNote(claim) {
  switch (claim.status) {
    case 'applied': return 'On your list. Checked when the week closes.';
    case 'not_eligible': return 'On your list. Not qualified yet, a newer screenshot can change that.';
    case 'waitlisted': return `Waitlist #${claim.waitlist_position ?? ''}. We tell you if a slot opens.`;
    case 'reserved': return `Reserved${claim.slot_number ? `, slot #${claim.slot_number}` : ''}.`;
    case 'pending_confirmation': return 'Slot offered. Confirm it on the Weekly rewards page.';
    case 'distributed': return 'Handed out. Confirm you received it on the Weekly rewards page.';
    case 'received': return 'Received.';
    default: return String(claim.status || '');
  }
}

async function loadGuildRewards(guildId) {
  const id = encodeURIComponent(guildId);
  const lists = await Promise.all(['open', 'distributing'].map((status) =>
    api(`/api/guilds/${id}/rewards/campaigns?status=${status}`).catch(() => null)));
  const campaigns = lists.flatMap((l) => l?.campaigns || [])
    .filter((c) => !(c.closes_at && Number(c.closes_at) < Date.now()));
  const details = await Promise.all(campaigns.map((c) =>
    api(`/api/guilds/${id}/rewards/campaigns/${encodeURIComponent(c.id)}`).catch(() => null)));
  return {
    failed: lists.every((l) => !l),
    campaigns: campaigns.map((campaign, i) => ({ campaign, items: details[i]?.items || [], failed: !details[i] })),
  };
}

function rewardsCardHtml(rewards, claims, weekly) {
  if (rewards.failed) {
    return '<section class="me-card"><h2>Rewards this week</h2><p class="me-muted">Could not load the rewards. Try again shortly.</p></section>';
  }
  if (!rewards.campaigns.length) {
    return '<section class="me-card"><h2>Rewards this week</h2><p class="me-muted">No rewards are open right now. Check back after the week locks.</p></section>';
  }
  const blocks = rewards.campaigns.map(({ campaign, items, failed }) => {
    if (failed) return `<div class="me-muted me-xs">Could not load ${escHtml(campaign.title || 'this campaign')}.</div>`;
    const rows = items.map(({ item, counts }) => {
      const claim = claims.find((c) => c.reward_item_id === item.id) || null;
      const handedOut = claim && HANDED_OUT.includes(claim.status);
      const ticked = Boolean(claim) && !['released', 'expired', 'disqualified'].includes(claim.status);
      const filled = (counts?.reserved || 0) + (counts?.pending_confirmation || 0) + (counts?.distributed || 0) + (counts?.received || 0);
      const left = Math.max(0, Number(item.quantity) - filled);
      const qualifies = weekly ? evaluateLocalCriteria(item.criteria, weekly) : null;
      const qualifyChip = qualifies === null ? '' : qualifies
        ? '<span class="chip chip-success">You qualify</span>'
        : '<span class="chip chip-warning">Not qualified yet</span>';
      const note = ticked ? claimNote(claim) : (left > 0 ? `${left} of ${item.quantity} left` : 'All taken, you can still join the waitlist');
      return `<label class="me-row mg-reward">
        <input type="checkbox" class="mg-pick" data-item="${escHtml(item.id)}" data-campaign="${escHtml(campaign.id)}" data-claim="${escHtml(claim?.id || '')}" data-ticked="${ticked ? '1' : '0'}" ${ticked ? 'checked' : ''} ${handedOut || (ticked && !WITHDRAWABLE.includes(claim.status)) ? 'disabled' : ''} />
        <span class="me-row-main"><span class="me-row-title">${escHtml(item.name)}</span><span class="me-row-desc">${escHtml(criteriaText(item.criteria))}${criteriaText(item.criteria) ? ' &middot; ' : ''}${escHtml(note)}</span></span>
        ${qualifyChip}
      </label>`;
    }).join('') || '<p class="me-muted me-xs">No rewards in this campaign yet.</p>';
    return `<div class="mg-campaign" data-campaign="${escHtml(campaign.id)}" data-multi="${campaign.allow_multiple_rewards ? '1' : '0'}">
      <h3 class="me-xs">${escHtml(campaign.title || 'Rewards')} <span class="me-muted">${escHtml(campaign.week_key || '')}</span></h3>
      <div class="me-list">${rows}</div>
    </div>`;
  }).join('');
  return `<section class="me-card" id="mg-rewards-card">
    <h2>Rewards this week</h2>
    <p class="me-muted me-xs">Tick the rewards you want. Leave a reward unticked and you will not get it, even if you qualify. You can change your mind until it is handed out.</p>
    ${blocks}
    <div class="me-actions"><button type="button" class="btn btn-primary" id="mg-save-rewards" disabled>Save my choices</button></div>
  </section>`;
}

function changeGuildSheet({ approved, mainGuild, joinable, onPick, onRequest, onFind }) {
  const overlay = document.createElement('div');
  overlay.className = 'mg-sheet-backdrop';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(var(--rgb-black), .72);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:18px;';
  const card = document.createElement('div');
  card.className = 'me-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Change guild');
  card.style.cssText = 'max-width:520px;width:100%;margin-top:8vh;';
  const others = approved.filter((g) => !mainGuild || String(g.id) !== String(mainGuild.id));
  const switchRows = others.map((g) => `<div class="me-row"><span class="me-row-main"><span class="me-row-title">${escHtml(g.name || g.id)}</span><span class="me-row-desc">You are accepted here</span></span><button type="button" class="btn btn-primary btn-sm" data-sheet-pick="${escHtml(g.id)}">Use this guild</button></div>`).join('');
  const requestRows = joinable.map((g) => {
    const pending = g.membershipStatus === 'pending';
    return `<div class="me-row"><span class="me-row-main"><span class="me-row-title">${escHtml(g.name || g.id)}</span><span class="me-row-desc">${pending ? 'Waiting for a server admin to review your request.' : g.membershipStatus === 'rejected' ? 'Your last request was declined. You can ask again.' : 'Not accepted yet. Ask the admin to accept you.'}</span></span><button type="button" class="btn ${pending ? 'btn-secondary' : 'btn-primary'} btn-sm" data-sheet-request="${escHtml(g.id)}" ${pending ? 'disabled' : ''}>${pending ? 'Waiting' : 'Request to join'}</button></div>`;
  }).join('');
  card.innerHTML = `
    <div class="me-hero"><div class="me-hero-main"><h2>Change guild</h2><div class="me-muted me-xs">Pick the guild you play in. Rewards and your roster follow it.</div></div><button type="button" class="btn btn-ghost btn-sm" data-sheet-close>Close</button></div>
    ${switchRows ? `<h3 class="me-xs">Your guilds</h3><div class="me-list">${switchRows}</div>` : ''}
    ${requestRows ? `<h3 class="me-xs">Request to join</h3><div class="me-list">${requestRows}</div>` : ''}
    ${!switchRows && !requestRows ? '<p class="me-muted me-xs">No other guilds yet.</p>' : ''}
    <div class="me-actions"><button type="button" class="btn btn-secondary" data-sheet-find>Find another server</button></div>`;
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  card.querySelector('[data-sheet-close]')?.addEventListener('click', close);
  card.querySelectorAll('[data-sheet-pick]').forEach((b) => b.addEventListener('click', () => { close(); onPick(b.getAttribute('data-sheet-pick')); }));
  card.querySelectorAll('[data-sheet-request]').forEach((b) => b.addEventListener('click', () => { close(); onRequest(b.getAttribute('data-sheet-request')); }));
  card.querySelector('[data-sheet-find]')?.addEventListener('click', () => { close(); onFind(); });
}

async function saveRewardChoices(pc, guildId, claims) {
  const id = encodeURIComponent(guildId);
  const picks = [...pc.querySelectorAll('.mg-pick:not([disabled])')];
  const toWithdraw = picks.filter((b) => b.dataset.ticked === '1' && !b.checked && b.dataset.claim);
  const toClaim = picks.filter((b) => b.dataset.ticked !== '1' && b.checked);
  let removed = 0;
  let added = 0;
  // Withdraw first so a one-reward campaign can swap to another reward.
  for (const b of toWithdraw) {
    const res = await api(`/api/guilds/${id}/rewards/claims/${encodeURIComponent(b.dataset.claim)}/withdraw`, { method: 'POST', body: JSON.stringify({}) });
    if (res?.claim) removed++; else { toast(res?.error || 'Could not remove a reward.', 'error'); break; }
  }
  for (const b of toClaim) {
    const res = await api(`/api/guilds/${id}/rewards/claims`, { method: 'POST', body: JSON.stringify({ campaignId: b.dataset.campaign, itemId: b.dataset.item }) });
    if (res?.claim) added++; else { toast(res?.error || 'Could not add a reward.', 'error'); break; }
  }
  if (added || removed) toast('Your reward choices are saved.', 'success');
  return added + removed;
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
        <div class="page-head"><h1>My guild and rewards</h1><p>Your current guild, points and rewards.</p></div>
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
  let rewards = { failed: false, campaigns: [] };
  if (mainGuild) {
    [myStatus, rewards] = await Promise.all([
      api(`/api/guilds/${encodeURIComponent(mainGuild.id)}/activity/my-status`).catch(() => null),
      loadGuildRewards(mainGuild.id),
    ]);
  }
  const weekly = myStatus?.weekly || null;
  const claims = Array.isArray(myStatus?.claims) ? myStatus.claims : [];
  const points = weekly?.weekly_activity_table ?? weekly?.last_week_activity ?? null;
  const rank = weekly?.activity_rank ?? null;
  const pendingRequest = joinable.find((g) => g.membershipStatus === 'pending') || null;

  const servers = discoverRes.status === 'fulfilled' && discoverRes.value && Array.isArray(discoverRes.value.servers)
    ? discoverRes.value.servers.filter((s) => s.botPresent)
    : [];
  const discoverFailed = discoverRes.status === 'rejected' || !discoverRes.value;

  const requestNote = pendingRequest
    ? `<div class="me-muted me-xs">Request pending: ${escHtml(pendingRequest.name || pendingRequest.id)}</div>`
    : '';
  const currentCard = mainGuild
    ? `<section class="me-card">
        <div class="me-hero">
          <span class="me-avatar" aria-hidden="true">${escHtml(initials(mainGuild.name))}</span>
          <div class="me-hero-main">
            <h2>${escHtml(mainGuild.name || 'Guild')}</h2>
            <div class="me-muted">${mainGuild.leader ? 'You lead this guild' : 'Member'}${points != null ? ` &middot; ${escHtml(String(points))} points this week` : ''}${rank != null ? ` &middot; Rank ${escHtml(String(rank))}` : ''}</div>
            ${requestNote}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="mg-edit-guild">Edit guild</button>
        </div>
        <div class="me-actions">
          <button type="button" class="btn btn-secondary" id="mg-rewards">Upload screenshot</button>
          <a class="btn btn-ghost" href="/guild/${encodeURIComponent(mainGuild.id)}">Roster</a>
        </div>
      </section>`
    : `<section class="me-card">
        <h2>No guild yet</h2>
        <p class="me-muted">You can browse guilds and read the Wiki. Rewards, guild events and guild chat unlock after an admin accepts your first join request.</p>
        ${requestNote}
        <div class="me-actions"><button type="button" class="btn btn-primary" id="mg-edit-guild">Choose a guild</button><a class="btn btn-ghost" href="/guild-public">Browse public guilds</a></div>
      </section>`;

  pc.innerHTML = `
    <div class="me-page">
      <button type="button" class="btn btn-ghost btn-sm me-back" id="mg-back"><i data-lucide="chevron-left"></i> Back to Me</button>
      <div class="page-head"><h1>My guild and rewards</h1><p>Your guild, points and the rewards you want this week.</p></div>

      <div class="me-grid">
        <div class="me-page">
          ${currentCard}
          ${mainGuild ? rewardsCardHtml(rewards, claims, weekly) : ''}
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

  const focusFind = () => { $('mg-find')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); $('mg-search')?.focus(); };
  $('mg-back')?.addEventListener('click', () => navigate('me'));
  $('mg-rewards')?.addEventListener('click', () => navigate('guild-rewards'));
  $('mg-edit-guild')?.addEventListener('click', () => changeGuildSheet({
    approved,
    mainGuild,
    joinable,
    onPick: async (guildId) => {
      const res = await api('/api/guild-rewards/main-guild', { method: 'POST', body: JSON.stringify({ guildId }) });
      if (res?.error) { toast(res.error, 'error'); return; }
      State.currentGuildId = String(guildId);
      try { localStorage.setItem('moonstomper_guild', String(guildId)); localStorage.setItem('gr_guild_id', String(guildId)); } catch { /* storage blocked */ }
      toast('Guild changed.', 'success');
      renderMeGuild();
    },
    onRequest: (guildId) => {
      const guild = joinable.find((g) => String(g.id) === String(guildId));
      if (guild) requestMembership(guild, () => renderMeGuild());
    },
    onFind: focusFind,
  }));

  // Reward ticks: one reward per campaign unless it allows several.
  pc.querySelectorAll('.mg-campaign').forEach((wrap) => {
    const multi = wrap.getAttribute('data-multi') === '1';
    const boxes = [...wrap.querySelectorAll('.mg-pick')];
    boxes.forEach((box) => box.addEventListener('change', () => {
      if (box.checked && !multi) boxes.forEach((o) => { if (o !== box && !o.disabled) o.checked = false; });
      const save = $('mg-save-rewards');
      if (save) save.disabled = !pc.querySelector('.mg-pick:not([disabled])') || ![...pc.querySelectorAll('.mg-pick:not([disabled])')].some((b) => (b.dataset.ticked === '1') !== b.checked);
    }));
  });
  $('mg-save-rewards')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    await saveRewardChoices(pc, mainGuild.id, claims);
    renderMeGuild();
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
