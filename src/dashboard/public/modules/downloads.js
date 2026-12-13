import { $, setLoading, api } from '../core.js';
import { escHtml } from '../app.js';
import { delegate } from '../js/delegated.js';


delegate('click', {
  'downloads.retry': () => renderDownloads(),
});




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

  const pc = info.pc || {};
  const mobile = info.mobile || {};
  const fmtMB = (b) => (b > 0 ? (b / 1048576).toFixed(1) + ' MB' : '—');
  const ver = (v) => (v && v !== '0.0.0' ? 'v' + v : '');
  const CF_DOWNLOAD_BASE = 'https://moonstepdownload.voltz-01.workers.dev';
  const pcHref = `${CF_DOWNLOAD_BASE}/pc`;
  const mobileHref = `${CF_DOWNLOAD_BASE}/mobile`;

  const pcBadge = pc.isNative
    ? '<span class="badge badge-success" style="font-size:0.75rem; vertical-align:middle; margin-left:6px;">Native App</span>'
    : '<span class="badge badge-secondary" style="font-size:0.75rem; vertical-align:middle; margin-left:6px;">Webpage Shell</span>';

  const mobileBadge = mobile.isNative
    ? '<span class="badge badge-success" style="font-size:0.75rem; vertical-align:middle; margin-left:6px;">Native App</span>'
    : '<span class="badge badge-secondary" style="font-size:0.75rem; vertical-align:middle; margin-left:6px;">Webpage Shell</span>';

  $('page-content').innerHTML = `
    <div class="ph"><div><h1>Get the app</h1><p>Same account everywhere. Pick your device, or use the web app with no install.</p></div></div>
    ${infoFailed ? `
      <div class="card list-error-card" role="status" style="padding:16px 18px;text-align:left;max-width:none;margin-bottom:16px;">
        <p style="margin:0 0 10px;color:var(--text-secondary);">
          Live version and file size could not be loaded (server restart or cold start). The download buttons below still point at the release files.
        </p>
        <button type="button" class="btn btn-secondary btn-sm" data-click="downloads.retry">Retry</button>
      </div>
    ` : ''}

    <div class="flex gap-2" style="align-items: start; flex-wrap: wrap;">
      <div class="card" style="flex: 1 1 280px;">
        <div class="card-title mb-1">PC Client ${pcBadge} <span class="text-secondary text-sm">${ver(pc.version)} · ${fmtMB(pc.bytes)}</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          Windows app for chat, events, and tournament brackets.
        </p>
        <a class="btn btn-primary w-full" href="${pcHref}" download style="text-align:center;display:block;">Download Windows Installer (.exe)</a>
        <ol class="step-list" style="margin-top:.75rem">
          <li>Run <strong>${escHtml(pc.file) || 'MoonStomper-Setup.exe'}</strong> (per-user install, no admin prompt needed).</li>
          <li>Open <strong>MoonStomper</strong> from the Start menu or desktop.</li>
        </ol>
      </div>

      <div class="card" style="flex: 1 1 280px;">
        <div class="card-title mb-1">Mobile App ${mobileBadge} <span class="text-secondary text-sm">${ver(mobile.version)} · ${fmtMB(mobile.bytes)}</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          Android application with community chat, notifications, guild events, and voice channels.
        </p>
        <a class="btn btn-secondary w-full" href="${mobileHref}" download style="text-align:center;display:block;">Download Android APK (.apk)</a>
        <ol class="step-list" style="margin-top:.75rem">
          <li>Open <strong>${escHtml(mobile.file) || 'MoonStomper.apk'}</strong> on your Android phone.</li>
          <li>Allow <strong>install from this source</strong> once and tap install.</li>
        </ol>
      </div>

      <div class="card" style="flex: 1 1 280px;">
        <div class="card-title mb-1">Use the web app <span class="text-secondary text-sm">No install</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          Install MoonStomper from your browser in three steps. This also works on iPhone.
        </p>
        <a class="btn btn-secondary w-full" href="/" style="text-align:center;display:block;">Open web app</a>
        <ol class="step-list" style="margin-top:.75rem">
          <li>Open MoonStomper in your browser.</li>
          <li>Use the browser menu - <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</li>
          <li>Sign in once to sync your account.</li>
        </ol>
      </div>

      <div class="card" style="flex: 1 1 100%;">
        <div class="card-title mb-1">Updates <span class="text-secondary text-sm">${ver(pc.version) || ver(mobile.version)}</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          The PC app and APK check for updates on their own. The web app updates itself.
        </p>
        <button type="button" class="btn btn-secondary btn-sm" data-click="downloads.retry">Check for updates</button>
      </div>
    </div>`;

  if (window.lucide) lucide.createIcons();
}
