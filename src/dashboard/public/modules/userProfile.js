import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeBackdrop, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons } from '../core.js';
import { escHtml } from '../app.js';
import { delegate } from '../js/delegated.js';
import { validateIgn, prefillIgn, IGN_MAX_LENGTH } from '../js/ign.js';

const AVATAR_FALLBACK = 'https://cdn.discordapp.com/embed/avatars/0.png';



delegate('error', {
  'user.profile.avatar-fallback': (element) => { element.src = AVATAR_FALLBACK; },
});











const IGN_GATE_HINT = `${IGN_MAX_LENGTH} characters max. You can change it later in My Profile.`;

function setIgnGateError(message) {
  const hint = ignGateNode('ign-gate-hint');
  if (!hint) return;
  hint.textContent = message;
  hint.classList.add('is-error');
}

function resetIgnGateError() {
  const hint = ignGateNode('ign-gate-hint');
  if (!hint) return;
  hint.textContent = IGN_GATE_HINT;
  hint.classList.remove('is-error');
}






function ignGateNode(id, modal) {
  const root = modal || document.querySelector('.modal-backdrop:not(.closing) .modal');
  return root ? root.querySelector('#' + id) : null;
}

async function saveIgn(ign, successMessage) {
  try {
    const res = await api('/api/user/profile/update', {
      method: 'POST',
      body: JSON.stringify({ game_username: ign }),
    });
    if (res && res.success) {
      if (State.user) State.user.game_username = ign;
      toast(successMessage, 'success');
      renderUserProfile();
      return true;
    }
    const message = (res && res.error) || 'Could not save your in-game name. Try again.';
    toast(message, 'error');
    setIgnGateError(message);
    return false;
  } catch (e) {
    toast('Error setting IGN', 'error');
    setIgnGateError('Network error. Check your connection and try again.');
    return false;
  }
}

function renderIgnGateCard() {
  const container = $('page-content');
  if (!container) return;
  container.innerHTML = `
    <div class="card ign-gate-card">
      <div class="ign-gate-card-icon" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>
      <h2 class="ign-gate-card-title">Set up your nameplate</h2>
      <p class="ign-gate-card-text">
        Your nameplate stays hidden until you set an in-game name. Nothing else is blocked -
        you can set it now or come back to this page later.
      </p>
      <button type="button" id="open-ign-gate-btn" class="btn btn-primary">Set your in-game name</button>
    </div>
  `;
  const btn = $('open-ign-gate-btn');
  if (btn) btn.addEventListener('click', openIgnGate);
}

function openIgnGate() {
  const username = prefillIgn(State.user && State.user.username);
  showModal(
    'Set your in-game name',
    `
      <p class="ign-gate-intro">Your in-game name is shown on your nameplate. It is required before the nameplate can be displayed.</p>
      <label class="form-label" for="custom-ign-input">In-game name</label>
      <input type="text" id="custom-ign-input" name="game_username" class="form-control"
             maxlength="${IGN_MAX_LENGTH}" autocomplete="nickname" placeholder="Your in-game name"
             aria-describedby="ign-gate-hint" />
      <p class="ign-gate-hint" id="ign-gate-hint">${IGN_GATE_HINT}</p>
      <button type="button" id="btn-use-discord-name" class="btn btn-secondary ign-gate-prefill">
        Use @${escHtml(username)} in the field
      </button>
    `,
    async () => {
      const input = ignGateNode('custom-ign-input');
      const result = validateIgn(input ? input.value : '');
      if (!result.ok) {
        setIgnGateError(result.error);
        if (input) input.focus();
        return false;
      }
      return saveIgn(result.value, 'IGN set successfully!');
    },
    () => { renderIgnGateCard(); },
    'Save IGN',
    'Not now'
  );

  const sheet = document.querySelector('.modal-backdrop:not(.closing) .modal');
  if (!sheet) return;
  const input = ignGateNode('custom-ign-input', sheet);
  const prefill = ignGateNode('btn-use-discord-name', sheet);
  const confirmBtn = ignGateNode('modal-confirm-btn', sheet);

  if (prefill && input) {
    prefill.addEventListener('click', () => {
      input.value = username;
      resetIgnGateError();
      input.focus();
      if (input.setSelectionRange) input.setSelectionRange(input.value.length, input.value.length);
    });
  }
  if (input) {
    input.addEventListener('input', resetIgnGateError);

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (confirmBtn) confirmBtn.click();
      }
    });
    requestAnimationFrame(() => { input.focus(); });
  }
}

async function renderUserProfile() {
  setLoading();
  const data = await api('/api/user/profile');
  if (!data) return;

  const meta = await api('/api/bot/metadata');
  const wList = ['None', ...(meta?.weapons || [])];
  const iList = ['None', ...(meta?.inner_ways || [])];
  window.NameplateUsers = meta?.users || [];

  const renderOpts = (list, selected) => list.map(o => `<option value="${escHtml(o)}" ${o === selected ? 'selected' : ''}>${escHtml(o)}</option>`).join('');
  const tiers = ['T0','T1','T2','T3','T4','T5','T6'];

  const u = State.user;
  const prof = data.profile || {};
  const vac = prof.vacation || {};
  const leave = prof.leave_status || {};


  if (!prof.game_username || prof.game_username.trim() === '') {
    if (State.user.isTestUser) {
      $('page-content').innerHTML = `
        <div class="card demo-card">
          <div class="demo-card-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>
          <h2>Demo Mode</h2>
          <p class="demo-card-desc">
            You are viewing the dashboard in demo mode.<br>
            Sign in with Discord to set up your profile.
          </p>
          <div class="demo-card-actions">
            <a href="/auth/login" class="btn btn-primary">Login with Discord</a>
            <a href="/auth/logout" class="btn btn-secondary">Exit Demo</a>
          </div>
        </div>
      `;
    } else {
      openIgnGate();
    }

    return;
  }


  // Guild tag + membership requests share the rewards membership source.
  // Only guilds the user already joined in Discord can be requested here.
  const guildData = await api('/api/guild-rewards/my-guilds').catch(() => null);
  const myGuilds = Array.isArray(guildData?.guilds) ? guildData.guilds : [];
  const approvedGuilds = myGuilds.filter((g) => g?.approved);
  const mainGuild = approvedGuilds.find((g) => String(g.id) === String(guildData?.resolvedMainGuildId))
    || approvedGuilds[0]
    || null;
  const joinableGuilds = myGuilds.filter((g) => g?.joined && !g?.approved);
  const guildStatusText = (status) => status === 'pending'
    ? 'Waiting for a server admin to review your request.'
    : status === 'rejected'
      ? 'Your last request was declined. You can ask again.'
      : 'Ask the server admin to accept you for guild rewards.';

  const idsToResolve = [...(prof.partners || []), ...(prof.disciples || [])];
  await resolveUserNames(idsToResolve);


  let highestTier = 0;
  if (prof.inner_ways) {
    for (const slotKey of ['slot_1', 'slot_2', 'slot_3', 'slot_4']) {
      const slot = prof.inner_ways[slotKey];
      if (slot && slot.tier) {
        const match = slot.tier.match(/(\d+)/);
        if (match) {
          const val = parseInt(match[1]);
          if (val > highestTier) highestTier = val;
        }
      }
    }
  }

  const realms = [
    'Mortal Wanderer',
    'Qi Condensation',
    'Foundation Establishment',
    'Core Formation',
    'Nascent Soul',
    'Soul Transformation',
    'Ascended Immortal'
  ];
  const realmName = realms[Math.min(highestTier, 6)];

  const guildRowsHtml = joinableGuilds.map((g) => {
    const status = g.membershipStatus || 'none';
    const label = status === 'pending' ? 'Waiting' : status === 'rejected' ? 'Ask again' : 'Request to join';
    return `<div class="profile-guild-row" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:.65rem 0;border-top:1px solid var(--border);">
      <div><b>${escHtml(g.name || g.id)}</b><div class="text-muted" style="font-size:.8rem">${guildStatusText(status)}</div></div>
      <button type="button" class="btn btn-sm ${status === 'pending' ? 'btn-secondary' : 'btn-primary'}" data-profile-guild-request="${escHtml(g.id)}"${status === 'pending' ? ' disabled' : ''}>${label}</button>
    </div>`;
  }).join('');

  const mainGuildOptions = approvedGuilds.map((g) => (
    `<option value="${escHtml(g.id)}"${mainGuild && String(g.id) === String(mainGuild.id) ? ' selected' : ''}>${escHtml(g.name || g.id)}</option>`
  )).join('');

  const guildSectionHtml = `
    <div class="wuxia-section mt-2" id="profile-guild-section">
      <div class="wuxia-section-title"><i data-lucide="shield" ></i> Guild</div>
      ${mainGuild ? `
        <div class="wuxia-leave-box" style="margin-bottom:.75rem">
          <div><i data-lucide="shield-check" ></i> <strong>${escHtml(mainGuild.name || 'Guild')}</strong> <span class="wuxia-badge guild">Member</span></div>
          <div class="text-muted" style="font-size:.8rem">This guild tag is shown on your profile.</div>
        </div>
      ` : `
        <p class="text-muted" style="font-size:.85rem;margin:.25rem 0 .75rem">You are not an accepted guild member yet.</p>
      `}
      ${approvedGuilds.length > 1 ? `
        <div class="wuxia-form-group" style="max-width:360px;margin-bottom:.75rem">
          <label for="profile-main-guild"><i data-lucide="star" ></i> Main guild tag</label>
          <select id="profile-main-guild" class="form-control">${mainGuildOptions}</select>
        </div>
      ` : ''}
      ${guildRowsHtml || (mainGuild ? '' : `
        <p class="text-muted" style="font-size:.8rem;margin:0">Join a MoonStomper Discord server first, then request guild membership here or from Guild Rewards.</p>
        <button type="button" class="btn btn-secondary btn-sm" id="profile-discover-servers" style="margin-top:.5rem">Discover servers</button>
      `)}
    </div>
  `;

  $('page-content').innerHTML = `
    <!-- Wuxia Nameplate Card Frame -->
    <div class="wuxia-card tier-glow-${highestTier}">
      <div class="wuxia-card-inner">
        <!-- Card Corner Ornaments -->
        <div class="ornament top-left"></div>
        <div class="ornament top-right"></div>
        <div class="ornament bottom-left"></div>
        <div class="ornament bottom-right"></div>

        <!-- Nameplate Header -->
        <div class="wuxia-header">
          <div class="wuxia-profile-meta">
            <img src="${escHtml(u.avatar)}" class="wuxia-avatar tier-border-${highestTier}" alt="Avatar" data-error="user.profile.avatar-fallback" />
            <div>
              <div class="wuxia-player-title">WANDERER REGISTER</div>
              <div class="wuxia-username">@${escHtml(u.username)}</div>
              <div class="wuxia-ign-row">
                <span class="wuxia-ign">${escHtml(prof.game_username) || 'Unregistered IGN'}</span>
                <button id="open-edit-profile-btn" class="wuxia-edit-icon" title="Edit IGN and Bio"><i data-lucide="edit-2" ></i></button>
              </div>
              <div class="wuxia-uid-row">In-Game UID: ${prof.game_uid ? escHtml(prof.game_uid) : 'Not set'}</div>
              ${mainGuild ? `<div class="wuxia-guild-tag" title="Main guild"><i data-lucide="shield" ></i><span>${escHtml(mainGuild.name || 'Guild')}</span></div>` : ''}
            </div>
          </div>
          <div class="wuxia-sect-meta">
            <div class="wuxia-sect-title">${prof.sect && prof.sect !== 'None' ? escHtml(prof.sect) : 'Sectless Wanderer'}</div>
            <div class="wuxia-realm-badge tier-bg-${highestTier}">${realmName} (Tier ${highestTier})</div>
            <div class="wuxia-status-badges">
              ${vac.on_vacation ? '<span class="wuxia-badge vacation">Leave</span>' : ''}
              ${leave.on_leave ? '<span class="wuxia-badge leave">Leave</span>' : ''}
            </div>
          </div>
        </div>

        <hr class="wuxia-divider" />

        <!-- Card Body -->
        <div class="wuxia-grid-2">
          <!-- Biography / Quote -->
          <div class="wuxia-section">
            <div class="wuxia-section-title"><i data-lucide="book-open" ></i> Biography & Creed</div>
            <div class="wuxia-bio-box">
              <span class="quote-mark open">“</span>
              <p class="wuxia-bio-text">${escHtml(prof.bio) || 'This wanderer has not written a creed yet.'}</p>
              <span class="quote-mark close">”</span>
            </div>
          </div>

          <!-- Loadout / Weapons -->
          <div class="wuxia-section">
            <div class="wuxia-section-title"><i data-lucide="swords" ></i> Equipped Martial Loadout</div>
            <div class="wuxia-loadout-box">
              <div class="wuxia-weapon">
                <span class="weapon-icon"><i data-lucide="sword" ></i></span>
                <div>
                  <div class="weapon-label">Primary weapon</div>
                  <div class="weapon-name">${escHtml(prof.loadout?.primary) || 'Fists / Bare-handed'}</div>
                </div>
              </div>
              <div class="wuxia-weapon">
                <span class="weapon-icon"><i data-lucide="shield" ></i></span>
                <div>
                  <div class="weapon-label">Secondary weapon</div>
                  <div class="weapon-name">${escHtml(prof.loadout?.secondary) || 'None'}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Slotted Inner Ways -->
        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="sparkles" ></i> Active Inner Ways (Internal Arts)</div>
          <div class="wuxia-slots-grid">
            ${['slot_1', 'slot_2', 'slot_3', 'slot_4'].map((slotKey, i) => {
              const slot = prof.inner_ways ? prof.inner_ways[slotKey] : null;
              const slotName = ['① Primary Art', '② Secondary Art', '③ Auxiliary Art', '④ Cultivation Art'][i];
              if (slot && slot.name && slot.name !== 'None') {
                return `
                  <div class="wuxia-slot-card active">
                    <div class="slot-number">${slotName}</div>
                    <div class="slot-art-name">${escHtml(slot.name)}</div>
                    <div class="slot-art-tier">${escHtml(slot.tier || 'T0')}</div>
                  </div>
                `;
              } else {
                return `
                  <div class="wuxia-slot-card empty">
                    <div class="slot-number">${slotName}</div>
                    <div class="slot-art-name">Empty Slot</div>
                    <div class="slot-art-tier">—</div>
                  </div>
                `;
              }
            }).join('')}
          </div>
        </div>

        <!-- Relationships -->
        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="users" ></i> Sect Affiliations & Ties</div>
          <div class="wuxia-grid-2">
            <div class="relationship-box">
              <div class="rel-title">Daoist Partners (${(prof.partners || []).length})</div>
              <div class="rel-list">
                ${(prof.partners || []).length === 0 ? '<span class="rel-empty">No partners bound</span>' :
                  prof.partners.map(id => `<span class="rel-tag partner"><span class="font-mono">${escHtml(UserNamesCache[id] || id)}</span></span>`).join('')}
              </div>
            </div>
            <div class="relationship-box">
              <div class="rel-title">Disciples (${(prof.disciples || []).length})</div>
              <div class="rel-list">
                ${(prof.disciples || []).length === 0 ? '<span class="rel-empty">No disciples registered</span>' :
                  prof.disciples.map(id => `<span class="rel-tag disciple"><span class="font-mono">${escHtml(UserNamesCache[id] || id)}</span></span>`).join('')}
              </div>
            </div>
          </div>
        </div>

        ${vac.on_vacation || leave.on_leave ? `
          <div class="wuxia-section mt-2">
            <div class="wuxia-section-title"><i data-lucide="calendar" ></i> Leave details</div>
            <div class="wuxia-leave-box">
              ${vac.on_vacation ? `
                <div><i data-lucide="palmtree" ></i> <strong>Leave period</strong>: ${escHtml(vac.start_date || '—')} to ${escHtml(vac.end_date || '—')}</div>
                <div><i data-lucide="file-text" ></i> <strong>Reason</strong>: <em>${vac.is_private ? '<i data-lucide="lock" ></i> Private' : escHtml(vac.reason || 'None')}</em></div>
              ` : `
                <div><i data-lucide="clipboard" ></i> <strong>Leave Return Date</strong>: ${escHtml(leave.return_date || '—')}</div>
                <div><i data-lucide="file-text" ></i> <strong>Reason</strong>: <em>${escHtml(leave.reason || 'None')}</em></div>
              `}
            </div>
          </div>
        ` : ''}

      </div>
    </div>

        ${guildSectionHtml}

        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="palmtree" ></i> Leave management</div>
          ${vac.on_vacation ? `
            <div class="wuxia-leave-box" style="margin-bottom:.75rem">
              <div><i data-lucide="calendar" ></i> <strong>Currently on leave</strong></div>
              <div style="margin-top:.35rem">Ends: ${escHtml(vac.end_date || '—')} — ${escHtml(vac.duration_raw || '')}</div>
              <div style="margin-top:.25rem;font-size:.8rem;color:var(--text-muted)">${vac.is_private ? '<i data-lucide="lock" ></i> Reason: Private' : ('Reason: ' + escHtml(vac.reason || 'None'))}</div>
            </div>
            <div style="display: flex; gap: 10px; flex-wrap: wrap;">
              <button id="end-vacation-btn" class="wuxia-btn primary" style="max-width:230px"><i data-lucide="log-in" ></i> End leave and return</button>
              <button id="extend-vacation-btn" class="wuxia-btn secondary" style="max-width:230px"><i data-lucide="clock" ></i> Extend leave</button>
            </div>
          ` : leave.on_leave ? `
            <div class="wuxia-leave-box" style="margin-bottom:.75rem">
              <div><i data-lucide="clipboard" ></i> <strong>Currently on Leave</strong></div>
              <div style="margin-top:.35rem">Return: ${escHtml(leave.return_date || '—')}</div>
              <div style="margin-top:.25rem;font-size:.8rem;color:var(--text-muted)">Reason: ${escHtml(leave.reason || 'None')}</div>
            </div>
          ` : `
            <form id="vacation-form" class="mt-1" style="max-width:460px">
              <div class="wuxia-form-group">
                <label for="vac-duration"><i data-lucide="calendar" ></i> Duration</label>
                <select id="vac-duration" class="form-control" required>
                  <option value="">Select duration...</option>
                  <option value="1 day">1 Day</option>
                  <option value="2 days">2 Days</option>
                  <option value="3 days">3 Days</option>
                  <option value="4 days">4 Days</option>
                  <option value="5 days">5 Days</option>
                  <option value="6 days">6 Days</option>
                  <option value="1 week">1 Week</option>
                  <option value="10 days">10 Days</option>
                  <option value="2 weeks">2 Weeks</option>
                  <option value="3 weeks">3 Weeks</option>
                  <option value="4 weeks">4 Weeks</option>
                </select>
              </div>
              <div class="wuxia-form-group">
                <label for="vac-reason"><i data-lucide="file-text" ></i> Reason</label>
                <input type="text" id="vac-reason" class="form-control" placeholder="Why are you going on leave?" />
              </div>
              <div class="wuxia-form-group" style="display:flex;align-items:center;gap:.5rem">
                <input type="checkbox" id="vac-private" />
                <label for="vac-private" style="cursor:pointer;margin:0"><i data-lucide="lock" ></i> Keep reason private</label>
              </div>
              <button type="submit" class="wuxia-btn primary mt-1" style="max-width:180px">Record leave</button>
            </form>
          `}
        </div>

        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="key-round"></i> Quick Password Login</div>
          <p class="text-xs text-muted mb-2" id="account-pw-status">Checking login credentials...</p>
          <form id="account-pw-form" class="wuxia-vacation-form">
            <div>
              <label class="form-label" for="account-pw-secret">New Password (min 8 chars)</label>
              <input id="account-pw-secret" type="password" class="form-input" placeholder="Add or update password" autocomplete="new-password" minlength="8" required />
            </div>
            <div id="account-pw-otp-wrap" class="mt-2 hidden">
              <label class="form-label" for="account-pw-otp">6-Digit Discord DM Code</label>
              <div class="flex-row" style="gap: 8px; align-items: center;">
                <input id="account-pw-otp" type="text" inputmode="numeric" maxlength="6" class="form-input" placeholder="123456" autocomplete="one-time-code" />
                <button type="button" id="account-pw-verify-btn" class="btn btn-primary btn-sm">Verify &amp; Save</button>
                <button type="button" id="account-pw-cancel-btn" class="btn btn-secondary btn-sm">Cancel</button>
              </div>
              <p class="text-xs text-muted mt-1" id="account-pw-otp-hint">Enter the 6-digit OTP sent to your Discord DMs.</p>
            </div>
            <div class="mt-2 flex-row" style="gap: 8px; align-items: center;">
              <button type="submit" id="account-pw-save-btn" class="btn btn-primary btn-sm">Send Discord OTP</button>
              <span class="text-xs text-muted">Requires Discord DM OTP when creating or resetting a password.</span>
            </div>
          </form>
        </div>

  `;
  initIcons();

  document.querySelectorAll('[data-profile-guild-request]').forEach((button) => {
    button.addEventListener('click', async () => {
      const guildId = button.getAttribute('data-profile-guild-request');
      button.disabled = true;
      const res = await api(`/api/guilds/${encodeURIComponent(guildId)}/activity/membership/request`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res?.membership) {
        toast(res.membership.status === 'pending'
          ? 'Request sent. A server admin needs to accept you.'
          : 'Guild membership updated.', 'success');
        renderUserProfile();
      } else {
        toast(res?.error || 'Could not send the guild request.', 'error');
        button.disabled = false;
      }
    });
  });

  $('profile-main-guild')?.addEventListener('change', async (event) => {
    const guildId = event.target.value;
    const res = await api('/api/guild-rewards/main-guild', {
      method: 'POST',
      body: JSON.stringify({ guildId }),
    });
    if (res?.mainGuildId) {
      toast('Main guild tag saved', 'success');
      renderUserProfile();
    } else {
      toast(res?.error || 'Could not save your main guild.', 'error');
    }
  });

  $('profile-discover-servers')?.addEventListener('click', () => window.navigate?.('guild-select'));

  $('open-edit-profile-btn').addEventListener('click', openEditNameplateModal);

  function openEditNameplateModal() {
    const backdrop = el('div', 'modal-backdrop');
    const modal = el('div', 'modal modal-md');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Edit profile');

    modal.innerHTML = `
      <div class="modal-header">
        <h2 class="modal-title">Edit profile</h2>
        <button id="close-edit-modal-btn" class="modal-close" aria-label="Close">✕</button>
      </div>
      <form id="edit-profile-form">
        <div class="modal-body">
          <div class="wuxia-grid-2">
            <div class="wuxia-form-group">
              <label for="edit-ign"><i data-lucide="gamepad-2" ></i> In-Game Name (IGN)</label>
              <input type="text" id="edit-ign" value="${escHtml(prof.game_username || '')}" placeholder="Enter your in-game name" />
            </div>
            <div class="wuxia-form-group">
              <label for="edit-uid"><i data-lucide="hash" ></i> In-Game UID (10 digits)</label>
              <input type="text" id="edit-uid" value="${escHtml(prof.game_uid || '')}" placeholder="e.g. 1234567890" maxlength="10" inputmode="numeric" />
            </div>
            <div class="wuxia-form-group">
              <label for="edit-bio"><i data-lucide="file-text" ></i> Biography / Creed</label>
              <textarea id="edit-bio" rows="2" placeholder="Write your cultivator creed...">${escHtml(prof.bio || '')}</textarea>
            </div>

            <div class="wuxia-form-group">
              <label for="edit-primary"><i data-lucide="sword" ></i> Primary Weapon</label>
              <select id="edit-primary">${renderOpts(wList, prof.loadout?.primary)}</select>
            </div>
            <div class="wuxia-form-group">
              <label for="edit-secondary"><i data-lucide="shield" ></i> Secondary Weapon</label>
              <select id="edit-secondary">${renderOpts(wList, prof.loadout?.secondary)}</select>
            </div>

            <div class="wuxia-form-group" style="grid-column: 1 / -1;">
              <label><i data-lucide="sparkles" ></i> Inner Ways (Format: Name / Tier)</label>
              <div style="display: grid; grid-template-columns: 1fr; gap: 0.75rem; margin-top: 0.2rem;">
                ${['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'].map((label, i) => `
                <div class="iw-slot-row">
                  <span class="iw-slot-label">${label}</span>
                  <select id="edit-iw${i + 1}-name" class="iw-slot-name">${renderOpts(iList, prof.inner_ways?.[`slot_${i + 1}`]?.name)}</select>
                  <select id="edit-iw${i + 1}-tier" class="iw-slot-tier">${renderOpts(tiers, prof.inner_ways?.[`slot_${i + 1}`]?.tier || 'T0')}</select>
                </div>
                `).join('')}
              </div>
            </div>

            <div class="wuxia-form-group">
              <label><i data-lucide="users" ></i> Partners</label>
              <div id="partners-tag-container" class="tag-input-container">
                <div id="partners-tags" class="tag-list"></div>
                <input type="text" id="edit-partners-search" placeholder="Search a player..." autocomplete="off" />
                <div id="partners-dropdown" class="tag-dropdown hidden"></div>
              </div>
              <input type="hidden" id="edit-partners" value="${(prof.partners || []).join(',')}" />
            </div>
            <div class="wuxia-form-group">
              <label><i data-lucide="graduation-cap" ></i> Disciples</label>
              <div id="disciples-tag-container" class="tag-input-container">
                <div id="disciples-tags" class="tag-list"></div>
                <input type="text" id="edit-disciples-search" placeholder="Search a player..." autocomplete="off" />
                <div id="disciples-dropdown" class="tag-dropdown hidden"></div>
              </div>
              <input type="hidden" id="edit-disciples" value="${(prof.disciples || []).join(',')}" />
            </div>
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" id="cancel-edit-modal-btn" class="btn btn-secondary">Cancel</button>
          <button type="submit" class="btn btn-primary">Save profile</button>
        </div>
      </form>
    `;

    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    initIcons(modal);

    const closeNameplateModal = () => {
      closeBackdrop(backdrop);
      document.removeEventListener('keydown', escHandler);
    };


    const escHandler = (e) => {
      if (e.key === 'Escape') closeNameplateModal();
    };
    document.addEventListener('keydown', escHandler);


    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeNameplateModal();
    });

    modal.querySelector('#close-edit-modal-btn').addEventListener('click', closeNameplateModal);
    modal.querySelector('#cancel-edit-modal-btn').addEventListener('click', closeNameplateModal);


    const focusable = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (focusable.length) {
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      first.focus();
      modal.addEventListener('keydown', function trapHandler(e) {
        if (e.key !== 'Tab') return;
        if (e.shiftKey) {
          if (document.activeElement === first) { e.preventDefault(); last.focus(); }
        } else if (document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
      });
    }


    function initTagInput(type) {
      const hiddenInput = $(`edit-${type}`);
      const searchInput = $(`edit-${type}-search`);
      const tagsContainer = $(`${type}-tags`);
      const dropdown = $(`${type}-dropdown`);

      let tags = hiddenInput.value.split(',').map(s => s.trim()).filter(Boolean);
      const usersList = window.NameplateUsers || [];

      function renderTags() {
        tagsContainer.innerHTML = '';
        tags.forEach(id => {
          const user = usersList.find(u => u.id === id);
          const name = user ? (user.game_username || user.username) : id;
          const tag = document.createElement('div');
          tag.className = 'tag-item';


          tag.innerHTML = `<span>${escHtml(name)}</span><button type="button" class="remove-tag" data-id="${escHtml(id)}" aria-label="Remove ${escHtml(name)}">&times;</button>`;
          tagsContainer.appendChild(tag);
        });
        hiddenInput.value = tags.join(',');
      }

      function renderDropdown(query) {
        if (!query) {
          dropdown.classList.add('hidden');
          return;
        }
        const q = query.toLowerCase();
        const matches = usersList.filter(u =>
          !tags.includes(u.id) &&
          ((u.game_username && u.game_username.toLowerCase().includes(q)) ||
           (u.username && u.username.toLowerCase().includes(q)))
        ).slice(0, 10);

        if (matches.length === 0) {
          dropdown.classList.add('hidden');
          return;
        }

        dropdown.innerHTML = matches.map(u =>
          `<div class="tag-dropdown-item" data-id="${escHtml(u.id)}">${escHtml(u.game_username || u.username)} (@${escHtml(u.username)})</div>`
        ).join('');
        dropdown.classList.remove('hidden');
      }

      tagsContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('.remove-tag');
        if (btn) {
          tags = tags.filter(id => id !== btn.dataset.id);
          renderTags();
        }
      });

      searchInput.addEventListener('input', (e) => renderDropdown(e.target.value.trim()));
      searchInput.addEventListener('focus', (e) => renderDropdown(e.target.value.trim()));

      backdrop.addEventListener('click', (e) => {
        if (e.target !== searchInput && !dropdown.contains(e.target)) {
          dropdown.classList.add('hidden');
        }
      });

      dropdown.addEventListener('click', (e) => {
        const item = e.target.closest('.tag-dropdown-item');
        if (item) {
          tags.push(item.dataset.id);
          renderTags();
          searchInput.value = '';
          dropdown.classList.add('hidden');
        }
      });

      renderTags();
    }

    initTagInput('partners');
    initTagInput('disciples');


    modal.querySelector('#edit-profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const game_username = $('edit-ign').value.trim();
      const game_uid = $('edit-uid').value.trim();
      const bio = $('edit-bio').value.trim();

      const loadout = {
        primary: $('edit-primary').value.trim() || 'None',
        secondary: $('edit-secondary').value.trim() || 'None'
      };

      const inner_ways = {
        slot_1: { name: $('edit-iw1-name').value.trim() || 'None', tier: $('edit-iw1-tier').value.trim() || 'T0' },
        slot_2: { name: $('edit-iw2-name').value.trim() || 'None', tier: $('edit-iw2-tier').value.trim() || 'T0' },
        slot_3: { name: $('edit-iw3-name').value.trim() || 'None', tier: $('edit-iw3-tier').value.trim() || 'T0' },
        slot_4: { name: $('edit-iw4-name').value.trim() || 'None', tier: $('edit-iw4-tier').value.trim() || 'T0' }
      };

      const partnersStr = $('edit-partners').value.trim();
      const disciplesStr = $('edit-disciples').value.trim();

      const partners = partnersStr ? partnersStr.split(',').map(s => s.trim()) : [];
      const disciples = disciplesStr ? disciplesStr.split(',').map(s => s.trim()) : [];

      const res = await api('/api/user/profile/update', {
        method: 'POST',
        body: JSON.stringify({ game_username, game_uid, bio, loadout, inner_ways, partners, disciples })
      });

      if (res && res.success) {
        if (State.user) State.user.game_username = game_username;
        if (State.user) State.user.game_uid = game_uid;
        toast('Profile saved.', 'success');
        closeNameplateModal();
        renderUserProfile();
      } else {


        toast(res?.error || 'Could not save your nameplate. Please try again.', 'error');
      }
    });
  }


  const endVacBtn = $('end-vacation-btn');
  if (endVacBtn) {
    endVacBtn.addEventListener('click', async () => {
      if (!(await showConfirmDialog('End your vacation now?'))) return;
      const res = await api('/api/user/vacation/end', { method: 'POST' });
      if (res && res.success) { toast(res.message || 'Vacation ended', 'success'); }
      renderUserProfile();
    });
  }


  const extendVacBtn = $('extend-vacation-btn');
  if (extendVacBtn) {
    extendVacBtn.addEventListener('click', () => {
      showModal(
        'Extend Vacation',
        `
          <p style="margin-bottom: 1rem; color: var(--text-muted);">How much longer do you need?</p>
          <input type="text" id="extend-duration-input" class="form-input" placeholder="e.g., 2d, 1w" />
        `,
        async () => {
          const duration = document.getElementById('extend-duration-input').value.trim();
          if (!duration) {
            toast('Please specify a duration', 'error');
            return false;
          }
          const res = await api('/api/user/vacation/extend', {
            method: 'POST',
            body: JSON.stringify({ duration })
          });
          if (res && res.success) {
            toast('Vacation extended', 'success');
            renderUserProfile();
            return true;
          } else {
            toast(res?.error || 'Failed to extend vacation', 'error');
            return false;
          }
        },
        null,
        'Extend'
      );
    });
  }


  const vacForm = $('vacation-form');
  if (vacForm) {
    vacForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const duration = $('vac-duration').value;
      const reason = ($('vac-reason').value || '').trim();
      const isPrivate = $('vac-private').checked;
      if (!duration) { toast('Please select a duration', 'warning'); return; }
      const res = await api('/api/user/vacation/start', {
        method: 'POST',
        body: JSON.stringify({ duration, reason, isPrivate })
      });
      if (res && res.success) { toast(res.message || 'Vacation filed', 'success'); }
      renderUserProfile();
    });
  }

  const pwStatusEl = $('account-pw-status');
  const pwSecretInput = $('account-pw-secret');
  const pwForm = $('account-pw-form');
  const pwSaveBtn = $('account-pw-save-btn');
  const pwOtpWrap = $('account-pw-otp-wrap');
  const pwOtpInput = $('account-pw-otp');
  const pwVerifyBtn = $('account-pw-verify-btn');
  const pwCancelBtn = $('account-pw-cancel-btn');
  const pwOtpHint = $('account-pw-otp-hint');
  if (pwStatusEl && pwForm) {
    api('/api/account/me').then((me) => {
      if (!document.body.contains(pwStatusEl)) return;
      if (me?.user) {
        const dName = me.user.discordUsername || me.user.username || 'your Discord username';
        pwStatusEl.textContent = me.user.hasPassword
          ? `Password login enabled for Discord username @${dName}. Send an OTP to reset/update it.`
          : `No password set yet. Enter a password and verify via Discord DM OTP for @${dName}.`;
      } else {
        pwStatusEl.textContent = 'Set or reset your password with a Discord DM OTP.';
      }
    }).catch(() => {
      if (document.body.contains(pwStatusEl)) {
        pwStatusEl.textContent = 'Set or reset your password with a Discord DM OTP.';
      }
    });

    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = pwSecretInput?.value || '';
      if (password.length < 8) {
        toast('Password must be at least 8 characters.', 'warning');
        return;
      }
      if (pwSaveBtn) pwSaveBtn.disabled = true;
      try {
        const res = await api('/api/account/password/request', {
          method: 'POST',
          body: JSON.stringify({ password }),
        });
        if (res?.ok) {
          toast('6-digit OTP sent to your Discord DMs', 'success');
          if (pwOtpWrap) pwOtpWrap.classList.remove('hidden');
          if (pwOtpInput) { pwOtpInput.value = ''; pwOtpInput.focus(); }
          if (pwOtpHint) pwOtpHint.textContent = `Code sent to @${res.discordUser?.username || 'Discord'}. Expires in 5 minutes.`;
        } else {
          toast(res?.error || 'Could not send Discord OTP.', 'error');
        }
      } catch (err) {
        toast(err?.message || 'Could not send Discord OTP.', 'error');
      } finally {
        if (pwSaveBtn) pwSaveBtn.disabled = false;
      }
    });

    if (pwVerifyBtn) {
      pwVerifyBtn.addEventListener('click', async () => {
        const otp = (pwOtpInput?.value || '').trim();
        if (!/^\d{6}$/.test(otp)) {
          toast('Enter the 6-digit code from your Discord DMs.', 'warning');
          return;
        }
        pwVerifyBtn.disabled = true;
        try {
          const res = await api('/api/account/password/verify', {
            method: 'POST',
            body: JSON.stringify({ otp }),
          });
          if (res?.ok) {
            toast('Password verified and saved', 'success');
            if (pwSecretInput) pwSecretInput.value = '';
            if (pwOtpInput) pwOtpInput.value = '';
            if (pwOtpWrap) pwOtpWrap.classList.add('hidden');
            const dName = res.user?.discordUsername || res.user?.username || 'your Discord username';
            pwStatusEl.textContent = `Password login enabled for Discord username @${dName}.`;
          } else {
            toast(res?.error || 'Invalid or expired code.', 'error');
          }
        } catch (err) {
          toast(err?.message || 'Could not verify OTP.', 'error');
        } finally {
          pwVerifyBtn.disabled = false;
        }
      });
    }

    if (pwCancelBtn) {
      pwCancelBtn.addEventListener('click', () => {
        if (pwOtpWrap) pwOtpWrap.classList.add('hidden');
        if (pwOtpInput) pwOtpInput.value = '';
      });
    }
  }
}

export { renderUserProfile };
