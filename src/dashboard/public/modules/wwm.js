// Where Winds Meet builds: the same builds, DPS and gear stats the app saves
// (GET /api/wwm/builds and /api/wwm/builds/:id). Read-only on the website;
// builds are imported and calculated in the app.
import { $, api, State } from '../core.js';
import { escapeHtml } from '../js/render-safe.js';
import { errorStateHtml } from '../js/list-state.js';

const esc = escapeHtml;
const PAGE = 'wwm';

const SLOT_NAMES = {
  1: 'Left Weapon', 2: 'Right Weapon', 3: 'Helmet', 4: 'Chestpiece', 5: 'Greaves',
  8: 'Bracer', 9: 'Ring', 10: 'Disc', 11: 'Pendant', 21: 'Bow',
};
const RARITY = {
  5: { name: 'Legendary', cls: 'wwm-r5' },
  4: { name: 'Epic', cls: 'wwm-r4' },
  3: { name: 'Rare', cls: 'wwm-r3' },
  2: { name: 'Uncommon', cls: 'wwm-r2' },
  1: { name: 'Common', cls: 'wwm-r1' },
};

let _sort = 'dps';
let _builds = [];
let _openGear = new Set();

// ── Formatting ────────────────────────────────────────────────────────────────
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null)));
function fmtDps(v) {
  const n = num(v);
  if (n === null) return '--';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return n.toFixed(0);
}
function fmtDpsFull(v) {
  const n = num(v);
  return n === null ? '--' : n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
function fmtValue(v) {
  const n = num(v);
  if (n === null) return '--';
  if (Number.isInteger(n)) return n.toLocaleString();
  return Math.abs(n) >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 0 }) : n.toFixed(1);
}
function fmtPerfect(v) {
  const n = num(v);
  return n === null ? '' : `${n.toFixed(1)}% perfect`;
}
function fmtAgo(iso) {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 'never';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
const rarityOf = (star) => RARITY[num(star)] || { name: 'Gear', cls: 'wwm-r0' };
const innerWayText = (w) => (w && w.tier ? `${w.name} (${w.tier})` : (w?.name || ''));
function slotTitle(g) {
  const name = String(g.slotName || '');
  if (name && name !== `Slot ${g.slot}`) return name;
  return SLOT_NAMES[num(g.slot)] || (g.slot ? `Slot ${g.slot}` : 'Gear');
}

// ── Styles ────────────────────────────────────────────────────────────────────
function ensureStyles() {
  if (document.getElementById('wwm-styles')) return;
  const s = document.createElement('style');
  s.id = 'wwm-styles';
  s.textContent = `
    .wwm-toolbar { display:flex; gap:.6rem; align-items:center; justify-content:space-between; flex-wrap:wrap; }
    .wwm-list { display:flex; flex-direction:column; gap:.8rem; }
    .wwm-card { background:var(--bg-surface); border:1px solid var(--border); border-radius:var(--radius-lg); padding:.9rem 1rem; cursor:pointer; transition:border-color var(--transition), transform var(--transition); text-align:left; width:100%; color:inherit; font:inherit; }
    .wwm-card:hover, .wwm-card:focus-visible { border-color:var(--color-gold-500); }
    .wwm-row { display:flex; gap:.8rem; align-items:flex-start; }
    .wwm-rank { flex:none; width:2.5rem; height:2.5rem; border-radius:.7rem; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:var(--fs-90); color:var(--color-gold-400); border:1.5px solid var(--color-gold-500); background:color-mix(in srgb, var(--color-gold-500) 18%, transparent); }
    .wwm-main { flex:1; min-width:0; }
    .wwm-title { font-weight:700; font-size:1rem; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .wwm-meta { display:flex; flex-wrap:wrap; gap:.25rem .5rem; font-size:var(--fs-80); color:var(--text-secondary); margin-top:.15rem; }
    .wwm-meta b { font-weight:600; }
    .wwm-perfect { color:var(--green); }
    .wwm-sub { font-size:var(--fs-80); color:var(--text-secondary); margin-top:.2rem; }
    .wwm-muted { font-size:var(--fs-76); color:var(--text-muted); margin-top:.2rem; }
    .wwm-badges { display:flex; gap:.35rem; flex-wrap:wrap; margin-top:.45rem; }
    .wwm-badge { font-size:var(--fs-72); font-weight:600; padding:.15rem .55rem; border-radius:999px; border:1px solid var(--border); color:var(--text-secondary); }
    .wwm-badge.current { color:var(--color-blue-400); border-color:color-mix(in srgb, var(--color-blue-400) 50%, transparent); background:color-mix(in srgb, var(--color-blue-400) 12%, transparent); }
    .wwm-badge.pinned { color:var(--purple); border-color:color-mix(in srgb, var(--purple) 50%, transparent); }
    .wwm-badge.path { color:var(--color-blue-400); }
    .wwm-badge.perfect { color:var(--green); border-color:color-mix(in srgb, var(--green) 50%, transparent); }
    .wwm-dps { flex:none; text-align:right; }
    .wwm-dps-num { font-size:1.45rem; font-weight:700; color:var(--color-gold-400); font-variant-numeric:tabular-nums; line-height:1.1; }
    .wwm-dps-unit { font-size:var(--fs-72); color:var(--text-muted); }
    .wwm-bar { height:6px; border-radius:4px; background:var(--border); overflow:hidden; margin-top:.7rem; }
    .wwm-bar > span { display:block; height:100%; background:var(--color-gold-600); }
    .wwm-seen { font-size:var(--fs-72); color:var(--text-muted); margin-top:.6rem; }
    .wwm-empty { text-align:center; padding:2rem 1rem; color:var(--text-secondary); }

    .wwm-detail { display:flex; flex-direction:column; gap:1rem; max-width:860px; }
    .wwm-section-title { font-size:var(--fs-75); font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:var(--text-secondary); margin:0 0 .45rem; }
    .wwm-box { background:var(--bg-surface); border:1px solid var(--border); border-radius:var(--radius-lg); padding:.4rem .9rem; }
    .wwm-hero { padding:.9rem 1rem; display:flex; align-items:baseline; justify-content:space-between; }
    .wwm-hero .wwm-dps-num { font-size:2.2rem; }
    .wwm-kv { display:flex; gap:1rem; justify-content:space-between; align-items:flex-start; padding:.45rem 0; font-size:var(--fs-85); border-bottom:1px solid var(--border-light); }
    .wwm-kv:last-child { border-bottom:none; }
    .wwm-kv > span:first-child { color:var(--text-secondary); flex:none; }
    .wwm-kv > span:last-child { color:var(--text-primary); font-weight:600; text-align:right; font-variant-numeric:tabular-nums; }
    .wwm-iw { padding:.45rem 0; }
    .wwm-iw-row { display:flex; justify-content:space-between; align-items:center; gap:.6rem; padding:.2rem 0; font-size:var(--fs-85); font-weight:600; color:var(--text-primary); }
    .wwm-chip { font-size:var(--fs-72); font-weight:600; padding:.1rem .5rem; border-radius:999px; border:1px solid var(--border); color:var(--text-secondary); }
    .wwm-notes { margin:0; padding:.5rem 0 .5rem 1.1rem; font-size:var(--fs-82); color:var(--text-secondary); }
    .wwm-share { height:4px; border-radius:3px; background:var(--border); overflow:hidden; margin-top:.25rem; }
    .wwm-share > span { display:block; height:100%; background:var(--color-gold-500); }

    .wwm-gear { display:grid; grid-template-columns:repeat(auto-fill, minmax(250px, 1fr)); gap:.6rem; align-items:start; }
    .wwm-g { background:var(--bg-surface); border:1px solid var(--wwm-rc); border-radius:var(--radius-lg); padding:.6rem .7rem; }
    .wwm-g-head { display:flex; gap:.6rem; align-items:center; width:100%; background:none; border:0; padding:0; color:inherit; font:inherit; text-align:left; cursor:default; }
    .wwm-g.has-stats .wwm-g-head { cursor:pointer; }
    .wwm-g-icon { flex:none; width:2.5rem; height:2.5rem; border-radius:50%; border:1.5px solid var(--wwm-rc); background:var(--bg-raised); object-fit:cover; display:flex; align-items:center; justify-content:center; font-size:var(--fs-70); font-weight:700; color:var(--wwm-rc); }
    .wwm-g-name { font-weight:600; font-size:var(--fs-88); color:var(--text-primary); }
    .wwm-g-sub { font-size:var(--fs-74); display:flex; gap:.45rem; }
    .wwm-g-sub b { color:var(--wwm-rc); font-weight:600; }
    .wwm-g-sub span { color:var(--text-muted); }
    .wwm-g-chev { flex:none; margin-left:auto; color:var(--text-muted); transition:transform var(--transition); }
    .wwm-g.open .wwm-g-chev { transform:rotate(180deg); }
    .wwm-g-stats { display:none; border-top:1px solid var(--border); margin-top:.55rem; padding-top:.45rem; }
    .wwm-g.open .wwm-g-stats { display:block; }
    .wwm-s { display:flex; justify-content:space-between; gap:.5rem; font-size:var(--fs-78); padding:.12rem 0; }
    .wwm-s > span:first-child { color:var(--text-secondary); }
    .wwm-s > span:last-child { color:var(--text-primary); font-weight:600; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .wwm-s .tier { color:var(--text-muted); font-weight:400; margin-right:.35rem; }
    .wwm-s.unknown > span:first-child { color:var(--text-muted); font-style:italic; }
    .wwm-q { height:3px; border-radius:2px; background:var(--border); overflow:hidden; margin:.1rem 0 .3rem; }
    .wwm-q > span { display:block; height:100%; }
    .wwm-q.hi > span { background:var(--color-gold-500); }
    .wwm-q.mid > span { background:var(--green); }
    .wwm-q.lo > span { background:var(--color-blue-400); }
    .wwm-sep { border-top:1px dashed var(--border); margin:.35rem 0; }

    .wwm-r5 { --wwm-rc: var(--color-gold-500); }
    .wwm-r4 { --wwm-rc: var(--purple); }
    .wwm-r3 { --wwm-rc: var(--color-blue-400); }
    .wwm-r2 { --wwm-rc: var(--green); }
    .wwm-r1, .wwm-r0 { --wwm-rc: var(--border); }
  `;
  document.head.appendChild(s);
}

// ── List ──────────────────────────────────────────────────────────────────────
function cardHtml(b, best) {
  const dps = num(b.dps);
  const ratio = dps !== null && best > 0 ? Math.min(1, dps / best) : 0;
  const meta = [
    b.path ? `<b>${esc(b.path)}</b>` : '',
    b.rotationName ? `<span>${esc(b.rotationName)}</span>` : '',
    num(b.graduationRate) !== null ? `<span class="wwm-perfect">${esc(fmtPerfect(b.graduationRate))}</span>` : '',
  ].filter(Boolean).join('');
  const martial = Array.isArray(b.martialArts) ? b.martialArts.map((m) => (typeof m === 'string' ? m : m?.name)).filter(Boolean) : [];
  const inner = Array.isArray(b.innerWays) ? b.innerWays.map(innerWayText).filter(Boolean) : [];
  const badges = [
    b.isCurrent ? '<span class="wwm-badge current">Current</span>' : '',
    b.pinned ? '<span class="wwm-badge pinned">Pinned</span>' : '',
  ].join('');
  return `
    <button type="button" class="wwm-card" data-wwm-open="${esc(String(b.id))}" aria-label="${esc(b.name || 'Build')}, rank ${esc(String(b.rank ?? ''))}">
      <div class="wwm-row">
        <div class="wwm-rank">#${esc(String(b.rank ?? '-'))}</div>
        <div class="wwm-main">
          <div class="wwm-title">${esc(b.name || b.label || 'Custom build')}</div>
          ${meta ? `<div class="wwm-meta">${meta}</div>` : ''}
          ${martial.length ? `<div class="wwm-sub">${esc(martial.join(' / '))}</div>` : ''}
          ${inner.length ? `<div class="wwm-muted">${esc(inner.join(' · '))}</div>` : ''}
          ${badges ? `<div class="wwm-badges">${badges}</div>` : ''}
        </div>
        <div class="wwm-dps">
          <div class="wwm-dps-num">${esc(fmtDps(dps))}</div>
          <div class="wwm-dps-unit">${dps === null ? 'no estimate' : 'DPS'}</div>
        </div>
      </div>
      ${dps !== null && ratio < 0.999 ? `<div class="wwm-bar" role="img" aria-label="DPS relative to your best build"><span style="width:${(ratio * 100).toFixed(1)}%"></span></div>` : ''}
      <div class="wwm-seen">First seen ${esc(fmtAgo(b.firstSeen))} · Last seen ${esc(fmtAgo(b.lastSeen))} · ${esc(String(b.timesSeen ?? 0))}x</div>
    </button>`;
}

function renderList() {
  const root = $('wwm-body');
  if (!root) return;
  if (!_builds.length) {
    root.innerHTML = `<div class="card wwm-empty">
      <p><strong>No builds yet.</strong></p>
      <p>Open the Where Winds Meet tab in the MoonStomper app and calculate your build. It shows up here right after.</p>
    </div>`;
    return;
  }
  const best = Math.max(0, ..._builds.map((b) => num(b.dps) ?? 0));
  root.innerHTML = `<div class="wwm-list">${_builds.map((b) => cardHtml(b, best)).join('')}</div>`;
}

function showLoadError(title, retry) {
  const root = $('wwm-body');
  if (!root) return;
  root.innerHTML = `<div class="card">${errorStateHtml({ title, detail: 'The server did not answer. Your builds are not affected.', retryAction: 'wwm.retry' })}</div>`;
  root.querySelector('[data-click="wwm.retry"]')?.addEventListener('click', retry);
}

async function loadList() {
  const root = $('wwm-body');
  if (root) root.innerHTML = '<div class="card wwm-empty">Loading builds…</div>';
  try {
    const data = await api(`/api/wwm/builds?sort=${encodeURIComponent(_sort)}`);
    if (!data) throw new Error('No answer from the server');
    _builds = Array.isArray(data.builds) ? data.builds : [];
  } catch {
    if (State.currentPage === PAGE) showLoadError('Could not load your builds', loadList);
    return;
  }
  if (State.currentPage !== PAGE) return;
  renderList();
}

// ── Detail ────────────────────────────────────────────────────────────────────
const kv = (label, value) => `<div class="wwm-kv"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;

function statRow(label, value, { tier = 0, unknown = false } = {}) {
  return `<div class="wwm-s${unknown ? ' unknown' : ''}"><span>${esc(label)}</span><span>${tier > 0 ? `<span class="tier">T${esc(String(tier))}</span>` : ''}${esc(value)}</span></div>`;
}

function gearHtml(g) {
  const r = rarityOf(g.star);
  const base = Array.isArray(g.baseAttrs) ? g.baseAttrs : [];
  const affixes = Array.isArray(g.affixes) ? g.affixes : [];
  const hasStats = base.length > 0 || affixes.length > 0;
  const key = String(g.slot);
  const open = hasStats && _openGear.has(key);
  const title = slotTitle(g);
  const dur = num(g.durability);
  const durText = dur === null || dur <= 0 ? '' : (dur <= 1 ? `${Math.round(dur * 100)}%` : fmtValue(dur));
  const icon = g.iconUrl
    ? `<img class="wwm-g-icon" src="${esc(g.iconUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="wwm-g-icon">${esc(title.slice(0, 2).toUpperCase())}</span>`;

  const baseRows = base.map((a) => (a.known === false
    ? statRow(`Unrecognized #${a.key}`, '', { unknown: true })
    : statRow(a.label || a.key, `+${fmtValue(a.value)}`))).join('');
  const affixRows = affixes.map((a) => {
    const id = a.affixId || a.key;
    if (a.kind === 'setEffect') return statRow(a.label || `Set effect #${id}`, '');
    if (a.known === false) return statRow(`Unrecognized #${id}`, a.kind === 'percent' ? `${fmtValue(a.value)}%` : fmtValue(a.value), { unknown: true });
    const rq = num(a.rollQuality) ?? 0;
    const q = Math.max(0, Math.min(1, rq > 1 ? rq / 100 : rq));
    const qc = q >= 0.8 ? 'hi' : (q >= 0.5 ? 'mid' : 'lo');
    const value = a.kind === 'percent' ? `${fmtValue(a.value)}%` : fmtValue(a.value);
    return statRow(a.label || a.key, value, { tier: num(a.tier) ?? 0 })
      + `<div class="wwm-q ${qc}" title="Roll quality ${Math.round(q * 100)}%"><span style="width:${(q * 100).toFixed(0)}%"></span></div>`;
  }).join('');

  return `
    <div class="wwm-g ${r.cls}${hasStats ? ' has-stats' : ''}${open ? ' open' : ''}" data-wwm-gear="${esc(key)}">
      <button type="button" class="wwm-g-head" ${hasStats ? `data-wwm-toggle="${esc(key)}" aria-expanded="${open}"` : 'disabled'}>
        ${icon}
        <span style="min-width:0">
          <span class="wwm-g-name">${esc(title)}</span>
          <span class="wwm-g-sub"><b>${num(g.star) ? `${esc(String(g.star))}\u2605 ` : ''}${esc(r.name)}</b>${durText ? `<span>Dur ${esc(durText)}</span>` : ''}</span>
        </span>
        ${hasStats ? '<svg class="wwm-g-chev" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>' : ''}
      </button>
      ${hasStats ? `<div class="wwm-g-stats">${baseRows}${baseRows && affixRows ? '<div class="wwm-sep"></div>' : ''}${affixRows}</div>` : ''}
    </div>`;
}

async function showDetail(id) {
  const root = $('wwm-body');
  if (!root) return;
  root.innerHTML = '<div class="card wwm-empty">Loading build…</div>';
  let b;
  try {
    const data = await api(`/api/wwm/builds/${encodeURIComponent(id)}`);
    if (!data?.build) throw new Error('No answer from the server');
    b = data.build;
  } catch {
    if (State.currentPage === PAGE) showLoadError('Could not load this build', () => showDetail(id));
    return;
  }
  if (State.currentPage !== PAGE || !b) return;
  _openGear = new Set();

  const martial = Array.isArray(b.martialArts) ? b.martialArts.map((m) => (typeof m === 'string' ? m : m?.name)).filter(Boolean) : [];
  const inner = Array.isArray(b.innerWays) ? b.innerWays.filter((w) => w?.name) : [];
  const notes = Array.isArray(b.notes) && b.notes.length ? b.notes : (Array.isArray(b.notices) ? b.notices : []);
  const stats = Array.isArray(b.stats) ? b.stats : [];
  const breakdown = Array.isArray(b.breakdown) ? b.breakdown : [];
  const gear = Array.isArray(b.gear) ? b.gear : [];

  const buildRows = [
    b.buildName ? kv('Build name', b.buildName) : '',
    b.rotationName ? kv('Rotation', b.rotationName) : '',
    b.path ? kv('Path', b.path) : '',
    num(b.graduationRate) !== null ? kv('Gear perfection', `${num(b.graduationRate).toFixed(1)}%`) : '',
    martial.length ? kv('Martial arts', martial.join(' / ')) : '',
  ].join('');
  const innerBlock = inner.length ? `<div class="wwm-iw"><div class="wwm-kv" style="border:0;padding:0 0 .3rem"><span>Inner ways</span><span></span></div>${inner.map((w) => `<div class="wwm-iw-row"><span>${esc(w.name)}</span>${w.tier ? `<span class="wwm-chip">${esc(w.tier)}</span>` : ''}</div>`).join('')}</div>` : '';

  root.innerHTML = `
    <div class="wwm-detail">
      <div><button type="button" class="btn btn-ghost btn-sm" data-wwm-back>\u2190 All builds</button></div>
      <div class="wwm-row">
        <div class="wwm-rank">#${esc(String(b.rank ?? '-'))}</div>
        <div class="wwm-main">
          <div class="wwm-title" style="font-size:1.2rem">${esc(b.name || b.label || 'Custom build')}</div>
          <div class="wwm-badges">
            ${b.isCurrent ? '<span class="wwm-badge current">Current</span>' : ''}
            ${b.pinned ? '<span class="wwm-badge pinned">Pinned</span>' : ''}
            ${b.path ? `<span class="wwm-badge path">${esc(b.path)}</span>` : ''}
            ${num(b.graduationRate) !== null ? `<span class="wwm-badge perfect">${esc(fmtPerfect(b.graduationRate))}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="wwm-box wwm-hero">
        <div><div class="wwm-dps-unit">DPS</div><div class="wwm-dps-num">${esc(fmtDpsFull(b.dps))}</div></div>
        <div class="wwm-dps-unit">${b.calculatedAt ? `Calculated ${esc(fmtAgo(b.calculatedAt))}` : ''}</div>
      </div>
      ${buildRows || innerBlock ? `<section><h2 class="wwm-section-title">Build</h2><div class="wwm-box">${buildRows}${innerBlock}</div></section>` : ''}
      ${gear.length ? `<section><h2 class="wwm-section-title">Gear <span style="font-weight:400;text-transform:none;letter-spacing:0">· tap a piece for its stats</span></h2><div class="wwm-gear">${gear.map(gearHtml).join('')}</div></section>` : ''}
      ${stats.length ? `<section><h2 class="wwm-section-title">Effective stats</h2><div class="wwm-box">${stats.map((s) => kv(s.label, s.value)).join('')}</div></section>` : ''}
      ${breakdown.length ? `<section><h2 class="wwm-section-title">Damage breakdown</h2><div class="wwm-box">${breakdown.map((r) => {
        const share = num(r.share);
        const pct = share === null ? null : (share > 1 ? share : share * 100);
        return `<div class="wwm-kv" style="display:block"><div style="display:flex;justify-content:space-between;gap:1rem"><span style="color:var(--text-secondary)">${esc(r.label)}</span><span style="font-weight:600">${esc(fmtDpsFull(r.dps))} DPS${pct !== null ? ` · ${pct.toFixed(1)}%` : ''}</span></div>${pct !== null ? `<div class="wwm-share"><span style="width:${Math.min(100, pct).toFixed(1)}%"></span></div>` : ''}</div>`;
      }).join('')}</div></section>` : ''}
      ${notes.length ? `<section><h2 class="wwm-section-title">Import notices</h2><div class="wwm-box"><ul class="wwm-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div></section>` : ''}
    </div>`;
  window.scrollTo?.({ top: 0 });
}

// ── Page ──────────────────────────────────────────────────────────────────────
async function renderWwm() {
  ensureStyles();
  $('page-content').innerHTML = `<div id="wwm-page">
    <div class="page-header mb-2">
      <div>
        <h2 class="page-header-title">Where Winds Meet builds</h2>
        <p class="page-header-sub">Your builds, DPS and gear stats from the MoonStomper app. Calculate a build in the app and it appears here.</p>
      </div>
    </div>
    <div class="wwm-toolbar mb-2">
      <label class="text-secondary" style="font-size:var(--fs-82);display:flex;gap:.5rem;align-items:center">Sort
        <select id="wwm-sort" class="input" style="width:auto;min-height:34px">
          <option value="dps">Highest DPS</option>
          <option value="recent">Most recent</option>
          <option value="used">Most used</option>
        </select>
      </label>
    </div>
    <div id="wwm-body"></div>
  </div>`;
  const sel = $('wwm-sort');
  sel.value = _sort;
  sel.addEventListener('change', () => { _sort = sel.value; loadList(); });

  // Listener lives on the page wrapper, so it goes away when the page does.
  $('wwm-page').addEventListener('click', (e) => {
    const openEl = e.target.closest('[data-wwm-open]');
    if (openEl) { showDetail(openEl.getAttribute('data-wwm-open')); return; }
    if (e.target.closest('[data-wwm-back]')) { renderList(); return; }
    const target = e.target.closest('[data-wwm-toggle]');
    if (!target) return;
    const key = target.getAttribute('data-wwm-toggle');
    const tile = target.closest('[data-wwm-gear]');
    if (!tile) return;
    const open = !_openGear.has(key);
    if (open) _openGear.add(key); else _openGear.delete(key);
    tile.classList.toggle('open', open);
    target.setAttribute('aria-expanded', String(open));
  });

  await loadList();
}

export { renderWwm };
