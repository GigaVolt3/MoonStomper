import {
  getSettings,
  updateSettings,
  resetSettings,
  playNotificationSound,
  requestNativePermission,
  notify,
  fetchChannelLevels,
  setChannelNotifyLevel,
  CHANNEL_LEVEL_LABELS
} from './notifications.js?v=43';

import { resetOverlayPosition } from './voiceOverlay.js';

export function renderNotificationSettingsTab(container) {
  if (!container) return;
  const s = getSettings();

  const currentPermission = ('Notification' in window) ? Notification.permission : 'unsupported';
  const permBadge = currentPermission === 'granted'
    ? '<span style="color:#23a55a;font-weight:700">✓ Granted</span>'
    : (currentPermission === 'denied'
        ? '<span style="color:#f85149;font-weight:700">✕ Denied</span>'
        : '<span style="color:#f59e0b;font-weight:700">Not enabled</span>');

  container.innerHTML = `
    <div class="set-tabs-header" style="display:flex;gap:6px;margin-bottom:14px;border-bottom:1px solid var(--border);padding-bottom:8px;">
      <button class="set-subtab active" data-subtab="general" style="background:transparent;border:0;color:var(--text);font-weight:700;padding:6px 12px;cursor:pointer;border-radius:6px;">General</button>
      <button class="set-subtab" data-subtab="smart" style="background:transparent;border:0;color:var(--dim);font-weight:600;padding:6px 12px;cursor:pointer;border-radius:6px;">Smart Rules</button>
      <button class="set-subtab" data-subtab="categories" style="background:transparent;border:0;color:var(--dim);font-weight:600;padding:6px 12px;cursor:pointer;border-radius:6px;">Categories</button>
      <button class="set-subtab" data-subtab="levels" style="background:transparent;border:0;color:var(--dim);font-weight:600;padding:6px 12px;cursor:pointer;border-radius:6px;">Levels</button>
      <button class="set-subtab" data-subtab="voice" style="background:transparent;border:0;color:var(--dim);font-weight:600;padding:6px 12px;cursor:pointer;border-radius:6px;">Voice & Audio</button>
      <button class="set-subtab" data-subtab="appearance" style="background:transparent;border:0;color:var(--dim);font-weight:600;padding:6px 12px;cursor:pointer;border-radius:6px;">Appearance</button>
    </div>

    <!-- GENERAL SUBTAB -->
    <div class="set-subtab-pane" id="pane-general">
      <label class="set-row set-toggle">
        <div>
          <b>Enable Notifications</b>
          <div style="font-size:12px;color:var(--dim)">Master toggle for all alerts and toasts</div>
        </div>
        <input type="checkbox" id="set-master" ${s.masterEnabled ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>In-App Toast Cards</span>
          <div style="font-size:12px;color:var(--dim)">Show floating banners inside the app</div>
        </div>
        <input type="checkbox" id="set-inapp" ${s.inAppEnabled ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Phone Push (Background)</span>
          <div style="font-size:12px;color:var(--dim)">Android system push when the app is closed or backgrounded</div>
        </div>
        <input type="checkbox" id="set-mobile-push" ${s.mobilePushEnabled !== false ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Desktop &amp; Browser Alerts</span>
          <div style="font-size:12px;color:var(--dim)">System notifications when the tab is unfocused</div>
        </div>
        <input type="checkbox" id="set-desktop-native" ${s.desktopNativeEnabled !== false ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Unread Badge</span>
          <div style="font-size:12px;color:var(--dim)">Show unread count on the bell icon</div>
        </div>
        <input type="checkbox" id="set-badge" ${s.badgeEnabled !== false ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Notification History</span>
          <div style="font-size:12px;color:var(--dim)">Keep a log of recent alerts in the bell drawer</div>
        </div>
        <input type="checkbox" id="set-history" ${s.historyEnabled !== false ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Auto-dismiss Toasts</span>
          <div style="font-size:12px;color:var(--dim)">Close toast cards after Display Duration (urgent alerts stay)</div>
        </div>
        <input type="checkbox" id="set-auto-dismiss" ${s.autoDismiss !== false ? 'checked' : ''} />
      </label>

      <div class="set-row">
        <div style="flex:1">
          <span>Max Visible Toasts</span>
          <div style="font-size:12px;color:var(--dim)">Stack cap before the oldest card is replaced</div>
        </div>
        <input type="number" id="set-max-vis" min="1" max="10" value="${s.maxVisible ?? 5}" style="width:64px;background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 8px;border-radius:8px;" />
      </div>

      <div class="set-row" style="flex-wrap:wrap;gap:8px;">
        <div style="flex:1">
          <span>Desktop & Mobile OS Alerts</span>
          <div style="font-size:12px;color:var(--dim)">Status: ${permBadge}</div>
        </div>
        <button id="set-req-perm" class="primary" style="padding:6px 12px;font-size:12px;border-radius:8px;cursor:pointer;">
          ${currentPermission === 'granted' ? 'Permissions OK' : 'Enable in OS'}
        </button>
      </div>

      <label class="set-row set-toggle">
        <div>
          <span>Notification Sounds</span>
          <div style="font-size:12px;color:var(--dim)">Synthesized harmonic chimes</div>
        </div>
        <input type="checkbox" id="set-sound" ${s.soundEnabled ? 'checked' : ''} />
      </label>

      <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:6px;">
        <div style="display:flex;justify-content:space-between;width:100%">
          <span>Sound Volume</span>
          <b id="set-vol-label">${Math.round((s.soundVolume ?? 0.8) * 100)}%</b>
        </div>
        <div style="display:flex;width:100%;align-items:center;gap:10px;">
          <input type="range" id="set-vol" min="0" max="1" step="0.05" value="${s.soundVolume ?? 0.8}" style="flex:1;cursor:pointer;" />
          <button id="set-test-audio" style="background:#21262d;border:1px solid var(--border);color:var(--text);border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer;">Test 🔊</button>
        </div>
      </div>

      <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:6px;">
        <div style="display:flex;justify-content:space-between;width:100%">
          <span>Display Duration</span>
          <b id="set-dur-label">${s.durationSeconds ?? 5}s</b>
        </div>
        <input type="range" id="set-dur" min="2" max="20" step="1" value="${s.durationSeconds ?? 5}" style="width:100%;cursor:pointer;" />
      </div>

      <div class="set-row">
        <span>Position</span>
        <select id="set-position" style="background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 10px;border-radius:8px;">
          <option value="bottom-right" ${s.position === 'bottom-right' ? 'selected' : ''}>Bottom Right (Default)</option>
          <option value="top-right" ${s.position === 'top-right' ? 'selected' : ''}>Top Right</option>
          <option value="bottom-left" ${s.position === 'bottom-left' ? 'selected' : ''}>Bottom Left</option>
          <option value="top-left" ${s.position === 'top-left' ? 'selected' : ''}>Top Left</option>
        </select>
      </div>

    </div>

    <!-- SMART RULES SUBTAB -->
    <div class="set-subtab-pane" id="pane-smart" hidden>
      <p style="font-size:12px;color:var(--dim);margin:0 0 10px;">Automatic filtering — urgent alerts bypass DND, quiet hours and Discord-active suppression:</p>

      <label class="set-row set-toggle">
        <div>
          <b>Do Not Disturb</b>
          <div style="font-size:12px;color:var(--dim)">Mute all in-app toasts until you turn it off</div>
        </div>
        <input type="checkbox" id="set-dnd" ${s.smartRules?.dnd ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <b>Quiet Hours</b>
          <div style="font-size:12px;color:var(--dim)">Silence alerts inside the time window below</div>
        </div>
        <input type="checkbox" id="set-quiet" ${s.smartRules?.quietHours?.enabled ? 'checked' : ''} />
      </label>

      <div class="set-row" style="gap:8px;align-items:center;">
        <span style="flex:1;font-size:12px;color:var(--dim);">Window (start → end)</span>
        <input type="time" id="set-quiet-start" value="${s.smartRules?.quietHours?.start || '22:00'}" style="background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:5px 6px;border-radius:8px;" />
        <span style="color:var(--dim);">→</span>
        <input type="time" id="set-quiet-end" value="${s.smartRules?.quietHours?.end || '08:00'}" style="background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:5px 6px;border-radius:8px;" />
      </div>

      <label class="set-row set-toggle">
        <div>
          <span>Mute Active Channel</span>
          <div style="font-size:12px;color:var(--dim)">Do not show in-app toasts for the channel you are viewing</div>
        </div>
        <input type="checkbox" id="set-mute-active" ${s.smartRules?.muteActiveChannel ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <b>Skip Push While on Discord</b>
          <div style="font-size:12px;color:var(--dim)">No phone push while you are online/idle/DND in Discord — you would see it anyway. Test alerts and urgent voice calls are exempt.</div>
        </div>
        <input type="checkbox" id="set-suppress-active" ${s.smartRules?.suppressWhenDiscordActive !== false ? 'checked' : ''} />
      </label>

      <div class="set-row">
        <div style="flex:1">
          <span>Duplicate Filter Window</span>
          <div style="font-size:12px;color:var(--dim)">Collapse identical alerts arriving within N seconds</div>
        </div>
        <input type="number" id="set-dedup" min="0" max="120" value="${s.smartRules?.deduplicateSeconds ?? 10}" style="width:64px;background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 8px;border-radius:8px;" />
      </div>

      <div class="set-row">
        <div style="flex:1">
          <span>Rate Limit</span>
          <div style="font-size:12px;color:var(--dim)">Max toast alerts per minute (urgent exempt)</div>
        </div>
        <input type="number" id="set-ratelimit" min="1" max="120" value="${s.smartRules?.rateLimitMaxPerMin ?? 20}" style="width:64px;background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 8px;border-radius:8px;" />
      </div>

      <div class="set-row">
        <div style="flex:1">
          <span>Notification Backlog Cap</span>
          <div style="font-size:12px;color:var(--dim)">Pause pushes and toasts once this many notifications are unread — resumes when you read something (urgent exempt, 0 = off)</div>
        </div>
        <input type="number" id="set-backlog" min="0" max="100" value="${s.smartRules?.pushBacklogCap ?? 5}" style="width:64px;background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 8px;border-radius:8px;" />
      </div>
    </div>

    <!-- CATEGORIES SUBTAB -->
    <div class="set-subtab-pane" id="pane-categories" hidden>
      <p style="font-size:12px;color:var(--dim);margin:0 0 10px;">Customize alert levels per event type:</p>

      ${renderCategoryRow('mention', 'Mentions (@user, @everyone)', s.categories?.mention)}
      ${renderCategoryRow('message', 'Channel messages (when level = All)', s.categories?.message)}
      ${renderCategoryRow('dm', 'Direct Messages', s.categories?.dm)}
      ${renderCategoryRow('reply', 'Replies to your messages', s.categories?.reply)}
      ${renderCategoryRow('reaction', 'Reactions to your messages', s.categories?.reaction)}
      ${renderCategoryRow('friend_request', 'Friend Requests', s.categories?.friend_request)}
      ${renderCategoryRow('vc_call', 'Voice Calls & Invitations', s.categories?.vc_call)}
      ${renderCategoryRow('vc_activity', 'Voice Chat Member Activity', s.categories?.vc_activity)}
      ${renderCategoryRow('announcement', 'Server Announcements', s.categories?.announcement)}
      ${renderCategoryRow('system', 'System & Security Alerts', s.categories?.system)}
    </div>

    <!-- CHANNEL LEVELS SUBTAB -->
    <div class="set-subtab-pane" id="pane-levels" hidden></div>

    <!-- VOICE & AUDIO SUBTAB -->
    <div class="set-subtab-pane" id="pane-voice" hidden>
      <!-- Hardware Audio Devices: Mic & Output -->
      <div style="background:#0b0e13;border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <b style="font-size:13px;">🎙️ Audio Devices</b>
          <span style="font-size:11px;color:var(--dim);">PC & Mobile</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div>
            <label for="set-vc-input" style="display:block;font-size:11px;font-weight:700;color:var(--dim);margin-bottom:4px;">MICROPHONE (INPUT)</label>
            <select id="set-vc-input" style="width:100%;background:#161b22;border:1px solid var(--border);color:var(--text);border-radius:6px;padding:6px 8px;font-size:12px;"></select>
            <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
              <div style="flex:1;height:6px;background:#21262d;border-radius:3px;overflow:hidden;"><div id="set-vc-mic-fill" style="width:0%;height:100%;background:#23a55a;transition:width 0.08s ease;"></div></div>
              <button id="set-vc-test-mic" type="button" style="background:#21262d;border:1px solid var(--border);color:var(--text);font-size:11px;padding:3px 8px;border-radius:4px;cursor:pointer;">Test Mic</button>
            </div>
          </div>
          <div>
            <label for="set-vc-output" style="display:block;font-size:11px;font-weight:700;color:var(--dim);margin-bottom:4px;">OUTPUT DEVICE (SPEAKERS / HEADPHONES)</label>
            <select id="set-vc-output" style="width:100%;background:#161b22;border:1px solid var(--border);color:var(--text);border-radius:6px;padding:6px 8px;font-size:12px;"></select>
            <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
              <button id="set-vc-test-spk" type="button" style="background:#21262d;border:1px solid var(--border);color:var(--text);font-size:11px;padding:3px 8px;border-radius:4px;cursor:pointer;">🔊 Test Speaker</button>
              <span id="set-vc-output-note" style="font-size:10px;color:var(--dim);font-style:italic;"></span>
            </div>
          </div>
        </div>
      </div>

      <label class="set-row set-toggle">
        <div>
          <b>Floating VC Bubble</b>
          <div style="font-size:12px;color:var(--dim)">Show draggable Discord-style bubble while connected to VC</div>
        </div>
        <input type="checkbox" id="set-vc-bubble" ${s.voiceOverlay?.enabled ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>${/Android|MoonStomperApp|Mobile/i.test(navigator.userAgent) ? 'Global Always-on-Top Overlay' : 'Desktop Always-on-Top PiP'}</span>
          <div style="font-size:12px;color:var(--dim)">${/Android|MoonStomperApp|Mobile/i.test(navigator.userAgent) ? 'Allows voice controls to float over other apps across the whole OS' : 'Allows voice controls to float over other apps (W3C PiP)'}</div>
        </div>
        <input type="checkbox" id="set-vc-pip" ${s.voiceOverlay?.systemPiPEnabled ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Edge Snapping</span>
          <div style="font-size:12px;color:var(--dim)">Magnetically snap bubble to closest screen edge on release</div>
        </div>
        <input type="checkbox" id="set-vc-snap" ${s.voiceOverlay?.edgeSnapping ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Participant Count</span>
          <div style="font-size:12px;color:var(--dim)">Show active call size badge on bubble</div>
        </div>
        <input type="checkbox" id="set-vc-count" ${s.voiceOverlay?.showCount ? 'checked' : ''} />
      </label>

      <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:6px;">
        <div style="display:flex;justify-content:space-between;width:100%">
          <span>Overlay Opacity</span>
          <b id="set-vc-opacity-label">${Math.round((s.voiceOverlay?.opacity ?? 0.95) * 100)}%</b>
        </div>
        <input type="range" id="set-vc-opacity" min="0.4" max="1" step="0.05" value="${s.voiceOverlay?.opacity ?? 0.95}" style="width:100%;cursor:pointer;" />
      </div>

      <div class="set-row">
        <span>Overlay Position</span>
        <button id="set-vc-reset-pos" style="background:#21262d;border:1px solid var(--border);color:var(--text);padding:6px 14px;border-radius:8px;font-size:12px;cursor:pointer;">
          Reset to Corner
        </button>
      </div>
    </div>

    <!-- APPEARANCE & PREVIEW SUBTAB -->
    <div class="set-subtab-pane" id="pane-appearance" hidden>
      <label class="set-row set-toggle">
        <div>
          <b>Privacy Mode (Hide Previews)</b>
          <div style="font-size:12px;color:var(--dim)">Hides sensitive message content from notification popups</div>
        </div>
        <input type="checkbox" id="set-preview" ${s.previewEnabled ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Compact Card Layout</span>
          <div style="font-size:12px;color:var(--dim)">Slimmer cards for minimal screen coverage</div>
        </div>
        <input type="checkbox" id="set-compact" ${s.appearance?.compact ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Show Avatars</span>
          <div style="font-size:12px;color:var(--dim)">Render sender avatar or initial</div>
        </div>
        <input type="checkbox" id="set-show-avatar" ${s.appearance?.showAvatar !== false ? 'checked' : ''} />
      </label>

      <label class="set-row set-toggle">
        <div>
          <span>Show Timestamps</span>
          <div style="font-size:12px;color:var(--dim)">Show sent time on toast cards</div>
        </div>
        <input type="checkbox" id="set-show-time" ${s.appearance?.showTimestamp !== false ? 'checked' : ''} />
      </label>

      <div style="margin-top:16px;padding:12px;background:#0b0e13;border:1px solid var(--border);border-radius:10px;text-align:center;">
        <span style="display:block;font-size:12px;color:var(--dim);margin-bottom:8px;">Preview your appearance & sound right now:</span>
        <button id="set-test-toast" class="primary" style="padding:8px 18px;font-weight:700;font-size:13px;border-radius:8px;cursor:pointer;">
          Send Test Notification 🚀
        </button>
        <div id="set-push-diag" style="margin-top:10px;font-size:11px;color:var(--dim);text-align:left;line-height:1.6;font-family:ui-monospace,monospace;">
          Push diagnostics loading…
        </div>
      </div>
    </div>

    <!-- Reset Settings Button at bottom -->
    <div style="margin-top:16px;display:flex;justify-content:space-between;align-items:center;">
      <button id="set-reset-all" style="background:transparent;border:0;color:#f85149;font-size:12px;cursor:pointer;text-decoration:underline;">
        Reset to defaults
      </button>
      <span id="set-save-status" style="font-size:12px;color:#23a55a;" hidden>Saved</span>
    </div>
  `;

  wireSettingsEvents(container);
  renderLevelsPane(container);
}



async function renderLevelsPane(container) {
  const pane = container.querySelector('#pane-levels');
  if (!pane) return;
  pane.innerHTML = '<p style="font-size:12px;color:var(--dim);">Loading levels…</p>';
  const data = await fetchChannelLevels();
  const levels = data.levels || [];
  const glob = levels.find((l) => l.guildId === '*' && l.channelId === '*');
  const overrides = levels.filter((l) => !(l.guildId === '*' && l.channelId === '*'));

  const label = (l) => {
    if (l.guildId === '*') return 'Everywhere (global)';
    if (l.channelId === '*') return `Server ${l.guildId}`;
    return `#${l.channelId} in ${l.guildId}`;
  };

  pane.innerHTML = `
    <div class="set-row">
      <div style="flex:1">
        <b>Default everywhere</b>
        <div style="font-size:12px;color:var(--dim)">Used by servers/channels without a specific override</div>
      </div>
      <select id="lvl-default" style="background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 10px;border-radius:8px;">
        <option value="all" ${!glob || glob.level === 'all' ? 'selected' : ''}>All messages</option>
        <option value="mentions" ${glob?.level === 'mentions' ? 'selected' : ''}>Only @mentions</option>
        <option value="none" ${glob?.level === 'none' ? 'selected' : ''}>Nothing</option>
      </select>
    </div>

    <p style="font-size:12px;color:var(--dim);margin:14px 0 4px;">
      Overrides — set per channel with the 🔔 button in a channel header:
    </p>
    <div id="lvl-override-list">
      ${overrides.length ? overrides.map((l, i) => `
        <div class="set-row" style="padding:6px 0;">
          <div style="flex:1;font-size:13px;">
            ${label(l)}
            <div style="font-size:11px;color:var(--dim)">→ ${CHANNEL_LEVEL_LABELS[l.level] || l.level}</div>
          </div>
          <button class="lvl-clear" data-i="${i}" style="background:#21262d;border:1px solid var(--border);color:var(--text);border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;">Use default</button>
        </div>`).join('') : '<div style="font-size:12px;color:var(--dim);padding:6px 0;">No overrides yet.</div>'}
    </div>
    <div id="lvl-status" style="font-size:12px;color:#23a55a;height:16px;" hidden></div>
  `;

  const status = pane.querySelector('#lvl-status');
  const flash = (msg, ok = true) => {
    if (!status) return;
    status.hidden = false;
    status.style.color = ok ? '#23a55a' : '#f85149';
    status.textContent = msg;
    setTimeout(() => { status.hidden = true; }, 2500);
  };

  pane.querySelector('#lvl-default')?.addEventListener('change', async (e) => {
    const res = await setChannelNotifyLevel({ guildId: '*', channelId: '*', level: e.target.value });
    flash(res.ok ? 'Saved ✓' : 'Save failed', res.ok);
  });

  pane.querySelectorAll('.lvl-clear').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const l = overrides[Number(btn.dataset.i)];
      if (!l) return;
      const res = await setChannelNotifyLevel({ guildId: l.guildId, channelId: l.channelId, level: 'default' });
      if (res.ok) renderLevelsPane(container);
      else flash('Clear failed', false);
    });
  });
}

function renderCategoryRow(key, label, catCfg = {}) {
  const enabled = catCfg.enabled !== false;
  return `
    <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:6px;padding:8px 0;">
      <div style="display:flex;justify-content:space-between;width:100%;align-items:center;">
        <b style="font-size:13px;">${label}</b>
        <input type="checkbox" class="cat-enabled-toggle" data-cat="${key}" ${enabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--acc);cursor:pointer;" />
      </div>
      <div style="display:flex;gap:12px;font-size:12px;color:var(--dim);flex-wrap:wrap;">
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
          <input type="checkbox" class="cat-sound-toggle" data-cat="${key}" ${catCfg.sound !== false ? 'checked' : ''} /> Sound
        </label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
          <input type="checkbox" class="cat-native-toggle" data-cat="${key}" ${catCfg.native !== false ? 'checked' : ''} /> Native OS
        </label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
          <input type="checkbox" class="cat-inapp-toggle" data-cat="${key}" ${catCfg.inApp !== false ? 'checked' : ''} /> In-App
        </label>
      </div>
    </div>
  `;
}

function wireSettingsEvents(container) {

  container.querySelectorAll('.set-subtab').forEach((tab) => {
    tab.addEventListener('click', () => {
      container.querySelectorAll('.set-subtab').forEach((t) => {
        t.classList.remove('active');
        t.style.color = 'var(--dim)';
      });
      tab.classList.add('active');
      tab.style.color = 'var(--text)';

      container.querySelectorAll('.set-subtab-pane').forEach((p) => { p.hidden = true; });
      const targetPane = container.querySelector(`#pane-${tab.dataset.subtab}`);
      if (targetPane) targetPane.hidden = false;
      if (tab.dataset.subtab === 'voice') {
        if (window.__moonstomperVoice) {
          window.__moonstomperVoice.refreshAudioDevices();
        } else {
          import('./voice.js?v=45').then((v) => { v.initVoice(); v.refreshAudioDevices(); });
        }
      }
    });
  });


  const save = async (delta) => {
    await updateSettings(delta);
    const st = container.querySelector('#set-save-status');
    if (st) {
      st.hidden = false;
      st.textContent = 'Saved ✓';
      setTimeout(() => { st.hidden = true; }, 1500);
    }
  };


  container.querySelector('#set-master')?.addEventListener('change', (e) => {
    save({ masterEnabled: e.target.checked });
  });

  container.querySelector('#set-inapp')?.addEventListener('change', (e) => {
    save({ inAppEnabled: e.target.checked });
  });

  container.querySelector('#set-mobile-push')?.addEventListener('change', (e) => {
    save({ mobilePushEnabled: e.target.checked });
  });

  container.querySelector('#set-desktop-native')?.addEventListener('change', (e) => {
    save({ desktopNativeEnabled: e.target.checked });
  });

  container.querySelector('#set-badge')?.addEventListener('change', (e) => {
    save({ badgeEnabled: e.target.checked });
  });

  container.querySelector('#set-history')?.addEventListener('change', (e) => {
    save({ historyEnabled: e.target.checked });
  });

  container.querySelector('#set-auto-dismiss')?.addEventListener('change', (e) => {
    save({ autoDismiss: e.target.checked });
  });

  container.querySelector('#set-max-vis')?.addEventListener('change', (e) => {
    const v = Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 5));
    save({ maxVisible: v });
  });


  container.querySelector('#set-dnd')?.addEventListener('change', (e) => {
    save({ smartRules: { dnd: e.target.checked } });
  });

  container.querySelector('#set-quiet')?.addEventListener('change', (e) => {
    const cur = getSettings().smartRules?.quietHours || {};
    save({ smartRules: { quietHours: { enabled: e.target.checked, start: cur.start || '22:00', end: cur.end || '08:00' } } });
  });

  container.querySelector('#set-quiet-start')?.addEventListener('change', (e) => {
    const cur = getSettings().smartRules?.quietHours || {};
    save({ smartRules: { quietHours: { enabled: !!cur.enabled, start: e.target.value, end: cur.end || '08:00' } } });
  });

  container.querySelector('#set-quiet-end')?.addEventListener('change', (e) => {
    const cur = getSettings().smartRules?.quietHours || {};
    save({ smartRules: { quietHours: { enabled: !!cur.enabled, start: cur.start || '22:00', end: e.target.value } } });
  });

  container.querySelector('#set-suppress-active')?.addEventListener('change', (e) => {
    save({ smartRules: { suppressWhenDiscordActive: e.target.checked } });
  });

  container.querySelector('#set-dedup')?.addEventListener('change', (e) => {
    save({ smartRules: { deduplicateSeconds: Math.max(0, parseInt(e.target.value, 10) || 0) } });
  });

  container.querySelector('#set-ratelimit')?.addEventListener('change', (e) => {
    save({ smartRules: { rateLimitMaxPerMin: Math.max(1, parseInt(e.target.value, 10) || 20) } });
  });

  container.querySelector('#set-backlog')?.addEventListener('change', (e) => {
    const v = parseInt(e.target.value, 10);
    save({ smartRules: { pushBacklogCap: Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 5 } });
  });

  container.querySelector('#set-sound')?.addEventListener('change', (e) => {
    save({ soundEnabled: e.target.checked });
  });

  container.querySelector('#set-vol')?.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    container.querySelector('#set-vol-label').textContent = `${Math.round(val * 100)}%`;
  });
  container.querySelector('#set-vol')?.addEventListener('change', (e) => {
    const val = parseFloat(e.target.value);
    save({ soundVolume: val });
  });

  container.querySelector('#set-test-audio')?.addEventListener('click', () => {
    playNotificationSound('mention');
  });

  container.querySelector('#set-dur')?.addEventListener('input', (e) => {
    container.querySelector('#set-dur-label').textContent = `${e.target.value}s`;
  });
  container.querySelector('#set-dur')?.addEventListener('change', (e) => {
    save({ durationSeconds: parseInt(e.target.value, 10) });
  });

  container.querySelector('#set-position')?.addEventListener('change', (e) => {
    save({ position: e.target.value });
  });

  container.querySelector('#set-mute-active')?.addEventListener('change', (e) => {
    save({ smartRules: { muteActiveChannel: e.target.checked } });
  });


  container.querySelector('#set-req-perm')?.addEventListener('click', async () => {
    const p = await requestNativePermission();
    renderNotificationSettingsTab(container);
  });


  container.querySelector('#set-vc-input')?.addEventListener('change', (e) => {
    window.__moonstomperVoice?.setAudioInputDevice(e.target.value);
  });
  container.querySelector('#set-vc-output')?.addEventListener('change', (e) => {
    window.__moonstomperVoice?.setAudioOutputDevice(e.target.value);
  });
  container.querySelector('#set-vc-test-mic')?.addEventListener('click', () => {
    const fill = container.querySelector('#set-vc-mic-fill');
    const btn = container.querySelector('#set-vc-test-mic');
    window.__moonstomperVoice?.toggleMicTest(fill, btn);
  });
  container.querySelector('#set-vc-test-spk')?.addEventListener('click', () => {
    window.__moonstomperVoice?.testSpeaker();
  });


  container.querySelector('#set-vc-bubble')?.addEventListener('change', (e) => {
    save({ voiceOverlay: { enabled: e.target.checked } });
    if (e.target.checked && typeof window !== 'undefined' && window.MoonStomperOverlay) {
      if (!window.MoonStomperOverlay.hasOverlayPermission?.()) {
        window.MoonStomperOverlay.requestOverlayPermission?.();
      }
    }
  });

  container.querySelector('#set-vc-pip')?.addEventListener('change', (e) => {
    save({ voiceOverlay: { systemPiPEnabled: e.target.checked } });
    if (e.target.checked && typeof window !== 'undefined' && window.MoonStomperOverlay) {
      if (!window.MoonStomperOverlay.hasOverlayPermission?.()) {
        window.MoonStomperOverlay.requestOverlayPermission?.();
      }
    }
  });

  container.querySelector('#set-vc-snap')?.addEventListener('change', (e) => {
    save({ voiceOverlay: { edgeSnapping: e.target.checked } });
  });

  container.querySelector('#set-vc-count')?.addEventListener('change', (e) => {
    save({ voiceOverlay: { showCount: e.target.checked } });
  });

  container.querySelector('#set-vc-opacity')?.addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    container.querySelector('#set-vc-opacity-label').textContent = `${Math.round(v * 100)}%`;
  });
  container.querySelector('#set-vc-opacity')?.addEventListener('change', (e) => {
    save({ voiceOverlay: { opacity: parseFloat(e.target.value) } });
  });

  container.querySelector('#set-vc-reset-pos')?.addEventListener('click', () => {
    resetOverlayPosition();
    const st = container.querySelector('#set-save-status');
    if (st) {
      st.hidden = false;
      st.textContent = 'Position reset';
      setTimeout(() => { st.hidden = true; }, 1500);
    }
  });


  container.querySelector('#set-preview')?.addEventListener('change', (e) => {
    save({ previewEnabled: e.target.checked });
  });

  container.querySelector('#set-compact')?.addEventListener('change', (e) => {
    save({ appearance: { compact: e.target.checked } });
  });

  container.querySelector('#set-show-avatar')?.addEventListener('change', (e) => {
    save({ appearance: { showAvatar: e.target.checked } });
  });

  container.querySelector('#set-show-time')?.addEventListener('change', (e) => {
    save({ appearance: { showTimestamp: e.target.checked } });
  });


  container.querySelector('#set-test-toast')?.addEventListener('click', async () => {
    notify({
      category: 'mention',
      title: 'Preview Notification',
      message: 'Looks great! Notifications and voice overlay are active and configured.',
      sender: { username: 'MoonStomper', avatar: null },
      actions: [
        { id: 'ok', label: 'Awesome!', action: 'dismiss', style: 'primary' }
      ]
    });
    try {
      const res = await fetch(location.origin + '/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ category: 'mention' })
      });
      const el = container.querySelector('#set-push-diag');
      if (el) el.dataset.pushStatus = res.ok ? 'sent' : 'http_' + res.status;
    } catch {
      const el = container.querySelector('#set-push-diag');
      if (el) el.dataset.pushStatus = 'unreachable';
    }
    loadPushDiag(container);
  });

  loadPushDiag(container);


  container.querySelectorAll('.cat-enabled-toggle').forEach((cb) => {
    cb.addEventListener('change', () => {
      const cat = cb.dataset.cat;
      const s = getSettings();
      const curr = s.categories?.[cat] || {};
      save({ categories: { [cat]: { ...curr, enabled: cb.checked } } });
    });
  });

  container.querySelectorAll('.cat-sound-toggle').forEach((cb) => {
    cb.addEventListener('change', () => {
      const cat = cb.dataset.cat;
      const s = getSettings();
      const curr = s.categories?.[cat] || {};
      save({ categories: { [cat]: { ...curr, sound: cb.checked } } });
    });
  });

  container.querySelectorAll('.cat-native-toggle').forEach((cb) => {
    cb.addEventListener('change', () => {
      const cat = cb.dataset.cat;
      const s = getSettings();
      const curr = s.categories?.[cat] || {};
      save({ categories: { [cat]: { ...curr, native: cb.checked } } });
    });
  });

  container.querySelectorAll('.cat-inapp-toggle').forEach((cb) => {
    cb.addEventListener('change', () => {
      const cat = cb.dataset.cat;
      const s = getSettings();
      const curr = s.categories?.[cat] || {};
      save({ categories: { [cat]: { ...curr, inApp: cb.checked } } });
    });
  });


  container.querySelector('#set-reset-all')?.addEventListener('click', async () => {
    if (confirm('Reset all notification and overlay settings to defaults?')) {
      await resetSettings();
      renderNotificationSettingsTab(container);
    }
  });
}



async function loadPushDiag(container) {
  const el = container?.querySelector?.('#set-push-diag');
  if (!el) return;
  const lines = [];

  try {
    const res = await fetch(location.origin + '/api/notifications/diag', { credentials: 'include' });
    if (res.ok) {
      const d = await res.json();
      lines.push(`backend: fcm ${d.fcmConfigured ? 'configured' : 'MISSING CREDS'}, devices ${d.tokenCount}`);
      for (const t of (d.tokens || []).slice(0, 4)) {
        lines.push(`  ${t.platform} ${t.tokenPreview || ''} updated ${t.updatedAt ? new Date(t.updatedAt).toLocaleString() : '-'}`);
      }
    } else {
      lines.push(`backend: diag HTTP ${res.status}`);
    }
  } catch {
    lines.push('backend: unreachable');
  }

  try {
    const raw = window.MoonStomperNative?.getDiagnostics?.();
    if (raw) {
      const n = JSON.parse(raw);
      lines.push(`native: token ${n.tokenPresent ? 'yes' : 'NO'}, perm ${n.postNotificationsPermission ? 'granted' : 'DENIED'}, channel ${n.channel}`);
      lines.push(`native reg: ${n.regPending ? 'pending (no session cookie yet)' : 'registered'}${n.regAt ? ' @ ' + new Date(n.regAt).toLocaleString() : ''}${n.regCode ? ' HTTP ' + n.regCode : ''}`);
      if (n.lastMsgAt) lines.push(`native last FCM msg ${new Date(n.lastMsgAt).toLocaleString()}`);
      if (n.lastTapAt) lines.push(`native last tray tap ${new Date(n.lastTapAt).toLocaleString()}`);
    } else {
      lines.push('native: bridge unavailable (browser/PWA)');
    }
  } catch (e) {
    lines.push('native: diagnostics error ' + (e && e.message));
  }

  if (el.dataset.pushStatus) {
    const map = {
      sent: 'last test push: sent via FCM',
      unreachable: 'last test push: backend unreachable',
    };
    lines.push(map[el.dataset.pushStatus] || ('last test push: ' + el.dataset.pushStatus));
  }
  el.innerHTML = lines.map((l) => String(l)).join('<br>');
}
