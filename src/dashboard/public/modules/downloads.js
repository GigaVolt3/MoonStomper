import { $, setLoading, api, initIcons, openOverlay, State } from '../core.js';
import { escHtml } from '../app.js';
import { delegate } from '../js/delegated.js';
import { navigate } from '../app.js';

delegate('click', {
  'downloads.retry': () => renderDownloads(),
});

// M5: Me > Get the app. Reuses /api/downloads/info unchanged; the download
// URLs are the existing worker release links. PC is primary, Android
// secondary, web app and updates follow.

export async function renderDownloads() {
  setLoading();

  let info = null;
  try {
    info = await api('/api/downloads/info');
  } catch {
    info = null;
  }

  const infoFailed = !info || typeof info !== 'object';
  if (infoFailed) info = {};

  const pcInfo = info.pc || {};
  const mobile = info.mobile || {};
  const fmtMB = (b) => (b > 0 ? (b / 1048576).toFixed(1) + ' MB' : '');
  const ver = (v) => (v && v !== '0.0.0' ? 'v' + v : '');
  const CF_DOWNLOAD_BASE = 'https://moonstepdownload.voltz-01.workers.dev';
  const pcHref = `${CF_DOWNLOAD_BASE}/pc`;
  const mobileHref = `${CF_DOWNLOAD_BASE}/mobile`;

  $('page-content').innerHTML = `
    <div class="me-page">
      ${State.user ? '<button type="button" class="btn btn-ghost btn-sm me-back" id="downloads-back"><i data-lucide="chevron-left"></i> Back to Me</button>' : ''}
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
          <p class="me-muted me-xs">Chat, notifications, guild events and voice on the go. Use Link a device in Settings after installing.</p>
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
            <a class="btn btn-secondary" href="/me">Open web app</a>
            <button type="button" class="btn btn-ghost" id="downloads-install">See install steps</button>
          </div>
        </section>

        <section class="me-card">
          <h2>Already installed?</h2>
          <p class="me-muted me-xs">Version updates appear in Settings. Your profile, guild and notifications stay in sync across devices.</p>
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="downloads-settings">Open Settings</button>
            <button type="button" class="btn btn-ghost" id="downloads-link">Link another device</button>
          </div>
        </section>
      </div>

      <details class="me-card me-details">
        <summary>Other platforms</summary>
        <p class="me-muted me-xs">Linux and iOS use the web app today. iOS users can use Add to Home Screen in Safari for the same full-screen layout, after linking the device from Settings.</p>
      </details>
    </div>`;

  initIcons?.();

  $('downloads-back')?.addEventListener('click', () => navigate('me'));
  $('downloads-settings')?.addEventListener('click', () => navigate('settings'));
  $('downloads-link')?.addEventListener('click', () => navigate('settings'));
  $('downloads-install')?.addEventListener('click', () => {
    openOverlay({
      title: 'Install the web app',
      bodyHtml: '<ol class="me-steps" aria-label="Install web app steps"><li class="done"><span class="n">1</span>Open this site in your browser</li><li><span class="n">2</span>Open the browser menu</li><li><span class="n">3</span>Choose Install app, then confirm</li></ol>',
      confirmLabel: 'Got it',
      cancelLabel: 'Close',
    });
  });
}
