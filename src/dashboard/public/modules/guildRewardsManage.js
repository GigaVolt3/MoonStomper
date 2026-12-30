// Guild Rewards: leader (manage) view. Four sections: Rewards, Players,
// Hand out and Schedules. Every API used here already existed but had no
// UI (announce, CSV, schedules, delete, clear-all, withdraw, re-OCR).
// Permission checks stay server-side; this view is only shown to admins.

import { State, openOverlay, showOverlayConfirm, showDestructiveConfirm, showTypedConfirm } from '../core.js';
import { confirmAction, undoToast, moreMenu } from '../js/ui-kit.js';
import { sortNewestFirst, weekKeyMs, parseDateMs, firstDateMs } from './dateSort.js';
import { weekRangeText, weekText, leaderRoundNote } from '../js/reward-week.js';

const ACTIVE_STATUSES = ['applied', 'reserved', 'pending_confirmation', 'waitlisted', 'distributed', 'received'];
const POINT_FIELDS = ['last_week_activity', 'weekly_activity_table'];

function pointsOf(item) {
  const c = (item.criteria?.conditions || []).find((x) => POINT_FIELDS.includes(x.field));
  return c ? Number(c.value) : 0;
}

function reservedOf(counts = {}) {
  return (counts.reserved || 0) + (counts.pending_confirmation || 0) + (counts.distributed || 0) + (counts.received || 0);
}

function activeOf(counts = {}) {
  return ACTIVE_STATUSES.reduce((sum, st) => sum + (counts[st] || 0), 0);
}

function scheduleLabel(s) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  if (s.recurrence_type === 'custom_weekdays') {
    return `${(s.recurrence_weekdays || []).map((d) => days[d - 1] || d).join(', ')} ${s.run_time || ''}`.trim();
  }
  if (s.recurrence_type === 'monthly_day') return `Monthly on day ${s.monthly_day_of_month} ${s.run_time || ''}`.trim();
  if (s.recurrence_type === 'monthly_weekday') return `Monthly weekday ${s.monthly_weekday} ${s.run_time || ''}`.trim();
  if (s.recurrence_type === 'weekly') return `Every ${s.recurrence_interval || 1} week(s) ${s.run_time || ''}`.trim();
  return s.recurrence_type === 'none' ? `Once ${s.run_time || ''}`.trim() : String(s.recurrence_type || '');
}

// Reward cycle: Tuesday 00:00 UTC -> next Monday 15:00 UTC. Monday belongs to
// the closing cycle all day; the next cycle starts Tuesday 00:00 UTC.
function currentCycleWindow(now = new Date()) {
  const day = now.getUTCDay(); // 0 Sun, 1 Mon, 2 Tue
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (day === 1) {
    // Monday belongs to the cycle that started last Tuesday, all day.
    start.setUTCDate(start.getUTCDate() - 6);
  } else {
    start.setUTCDate(start.getUTCDate() - ((day + 5) % 7));
  }
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 6 * 86400000);
  end.setUTCHours(15, 0, 0, 0);
  return { start, end };
}

export async function openManage(ctx) {
  const { container, guildId, base, api, toast, escapeHtml, guildName, createReward } = ctx;
  const entryRoute = String((typeof document !== 'undefined' ? document.body?.dataset?.page : '') || State.currentPage || '');
  const owner = {};
  container._grManageOwner = owner;
  const currentRoute = () => String((typeof document !== 'undefined' ? document.body?.dataset?.page : '') || State.currentPage || '');
  const stillActive = () => container?._grManageOwner === owner && currentRoute() === entryRoute;
  let state = { entries: [], claims: [], requests: [], pts: new Map() };
  let tab = ['rewards', 'schedules', 'history', 'players'].includes(ctx.tab) ? ctx.tab : 'rewards';
  let pl = { week: null, weeks: [], players: [], search: '', filter: '', details: {} };
  let schedules = [];

  function selectTab(next, focus = false) {
    if (!next) return;
    if (next !== tab) {
      tab = next;
      if (tab === 'players') renderPlayers();
      else if (tab === 'schedules') renderSchedules();
      else if (tab === 'history') renderHistory();
      else renderList();
    }
    if (focus) {
      const activeTab = container.querySelector(`[data-gr-tab="${tab}"]`);
      try { activeTab?.focus(); } catch {}
    }
  }

  async function load() {
    if (!stillActive()) return;
    container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading…</p></div>';
    const lists = await Promise.all(['draft', 'open', 'distributing'].map((st) => api(`${base()}/rewards/campaigns?status=${st}`)));
    if (!stillActive()) return;
    const campaigns = lists.flatMap((r) => r?.campaigns || []);
    const details = await Promise.all(campaigns.map((c) => api(`${base()}/rewards/campaigns/${encodeURIComponent(c.id)}`)));
    if (!stillActive()) return;
    const entries = [];
    const claims = [];
    details.forEach((d, i) => {
      if (!d) return;
      (d.items || []).forEach((e) => {
        if (e.item.status !== 'closed') entries.push({ campaign: campaigns[i], ...e });
      });
      (d.claims || []).forEach((cl) => claims.push({ ...cl, campaign_id: campaigns[i].id }));
    });
    const reqRes = await api(`${base()}/rewards/memberships?status=pending`);
    const pts = await loadPointsFor([...new Set(campaigns.map((c) => c.week_key).filter(Boolean))]);
    if (!stillActive()) return;
    state = { entries, claims, requests: reqRes?.memberships || [], pts };
    if (tab === 'players') renderPlayers();
    else if (tab === 'schedules') renderSchedules();
    else if (tab === 'history') renderHistory();
    else renderList();
  }

  // week_key -> Map(user_id -> weekly row), so each registered player shows real points.
  async function loadPointsFor(weekKeys) {
    const out = new Map();
    await Promise.all(weekKeys.map(async (wk) => {
      const data = await api(`${base()}/activity/players?week=${encodeURIComponent(wk)}`);
      out.set(wk, new Map((data?.players || []).map((p) => [String(p.user_id), p])));
    }));
    return out;
  }

  const GONE = ['released', 'expired', 'disqualified'];
  const GIVEN = ['distributed', 'received'];
  // A leader may mark any still-open pick as rewarded, even before the week is judged.
  const GIVABLE = ['reserved', 'pending_confirmation', 'applied', 'waitlisted', 'not_eligible'];


  function claimChip(c) {
    switch (c.status) {
      case 'reserved': return '<span class="gr-chip ok">Qualifies</span>';
      case 'pending_confirmation': return '<span class="gr-chip warn">Slot offered</span>';
      case 'applied': return c.eligibility_snapshot?.requires_leader_confirmation
        ? '<span class="gr-chip warn">Needs leader check</span>'
        : '<span class="gr-chip wait">Registered</span>';
      case 'waitlisted': return `<span class="gr-chip warn">Waitlist${c.waitlist_position ? ` #${escapeHtml(c.waitlist_position)}` : ''}</span>`;
      case 'not_eligible': return '<span class="gr-chip no">Not qualified yet</span>';
      case 'distributed': return '<span class="gr-chip ok">✓ Given</span>';
      case 'received': return '<span class="gr-chip ok">✓ Received</span>';
      default: return `<span class="gr-chip wait">${escapeHtml(c.status)}</span>`;
    }
  }

  // Only players who registered for this reward, with real details and the hand-out action.
  const registeredCount = (itemId) => state.claims.filter((c) => c.reward_item_id === itemId && !GONE.includes(c.status)).length;

  // Registered players live in a popup, not inline under every reward card:
  // the This week list stays one card per reward, details open on demand.
  async function openRegisteredSheet(itemId) {
    const entry = state.entries.find((e) => e.item.id === itemId);
    if (!entry) return;
    let handle;
    const openPlayers = async () => {
      handle.close(true);
      tab = 'players';
      await load();
    };
    handle = openOverlay({
      title: `${entry.item.name} — registered players`,
      bodyHtml: registeredHtml(itemId, state.claims, state.pts.get(entry.campaign.week_key)),
      size: 'lg',
      confirmLabel: 'Close',
      onConfirm: () => true,
    });
    handle.element.querySelectorAll('[data-gr-open-players]').forEach((b) => b.addEventListener('click', openPlayers));
    await handle.promise;
  }
  // Read-only registered roster (sheet + History): hand-out lives only in All players.
  function registeredHtml(itemId, claims, pts) {
    const mine = sortNewestFirst(
      claims.filter((c) => c.reward_item_id === itemId && !GONE.includes(c.status)),
      (c) => firstDateMs(c, ['claimed_at', 'claimedAt', 'created_at', 'createdAt', 'updated_at', 'updatedAt']),
      (c) => String(c?.id ?? '')
    );
    const openPlayersBtn = '<button class="btn btn-secondary btn-sm" type="button" data-gr-open-players>Hand out in All players</button>';
    if (!mine.length) return `<p class="gr-muted gr-reg-empty">Nobody has registered for this reward yet. ${openPlayersBtn}</p>`;
    const given = mine.filter((c) => ['distributed', 'received'].includes(c.status)).length;
    const rows = mine.map((c) => {
      const row = pts?.get(String(c.user_id)) || null;
      const p = row ? (row.last_week_activity != null ? row.last_week_activity : row.weekly_activity_table) : null;
      const meta = [p != null ? `${Number(p).toLocaleString()} points` : null, row?.level != null ? `Lv ${row.level}` : null, row?.position || null]
        .filter(Boolean).map((x) => escapeHtml(String(x))).join(' · ');
      return `<div class="gr-reg">
        <div class="gr-reg-main"><b>${escapeHtml(c.ign_registered || row?.ign_registered || c.user_id)}</b>${meta ? `<span class="gr-muted">${meta}</span>` : ''}</div>
        ${claimChip(c)}
      </div>`;
    }).join('');
    return `<div class="gr-regs"><div class="gr-reg-head" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><span>Registered players (${mine.length}) · ${given} given</span>${openPlayersBtn}</div>${rows}</div>`;
  }

  function wireClaimActions(scopeEl, afterChange) {
    const scope = scopeEl || container;
    const done = async () => {
      if (afterChange) await afterChange();
      else if (tab === 'history') renderHistory();
      else load();
    };
    scope.querySelectorAll('[data-gr-give]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.dataset.grGive)}/distribute`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Marked as given.', 'success'); done(); } else b.disabled = false;
    }));
    scope.querySelectorAll('[data-gr-undo]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.dataset.grUndo)}/undistribute`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Marked as not given.', 'success'); done(); } else b.disabled = false;
    }));
    scope.querySelectorAll('[data-gr-release]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await showOverlayConfirm({
        title: 'Release this reward?',
        bodyText: 'The next player in line (waitlist or standby) gets it.',
        confirmLabel: 'Release reward',
        variant: 'sheet',
      }))) return;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.dataset.grRelease)}/release`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Released.', 'success'); done(); }
    }));
  }

  function header(title, sub) {
    return `<div class="page-header"><div>
      <p class="gr-muted">${escapeHtml(guildName)} · Leader</p>${title ? `<h2 style="margin:2px 0 0;">${escapeHtml(title)}</h2>` : ''}${sub || ''}
    </div></div>`;
  }

  function tabsHtml() {
    const t = (id, label) => `<button class="gr-tab${tab === id ? ' on' : ''}" type="button" role="tab" aria-selected="${tab === id}" data-gr-tab="${id}">${label}</button>`;
    return `<div class="gr-tabs" role="tablist" aria-label="Rewards sections">${t('players', 'All players')}${t('rewards', 'Open rewards')}${t('schedules', 'Repeating')}${t('history', 'History')}</div>`;
  }

  function wireTabs() {
    const buttons = [...container.querySelectorAll('[data-gr-tab]')];
    buttons.forEach((b, i) => {
      b.tabIndex = b.getAttribute('data-gr-tab') === tab ? 0 : -1;
      b.addEventListener('click', () => selectTab(b.getAttribute('data-gr-tab'), true));
      b.addEventListener('keydown', (e) => {
        let nextIdx = null;
        if (e.key === 'ArrowRight') nextIdx = (i + 1) % buttons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (i - 1 + buttons.length) % buttons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = buttons.length - 1;
        if (nextIdx == null) return;
        e.preventDefault();
        selectTab(buttons[nextIdx]?.getAttribute('data-gr-tab'), true);
      });
    });
  }

  // Every readable detail from the in-game card, when a screenshot captured it.
  function ocrProfileHtml(p) {
    const c = p?.card || {};
    const rows = [
      ['Guild (in-game)', c.guild_name], ['Avatar level', c.avatar_level],
      ['Region', c.region], ['Language', c.language],
      ['Days joined', c.days_joined_days != null ? `${c.days_joined_days}d` : c.days_joined_raw],
      ['Weekly activity (card)', c.weekly_activity_current],
      ['Weekly treasure tokens', c.weekly_treasure_tokens],
      ['Total treasure tokens', c.total_treasure_tokens],
      ['Weekly clears (card)', c.weekly_clears], ['Last week clears', c.last_week_clears],
      ['Skyward Bond', c.skyward_bond], ['Highest floor', c.highest_floor],
    ].filter(([, v]) => v !== null && v !== undefined && v !== '');
    if (!rows.length) return '';
    return `<h4 class="gr-section">Profile (from screenshots)</h4><div class="gr-pclaims">`
      + rows.map(([k, v]) => `<div class="gr-pclaim"><span>${escapeHtml(k)}</span><b>${escapeHtml(String(v))}</b></div>`).join('')
      + '</div>';
  }

  function campaignOptions() {
    const seen = new Map();
    for (const e of state.entries) {
      if (e.campaign?.id) seen.set(e.campaign.id, `${e.campaign.title || 'Rewards'} · ${weekRangeText(e.campaign.week_key)}`);
    }
    return [...seen.entries()];
  }

  function downloadCampaignCsv(campaignId) {
    const a = document.createElement('a');
    a.href = `${base()}/rewards/campaigns/${encodeURIComponent(campaignId)}/export.csv`;
    a.download = `reward-claims-${campaignId}.csv`;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('CSV export started.', 'success');
  }

  async function openExportSheet() {
    const campaigns = campaignOptions();
    if (!campaigns.length) { toast('There is no reward campaign to export yet.', 'info'); return; }
    if (campaigns.length === 1) { downloadCampaignCsv(campaigns[0][0]); return; }
    let chosen = campaigns[0][0];
    const handle = openOverlay({
      title: 'Export reward claims',
      bodyHtml: `<div class="form-group"><label class="form-label" for="gr-export-campaign">Campaign</label>
        <select class="form-control" id="gr-export-campaign">${campaigns.map(([id, name]) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join('')}</select></div>`,
      confirmLabel: 'Download CSV',
      cancelLabel: 'Cancel',
      onConfirm: () => { chosen = handle.element.querySelector('#gr-export-campaign')?.value || chosen; downloadCampaignCsv(chosen); return true; },
    });
    await handle.promise;
  }

  async function openAnnounceSheet() {
    const campaigns = campaignOptions();
    if (!campaigns.length) { toast('Create a reward campaign before announcing it.', 'info'); return; }
    const fetchChannels = async () => {
      const res = await api(`/api/guild/${guildId}/channels-and-roles`).catch(() => null);
      return Array.isArray(res?.channels) ? res.channels : null;
    };
    const channels = await fetchChannels();
    const selectHtml = (list) => `<select class="form-control" id="gr-announce-channel">${list.map((c) => `<option value="${escapeHtml(c.id)}">#${escapeHtml(c.name)}</option>`).join('')}</select>`;
    const fallbackHtml = `<input class="form-control" id="gr-announce-channel" type="text" inputmode="numeric" placeholder="Channel ID">
         <div class="field-hint">The channel list is unavailable. Paste a channel ID, or
           <button class="btn btn-secondary btn-sm" type="button" data-gr-retry-channels>Retry loading channels</button>
         </div>`;
    const channelField = `<span data-gr-channel-field>${channels ? selectHtml(channels) : fallbackHtml}</span>`;
    const handle = openOverlay({
      title: 'Announce rewards',
      bodyHtml: `<div class="form-group"><label class="form-label" for="gr-announce-campaign">Campaign</label>
          <select class="form-control" id="gr-announce-campaign">${campaigns.map(([id, name]) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label" for="gr-announce-channel">Channel</label>${channelField}</div>
        <p class="field-hint">The post lists every reward with its requirement, how many are left, and a button that opens the website — players upload their screenshot there (OCR verifies them) and register there.</p>`,
      confirmLabel: 'Send announcement',
      cancelLabel: 'Cancel',
      onConfirm: async () => {
        const campaignId = handle.element.querySelector('#gr-announce-campaign')?.value || '';
        const channelId = (handle.element.querySelector('#gr-announce-channel')?.value || '').trim();
        if (!campaignId || !channelId) { toast('Choose a campaign and a channel.', 'warning'); return false; }
        const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(campaignId)}/announce`, {
          method: 'POST',
          body: JSON.stringify({ channelId }),
        });
        if (res && res.success) { toast('Announcement sent to the channel.', 'success'); return true; }
        toast(res?.error || 'Could not send the announcement', 'error');
        return false;
      },
    });
    const bindRetry = () => {
      const retry = handle.element.querySelector('[data-gr-retry-channels]');
      retry?.addEventListener('click', async () => {
        retry.disabled = true;
        retry.textContent = 'Loading channels…';
        const next = await fetchChannels();
        const host = handle.element.querySelector('[data-gr-channel-field]');
        if (host && next?.length) {
          host.innerHTML = selectHtml(next);
          toast('Channel list loaded.', 'success');
        } else if (retry.isConnected) {
          retry.disabled = false;
          retry.textContent = 'Retry loading channels';
          toast('Channel list is still unavailable. Paste a channel ID instead.', 'warning');
        }
      });
    };
    bindRetry();
    await handle.promise;
  }

  async function clearAllRewards() {
    if (State.user?.role !== 'owner') return;
    const first = await showTypedConfirm({
      title: 'Clear all reward data?',
      bodyText: 'This deletes every reward, claim, schedule, uploaded screenshot report and weekly score for this server. It cannot be undone.',
      phrase: 'CLEAR',
      confirmLabel: 'Clear all data',
      danger: true,
      variant: 'sheet',
    });
    if (!first) return;
    const res = await api(`${base()}/rewards/clear-all`, { method: 'POST', body: JSON.stringify({}) });
    if (res) { toast('Reward data cleared for this server.', 'success'); load(); }
    else toast(res?.error || 'Could not clear reward data', 'error');
  }

  function renderList() {
    if (!stillActive()) return;
    const isOwner = State.user?.role === 'owner';

    const requestsHtml = state.requests.length
      ? `<div class="card">
          <div class="gr-row-card" style="padding:0 0 6px;"><b>${state.requests.length} member${state.requests.length === 1 ? '' : 's'} waiting to join</b></div>
          ${state.requests.map((m) => `
           <div class="gr-row-card" style="padding:6px 0;"><span>${escapeHtml(m.ign_snapshot || m.username || m.user_id)}</span>
             <span class="gr-btnrow"><button class="btn btn-primary" type="button" data-gr-review="${escapeHtml(m.user_id)}" data-approve="1">Accept</button>
             <button class="btn btn-secondary" type="button" data-gr-review="${escapeHtml(m.user_id)}" data-approve="0">Reject</button></span></div>`).join('')}
         </div>`
      : '';

    const rewardsHtml = state.entries.length
      ? state.entries.map((e, i) => `
        ${e.campaign.week_key !== state.entries[i - 1]?.campaign?.week_key ? `<div data-gr-round>
          <h3 class="gr-section" style="margin:12px 0 2px;">Rewards for ${escapeHtml(weekRangeText(e.campaign.week_key))}</h3>
          <p class="gr-muted" style="margin:0 0 8px;">${escapeHtml(leaderRoundNote(e.campaign))}</p></div>` : ''}
        <div class="card gr-reward">
          <div class="gr-reward-top">
            <div>
              <div class="gr-reward-name">${escapeHtml(e.item.name)}${e.item.status === 'paused' ? ' <span class="badge badge-warning">Paused</span>' : ''}${e.campaign.status === 'draft' ? ' <span class="badge badge-warning">Hidden from members</span>' : ''}</div>
              <div class="gr-muted">${pointsOf(e.item).toLocaleString()}+ points · <b>${Math.max(0, Number(e.item.quantity) - reservedOf(e.counts))} of ${escapeHtml(e.item.quantity)} left</b></div>
            </div>
            <div class="gr-btnrow">
              ${e.campaign.status === 'draft' ? `<button class="btn btn-primary btn-sm" type="button" data-gr-publish="${escapeHtml(e.campaign.id)}">Show to members</button>` : ''}
              <button class="btn btn-secondary btn-sm" type="button" data-gr-show-reg="${escapeHtml(e.item.id)}">Show registered (${registeredCount(e.item.id)})</button>
              <button class="btn btn-secondary btn-sm" type="button" data-gr-pause="${escapeHtml(e.item.id)}">${e.item.status === 'paused' ? 'Resume' : 'Pause'}</button>
              <button class="btn btn-secondary btn-sm" type="button" data-gr-reward-more="${escapeHtml(e.item.id)}" aria-haspopup="menu" aria-expanded="false">⋯ More</button>
            </div>
          </div>
        </div>`).join('')
      : '<div class="card"><p class="gr-muted" style="margin:0;">No rewards are open. Repeating rewards open by themselves once at least one member has saved points for the week before. You can also add a reward now.</p></div>';

    container.innerHTML = `<div class="gr-manage">
      ${header('', '<p class="gr-muted">Tap <b>Show registered</b> to see who registered. Hand out rewards in <b>All players</b> with <b>Mark as given</b>. Older weeks are in History.</p>')}
      ${tabsHtml()}
      ${requestsHtml}
      <div class="gr-toolbar" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button class="btn btn-primary" type="button" data-gr-add>New reward</button>
        <button class="btn btn-secondary" type="button" data-gr-announce>Announce to channel</button>
        <button class="btn btn-secondary" type="button" data-gr-export>Export CSV</button>
      </div>
      ${rewardsHtml}
      ${isOwner ? `<section class="card gr-danger-zone" style="margin-top:24px;border-color:var(--danger);">
        <h3 class="gr-section" style="margin:0;color:var(--danger);">Danger zone: Clear all data</h3>
        <p class="gr-muted">Owner only. Deletes every reward, claim, schedule, uploaded screenshot report and weekly score for this server. Needs a typed confirmation.</p>
        <button class="btn btn-danger" type="button" data-gr-clear-all>Clear all data</button>
      </section>` : ''}
    </div>`;
    wireList();
  }

  function wireList() {
    const q = (sel) => container.querySelector(sel);
    wireTabs();
    wireClaimActions();
    container.querySelectorAll('[data-gr-show-reg]').forEach((b) => b.addEventListener('click', () => openRegisteredSheet(b.dataset.grShowReg)));
    q('[data-gr-add]')?.addEventListener('click', () => renderForm(null));
    q('[data-gr-announce]')?.addEventListener('click', openAnnounceSheet);
    q('[data-gr-export]')?.addEventListener('click', openExportSheet);
    q('[data-gr-clear-all]')?.addEventListener('click', clearAllRewards);
    container.querySelectorAll('[data-gr-review]').forEach((b) => b.addEventListener('click', async () => {
      const res = await api(`${base()}/rewards/memberships/${encodeURIComponent(b.dataset.grReview)}/review`, {
        method: 'POST', body: JSON.stringify({ approve: b.dataset.approve === '1' }),
      });
      if (res) { toast(b.dataset.approve === '1' ? 'Member accepted.' : 'Request rejected.', 'success'); load(); }
    }));
    const entryOf = (id) => state.entries.find((e) => e.item.id === id);
    const copyReward = async (e) => {
      if (!e) return;
      // The copy is created paused in the same request, so members never
      // see a live duplicate while a second call is in flight.
      const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(e.campaign.id)}/items`, {
        method: 'POST',
        body: JSON.stringify({ name: `${e.item.name} (copy)`, quantity: e.item.quantity, description: e.item.description || undefined, criteria: e.item.criteria, status: 'paused' }),
      });
      if (!res) { toast('Could not copy the reward.', 'error'); return; }
      const newId = res.item?.id;
      undoToast('Reward copied as a paused copy.', async () => {
        if (!newId) return;
        const undone = await api(`${base()}/rewards/campaigns/${encodeURIComponent(e.campaign.id)}/items/${encodeURIComponent(newId)}`, { method: 'DELETE' });
        if (undone) { toast('Copy removed.', 'success'); if (stillActive()) load(); }
        else toast('Could not undo the copy.', 'error');
      });
      if (stillActive()) load();
    };
    const deleteReward = async (e) => {
      if (!e) return;
      if (!(await showDestructiveConfirm({
        title: 'Delete this reward?',
        bodyText: `"${e.item.name}" is removed from the reward list.`,
        losses: ['The reward item', 'Its remaining quantity', 'Everyone who registered for it loses their place'],
        confirmLabel: 'Delete reward',
        variant: 'sheet',
      }))) return;
      const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(e.campaign.id)}/items/${encodeURIComponent(e.item.id)}`, { method: 'DELETE' });
      if (res) { toast('Reward deleted.', 'success'); load(); }
      else toast(res?.error || 'Could not delete the reward', 'error');
    };
    // A reward whose campaign never got opened (the open call failed or the
    // server was slow) is invisible to members. One click publishes it.
    container.querySelectorAll('[data-gr-publish]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(b.dataset.grPublish)}/open`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Members can see these rewards now.', 'success'); load(); }
      else { b.disabled = false; toast('Could not show the reward to members. Try again.', 'error'); }
    }));
    container.querySelectorAll('[data-gr-reward-more]').forEach((b) => b.addEventListener('click', (ev) => {
      const e = entryOf(b.dataset.grRewardMore);
      if (!e) return;
      moreMenu(ev.currentTarget, [
        { label: 'Edit', onSelect: () => renderForm(e) },
        { label: 'Copy', onSelect: () => copyReward(e) },
        { label: 'Delete', danger: true, onSelect: () => deleteReward(e) },
      ]);
    }));
    container.querySelectorAll('[data-gr-pause]').forEach((b) => b.addEventListener('click', async () => {
      const e = entryOf(b.dataset.grPause);
      if (!e) return;
      const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(e.campaign.id)}/items/${encodeURIComponent(e.item.id)}`, {
        method: 'PATCH', body: JSON.stringify({ status: e.item.status === 'paused' ? 'active' : 'paused' }),
      });
      if (res) load();
    }));
  }

  // ---- Schedules tab: create, list, toggle and generate campaigns ----
  async function renderSchedules() {
    if (!stillActive()) return;
    container.innerHTML = `<div class="gr-manage">
      ${header('Schedules')}
      ${tabsHtml()}
      <div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading schedules…</p></div>
    </div>`;
    wireTabs();
    const res = await api(`${base()}/rewards/schedules`);
    if (!stillActive()) return;
    schedules = res?.schedules || [];
    if (!res) {
      container.innerHTML = `<div class="gr-manage">${header('Schedules')}${tabsHtml()}
        <div class="access-banner warning" role="alert"><span>Could not load schedules.</span><button class="btn btn-secondary btn-sm" type="button" data-gr-sched-retry>Retry</button></div></div>`;
      wireTabs();
      container.querySelector('[data-gr-sched-retry]')?.addEventListener('click', renderSchedules);
      return;
    }
    const rows = schedules.map((s) => `
      <div class="card gr-reward">
        <div class="gr-reward-name">${escapeHtml(s.name || 'Schedule')} <span class="gr-chip ${s.enabled ? 'ok' : 'wait'}">${s.enabled ? 'On' : 'Paused'}</span></div>
        <div class="gr-muted">${escapeHtml(scheduleLabel(s))} · ${escapeHtml(s.timezone || 'UTC')} · ${(s.items || []).length} reward template${(s.items || []).length === 1 ? '' : 's'}</div>
        <div class="gr-muted">Next run: ${s.next_run_at ? escapeHtml(new Date(Number(s.next_run_at)).toLocaleString()) : '—'} · generated ${s.occurrence_count || 0} time${s.occurrence_count === 1 ? '' : 's'}</div>
        <div class="gr-btnrow">
          <button class="btn btn-secondary" type="button" data-gr-sched-toggle="${escapeHtml(s.id)}" data-enabled="${s.enabled ? '1' : '0'}">${s.enabled ? 'Pause' : 'Resume'}</button>
          <button class="btn btn-secondary" type="button" data-gr-sched-generate="${escapeHtml(s.id)}">Generate now</button>
          <button class="btn btn-secondary" type="button" data-gr-sched-more="${escapeHtml(s.id)}" aria-haspopup="menu" aria-expanded="false">⋯ More</button>
        </div>
      </div>`).join('');
    container.innerHTML = `<div class="gr-manage">
      ${header('Schedules')}
      ${tabsHtml()}
      <button class="btn btn-primary gr-wide" type="button" data-gr-sched-new>Create schedule</button>
      ${rows || '<div class="card"><p class="gr-muted" style="margin:0;">No schedules yet. Create one to generate reward campaigns automatically.</p></div>'}
      <p class="gr-field-hint">A schedule creates the campaign; announce it from the Rewards tab when you want it posted.</p>
    </div>`;
    wireTabs();
    container.querySelector('[data-gr-sched-new]')?.addEventListener('click', openScheduleSheet);
    container.querySelectorAll('[data-gr-sched-toggle]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const enabled = b.dataset.enabled !== '1';
      const out = await api(`${base()}/rewards/schedules/${encodeURIComponent(b.dataset.grSchedToggle)}/toggle`, {
        method: 'POST', body: JSON.stringify({ enabled }),
      });
      if (out) { toast(enabled ? 'Schedule resumed.' : 'Schedule paused.', 'success'); renderSchedules(); }
      else { b.disabled = false; toast('Could not update the schedule', 'error'); }
    }));
    container.querySelectorAll('[data-gr-sched-more]').forEach((b) => b.addEventListener('click', (ev) => {
      const s = schedules.find((x) => String(x.id) === String(b.dataset.grSchedMore));
      if (!s) return;
      moreMenu(ev.currentTarget, [{
        label: 'Delete',
        danger: true,
        onSelect: async () => {
          if (!(await showDestructiveConfirm({
            title: 'Delete this schedule?',
            bodyText: `"${s.name || 'Schedule'}" stops repeating. Rewards it already created stay until you delete them.`,
            confirmLabel: 'Delete schedule',
          }))) return;
          const out = await api(`${base()}/rewards/schedules/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
          if (out) { toast('Schedule deleted.', 'success'); renderSchedules(); }
          else { toast('Could not delete the schedule', 'error'); }
        },
      }]);
    }));
    container.querySelectorAll('[data-gr-sched-generate]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const out = await api(`${base()}/rewards/schedules/${encodeURIComponent(b.dataset.grSchedGenerate)}/generate`, { method: 'POST', body: JSON.stringify({}) });
      const made = out?.generated?.length || 0;
      if (made) { toast('The round was created.', 'success'); renderSchedules(); return; }
      b.disabled = false;
      if (out) toast(out.message || 'No new round was created.', 'info');
      else toast('Could not create the round. Try again.', 'error');
    }));
  }

  // ---- History tab: one card per past week ----
  async function renderHistory() {
    if (!stillActive()) return;
    container.innerHTML = `<div class="gr-manage">${header('History')}${tabsHtml()}
      <div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading history…</p></div></div>`;
    wireTabs();
    const res = await api(`${base()}/rewards/campaigns`);
    if (!stillActive()) return;
    const now = Date.now();
    const past = sortNewestFirst(
      (res?.campaigns || [])
        .filter((c) => c.status !== 'draft' && (['closed', 'completed', 'cancelled'].includes(c.status) || (c.closes_at && Number(c.closes_at) < now))),
      (c) => parseDateMs(c?.closes_at ?? c?.closesAt) ?? weekKeyMs(c?.week_key ?? c?.weekKey) ?? firstDateMs(c, ['created_at', 'createdAt', 'updated_at', 'updatedAt']),
      (c) => String(c?.id ?? '')
    );
    const details = await Promise.all(past.map((c) => api(`${base()}/rewards/campaigns/${encodeURIComponent(c.id)}`)));
    const ptsMaps = await loadPointsFor(past.map((c) => c.week_key));
    if (!stillActive()) return;
    const cards = past.map((c, i) => {
      const d = details[i];
      const claims = d?.claims || [];
      const items = (d?.items || []).map(({ item }) => `
        <div class="gr-hist-item"><div class="gr-reward-name">${escapeHtml(item.name)} <span class="gr-muted">${pointsOf(item).toLocaleString()}+ points · ${escapeHtml(item.quantity)} available</span></div>
        ${registeredHtml(item.id, claims, ptsMaps.get(c.week_key))}</div>`).join('') || '<p class="gr-muted">No rewards in this week.</p>';
      return `<div class="card gr-reward">
        <div class="gr-reward-top"><div>
          <div class="gr-reward-name">Rewards for ${escapeHtml(weekRangeText(c.week_key))} <span class="gr-chip wait">${escapeHtml(c.status)}</span></div>
          <div class="gr-muted">${c.closes_at ? `Closed ${escapeHtml(new Date(Number(c.closes_at)).toLocaleString())}` : ''}</div>
        </div><button class="btn btn-secondary btn-sm" type="button" data-gr-hist-csv="${escapeHtml(c.id)}">Download CSV</button></div>
        ${items}
      </div>`;
    }).join('');
    container.innerHTML = `<div class="gr-manage">${header('History')}${tabsHtml()}
      ${cards || '<div class="card"><p class="gr-muted" style="margin:0;">No finished weeks yet. Each week appears here once its rewards close.</p></div>'}</div>`;
    wireTabs();
    container.querySelectorAll('[data-gr-open-players]').forEach((b) => b.addEventListener('click', async () => { tab = 'players'; await load(); }));
    container.querySelectorAll('[data-gr-hist-csv]').forEach((b) => b.addEventListener('click', () => downloadCampaignCsv(b.dataset.grHistCsv)));
  }

  async function openScheduleSheet() {
    const handle = openOverlay({
      title: 'Create schedule',
      bodyHtml: `<div class="form-group"><label class="form-label" for="gr-sched-name">Schedule name</label>
          <input class="form-control" id="gr-sched-name" type="text" maxlength="80" placeholder="Weekly rewards"></div>
        <p class="field-hint"><b>Weekly schedule only.</b> Runs every Tuesday 00:00 UTC and closes Monday 15:00 UTC.</p>
        <div class="grid-2">
          <div class="form-group"><label class="form-label" for="gr-sched-reward">Reward name</label>
            <input class="form-control" id="gr-sched-reward" type="text" maxlength="80" placeholder="Jade Crate"></div>
          <div class="form-group"><label class="form-label" for="gr-sched-qty">How many</label>
            <input class="form-control" id="gr-sched-qty" type="number" min="1" value="5"></div>
        </div>
        <div class="form-group"><label class="form-label" for="gr-sched-points">Minimum points</label>
          <input class="form-control" id="gr-sched-points" type="number" min="0" value="1000"></div>
        <p class="field-hint">The schedule repeats weekly and auto-opens a campaign. Announce it from the Rewards tab.</p>`,
      confirmLabel: 'Create schedule',
      cancelLabel: 'Cancel',
      size: 'lg',
      onConfirm: async () => {
        const name = (handle.element.querySelector('#gr-sched-name')?.value || '').trim();
        const rewardName = (handle.element.querySelector('#gr-sched-reward')?.value || '').trim();
        const qty = Number(handle.element.querySelector('#gr-sched-qty')?.value || 0);
        const points = Number(handle.element.querySelector('#gr-sched-points')?.value || 0);
        if (!name || !rewardName || qty < 1 || points < 0) { toast('Fill the schedule name, reward name, quantity and points.', 'warning'); return false; }
        const cycle = currentCycleWindow();
        let first = cycle.start;
        if (first.getTime() <= Date.now()) first = new Date(first.getTime() + 7 * 86400000);
        const payload = {
          name,
          enabled: true,
          recurrence_type: 'weekly',
          recurrence_interval: 1,
          timezone: 'UTC',
          start_at: first.toISOString(),
          run_time: '00:00',
          duration_hours: 159,
          auto_open: true,
          allow_multiple_rewards: true,
          allow_waitlist: true,
          dataset_week_offset_weeks: -1,
          submission_deadline_weekday: 1,
          submission_deadline_time: '15:00',
          submission_deadline_timezone: 'UTC',
          items: [{
            name: rewardName,
            quantity: qty,
            criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: points }] },
          }],
        };
        const out = await api(`${base()}/rewards/schedules`, { method: 'POST', body: JSON.stringify(payload) });
        if (out) { toast('Schedule created.', 'success'); return true; }
        toast('Could not create the schedule', 'error');
        return false;
      },
    });
    if (await handle.promise) renderSchedules();
  }

  // ---- Players tab: one screen for the week's registered players ----
  // ---- Players tab: one screen for the week's registered players ----
  const nf = (n) => (n == null || n === '' ? '-' : Number(n).toLocaleString());
  const ptsOfRow = (p) => (p.last_week_activity != null ? p.last_week_activity : p.weekly_activity_table);
  const claimsOf = (uid) => state.claims.filter((c) => String(c.user_id) === String(uid));
  const itemName = (id) => state.entries.find((e) => e.item.id === id)?.item.name || 'Reward';
  // One hand-out place: each pill shows its reward and state in words.
  // Clicking a not-given pill marks it as given; a given pill can be undone.
  const rewardToggles = (p) => {
    const live = claimsOf(p.user_id).filter((c) => !GONE.includes(c.status));
    if (!live.length) return '';
    const btns = live.map((c) => {
      const given = GIVEN.includes(c.status);
      const name = itemName(c.reward_item_id);
      const text = given ? `✓ ${name}: Given` : `${name}: Mark as given`;
      const title = given ? `${name}: given. Click to undo given.` : `Mark as given: ${name}`;
      return `<button class="gr-ptoggle${given ? ' given' : ''}" type="button" data-gr-tgl="${escapeHtml(c.id)}" data-gr-give="${escapeHtml(c.id)}" data-gr-tgl-state="${given ? 'given' : 'open'}" aria-pressed="${given}" aria-label="${escapeHtml(title)}" title="${escapeHtml(title)}">${escapeHtml(text)}</button>`;
    }).join('');
    const countLabel = `Release all ${live.length} reward${live.length === 1 ? '' : 's'}`;
    const relBtn = `<button class="btn btn-ghost btn-sm" type="button" data-gr-prelease-all="${escapeHtml(p.user_id)}" data-gr-pname="${escapeHtml(p.ign_registered || p.user_id)}" data-gr-pcount="${live.length}" title="Release all rewards for this player if already given automatically in game">${countLabel}</button>`;
    return `<div class="gr-ptoggles" role="group" aria-label="Rewards for this player">${btns}${relBtn}</div>`;
  };

  async function renderPlayers() {
    if (!stillActive()) return;
    container.innerHTML = `<div class="gr-manage gr-wideview">
      ${header('Players')}
      ${tabsHtml()}
      <div class="gr-pl-controls">
        <select id="gr-pl-week" class="input" aria-label="Week"></select>
        <input id="gr-pl-search" class="input" type="search" placeholder="Search player" aria-label="Search player">
      </div>
      <div class="gr-pl-filters" id="gr-pl-filters"></div>
      <p class="gr-muted" id="gr-pl-summary">Loading…</p>
      <div id="gr-pl-checks"></div>
      <div id="gr-pl-list"></div>
    </div>`;
    wireTabs();
    void loadReportsToCheck();
    if (!pl.weeks.length) {
      const w = await api(`${base()}/activity/weeks`);
      if (!stillActive()) return;
      pl.weeks = sortNewestFirst(
        w?.weeks || [],
        (x) => weekKeyMs(x?.week_key ?? x?.weekKey) ?? firstDateMs(x, ['starts_at', 'created_at', 'updated_at', 'lockedAt']),
        (x) => String(x?.week_key ?? x?.weekKey ?? '')
      );
      pl.current = w?.current_week || null;
      // Open on the week the open rewards are judged on, otherwise on the
      // running week, even when it is still empty.
      if (!pl.week) pl.week = state.entries[0]?.campaign?.week_key || pl.current || pl.weeks[0]?.week_key || null;
      if (pl.current && !pl.weeks.some((x) => x.week_key === pl.current)) pl.weeks.unshift({ week_key: pl.current, players: 0 });
    }
    const sel = container.querySelector('#gr-pl-week');
    sel.innerHTML = pl.weeks.map((w) => `<option value="${escapeHtml(w.week_key)}"${w.week_key === pl.week ? ' selected' : ''}>${escapeHtml(weekText(w.week_key, pl.current))} · ${escapeHtml(w.players)} player${w.players === 1 ? "" : "s"}${w.locked ? ' · closed' : ''}</option>`).join('')
      || '<option value="">No weeks yet</option>';
    sel.addEventListener('change', () => { pl.week = sel.value; loadPlayers(); });
    const search = container.querySelector('#gr-pl-search');
    search.value = pl.search;
    search.addEventListener('input', () => { pl.search = search.value.trim().toLowerCase(); paintPlayers(); });
    await loadPlayers();
  }

  // After the upload deadline the points are final, so say what accepting did.
  const acceptedText = (counted) => {
    if (!counted || counted.open) return 'Screenshot accepted. It counts when the week closes.';
    return counted.added > 0
      ? `Screenshot accepted. ${counted.added} player${counted.added === 1 ? '' : 's'} added to that week.`
      : 'Screenshot accepted. The points of that week were already final, so nothing changed.';
  };

  // Screenshots that did not pass the automatic check wait here for a leader.
  async function loadReportsToCheck() {
    const data = await api(`${base()}/activity/reports?limit=100`);
    const box = container.querySelector('#gr-pl-checks');
    if (!stillActive() || !box) return;
    const waiting = (data?.reports || []).filter((r) => ['flagged', 'awaiting_confirm'].includes(r.status));
    if (!waiting.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="card" style="margin-bottom:12px;">
      <h4 class="gr-section" style="margin:0 0 6px;">Screenshots to check (${waiting.length})</h4>
      ${waiting.map((r) => {
        const v = r.verification || {};
        const who = v.claimed_ign || r.submitted_by || 'Unknown player';
        const why = Array.isArray(v.reasons) ? v.reasons.map((x) => String(x).replaceAll('_', ' ')).join(', ') : '';
        const id = escapeHtml(r.id);
        return `<div class="gr-pclaim"><span><b>${escapeHtml(who)}</b> · ${escapeHtml(weekRangeText(r.week_key))}${why ? ` · ${escapeHtml(why)}` : ''}</span>
          <span class="gr-btnrow"><button class="btn btn-secondary btn-sm" type="button" data-gr-check-shot="${id}">View</button>
          <button class="btn btn-primary btn-sm" type="button" data-gr-check-accept="${id}">Accept</button>
          <button class="btn btn-ghost btn-sm" type="button" data-gr-check-withdraw="${id}">Withdraw</button></span></div>`;
      }).join('')}
    </div>`;
    box.querySelectorAll('[data-gr-check-shot]').forEach((b) => b.addEventListener('click', () => openScreenshotLightbox(b.getAttribute('data-gr-check-shot'))));
    box.querySelectorAll('[data-gr-check-withdraw]').forEach((b) => b.addEventListener('click', () => withdrawReport(b.getAttribute('data-gr-check-withdraw'), b)));
    box.querySelectorAll('[data-gr-check-accept]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/activity/reports/${encodeURIComponent(b.getAttribute('data-gr-check-accept'))}/confirm`, { method: 'POST', body: JSON.stringify({}) });
      if (!stillActive()) return;
      if (res?.report) {
        toast(acceptedText(res.counted), 'success');
        await loadReportsToCheck();
        await loadPlayers();
      } else if (b.isConnected) b.disabled = false;
    }));
  }

  async function loadPlayers() {
    const box = container.querySelector('#gr-pl-list');
    if (!box) return;
    if (!pl.week) { box.innerHTML = '<div class="card"><p class="gr-muted" style="margin:0;">No weeks yet. Players appear after members upload screenshots.</p></div>'; container.querySelector('#gr-pl-summary').textContent = ''; return; }
    box.innerHTML = '<p class="gr-muted">Loading…</p>';
    const data = await api(`${base()}/activity/players?week=${encodeURIComponent(pl.week)}`);
    if (!stillActive()) return;
    pl.players = data?.players || [];
    pl.details = {};
    paintPlayers();
  }

  function paintPlayers() {
    if (!stillActive()) return;
    const box = container.querySelector('#gr-pl-list');
    if (!box) return;
    const live = (p) => claimsOf(p.user_id).filter((c) => !GONE.includes(c.status));
    const wantsList = (p) => live(p).filter((c) => !GIVEN.includes(c.status));
    const givenList = (p) => live(p).filter((c) => GIVEN.includes(c.status));
    const uploaded = (p) => Boolean(p.evidence?.ownUpload);
    // Verified = they sent their own screenshot + OCR data to the server
    // directly (ownVerified), not captured indirectly from others'
    // screenshots. Unverified = everyone else: uploaded but failed the
    // identity check, or never uploaded their own image yet (data still
    // present from others' screenshots).
    const verified = (p) => Boolean(p.evidence?.ownVerified);
    const unverified = (p) => !verified(p);
    const all = pl.players;
    // Left = verified players who still have a reward to hand out.
    const leftToReward = (p) => verified(p) && wantsList(p).length > 0;
    // Given = ALL their rewards given (at least one claim, none left).
    const allGiven = (p) => givenList(p).length > 0 && wantsList(p).length === 0;
    const counts = { all: all.length, left: all.filter(leftToReward).length, given: all.filter(allGiven).length, unverified: all.filter(unverified).length };
    container.querySelector('#gr-pl-summary').textContent = `${all.length} player${all.length === 1 ? '' : 's'} · ${counts.left} left to reward · ${counts.given} given · ${counts.unverified} unverified`;
    // Until a leader picks a filter: whoever still gets a reward, otherwise everyone.
    const filter = pl.filter || (counts.left ? 'left' : 'all');
    const f = container.querySelector('#gr-pl-filters');
    const chip = (id, label, n) => `<button class="gr-fchip${filter === id ? ' on' : ''}" type="button" data-gr-filter="${id}">${label} ${n}</button>`;
    f.innerHTML = chip('all', 'All', counts.all) + chip('left', 'Left', counts.left) + chip('given', 'Given', counts.given) + chip('unverified', 'Unverified', counts.unverified);
    f.querySelectorAll('[data-gr-filter]').forEach((b) => b.addEventListener('click', () => { pl.filter = b.getAttribute('data-gr-filter'); paintPlayers(); }));
    let list = all;
    if (filter === 'left') list = list.filter(leftToReward);
    if (filter === 'given') list = list.filter(allGiven);
    if (filter === 'unverified') list = list.filter(unverified);
    if (pl.search) list = list.filter((p) => String(p.ign_registered || '').toLowerCase().includes(pl.search));
    list = [...list].sort((a, b) => (Number(ptsOfRow(b)) || 0) - (Number(ptsOfRow(a)) || 0));
    if (!all.length) {
      box.innerHTML = `<div class="card"><p class="gr-muted" style="margin:0;">No saved points for ${escapeHtml(weekRangeText(pl.week))} yet. Players appear here once members upload their screenshot.</p></div>`;
      return;
    }
    if (!list.length) {
      box.innerHTML = '<div class="card"><p class="gr-muted" style="margin:0 0 8px;">No players match.</p><button class="btn btn-secondary btn-sm" type="button" data-gr-reset-filters>Clear search and filters</button></div>';
      box.querySelector('[data-gr-reset-filters]')?.addEventListener('click', () => {
        pl.search = '';
        pl.filter = 'all';
        const s = container.querySelector('#gr-pl-search');
        if (s) s.value = '';
        paintPlayers();
      });
      return;
    }
    box.innerHTML = list.map((p, i) => {
      const want = wantsList(p).length;
      const given = givenList(p).length;
      // Only facts a leader acts on: uploaded it themselves, passed the
      // identity check, asked for rewards, and how many were handed out.
      const chips = [
        uploaded(p) ? '<span class="gr-chip ok">✓ uploaded</span>' : '<span class="gr-chip wait">from others\' screenshot</span>',
        uploaded(p) ? (p.evidence?.ownVerified ? '<span class="gr-chip ok">✓ verified</span>' : '<span class="gr-chip warn">not verified</span>') : '',
        p.membershipStatus === 'pending' ? '<span class="gr-chip warn">wants to join</span>' : p.membershipStatus === 'rejected' ? '<span class="gr-chip warn">declined</span>' : '',
        want ? `<span class="gr-chip warn">wants ${want} reward${want === 1 ? '' : 's'}</span>` : '',
        given ? `<span class="gr-chip ok">✓ ${given} rewarded</span>` : '',
      ].join('');
      return `<div class="card gr-player" data-gr-player="${escapeHtml(p.user_id)}">
        <div class="gr-prow">
          <span class="gr-rank">${i + 1}</span>
          <span class="gr-pname"><b>${escapeHtml(p.ign_registered || p.user_id)}</b><span class="gr-muted">${escapeHtml(p.position || '-')} · Lv ${escapeHtml(p.level ?? '-')}</span><span class="gr-pchips">${chips}</span></span>
          ${rewardToggles(p)}
          <span class="gr-ppts"><b>${escapeHtml(nf(ptsOfRow(p)))}</b><span class="gr-muted">points</span>
            <button class="gr-pexpand" type="button" data-gr-expand="${escapeHtml(p.user_id)}" aria-expanded="false" aria-label="Show player details" title="Show player details" style="width:auto;padding:0 8px;gap:4px;"><span data-gr-expand-label>Details</span><span aria-hidden="true" data-gr-expand-caret>▾</span></button>
            <button class="gr-pexpand" type="button" data-gr-player-more="${escapeHtml(p.user_id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for player" title="More actions" style="width:auto;padding:0 8px;gap:4px;">⋯ More</button>
          </span>
        </div>
        <div class="gr-pdetail" hidden></div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-gr-expand]').forEach((b) => b.addEventListener('click', () => toggleDetail(b)));
    box.querySelectorAll('[data-gr-player-more]').forEach((b) => b.addEventListener('click', async () => {
      const uid = b.getAttribute('data-gr-player-more');
      b.disabled = true;
      const reportId = await playerReportId(uid);
      b.disabled = false;
      if (!stillActive() || !b.isConnected) return;
      moreMenu(b, [
        { label: 'View screenshot', disabled: !reportId, onSelect: () => openScreenshotLightbox(reportId) },
        { label: 'Re-run OCR', disabled: !reportId, onSelect: () => rerunOcrReport(reportId, null) },
        { label: 'Withdraw report', danger: true, disabled: !reportId, onSelect: () => withdrawReport(reportId, null) },
      ]);
    }));
    box.querySelectorAll('[data-gr-tgl]').forEach((b) => b.addEventListener('click', async () => {
      const given = b.getAttribute('data-gr-tgl-state') === 'given';
      const id = b.getAttribute('data-gr-tgl');
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(id)}/${given ? 'undistribute' : 'distribute'}`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast(given ? 'Marked as not given.' : 'Marked as given.', 'success'); await load(); }
      else { b.disabled = false; toast(res?.error || 'Could not change the reward', 'error'); }
    }));
    box.querySelectorAll('[data-gr-prelease-all]').forEach((b) => b.addEventListener('click', async () => {
      const uid = b.getAttribute('data-gr-prelease-all');
      const pname = b.getAttribute('data-gr-pname') || 'this player';
      const playerClaims = claimsOf(uid).filter((c) => !GONE.includes(c.status));
      if (!playerClaims.length) return;
      if (!(await showOverlayConfirm({
        title: `Release ${pname}'s ${playerClaims.length === 1 ? 'reward' : `${playerClaims.length} rewards`}?`,
        bodyText: 'Use this when they already got the reward automatically in-game so you no longer need to monitor them here.',
        confirmLabel: playerClaims.length === 1 ? 'Release reward' : `Release all ${playerClaims.length} rewards`,
        variant: 'sheet',
      }))) return;
      b.disabled = true;
      let failed = false;
      for (const c of playerClaims) {
        const res = await api(`${base()}/rewards/claims/${encodeURIComponent(c.id)}/release`, { method: 'POST', body: JSON.stringify({}) });
        if (!res) failed = true;
      }
      if (!failed) { toast('Released.', 'success'); await load(); }
      else { b.disabled = false; toast('Could not release all rewards.', 'error'); await load(); }
    }));
  }

  async function playerReportId(uid) {
    if (!pl.details[uid]) {
      try {
        pl.details[uid] = await api(`${base()}/activity/players/${encodeURIComponent(uid)}/detail?week=${encodeURIComponent(pl.week)}`);
      } catch {
        pl.details[uid] = null;
      }
    }
    if (!stillActive()) return null;
    const d = pl.details[uid] || {};
    const reports = (d.reports || []).filter((r) => r.hasImage);
    return reports[0]?.reportId || null;
  }

  function openScreenshotLightbox(reportId) {
    if (!reportId) return;
    const lb = document.createElement('div');
    lb.className = 'gr-lightbox';
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.setAttribute('aria-label', 'Guild screenshot');
    const opener = document.activeElement;
    lb.innerHTML = `<button class="btn btn-secondary" type="button" data-gr-lb-close aria-label="Close screenshot" style="position:absolute;top:14px;right:14px;z-index:1;">Close</button>
      <img alt="Guild screenshot" src="${base()}/activity/reports/${encodeURIComponent(reportId)}/image">`;
    const closeLightbox = () => {
      document.removeEventListener('keydown', onKey);
      lb.remove();
      if (opener?.isConnected) opener.focus?.();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
    };
    // Screenshots uploaded before the backup fix may be gone after a server
    // restart; say so instead of showing a broken image icon.
    lb.querySelector('img').addEventListener('error', () => {
      const msg = document.createElement('div');
      msg.className = 'card gr-lightbox-msg';
      msg.innerHTML = '<b>Screenshot not available</b><p class="gr-muted" style="margin:6px 0 0;">The image file was lost when the server restarted. The numbers read from it are still saved.</p>';
      lb.querySelector('img')?.remove();
      lb.appendChild(msg);
    }, { once: true });
    lb.addEventListener('click', (e) => { if (e.target === lb) closeLightbox(); });
    lb.querySelector('[data-gr-lb-close]')?.addEventListener('click', closeLightbox);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(lb);
    lb.querySelector('[data-gr-lb-close]')?.focus();
  }

  async function rerunOcrReport(reportId, button) {
    if (!reportId) return;
    if (!(await showOverlayConfirm({
      title: 'Re-run OCR on this report?',
      bodyText: 'The server reads the stored screenshot again and compares it with the saved rows. The report id does not change.',
      confirmLabel: 'Re-run OCR',
      variant: 'sheet',
    }))) return;
    if (button) button.disabled = true;
    const res = await api(`${base()}/activity/reports/${encodeURIComponent(reportId)}/audit-reocr`, { method: 'POST', body: JSON.stringify({}) });
    if (button && button.isConnected) button.disabled = false;
    if (!res) { toast('Could not re-run OCR', 'error'); return; }
    const audit = res.audit || {};
    const differences = (audit.mismatches || []).length;
    if (audit.status === 'match') toast('Read again: every saved row matches.', 'success');
    else if (audit.status === 'mismatch') toast(`Read again: ${differences} ${differences === 1 ? 'difference' : 'differences'} found.`, 'warning');
    else if (audit.status === 'image_unavailable') toast('The stored screenshot is unavailable.', 'error');
    else toast('The screenshot could not be read again.', 'warning');
  }

  async function withdrawReport(reportId, button) {
    if (!reportId) return;
    if (!(await showDestructiveConfirm({
      title: 'Withdraw this report?',
      bodyText: 'This screenshot report is marked withdrawn and no longer counts as the player\'s upload. The player can upload a new screenshot.',
      losses: ['The rows read from this screenshot', 'The screenshot as this player\'s evidence for the week'],
      confirmLabel: 'Withdraw report',
      variant: 'sheet',
    }))) return;
    if (button) button.disabled = true;
    const res = await api(`${base()}/activity/reports/${encodeURIComponent(reportId)}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Withdrawn by an admin from Manage > Rewards' }),
    });
    if (res) { toast('Report withdrawn.', 'success'); if (stillActive()) await load(); }
    else if (button && button.isConnected) { button.disabled = false; toast(res?.error || 'Could not withdraw the report', 'error'); }
    else toast(res?.error || 'Could not withdraw the report', 'error');
  }

  async function toggleDetail(btn) {
    const uid = btn.getAttribute('data-gr-expand');
    const card = btn.closest('.gr-player');
    const det = card.querySelector('.gr-pdetail');
    const open = det.hidden;
    det.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Hide player details' : 'Show player details');
    btn.title = open ? 'Hide player details' : 'Show player details';
    const lbl = btn.querySelector('[data-gr-expand-label]');
    if (lbl) lbl.textContent = open ? 'Hide details' : 'Details';
    const caret = btn.querySelector('[data-gr-expand-caret]');
    if (caret) caret.style.transform = open ? 'rotate(180deg)' : '';
    btn.style.borderColor = open ? 'var(--accent)' : '';
    btn.style.color = open ? 'var(--accent)' : '';
    if (!open) return;
    const p = pl.players.find((x) => String(x.user_id) === String(uid)) || {};
    det.innerHTML = '<p class="gr-muted">Loading…</p>';
    if (!pl.details[uid]) pl.details[uid] = await api(`${base()}/activity/players/${encodeURIComponent(uid)}/detail?week=${encodeURIComponent(pl.week)}`);
    if (!stillActive() || !det.isConnected) return;
    const d = pl.details[uid] || {};
    pl.history = pl.history || {};
    if (!pl.history[uid]) pl.history[uid] = await api(`${base()}/activity/players/${encodeURIComponent(uid)}/history?weeks=12`);
    if (!stillActive() || !det.isConnected) return;
    const h = pl.history[uid] || { summary: {}, weeks: [] };
    const hs = h.summary || {};
    const hw = [...(h.weeks || [])].reverse();
    const hmax = Math.max(1, ...hw.map((w) => Number(w.points) || 0));
    const trendTxt = hs.trend == null ? '' : ` · ${hs.trend >= 0 ? '▲' : '▼'} ${nf(Math.abs(hs.trend))} vs last week`;
    const historyHtml = hw.length ? `
      <h4 class="gr-section" style="margin:12px 0 6px;">Weekly history (private to leaders)</h4>
      <div class="gr-muted" style="font-size:13px;margin-bottom:6px;">${hs.weeks_tracked} week${hs.weeks_tracked === 1 ? '' : 's'} tracked · avg ${escapeHtml(nf(hs.avg_points))} · best ${escapeHtml(nf(hs.best_points))}${trendTxt}${hs.inactive_streak >= 2 ? ` · ⚠ ${hs.inactive_streak} inactive weeks in a row` : ''}${hs.level_gain ? ` · Lv ${hs.level_gain > 0 ? '+' : ''}${hs.level_gain}` : ''}</div>
      <div style="display:flex;align-items:flex-end;gap:3px;height:48px;margin-bottom:8px;" aria-hidden="true">${hw.map((w) => `<span title="${escapeHtml(weekRangeText(w.week_key))}: ${escapeHtml(nf(w.points))}" style="flex:1;min-width:4px;background:var(--accent);opacity:${w.own_screenshot ? 1 : 0.45};height:${Math.max(3, Math.round(((Number(w.points) || 0) / hmax) * 100))}%;border-radius:3px 3px 0 0;"></span>`).join('')}</div>
      ${[...hw].reverse().map((w) => `<div class="gr-pclaim"><span><b>${escapeHtml(weekRangeText(w.week_key))}</b> · ${escapeHtml(nf(w.points))} pts${w.rank ? ` · #${escapeHtml(w.rank)}` : ''}${w.level != null ? ` · Lv ${escapeHtml(w.level)}` : ''}${w.hero_realm_clears != null ? ` · ${escapeHtml(w.hero_realm_clears)} clears` : ''}</span>
        <span class="gr-chip ${w.own_screenshot ? 'ok' : 'wait'}">${w.own_screenshot ? 'Own screenshot' : (w.other_submitters ? `From ${w.other_submitters} other player${w.other_submitters === 1 ? '' : 's'}` : 'From others\' screenshots')}</span></div>`).join('')}
      <p class="gr-muted" style="font-size:12px;margin:6px 0 0;">Faded bars = no screenshot from this player; numbers recovered from other members' screenshots.</p>` : '';
    const reports = (d.reports || []).filter((r) => r.hasImage);
    const mine = claimsOf(uid);
    const claimRow = (c) => {
      const st = c.status;
      const chip = GIVEN.includes(st) ? '<span class="gr-chip ok">✓ Given</span>'
        : st === 'reserved' || st === 'pending_confirmation' ? '<span class="gr-chip wait">Qualifies · not given yet</span>'
          : st === 'applied' ? (c.eligibility_snapshot?.requires_leader_confirmation
            ? '<span class="gr-chip warn">Needs leader check · not given yet</span>'
            : '<span class="gr-chip wait">Asked · not given yet</span>')
            : st === 'not_eligible' ? '<span class="gr-chip warn">Not qualified yet</span>'
              : st === 'waitlisted' ? `<span class="gr-chip warn">${c.queue_kind === 'standby' ? 'Standby' : 'Waitlist'}</span>`
                : `<span class="gr-chip wait">${escapeHtml(st)}</span>`;
      const toggleBtn = GIVABLE.includes(st)
        ? `<button class="btn btn-primary btn-sm" type="button" data-gr-pgive="${escapeHtml(c.id)}">Mark as given</button>`
        : GIVEN.includes(st) ? `<button class="btn btn-ghost btn-sm" type="button" data-gr-pundo="${escapeHtml(c.id)}">Undo given</button>` : '';
      const relBtn = !GONE.includes(st) ? `<button class="btn btn-ghost btn-sm" type="button" data-gr-release="${escapeHtml(c.id)}">Release this reward</button>` : '';
      const action = (toggleBtn || relBtn) ? `<span class="gr-btnrow">${toggleBtn}${relBtn}</span>` : '';
      return `<div class="gr-pclaim"><span><b>${escapeHtml(itemName(c.reward_item_id))}</b> ${chip}</span>${action}</div>`;
    };
    det.innerHTML = `
      <div class="gr-pstats gr-muted">Rank ${escapeHtml(p.activity_rank ?? '-')} · Hero clears ${escapeHtml(p.hero_realm_clears ?? '-')}${(p.consensus_flags || []).length ? ` · ⚠ ${escapeHtml(p.consensus_flags.join(', '))}` : ''}</div>
      ${ocrProfileHtml(p)}
      ${historyHtml}
      <h4 class="gr-section" style="margin:12px 0 6px;">Rewards they chose</h4>
      ${mine.length ? mine.map(claimRow).join('') : '<p class="gr-muted" style="margin:0;">None yet.</p>'}
      <div class="gr-btnrow" style="margin-top:12px;">
        ${reports.length ? `<button class="btn btn-secondary" type="button" data-gr-shot="${escapeHtml(reports[0].reportId)}">View screenshot</button>
          <button class="btn btn-secondary" type="button" data-gr-reocr="${escapeHtml(reports[0].reportId)}">Re-run OCR</button>
          <button class="btn btn-ghost" type="button" data-gr-withdraw="${escapeHtml(reports[0].reportId)}" style="color:var(--danger);">Withdraw report</button>` : '<span class="gr-muted">No screenshot saved.</span>'}
      </div>`;
    det.querySelector('[data-gr-shot]')?.addEventListener('click', (ev) => {
      openScreenshotLightbox(ev.currentTarget.getAttribute('data-gr-shot'));
    });
    det.querySelector('[data-gr-reocr]')?.addEventListener('click', (ev) => {
      rerunOcrReport(ev.currentTarget.getAttribute('data-gr-reocr'), ev.currentTarget);
    });
    det.querySelector('[data-gr-withdraw]')?.addEventListener('click', (ev) => {
      withdrawReport(ev.currentTarget.getAttribute('data-gr-withdraw'), ev.currentTarget);
    });
    det.querySelectorAll('[data-gr-pgive]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.getAttribute('data-gr-pgive'))}/distribute`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Marked as given.', 'success'); await load(); } else b.disabled = false;
    }));
    det.querySelectorAll('[data-gr-pundo]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.getAttribute('data-gr-pundo'))}/undistribute`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Marked as not given.', 'success'); await load(); } else b.disabled = false;
    }));
    wireClaimActions(det, load);
  }

  function renderForm(entry) {
    if (!stillActive()) return;
    const editing = Boolean(entry);
    const item = entry?.item;
    const locked = editing && activeOf(entry.counts) > 0;
    const minQty = editing ? reservedOf(entry.counts) : 1;
    // Dates belong to the whole round. Editing shows that round's window;
    // adding keeps the running round's window so a second reward does not
    // silently move it.
    const round = entry?.campaign
      || state.entries.find((e) => e.campaign.status === 'open')?.campaign
      || state.entries.find((e) => e.campaign.status === 'draft')?.campaign
      || null;
    const cycle = currentCycleWindow();
    const startMs = Number(round?.opens_at) || cycle.start.getTime();
    const endMs = Number(round?.closes_at) || Number(ctx.defaultDeadlineMs) || cycle.end.getTime();
    container.innerHTML = `<div class="gr-manage">
      ${header(editing ? 'Edit reward' : 'Add reward')}
      <label class="gr-field">Reward name
        <input id="gr-f-name" class="input" type="text" maxlength="80" value="${escapeHtml(item?.name || '')}" placeholder="Mystic Chest"></label>
      <label class="gr-field">${editing && minQty ? `How many (at least ${minQty}, already reserved)` : 'How many'}
        <input id="gr-f-qty" class="input" type="number" min="${Math.max(1, minQty)}" value="${escapeHtml(item?.quantity || 5)}"></label>
      <label class="gr-field">${locked ? 'Minimum points (locked)' : 'Minimum points'}
        <input id="gr-f-points" class="input" type="number" min="0" value="${editing ? pointsOf(item) : 0}" ${locked ? 'disabled' : ''}></label>
      ${locked
        ? '<p class="gr-muted">Points can\'t change once someone has reserved. Copy the reward to use a new rule.</p>'
        : '<p class="gr-ok" id="gr-f-qualify" aria-live="polite">&nbsp;</p>'}
      <label class="gr-field">Event start
        <input id="gr-f-start" class="input" type="datetime-local" value="${toLocalInput(new Date(startMs))}"></label>
      <label class="gr-field">Event end
        <input id="gr-f-end" class="input" type="datetime-local" value="${toLocalInput(new Date(endMs))}"></label>
      <p class="gr-muted">Players can register between these times.${editing ? ' This updates the whole round, for every reward in it.' : ''}</p>
      ${editing ? '' : `<label class="gr-pick"><input type="checkbox" id="gr-f-repeat" checked><span>Repeat every week</span></label>
      <p class="gr-muted" id="gr-f-repeat-hint">This week's reward is added now, then a new round opens every week at the same start and end time you picked above. Untick for a one-time reward.</p>`}
      <button class="btn btn-primary gr-wide" type="button" data-gr-save>${editing ? 'Save changes' : 'Save reward'}</button>
      <button class="btn btn-secondary gr-wide" type="button" data-gr-cancel>Cancel</button>
    </div>`;

    const $f = (id) => container.querySelector(id);
    $f('[data-gr-cancel]')?.addEventListener('click', renderList);

    let timer = null;
    let seq = 0;
    function refreshCount() {
      const el = $f('#gr-f-qualify');
      if (!el) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const points = Number($f('#gr-f-points').value);
        if (!Number.isFinite(points) || points < 0) { el.innerHTML = '&nbsp;'; return; }
        const mine = ++seq;
        const res = await api(`${base()}/rewards/preview-eligible`, {
          method: 'POST',
          body: JSON.stringify({ criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: points }] } }),
        });
        if (mine !== seq || !el.isConnected) return;
        el.textContent = res ? `${res.eligible} member${res.eligible === 1 ? ' qualifies' : 's qualify'}` : '';
      }, 300);
    }
    $f('#gr-f-points')?.addEventListener('input', refreshCount);
    refreshCount();

    $f('[data-gr-save]')?.addEventListener('click', async (ev) => {
      const name = $f('#gr-f-name').value.trim();
      const qty = Number($f('#gr-f-qty').value);
      const points = Number($f('#gr-f-points').value);
      const startAt = $f('#gr-f-start')?.value ? new Date($f('#gr-f-start').value).getTime() : NaN;
      const endAt = $f('#gr-f-end')?.value ? new Date($f('#gr-f-end').value).getTime() : NaN;
      if (!name) { toast('Enter a reward name.', 'warning'); return; }
      if (!Number.isInteger(qty) || qty < Math.max(1, minQty)) { toast(`How many must be at least ${Math.max(1, minQty)}.`, 'warning'); return; }
      if (!Number.isFinite(points) || points < 0) { toast('Enter the minimum points.', 'warning'); return; }
      if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) { toast('Choose the event start and event end date and time.', 'warning'); return; }
      if (endAt <= startAt) { toast('Event end must be after event start.', 'warning'); return; }
      const btn = ev.currentTarget;
      btn.disabled = true;
      let ok = false;
      if (editing) {
        const patch = { name, quantity: qty };
        if (!locked) {
          const conditions = JSON.parse(JSON.stringify(item.criteria?.conditions || []));
          const idx = conditions.findIndex((c) => POINT_FIELDS.includes(c.field));
          if (idx >= 0) conditions[idx] = { ...conditions[idx], value: points };
          else conditions.unshift({ field: 'last_week_activity', op: '>=', value: points });
          patch.criteria = { logic: item.criteria?.logic || 'AND', conditions };
        }
        const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(entry.campaign.id)}/items/${encodeURIComponent(item.id)}`, {
          method: 'PATCH', body: JSON.stringify(patch),
        });
        ok = Boolean(res);
        if (ok) {
          const dates = await api(`${base()}/rewards/campaigns/${encodeURIComponent(entry.campaign.id)}`, {
            method: 'PATCH', body: JSON.stringify({ opensAt: startAt, closesAt: endAt }),
          });
          if (dates) toast('Reward and event dates updated.', 'success');
          else toast('Reward updated, but the event dates could not be saved.', 'warning');
        }
      } else {
        const repeats = Boolean($f('#gr-f-repeat')?.checked);
        // The reward shows up for this week right away; the repeat then
        // creates the same reward for every following week at the same times.
        ok = await createReward({ name, points, qty, deadlineMs: endAt, startsAtMs: startAt, repeatOpts: null });
        if (ok && repeats) {
          ok = await createReward({
            name, points, qty, deadlineMs: endAt, startsAtMs: startAt,
            repeatOpts: { repeat: '1week', startsAtMs: startAt, endsAtMs: endAt },
          });
        }
      }
      btn.disabled = false;
      if (ok) load();
    });
  }

  function toLocalInput(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  await load();
}
