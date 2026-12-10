import { resolveSite, startReprobe } from './resolver.js?v=44';
import { initChat, setSite, navigateToChannel } from './chat.js?v=50';
import { initNotificationService, openNotificationCenter, notify, handleDeepLink } from './notifications.js?v=43';
import { initVoiceOverlay, updateVoiceOverlayState } from './voiceOverlay.js?v=42';
import { renderNotificationSettingsTab } from './notificationSettings.js?v=42';
import { renderTranslationSettingsTab, setSite as setTranslateSite, ensureLangs } from './translate.js?v=44';

const $ = id => document.getElementById(id);
const badge = $('site-badge');
const frame = $('main-frame');
let SITE = null;
let view = localStorage.getItem('moonstomper_beta_view') || 'chat';
let authed = false;
let started = false;

window.__moonstomperNotify = notify;
window.__moonstomperOpenNotificationCenter = openNotificationCenter;





function syncTopbarHeight() {
  const tb = $('beta-topbar');
  if (!tb) return;


  const h = Math.round(tb.getBoundingClientRect().height * 100) / 100;
  if (h > 0) document.documentElement.style.setProperty('--topbar-h', h + 'px');
}
syncTopbarHeight();
window.addEventListener('resize', syncTopbarHeight);


if (new URLSearchParams(location.search).get('dev') === '1') {
  document.querySelectorAll('[data-dev]').forEach((el) => { el.hidden = false; });
}

function shortHost(url) {
  try { return new URL(url).host; } catch { return url; }
}

let voiceMod = null;
async function ensureVoice() {
  if (voiceMod) return voiceMod;
  try {
    voiceMod = await import('./voice.js?v=45');
    if (SITE) voiceMod.setSite(SITE);
    voiceMod.initVoice();
  } catch {}
  return voiceMod;
}

function saveMainFrameLocation() {
  try {
    const cw = frame.contentWindow;
    if (!cw || !cw.location) return;
    const path = cw.location.pathname + cw.location.search + cw.location.hash;
    if (path && path !== 'about:blank' && !path.startsWith('/auth/')) {
      localStorage.setItem('moonstomper_beta_main_path', path);
    }
  } catch {}
}

function getTargetMainUrl(base) {
  if (!base) return '';
  let path = localStorage.getItem('moonstomper_beta_main_path') || '/';
  if (!path.startsWith('/')) path = '/' + path;
  if (path.startsWith('/auth/')) path = '/';
  if (!path.includes('app=1')) {
    path += (path.includes('?') ? '&' : '?') + 'app=1';
  }
  return base + path;
}

function applySite(url) {
  const prevSite = SITE;
  SITE = url;
  badge.textContent = '● ' + shortHost(url);
  badge.title = url;
  setSite(url);
  try { setTranslateSite(url); ensureLangs().catch(() => {}); } catch {}
  try { voiceMod?.setSite?.(url); } catch {}
  try { initNotificationService({ site: url }); } catch {}


  const curSrc = frame.getAttribute('src');
  if (!curSrc || curSrc === 'about:blank' || (prevSite && prevSite !== url)) {
    frame.src = getTargetMainUrl(url);
  }
  refreshAuth();
}










function isMobileApp() {
  try {
    const p = window.Capacitor?.getPlatform?.();
    if (p === 'android' || p === 'ios') return true;
  } catch {}
  try {
    if (window.Capacitor?.Plugins?.Browser && window.Capacitor?.Plugins?.Clipboard) return true;
  } catch {}
  // OS tokens only: a custom app token in the UA must never make the PC exe
  // (Edge WebView2 UA) take the mobile Custom-Tab/clipboard path.
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function baseSite() {
  if (SITE) return SITE;
  try {
    if (location.origin && location.origin.startsWith('http')) return location.origin;
  } catch {}
  return null;
}

function setGateStatus(text) {
  const el = $('gate-status');
  if (!el) return;
  if (text) {
    el.textContent = text;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

function redeemCode(raw) {
  const code = String(raw || '').replace(/\D/g, '').slice(0, 12);
  if (!/^\d{12}$/.test(code)) return false;
  const base = baseSite();
  if (!base) {
    setGateStatus('Still connecting to the server — wait a moment, then tap again.');
    return false;
  }
  lastTriedCode = code;
  setGateStatus('Signing you in…');

  location.href = base + '/auth/device?code=' + encodeURIComponent(code);
  return true;
}

window.redeemCode = redeemCode;

let lastTriedCode = '';
let clipTimer = null;

function stopClipWatch() {
  if (clipTimer) { clearInterval(clipTimer); clipTimer = null; }
}

function hasClipPlugin() {
  try {
    return !!(window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Clipboard &&
      Capacitor.Plugins.Clipboard.read);
  } catch { return false; }
}

async function clipCheck() {
  if (authed) return;
  try {
    if (hasClipPlugin()) {
      const P = window.Capacitor.Plugins.Clipboard;
      const r = await P.read();
      const v = String((r && r.value) || '').trim();
      if (/^\d{12}$/.test(v) && v !== lastTriedCode) {
        redeemCode(v);
        return;
      }
    }
  } catch {}
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      const v = String((await navigator.clipboard.readText()) || '').trim();
      if (/^\d{12}$/.test(v) && v !== lastTriedCode) {
        redeemCode(v);
        return;
      }
    }
  } catch {}
}

// Manual code entry is a recovery path only: shown on mobile (where the
// browser return can fail), never on PC (direct OAuth always returns).
function syncGateManualRow() {
  const mobile = isMobileApp();
  const row = $('gate-manual');
  const note = $('gate-manual-note');
  if (row) row.hidden = !mobile;
  if (note) note.hidden = !mobile;
}

function startClipWatch() {
  stopClipWatch();
  const desc = $('gate-desc');
  syncGateManualRow();
  if (!isMobileApp()) {
    setGateStatus('');
    if (desc) desc.textContent = 'Sign in with Discord — you will be dropped right into chat.';
    return;
  }

  if (desc) desc.textContent = 'Sign in with Discord. You will come right back here — nothing to type.';
  setGateStatus('');
  clipCheck();
  clipTimer = setInterval(clipCheck, 2000);
}

function loginViaBrowser() {


  const base = baseSite();
  if (!base) {
    setGateStatus('Still connecting to the server — wait a moment, then tap again.');
    return;
  }
  if (!isMobileApp()) {
    setGateStatus('Opening Discord login…');
    location.href = base + '/auth/login?next=' + encodeURIComponent('/beta/shell.html');
    return;
  }

  setGateStatus('Signing you in with Discord… you will be back here automatically.');
  const url = base + '/auth/app-login';
  try {
    if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Browser) {
      Capacitor.Plugins.Browser.open({ url });
      return;
    }
  } catch {}
  window.open(url, '_system') || (location.href = url);
}

function logoutTopLevel() {


  closeDrop();
  try { window.MoonStomperNative?.onUserLoggedOut?.(); } catch {}
  location.href = SITE + '/auth/logout?next=' + encodeURIComponent('/beta/shell.html');
}

function enterApp(username, avatar, userId) {
  try { localStorage.setItem('moonstomper_beta_authed', '1'); } catch {}
  stopClipWatch();
  setGateStatus('');
  document.body.classList.remove('auth-pending', 'logged-out');
  document.body.classList.add('logged-in');
  if (userId) document.body.dataset.uid = userId;
  $('login-gate').hidden = true;
  $('views').hidden = false;
  $('view-switch').hidden = false;
  $('user-menu').hidden = false;
  const notifBtn = $('notif-btn');
  if (notifBtn) notifBtn.hidden = false;
  const btn = $('user-btn');
  btn.textContent = '';
  if (avatar) {
    const img = document.createElement('img');
    img.src = avatar;
    img.alt = '';
    btn.appendChild(img);
  }
  btn.appendChild(document.createTextNode(username || 'Member'));
  $('drop-name').textContent = username || 'Member';
  if (!started) {
    started = true;
    setView(view);
    initChat();
    initNotificationService({ site: SITE });
    initVoiceOverlay({
      onMute: () => ensureVoice().then(v => v.toggleMute()),
      onDeafen: () => ensureVoice().then(v => v.toggleDeafen()),
      onLeave: () => ensureVoice().then(v => v.leaveVoice()),
      onOpenVoiceView: () => setView('voice')
    });

    setTimeout(() => { ensureVoice(); }, 200);
  } else {
    try { initNotificationService({ site: SITE }); } catch {}
  }



  try {
    window.MoonStomperNative?.onUserAuthenticated?.(userId || document.body.dataset.uid || '', SITE);
    window.MoonStomperNative?.requestRegistration?.();
  } catch {}
}

function showGate(message) {
  try { localStorage.removeItem('moonstomper_beta_authed'); } catch {}
  authed = false;
  document.body.classList.add('logged-out');
  document.body.classList.remove('auth-pending', 'logged-in');
  $('views').hidden = true;
  $('view-switch').hidden = true;
  $('user-menu').hidden = true;
  const notifBtn = $('notif-btn');
  if (notifBtn) notifBtn.hidden = true;
  closeDrop();
  const gate = $('login-gate');
  gate.hidden = false;
  syncGateManualRow();
  const err = $('gate-err');
  if (message) {
    err.textContent = message;
    err.hidden = false;
  } else {
    err.hidden = true;
  }
}

let authRetryTimer = 0;
let authRetryAttempt = 0;

function clearAuthRetry() {
  if (authRetryTimer) {
    clearTimeout(authRetryTimer);
    authRetryTimer = 0;
  }
  authRetryAttempt = 0;
}





function scheduleAuthRetry() {
  if (authRetryTimer) return;
  const delay = Math.min(30000, 5000 * Math.pow(2, Math.min(authRetryAttempt, 3)));
  authRetryAttempt += 1;
  authRetryTimer = setTimeout(() => {
    authRetryTimer = 0;
    refreshAuth();
  }, delay);
}

async function refreshAuth() {
  if (!SITE) return;
  try {
    const res = await fetch(SITE + '/auth/user', { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      if (data.loggedIn) {
        clearAuthRetry();
        authed = true;
        enterApp(data.user?.username, data.user?.avatar, data.user?.userId);
        return;
      }
      clearAuthRetry();
      showGate(pendingGateMessage);
      pendingGateMessage = '';
      return;
    }
    if (res.status === 401 || res.status === 403) {
      clearAuthRetry();
      showGate(pendingGateMessage);
      pendingGateMessage = '';
      return;
    }


    showGate('Cannot reach ' + shortHost(SITE) + ' — retrying…');
    scheduleAuthRetry();
  } catch {


    showGate('Cannot reach ' + shortHost(SITE) + ' — check connection, then log in.');
    scheduleAuthRetry();
  }
}

function closeDrop() {
  $('user-drop').hidden = true;
  $('user-btn').setAttribute('aria-expanded', 'false');
}

function setView(next) {
  if (!authed) return;
  if (view === 'main' && next !== 'main') {
    saveMainFrameLocation();
  }
  view = next;
  localStorage.setItem('moonstomper_beta_view', next);
  $('sw-chat').classList.toggle('active', next === 'chat');
  $('sw-voice')?.classList.toggle('active', next === 'voice');
  $('sw-main').classList.toggle('active', next === 'main');
  $('sw-chat').setAttribute('aria-selected', next === 'chat');
  $('sw-voice')?.setAttribute('aria-selected', next === 'voice');
  $('sw-main').setAttribute('aria-selected', next === 'main');
  $('view-chat').classList.toggle('active', next === 'chat');
  $('view-voice')?.classList.toggle('active', next === 'voice');
  $('view-main').classList.toggle('active', next === 'main');
  if (next === 'main' && SITE && (!frame.src || frame.src === 'about:blank')) {
    frame.src = getTargetMainUrl(SITE);
  }
  if (next === 'voice') ensureVoice().then(v => {
    try { v?.refreshAudioDevices?.(false); } catch {}
  });
}

frame.addEventListener('load', () => {
  saveMainFrameLocation();
  try {
    const cw = frame.contentWindow;
    if (cw) {
      cw.addEventListener('popstate', saveMainFrameLocation);
      cw.addEventListener('hashchange', saveMainFrameLocation);
      cw.addEventListener('pagehide', saveMainFrameLocation);
    }
  } catch {}
});
setInterval(() => {
  if (view === 'main') saveMainFrameLocation();
}, 2500);
window.addEventListener('beforeunload', () => {
  if (view === 'main') saveMainFrameLocation();
});
window.addEventListener('pagehide', () => {
  if (view === 'main') saveMainFrameLocation();
});

window.__moonstomperSwitchView = setView;
window.__moonstomperJoinVoice = (opts) => { ensureVoice().then(v => v.joinVoice(opts || null)); };
window.__moonstomperUpdateVoiceOverlay = (st) => { updateVoiceOverlayState(st); };

$('sw-chat').addEventListener('click', () => setView('chat'));
$('sw-voice')?.addEventListener('click', () => setView('voice'));
$('sw-main').addEventListener('click', () => setView('main'));
$('gate-browser').addEventListener('click', loginViaBrowser);

function submitGateCode() {
  const input = $('gate-code');
  if (!input) return;
  if (!redeemCode(input.value)) {
    setGateStatus('Enter the 12-digit code from the browser page.');
    input.focus();
  }
}
$('gate-code-btn')?.addEventListener('click', submitGateCode);
$('gate-code')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitGateCode();
});
$('logout-btn').addEventListener('click', logoutTopLevel);


const hasBridge = () => !!(window.chrome && window.chrome.webview);
function cmpVer(a, b) {
  const pa = String(a || '0').split('.'), pb = String(b || '0').split('.');
  for (let i = 0; i < 3; i++) {
    const d = (parseInt(pa[i] || '0', 10) || 0) - (parseInt(pb[i] || '0', 10) || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function switchSettingsSubtab(tabName) {
  const tabs = { system: 'tab-btn-system', notifs: 'tab-btn-notifs', tr: 'tab-btn-tr' };
  for (const [name, id] of Object.entries(tabs)) {
    const el = $(id);
    if (!el) continue;
    const active = name === tabName;
    el.classList.toggle('active', active);
    el.style.color = active ? 'var(--text)' : 'var(--dim)';
    el.style.fontWeight = active ? '700' : '600';
  }
  const panes = {
    system: $('settings-system-pane'),
    notifs: $('settings-notifications-container'),
    tr: $('settings-translation-container'),
  };
  for (const [name, el] of Object.entries(panes)) {
    if (el) el.hidden = name !== tabName;
  }
  if (tabName === 'notifs') renderNotificationSettingsTab(panes.notifs);
  if (tabName === 'tr') renderTranslationSettingsTab(panes.tr);
}

function openSettings() {
  closeDrop();
  $('settings-modal').hidden = false;
  switchSettingsSubtab('system');
  $('set-version').textContent = '…';
  $('set-note').textContent = '';
  const pwStatus = $('set-pw-status');
  if (pwStatus && SITE !== null) {
    fetch((SITE || '') + '/api/account/me', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (!me?.user) return;
        const dName = me.user.discordUsername || me.user.username || 'your Discord username';
        pwStatus.textContent = me.user.hasPassword
          ? `Password login active for @${dName}. Enter a new password to update.`
          : `Add a password to log in with Discord username @${dName}.`;
      })
      .catch(() => {});
  }
  const box = $('set-autostart');
  box.checked = false;
  box.disabled = !hasBridge();
  if (hasBridge()) {
    try { window.chrome.webview.postMessage(JSON.stringify({ cmd: 'settings-get' })); } catch {}


    setTimeout(() => {
      if ($('settings-modal').hidden) return;
      if ($('set-version').textContent !== '…') return;
      fetch(SITE + '/api/downloads/info', { credentials: 'include' }).then((r) => r.json()).then((j) => {
        if ($('set-version').textContent !== '…') return;


        $('set-version').textContent = 'unknown (published: ' + (j?.pc?.version || '?') + ')';
        $('set-note').textContent = 'App did not answer — tray Exit and relaunch to self-update, then reopen Settings.';
      }).catch(() => {});
    }, 2500);
  } else if (isMobileApp()) {
    const autoRow = $('set-autostart')?.closest('label');
    if (autoRow) autoRow.style.display = 'none';
    $('set-note').textContent = 'MoonStomper Mobile (Android)';
    const getVer = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App && window.Capacitor.Plugins.App.getInfo)
      ? window.Capacitor.Plugins.App.getInfo().then(i => i.version || '0.0.0').catch(() => '0.0.0')
      : Promise.resolve('0.0.0');
    getVer.then(local => {
      fetch(SITE + '/api/downloads/info', { credentials: 'include' }).then((r) => r.json()).then((j) => {
        const pub = j?.mobile?.version;
        if (pub && cmpVer(pub, local) > 0) {
          $('set-version').textContent = local + ' → ' + pub + ' available';
          $('set-note').textContent = 'New mobile update ready! Tap Download Update.';
          const upRow = $('set-update-row');
          if (upRow) {
            upRow.hidden = false;
            const btn = $('set-update-btn');
            if (btn) btn.textContent = 'Download APK (v' + pub + ')';
          }
        } else {
          $('set-version').textContent = (local !== '0.0.0' ? local : (pub || '?')) + ' (latest)';
          const upRow = $('set-update-row');
          if (upRow) upRow.hidden = true;
        }
      }).catch(() => { $('set-version').textContent = '?'; });
    });
  } else {
    $('set-note').textContent = 'Start-with-Windows lives in the PC app. Version below is the latest published.';
    fetch(SITE + '/api/downloads/info', { credentials: 'include' }).then((r) => r.json()).then((j) => {
      $('set-version').textContent = (j?.pc?.version || '?') + ' (latest)';
    }).catch(() => { $('set-version').textContent = '?'; });
  }
}
if (hasBridge()) {
  try {
    window.chrome.webview.addEventListener('message', (ev) => {

      let d = ev.data;
      if (typeof d === 'string') {
        try { d = JSON.parse(d); } catch { d = null; }
      }
      if (d && d.type === 'mic') {
        window.__vcNative = true;
        try { window.__vcMicHandler?.(d); } catch {}
        return;
      }
      if (d && d.type === 'overlay-cmd') {
        if (d.action === 'toggle-mute') {
          ensureVoice().then(v => v && v.toggleMute && v.toggleMute());
        } else if (d.action === 'toggle-deafen') {
          ensureVoice().then(v => v && v.toggleDeafen && v.toggleDeafen());
        } else if (d.action === 'leave') {
          ensureVoice().then(v => v && v.leaveVoice && v.leaveVoice());
        } else if (d.action === 'open') {
          setView('voice');
        }
        return;
      }
      if (d && d.type === 'diag') {
        window.__vcDiag = d;
        try { window.__vcDiagLog?.(d); } catch {}
        return;
      }
      if (d && d.type === 'notif-click') {

        try { handleDeepLink(d.deepLink); } catch {}
        return;
      }
      if (!d || d.type !== 'settings') return;
      window.__vcNative = true;
      window.__vcVersion = d.version || '?';
      $('set-version').textContent = (d.version || '?') + ' (this app)';
      $('set-autostart').checked = !!d.autoStart;
      if (d.wv2 || d.micOs) {
        $('set-note').textContent = 'WebView2 ' + (d.wv2 || '?') + ' · mic OS: ' + (d.micOs || '?');
      }

      fetch(SITE + '/api/downloads/info', { credentials: 'include' }).then((r) => r.json()).then((j) => {
        const pub = j?.pc?.version;
        if (pub && pub !== d.version) {
          $('set-version').textContent = d.version + ' → ' + pub + ' available';
          $('set-note').textContent = 'New update ready! Click Update Now to apply.';
          const upRow = $('set-update-row');
          if (upRow) {
            upRow.hidden = false;
            const btn = $('set-update-btn');
            if (btn) btn.textContent = 'Update Now';
          }
        } else {
          const upRow = $('set-update-row');
          if (upRow) upRow.hidden = true;
        }
      }).catch(() => {});
    });


    try { window.chrome.webview.postMessage(JSON.stringify({ cmd: 'settings-get' })); } catch {}
    try { window.chrome.webview.postMessage(JSON.stringify({ cmd: 'diag-get' })); } catch {}
  } catch {}
}
$('set-update-btn')?.addEventListener('click', () => {
  if (hasBridge()) {
    $('set-note').textContent = 'Downloading update and restarting app…';
    $('set-update-btn').disabled = true;
    try { window.chrome.webview.postMessage(JSON.stringify({ cmd: 'update-now' })); } catch {}
  } else if (isMobileApp()) {
    $('set-note').textContent = 'Preparing update download…';
    const openLegacy = (url) => {


      try {
        if (window.Capacitor?.Plugins?.Browser?.open) {
          window.Capacitor.Plugins.Browser.open({ url });
        } else {
          location.href = url;
        }
      } catch { location.href = url; }
    };
    fetch(SITE + '/api/downloads/info', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
      const fn = j.mobile?.file || 'mobile';
      const url = SITE + '/downloads/' + encodeURIComponent(fn) + '?t=' + Date.now();


      if (window.MoonStomperNative?.downloadAndInstallApk) {
        let ok = false;
        try { ok = window.MoonStomperNative.downloadAndInstallApk(url); } catch { ok = false; }
        $('set-note').textContent = ok
          ? 'Downloading update — tap Install when the prompt appears.'
          : 'Could not start the download. Close Settings, reopen, then retry.';
        return;
      }
      openLegacy(url);
    }).catch(() => {
      openLegacy(SITE + '/downloads/mobile?t=' + Date.now());
    });
  } else {
    location.href = SITE + '/downloads/pc?t=' + Date.now();
  }
});
$('settings-btn')?.addEventListener('click', openSettings);
$('set-pw-save')?.addEventListener('click', async () => {
  const input = $('set-pw-input');
  const status = $('set-pw-status');
  const btn = $('set-pw-save');
  const otpRow = $('set-pw-otp-row');
  const otpInput = $('set-pw-otp');
  const pw = input?.value || '';
  if (pw.length < 8) {
    if (status) status.textContent = 'Password must be at least 8 characters.';
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch((SITE || '') + '/api/account/password/request', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) {
      if (otpRow) otpRow.hidden = false;
      if (otpInput) { otpInput.value = ''; otpInput.focus(); }
      const dName = data.discordUser?.username || 'your Discord DMs';
      if (status) status.textContent = `6-digit OTP sent via Discord DM to @${dName}. Enter it below to save.`;
    } else if (status) {
      status.textContent = data?.error || 'Could not send OTP to Discord.';
    }
  } catch {
    if (status) status.textContent = 'Could not reach server to send OTP.';
  } finally {
    if (btn) btn.disabled = false;
  }
});
$('set-pw-verify')?.addEventListener('click', async () => {
  const pwInput = $('set-pw-input');
  const otpInput = $('set-pw-otp');
  const otpRow = $('set-pw-otp-row');
  const status = $('set-pw-status');
  const btn = $('set-pw-verify');
  const otp = (otpInput?.value || '').trim();
  if (!/^\d{6}$/.test(otp)) {
    if (status) status.textContent = 'Enter the 6-digit code from your Discord DMs.';
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch((SITE || '') + '/api/account/password/verify', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otp }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) {
      if (pwInput) pwInput.value = '';
      if (otpInput) otpInput.value = '';
      if (otpRow) otpRow.hidden = true;
      const dName = data.user?.discordUsername || data.user?.username || 'your Discord username';
      if (status) status.textContent = `Password saved! You can now log in with @${dName}.`;
    } else if (status) {
      status.textContent = data?.error || 'Verification failed.';
    }
  } catch {
    if (status) status.textContent = 'Could not verify OTP.';
  } finally {
    if (btn) btn.disabled = false;
  }
});
$('set-pw-cancel')?.addEventListener('click', () => {
  const otpRow = $('set-pw-otp-row');
  const otpInput = $('set-pw-otp');
  const status = $('set-pw-status');
  if (otpRow) otpRow.hidden = true;
  if (otpInput) otpInput.value = '';
  if (status) status.textContent = 'OTP cancelled. Enter a password and click Send OTP to retry.';
});
$('set-close')?.addEventListener('click', () => { $('settings-modal').hidden = true; });
$('set-close-top')?.addEventListener('click', () => { $('settings-modal').hidden = true; });
$('tab-btn-system')?.addEventListener('click', () => switchSettingsSubtab('system'));
$('tab-btn-notifs')?.addEventListener('click', () => switchSettingsSubtab('notifs'));
$('tab-btn-tr')?.addEventListener('click', () => switchSettingsSubtab('tr'));
$('notif-btn')?.addEventListener('click', () => openNotificationCenter());
$('settings-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'settings-modal') $('settings-modal').hidden = true;
});
$('set-autostart')?.addEventListener('change', (e) => {
  if (!hasBridge()) return;
  try {
    window.chrome.webview.postMessage(JSON.stringify({ cmd: 'settings-set', autoStart: e.target.checked }));
    $('set-note').textContent = e.target.checked ? 'App starts with Windows.' : 'Auto-start off.';
  } catch {}
});
$('user-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  const drop = $('user-drop');
  drop.hidden = !drop.hidden;
  $('user-btn').setAttribute('aria-expanded', String(!drop.hidden));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#user-menu')) closeDrop();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeDrop();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    refreshAuth();
    if (clipTimer || isMobileApp()) clipCheck();
  }
});
window.addEventListener('focus', () => {
  refreshAuth();
  if (clipTimer || isMobileApp()) clipCheck();
});

badge.textContent = '● resolving…';
let pendingGateMessage = '';
try {
  if (new URLSearchParams(location.search).get('login') === 'expired') {
    pendingGateMessage = 'Login session expired — tap Login with Discord to sign in.';
  }
  if (pendingGateMessage) history.replaceState(null, '', location.pathname);
} catch {}
if (pendingGateMessage || localStorage.getItem('moonstomper_beta_authed') !== '1') {
  showGate(pendingGateMessage || undefined);
}
startClipWatch();


startReprobe(applySite);
resolveSite().then(applySite).catch(() => {
  badge.textContent = '● offline';
  showGate('All hosts unreachable — check connection.');
});
