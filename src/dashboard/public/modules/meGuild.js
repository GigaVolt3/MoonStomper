import { State, $, escHtml, api, initIcons, toast, setLoading, openOverlay } from '../core.js';
import { navigate } from '../app.js';
import { pageHeader } from '../js/ui-kit.js';
import { evaluateLocalCriteria, criteriaText } from './guildRewards.js';
import { sortSoonestFirst, campaignTimeMs } from './dateSort.js';
import { weekRangeText, rowForWeek, earlierRow, pointsOfRow, roundInfo } from '../js/reward-week.js';

// M2: Me > My guild and rewards. Current guild, weekly points and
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


function ignBlockHtml(ign, inputId, editAttr) {
  const value = String(ign || '').trim();
  if (!value) {
    return `<div class="me-alert is-warning" role="status"><span>Set your in-game name in Profile before sending a join request. <button type="button" class="btn btn-secondary btn-sm" ${editAttr}>Open Profile</button></span></div>`;
  }
  return `<div class="me-field">
      <label for="${inputId}">Your in-game name (IGN)</label>
      <input id="${inputId}" class="input" value="${escHtml(value)}" readonly aria-readonly="true" />
      <span class="me-help">From your profile. <button type="button" class="btn btn-ghost btn-sm" ${editAttr}>Edit in Profile</button></span>
    </div>`;
}

function findGuildSheet(server, ign, onSent) {
  const hasIgn = Boolean(String(ign || '').trim());
  const handle = openOverlay({
    title: `Join ${server.name || 'this guild'}`,
    bodyHtml: `
      <p class="me-muted me-xs">You stay in your current guild until an admin approves this request.</p>
      ${ignBlockHtml(ign, 'mg-ign', 'data-mg-edit-profile')}
      <div class="me-field">
        <label for="mg-note">Note for the admin (optional)</label>
        <input id="mg-note" class="input" maxlength="200" placeholder="Healer main, active weekends" />
      </div>
    `,
    confirmLabel: 'Send join request',
    cancelLabel: 'Not yet',
    initialFocus: hasIgn ? '#mg-note' : '[data-mg-edit-profile]',
    onConfirm: async () => {
      const ignValue = String($('mg-ign')?.value || ign || '').trim();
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
  handle.element.querySelector('[data-mg-edit-profile]')?.addEventListener('click', () => {
    handle.close(false);
    navigate('user-profile');
  });
}

function requestMembership(guild, onDone, buttonEl = null) {
  const button = buttonEl || document.activeElement;
  if (button && 'disabled' in button) button.disabled = true;
  api(`/api/guilds/${encodeURIComponent(guild.id)}/activity/membership/request`, {
    method: 'POST',
    body: JSON.stringify({}),
  }).then((res) => {
    if (res?.membership) {
      toast(res.membership.status === 'pending'
        ? 'Request sent. A guild admin needs to accept you.'
        : 'Guild membership updated.', 'success');
      onDone?.();
    } else {
      toast(res?.error || 'Could not send the guild request.', 'error');
      if (button && 'disabled' in button) button.disabled = false;
    }
  });
}

// Merge /api/guild-rewards/my-guilds (guild approval) and /api/servers/discover
// (Discord server membership) into one deduplicated list so status never contradicts itself.
function mergeGuildEntries(myGuilds, servers) {
  const map = new Map();
  for (const s of (Array.isArray(servers) ? servers : [])) {
    if (!s || !s.id) continue;
    const id = String(s.id);
    map.set(id, {
      id,
      name: s.name || 'Guild',
      memberCount: Number(s.memberCount || 0),
      policy: s.joiningPolicy?.policy || 'request_to_join',
      inDiscordServer: Boolean(s.hasJoined || s.userStatus === 'member'),
      discoverPending: s.userStatus === 'pending',
      approved: false,
      membershipStatus: 'none',
      leader: false,
    });
  }
  for (const g of (Array.isArray(myGuilds) ? myGuilds : [])) {
    if (!g || !g.id) continue;
    const id = String(g.id);
    const existing = map.get(id);
    if (existing) {
      existing.name = g.name || existing.name;
      existing.inDiscordServer = existing.inDiscordServer || Boolean(g.joined);
      existing.approved = Boolean(g.approved);
      existing.membershipStatus = g.membershipStatus || (existing.discoverPending ? 'pending' : 'none');
      existing.leader = Boolean(g.leader);
    } else {
      map.set(id, {
        id,
        name: g.name || id,
        memberCount: 0,
        policy: 'request_to_join',
        inDiscordServer: Boolean(g.joined),
        discoverPending: false,
        approved: Boolean(g.approved),
        membershipStatus: g.membershipStatus || 'none',
        leader: Boolean(g.leader),
      });
    }
  }
  return Array.from(map.values());
}

function guildEntryRowHtml(entry, mainGuild, { rowAttr, pickAttr, askAttr, joinAttr }) {
  const isMain = Boolean(mainGuild && String(mainGuild.id) === String(entry.id));
  const pending = entry.membershipStatus === 'pending' || entry.discoverPending;
  const memberPart = entry.memberCount > 0 ? `${entry.memberCount} members` : '';
  let desc = memberPart;
  let chip = '';
  let action = '';

  if (entry.approved) {
    desc = isMain ? 'Your guild' : 'Accepted guild';
    if (memberPart) desc += ` · ${memberPart}`;
    chip = isMain ? '<span class="chip chip-success">Your guild</span>' : statusChip('approved');
    action = isMain
      ? `<a class="btn btn-secondary btn-sm" href="/guild/${encodeURIComponent(entry.id)}">Open</a>`
      : `<button type="button" class="btn btn-secondary btn-sm" ${pickAttr}="${escHtml(entry.id)}">Use this guild</button>`;
  } else if (pending) {
    desc = entry.inDiscordServer ? 'In the Discord server, request pending' : 'Request pending';
    chip = statusChip('pending');
    action = '<span class="me-help">Waiting for review</span>';
  } else if (entry.inDiscordServer) {
    desc = entry.membershipStatus === 'rejected'
      ? 'In the Discord server, last request declined'
      : 'In the Discord server, not accepted yet';
    chip = '<span class="chip chip-warning">Not accepted yet</span>';
    action = `<button type="button" class="btn btn-secondary btn-sm" ${askAttr}="${escHtml(entry.id)}">Ask to join</button>`;
  } else {
    chip = policyChip(entry.policy);
    action = entry.policy === 'disable_joining'
      ? '<span class="chip chip-danger">Closed</span>'
      : `<button type="button" class="btn btn-secondary btn-sm" ${joinAttr}="${escHtml(entry.id)}">${entry.policy === 'allow_automatically' ? 'Join' : 'Ask to join'}</button>`;
  }

  return `<div class="me-row mp-guild-row" ${rowAttr} data-name="${escHtml(String(entry.name || '').toLowerCase())}">
    <span class="me-row-main"><span class="me-row-title mp-guild-name">${escHtml(entry.name || 'Guild')}</span>${desc ? `<span class="me-row-desc">${escHtml(desc)}</span>` : ''}</span>
    <span class="mp-guild-row-actions">${chip}${action}</span>
  </div>`;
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
  const campaigns = sortSoonestFirst(
    lists.flatMap((l) => l?.campaigns || [])
      .filter((c) => !(c.closes_at && Number(c.closes_at) < Date.now())),
    campaignTimeMs,
    (c) => String(c?.id ?? '')
  );
  const details = await Promise.all(campaigns.map((c) =>
    api(`/api/guilds/${id}/rewards/campaigns/${encodeURIComponent(c.id)}`).catch(() => null)));
  return {
    failed: lists.every((l) => !l),
    campaigns: campaigns.map((campaign, i) => ({ campaign, items: details[i]?.items || [], failed: !details[i] })),
  };
}

function rewardsCardHtml(rewards, claims, myStatus) {
  if (rewards.failed) {
    return '<section class="me-card"><h2>Rewards this week</h2><p class="me-muted">Could not load the rewards. Try again shortly.</p></section>';
  }
  if (!rewards.campaigns.length) {
    return '<section class="me-card"><h2>Rewards this week</h2><p class="me-muted">No rewards are open right now. The next round opens by itself once members have saved points.</p></section>';
  }
  const blocks = rewards.campaigns.map(({ campaign, items, failed }, index) => {
    // A reward is judged on the points of its own week, not on the newest ones.
    const weekly = rowForWeek(myStatus, campaign.week_key);
    const info = roundInfo(campaign, weekly);
    const newWeek = campaign.week_key !== rewards.campaigns[index - 1]?.campaign?.week_key;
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
        <input type="checkbox" class="mg-pick" data-item="${escHtml(item.id)}" data-campaign="${escHtml(campaign.id)}" data-claim="${escHtml(claim?.id || '')}" data-ticked="${ticked ? '1' : '0'}" ${ticked ? 'checked' : ''} ${handedOut || (ticked && !WITHDRAWABLE.includes(claim.status)) || (!ticked && !info.canPick) ? 'disabled' : ''} />
        <span class="me-row-main"><span class="me-row-title">${escHtml(item.name)}</span><span class="me-row-desc">${escHtml(criteriaText(item.criteria))}${criteriaText(item.criteria) ? ' &middot; ' : ''}${escHtml(note)}</span></span>
        ${qualifyChip}
      </label>`;
    }).join('') || '<p class="me-muted me-xs">No rewards in this campaign yet.</p>';
    return `<div class="mg-campaign" data-campaign="${escHtml(campaign.id)}" data-multi="${campaign.allow_multiple_rewards ? '1' : '0'}">
      ${newWeek ? `<h3 class="me-xs">Rewards for ${escHtml(weekRangeText(campaign.week_key))}</h3>` : ''}
      ${newWeek && info.note ? `<p class="me-muted me-xs">${escHtml(info.note)}</p>` : ''}
      <div class="me-list">${rows}</div>
    </div>`;
  }).join('');
  return `<section class="me-card" id="mg-rewards-card">
    <h2>Open rewards</h2>
    <p class="me-muted me-xs">Tick the rewards you want. Leave a reward unticked and you will not get it, even if you qualify. You can change your mind until it is handed out.</p>
    ${blocks}
    <p class="me-help" id="mg-save-hint">Tick a reward, then Save - one per campaign unless stated.</p>
    <div class="me-actions"><span class="me-help" id="mg-selected-count" role="status">0 selected</span><button type="button" class="btn btn-primary" id="mg-save-rewards" disabled>Save my choices</button></div>
  </section>`;
}

function changeGuildSheet({ entries, mainGuild, discoverFailed, profile, onPick, onRequest, onJoinServer }) {
  const ign = String(profile?.game_username || '').trim();
  const rowsHtml = entries.map((entry) => guildEntryRowHtml(entry, mainGuild, {
    rowAttr: 'data-sheet-guild-row',
    pickAttr: 'data-sheet-pick',
    askAttr: 'data-sheet-request',
    joinAttr: 'data-sheet-join',
  })).join('');

  const handle = openOverlay({
    title: 'Change guild',
    bodyHtml: `
      <p class="me-muted me-xs">Pick the guild you play in. Weekly rewards and your roster follow it.</p>
      <div class="me-field">
        <label for="mg-sheet-search">Search guilds</label>
        <input id="mg-sheet-search" class="input" type="search" placeholder="Search guilds" autocomplete="off" />
        <div class="me-actions">
          <span class="me-help" id="mg-sheet-no-results" hidden></span>
          <button type="button" class="btn btn-ghost btn-sm" id="mg-sheet-clear-search" hidden>Clear search</button>
        </div>
      </div>
      <div class="me-list" id="mg-sheet-guild-list">
        ${discoverFailed ? '<p class="me-muted me-xs">Could not load the public guild list. Try again shortly.</p>' : ''}
        ${rowsHtml || (discoverFailed ? '' : '<p class="me-muted me-xs">No guilds found yet. Ask a guild leader for an invite, or check back later.</p>')}
      </div>
      <div id="mg-sheet-join" class="me-card" hidden>
        <h3 class="me-xs" id="mg-sheet-join-title">Send join request</h3>
        ${ignBlockHtml(ign, 'mg-sheet-ign', 'data-sheet-edit-profile')}
        <div class="me-field">
          <label for="mg-sheet-note">Note for the admin (optional)</label>
          <input id="mg-sheet-note" class="input" maxlength="200" placeholder="Healer main, active weekends" />
        </div>
        <div class="me-actions">
          <button type="button" class="btn btn-primary" id="mg-sheet-join-send">Send join request</button>
          <button type="button" class="btn btn-secondary" id="mg-sheet-join-back">Back to search</button>
        </div>
      </div>
    `,
    cancelLabel: 'Close',
    initialFocus: '#mg-sheet-search',
  });

  const panel = handle.element;
  const close = () => handle.close(false);
  panel.querySelectorAll('[data-sheet-pick]').forEach((b) => b.addEventListener('click', () => { close(); onPick?.(b.getAttribute('data-sheet-pick')); }));
  panel.querySelectorAll('[data-sheet-request]').forEach((b) => b.addEventListener('click', () => { close(); onRequest?.(b.getAttribute('data-sheet-request'), b); }));
  panel.querySelectorAll('[data-sheet-edit-profile]').forEach((b) => b.addEventListener('click', () => { close(); navigate('user-profile'); }));

  const search = panel.querySelector('#mg-sheet-search');
  const empty = panel.querySelector('#mg-sheet-no-results');
  const clearBtn = panel.querySelector('#mg-sheet-clear-search');
  const applyFilter = () => {
    const query = String(search?.value || '').trim();
    const lower = query.toLowerCase();
    let visible = 0;
    panel.querySelectorAll('[data-sheet-guild-row]').forEach((row) => {
      const name = row.getAttribute('data-name') || '';
      const match = !lower || name.includes(lower);
      row.hidden = !match;
      if (match) visible += 1;
    });
    const hasQuery = Boolean(lower);
    if (empty) {
      empty.hidden = !(hasQuery && visible === 0);
      empty.textContent = hasQuery && visible === 0 ? `No guilds match "${query}"` : '';
    }
    if (clearBtn) clearBtn.hidden = !hasQuery;
  };
  search?.addEventListener('input', applyFilter);
  clearBtn?.addEventListener('click', () => {
    if (search) { search.value = ''; search.focus(); }
    applyFilter();
  });

  let selectedGuild = null;
  const joinPanel = panel.querySelector('#mg-sheet-join');
  const joinTitle = panel.querySelector('#mg-sheet-join-title');
  const noteInput = panel.querySelector('#mg-sheet-note');
  const sendBtn = panel.querySelector('#mg-sheet-join-send');
  panel.querySelectorAll('[data-sheet-join]').forEach((b) => b.addEventListener('click', () => {
    selectedGuild = entries.find((s) => String(s.id) === String(b.getAttribute('data-sheet-join'))) || null;
    if (!selectedGuild) return;
    if (joinTitle) joinTitle.textContent = `Join ${selectedGuild.name || 'this guild'}`;
    if (noteInput) noteInput.value = '';
    if (joinPanel) {
      joinPanel.hidden = false;
      joinPanel.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }));
  panel.querySelector('#mg-sheet-join-back')?.addEventListener('click', () => { if (joinPanel) joinPanel.hidden = true; });
  sendBtn?.addEventListener('click', async () => {
    if (!selectedGuild) return;
    const ignValue = String(panel.querySelector('#mg-sheet-ign')?.value || ign || '').trim();
    if (!ignValue) { toast('Set your in-game name in Profile first.', 'warning'); return; }
    const note = String(panel.querySelector('#mg-sheet-note')?.value || '').trim();
    sendBtn.disabled = true;
    let ok = false;
    try {
      ok = await onJoinServer?.(selectedGuild, ignValue, note);
    } finally {
      sendBtn.disabled = false;
    }
    if (ok) close();
  });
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

function onMeGuildRoute() {
  return !State.currentPage || State.currentPage === 'me-guild' || State.currentPage === 'my-guild';
}

export async function renderMeGuild() {
  if (!onMeGuildRoute()) return;
  setLoading();
  const [profileRes, guildsRes, discoverRes] = await Promise.allSettled([
    api('/api/user/profile'),
    api('/api/guild-rewards/my-guilds'),
    api('/api/servers/discover'),
  ]);
  if (!onMeGuildRoute()) return;

  const pc = $('page-content');
  if (!pc) return;

  if (guildsRes.status === 'rejected' || !guildsRes.value) {
    pc.innerHTML = `
      <div class="me-page">
        <div class="page-head"><h1>My guild and rewards</h1><p>Your current guild, points and rewards.</p></div>
        <div class="me-card" role="alert"><h2>Could not load your guilds</h2><p class="me-muted">The server did not answer. Your membership has not changed.</p><div class="me-actions"><button type="button" class="btn btn-primary" id="mg-retry">Try again</button></div></div>
      </div>`;
    $('mg-retry')?.addEventListener('click', () => renderMeGuild());
    initIcons?.(pc);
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
  if (!onMeGuildRoute()) return;
  const thisWeek = rowForWeek(myStatus, myStatus?.current_week);
  const weekly = thisWeek || earlierRow(myStatus);
  const claims = Array.isArray(myStatus?.claims) ? myStatus.claims : [];
  const points = pointsOfRow(weekly);
  const pointsWhen = thisWeek ? 'this week' : `for ${weekRangeText(weekly?.week_key)}`;
  const rank = weekly?.activity_rank ?? null;
  const pendingRequest = joinable.find((g) => g.membershipStatus === 'pending') || null;

  const servers = discoverRes.status === 'fulfilled' && discoverRes.value && Array.isArray(discoverRes.value.servers)
    ? discoverRes.value.servers.filter((s) => s.botPresent)
    : [];
  const discoverFailed = discoverRes.status === 'rejected' || !discoverRes.value;
  const guildEntries = mergeGuildEntries(myGuilds, servers);
  const hasOpenRewards = rewards.campaigns.length > 0;

  const requestNote = pendingRequest
    ? `<div class="me-muted me-xs">Request pending: ${escHtml(pendingRequest.name || pendingRequest.id)}</div>`
    : '';
  const currentCard = mainGuild
    ? `<section class="me-card">
        <div class="me-hero">
          <span class="me-avatar" aria-hidden="true">${escHtml(initials(mainGuild.name))}</span>
          <div class="me-hero-main">
            <h2>${escHtml(mainGuild.name || 'Guild')}</h2>
            <div class="me-muted">Your guild &middot; ${mainGuild.leader ? 'Leader' : 'Member'}${points != null ? ` &middot; ${escHtml(String(points))} points ${escHtml(pointsWhen)}` : ''}${rank != null ? ` &middot; Rank ${escHtml(String(rank))}` : ''}</div>
            ${requestNote}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="mg-edit-guild">Change guild</button>
        </div>
        <div class="me-actions">
          <a class="btn ${hasOpenRewards ? 'btn-secondary' : 'btn-primary'}" href="/guild-rewards" id="mg-rewards">Weekly rewards</a>
          <a class="btn btn-ghost" href="/guild-public">Browse public guilds</a>
        </div>
      </section>`
    : `<section class="me-card">
        <h2>No guild yet</h2>
        <p class="me-muted">You can browse guilds and read the Wiki. Rewards, guild events and guild chat unlock after an admin accepts your first join request.</p>
        ${requestNote}
        <div class="me-actions">
          <button type="button" class="btn btn-primary" id="mg-edit-guild">Join a guild</button>
          <a class="btn btn-secondary" href="/guild-rewards" id="mg-rewards">Weekly rewards</a>
          <a class="btn btn-ghost" href="/guild-public">Browse public guilds</a>
        </div>
      </section>`;

  const findCardHtml = !mainGuild ? `
        <section class="me-card" id="mg-find">
          <h2>Find a guild</h2>
          <p class="me-muted me-xs">Search by guild name, then ask to join. A guild admin approves new members.</p>
          <div class="me-field">
            <label for="mg-search">Guild name</label>
            <input id="mg-search" class="input" type="search" placeholder="Search guilds" autocomplete="off" />
            <span class="me-help">Not sure? Ask your guild leader for the exact name.</span>
            <div class="me-actions">
              <span class="me-help" id="mg-no-results" hidden></span>
              <button type="button" class="btn btn-ghost btn-sm" id="mg-clear-search" hidden>Clear search</button>
            </div>
          </div>
          <div class="me-list" id="mg-guild-list">
            ${discoverFailed ? '<p class="me-muted me-xs">Could not load the public guild list. Try again shortly.</p>' : ''}
            ${guildEntries.map((entry) => guildEntryRowHtml(entry, mainGuild, {
              rowAttr: 'data-mg-guild-row',
              pickAttr: 'data-mg-pick',
              askAttr: 'data-mg-request',
              joinAttr: 'data-mg-join',
            })).join('')}
            ${!discoverFailed && !guildEntries.length ? '<p class="me-muted me-xs">No guilds found yet. Ask a guild leader for an invite, or check back later.</p>' : ''}
          </div>
        </section>` : '';

  pc.innerHTML = `
    <div class="me-page mp-me-guild-page">
      <div id="mg-header"></div>
      ${currentCard}
      ${mainGuild ? rewardsCardHtml(rewards, claims, myStatus) : ''}
      ${findCardHtml}
    </div>`;

  const header = pageHeader({
    title: 'My guild',
  });
  if (header) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = mainGuild
      ? 'Your guild, points and the rewards you want this week.'
      : 'Join a guild to unlock weekly rewards and guild events.';
    header.querySelector('.page-header-main')?.appendChild(sub);
    $('mg-header')?.replaceWith(header);
  }

  initIcons?.(pc);

  $('mg-rewards')?.addEventListener('click', (e) => {
    e.preventDefault();
    navigate('guild-rewards');
  });
  const onJoinServer = async (guildEntry, ignValue, note) => {
    const reason = `IGN: ${ignValue}${note ? ` - ${note}` : ''}`;
    const res = await api(`/api/servers/${encodeURIComponent(guildEntry.id)}/join-request`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }).catch(() => null);
    if (res && (res.success || res.request || res.status)) {
      toast('Request sent. We will notify you when an admin decides.', 'success');
      renderMeGuild();
      return true;
    }
    toast(res?.error || 'Could not send the join request.', 'error');
    return false;
  };
  const onPickGuild = async (guildId) => {
    const res = await api('/api/guild-rewards/main-guild', { method: 'POST', body: JSON.stringify({ guildId }) });
    if (res?.error) { toast(res.error, 'error'); return; }
    State.currentGuildId = String(guildId);
    try { localStorage.setItem('moonstomper_guild', String(guildId)); localStorage.setItem('gr_guild_id', String(guildId)); } catch { /* storage blocked */ }
    toast('Guild changed.', 'success');
    renderMeGuild();
  };
  const onRequestGuild = (guildId, btnEl = null) => {
    const guild = guildEntries.find((g) => String(g.id) === String(guildId));
    if (guild) requestMembership(guild, () => renderMeGuild(), btnEl);
  };

  $('mg-edit-guild')?.addEventListener('click', () => {
    if (!mainGuild) {
      const searchEl = $('mg-search');
      if (searchEl) {
        searchEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        searchEl.focus();
      }
      return;
    }
    changeGuildSheet({
      entries: guildEntries,
      mainGuild,
      discoverFailed,
      profile,
      onPick: onPickGuild,
      onRequest: onRequestGuild,
      onJoinServer,
    });
  });

  const updateRewardState = () => {
    const editable = [...pc.querySelectorAll('.mg-pick:not([disabled])')];
    const selected = [...pc.querySelectorAll('.mg-pick:checked')].length;
    const count = $('mg-selected-count');
    if (count) count.textContent = `${selected} selected`;
    const save = $('mg-save-rewards');
    if (save) save.disabled = !editable.length || !editable.some((b) => (b.dataset.ticked === '1') !== b.checked);
  };

  // Reward ticks: one reward per campaign unless it allows several.
  pc.querySelectorAll('.mg-campaign').forEach((wrap) => {
    const multi = wrap.getAttribute('data-multi') === '1';
    const boxes = [...wrap.querySelectorAll('.mg-pick')];
    boxes.forEach((box) => box.addEventListener('change', () => {
      if (box.checked && !multi) {
        let autoUnticked = false;
        boxes.forEach((o) => {
          if (o !== box && !o.disabled && o.checked) { o.checked = false; autoUnticked = true; }
        });
        if (autoUnticked) toast('Only one reward can be chosen in this campaign, so the other choice was unticked.', 'info');
      }
      updateRewardState();
    }));
  });
  updateRewardState();

  $('mg-save-rewards')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    await saveRewardChoices(pc, mainGuild.id, claims);
    renderMeGuild();
  });

  pc.querySelectorAll('[data-mg-pick]').forEach((btn) => {
    btn.addEventListener('click', () => onPickGuild(btn.getAttribute('data-mg-pick')));
  });
  pc.querySelectorAll('[data-mg-request]').forEach((btn) => {
    btn.addEventListener('click', () => onRequestGuild(btn.getAttribute('data-mg-request'), btn));
  });
  pc.querySelectorAll('[data-mg-join]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = guildEntries.find((s) => String(s.id) === btn.getAttribute('data-mg-join'));
      if (!entry) return;
      findGuildSheet(entry, profile.game_username || '', () => renderMeGuild());
    });
  });

  const applyServerFilter = () => {
    const query = String($('mg-search')?.value || '').trim();
    const lower = query.toLowerCase();
    const rows = [...pc.querySelectorAll('[data-mg-guild-row]')];
    let visible = 0;
    rows.forEach((row) => {
      const name = row.getAttribute('data-name') || '';
      const match = !lower || name.includes(lower);
      row.hidden = !match;
      if (match) visible += 1;
    });
    const hasQuery = Boolean(lower);
    const empty = $('mg-no-results');
    if (empty) {
      empty.hidden = !(hasQuery && rows.length > 0 && visible === 0);
      empty.textContent = hasQuery && rows.length > 0 && visible === 0 ? `No guilds match "${query}"` : '';
    }
    const clearBtn = $('mg-clear-search');
    if (clearBtn) clearBtn.hidden = !hasQuery;
  };
  $('mg-search')?.addEventListener('input', applyServerFilter);
  $('mg-clear-search')?.addEventListener('click', () => {
    const input = $('mg-search');
    if (input) { input.value = ''; input.focus(); }
    applyServerFilter();
  });
}
