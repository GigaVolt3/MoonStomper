'use strict';

import { $, escHtml, toast, setLoading } from '../core.js';
import { getNavigationSignal, openLoginScreen } from '../app.js';

const STORAGE_KEY = 'moonstomper_codes_local';

const state = {
  authenticated: false,
  codes: [],
  stale: false,
  updatedAt: null,
  aggregateUsersUsed: 0,
  activeTab: 'all',
  query: '',
  previousVisit: 0,
  localUsed: new Set(),
  pendingCodes: new Set(),
  unavailable: false,
  error: null,
  carouselCode: null,
  lastCopiedCode: null
};

function readLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { used: [], lastVisit: 0 };
    const parsed = JSON.parse(raw);
    const used = Array.isArray(parsed?.used)
      ? parsed.used.map((c) => String(c || '').trim()).filter(Boolean)
      : [];
    const lastVisit = Number(parsed?.lastVisit) || 0;
    return { used, lastVisit };
  } catch {
    return { used: [], lastVisit: 0 };
  }
}

function writeLocalState(usedSet, lastVisit) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      used: Array.from(usedSet),
      lastVisit: Number(lastVisit) || Date.now()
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

function isNewCode(item) {
  if (item.status !== 'active') return false;
  if (!state.previousVisit) return false;
  return Number(item.firstSeenAt) > state.previousVisit;
}

function matchesSearch(item) {
  if (!state.query) return true;
  return item.code.toLowerCase().includes(state.query.toLowerCase());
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
  writeLocalState(state.localUsed, Date.now());
}

function renderActiveCard(item) {
  const usage = effectiveUsageState(item);
  const isUsed = usage === 'used';
  const isReported = usage === 'reported_expired';
  const isNew = isNewCode(item);
  const busy = state.pendingCodes.has(item.code);

  const badges = [];
  if (isNew) badges.push('<span class="badge badge-cyan">New</span>');
  if (isUsed) badges.push('<span class="badge badge-green">Used</span>');
  else if (isReported) badges.push('<span class="badge badge-yellow">Pending check</span>');
  else badges.push('<span class="badge badge-purple">Active</span>');

  const metaParts = [];
  if (item.addedAt) metaParts.push(`Added ${formatShortDate(item.addedAt)}`);
  if (item.expiresAt) metaParts.push(`Expires ${formatShortDate(item.expiresAt)}`);
  else metaParts.push('No expiry listed');

  return `
    <article class="code-card${isUsed ? ' is-used' : ''}" data-code="${escHtml(item.code)}">
      <div class="code-card-top">
        <code class="code-value">${escHtml(item.code)}</code>
        <div class="code-badges">${badges.join('')}</div>
      </div>
      <div class="code-meta">
        <span>${escHtml(metaParts.join(' · '))}</span>
      </div>
      <div class="code-actions">
        <button type="button" class="btn btn-primary btn-copy" data-action="copy" data-code="${escHtml(item.code)}">
          Copy
        </button>
        <button type="button" class="btn ${isUsed ? 'btn-success' : 'btn-secondary'} btn-used-toggle" data-action="toggle-used" data-code="${escHtml(item.code)}" aria-pressed="${isUsed ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>
          ${isUsed ? 'Used' : 'Mark used'}
        </button>
        <button type="button" class="btn btn-warning" data-action="report" data-code="${escHtml(item.code)}" ${(busy || isReported) ? 'disabled' : ''} title="Report this code as expired">
          ${isReported ? 'Reported' : 'Report expired'}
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
        <div class="code-badges"><span class="badge badge-gray">Expired</span></div>
      </div>
      <div class="code-meta">
        <span>${escHtml(metaParts.join(' · ') || 'Expired')}</span>
      </div>
    </article>
  `;
}

function renderShellMarkup() {
  return `
    <div class="codes-module" id="codes-module-root">
      <section class="card codes-hero-card" aria-labelledby="codes-page-heading">
        <div class="codes-hero-head">
          <div>
            <h2 id="codes-page-heading" class="page-header-title">Where Winds Meet Codes</h2>
            <p class="page-header-sub">Copy active gift codes and keep your claimed list synced across Web, Windows, and Android.</p>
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

        <div id="anon-notice" class="codes-banner codes-banner-info" hidden>
          <div class="codes-banner-btn-row">
            <span>Saved in this browser only. <button type="button" id="codes-signin-btn" class="codes-inline-signin">Sign in</button> to sync across Web, PC, and Android.</span>
          </div>
        </div>

        <div id="stale-banner" class="codes-banner codes-banner-warning" role="status" hidden>
          <span id="stale-banner-text">Source last updated —</span>
        </div>
      </section>

      <section class="card codes-carousel" id="codes-carousel" aria-label="Quick copy next uncopied code">
        <div class="codes-carousel-info">
          <span class="codes-carousel-pos" id="codes-carousel-pos">Loading codes…</span>
          <span class="badge badge-cyan" id="codes-carousel-status" hidden></span>
        </div>

        <button type="button" class="codes-carousel-copy" id="codes-carousel-copy">
          <strong class="codes-carousel-code" id="codes-carousel-code">----------</strong>
          <span class="codes-carousel-hint" id="codes-carousel-hint">Click to copy this code and advance to the next uncopied code</span>
        </button>

        <div class="codes-carousel-controls">
          <button type="button" class="btn btn-secondary btn-sm codes-carousel-nav" id="codes-carousel-prev" aria-label="Previous code" title="Previous code">
            <i data-lucide="chevron-left" aria-hidden="true"></i>
            <span>Previous</span>
          </button>
          <button type="button" class="btn btn-warning btn-sm codes-carousel-report" id="codes-carousel-report" disabled>
            Copy a code first
          </button>
          <button type="button" class="btn btn-secondary btn-sm codes-carousel-nav" id="codes-carousel-next" aria-label="Next uncopied code" title="Next uncopied code">
            <span>Next</span>
            <i data-lucide="chevron-right" aria-hidden="true"></i>
          </button>
        </div>
      </section>

      <section class="codes-controls" aria-label="Filter and search codes">
        <div class="codes-tabs" role="tablist" aria-label="Code status filter">
          <button type="button" class="codes-tab is-active" role="tab" aria-selected="true" data-tab="all" id="tab-all">
            All <span class="codes-tab-count" id="count-all">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="unused" id="tab-unused">
            Unused <span class="codes-tab-count" id="count-unused">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="used" id="tab-used">
            Used <span class="codes-tab-count" id="count-used">0</span>
          </button>
          <button type="button" class="codes-tab" role="tab" aria-selected="false" data-tab="expired" id="tab-expired">
            Expired <span class="codes-tab-count" id="count-expired">0</span>
          </button>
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
        </div>
      </section>

      <section id="codes-state-panel" class="card codes-state-card" hidden>
        <h3 id="codes-state-title" class="card-header-title">Loading codes…</h3>
        <p id="codes-state-msg" class="card-sub"></p>
        <div id="codes-state-actions" class="codes-state-actions" hidden>
          <button type="button" id="codes-retry-btn" class="btn btn-primary btn-sm">Try again</button>
        </div>
      </section>

      <section id="active-codes-section" aria-label="Active redeem codes">
        <div id="active-codes-list" class="codes-grid"></div>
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

function renderView() {
  const root = $('codes-module-root');
  if (!root) return;

  const statePanel = $('codes-state-panel');
  const stateTitle = $('codes-state-title');
  const stateMsg = $('codes-state-msg');
  const stateActions = $('codes-state-actions');
  const activeSection = $('active-codes-section');
  const activeList = $('active-codes-list');
  const expiredSection = $('expired-codes-section');
  const expiredDetails = $('expired-details');
  const expiredSummary = $('expired-summary');
  const expiredList = $('expired-codes-list');
  const anonNotice = $('anon-notice');
  const staleBanner = $('stale-banner');
  const staleText = $('stale-banner-text');

  if (state.unavailable) {
    activeSection.hidden = true;
    expiredSection.hidden = true;
    anonNotice.hidden = true;
    staleBanner.hidden = true;
    const carousel = $('codes-carousel');
    if (carousel) carousel.hidden = true;
    statePanel.hidden = false;
    stateTitle.textContent = 'Redeem codes are currently unavailable';
    stateMsg.textContent = 'The redeem codes service is temporarily turned off. Check back later.';
    stateActions.hidden = true;
    $('codes-counter').textContent = 'Unavailable';
    $('codes-meta').textContent = '';
    return;
  }

  if (state.error) {
    activeSection.hidden = true;
    expiredSection.hidden = true;
    const carousel = $('codes-carousel');
    if (carousel) carousel.hidden = true;
    statePanel.hidden = false;
    stateTitle.textContent = 'Could not load redeem codes';
    stateMsg.textContent = state.error;
    stateActions.hidden = false;
    return;
  }

  const allActive = state.codes.filter((c) => c.status === 'active');
  const allExpired = state.codes.filter((c) => c.status === 'expired');

  const usedActiveCount = allActive.filter((c) => effectiveUsageState(c) === 'used').length;
  const unusedActiveCount = allActive.length - usedActiveCount;

  $('codes-counter').textContent = `You used ${usedActiveCount} of ${allActive.length}`;
  $('codes-meta').textContent = state.updatedAt
    ? `Source updated ${formatDateTime(state.updatedAt)}`
    : 'Awaiting first sync';

  const pct = allActive.length > 0 ? Math.round((usedActiveCount / allActive.length) * 100) : 0;
  const fill = $('codes-progress-fill');
  if (fill) fill.style.width = `${pct}%`;
  const rem = $('codes-remaining-label');
  if (rem) rem.textContent = `${unusedActiveCount} left`;

  syncCarouselSelection(allActive);
  renderCarousel(allActive);

  $('count-all').textContent = String(allActive.length);
  $('count-unused').textContent = String(unusedActiveCount);
  $('count-used').textContent = String(usedActiveCount);
  $('count-expired').textContent = String(allExpired.length);

  anonNotice.hidden = state.authenticated;

  if (state.stale) {
    staleBanner.hidden = false;
    staleText.textContent = `Source last updated ${formatDateTime(state.updatedAt)} — showing last known codes.`;
  } else {
    staleBanner.hidden = true;
  }

  const aggEl = $('codes-aggregate-note');
  if (aggEl) {
    aggEl.textContent = state.aggregateUsersUsed > 0
      ? `${state.aggregateUsersUsed} MoonStomper account${state.aggregateUsersUsed === 1 ? '' : 's'} tracking codes`
      : '';
  }

  root.querySelectorAll('.codes-tab').forEach((btn) => {
    const selected = btn.dataset.tab === state.activeTab;
    btn.classList.toggle('is-active', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  });

  const filteredActive = allActive.filter((c) => {
    if (!matchesSearch(c)) return false;
    const usage = effectiveUsageState(c);
    if (state.activeTab === 'unused') return usage !== 'used';
    if (state.activeTab === 'used') return usage === 'used';
    if (state.activeTab === 'expired') return false;
    return true;
  });

  const filteredExpired = allExpired.filter(matchesSearch);

  if (state.activeTab === 'expired') {
    activeSection.hidden = true;
    activeList.innerHTML = '';
    if (filteredExpired.length === 0) {
      expiredSection.hidden = true;
      statePanel.hidden = false;
      stateTitle.textContent = 'No matching expired codes';
      stateMsg.textContent = state.query ? 'Try a different search term.' : 'No expired codes are archived yet.';
      stateActions.hidden = true;
    } else {
      statePanel.hidden = true;
      expiredSection.hidden = false;
      expiredDetails.open = true;
      expiredSummary.textContent = `Expired codes (${filteredExpired.length})`;
      expiredList.innerHTML = filteredExpired.map(renderExpiredCard).join('');
    }
    return;
  }

  if (filteredActive.length === 0 && (state.activeTab !== 'all' || filteredExpired.length === 0)) {
    activeSection.hidden = true;
    activeList.innerHTML = '';
    expiredSection.hidden = true;
    statePanel.hidden = false;
    stateTitle.textContent = 'No codes match this filter';
    stateMsg.textContent = state.query
      ? 'Try clearing your search or switching tabs.'
      : 'Nothing to show in this tab right now.';
    stateActions.hidden = true;
    return;
  }

  statePanel.hidden = true;
  activeSection.hidden = filteredActive.length === 0;
  activeList.innerHTML = filteredActive.map(renderActiveCard).join('');

  if (state.activeTab === 'all' && filteredExpired.length > 0) {
    expiredSection.hidden = false;
    expiredDetails.open = Boolean(state.query);
    expiredSummary.textContent = `Expired codes (${filteredExpired.length})`;
    expiredList.innerHTML = filteredExpired.map(renderExpiredCard).join('');
  } else {
    expiredSection.hidden = true;
    expiredList.innerHTML = '';
  }
}

function getCarouselActiveList() {
  return state.codes.filter((c) => c.status === 'active');
}

function getUnusedActiveList(allActive) {
  return allActive.filter((c) => effectiveUsageState(c) !== 'used');
}

function findNextUnusedAfter(allActive, fromCode) {
  if (!allActive.length) return null;
  const startIdx = fromCode ? allActive.findIndex((c) => c.code === fromCode) : -1;
  for (let offset = 1; offset <= allActive.length; offset++) {
    const candidate = allActive[(startIdx + offset) % allActive.length];
    if (candidate.code !== fromCode && effectiveUsageState(candidate) !== 'used') {
      return candidate.code;
    }
  }
  return null;
}

function syncCarouselSelection(allActive) {
  const unused = getUnusedActiveList(allActive);
  if (state.carouselCode) {
    const existing = allActive.find((c) => c.code === state.carouselCode);
    if (existing) return;
  }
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
    const isUnused = effectiveUsageState(candidate) !== 'used';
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
      : 'All active codes have been marked used. Unmark one below to copy again.';
  } else {
    const usage = effectiveUsageState(currentItem);
    const isUsed = usage === 'used';
    const isReported = usage === 'reported_expired';
    const unusedIdx = unused.findIndex((c) => c.code === currentItem.code);
    posEl.textContent = unusedIdx >= 0
      ? `Uncopied ${unusedIdx + 1} of ${unused.length}`
      : `Code ${allActive.findIndex((c) => c.code === currentItem.code) + 1} of ${allActive.length}`;

    statusEl.hidden = false;
    if (isUsed) {
      statusEl.className = 'badge badge-green';
      statusEl.textContent = 'Used';
    } else if (isReported) {
      statusEl.className = 'badge badge-yellow';
      statusEl.textContent = 'Pending check';
    } else if (isNewCode(currentItem)) {
      statusEl.className = 'badge badge-cyan';
      statusEl.textContent = 'New';
    } else {
      statusEl.className = 'badge badge-purple';
      statusEl.textContent = 'Uncopied';
    }

    copyBtn.disabled = false;
    codeEl.textContent = currentItem.code;
    hintEl.textContent = isUsed
      ? 'Click to copy this code again'
      : 'Click to copy this code, mark it used, and advance to the next one';
  }

  if (reportBtn) {
    const lastItem = state.lastCopiedCode
      ? allActive.find((c) => c.code === state.lastCopiedCode)
      : null;
    if (!lastItem) {
      reportBtn.disabled = true;
      reportBtn.textContent = 'Copy a code first';
    } else if (effectiveUsageState(lastItem) === 'reported_expired') {
      reportBtn.disabled = true;
      reportBtn.textContent = `Reported ${lastItem.code}`;
    } else {
      reportBtn.disabled = false;
      reportBtn.textContent = `Report ${lastItem.code} expired`;
    }
  }
}

async function copyCarouselCode(signal) {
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
  const wasUsed = effectiveUsageState(currentItem) === 'used';

  const currentIdx = allActive.findIndex((c) => c.code === code);
  let nextUnused = null;
  for (let offset = 1; offset <= allActive.length; offset++) {
    const candidate = allActive[(currentIdx + offset) % allActive.length];
    if (candidate.code !== code && effectiveUsageState(candidate) !== 'used') {
      nextUnused = candidate.code;
      break;
    }
  }

  if (!wasUsed) {
    state.carouselCode = nextUnused;
    await setCodeUsedState(code, true, signal);
    announce(`Copied ${code}, marked used, moved to ${nextUnused || 'completed list'}`);
    toast(nextUnused ? `Copied ${code} · Next: ${nextUnused}` : `Copied ${code} · All done!`, 'success');
  } else {
    if (nextUnused) state.carouselCode = nextUnused;
    renderView();
    announce(`Copied ${code} to clipboard`);
    toast(`Copied ${code}`, 'success');
  }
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
    writeLocalState(state.localUsed, Date.now());
    const allActive = getCarouselActiveList();
    if (markAsUsed && state.carouselCode === code) {
      state.carouselCode = findNextUnusedAfter(allActive, code);
    } else if (!markAsUsed && !state.carouselCode) {
      state.carouselCode = code;
    }
    renderView();
    announce(markAsUsed ? `Marked ${code} as used` : `Unmarked ${code}`);
    return;
  }

  const prevState = item.usageState;
  state.pendingCodes.add(code);
  item.usageState = markAsUsed ? 'used' : null;
  const allActive = getCarouselActiveList();
  if (markAsUsed && state.carouselCode === code) {
    state.carouselCode = findNextUnusedAfter(allActive, code);
  } else if (!markAsUsed && !state.carouselCode) {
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

async function handleReportExpired(code, signal) {
  if (!state.authenticated) {
    toast('Sign in to report expired codes.', 'info');
    openLoginScreen({
      returnPath: '/codes',
      reason: 'Sign in with Discord or your account to report expired codes.',
      canReturnToCodes: true
    });
    return;
  }

  const item = state.codes.find((c) => c.code === code);
  if (!item) return;

  const prevState = item.usageState;
  state.pendingCodes.add(code);
  item.usageState = 'reported_expired';
  renderView();

  try {
    const res = await fetchJson(`/api/codes/${encodeURIComponent(code)}/report`, {
      method: 'POST',
      signal,
      body: JSON.stringify({ source: 'web' })
    });
    if (signal?.aborted) return;
    if (!res.ok) {
      item.usageState = prevState;
      toast(res.data?.error || 'Could not report code.', 'error');
    } else {
      toast(`Reported ${code} as expired.`, 'success');
      announce(`Reported ${code} as expired`);
    }
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) return;
    item.usageState = prevState;
    toast('Network error while reporting.', 'error');
  } finally {
    state.pendingCodes.delete(code);
    if (!signal?.aborted) renderView();
  }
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
      renderView();
      return;
    }

    if (!codesRes.ok || !codesRes.data) {
      state.error = codesRes.data?.error || 'Could not load redeem codes.';
      renderView();
      return;
    }

    state.authenticated = Boolean(codesRes.data.authenticated);
    state.codes = Array.isArray(codesRes.data.codes) ? codesRes.data.codes : [];
    state.stale = Boolean(codesRes.data.stale);
    state.updatedAt = codesRes.data.updatedAt || null;

    if (statsRes.ok && statsRes.data) {
      state.aggregateUsersUsed = Number(statsRes.data.aggregateUsersUsed) || 0;
    }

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

    renderView();
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) return;
    state.error = err?.message || 'Could not load redeem codes.';
    renderView();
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
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.query = '';
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      clearBtn.hidden = true;
      renderView();
    });
  }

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
    copyCarouselCode(signal);
  });

  $('codes-carousel-prev')?.addEventListener('click', () => {
    moveCarousel(-1, { preferUnused: false });
  });

  $('codes-carousel-next')?.addEventListener('click', () => {
    moveCarousel(1, { preferUnused: true });
  });

  $('codes-carousel-report')?.addEventListener('click', () => {
    if (state.lastCopiedCode) {
      handleReportExpired(state.lastCopiedCode, signal);
    }
  });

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
        toast(`Copied ${code}`, 'success');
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
      await handleReportExpired(code, signal);
    }
  });
}

export async function renderCodes() {
  const signal = getNavigationSignal();
  const local = readLocalState();
  state.localUsed = new Set(local.used);
  state.previousVisit = local.lastVisit;
  writeLocalState(state.localUsed, Date.now());

  if (!$('page-content')) return;
  setLoading(renderShellMarkup());
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    try { window.lucide.createIcons(); } catch {}
  }

  const root = $('codes-module-root');
  if (!root) return;
  bindModuleEvents(root, signal);
  await loadData(signal);
}
