import { State, $, el, fmt, ago, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, initIcons } from '../core.js';
import { escHtml } from '../app.js';
import { releaseNotesHtml } from '../js/render-safe.js';

export async function renderUserNotifications() {
  setLoading();

  const [settingsRes, manifestRes] = await Promise.all([
    api('/api/notifications/settings').catch(() => null),
    api('/api/updates/manifest').catch(() => null)
  ]);

  const s = settingsRes?.settings || {
    enabled: true,
    push_enabled: true,
    in_app_enabled: true,
    sound_enabled: true,
    dnd_enabled: false,
    categories: {
      guild_mentions: true,
      direct_messages: true,
      event_reminders: true,
      vacation_updates: true,
      system_alerts: true
    }
  };

  const manifest = manifestRes || {
    currentVersion: '0.1.27',
    latestVersion: '0.1.27',
    updateAvailable: false,
    releaseNotes: 'Application is up to date.'
  };

  const browserPushStatus = ('Notification' in window)
    ? Notification.permission
    : 'unsupported';

  const isCatOn = (k, fallbackKey) => {
    if (s.categories?.[k] !== undefined) {
      return typeof s.categories[k] === 'object' ? s.categories[k].enabled !== false : s.categories[k] !== false;
    }
    if (fallbackKey && s.categories?.[fallbackKey] !== undefined) {
      return typeof s.categories[fallbackKey] === 'object' ? s.categories[fallbackKey].enabled !== false : s.categories[fallbackKey] !== false;
    }
    return true;
  };

  const browserPushStatusLabel = browserPushStatus === 'granted'
    ? 'Enabled'
    : browserPushStatus === 'denied'
      ? 'Blocked in browser settings'
      : browserPushStatus === 'unsupported'
        ? 'Not supported in this browser'
        : 'Not enabled yet';

  const categoryStates = [
    isCatOn('events', 'event_reminders'),
    isCatOn('tournaments'),
    isCatOn('announcement'),
    isCatOn('wiki'),
    isCatOn('membership_requests'),
    isCatOn('join_request_decisions'),
    isCatOn('mention', 'guild_mentions'),
    isCatOn('dm', 'direct_messages'),
    isCatOn('system', 'system_alerts'),
    isCatOn('app_updates')
  ];
  const allCategoriesOn = categoryStates.every(Boolean);
  const someCategoriesOn = categoryStates.some(Boolean);

  $('page-content').innerHTML = `
    <div class="page-header mb-4">
      <div>
      </div>
      <div>
        <button id="btn-send-test-notification" class="btn btn-secondary">
          <i data-lucide="bell-ring"></i> Send Test Notification
        </button>
      </div>
    </div>

    <!-- Notification Master & Channels -->
    <div class="card mb-4 notif-settings-card">
      <div class="section-title mb-3" style="font-size: 1.1rem; font-weight: 600;">Delivery Channels</div>

      <div style="display: flex; flex-direction: column; gap: 1rem;">
        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Enable All Notifications</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Master toggle for in-app and browser notifications</div>
          </div>
          <input type="checkbox" id="pref-master" ${s.enabled ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <hr style="border: 0; border-top: 1px solid rgba(var(--rgb-white), 0.06); margin: 0;" />

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">In-App Floating Alerts</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Display toast alerts and interactive banners in the browser window</div>
          </div>
          <input type="checkbox" id="pref-inapp" ${s.in_app_enabled ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Sound Effects</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Play gentle notification chime on incoming mentions and events</div>
          </div>
          <input type="checkbox" id="pref-sound" ${s.sound_enabled ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Browser Web Push</div>
            <div class="text-secondary" style="font-size: 0.85rem;">
              Status: <strong>${browserPushStatusLabel}</strong> &middot; Receive alerts even when this tab is closed
            </div>
          </div>
          <div style="display: flex; gap: 0.5rem; align-items: center;">
            ${browserPushStatus === 'default' ? `
              <button id="btn-request-browser-push" class="btn btn-sm btn-primary">Enable Web Push</button>
            ` : `
              <input type="checkbox" id="pref-push" ${s.push_enabled && browserPushStatus === 'granted' ? 'checked' : ''} ${browserPushStatus !== 'granted' ? 'disabled' : ''} class="notif-pref-checkbox" />
            `}
          </div>
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Do Not Disturb (Quiet Mode)</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Mute sound and banner alerts while active</div>
          </div>
          <input type="checkbox" id="pref-dnd" ${s.dnd_enabled ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>
      </div>
    </div>

    <!-- Notification Categories -->
    <div class="card mb-4 notif-settings-card">
      <div class="section-title mb-3" style="font-size: 1.1rem; font-weight: 600;">Activity Categories (10 Unified Streams)</div>

      <div style="display: flex; flex-direction: column; gap: 1rem;">
        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Event Announcements & Reminders</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Guild raid schedules, start warnings, and RSVP alerts</div>
          </div>
          <input type="checkbox" id="cat-events" ${isCatOn('events', 'event_reminders') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Tournaments & Brackets</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Round pairings, bracket advances, and tournament outcomes</div>
          </div>
          <input type="checkbox" id="cat-tournaments" ${isCatOn('tournaments') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Community Announcements</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Official server-wide announcements and leadership broadcasts</div>
          </div>
          <input type="checkbox" id="cat-announcement" ${isCatOn('announcement') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Game Wiki Updates</div>
            <div class="text-secondary" style="font-size: 0.85rem;">New guides, edits, and community wiki page additions</div>
          </div>
          <input type="checkbox" id="cat-wiki" ${isCatOn('wiki') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Server Membership Requests</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Alerts when users submit join requests to your servers</div>
          </div>
          <input type="checkbox" id="cat-membership-requests" ${isCatOn('membership_requests') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Join Request Approvals & Invites</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Notifications when your request to join a server is decided</div>
          </div>
          <input type="checkbox" id="cat-join-decisions" ${isCatOn('join_request_decisions') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Guild & Channel Mentions</div>
            <div class="text-secondary" style="font-size: 0.85rem;">When someone @mentions you or your role in chat</div>
          </div>
          <input type="checkbox" id="cat-mention" ${isCatOn('mention', 'guild_mentions') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Direct Messages & Whispers</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Private direct messages and whispers</div>
          </div>
          <input type="checkbox" id="cat-dm" ${isCatOn('dm', 'direct_messages') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">System & Security Alerts</div>
            <div class="text-secondary" style="font-size: 0.85rem;">Security alerts, gateway health, and bot operations</div>
          </div>
          <input type="checkbox" id="cat-system" ${isCatOn('system', 'system_alerts') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>

        <label style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
          <div>
            <div style="font-weight: 600;">Application & Client Updates</div>
            <div class="text-secondary" style="font-size: 0.85rem;">New releases, installer availability, and patch notes</div>
          </div>
          <input type="checkbox" id="cat-app-updates" ${isCatOn('app_updates') ? 'checked' : ''} class="notif-pref-checkbox" />
        </label>
      </div>

      <div style="margin-top: 1.25rem; display: flex; justify-content: flex-end;">
        <button id="btn-save-settings" class="btn btn-primary">
          <i data-lucide="check"></i> Save Notification Settings
        </button>
      </div>
    </div>

    <!-- Application Updates Section (Discord-like update checker) -->
    <div class="card mb-4">
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem;">
        <div>
          <div class="section-title" style="font-size: 1.1rem; font-weight: 600;">Application Updates</div>
          <div class="text-secondary" style="font-size: 0.85rem; margin-top: 0.25rem;">
            Installed: <strong>v${escHtml(manifest.currentVersion)}</strong> &middot; Latest: <strong>v${escHtml(manifest.latestVersion)}</strong>
          </div>
        </div>
        <div>
          ${manifest.updateAvailable
            ? badge('<i data-lucide="arrow-up-circle"></i> Update Available', 'green')
            : badge('<i data-lucide="check-circle"></i> Up to Date', 'blue')}
        </div>
      </div>

      ${manifest.history && manifest.history.length > 0 ? `
        <!-- Latest Release (Expanded) -->
        <div class="card mb-3" style="background: rgba(var(--rgb-gold-450), 0.08); border: 1px solid rgba(var(--rgb-gold-450), 0.3); font-size: 0.9rem; padding: 0.85rem 1rem;">
          <div style="font-weight: 700; color: var(--color-gold); margin-bottom: 0.5rem; font-size: 1rem;">
            v${escHtml(manifest.history[0].version)} (Latest${manifest.history[0].date ? ' &middot; ' + escHtml(manifest.history[0].date) : ''})
          </div>
          <div class="text-secondary">${releaseNotesHtml(manifest.history[0].notes)}</div>
        </div>

        <!-- Previous Releases (Collapsed Accordions) -->
        ${manifest.history.length > 1 ? `
          <div style="margin-bottom: 1rem;">
            <div class="text-secondary mb-2" style="font-size: 0.8rem; font-weight: 600;">Previous Releases:</div>
            ${manifest.history.slice(1).map(h => `
              <details style="background: rgba(var(--rgb-black), 0.2); border-radius: 6px; padding: 0.5rem 0.85rem; margin-bottom: 0.5rem; border: 1px solid rgba(var(--rgb-white), 0.06);">
                <summary style="cursor: pointer; font-weight: 600; font-size: 0.85rem; color: var(--text-primary);">
                  v${escHtml(h.version)} &middot; <span class="text-secondary" style="font-weight: normal;">${escHtml(h.date || '')}</span>
                </summary>
                <div style="margin-top: 0.5rem; font-size: 0.85rem; border-top: 1px solid rgba(var(--rgb-white), 0.05); padding-top: 0.5rem;" class="text-secondary">
                  ${releaseNotesHtml(h.notes)}
                </div>
              </details>
            `).join('')}
          </div>
        ` : ''}
      ` : `
        <div class="card mb-3" style="background: rgba(var(--rgb-black), 0.2); font-size: 0.9rem; padding: 0.75rem 1rem;">
          <strong>Latest Release Notes:</strong>
          <div style="margin-top: 0.25rem;" class="text-secondary">${releaseNotesHtml(manifest.releaseNotes || 'No release notes provided.')}</div>
        </div>
      `}

      <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
        <button id="btn-check-updates-now" class="btn btn-secondary">
          <i data-lucide="refresh-cw"></i> Check for Updates Now
        </button>
        ${manifest.downloadUrl ? `
          <a href="${escHtml(manifest.downloadUrl)}" target="_blank" class="btn btn-primary">
            <i data-lucide="download"></i> Download Update
          </a>
        ` : ''}
      </div>
    </div>

    <!-- Bandwidth & Local Cache Management -->
    <div class="card mb-4">
      <div class="section-title mb-3" style="font-size: 1.1rem; font-weight: 600;">Bandwidth & Local Cache</div>
      <p class="text-secondary" style="font-size: 0.85rem; margin-bottom: 1rem;">
        Persistent caching eliminates duplicate downloads. Messages and wiki entries are retained locally and updated incrementally via change cursors.
      </p>

      <div style="display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center;">
        <button id="btn-clear-media-cache" class="btn btn-secondary">
          <i data-lucide="image"></i> Clear Image Cache
        </button>
        <button id="btn-clear-msg-cache" class="btn btn-secondary">
          <i data-lucide="message-square"></i> Clear Message Cache
        </button>
        <button id="btn-clear-all-cache" class="btn btn-danger">
          <i data-lucide="trash-2"></i> Clear All Local Cache
        </button>
      </div>
    </div>
  `;

  initIcons?.();
  const masterPref = $('pref-master');
  // Display-only: dash when category states are mixed or disagree with the
  // saved master switch. .checked still holds the saved value, so the
  // unchanged Save handler cannot alter saved prefs on render.
  if (masterPref) masterPref.indeterminate = (someCategoriesOn && !allCategoriesOn) || (allCategoriesOn !== !!s.enabled);
  bindSettingsEvents(s);
}

function bindSettingsEvents(s) {

  const testBtn = $('btn-send-test-notification');
  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      try {
        const res = await api('/api/notifications/test', {
          method: 'POST',
          body: JSON.stringify({
            title: 'MoonStomper Alert',
            body: 'Notification delivery is active and working properly!',
            type: 'system_alert'
          })
        });
        if (res && res.success) {
          toast('Test notification dispatched successfully', 'success');

          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('MoonStomper Alert', {
              body: 'Notification delivery is active and working properly!',
              icon: '/favicon.ico'
            });
          }
        } else {
          toast(res?.error || 'Failed to dispatch test notification', 'error');
        }
      } catch {
        toast('Error dispatching test notification', 'error');
      } finally {
        testBtn.disabled = false;
      }
    });
  }


  const reqPushBtn = $('btn-request-browser-push');
  if (reqPushBtn) {
    reqPushBtn.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        toast('Browser notifications are not supported in this browser.', 'warning');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        toast('Browser notifications enabled', 'success');
        renderUserNotifications();
      } else {
        toast('Notification permission was denied in your browser.', 'error');
        renderUserNotifications();
      }
    });
  }


  const saveBtn = $('btn-save-settings');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const payload = {
        enabled: $('pref-master').checked,
        in_app_enabled: $('pref-inapp').checked,
        sound_enabled: $('pref-sound').checked,
        push_enabled: $('pref-push') ? $('pref-push').checked : false,
        dnd_enabled: $('pref-dnd').checked,
        categories: {
          events: $('cat-events')?.checked ?? true,
          tournaments: $('cat-tournaments')?.checked ?? true,
          announcement: $('cat-announcement')?.checked ?? true,
          wiki: $('cat-wiki')?.checked ?? true,
          membership_requests: $('cat-membership-requests')?.checked ?? true,
          join_request_decisions: $('cat-join-decisions')?.checked ?? true,
          mention: $('cat-mention')?.checked ?? true,
          dm: $('cat-dm')?.checked ?? true,
          system: $('cat-system')?.checked ?? true,
          app_updates: $('cat-app-updates')?.checked ?? true,
        }
      };

      try {
        const res = await api('/api/notifications/settings', {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        if (res && res.success) {
          toast('Notification preferences saved', 'success');
        } else {
          toast(res?.error || 'Failed to save preferences', 'error');
        }
      } catch {
        toast('Error saving preferences', 'error');
      }
    });
  }


  const checkUpdatesBtn = $('btn-check-updates-now');
  if (checkUpdatesBtn) {
    checkUpdatesBtn.addEventListener('click', async () => {
      checkUpdatesBtn.disabled = true;
      checkUpdatesBtn.innerHTML = '<i data-lucide="loader" class="spin"></i> Checking...';
      try {
        const res = await api('/api/version/check?force=true');
        if (res && res.updateAvailable) {
          toast(`New version v${res.latestVersion} available`, 'success');
        } else {
          toast('Application is up to date', 'info');
        }
        renderUserNotifications();
      } catch {
        toast('Failed to check for updates', 'error');
        checkUpdatesBtn.disabled = false;
      }
    });
  }


  const clearMediaBtn = $('btn-clear-media-cache');
  if (clearMediaBtn) {
    clearMediaBtn.addEventListener('click', async () => {
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const k of keys) {
          if (k.includes('media') || k.includes('image')) await caches.delete(k);
        }
      }
      toast('Media image cache cleared', 'success');
    });
  }

  const clearMsgBtn = $('btn-clear-msg-cache');
  if (clearMsgBtn) {
    clearMsgBtn.addEventListener('click', () => {
      try {
        const toDelete = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith('msg_cache_')) toDelete.push(k);
        }
        toDelete.forEach(k => localStorage.removeItem(k));
        toast('Message cache cleared', 'success');
      } catch {
        toast('Failed to clear message cache', 'error');
      }
    });
  }

  const clearAllBtn = $('btn-clear-all-cache');
  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', async () => {
      if (!(await showConfirmDialog('Clear all locally cached messages, wiki pages, and temporary media?'))) return;
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const k of keys) await caches.delete(k);
      }
      try {
        const preserveKeys = ['moonstomper_jwt', 'moonstomper_user', 'moonstomper_page'];
        const toDelete = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && !preserveKeys.includes(k)) toDelete.push(k);
        }
        toDelete.forEach(k => localStorage.removeItem(k));
        toast('All local application cache cleared', 'success');
      } catch {
        toast('Failed to clear cache', 'error');
      }
    });
  }
}
