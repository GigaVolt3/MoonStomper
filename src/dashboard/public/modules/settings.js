import { forgetSavedWikiPages } from '../js/account-change.js';
import { State, $, escHtml, api, initIcons, toast, setLoading } from '../core.js';
import { navigate } from '../app.js';
import { offlineBannerHtml, isOffline } from '../js/list-state.js';
import { confirmAction, pageHeader } from '../js/ui-kit.js';
import { mountDeveloper } from './meAdvanced.js';

// M5: one Settings hub (Account, Notifications, Voice, Chat translation,
// Devices, Data and offline, Developer). Owner storage stays in Admin.
// Password OTP moved here from Profile; /api/account/* unchanged.

const THEME_PREF_KEY = 'moonstomper_theme_pref';
const OFFLINE_KEY = 'moonstomper_offline_reading';
const TR_AUTO_KEY = 'ms_beta_tr_auto';
const SETTINGS_SECTIONS = [
  ['account', 'Account'],
  ['notifications', 'Notifications'],
  ['app', 'App and devices'],
  ['developer', 'Developer'],
];

function resolveSettingsSection(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'notifications') return 'notifications';
  if (value === 'app' || value === 'devices' || value === 'app-and-devices') return 'app';
  if (value === 'developer' || value === 'dev') return 'developer';
  return 'account';
}

let pwResendTimer = null;

function clearPwResendTimer() {
  if (pwResendTimer) {
    clearInterval(pwResendTimer);
    pwResendTimer = null;
  }
}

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
      <span class="me-row-title" id="settings-theme-label">Theme</span>
      <div class="me-seg" role="radiogroup" aria-labelledby="settings-theme-label">
        ${[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']].map(([val, label]) => `<button type="button" role="radio" aria-checked="${pref === val ? 'true' : 'false'}" data-theme-pref="${val}">${label}</button>`).join('')}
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
  const inApp = typeof document !== 'undefined' && document.body.classList.contains('in-app');
  const current = manifest?.currentVersion || 'Unknown';
  const latest = manifest?.latestVersion || current;
  const available = Boolean(manifest?.updateAvailable);
  if (!inApp) {
    return `<section class="me-card">
      <div class="me-sec-head"><h2>Updates</h2><span class="chip">Web</span></div>
      <div class="me-list">
        <div class="me-row"><span class="me-row-main"><span class="me-row-title">Current version ${escHtml(String(current))}</span><span class="me-row-desc">Updates happen in the app. The website always serves the latest build.</span></span></div>
      </div>
      <div class="me-actions"><a class="btn btn-secondary" href="/downloads" data-click="app.navigate" data-page="downloads">Get the app</a></div>
    </section>`;
  }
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
    <h2>Account</h2>
    <p class="me-muted me-xs">Account and devices for @${escHtml(discord)}. Signed in with Discord.</p>
    <div class="me-list">
      <div class="me-row"><span class="me-row-main"><span class="me-row-title">Signed in with Discord</span><span class="me-row-desc">@${escHtml(discord)}</span></span></div>
    </div>

    <details class="me-details" open>
      <summary>Quick password by Discord DM</summary>
      <p class="me-muted me-xs" id="settings-pw-status">${hasPassword ? 'Password login is enabled. Send a one-time code to reset or update it.' : 'No password set yet. Enter a password and verify via a Discord DM code.'}</p>
      <form id="settings-pw-form" class="me-page" style="gap:12px">
        <div class="me-field">
          <label for="settings-pw-secret">New password (min 8 characters)</label>
          <input id="settings-pw-secret" type="password" class="input" autocomplete="new-password" minlength="8" required />
        </div>
        <div id="settings-pw-otp-wrap" class="me-field">
          <label for="settings-pw-otp">6-digit Discord DM code</label>
          <input id="settings-pw-otp" type="text" inputmode="numeric" maxlength="6" class="input me-code" autocomplete="one-time-code" placeholder="123456" disabled aria-describedby="settings-pw-otp-hint" />
          <span class="me-help" id="settings-pw-otp-hint">Send a code first.</span>
        </div>
        <div class="me-actions">
          <button type="submit" class="btn btn-secondary" id="settings-pw-save">Send Discord code</button>
          <button type="button" class="btn btn-ghost hidden" id="settings-pw-restart">Start over</button>
          <button type="button" class="btn btn-secondary hidden" id="settings-pw-resend" disabled>Resend code</button>
          <button type="button" class="btn btn-primary" id="settings-pw-verify" disabled>Verify and save</button>
        </div>
      </form>
    </details>

    <div class="me-alert is-danger">
      <div class="me-row-main">
        <span class="me-row-title">Log out</span>
        <span class="me-row-desc">Log out on this device only. You can sign back in with Discord at any time.</span>
      </div>
    </div>
    <div><button type="button" class="btn btn-danger" id="settings-signout">Log out</button></div>
  </section>`;
}

function translationCard(langs) {
  const read = (key, fallback = '') => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
  const auto = read(TR_AUTO_KEY) === '1';
  const options = (selected) => `<option value="">Off</option>${Object.entries(langs).map(([code, name]) => `<option value="${escHtml(code)}" ${code === selected ? 'selected' : ''}>${escHtml(name)}</option>`).join('')}`;
  return `<section class="me-card">
    <h2>Chat translation</h2>
    <p class="me-help">Applies to the MoonStomper desktop and phone app.</p>
    <div class="me-field">
      <label for="settings-tr-in">Translate incoming messages to</label>
      <select id="settings-tr-in" class="input">${options(read('ms_beta_tr_in'))}</select>
    </div>
    <div class="me-field">
      <label for="settings-tr-out">Translate my messages to</label>
      <select id="settings-tr-out" class="input">${options(read('ms_beta_tr_out'))}</select>
    </div>
    <button type="button" class="me-row" role="switch" aria-checked="${auto ? 'true' : 'false'}" id="settings-tr-auto">
      <span class="me-row-main"><span class="me-row-title">Auto-translate</span><span class="me-row-desc">Automatically translate incoming messages in the desktop and phone app</span></span>
      <span class="me-switch" aria-hidden="true"><i></i></span>
    </button>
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
  if (scope === 'wiki') return removeKeys(['wiki_json_draft_', 'wiki_cache_', 'wiki_offline_pages_']);
  return removeKeys(['msg_cache_', 'wiki_json_draft_', 'wiki_cache_', 'wiki_offline_pages_']);
}

async function clearServiceWorkerCaches() {
  if (!('caches' in window)) return;
  const keys = await caches.keys();
  for (const key of keys) await caches.delete(key);
}

function startPwResendTimer(seconds = 30) {
  clearPwResendTimer();
  const btn = $('settings-pw-resend');
  if (!btn) return;
  let remaining = seconds;
  btn.disabled = true;
  btn.textContent = `Resend code (${remaining}s)`;
  pwResendTimer = setInterval(() => {
    const currentBtn = $('settings-pw-resend');
    if (!currentBtn) { clearPwResendTimer(); return; }
    remaining -= 1;
    if (remaining <= 0) {
      clearPwResendTimer();
      currentBtn.disabled = false;
      currentBtn.textContent = 'Resend code';
    } else {
      currentBtn.textContent = `Resend code (${remaining}s)`;
    }
  }, 1000);
}

export async function renderSettings() {
  if (State.currentPage && State.currentPage !== 'settings') return;
  clearPwResendTimer();
  setLoading();
  const [meRes, manifestRes, langsRes] = await Promise.allSettled([
    api('/api/account/me'),
    api('/api/updates/manifest'),
    api('/api/beta/translate/langs'),
  ]);
  if (State.currentPage && State.currentPage !== 'settings') return;
  const pc = $('page-content');
  if (!pc) return;

  const meUser = meRes.status === 'fulfilled' ? (meRes.value?.user || null) : null;
  const manifest = manifestRes.status === 'fulfilled' ? manifestRes.value : null;
  const langs = langsRes.status === 'fulfilled' ? (langsRes.value?.langs || {}) : {};
  let activeSection = resolveSettingsSection(new URLSearchParams(window.location.search).get('section'));
  let developerMounted = false;

  pc.innerHTML = `
    <div class="me-page">
      ${isOffline() ? offlineBannerHtml({ message: "You're offline - settings below still apply on this device." }) : ''}
      <div id="settings-header"></div>
      <div class="ds-tabs" role="tablist" aria-label="Settings sections" id="settings-tabs">
        ${SETTINGS_SECTIONS.map(([id, label]) => `<button type="button" role="tab" aria-selected="${activeSection === id ? 'true' : 'false'}" aria-controls="settings-panel-${id}" id="settings-tab-${id}" data-settings-tab="${id}">${label}</button>`).join('')}
      </div>
      <section class="me-page" role="tabpanel" id="settings-panel-account" aria-labelledby="settings-tab-account" ${activeSection === 'account' ? '' : 'hidden'}>
        ${themeRow()}
        ${accountCard(meUser)}
      </section>
      <section class="me-page" role="tabpanel" id="settings-panel-notifications" aria-labelledby="settings-tab-notifications" ${activeSection === 'notifications' ? '' : 'hidden'}>
        <section class="me-card">
          <h2>Notifications</h2>
          <p class="me-muted me-xs">Notification settings control quiet hours, categories, channels and the voice overlay. Your inbox holds mentions, voice invites and system updates.</p>
          <div class="me-actions">
            <a class="btn btn-secondary" href="/notification-settings" data-click="app.navigate" data-page="notification-settings" id="settings-open-notifications">Notification settings</a>
            <button type="button" class="btn btn-ghost" id="settings-open-inbox">Open inbox</button>
          </div>
        </section>
        <section class="me-card">
          <h2>Voice</h2>
          <p class="me-muted me-xs">Mute, deafen and leave live on the voice dock in Chat. The voice overlay and voice alert preferences live under Notification settings.</p>
        </section>
      </section>
      <section class="me-page" role="tabpanel" id="settings-panel-app" aria-labelledby="settings-tab-app" ${activeSection === 'app' ? '' : 'hidden'}>
        <section class="me-card">
          <h2>Devices</h2>
          <p class="me-muted me-xs">A new sign-in from an unknown device triggers a Discord DM and a system notification. Link the desktop or phone app with a one-time pairing code.</p>
          ${typeof document !== 'undefined' && document.body.classList.contains('in-app') ? '<div class="me-row"><span class="me-row-main"><span class="me-row-title">Start with Windows</span><span class="me-row-desc">Available in the desktop app</span></span><span class="chip">App only</span></div>' : ''}
          <div class="me-actions"><a class="btn btn-secondary" href="/auth/app-login" target="_blank" rel="noopener">Open pairing page</a></div>
        </section>
        ${translationCard(langs)}
        ${dataCard()}
        ${updatesCard(manifest)}
      </section>
      <section class="me-page" role="tabpanel" id="settings-panel-developer" aria-labelledby="settings-tab-developer" ${activeSection === 'developer' ? '' : 'hidden'}>
        <section class="me-card" id="settings-developer-card" aria-labelledby="settings-developer-title">
          <div class="me-sec-head">
            <h2 id="settings-developer-title">Developer</h2>
            <a class="btn btn-secondary btn-sm" href="/me-advanced" data-click="app.navigate" data-page="me-advanced" id="settings-open-developer">Open Developer page</a>
          </div>
          <p class="me-muted me-xs">API keys, AI memories, command activity and notification diagnostics for power users.</p>
          <div id="settings-developer-body" aria-live="polite"><p class="me-muted me-xs">Loading developer tools...</p></div>
        </section>
      </section>
    </div>`;

  const header = pageHeader({
    title: 'Settings',
  });
  if (header) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = 'Appearance, notifications, voice, translation, devices, offline data and developer tools.';
    header.querySelector('.page-header-main')?.appendChild(sub);
    $('settings-header')?.replaceWith(header);
  }

  initIcons?.(pc);

  const developerRoot = $('settings-developer-body');
  const ensureDeveloperMounted = () => {
    if (developerMounted || !developerRoot) return;
    developerMounted = true;
    mountDeveloper(developerRoot, {
      isActive: () => developerRoot.isConnected && (!State.currentPage || State.currentPage === 'settings'),
    });
  };
  const selectSection = (nextId, { updateUrl = true } = {}) => {
    activeSection = resolveSettingsSection(nextId);
    SETTINGS_SECTIONS.forEach(([id]) => {
      const tab = $(`settings-tab-${id}`);
      const panel = $(`settings-panel-${id}`);
      const active = id === activeSection;
      if (tab) tab.setAttribute('aria-selected', active ? 'true' : 'false');
      if (panel) panel.hidden = !active;
    });
    if (activeSection === 'developer') ensureDeveloperMounted();
    if (updateUrl) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('section', activeSection);
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {}
    }
  };
  const sectionTabs = Array.from(pc.querySelectorAll('[data-settings-tab]'));
  sectionTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => selectSection(tab.getAttribute('data-settings-tab')));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const next = sectionTabs[(idx + (event.key === 'ArrowRight' ? 1 : -1) + sectionTabs.length) % sectionTabs.length];
      next.focus();
      selectSection(next.getAttribute('data-settings-tab'));
    });
  });
  if (activeSection === 'developer') ensureDeveloperMounted();

  $('settings-open-notifications')?.addEventListener('click', (event) => {
    event.preventDefault();
    navigate('notification-settings');
  });
  $('settings-open-developer')?.addEventListener('click', (event) => {
    event.preventDefault();
    navigate('me-advanced');
  });
  $('settings-open-inbox')?.addEventListener('click', () => navigate('user-notifications'));

  pc.querySelectorAll('[data-theme-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pref = btn.getAttribute('data-theme-pref');
      applyThemePref(pref);
      btn.parentElement.querySelectorAll('[role="radio"]').forEach((radio) => radio.setAttribute('aria-checked', radio === btn ? 'true' : 'false'));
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
  $('settings-tr-auto')?.addEventListener('click', () => {
    const btn = $('settings-tr-auto');
    const next = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', next ? 'true' : 'false');
    try { next ? localStorage.setItem(TR_AUTO_KEY, '1') : localStorage.removeItem(TR_AUTO_KEY); } catch {}
    try { window.dispatchEvent(new CustomEvent('ms-tr-prefs')); } catch {}
    toast(next ? 'Auto-translate on.' : 'Auto-translate off.', 'success');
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
      const prompt = scope === 'messages'
        ? { title: 'Clear message cache?', body: 'Recent chat and notifications stored on this device are removed. You will need a connection to reload them.', confirmLabel: 'Clear messages' }
        : scope === 'wiki'
          ? { title: 'Clear wiki and guide cache?', body: 'Saved guides and drafts stored on this device are removed. Unpublished drafts cannot be restored.', confirmLabel: 'Clear wiki' }
          : { title: 'Clear all cached data?', body: 'Messages, guides, drafts and images stored on this device are removed. Drafts that were not published cannot be restored.', confirmLabel: 'Clear all cache' };
      const ok = await confirmAction({ ...prompt, danger: true });
      if (!ok) return;
      const removed = clearLocalCache(scope);
      if (scope === 'all') await clearServiceWorkerCaches();
      else if (scope === 'wiki') await forgetSavedWikiPages();
      else if ('caches' in window) {
        const keys = await caches.keys();
        for (const key of keys) {
          if (key.includes('media')) await caches.delete(key);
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

  $('settings-signout')?.addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Log out of MoonStomper?',
      body: 'You will be logged out on this device only and returned to the login page.',
      confirmLabel: 'Log out',
      danger: true,
    });
    if (ok) window.location.href = '/auth/logout';
  });

  const pwStatus = $('settings-pw-status');
  const requestPasswordCode = async () => {
    const password = $('settings-pw-secret')?.value || '';
    if (password.length < 8) { toast('Password must be at least 8 characters.', 'warning'); return false; }
    const saveBtn = $('settings-pw-save');
    const resendBtn = $('settings-pw-resend');
    if (saveBtn) saveBtn.disabled = true;
    if (resendBtn) resendBtn.disabled = true;
    const res = await api('/api/account/password/request', { method: 'POST', body: JSON.stringify({ password }) }).catch(() => null);
    if (res?.ok) {
      toast('6-digit code sent to your Discord DMs.', 'success');
      const secret = $('settings-pw-secret');
      const otp = $('settings-pw-otp');
      const verify = $('settings-pw-verify');
      if (secret) secret.disabled = true;
      if (saveBtn) saveBtn.disabled = true;
      if (otp) { otp.disabled = false; otp.focus(); }
      if (verify) verify.disabled = false;
      if (resendBtn) { resendBtn.classList.remove('hidden'); resendBtn.disabled = true; }
      $('settings-pw-restart')?.classList.remove('hidden');
      const hint = $('settings-pw-otp-hint');
      if (hint) hint.textContent = `Code sent to @${res.discordUser?.username || 'Discord'}. Expires in 5 minutes.`;
      startPwResendTimer(30);
      return true;
    }
    if (saveBtn) saveBtn.disabled = false;
    if (resendBtn) { resendBtn.disabled = false; }
    toast(res?.error || 'Could not send the Discord code.', 'error');
    return false;
  };

  $('settings-pw-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    await requestPasswordCode();
  });

  $('settings-pw-resend')?.addEventListener('click', async () => {
    await requestPasswordCode();
  });

  $('settings-pw-restart')?.addEventListener('click', () => {
    clearPwResendTimer();
    const secret = $('settings-pw-secret');
    const saveBtn = $('settings-pw-save');
    const otp = $('settings-pw-otp');
    const verify = $('settings-pw-verify');
    const resend = $('settings-pw-resend');
    const restart = $('settings-pw-restart');
    if (secret) { secret.disabled = false; secret.focus(); }
    if (saveBtn) saveBtn.disabled = false;
    if (otp) { otp.value = ''; otp.disabled = true; }
    if (verify) verify.disabled = true;
    if (resend) { resend.classList.add('hidden'); resend.disabled = true; resend.textContent = 'Resend code'; }
    if (restart) restart.classList.add('hidden');
    const hint = $('settings-pw-otp-hint');
    if (hint) hint.textContent = 'Send a code first.';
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
      clearPwResendTimer();
      const secret = $('settings-pw-secret');
      const otpInput = $('settings-pw-otp');
      if (secret) { secret.value = ''; secret.disabled = false; }
      if (otpInput) { otpInput.value = ''; otpInput.disabled = true; }
      $('settings-pw-save')?.removeAttribute('disabled');
      if ($('settings-pw-save')) $('settings-pw-save').disabled = false;
      $('settings-pw-verify')?.setAttribute('disabled', 'disabled');
      if (btn) btn.disabled = true;
      const resend = $('settings-pw-resend');
      if (resend) { resend.classList.add('hidden'); resend.disabled = true; }
      $('settings-pw-restart')?.classList.add('hidden');
      const hint = $('settings-pw-otp-hint');
      if (hint) hint.textContent = 'Send a code first.';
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
