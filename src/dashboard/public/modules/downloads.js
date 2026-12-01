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
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">📲 MoonStomper Apps</div>
        <p class="page-header-sub">High-performance native community client & standalone mobile applications.</p>
      </div>
    </div>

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
        <div class="card-title mb-1">🖥️ PC Client ${pcBadge} <span class="text-secondary text-sm">${ver(pc.version)} · ${fmtMB(pc.bytes)}</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          High-performance Windows client (built with Flutter & C++). Zero browser overhead, rich events & tournament brackets, low latency media.
        </p>
        <a class="btn btn-primary w-full" href="${pcHref}" download style="text-align:center;display:block;">Download Windows Installer (.exe)</a>
        <ol class="step-list" style="margin-top:.75rem">
          <li>Run <strong>${escHtml(pc.file) || 'MoonStomper-Setup.exe'}</strong> (per-user install, no admin prompt needed).</li>
          <li>Launch <strong>MoonStomper</strong> directly from your Start Menu or Desktop.</li>
        </ol>
        ${info.legacy_pc ? `
          <div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--border); font-size:0.8rem;">
            <span class="text-secondary">Legacy version:</span>
            <a href="/downloads/direct/legacy-pc" class="text-muted" style="text-decoration:underline;">${escHtml(info.legacy_pc.file)}</a>
          </div>
        ` : ''}
      </div>

      <div class="card" style="flex: 1 1 280px;">
        <div class="card-title mb-1">📱 Mobile App ${mobileBadge} <span class="text-secondary text-sm">${ver(mobile.version)} · ${fmtMB(mobile.bytes)}</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          Android application with community chat, notifications, guild events, and voice channels.
        </p>
        <a class="btn btn-primary w-full" href="${mobileHref}" download style="text-align:center;display:block;">Download Android APK (.apk)</a>
        <ol class="step-list" style="margin-top:.75rem">
          <li>Open <strong>${escHtml(mobile.file) || 'MoonStomper.apk'}</strong> on your Android phone.</li>
          <li>Allow <strong>install from this source</strong> once and tap install.</li>
        </ol>
      </div>

      <div class="card" style="flex: 1 1 280px;">
        <div class="card-title mb-1">🌐 Web Browser <span class="text-secondary text-sm">Online</span></div>
        <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
          No installation required. Access all community features and dashboard directly in modern browsers.
        </p>
        <a class="btn btn-secondary w-full" href="/beta/shell.html" target="_blank" style="text-align:center;display:block;">Open Web App</a>
        <ol class="step-list" style="margin-top:.75rem">
          <li>Click above to open the web version.</li>
          <li>Log in with your MoonStomper account or Discord.</li>
        </ol>
      </div>
    </div>`;

  if (window.lucide) lucide.createIcons();
}
