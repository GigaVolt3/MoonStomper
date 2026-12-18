'use strict';

import { $, escHtml, toast, setLoading, openOverlay } from '../core.js';
import { getNavigationSignal, openLoginScreen } from '../app.js';
import { parseDateMs, sortNewestFirst } from './dateSort.js';

const STORAGE_KEY = 'moonstomper_codes_local';
const SCROLL_STORAGE_KEY = 'moonstomper_codes_scroll';
const SNAPSHOT_LIMIT = 600;
const SOON_DAYS = 7;

// One vocabulary for report reasons, matching the API and the Flutter sheet.
const REPORT_REASONS = [
  { id: 'used', label: 'Already used', help: 'Someone else has redeemed this code' },
  { id: 'notwork', label: 'Code does not work', help: 'The game says the code is invalid' },
  { id: 'wrong', label: 'Wrong reward', help: 'The code gives something different from the post' },
  { id: 'expired', label: 'Expired but listed', help: 'This code is past its expiry date' },
  { id: 'spam', label: 'Spam or unsafe', help: 'This post looks fake or unsafe' }
];

const SORTS = [
  { id: 'newest', label: 'Newest' },
  { id: 'expiring', label: 'Expiring' },
  { id: 'az', label: 'A-Z' }
];

const state = {
  authenticated: false,
  codes: [],
  stale: false,
  updatedAt: null,
  aggregateUsersUsed: 0,
  activeTab: 'all',
  sort: 'newest',
  query: '',
  previousVisit: 0,
  lastVisit: 0,
  localUsed: new Set(),
  pendingReports: new Map(),
  pendingCodes: new Set(),
  cachedSnapshot: null,
  savedAt: null,
  offline: false,
  unavailable: false,
  error: null,
  carouselCode: null,
  lastCopiedCode: null
};

function readLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { used: [], lastVisit: 0, pendingReports: [], snapshot: null };
    const parsed = JSON.parse(raw);
    const used = Array.isArray(parsed?.used)
      ? parsed.used.map((c) => String(c || '').trim()).filter(Boolean)
      : [];
    const pendingReports = Array.isArray(parsed?.pendingReports)
      ? parsed.pendingReports
        .map((r) => ({
          code: String(r?.code || '').trim(),
          reason: REPORT_REASONS.some((x) => x.id === r?.reason) ? r.reason : 'expired',
          reportedAt: Number(r?.reportedAt) || 0
        }))
        .filter((r) => r.code)
      : [];
    const snapshot = parsed?.snapshot && Array.isArray(parsed.snapshot.codes)
      ? {
        codes: parsed.snapshot.codes,
        updatedAt: parsed.snapshot.updatedAt || null,
        savedAt: Number(parsed.snapshot.savedAt) || null,
        authenticated: Boolean(parsed.snapshot.authenticated)
      }
      : null;
    const lastVisit = Number(parsed?.lastVisit) || 0;
    return { used, lastVisit, pendingReports, snapshot };
  } catch {
    return { used: [], lastVisit: 0, pendingReports: [], snapshot: null };
  }
}

function persistLocalState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      used: Array.from(state.localUsed),
      lastVisit: Number(state.lastVisit) || Date.now(),
      pendingReports: Array.from(state.pendingReports.values()),
      snapshot: state.cachedSnapshot
    }));
  } catch {}
}

function announce(text) {
  const region = $('codes-live-region');
  if (!region) return;
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = text;
  });
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function formatShortDate(isoOrMs) {
  if (!isoOrMs) return '';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(isoOrMs) {
  if (!isoOrMs) return 'unknown';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function effectiveUsageState(item) {
  if (state.authenticated) return item.usageState || null;
  return state.localUsed.has(item.code) ? 'used' : null;
}

function effectiveReport(item) {
  if (!state.authenticated) return null;
  const pending = state.pendingReports.get(item.code);
  if (pending) return pending;
  if (item.reportReason) {
    return { code: item.code, reason: item.reportReason, reportedAt: item.reportedAt };
  }
  return null;
}

function isQueuedMark(item) {
  return !state.authenticated && state.localUsed.has(item.code);
}

function isNewCode(item) {
  if (item.status !== 'active') return false;
  if (!state.previousVisit) return false;
  return Number(item.firstSeenAt) > state.previousVisit;
}

function matchesSearch(item) {
  if (!state.query) return true;
  return item.code.toLowerCase().includes(state.query.toLowerCase());
}

function expiryChip(item) {
  if (item.status === 'expired') return { label: 'Expired', variant: 'danger' };
  if (!item.expiresAt) return null;
  const ms = new Date(item.expiresAt).getTime();
  if (Number.isNaN(ms)) return null;
  const days = Math.ceil((ms - Date.now()) / 86400000);
  if (days <= 0) return { label: 'Expired', variant: 'danger' };
  if (days <= SOON_DAYS) {
    return {
      label: `Expires in ${days} day${days === 1 ? '' : 's'}`,
      variant: 'warning'
    };
  }
  return null;
}

function statusOf(item) {
  if (effectiveReport(item)) return 'reported';
  if (effectiveUsageState(item) === 'used') return 'used';
  if (isNewCode(item)) return 'new';
  return 'unused';
}

function matchesTab(item) {
  const status = statusOf(item);
  switch (state.activeTab) {
    case 'new': return status === 'new';
    case 'unused': return status === 'unused';
    case 'used': return status === 'used';
    case 'reported': return status === 'reported';
    default: return true;
  }
}

function codeSeenMs(item) {
  for (const key of ['firstSeenAt', 'addedAt', 'verifiedAt', 'createdAt', 'created_at', 'timestamp']) {
    const ms = parseDateMs(item?.[key]);
    if (ms !== null) return ms;
  }
  return 0;
}

function sortCodes(list) {
  const arr = [...list];
  const byCode = (a, b) => String(a?.code ?? '').localeCompare(String(b?.code ?? ''));
  if (state.sort === 'az') {
    return arr.sort(byCode);
  }
  if (state.sort === 'expiring') {
    return arr.sort((a, b) => {
      const aMs = parseDateMs(a.expiresAt) ?? Number.POSITIVE_INFINITY;
      const bMs = parseDateMs(b.expiresAt) ?? Number.POSITIVE_INFINITY;
      if (aMs !== bMs) return aMs - bMs;
      return (codeSeenMs(b) - codeSeenMs(a)) || byCode(a, b);
    });
  }
  return sortNewestFirst(arr, codeSeenMs, (item) => String(item?.code ?? ''));
}

function statusBadge(item) {
  const status = statusOf(item);
  if (status === 'reported') return '<span class="chip chip-danger">Reported</span>';
  if (status === 'used') return '<span class="chip chip-success">Used</span>';
  if (status === 'new') return '<span class="chip chip-brand">New</span>';
  return '<span class="chip chip-info">Not used</span>';
}

function reportNote(item) {
  const report = effectiveReport(item);
  if (report) {
    const reasonLabel = REPORT_REASONS.find((r) => r.id === report.reason)?.label || 'Reported';
    return `Reported on ${formatShortDate(report.reportedAt)} - ${reasonLabel}. We are checking this code; your copy stays usable.`;
  }
  if (isQueuedMark(item)) {
    return 'Queued - this mark sends when you sign in. You keep your copy either way.';
  }
  if (!state.authenticated && item.status === 'active') {
    return 'Copying works as a guest. Marking used saves in this browser and syncs when you sign in.';
  }
  return '';
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

async function mergeLocalUsedOnLogin(signal) {
  if (!state.authenticated || state.localUsed.size === 0) return;
  const known = new Set(state.codes.map((c) => c.code));
  const deltas = Array.from(state.localUsed).filter((code) => {
    if (!known.has(code)) return false;
    const match = state.codes.find((c) => c.code === code);
    return match && match.usageState !== 'used';
  });

  if (deltas.length > 0) {
    await Promise.all(deltas.map((code) =>
      fetchJson(`/api/codes/${encodeURIComponent(code)}/used`, {
        method: 'POST',
        signal,
        body: JSON.stringify({ source: 'web' })
      }).catch(() => null)
    ));
  }

  state.localUsed.clear();
  state.lastVisit = Date.now();
  persistLocalState();
}

function renderActiveCard(item) {
  const status = statusOf(item);
  const usageUsed = effectiveUsageState(item) === 'used';
  const isReported = status === 'reported';
  const exp = expiryChip(item);
  const busy = state.pendingCodes.has(item.code);

  const badges = [statusBadge(item)];
  if (exp) badges.push(`<span class="chip chip-${exp.variant}">${escHtml(exp.label)}</span>`);
  if (isQueuedMark(item)) badges.push('<span class="chip chip-warning">Queued</span>');

  const metaParts = [];
  if (item.addedAt) metaParts.push(`Added ${formatShortDate(item.addedAt)}`);
  if (item.expiresAt) metaParts.push(`Expires ${formatShortDate(item.expiresAt)}`);
  else metaParts.push('No expiry listed');

  const note = reportNote(item);
  const guestHelp = !state.authenticated && !usageUsed && !isReported && !isQueuedMark(item)
    ? '<p class="code-note">Sign in to sync this mark across Web, PC and Android. Copying works as a guest.</p>'
    : '';

  return `
    <article class="code-card${usageUsed ? ' is-used' : ''}${isReported ? ' is-reported' : ''}" data-code="${escHtml(item.code)}">
      <div class="code-card-top">
        <code class="code-value">${escHtml(item.code)}</code>
        <div class="code-badges">${badges.join('')}</div>
      </div>
      <div class="code-meta">
        <span>${escHtml(metaParts.join(' · '))}</span>
      </div>
      ${note ? `<p class="code-note">${escHtml(note)}</p>` : guestHelp}
      <div class="code-actions">
        <button type="button" class="btn btn-secondary btn-copy" data-action="copy" data-code="${escHtml(item.code)}">
          Copy
        </button>
        <button type="button" class="btn ${usageUsed ? 'btn-success' : 'btn-secondary'} btn-used-toggle" data-action="toggle-used" data-code="${escHtml(item.code)}" aria-pressed="${usageUsed ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>
          ${usageUsed ? 'Undo' : 'Mark used'}
        </button>
        <button type="button" class="btn btn-ghost btn-report" data-action="report" data-code="${escHtml(item.code)}" title="${state.authenticated ? (isReported ? 'View your report' : 'Report this code') : 'Sign in to report'}" ${busy ? 'disabled' : ''}>
          ${isReported ? 'View report' : 'Report'}
        </button>
      </div>
    </article>
  `;
}

function renderExpiredCard(item) {
  const metaParts = [];
  if (item.addedAt) metaParts.push(`Added ${formatShortDate(item.addedAt)}`);
  if (item.expiredAt) metaParts.push(`Expired ${formatShortDate(item.expiredAt)}`);

  return `
    <article class="code-card code-card-expired" data-code="${escHtml(item.code)}">
      <div class="code-card-top">
        <code class="code-value">${escHtml(item.code)}</code>
        <div class="code-badges"><span class="chip chip-muted">Expired</span></div>
      </div>
      <div class="code-meta">
        <span>${escHtml(metaParts.join(' · ') || 'Expired')}</span>
      </div>
    </article>
  `;
}

function renderSortMarkup() {
  return `
    <div class="codes-sortrow">
      <span class="codes-sort-label" id="codes-sort-label">Sort</span>
      <div class="segmented" role="group" aria-labelledby="codes-sort-label">
        ${SORTS.map((s) => `
          <button type="button" data-sort="${s.id}" aria-pressed="${state.sort === s.id}">${escHtml(s.label)}</button>
        `).join('')}
      </div>
    </div>
  `;
}

function renderShellMarkup() {
  return `
    <div class="codes-module" id="codes-module-root">
      <section class="card codes-hero-card" aria-labelledby="codes-page-heading">
        <div class="codes-hero-head">
          <div>
            <h2 id="codes-page-heading" class="page-header-title">Redeem codes</h2>
            <p class="page-header-sub">Copy a code, paste it in the game, then mark it used.</p>
          </div>
          <div class="codes-header-actions">
            <div class="codes-counter-box" aria-live="polite">
              <span class="codes-counter-value" id="codes-counter">You used 0 of 0</span>
              <span class="codes-counter-meta" id="codes-meta">Checking latest codes…</span>
            </div>
            <button type="button" id="codes-refresh-btn" class="btn btn-secondary btn-sm codes-refresh-btn" title="Refresh redeem codes">
              <i data-lucide="refresh-cw" aria-hidden="true"></i>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div class="codes-progress-row" aria-label="Progress through active codes">
          <div class="codes-progress-track">
            <div class="codes-progress-fill" id="codes-progress-fill"></div>
          </div>
          <span class="codes-remaining-label" id="codes-remaining-label">0 left</span>
        </div>

        <div class="codes-expired-line" style="display:flex;justify-content:flex-end">
          <button type="button" id="codes-expired-jump" class="btn btn-ghost btn-sm" hidden></button>
        </div>

        <div id="anon-notice" class="codes-banner codes-banner-info" hidden>
          <div class="codes-banner-btn-row">
            <span>Saved in this browser only. <button type="button" id="codes-signin-btn" class="codes-inline-signin">Sign in</button> to sync across Web, PC, and Android.</span>
          </div>
        </div>

        <div id="stale-banner" class="codes-banner codes-banner-warning" role="status" hidden>
          <span id="stale-banner-text">Source last updated —</span>
        </div>

        <div id="codes-offline-banner" class="codes-banner codes-banner-info" role="status" hidden>
          <div class="codes-banner-btn-row">
            <span><strong>Last known list - offline.</strong> <span id="codes-offline-text">Saved —</span> Copying still works.</span>
            <span id="codes-offline-queue" class="chip chip-warning" hidden></span>
          </div>
        </div>
      </section>

      <section class="card codes-controls" aria-label="Filter, sort and search codes" style="position:sticky;top:0;z-index:6;padding:10px 12px">
        <div class="codes-tabs" role="tablist" aria-label="Code status filter">
          <button type="button" class="codes-tab is-active" role="tab" aria-selected="true" data-tab="all" id="tab-all" title="All codes (use Left and Right arrow keys to switch tabs)">
            All <span class="codes-tab-count" id="count-all">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="new" id="tab-new" title="New codes (use Left and Right arrow keys to switch tabs)">
            New <span class="codes-tab-count" id="count-new">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="unused" id="tab-unused" title="Not used codes (use Left and Right arrow keys to switch tabs)">
            Not used <span class="codes-tab-count" id="count-unused">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="used" id="tab-used" title="Used codes (use Left and Right arrow keys to switch tabs)">
            Used <span class="codes-tab-count" id="count-used">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="reported" id="tab-reported" title="Reported codes (use Left and Right arrow keys to switch tabs)">
            Reported <span class="codes-tab-count" id="count-reported">0</span>
          </button>
          <span class="codes-tabs-hint" aria-hidden="true" style="font-size:var(--fs-75);color:var(--text-muted);white-space:nowrap"><kbd>&larr;</kbd> <kbd>&rarr;</kbd> switch tabs</span>
        </div>

        <div class="codes-search-wrap">
          <label for="codes-search" class="codes-sr-only">Search redeem codes</label>
          <input
            id="codes-search"
            class="codes-search-input"
            type="search"
            placeholder="Search codes (press /)"
            autocomplete="off"
            spellcheck="false"
          />
          <button type="button" id="codes-search-clear" class="btn btn-secondary btn-sm" hidden>Clear</button>
          <span class="codes-search-hint" aria-hidden="true" style="font-size:var(--fs-80);color:var(--text-muted);white-space:nowrap"><kbd>/</kbd> to search</span>
        </div>

        ${renderSortMarkup()}
      </section>

      <section id="codes-state-panel" class="card codes-state-card" hidden>
        <h3 id="codes-state-title" class="card-header-title">Loading codes…</h3>
        <p id="codes-state-msg" class="card-sub"></p>
        <div id="codes-state-actions" class="codes-state-actions" hidden>
          <button type="button" id="codes-retry-btn" class="btn btn-primary btn-sm">Try again</button>
          <button type="button" id="codes-state-clear-btn" class="btn btn-secondary btn-sm" hidden>Clear search</button>
          <button type="button" id="codes-state-all-btn" class="btn btn-secondary btn-sm" hidden>View all codes</button>
          <a id="codes-wiki-link" class="btn btn-secondary btn-sm" href="/wiki">Browse the wiki</a>
        </div>
      </section>

      <section id="active-codes-section" aria-label="Active redeem codes">
        <div id="active-codes-list" class="codes-grid"></div>
      </section>

      <section class="card codes-carousel" id="codes-carousel" aria-label="Quick copy next uncopied code">
        <div class="codes-carousel-info">
          <span class="codes-carousel-pos" id="codes-carousel-pos">Loading codes…</span>
          <span class="badge badge-cyan" id="codes-carousel-status" hidden></span>
        </div>

        <button type="button" class="codes-carousel-copy" id="codes-carousel-copy">
          <strong class="codes-carousel-code" id="codes-carousel-code">----------</strong>
          <span class="codes-carousel-hint" id="codes-carousel-hint">Click to copy this code</span>
        </button>

        <div class="codes-carousel-report-row" style="display:flex;justify-content:center;margin-top:8px">
          <button type="button" class="btn btn-warning btn-sm codes-carousel-report" id="codes-carousel-report" aria-label="Report code" disabled>Report code</button>
        </div>

        <div class="codes-carousel-controls">
          <button type="button" class="btn btn-secondary btn-sm codes-carousel-nav" id="codes-carousel-prev" aria-label="Previous uncopied code" title="Previous uncopied code">
            <i data-lucide="chevron-left" aria-hidden="true"></i>
            <span>Previous</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm codes-carousel-used" id="codes-carousel-used" aria-pressed="false" title="Mark this code as used">Mark used</button>
          <button type="button" class="btn btn-secondary btn-sm codes-carousel-nav" id="codes-carousel-next" aria-label="Next uncopied code" title="Next uncopied code">
            <span>Next</span>
            <i data-lucide="chevron-right" aria-hidden="true"></i>
          </button>
        </div>
      </section>

      <section id="expired-codes-section" class="codes-expired-section" aria-label="Expired redeem codes" hidden>
        <details id="expired-details" class="card codes-expired-card">
          <summary id="expired-summary" class="codes-expired-summary">Expired codes (0)</summary>
          <div id="expired-codes-list" class="codes-grid codes-expired-grid"></div>
        </details>
      </section>

      <footer class="codes-footer">
        <span>Codes mirrored from <a href="https://codes.yar.gg" target="_blank" rel="noopener noreferrer" class="link-underline">yar.gg</a></span>
        <span id="codes-aggregate-note" class="codes-aggregate-note"></span>
      </footer>

      <div id="codes-live-region" class="codes-sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
    </div>
  `;
}

function showStatePanel({
  title,
  message,
  withActions = true,
  retryLabel = 'Try again',
  showRetry = true,
  showClear = false,
  showAll = false,
  showWiki = true
}) {
  const statePanel = $('codes-state-panel');
  const activeSection = $('active-codes-section');
  const expiredSection = $('expired-codes-section');
  const carousel = $('codes-carousel');
  if (!statePanel) return;
  if (activeSection) {
    activeSection.hidden = true;
    const list = $('active-codes-list');
    if (list) list.innerHTML = '';
  }
  if (expiredSection) expiredSection.hidden = true;
  if (carousel) carousel.hidden = true;
  const expiredJump = $('codes-expired-jump');
  if (expiredJump) expiredJump.hidden = true;
  statePanel.hidden = false;
  $('codes-state-title').textContent = title;
  $('codes-state-msg').textContent = message;
  const actions = $('codes-state-actions');
  if (actions) actions.hidden = !withActions;
  const retryBtn = $('codes-retry-btn');
  if (retryBtn) {
    retryBtn.hidden = !showRetry;
    retryBtn.textContent = retryLabel;
  }
  const clearBtn = $('codes-state-clear-btn');
  if (clearBtn) clearBtn.hidden = !showClear;
  const allBtn = $('codes-state-all-btn');
  if (allBtn) allBtn.hidden = !showAll;
  const wikiLink = $('codes-wiki-link');
  if (wikiLink) wikiLink.hidden = !showWiki;
}

function renderView() {
  const root = $('codes-module-root');
  if (!root) return;

  if (state.unavailable) {
    showStatePanel({
      title: 'Redeem codes are currently unavailable',
      message: 'The redeem codes service is temporarily turned off. Check back later.',
      withActions: false
    });
    $('codes-counter').textContent = 'Unavailable';
    $('codes-meta').textContent = '';
    return;
  }

  if (state.error) {
    showStatePanel({
      title: 'Couldn\'t load codes',
      message: `${state.error} Codes you already copied are not affected, and nothing was marked used.`,
      withActions: true
    });
    $('codes-counter').textContent = 'Unavailable';
    $('codes-meta').textContent = 'Last attempt failed';
    return;
  }

  const allActive = state.codes.filter((c) => c.status === 'active');
  const allExpired = state.codes.filter((c) => c.status === 'expired');

  const expiredJump = $('codes-expired-jump');
  if (expiredJump) {
    expiredJump.hidden = allExpired.length === 0;
    expiredJump.textContent = allExpired.length === 1
      ? 'View 1 expired code'
      : `View ${allExpired.length} expired codes`;
  }

  const usedActiveCount = allActive.filter((c) => statusOf(c) === 'used').length;
  const unusedActiveCount = allActive.filter((c) => statusOf(c) === 'unused').length;
  const newActiveCount = allActive.filter((c) => statusOf(c) === 'new').length;
  const reportedActiveCount = allActive.filter((c) => statusOf(c) === 'reported').length;

  $('codes-counter').textContent = `You used ${usedActiveCount} of ${allActive.length}`;
  $('codes-meta').textContent = state.offline
    ? 'Offline - showing the last known list'
    : (state.updatedAt ? `Source updated ${formatDateTime(state.updatedAt)}` : 'Awaiting first sync');

  const pct = allActive.length > 0 ? Math.round((usedActiveCount / allActive.length) * 100) : 0;
  const fill = $('codes-progress-fill');
  if (fill) fill.style.width = `${pct}%`;
  const rem = $('codes-remaining-label');
  if (rem) rem.textContent = `${allActive.length - usedActiveCount} left`;

  $('count-all').textContent = String(allActive.length);
  $('count-new').textContent = String(newActiveCount);
  $('count-unused').textContent = String(unusedActiveCount);
  $('count-used').textContent = String(usedActiveCount);
  $('count-reported').textContent = String(reportedActiveCount);

  $('anon-notice').hidden = state.authenticated;

  const offlineBanner = $('codes-offline-banner');
  if (offlineBanner) {
    offlineBanner.hidden = !state.offline;
    if (state.offline) {
      const savedText = $('codes-offline-text');
      if (savedText) {
        savedText.textContent = state.savedAt
          ? `Saved ${formatDateTime(state.savedAt)}.`
          : 'Showing saved codes.';
      }
      const queued = $('codes-offline-queue');
      if (queued) {
        const queuedCount = state.pendingReports.size + (state.authenticated ? 0 : state.localUsed.size);
        queued.hidden = queuedCount === 0;
        queued.textContent = queuedCount > 0
          ? `${queuedCount} queued action${queuedCount === 1 ? '' : 's'} will sync`
          : '';
      }
    }
  }

  if (state.stale) {
    $('stale-banner').hidden = false;
    $('stale-banner-text').textContent = `Source last updated ${formatDateTime(state.updatedAt)} - showing last known codes.`;
  } else {
    $('stale-banner').hidden = true;
  }

  const aggEl = $('codes-aggregate-note');
  if (aggEl) {
    aggEl.textContent = state.aggregateUsersUsed > 0
      ? `${state.aggregateUsersUsed} MoonStomper account${state.aggregateUsersUsed === 1 ? '' : 's'} tracking codes`
      : '';
  }

  $('codes-carousel')?.removeAttribute('hidden');
  syncCarouselSelection(allActive);
  renderCarousel(allActive);

  root.querySelectorAll('.codes-tab').forEach((btn) => {
    const selected = btn.dataset.tab === state.activeTab;
    btn.classList.toggle('is-active', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  });
  root.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.sort === state.sort ? 'true' : 'false');
  });

  const activeList = $('active-codes-list');
  const activeSection = $('active-codes-section');
  const expiredSection = $('expired-codes-section');
  const expiredDetails = $('expired-details');
  const expiredSummary = $('expired-summary');
  const expiredList = $('expired-codes-list');

  const filteredActive = sortCodes(allActive.filter((c) => matchesSearch(c) && matchesTab(c)));
  const filteredExpired = sortNewestFirst(
    allExpired.filter(matchesSearch),
    codeSeenMs,
    (item) => String(item?.code ?? '')
  );

  $('codes-state-panel').hidden = true;
  expiredSection.hidden = true;
  expiredList.innerHTML = '';

  if (filteredActive.length === 0) {
    const noCodesAtAll = allActive.length === 0 && allExpired.length === 0 && !state.query;
    if (noCodesAtAll) {
      showStatePanel({
        title: 'No codes yet',
        message: 'New codes appear here when events and rewards are posted. You can read the wiki in the meantime, or check back after the next event.',
        withActions: true,
        retryLabel: 'Refresh codes'
      });
      return;
    }
    const noMatchInTab = state.query || state.activeTab !== 'all';
    if (noMatchInTab || filteredExpired.length === 0) {
      const title = state.query ? 'No codes match this search' : 'No codes in this filter';
      const message = state.query
        ? 'Try clearing your search, or switch to All to see every code.'
        : (state.activeTab === 'reported'
          ? 'Codes you report appear here so you can check their status. Nothing reported yet.'
          : 'You have no codes here yet. Try All, or check back after the next event post.');
      showStatePanel({
        title,
        message,
        withActions: true,
        showRetry: false,
        showClear: Boolean(state.query),
        showAll: state.activeTab !== 'all' || Boolean(state.query),
        showWiki: false
      });
      return;
    }
  }

  $('codes-state-panel').hidden = true;
  activeSection.hidden = filteredActive.length === 0;
  activeList.innerHTML = filteredActive.map(renderActiveCard).join('');

  if (filteredExpired.length > 0) {
    expiredSection.hidden = false;
    expiredDetails.open = Boolean(state.query);
    expiredSummary.textContent = `Expired codes (${filteredExpired.length})`;
    expiredList.innerHTML = filteredExpired.map(renderExpiredCard).join('');
  }
}

function getCarouselActiveList() {
  return state.codes.filter((c) => c.status === 'active');
}

function getUnusedActiveList(allActive) {
  return allActive.filter((c) => effectiveUsageState(c) !== 'used' && !effectiveReport(c));
}

function findNextUnusedAfter(allActive, fromCode) {
  if (!allActive.length) return null;
  const startIdx = fromCode ? allActive.findIndex((c) => c.code === fromCode) : -1;
  for (let offset = 1; offset <= allActive.length; offset++) {
    const candidate = allActive[(startIdx + offset) % allActive.length];
    if (candidate.code !== fromCode && effectiveUsageState(candidate) !== 'used' && !effectiveReport(candidate)) {
      return candidate.code;
    }
  }
  return null;
}

function syncCarouselSelection(allActive) {
  if (state.carouselCode) {
    const existing = allActive.find((c) => c.code === state.carouselCode);
    if (existing) return;
  }
  const unused = getUnusedActiveList(allActive);
  state.carouselCode = unused.length > 0 ? unused[0].code : null;
}

function moveCarousel(direction, { preferUnused = true } = {}) {
  const allActive = getCarouselActiveList();
  if (allActive.length === 0) {
    state.carouselCode = null;
    renderCarousel(allActive);
    return;
  }

  const currentIdx = state.carouselCode
    ? allActive.findIndex((c) => c.code === state.carouselCode)
    : (direction < 0 ? allActive.length : -1);

  for (let offset = 1; offset <= allActive.length; offset++) {
    const idx = ((currentIdx + direction * offset) % allActive.length + allActive.length) % allActive.length;
    const candidate = allActive[idx];
    const isUnused = effectiveUsageState(candidate) !== 'used' && !effectiveReport(candidate);
    if (!preferUnused || isUnused) {
      state.carouselCode = candidate.code;
      renderCarousel(allActive);
      return;
    }
  }

  const unused = getUnusedActiveList(allActive);
  state.carouselCode = preferUnused ? (unused[0]?.code || null) : allActive[0].code;
  renderCarousel(allActive);
}

function renderCarousel(allActive) {
  const section = $('codes-carousel');
  if (!section) return;
  section.hidden = false;

  const posEl = $('codes-carousel-pos');
  const statusEl = $('codes-carousel-status');
  const copyBtn = $('codes-carousel-copy');
  const codeEl = $('codes-carousel-code');
  const hintEl = $('codes-carousel-hint');
  const prevBtn = $('codes-carousel-prev');
  const nextBtn = $('codes-carousel-next');
  const reportBtn = $('codes-carousel-report');
  const usedBtn = $('codes-carousel-used');

  const unused = getUnusedActiveList(allActive);
  const currentItem = state.carouselCode
    ? allActive.find((c) => c.code === state.carouselCode) || null
    : null;
  const isDone = !currentItem;

  section.classList.toggle('is-done', isDone);
  if (prevBtn) prevBtn.disabled = allActive.length === 0;
  if (nextBtn) nextBtn.disabled = allActive.length === 0 || unused.length === 0;

  if (isDone) {
    posEl.textContent = allActive.length === 0 ? 'No active codes' : 'All Done!';
    statusEl.hidden = false;
    statusEl.className = 'badge badge-green';
    statusEl.textContent = allActive.length === 0 ? 'Empty' : `${allActive.length} / ${allActive.length} used`;
    copyBtn.disabled = true;
    codeEl.textContent = allActive.length === 0 ? 'No active codes' : 'All Done ✓';
    hintEl.textContent = allActive.length === 0
      ? 'Check back later for newly synced codes.'
      : 'All active codes have been marked used or reported. Mark one not used in the list to copy again.';
  } else {
    const usage = effectiveUsageState(currentItem);
    const isUsed = usage === 'used';
    const isReported = Boolean(effectiveReport(currentItem));
    const unusedIdx = unused.findIndex((c) => c.code === currentItem.code);
    posEl.textContent = unusedIdx >= 0
      ? `Uncopied ${unusedIdx + 1} of ${unused.length}`
      : `Code ${allActive.findIndex((c) => c.code === currentItem.code) + 1} of ${allActive.length}`;

    statusEl.hidden = false;
    if (isUsed) {
      statusEl.className = 'badge badge-green';
      statusEl.textContent = 'Used';
    } else if (isReported) {
      statusEl.className = 'badge badge-red';
      statusEl.textContent = 'Reported';
    } else if (isNewCode(currentItem)) {
      statusEl.className = 'badge badge-cyan';
      statusEl.textContent = 'New';
    } else {
      statusEl.className = 'badge badge-purple';
      statusEl.textContent = 'Not used';
    }

    copyBtn.disabled = false;
    codeEl.textContent = currentItem.code;
    hintEl.textContent = isUsed
      ? 'Click to copy this code again'
      : 'Click to copy this code';
  }

  if (usedBtn) {
    if (!currentItem) {
      usedBtn.disabled = true;
      usedBtn.textContent = 'Mark used';
      usedBtn.setAttribute('aria-pressed', 'false');
      usedBtn.removeAttribute('data-code');
    } else {
      const isUsed = effectiveUsageState(currentItem) === 'used';
      usedBtn.disabled = state.pendingCodes.has(currentItem.code);
      usedBtn.textContent = isUsed ? 'Undo' : 'Mark used';
      usedBtn.setAttribute('aria-pressed', isUsed ? 'true' : 'false');
      usedBtn.dataset.code = currentItem.code;
    }
  }

  if (reportBtn) {
    if (!currentItem) {
      reportBtn.disabled = true;
      reportBtn.textContent = 'Report code';
      reportBtn.removeAttribute('data-code');
    } else if (state.pendingCodes.has(currentItem.code)) {
      reportBtn.disabled = true;
      reportBtn.textContent = 'Saving…';
      reportBtn.dataset.code = currentItem.code;
    } else {
      reportBtn.disabled = false;
      reportBtn.dataset.code = currentItem.code;
      reportBtn.textContent = effectiveReport(currentItem) ? 'View report' : `Report ${currentItem.code}`;
      reportBtn.title = state.authenticated ? 'Report or view report for this code' : 'Sign in to report this code';
    }
  }
}

async function copyCarouselCode() {
  const allActive = getCarouselActiveList();
  const currentItem = state.carouselCode
    ? allActive.find((c) => c.code === state.carouselCode)
    : null;
  if (!currentItem) return;

  const code = currentItem.code;
  const copied = await copyText(code);
  if (!copied) {
    toast(`Copy failed — code is ${code}`, 'error');
    return;
  }

  state.lastCopiedCode = code;
  renderCarousel(allActive);
  announce(`Copied ${code} to clipboard`);
  toast(`Copied ${code}`, 'success');
}

async function setCodeUsedState(code, markAsUsed, signal) {
  const item = state.codes.find((c) => c.code === code);
  if (!item) return;

  const currentlyUsed = effectiveUsageState(item) === 'used';
  if (currentlyUsed === markAsUsed) {
    renderView();
    return;
  }

  if (!state.authenticated) {
    if (markAsUsed) state.localUsed.add(code);
    else state.localUsed.delete(code);
    state.lastVisit = Date.now();
    persistLocalState();
    if (state.carouselCode === code || !state.carouselCode) {
      state.carouselCode = code;
    }
    renderView();
    announce(markAsUsed ? `Marked ${code} as used (queued until sign-in)` : `Unmarked ${code}`);
    if (markAsUsed) toast('Marked used - queued until you sign in.', 'info');
    return;
  }

  const prevState = item.usageState;
  state.pendingCodes.add(code);
  item.usageState = markAsUsed ? 'used' : null;
  if (state.carouselCode === code || !state.carouselCode) {
    state.carouselCode = code;
  }
  renderView();

  try {
    const res = await fetchJson(`/api/codes/${encodeURIComponent(code)}/used`, {
      method: markAsUsed ? 'POST' : 'DELETE',
      signal,
      body: markAsUsed ? JSON.stringify({ source: 'web' }) : undefined
    });
    if (signal?.aborted) return;
    if (!res.ok) {
      item.usageState = prevState;
      toast(res.data?.error || 'Could not update code state.', 'error');
    } else {
      announce(markAsUsed ? `Marked ${code} as used` : `Unmarked ${code}`);
    }
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) return;
    item.usageState = prevState;
    toast('Network error while saving.', 'error');
  } finally {
    state.pendingCodes.delete(code);
    if (!signal?.aborted) renderView();
  }
}

async function handleToggleUsed(code, signal) {
  const item = state.codes.find((c) => c.code === code);
  if (!item) return;
  const currentlyUsed = effectiveUsageState(item) === 'used';
  await setCodeUsedState(code, !currentlyUsed, signal);
}

function buildReportSheetHtml(code, selectedReason) {
  const radios = REPORT_REASONS.map((r) => `
    <label class="codes-radio">
      <input type="radio" name="codes-report-reason" value="${escHtml(r.id)}" ${r.id === selectedReason ? 'checked' : ''}>
      <span class="codes-radio-copy"><b>${escHtml(r.label)}</b><span>${escHtml(r.help)}</span></span>
    </label>
  `).join('');
  return `
    <p class="codes-report-code">${escHtml(code)}</p>
    <p class="codes-report-intro">Reporting hides this code for review by the team. Your own copy stays usable and nothing is deleted for you.</p>
    <div class="codes-radio-group" role="radiogroup" aria-label="Reason for reporting">${radios}</div>
  `;
}

async function submitReport(code, reason, signal) {
  const item = state.codes.find((c) => c.code === code);
  if (!item) return true;

  const reportedAt = Date.now();
  const prevPending = state.pendingReports.get(code) || null;
  const prevUsage = item.usageState;
  const prevReport = { reason: item.reportReason, reportedAt: item.reportedAt };

  state.pendingReports.set(code, { code, reason, reportedAt });
  state.pendingCodes.add(code);
  renderView();

  try {
    const res = await fetchJson(`/api/codes/${encodeURIComponent(code)}/report`, {
      method: 'POST',
      signal,
      body: JSON.stringify({ source: 'web', reason })
    });
    if (signal?.aborted) return false;
    if (!res.ok) {
      if (prevPending) state.pendingReports.set(code, prevPending);
      else state.pendingReports.delete(code);
      item.usageState = prevUsage;
      item.reportReason = prevReport.reason;
      item.reportedAt = prevReport.reportedAt;
      toast(res.data?.error || 'Could not report code.', 'error');
      return false;
    }
    state.pendingReports.delete(code);
    item.reportReason = res.data?.reason || reason;
    item.reportedAt = Number(res.data?.reportedAt) || reportedAt;
    item.usageState = res.data?.state === 'used' ? 'used' : 'reported_expired';
    state.lastVisit = Date.now();
    persistLocalState();
    toast('Report sent. Thanks for helping keep codes clean.', 'success');
    announce(`Reported ${code}`);
    return true;
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) return false;
    // Network failure: keep the report queued locally and close the sheet.
    state.offline = true;
    state.lastVisit = Date.now();
    persistLocalState();
    toast('Report queued - it will send when you are back online.', 'info');
    announce(`Report for ${code} queued`);
    return true;
  } finally {
    state.pendingCodes.delete(code);
    if (!signal?.aborted) renderView();
  }
}

function currentCodesReturnPath({ report = '' } = {}) {
  const params = new URLSearchParams();
  if (state.activeTab && state.activeTab !== 'all') params.set('tab', state.activeTab);
  if (state.query) params.set('q', state.query);
  if (state.carouselCode) params.set('code', state.carouselCode);
  if (report) params.set('report', report);
  const qs = params.toString();
  return qs ? `/codes?${qs}` : '/codes';
}

function buildGuestReportHtml(code) {
  return `
    <p class="codes-report-code">${escHtml(code)}</p>
    <p class="codes-report-intro">Sign in to report this code for review. Your tab, search and scroll position stay as they are, and you come straight back here.</p>
  `;
}

function openReportSheet(code, signal) {
  const item = state.codes.find((c) => c.code === code);
  if (!item) return;

  if (!state.authenticated) {
    const returnPath = currentCodesReturnPath({ report: code });
    openOverlay({
      title: 'Sign in to report',
      bodyHtml: buildGuestReportHtml(code),
      variant: 'sheet',
      confirmLabel: 'Sign in',
      cancelLabel: 'Cancel',
      onConfirm: () => {
        try {
          sessionStorage.setItem(SCROLL_STORAGE_KEY, String(Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0))));
        } catch {}
        openLoginScreen({
          returnPath,
          reason: `Sign in to report ${code}. You will come back to the same codes view.`,
          canReturnToCodes: true
        });
        return true;
      }
    });
    return;
  }

  const existing = effectiveReport(item);
  const handle = openOverlay({
    title: 'Report this code',
    bodyHtml: buildReportSheetHtml(code, existing?.reason || 'used'),
    variant: 'sheet',
    confirmLabel: 'Send report',
    cancelLabel: 'Cancel',
    initialFocus: 'input[name="codes-report-reason"]',
    onConfirm: () => {
      const picked = handle?.element?.querySelector('input[name="codes-report-reason"]:checked');
      const reason = picked?.value || 'expired';
      return submitReport(code, reason, signal);
    }
  });
}

async function flushPendingReports(signal) {
  if (!state.authenticated || state.pendingReports.size === 0) return;
  const entries = Array.from(state.pendingReports.values());
  for (const entry of entries) {
    try {
      const res = await fetchJson(`/api/codes/${encodeURIComponent(entry.code)}/report`, {
        method: 'POST',
        signal,
        body: JSON.stringify({ source: 'web', reason: entry.reason })
      });
      if (signal?.aborted) return;
      if (res.ok) {
        const item = state.codes.find((c) => c.code === entry.code);
        if (item) {
          item.reportReason = res.data?.reason || entry.reason;
          item.reportedAt = Number(res.data?.reportedAt) || entry.reportedAt;
          item.usageState = res.data?.state === 'used' ? 'used' : 'reported_expired';
        }
        state.offline = false;
      }
      // Drop rejected (unknown code/rate-limited) reports instead of wedging
      // the queue; network errors break out and keep the queue for next time.
      state.pendingReports.delete(entry.code);
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) return;
      break;
    }
  }
  state.lastVisit = Date.now();
  persistLocalState();
}

function cacheSnapshot() {
  state.savedAt = Date.now();
  state.cachedSnapshot = {
    codes: state.codes.slice(0, SNAPSHOT_LIMIT),
    updatedAt: state.updatedAt,
    savedAt: state.savedAt,
    authenticated: state.authenticated
  };
  persistLocalState();
}

function stripPrivateUsage(codes) {
  return codes.map((c) => ({
    ...c,
    usageState: null,
    usageMarkedAt: null,
    usageSource: null,
    reportReason: null,
    reportedAt: null
  }));
}

async function loadData(signal) {
  state.unavailable = false;
  state.error = null;
  const refreshBtn = $('codes-refresh-btn');
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    const [codesRes, statsRes] = await Promise.all([
      fetchJson('/api/codes?status=all', { signal }),
      fetchJson('/api/codes/stats', { signal })
    ]);
    if (signal?.aborted) return;

    if (codesRes.status === 503 || codesRes.data?.code === 'CODES_DISABLED') {
      state.unavailable = true;
      state.offline = false;
      renderView();
      return;
    }

    if (!codesRes.ok || !codesRes.data) {
      throw new Error(codesRes.data?.error || 'Could not load redeem codes.');
    }

    state.authenticated = Boolean(codesRes.data.authenticated);
    state.codes = Array.isArray(codesRes.data.codes) ? codesRes.data.codes : [];
    state.stale = Boolean(codesRes.data.stale);
    state.updatedAt = codesRes.data.updatedAt || null;
    state.offline = false;

    if (statsRes.ok && statsRes.data) {
      state.aggregateUsersUsed = Number(statsRes.data.aggregateUsersUsed) || 0;
    }

    await flushPendingReports(signal);
    if (signal?.aborted) return;

    if (state.authenticated && state.localUsed.size > 0) {
      await mergeLocalUsedOnLogin(signal);
      if (signal?.aborted) return;
      const [refreshedCodes, refreshedStats] = await Promise.all([
        fetchJson('/api/codes?status=all', { signal }),
        fetchJson('/api/codes/stats', { signal })
      ]);
      if (signal?.aborted) return;
      if (refreshedCodes.ok && refreshedCodes.data) {
        state.codes = Array.isArray(refreshedCodes.data.codes) ? refreshedCodes.data.codes : [];
      }
      if (refreshedStats.ok && refreshedStats.data) {
        state.aggregateUsersUsed = Number(refreshedStats.data.aggregateUsersUsed) || 0;
      }
    }

    cacheSnapshot();
    renderView();
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) return;
    const cached = state.cachedSnapshot;
    if (cached && Array.isArray(cached.codes) && cached.codes.length > 0) {
      state.codes = state.authenticated
        ? cached.codes
        : stripPrivateUsage(cached.codes);
      state.updatedAt = cached.updatedAt || state.updatedAt;
      state.savedAt = cached.savedAt || state.savedAt;
      state.offline = true;
      state.error = null;
      renderView();
    } else {
      state.offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      state.error = err?.message || 'Could not load redeem codes.';
      renderView();
    }
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

function bindModuleEvents(root, signal) {
  const tabs = Array.from(root.querySelectorAll('.codes-tab'));
  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      state.activeTab = tab.dataset.tab || 'all';
      renderView();
    });
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const next = tabs[(idx + delta + tabs.length) % tabs.length];
        next.focus();
        state.activeTab = next.dataset.tab || 'all';
        renderView();
      }
    });
  });

  root.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sort = btn.dataset.sort || 'newest';
      renderView();
    });
  });

  const searchInput = $('codes-search');
  const clearBtn = $('codes-search-clear');
  if (searchInput) {
    searchInput.value = state.query;
    if (clearBtn) clearBtn.hidden = !state.query;
    searchInput.addEventListener('input', () => {
      state.query = searchInput.value.trim();
      if (clearBtn) clearBtn.hidden = !state.query;
      renderView();
    });
  }
  const clearSearch = () => {
    state.query = '';
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    if (clearBtn) clearBtn.hidden = true;
    renderView();
  };
  if (clearBtn) {
    clearBtn.addEventListener('click', clearSearch);
  }
  $('codes-state-clear-btn')?.addEventListener('click', clearSearch);
  $('codes-state-all-btn')?.addEventListener('click', () => {
    state.query = '';
    state.activeTab = 'all';
    if (searchInput) searchInput.value = '';
    if (clearBtn) clearBtn.hidden = true;
    renderView();
  });
  $('codes-expired-jump')?.addEventListener('click', () => {
    const details = $('expired-details');
    const section = $('expired-codes-section');
    if (!details) return;
    details.open = true;
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try { $('expired-summary')?.focus(); } catch {}
  });

  document.addEventListener('keydown', (e) => {
    const activeSearch = $('codes-search');
    if (!activeSearch || e.key !== '/' || document.activeElement === activeSearch) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      e.preventDefault();
      activeSearch.focus();
    }
  }, signal ? { signal } : undefined);

  $('codes-signin-btn')?.addEventListener('click', () => {
    openLoginScreen({ returnPath: '/codes', canReturnToCodes: true });
  });

  $('codes-retry-btn')?.addEventListener('click', () => {
    loadData(signal);
  });

  $('codes-refresh-btn')?.addEventListener('click', () => {
    loadData(signal);
  });

  $('codes-carousel-copy')?.addEventListener('click', () => {
    copyCarouselCode();
  });

  $('codes-carousel-prev')?.addEventListener('click', () => {
    moveCarousel(-1, { preferUnused: true });
  });

  $('codes-carousel-next')?.addEventListener('click', () => {
    moveCarousel(1, { preferUnused: true });
  });

  $('codes-carousel-used')?.addEventListener('click', () => {
    const btn = $('codes-carousel-used');
    const code = btn?.dataset.code || state.carouselCode;
    if (code) handleToggleUsed(code, signal);
  });

  $('codes-carousel-report')?.addEventListener('click', () => {
    const btn = $('codes-carousel-report');
    const code = btn?.dataset.code || state.carouselCode;
    if (code) openReportSheet(code, signal);
  });

  const onOffline = () => {
    state.offline = true;
    renderView();
  };
  const onOnline = () => {
    loadData(signal);
  };
  window.addEventListener('offline', onOffline, signal ? { signal } : undefined);
  window.addEventListener('online', onOnline, signal ? { signal } : undefined);

  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action][data-code]');
    if (!btn) return;
    const action = btn.dataset.action;
    const code = btn.dataset.code;
    if (!code) return;

    if (action === 'copy') {
      const copied = await copyText(code);
      if (copied) {
        const orig = btn.textContent;
        btn.classList.add('is-success');
        btn.textContent = 'Copied!';
        announce(`Copied ${code} to clipboard`);
        toast(`Copied ${code} - paste it in the game.`, 'success');
        setTimeout(() => {
          btn.classList.remove('is-success');
          btn.textContent = orig;
        }, 1400);
      } else {
        toast(`Copy failed — code is ${code}`, 'error');
      }
      return;
    }

    if (action === 'toggle-used') {
      await handleToggleUsed(code, signal);
      return;
    }

    if (action === 'report') {
      openReportSheet(code, signal);
    }
  });
}

export async function renderCodes() {
  const signal = getNavigationSignal();
  const local = readLocalState();
  state.localUsed = new Set(local.used);
  state.pendingReports = new Map(local.pendingReports.map((r) => [r.code, r]));
  state.previousVisit = local.lastVisit;
  state.cachedSnapshot = local.snapshot;
  state.savedAt = local.snapshot?.savedAt || null;
  state.lastVisit = Date.now();
  persistLocalState();

  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab');
  if (['all', 'new', 'unused', 'used', 'reported'].includes(tabParam)) state.activeTab = tabParam;
  const qParam = params.get('q');
  if (qParam !== null) state.query = qParam;
  const codeParam = params.get('code');
  if (codeParam) state.carouselCode = codeParam;
  const reportParam = params.get('report');

  if (!$('page-content')) return;
  setLoading(renderShellMarkup());
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    try { window.lucide.createIcons(); } catch {}
  }

  const root = $('codes-module-root');
  if (!root) return;
  bindModuleEvents(root, signal);
  await loadData(signal);
  if (signal?.aborted) return;

  if (reportParam && state.authenticated) {
    if (params.has('report')) {
      params.delete('report');
      const qs = params.toString();
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
      } catch {}
    }
    openReportSheet(reportParam, signal);
  }

  let savedScroll = NaN;
  try {
    const raw = sessionStorage.getItem(SCROLL_STORAGE_KEY);
    if (raw !== null) {
      sessionStorage.removeItem(SCROLL_STORAGE_KEY);
      savedScroll = Number(raw);
    }
  } catch {}
  if (Number.isFinite(savedScroll) && savedScroll > 0) {
    requestAnimationFrame(() => {
      if (signal?.aborted) return;
      const currentRoot = $('codes-module-root');
      if (!currentRoot || !currentRoot.isConnected) return;
      try { window.scrollTo(0, savedScroll); } catch {}
    });
  }
}
