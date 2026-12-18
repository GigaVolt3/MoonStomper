import { $, setLoading, api, initIcons, openOverlay, State } from '../core.js';
import { escHtml, navigate, openLoginScreen } from '../app.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'downloads.retry': () => renderDownloads(),
});

// M5: Me > Get the app. Reuses /api/downloads/info unchanged; the download
// URLs are the existing worker release links. PC is primary, Android
// secondary, web app and updates follow.

function installStepsForDevice() {
  const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '') || '';
  const platform = (typeof navigator !== 'undefined' ? navigator.platform : '') || '';
  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (/Mac/i.test(platform) && /Mobile/i.test(ua));
  const isAndroid = /Android/i.test(ua);
  const isEdge = /Edg\//i.test(ua);
  const isFirefox = /Firefox\//i.test(ua);
  const isChrome = /Chrome\//i.test(ua) && !isEdge;
  const isSafari = /Safari\//i.test(ua) && !/Chrome|Chromium|Edg|OPR/i.test(ua);
  let step2 = 'Open the browser menu and choose Install app.';
  if (isIOS) step2 = 'Tap the Share button, then Add to Home Screen.';
  else if (isAndroid) step2 = 'Open the browser menu and choose Add to Home screen.';
  else if (isFirefox) step2 = 'Open the browser menu and choose Install.';
  else if (isEdge) step2 = 'Open the browser menu and choose Apps &gt; Install this site as an app.';
  else if (isChrome) step2 = 'Open the browser menu and choose Install page as app.';
  else if (isSafari) step2 = 'Open the Share menu and choose Add to Dock or Add to Home Screen.';
  return { step1: 'Open this site in your browser', step2, step3: 'Confirm to install the app' };
}

export async function renderDownloads() {
  setLoading();

  let info = null;
  try {
    info = await api('/api/downloads/info');
  } catch {
    info = null;
  }

  if (State.currentPage !== 'downloads' && State.currentPage !== 'get-the-app') return;

  const infoFailed = !info || typeof info !== 'object';
  if (infoFailed) info = {};

  const pcInfo = info.pc || {};
  const mobile = info.mobile || {};
  const fmtMB = (b) => (b > 0 ? (b / 1048576).toFixed(1) + ' MB' : '');
  const ver = (v) => (v && v !== '0.0.0' ? 'v' + v : '');
  const CF_DOWNLOAD_BASE = 'https://moonstepdownload.voltz-01.workers.dev';
  const pcHref = `${CF_DOWNLOAD_BASE}/pc`;
  const mobileHref = `${CF_DOWNLOAD_BASE}/mobile`;
  const signedIn = Boolean(State.user);

  $('page-content').innerHTML = `
    <div class="me-page">
      ${signedIn
        ? '<button type="button" class="btn btn-ghost btn-sm me-back" id="downloads-back"><i data-lucide="chevron-left"></i> Back to Me</button>'
        : `<div class="me-actions" style="justify-content:flex-start">
            <button type="button" class="btn btn-ghost btn-sm me-back" id="downloads-home-back"><i data-lucide="chevron-left"></i> Home</button>
            <button type="button" class="btn btn-ghost btn-sm me-back" id="downloads-wiki-back"><i data-lucide="chevron-left"></i> Wiki</button>
          </div>`}
      <div class="page-head"><h1>Get the app</h1><p>The same account works on PC, Android and the web app.</p></div>

      ${infoFailed ? `
        <div class="me-alert is-warning" role="status">
          <span>Live version and file size could not be loaded (server restart or cold start). The download buttons below still point at the release files.</span>
          <button type="button" class="btn btn-secondary btn-sm" data-click="downloads.retry">Retry</button>
        </div>
      ` : ''}

      <div class="me-grid">
        <section class="me-card">
          <div class="me-hero">
            <span class="me-avatar" aria-hidden="true"><i data-lucide="monitor"></i></span>
            <div class="me-hero-main"><h2>PC (Windows)</h2><div class="me-muted me-xs">Installer${pcInfo.bytes ? ` ${escHtml(fmtMB(pcInfo.bytes))}` : ''}${ver(pcInfo.version) ? ` &middot; ${escHtml(ver(pcInfo.version))}` : ''}</div></div>
          </div>
          <p class="me-muted me-xs">Full chat, events, tournaments and voice. Updates in the background while you play.</p>
          <div class="me-actions">
            <a class="btn btn-primary" href="${pcHref}" download>Download for Windows</a>
            ${ver(pcInfo.version) ? `<span class="chip">${escHtml(ver(pcInfo.version))}</span>` : ''}
          </div>
          <ol class="me-steps">
            <li class="done"><span class="n">1</span>Run ${escHtml(pcInfo.file) || 'MoonStomper-Setup.exe'}</li>
            <li><span class="n">2</span>Open MoonStomper from the Start menu</li>
          </ol>
        </section>

        <section class="me-card">
          <div class="me-hero">
            <span class="me-avatar" aria-hidden="true"><i data-lucide="smartphone"></i></span>
            <div class="me-hero-main"><h2>Android</h2><div class="me-muted me-xs">APK${mobile.bytes ? ` ${escHtml(fmtMB(mobile.bytes))}` : ''}${ver(mobile.version) ? ` &middot; ${escHtml(ver(mobile.version))}` : ''}</div></div>
          </div>
          <p class="me-muted me-xs">Chat, notifications, guild events and voice on the go. After installing, use <button type="button" id="downloads-android-link" style="background:none;border:0;padding:0;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;color:inherit">Link a device in Settings</button>.</p>
          <div class="me-actions">
            <a class="btn btn-secondary" href="${mobileHref}" download>Download APK</a>
            ${ver(mobile.version) ? `<span class="chip">${escHtml(ver(mobile.version))}</span>` : ''}
          </div>
          <ol class="me-steps">
            <li class="done"><span class="n">1</span>Open the APK on your phone</li>
            <li><span class="n">2</span>Allow install from this source once</li>
          </ol>
        </section>

        <section class="me-card">
          <div class="me-hero">
            <span class="me-avatar" aria-hidden="true"><i data-lucide="globe"></i></span>
            <div class="me-hero-main"><h2>Web app</h2><div class="me-muted me-xs">No install needed</div></div>
          </div>
          <p class="me-muted me-xs">Add it to your home screen for a full-screen layout and offline guides.</p>
          <div class="me-actions">
            <a class="btn btn-secondary" id="downloads-open-web" href="/me">${signedIn ? 'Open web app' : 'Sign in to open'}</a>
            <button type="button" class="btn btn-ghost" id="downloads-install">See install steps</button>
          </div>
          <p class="me-muted me-xs">iPhone or iPad: tap Share, then Add to Home Screen in Safari.</p>
        </section>

        <section class="me-card">
          <h2>Already installed?</h2>
          <p class="me-muted me-xs">Version updates appear in Settings. Your profile, guild and notifications stay in sync across devices.</p>
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="downloads-settings">${signedIn ? 'Open Settings' : 'Sign in for settings'}</button>
            ${signedIn
              ? '<a class="btn btn-ghost" id="downloads-link" href="/auth/app-login" target="_blank" rel="noopener">Link another device</a>'
              : '<button type="button" class="btn btn-ghost" id="downloads-link">Sign in to link a device</button>'}
          </div>
        </section>
      </div>

      <details class="me-card me-details">
        <summary>Other platforms</summary>
        <p class="me-muted me-xs">Linux uses the web app today. Install it from your browser menu to get the same full-screen layout.</p>
      </details>
    </div>`;

  initIcons?.();

  $('downloads-back')?.addEventListener('click', () => navigate('me'));
  $('downloads-home-back')?.addEventListener('click', () => navigate('home'));
  $('downloads-wiki-back')?.addEventListener('click', () => navigate('wiki'));

  $('downloads-open-web')?.addEventListener('click', (event) => {
    event.preventDefault();
    if (signedIn) {
      navigate('me');
    } else {
      openLoginScreen({ returnPath: '/me', reason: 'Sign in to open the web app.', canReturnToCodes: true });
    }
  });
  $('downloads-settings')?.addEventListener('click', () => {
    if (signedIn) {
      navigate('settings');
    } else {
      openLoginScreen({ returnPath: '/settings', reason: 'Sign in to open Settings.', canReturnToCodes: true });
    }
  });
  $('downloads-link')?.addEventListener('click', (event) => {
    if (signedIn) return;
    event.preventDefault();
    openLoginScreen({ returnPath: '/settings', reason: 'Sign in to link a device from Settings.', canReturnToCodes: true });
  });
  $('downloads-android-link')?.addEventListener('click', () => {
    if (signedIn) {
      navigate('settings');
    } else {
      openLoginScreen({ returnPath: '/settings', reason: 'Sign in to open Settings and link a device.', canReturnToCodes: true });
    }
  });
  $('downloads-install')?.addEventListener('click', () => {
    const steps = installStepsForDevice();
    openOverlay({
      title: 'Install the web app',
      bodyHtml: `<ol class="me-steps" aria-label="Install web app steps"><li class="done"><span class="n">1</span>${escHtml(steps.step1)}</li><li><span class="n">2</span>${steps.step2}</li><li><span class="n">3</span>${escHtml(steps.step3)}</li></ol>`,
      confirmLabel: 'Got it',
    });
  });
}
