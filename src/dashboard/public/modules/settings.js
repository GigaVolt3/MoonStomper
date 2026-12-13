import { State, $, escHtml, api, initIcons, toast, setLoading, showDestructiveConfirm } from '../core.js';
import { navigate } from '../app.js';
import { offlineBannerHtml, isOffline } from '../js/list-state.js';

// M5: one Settings list (Appearance, Notifications, Chat translation,
// Data and offline, Updates, Account and devices). Owner storage stays in
// Admin. Password OTP moved here from Profile; /api/account/* unchanged.

const THEME_PREF_KEY = 'moonstomper_theme_pref';
const OFFLINE_KEY = 'moonstomper_offline_reading';

function themePref() {
  try {
    const saved = localStorage.getItem(THEME_PREF_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    return localStorage.getItem('theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function resolveTheme(pref) {
  if (pref !== 'system') return pref;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'dark';
  }
}

function applyThemePref(pref) {
  const resolved = resolveTheme(pref);
  document.documentElement.setAttribute('data-theme', resolved);
  try {
    localStorage.setItem(THEME_PREF_KEY, pref);
    localStorage.setItem('theme', resolved);
    localStorage.setItem('wiki-theme', resolved);
  } catch {}
  const icon = document.getElementById('theme-icon');
  if (icon) {
    icon.setAttribute('data-lucide', resolved === 'light' ? 'sun' : 'moon');
    initIcons?.();
  }
}

function themeRow() {
  const pref = themePref();
  return `<section class="me-card">
    <h2>Appearance</h2>
    <div class="me-field">
      <span class="me-row-title">Theme</span>
      <div class="me-seg" role="tablist" aria-label="Theme">
        ${[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']].map(([val, label]) => `<button type="button" role="tab" aria-selected="${pref === val}" data-theme-pref="${val}">${label}</button>`).join('')}
      </div>
      <span class="me-help">System follows your phone or computer setting.</span>
    </div>
  </section>`;
}

function dataCard() {
  const offline = (() => {
    try {
      const raw = localStorage.getItem(OFFLINE_KEY);
      return raw === null ? true : raw !== 'off';
    } catch { return true; }
  })();
  return `<section class="me-card">
    <h2>Data and offline</h2>
    <div class="me-list">
      <div class="me-row"><span class="me-row-main"><span class="me-row-title">Messages cache</span><span class="me-row-desc">Recent chat and notifications for offline reading</span></span><button type="button" class="btn btn-secondary btn-sm" data-cache-clear="messages">Clear messages</button></div>
      <div class="me-row"><span class="me-row-main"><span class="me-row-title">Wiki and guides cache</span><span class="me-row-desc">Saved guides and drafts opened on this device</span></span><button type="button" class="btn btn-secondary btn-sm" data-cache-clear="wiki">Clear wiki</button></div>
      <div class="me-row"><span class="me-row-main"><span class="me-row-title">All cached data</span><span class="me-row-desc">Clears messages, wiki and images. You will need a connection to reload them.</span></span><button type="button" class="btn btn-secondary btn-sm" data-cache-clear="all">Clear all</button></div>
    </div>
    <button type="button" class="me-row" role="switch" aria-checked="${offline}" id="settings-offline">
      <span class="me-row-main"><span class="me-row-title">Offline reading</span><span class="me-row-desc">Keep the last guides and chats on this device</span></span>
      <span class="me-switch" aria-hidden="true"><i></i></span>
    </button>
  </section>`;
}

function updatesCard(manifest) {
  // The website always serves the latest build; app updates belong to the installed apps only.
  if (typeof document !== 'undefined' && !document.body.classList.contains('in-app')) return '';
  const current = manifest?.currentVersion || 'Unknown';
  const latest = manifest?.latestVersion || current;
  const available = Boolean(manifest?.updateAvailable);
  return `<section class="me-card">
    <div class="me-sec-head"><h2>Updates</h2><span class="chip ${available ? 'chip-info' : 'chip-success'}">${available ? `${escHtml(String(latest))} available` : 'Up to date'}</span></div>
    <div class="me-list">
      <div class="me-row"><span class="me-row-main"><span class="me-row-title">Current version ${escHtml(String(current))}</span><span class="me-row-desc">Latest published: ${escHtml(String(latest))}</span></span></div>
    </div>
    <div class="me-actions">
      <button type="button" class="btn btn-primary" id="settings-check-updates">Check for updates</button>
      ${manifest?.downloadUrl ? `<a class="btn btn-secondary" href="${escHtml(manifest.downloadUrl)}" target="_blank" rel="noopener">Download update</a>` : ''}
    </div>
    <p class="me-help">Updating restarts the app. Drafts saved on this device are kept.</p>
  </section>`;
}

function accountCard(meUser) {
  const discord = meUser?.discordUsername || meUser?.username || 'your Discord account';
  const hasPassword = Boolean(meUser?.hasPassword);
  return `<section class="me-card">
    <h2>Account and devices</h2>
    <div class="me-list">
      <div class="me-row"><span class="me-row-main"><span class="me-row-title">Signed in with Discord</span><span class="me-row-desc">@${escHtml(discord)}</span></span></div>
      ${typeof document !== 'undefined' && document.body.classList.contains('in-app') ? `<div class="me-row"><span class="me-row-main"><span class="me-row-title">Start with Windows</span><span class="me-row-desc">Available in the desktop app</span></span><span class="chip">App only</span></div>` : ''}
    </div>

    <details class="me-details" open>
      <summary>Quick password by Discord DM</summary>
      <p class="me-muted me-xs" id="settings-pw-status">${hasPassword ? 'Password login is enabled. Send a one-time code to reset or update it.' : 'No password set yet. Enter a password and verify via a Discord DM code.'}</p>
      <form id="settings-pw-form" class="me-page" style="gap:12px">
        <div class="me-field">
          <label for="settings-pw-secret">New password (min 8 characters)</label>
          <input id="settings-pw-secret" type="password" class="input" autocomplete="new-password" minlength="8" required />
        </div>
        <div id="settings-pw-otp-wrap" class="me-field hidden">
          <label for="settings-pw-otp">6-digit Discord DM code</label>
          <input id="settings-pw-otp" type="text" inputmode="numeric" maxlength="6" class="input me-code" autocomplete="one-time-code" placeholder="123456" />
          <span class="me-help" id="settings-pw-otp-hint">Enter the code sent to your Discord DMs.</span>
        </div>
        <div class="me-actions">
          <button type="submit" class="btn btn-secondary" id="settings-pw-save">Send Discord code</button>
          <button type="button" class="btn btn-primary hidden" id="settings-pw-verify">Verify and save</button>
        </div>
      </form>
    </details>

    <details class="me-details">
      <summary>Link a device</summary>
      <p class="me-muted me-xs">Open the pairing page on this account, then paste the 12-digit code into the app. Codes expire quickly and work once.</p>
      <div class="me-actions"><a class="btn btn-secondary" href="/auth/app-login" target="_blank" rel="noopener">Open pairing page</a></div>
    </details>

    <div class="me-actions">
      <button type="button" class="btn btn-secondary" id="settings-signout">Sign out</button>
      <button type="button" class="btn btn-ghost" id="settings-notifications">Notification settings</button>
    </div>
  </section>`;
}

function translationCard(langs) {
  const read = (key, fallback = '') => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
  const options = (selected) => `<option value="">Off</option>${Object.entries(langs).map(([code, name]) => `<option value="${escHtml(code)}" ${code === selected ? 'selected' : ''}>${escHtml(name)}</option>`).join('')}`;
  return `<section class="me-card">
    <h2>Chat translation</h2>
    <div class="me-field">
      <label for="settings-tr-in">Translate incoming messages to</label>
      <select id="settings-tr-in" class="input">${options(read('ms_beta_tr_in'))}</select>
    </div>
    <div class="me-field">
      <label for="settings-tr-out">Translate my messages to</label>
      <select id="settings-tr-out" class="input">${options(read('ms_beta_tr_out'))}</select>
    </div>
    <p class="me-help">Translate runs when you open a message in Chat. Original text stays one tap away.</p>
  </section>`;
}

function clearLocalCache(scope) {
  const removeKeys = (prefixes) => {
    try {
      const toDelete = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && prefixes.some((prefix) => key.startsWith(prefix))) toDelete.push(key);
      }
      toDelete.forEach((key) => localStorage.removeItem(key));
      return toDelete.length;
    } catch { return 0; }
  };
  if (scope === 'messages') return removeKeys(['msg_cache_']);
  if (scope === 'wiki') return removeKeys(['wiki_json_draft_', 'wiki_cache_']);
  return removeKeys(['msg_cache_', 'wiki_json_draft_', 'wiki_cache_']);
}

async function clearServiceWorkerCaches() {
  if (!('caches' in window)) return;
  const keys = await caches.keys();
  for (const key of keys) await caches.delete(key);
}

export async function renderSettings() {
  setLoading();
  const [meRes, manifestRes, langsRes] = await Promise.allSettled([
    api('/api/account/me'),
    api('/api/updates/manifest'),
    api('/api/beta/translate/langs'),
  ]);
  const pc = $('page-content');
  if (!pc) return;

  const meUser = meRes.status === 'fulfilled' ? (meRes.value?.user || null) : null;
  const manifest = manifestRes.status === 'fulfilled' ? manifestRes.value : null;
  const langs = langsRes.status === 'fulfilled' ? (langsRes.value?.langs || {}) : {};

  pc.innerHTML = `
    <div class="me-page">
      ${isOffline() ? offlineBannerHtml({ message: "You're offline - settings below still apply on this device." }) : ''}
      <button type="button" class="btn btn-ghost btn-sm me-back" id="settings-back"><i data-lucide="chevron-left"></i> Back to Me</button>
      <div class="page-head"><h1>Settings</h1><p>Appearance, offline data, account and your devices.</p></div>
      <div class="me-grid">
        <div class="me-page">
          ${themeRow()}
          <section class="me-card">
            <h2>Notifications</h2>
            <p class="me-muted me-xs">Inbox, quiet hours, categories, channels and the voice overlay each have their own page.</p>
            <div class="me-actions"><button type="button" class="btn btn-secondary" id="settings-open-notifications">Open notification settings</button><button type="button" class="btn btn-ghost" id="settings-open-inbox">Open inbox</button></div>
          </section>
          ${translationCard(langs)}
          ${dataCard()}
        </div>
        <div class="me-page">
          ${updatesCard(manifest)}
          ${accountCard(meUser)}
        </div>
      </div>
    </div>`;

  initIcons?.(pc);

  $('settings-back')?.addEventListener('click', () => navigate('me'));
  $('settings-open-notifications')?.addEventListener('click', () => navigate('notification-settings'));
  $('settings-open-inbox')?.addEventListener('click', () => navigate('user-notifications'));

  pc.querySelectorAll('[data-theme-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pref = btn.getAttribute('data-theme-pref');
      applyThemePref(pref);
      btn.parentElement.querySelectorAll('[role="tab"]').forEach((tab) => tab.setAttribute('aria-selected', tab === btn ? 'true' : 'false'));
      toast(`Theme set to ${pref}.`, 'success');
    });
  });

  $('settings-tr-in')?.addEventListener('change', (event) => {
    const value = event.target.value;
    try { value ? localStorage.setItem('ms_beta_tr_in', value) : localStorage.removeItem('ms_beta_tr_in'); } catch {}
    try { window.dispatchEvent(new CustomEvent('ms-tr-prefs')); } catch {}
    toast(value ? 'Incoming translation language saved.' : 'Incoming translation turned off.', 'success');
  });
  $('settings-tr-out')?.addEventListener('change', (event) => {
    const value = event.target.value;
    try { value ? localStorage.setItem('ms_beta_tr_out', value) : localStorage.removeItem('ms_beta_tr_out'); } catch {}
    try { window.dispatchEvent(new CustomEvent('ms-tr-prefs')); } catch {}
    toast(value ? 'Outgoing translation language saved.' : 'Outgoing translation turned off.', 'success');
  });

  $('settings-offline')?.addEventListener('click', () => {
    const btn = $('settings-offline');
    const next = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', next ? 'true' : 'false');
    try { localStorage.setItem(OFFLINE_KEY, next ? 'on' : 'off'); } catch {}
    toast(next ? 'Offline reading on.' : 'Offline reading off.', 'success');
  });

  pc.querySelectorAll('[data-cache-clear]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const scope = btn.getAttribute('data-cache-clear');
      const label = scope === 'messages' ? 'message cache' : scope === 'wiki' ? 'wiki and guide cache' : 'all cached data';
      if (scope === 'all') {
        const ok = await showDestructiveConfirm({
          title: 'Clear all cached data?',
          body: 'Messages, guides, drafts and images stored on this device are removed. Drafts that were not published cannot be restored.',
          losses: ['Cached messages and notifications', 'Cached wiki pages and unpublished drafts', 'Downloaded images and media'],
          confirmLabel: 'Clear all cache',
        });
        if (!ok) return;
      }
      const removed = clearLocalCache(scope);
      if (scope === 'all') await clearServiceWorkerCaches();
      else if ('caches' in window) {
        const keys = await caches.keys();
        for (const key of keys) {
          if ((scope === 'messages' && key.includes('media')) || (scope === 'wiki' && key.includes('wiki'))) await caches.delete(key);
        }
      }
      toast(`${label.charAt(0).toUpperCase() + label.slice(1)} cleared (${removed} item${removed === 1 ? '' : 's'}).`, 'success');
    });
  });

  $('settings-check-updates')?.addEventListener('click', async () => {
    const btn = $('settings-check-updates');
    btn.disabled = true;
    const res = await api('/api/version/check?force=true').catch(() => null);
    btn.disabled = false;
    if (res?.updateAvailable) toast(`New version ${res.latestVersion} available.`, 'success');
    else toast('Application is up to date.', 'info');
  });

  $('settings-signout')?.addEventListener('click', () => { window.location.href = '/auth/logout'; });
  $('settings-notifications')?.addEventListener('click', () => navigate('user-notifications'));

  const pwStatus = $('settings-pw-status');
  $('settings-pw-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = $('settings-pw-secret')?.value || '';
    if (password.length < 8) { toast('Password must be at least 8 characters.', 'warning'); return; }
    const saveBtn = $('settings-pw-save');
    if (saveBtn) saveBtn.disabled = true;
    const res = await api('/api/account/password/request', { method: 'POST', body: JSON.stringify({ password }) }).catch(() => null);
    if (saveBtn) saveBtn.disabled = false;
    if (res?.ok) {
      toast('6-digit code sent to your Discord DMs.', 'success');
      $('settings-pw-otp-wrap')?.classList.remove('hidden');
      $('settings-pw-verify')?.classList.remove('hidden');
      const hint = $('settings-pw-otp-hint');
      if (hint) hint.textContent = `Code sent to @${res.discordUser?.username || 'Discord'}. Expires in 5 minutes.`;
      $('settings-pw-otp')?.focus();
    } else {
      toast(res?.error || 'Could not send the Discord code.', 'error');
    }
  });

  $('settings-pw-verify')?.addEventListener('click', async () => {
    const otp = String($('settings-pw-otp')?.value || '').trim();
    if (!/^\d{6}$/.test(otp)) { toast('Enter the 6-digit code from your Discord DMs.', 'warning'); return; }
    const btn = $('settings-pw-verify');
    if (btn) btn.disabled = true;
    const res = await api('/api/account/password/verify', { method: 'POST', body: JSON.stringify({ otp }) }).catch(() => null);
    if (btn) btn.disabled = false;
    if (res?.ok) {
      toast('Password verified and saved.', 'success');
      $('settings-pw-secret').value = '';
      $('settings-pw-otp').value = '';
      $('settings-pw-otp-wrap')?.classList.add('hidden');
      btn.classList.add('hidden');
      if (pwStatus) pwStatus.textContent = `Password login enabled for @${res.user?.discordUsername || res.user?.username || 'your Discord account'}.`;
    } else {
      toast(res?.error || 'Invalid or expired code.', 'error');
    }
  });
}

// Keeps the System option live if the OS preference changes while the page
// is open. Registered once.
if (typeof window !== 'undefined' && window.matchMedia) {
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (themePref() === 'system') applyThemePref('system');
    });
  } catch {}
}
