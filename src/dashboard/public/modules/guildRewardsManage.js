// Guild Rewards: leader (manage) view. Simple three-part flow:
// Add rewards -> Close week -> Hand out. All permission checks are
// enforced by the server; this view is only shown to admins.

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

export async function openManage(ctx) {
  const { container, guildId, base, api, toast, escapeHtml, guildName, createReward, onBack } = ctx;
  let state = { entries: [], claims: [], requests: [] };
  let tab = ctx.tab === 'players' ? 'players' : 'rewards';
  let pl = { week: null, weeks: [], players: [], search: '', filter: 'all', details: {} };

  async function load() {
    container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading…</p></div>';
    const lists = await Promise.all(['draft', 'open', 'distributing'].map((st) => api(`${base()}/rewards/campaigns?status=${st}`)));
    const campaigns = lists.flatMap((r) => r?.campaigns || []);
    const details = await Promise.all(campaigns.map((c) => api(`${base()}/rewards/campaigns/${encodeURIComponent(c.id)}`)));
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
    state = { entries, claims, requests: reqRes?.memberships || [] };
    if (tab === 'players') renderPlayers(); else renderList();
  }

  function header(title, sub) {
    return `<div class="page-header"><div>
      <p class="gr-muted">${escapeHtml(guildName)} · Leader</p>
      <h2 style="margin:2px 0 0;">${escapeHtml(title)}</h2>${sub || ''}
    </div>
    <button class="btn btn-secondary btn-back" type="button" data-gr-back>Back</button></div>`;
  }

  function tabsHtml() {
    const t = (id, label) => `<button class="gr-tab${tab === id ? ' on' : ''}" type="button" data-gr-tab="${id}">${label}</button>`;
    return `<div class="gr-tabs">${t('rewards', 'Rewards')}${t('players', 'Players')}</div>`;
  }

  function wireTabs() {
    container.querySelectorAll('[data-gr-tab]').forEach((b) => b.addEventListener('click', () => {
      const next = b.getAttribute('data-gr-tab');
      if (next === tab) return;
      tab = next;
      if (tab === 'players') renderPlayers(); else renderList();
    }));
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

  function stepLine(step) {
    const mk = (n, label) => `<span class="gr-step${step === n ? ' on' : step > n ? ' done' : ''}">${step > n ? '✓ ' : step === n ? `${n} ` : ''}${label}</span>`;
    return `<div class="gr-steps">${mk(1, 'Add rewards')}${mk(2, 'Close week')}${mk(3, 'Hand out')}</div>`;
  }

  function renderList() {
    const toGive = state.claims.filter((c) => c.status === 'reserved');
    const given = state.claims.filter((c) => ['distributed', 'received'].includes(c.status)).length;
    const step = toGive.length ? 3 : state.entries.length ? 2 : 1;
    const nameOf = (id) => state.entries.find((e) => e.item.id === id)?.item.name || 'Reward';

    const requestsHtml = state.requests.length
      ? `<div class="card gr-row-card"><span>${state.requests.length} member${state.requests.length === 1 ? '' : 's'} waiting to join</span>
          <button class="btn btn-secondary" type="button" data-gr-toggle-req>Review</button></div>
         <div class="card" data-gr-req-list hidden>${state.requests.map((m) => `
           <div class="gr-row-card" style="padding:6px 0;"><span>${escapeHtml(m.ign_snapshot || m.user_id)}</span>
             <span class="gr-btnrow"><button class="btn btn-primary" type="button" data-gr-review="${escapeHtml(m.user_id)}" data-approve="1">Accept</button>
             <button class="btn btn-secondary" type="button" data-gr-review="${escapeHtml(m.user_id)}" data-approve="0">Reject</button></span></div>`).join('')}</div>`
      : '';

    const rewardsHtml = state.entries.length
      ? state.entries.map((e) => `
        <div class="card gr-reward">
          <div class="gr-reward-name">${escapeHtml(e.item.name)}${e.item.status === 'paused' ? ' <span class="badge badge-warning">Paused</span>' : ''}</div>
          <div class="gr-muted">${pointsOf(e.item).toLocaleString()} points · <b>${Math.max(0, Number(e.item.quantity) - reservedOf(e.counts))} left</b> (${reservedOf(e.counts)} of ${escapeHtml(e.item.quantity)} taken)${(() => { const w = state.claims.filter((c) => c.reward_item_id === e.item.id && c.status === 'not_eligible').length; return w ? ` · ${w} want it, not qualified yet` : ''; })()}</div>
          <div class="gr-btnrow">
            <button class="btn btn-secondary" type="button" data-gr-edit="${escapeHtml(e.item.id)}">Edit</button>
            <button class="btn btn-secondary" type="button" data-gr-copy="${escapeHtml(e.item.id)}">Copy</button>
            <button class="btn btn-secondary" type="button" data-gr-pause="${escapeHtml(e.item.id)}">${e.item.status === 'paused' ? 'Resume' : 'Pause'}</button>
          </div>
        </div>`).join('')
      : '<div class="card"><p class="gr-muted" style="margin:0;">No rewards yet. Add your first reward to get started.</p></div>';

    const doneClaims = state.claims.filter((c) => ['distributed', 'received'].includes(c.status));
    const claimCard = (c, done) => `
      <div class="card gr-reward"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="gr-reward-name">${escapeHtml(c.ign_registered || c.user_id)}</span>
          ${done ? '<span class="gr-chip ok">✓ Awarded</span>' : '<span class="gr-chip wait">Not yet</span>'}</div>
        <div class="gr-muted">${escapeHtml(nameOf(c.reward_item_id))}</div>
        ${done ? '' : `<div class="gr-btnrow">
          <button class="btn btn-primary" type="button" data-gr-give="${escapeHtml(c.id)}">Mark as awarded</button>
          <button class="btn btn-secondary" type="button" data-gr-release="${escapeHtml(c.id)}">Release</button>
        </div>`}</div>`;
    const handOutHtml = toGive.length || given
      ? `<h3 class="gr-section">Reward list</h3>
         <p class="gr-muted">${given} of ${given + toGive.length} awarded</p>
         ${toGive.map((c) => claimCard(c, false)).join('')}
         ${doneClaims.map((c) => claimCard(c, true)).join('')}`
      : '';

    container.innerHTML = `<div class="gr-manage">
      ${header('Rewards')}
      ${tabsHtml()}
      ${stepLine(step)}
      ${requestsHtml}
      <button class="btn btn-primary gr-wide" type="button" data-gr-add>+ Add reward</button>
      ${rewardsHtml}
      ${state.entries.length ? '<button class="btn btn-secondary gr-wide" type="button" data-gr-close-week>Close week</button>' : ''}
      ${handOutHtml}
    </div>`;
    wireList();
  }

  function wireList() {
    const q = (sel) => container.querySelector(sel);
    wireTabs();
    q('[data-gr-back]')?.addEventListener('click', onBack);
    q('[data-gr-add]')?.addEventListener('click', () => renderForm(null));
    q('[data-gr-toggle-req]')?.addEventListener('click', () => { const l = q('[data-gr-req-list]'); if (l) l.hidden = !l.hidden; });
    container.querySelectorAll('[data-gr-review]').forEach((b) => b.addEventListener('click', async () => {
      const res = await api(`${base()}/rewards/memberships/${encodeURIComponent(b.dataset.grReview)}/review`, {
        method: 'POST', body: JSON.stringify({ approve: b.dataset.approve === '1' }),
      });
      if (res) { toast(b.dataset.approve === '1' ? 'Member accepted.' : 'Request rejected.', 'success'); load(); }
    }));
    const entryOf = (id) => state.entries.find((e) => e.item.id === id);
    container.querySelectorAll('[data-gr-edit]').forEach((b) => b.addEventListener('click', () => renderForm(entryOf(b.dataset.grEdit))));
    container.querySelectorAll('[data-gr-copy]').forEach((b) => b.addEventListener('click', async () => {
      const e = entryOf(b.dataset.grCopy);
      if (!e) return;
      const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(e.campaign.id)}/items`, {
        method: 'POST',
        body: JSON.stringify({ name: `${e.item.name} (copy)`, quantity: e.item.quantity, description: e.item.description || undefined, criteria: e.item.criteria }),
      });
      if (res) { toast('Reward copied.', 'success'); load(); }
    }));
    container.querySelectorAll('[data-gr-pause]').forEach((b) => b.addEventListener('click', async () => {
      const e = entryOf(b.dataset.grPause);
      if (!e) return;
      const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(e.campaign.id)}/items/${encodeURIComponent(e.item.id)}`, {
        method: 'PATCH', body: JSON.stringify({ status: e.item.status === 'paused' ? 'active' : 'paused' }),
      });
      if (res) load();
    }));
    q('[data-gr-close-week]')?.addEventListener('click', async () => {
      const res = await api(`${base()}/activity/weekly/build-lock`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Week closed. Players can reserve now.', 'success'); load(); }
    });
    container.querySelectorAll('[data-gr-give]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.dataset.grGive)}/distribute`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Marked as given.', 'success'); load(); } else b.disabled = false;
    }));
    container.querySelectorAll('[data-gr-release]').forEach((b) => b.addEventListener('click', async () => {
      if (!window.confirm('Release this reward? The next player in line (waitlist or standby) gets it.')) return;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.dataset.grRelease)}/release`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Released.', 'success'); load(); }
    }));
  }

  // ---- Players tab: one screen for the week's registered players ----
  const nf = (n) => (n == null || n === '' ? '-' : Number(n).toLocaleString());
  const ptsOfRow = (p) => (p.last_week_activity != null ? p.last_week_activity : p.weekly_activity_table);
  const claimsOf = (uid) => state.claims.filter((c) => String(c.user_id) === String(uid));
  const itemName = (id) => state.entries.find((e) => e.item.id === id)?.item.name || 'Reward';

  async function renderPlayers() {
    container.innerHTML = `<div class="gr-manage gr-wideview">
      ${header('Players')}
      ${tabsHtml()}
      <div class="gr-pl-controls">
        <select id="gr-pl-week" class="input" aria-label="Week"></select>
        <input id="gr-pl-search" class="input" type="search" placeholder="Search player" aria-label="Search player">
      </div>
      <div class="gr-pl-filters" id="gr-pl-filters"></div>
      <p class="gr-muted" id="gr-pl-summary">Loading…</p>
      <div id="gr-pl-list"></div>
    </div>`;
    wireTabs();
    container.querySelector('[data-gr-back]')?.addEventListener('click', onBack);
    if (!pl.weeks.length) {
      const w = await api(`${base()}/activity/weeks`);
      pl.weeks = w?.weeks || [];
      if (!pl.week) pl.week = (pl.weeks.find((x) => x.players > 0) || pl.weeks[0] || {}).week_key || null;
    }
    const sel = container.querySelector('#gr-pl-week');
    sel.innerHTML = pl.weeks.map((w) => `<option value="${escapeHtml(w.week_key)}"${w.week_key === pl.week ? ' selected' : ''}>Week ${escapeHtml(w.week_key)} · ${escapeHtml(w.players)} player${w.players === 1 ? "" : "s"}${w.locked ? ' · closed' : ''}</option>`).join('')
      || '<option value="">No weeks yet</option>';
    sel.addEventListener('change', () => { pl.week = sel.value; loadPlayers(); });
    const search = container.querySelector('#gr-pl-search');
    search.value = pl.search;
    search.addEventListener('input', () => { pl.search = search.value.trim().toLowerCase(); paintPlayers(); });
    await loadPlayers();
  }

  async function loadPlayers() {
    const box = container.querySelector('#gr-pl-list');
    if (!box) return;
    if (!pl.week) { box.innerHTML = '<div class="card"><p class="gr-muted" style="margin:0;">No weeks yet. Players appear after members upload screenshots.</p></div>'; container.querySelector('#gr-pl-summary').textContent = ''; return; }
    box.innerHTML = '<p class="gr-muted">Loading…</p>';
    const data = await api(`${base()}/activity/players?week=${encodeURIComponent(pl.week)}`);
    pl.players = data?.players || [];
    pl.details = {};
    paintPlayers();
  }

  function paintPlayers() {
    const box = container.querySelector('#gr-pl-list');
    if (!box) return;
    const wants = (p) => claimsOf(p.user_id).some((c) => ACTIVE_STATUSES.includes(c.status) || c.status === 'not_eligible');
    const all = pl.players;
    const counts = { all: all.length, wants: all.filter(wants).length, check: all.filter((p) => p.flagged || p.membershipStatus === 'pending').length };
    const withProof = all.filter((p) => (p.evidence?.reportsCount || 0) > 0).length;
    container.querySelector('#gr-pl-summary').textContent = `${all.length} player${all.length === 1 ? '' : 's'} · ${withProof} with a screenshot · ${counts.wants} want a reward`;
    const f = container.querySelector('#gr-pl-filters');
    const chip = (id, label, n) => `<button class="gr-fchip${pl.filter === id ? ' on' : ''}" type="button" data-gr-filter="${id}">${label} ${n}</button>`;
    f.innerHTML = chip('all', 'All', counts.all) + chip('wants', 'Want a reward', counts.wants) + chip('check', 'Needs a check', counts.check);
    f.querySelectorAll('[data-gr-filter]').forEach((b) => b.addEventListener('click', () => { pl.filter = b.getAttribute('data-gr-filter'); paintPlayers(); }));
    let list = all;
    if (pl.filter === 'wants') list = list.filter(wants);
    if (pl.filter === 'check') list = list.filter((p) => p.flagged || p.membershipStatus === 'pending');
    if (pl.search) list = list.filter((p) => String(p.ign_registered || '').toLowerCase().includes(pl.search));
    list = [...list].sort((a, b) => (Number(ptsOfRow(b)) || 0) - (Number(ptsOfRow(a)) || 0));
    if (!list.length) { box.innerHTML = '<div class="card"><p class="gr-muted" style="margin:0;">No players match.</p></div>'; return; }
    box.innerHTML = list.map((p, i) => {
      const mine = claimsOf(p.user_id);
      const awarded = mine.filter((c) => ['distributed', 'received'].includes(c.status)).length;
      const open = mine.filter((c) => ['reserved', 'pending_confirmation'].includes(c.status)).length;
      const chips = [
        (p.evidence?.reportsCount || 0) > 0 ? '<span class="gr-chip ok">✓ screenshot</span>' : '<span class="gr-chip wait">no screenshot</span>',
        p.membershipStatus === 'pending' ? '<span class="gr-chip warn">wants to join</span>' : p.membershipStatus === 'rejected' ? '<span class="gr-chip warn">declined</span>' : '',
        p.flagged ? '<span class="gr-chip warn">⚠ check</span>' : '',
        open ? `<span class="gr-chip wait">${open} to give</span>` : '',
        awarded ? `<span class="gr-chip ok">✓ ${awarded} awarded</span>` : '',
        mine.length && !open && !awarded ? `<span class="gr-chip wait">${mine.length} chosen</span>` : '',
      ].join('');
      return `<div class="card gr-player" data-gr-player="${escapeHtml(p.user_id)}">
        <button class="gr-prow" type="button" data-gr-expand="${escapeHtml(p.user_id)}" aria-expanded="false">
          <span class="gr-rank">${i + 1}</span>
          <span class="gr-pname"><b>${escapeHtml(p.ign_registered || p.user_id)}</b><span class="gr-muted">${escapeHtml(p.position || '-')} · Lv ${escapeHtml(p.level ?? '-')}</span><span class="gr-pchips">${chips}</span></span>
          <span class="gr-ppts"><b>${escapeHtml(nf(ptsOfRow(p)))}</b><span class="gr-muted">points</span></span>
        </button>
        <div class="gr-pdetail" hidden></div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-gr-expand]').forEach((b) => b.addEventListener('click', () => toggleDetail(b)));
  }

  async function toggleDetail(btn) {
    const uid = btn.getAttribute('data-gr-expand');
    const card = btn.closest('.gr-player');
    const det = card.querySelector('.gr-pdetail');
    const open = det.hidden;
    det.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const p = pl.players.find((x) => String(x.user_id) === String(uid)) || {};
    det.innerHTML = '<p class="gr-muted">Loading…</p>';
    if (!pl.details[uid]) pl.details[uid] = await api(`${base()}/activity/players/${encodeURIComponent(uid)}/detail?week=${encodeURIComponent(pl.week)}`);
    const d = pl.details[uid] || {};
    pl.history = pl.history || {};
    if (!pl.history[uid]) pl.history[uid] = await api(`${base()}/activity/players/${encodeURIComponent(uid)}/history?weeks=12`);
    const h = pl.history[uid] || { summary: {}, weeks: [] };
    const hs = h.summary || {};
    const hw = [...(h.weeks || [])].reverse();
    const hmax = Math.max(1, ...hw.map((w) => Number(w.points) || 0));
    const trendTxt = hs.trend == null ? '' : ` · ${hs.trend >= 0 ? '▲' : '▼'} ${nf(Math.abs(hs.trend))} vs last week`;
    const historyHtml = hw.length ? `
      <h4 class="gr-section" style="margin:12px 0 6px;">Weekly history (private to leaders)</h4>
      <div class="gr-muted" style="font-size:13px;margin-bottom:6px;">${hs.weeks_tracked} week${hs.weeks_tracked === 1 ? '' : 's'} tracked · avg ${escapeHtml(nf(hs.avg_points))} · best ${escapeHtml(nf(hs.best_points))}${trendTxt}${hs.inactive_streak >= 2 ? ` · ⚠ ${hs.inactive_streak} inactive weeks in a row` : ''}${hs.level_gain ? ` · Lv ${hs.level_gain > 0 ? '+' : ''}${hs.level_gain}` : ''}</div>
      <div style="display:flex;align-items:flex-end;gap:3px;height:48px;margin-bottom:8px;" aria-hidden="true">${hw.map((w) => `<span title="${escapeHtml(w.week_key)}: ${escapeHtml(nf(w.points))}" style="flex:1;min-width:4px;background:var(--accent);opacity:${w.own_screenshot ? 1 : 0.45};height:${Math.max(3, Math.round(((Number(w.points) || 0) / hmax) * 100))}%;border-radius:3px 3px 0 0;"></span>`).join('')}</div>
      ${[...hw].reverse().map((w) => `<div class="gr-pclaim"><span><b>${escapeHtml(w.week_key)}</b> · ${escapeHtml(nf(w.points))} pts${w.rank ? ` · #${escapeHtml(w.rank)}` : ''}${w.level != null ? ` · Lv ${escapeHtml(w.level)}` : ''}${w.hero_realm_clears != null ? ` · ${escapeHtml(w.hero_realm_clears)} clears` : ''}</span>
        <span class="gr-chip ${w.own_screenshot ? 'ok' : 'wait'}">${w.own_screenshot ? 'Own screenshot' : (w.other_submitters ? `From ${w.other_submitters} other player${w.other_submitters === 1 ? '' : 's'}` : 'From others\' screenshots')}</span></div>`).join('')}
      <p class="gr-muted" style="font-size:12px;margin:6px 0 0;">Faded bars = no screenshot from this player; numbers recovered from other members' screenshots.</p>` : '';
    const reports = (d.reports || []).filter((r) => r.hasImage);
    const mine = claimsOf(uid);
    const claimRow = (c) => {
      const st = c.status;
      const chip = ['distributed', 'received'].includes(st) ? '<span class="gr-chip ok">✓ Awarded</span>'
        : st === 'reserved' || st === 'pending_confirmation' ? '<span class="gr-chip wait">Not yet</span>'
          : st === 'not_eligible' ? '<span class="gr-chip warn">Not qualified yet</span>'
            : st === 'waitlisted' ? `<span class="gr-chip warn">${c.queue_kind === 'standby' ? 'Standby' : 'Waitlist'}</span>`
              : `<span class="gr-chip wait">${escapeHtml(st)}</span>`;
      const give = st === 'reserved' ? `<button class="btn btn-primary" type="button" data-gr-pgive="${escapeHtml(c.id)}">Mark awarded</button>` : '';
      return `<div class="gr-pclaim"><span><b>${escapeHtml(itemName(c.reward_item_id))}</b> ${chip}</span>${give}</div>`;
    };
    det.innerHTML = `
      <div class="gr-pstats gr-muted">Rank ${escapeHtml(p.activity_rank ?? '-')} · Hero clears ${escapeHtml(p.hero_realm_clears ?? '-')}${(p.consensus_flags || []).length ? ` · ⚠ ${escapeHtml(p.consensus_flags.join(', '))}` : ''}</div>
      ${ocrProfileHtml(p)}
      ${historyHtml}
      <h4 class="gr-section" style="margin:12px 0 6px;">Rewards they chose</h4>
      ${mine.length ? mine.map(claimRow).join('') : '<p class="gr-muted" style="margin:0;">None yet.</p>'}
      <div class="gr-btnrow" style="margin-top:12px;">
        ${reports.length ? `<button class="btn btn-secondary" type="button" data-gr-shot="${escapeHtml(reports[0].reportId)}">View screenshot</button><button class="btn btn-secondary" type="button" data-gr-reocr="${escapeHtml(reports[0].reportId)}">Re-OCR</button>` : '<span class="gr-muted">No screenshot saved.</span>'}
        ${p.membershipStatus === 'pending' ? `<button class="btn btn-primary" type="button" data-gr-paccept="${escapeHtml(uid)}">Accept as member</button>` : ''}
      </div>`;
    det.querySelector('[data-gr-shot]')?.addEventListener('click', (ev) => {
      const lb = document.createElement('div');
      lb.className = 'gr-lightbox';
      lb.innerHTML = `<img alt="Guild screenshot" src="${base()}/activity/reports/${encodeURIComponent(ev.currentTarget.getAttribute('data-gr-shot'))}/image">`;
      lb.addEventListener('click', () => lb.remove());
      document.body.appendChild(lb);
    });
    // R6/G10: on-demand re-read proves a client-extracted screenshot. Uses
    // the existing audit endpoint; the report id is unchanged.
    det.querySelector('[data-gr-reocr]')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const rid = btn.getAttribute('data-gr-reocr');
      btn.disabled = true;
      btn.textContent = 'Reading again…';
      const res = await api(`${base()}/activity/reports/${encodeURIComponent(rid)}/audit-reocr`, { method: 'POST', body: JSON.stringify({}) });
      btn.disabled = false;
      btn.textContent = 'Re-OCR';
      const audit = res?.audit;
      if (!audit) return;
      if (audit.status === 'match') toast('Re-OCR matched the stored rows.', 'success');
      else if (audit.status === 'mismatch') {
        const n = Array.isArray(audit.mismatches) ? audit.mismatches.length : 0;
        toast(`Re-OCR found ${n} difference${n === 1 ? '' : 's'} in the stored rows.`, 'warning');
      } else if (audit.status === 'image_unavailable') toast('No original image is stored for this report.', 'warning');
      else toast('Re-OCR could not read this screenshot again.', 'error');
    });
    det.querySelectorAll('[data-gr-pgive]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await api(`${base()}/rewards/claims/${encodeURIComponent(b.getAttribute('data-gr-pgive'))}/distribute`, { method: 'POST', body: JSON.stringify({}) });
      if (res) { toast('Marked as awarded.', 'success'); await load(); } else b.disabled = false;
    }));
    det.querySelector('[data-gr-paccept]')?.addEventListener('click', async () => {
      const res = await api(`${base()}/rewards/memberships/${encodeURIComponent(uid)}/review`, { method: 'POST', body: JSON.stringify({ approve: true }) });
      if (res) { toast('Member accepted.', 'success'); await load(); }
    });
  }

  function renderForm(entry) {
    const editing = Boolean(entry);
    const item = entry?.item;
    const locked = editing && activeOf(entry.counts) > 0;
    const minQty = editing ? reservedOf(entry.counts) : 1;
    container.innerHTML = `<div class="gr-manage">
      ${header(editing ? 'Edit reward' : 'Add reward')}
      <label class="gr-field">Reward name
        <input id="gr-f-name" class="input" type="text" maxlength="80" value="${escapeHtml(item?.name || '')}" placeholder="Mystic Chest"></label>
      <label class="gr-field">${editing && minQty ? `How many (at least ${minQty}, already reserved)` : 'How many'}
        <input id="gr-f-qty" class="input" type="number" min="${Math.max(1, minQty)}" value="${escapeHtml(item?.quantity || 5)}"></label>
      <label class="gr-field">${locked ? 'Minimum points (locked)' : 'Minimum points'}
        <input id="gr-f-points" class="input" type="number" min="0" value="${editing ? pointsOf(item) : 5000}" ${locked ? 'disabled' : ''}></label>
      ${locked
        ? '<p class="gr-muted">Points can\'t change once someone has reserved. Copy the reward to use a new rule.</p>'
        : '<p class="gr-ok" id="gr-f-qualify" aria-live="polite">&nbsp;</p>'}
      ${editing ? '' : `<button class="btn btn-secondary gr-wide" type="button" data-gr-more>More options</button>
        <div id="gr-f-more" hidden>
          <label class="gr-field">Claim deadline
            <input id="gr-f-deadline" class="input" type="datetime-local" value="${escapeHtml(toLocalInput(new Date(ctx.defaultDeadlineMs || Date.now() + 7 * 86400000)))}"></label>
          <label class="gr-check"><input id="gr-f-repeat" type="checkbox"> Repeat every week (Sunday 18:00 UTC)</label>
        </div>`}
      <button class="btn btn-primary gr-wide" type="button" data-gr-save>${editing ? 'Save changes' : 'Save reward'}</button>
      <button class="btn btn-secondary gr-wide" type="button" data-gr-cancel>Cancel</button>
    </div>`;

    const $f = (id) => container.querySelector(id);
    container.querySelector('[data-gr-back]')?.addEventListener('click', renderList);
    $f('[data-gr-cancel]')?.addEventListener('click', renderList);
    $f('[data-gr-more]')?.addEventListener('click', () => { const m = $f('#gr-f-more'); if (m) m.hidden = !m.hidden; });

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
      if (!name) { toast('Enter a reward name.', 'warning'); return; }
      if (!Number.isInteger(qty) || qty < Math.max(1, minQty)) { toast(`How many must be at least ${Math.max(1, minQty)}.`, 'warning'); return; }
      if (!Number.isFinite(points) || points < 0) { toast('Enter the minimum points.', 'warning'); return; }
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
        if (ok) toast('Reward updated.', 'success');
      } else {
        const repeat = $f('#gr-f-repeat')?.checked;
        ok = await createReward({
          name, points, qty,
          deadlineMs: new Date($f('#gr-f-deadline')?.value || '').getTime() || ctx.defaultDeadlineMs,
          repeatOpts: repeat ? { repeat: '1week', weekday: 0, time: '18:00' } : null,
        });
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
