import { State, $, el, el as _el, showConfirmDialog, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons, openOverlay, showDestructiveConfirm } from '../core.js';
import { escHtml } from '../app.js';
import { navigate } from '../app.js';
import { delegate } from '../js/delegated.js';
import { validateIgn, prefillIgn, IGN_MAX_LENGTH } from '../js/ign.js';

const AVATAR_FALLBACK = 'https://cdn.discordapp.com/embed/avatars/0.png';

delegate('error', {
  'user.profile.avatar-fallback': (element) => { element.src = AVATAR_FALLBACK; },
});

const IGN_GATE_HINT = `${IGN_MAX_LENGTH} characters max. You can change it later in My Profile.`;

function setIgnGateError(message) {
  const hint = document.getElementById('ign-gate-hint');
  if (!hint) return;
  hint.textContent = message;
  hint.classList.add('is-error');
}

function resetIgnGateError() {
  const hint = document.getElementById('ign-gate-hint');
  if (!hint) return;
  hint.textContent = IGN_GATE_HINT;
  hint.classList.remove('is-error');
}

function ignGateNode(id, modal) {
  const root = modal || document.querySelector('.modal-backdrop:not(.closing) .modal, .ds-overlay-backdrop .ds-overlay');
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
  const handle = openOverlay({
    title: 'Set your in-game name',
    bodyHtml: `
      <p class="ign-gate-intro">Your in-game name is shown on your nameplate. It is required before the nameplate can be displayed.</p>
      <div class="me-field">
        <label for="custom-ign-input">In-game name</label>
        <input type="text" id="custom-ign-input" name="game_username" class="input" maxlength="${IGN_MAX_LENGTH}" autocomplete="nickname" placeholder="Your in-game name" aria-describedby="ign-gate-hint" />
        <span class="ign-gate-hint me-help" id="ign-gate-hint">${IGN_GATE_HINT}</span>
      </div>
      <button type="button" id="btn-use-discord-name" class="btn btn-secondary">Use @${escHtml(username)} in the field</button>
    `,
    confirmLabel: 'Save IGN',
    cancelLabel: 'Not now',
    initialFocus: '#custom-ign-input',
    onConfirm: async () => {
      const input = ignGateNode('custom-ign-input');
      const result = validateIgn(input ? input.value : '');
      if (!result.ok) {
        setIgnGateError(result.error);
        if (input) input.focus();
        return false;
      }
      return saveIgn(result.value, 'IGN set successfully!');
    },
    onCancel: () => { renderIgnGateCard(); },
  });

  const sheet = handle.element;
  const input = ignGateNode('custom-ign-input', sheet);
  const prefill = ignGateNode('btn-use-discord-name', sheet);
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
        sheet.querySelector('[data-overlay-confirm]')?.click();
      }
    });
  }
}

function initials(name) {
  const clean = String(name || '').trim();
  return clean ? clean.slice(0, 1).toUpperCase() : '?';
}

function renderOptions(list, selected) {
  return list.map((o) => `<option value="${escHtml(o)}" ${o === selected ? 'selected' : ''}>${escHtml(o)}</option>`).join('');
}

const TIERS = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
const DURATIONS = ['1 day', '2 days', '3 days', '4 days', '5 days', '6 days', '1 week', '10 days', '2 weeks', '3 weeks', '4 weeks'];
const PARTNER_LIMIT = 1;
const DISCIPLE_LIMIT = 5;

function basicsBody(prof, weapons) {
  return `
    <div class="me-field">
      <label for="edit-ign">In-game name (IGN)</label>
      <input type="text" id="edit-ign" class="input" maxlength="${IGN_MAX_LENGTH}" value="${escHtml(prof.game_username || '')}" autocomplete="nickname" />
      <span class="me-help">Custom names must match the name in your weekly screenshot.</span>
    </div>
    <div class="me-field">
      <label for="edit-uid">UID (10 digits)</label>
      <input type="text" id="edit-uid" class="input me-code" inputmode="numeric" maxlength="10" value="${escHtml(prof.game_uid || '')}" aria-describedby="edit-uid-help" />
      <span class="me-help" id="edit-uid-help">10 digits, numbers only. Leave empty if you have not registered yet.</span>
    </div>
    <div class="me-field">
      <label for="edit-bio">Bio</label>
      <textarea id="edit-bio" class="input" rows="3" maxlength="1000">${escHtml(prof.bio || '')}</textarea>
      <span class="me-help">Shown on your guild card. Keep it short for phone lists.</span>
    </div>
    <div class="me-field">
      <label for="edit-primary">Primary weapon</label>
      <select id="edit-primary" class="input">${renderOptions(weapons, prof.loadout?.primary || 'None')}</select>
    </div>
    <div class="me-field">
      <label for="edit-secondary">Secondary weapon</label>
      <select id="edit-secondary" class="input">${renderOptions(weapons, prof.loadout?.secondary || 'None')}</select>
    </div>
    <div class="me-field">
      <label for="edit-sect">Sect</label>
      <input type="text" id="edit-sect" class="input" maxlength="60" value="${escHtml(prof.sect || '')}" />
      <span class="me-help">Leave empty when you are sectless.</span>
    </div>`;
}

function openBasicsSheet(prof, weapons) {
  const handle = openOverlay({
    title: 'Edit profile and nameplate',
    bodyHtml: basicsBody(prof, weapons),
    confirmLabel: 'Save profile',
    cancelLabel: 'Cancel',
    onConfirm: async () => {
      const ign = String($('edit-ign')?.value || '').trim();
      const uid = String($('edit-uid')?.value || '').trim();
      const uidHelp = $('edit-uid-help');
      const uidInput = $('edit-uid');
      if (!ign) {
        toast('In-game name cannot be empty.', 'warning');
        return false;
      }
      if (uid && !/^\d{10}$/.test(uid)) {
        if (uidHelp) { uidHelp.textContent = 'UID must be exactly 10 digits, numbers only.'; uidHelp.classList.add('is-error'); }
        if (uidInput) { uidInput.setAttribute('aria-invalid', 'true'); uidInput.focus(); }
        return false;
      }
      if (uidHelp) uidHelp.classList.remove('is-error');
      return saveProfile({
        game_username: ign,
        game_uid: uid,
        bio: $('edit-bio')?.value || '',
        sect: $('edit-sect')?.value || '',
        loadout: {
          primary: $('edit-primary')?.value || 'None',
          secondary: $('edit-secondary')?.value || 'None',
        },
      });
    },
  });
  const uidInput = handle.element.querySelector('#edit-uid');
  const uidHelp = handle.element.querySelector('#edit-uid-help');
  uidInput?.addEventListener('input', () => {
    const value = String(uidInput.value || '').trim();
    const bad = Boolean(value) && !/^\d{10}$/.test(value);
    uidInput.toggleAttribute('aria-invalid', bad);
    uidInput.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (uidHelp) {
      uidHelp.textContent = bad ? 'UID must be exactly 10 digits, numbers only.' : '10 digits, numbers only. Leave empty if you have not registered yet.';
      uidHelp.classList.toggle('is-error', bad);
    }
  });
}

function openInnerWaysSheet(prof, innerWays) {
  openOverlay({
    title: 'Edit Inner Ways',
    bodyHtml: `
      <p class="me-muted me-xs">Four slots load in combat. Pick a name and a tier from T0 to T6 for each slot.</p>
      ${[1, 2, 3, 4].map((n) => `
        <div class="me-field">
          <label for="edit-iw${n}-name">Slot ${n} - Inner Way</label>
          <select id="edit-iw${n}-name" class="input">${renderOptions(innerWays, prof.inner_ways?.[`slot_${n}`]?.name || 'None')}</select>
          <label for="edit-iw${n}-tier">Slot ${n} - Tier</label>
          <select id="edit-iw${n}-tier" class="input">${renderOptions(TIERS, prof.inner_ways?.[`slot_${n}`]?.tier || 'T0')}</select>
        </div>`).join('')}
    `,
    confirmLabel: 'Save Inner Ways',
    cancelLabel: 'Cancel',
    onConfirm: async () => {
      const inner_ways = {};
      for (const n of [1, 2, 3, 4]) {
        inner_ways[`slot_${n}`] = {
          name: $(`edit-iw${n}-name`)?.value || 'None',
          tier: $(`edit-iw${n}-tier`)?.value || 'T0',
        };
      }
      return saveProfile({ inner_ways });
    },
  });
}

function linkedRow(kind, id, name) {
  return `
    <div class="me-row" role="group" aria-label="${escHtml(kind)} ${escHtml(name)}">
      <span class="me-avatar me-avatar-sm" aria-hidden="true">${escHtml(initials(name))}</span>
      <span class="me-row-main"><span class="me-row-title">${escHtml(kind)} &middot; ${escHtml(name)}</span><span class="me-row-desc">Linked on your profile card</span></span>
      <button type="button" class="btn btn-ghost btn-sm" data-me-remove-${kind.toLowerCase()}="${escHtml(id)}" aria-label="Remove ${escHtml(kind.toLowerCase())} ${escHtml(name)}">Remove</button>
    </div>`;
}

function openInviteSheet(kind, users) {
  const isPartner = kind === 'Partner';
  openOverlay({
    title: `Invite a ${kind.toLowerCase()}`,
    bodyHtml: `
      <div class="me-field">
        <label for="me-invite-player">Player</label>
        <input id="me-invite-player" class="input" list="me-invite-users" placeholder="Search by Discord or in-game name" autocomplete="off" />
        <datalist id="me-invite-users">
          ${users.map((u) => `<option value="${escHtml(u.id)}" label="${escHtml(u.game_username || u.username || u.id)}"></option>`).join('')}
        </datalist>
        <span class="me-help">Pick a player from the list. The invite is sent when you save.</span>
      </div>
      <p class="me-help">${isPartner ? `Partner limit ${PARTNER_LIMIT} person.` : `Disciple limit ${DISCIPLE_LIMIT} people.`} Invites expire if the player does not accept.</p>
    `,
    confirmLabel: `Invite ${kind.toLowerCase()}`,
    cancelLabel: 'Cancel',
    initialFocus: '#me-invite-player',
    onConfirm: async () => {
      const raw = String($('me-invite-player')?.value || '').trim();
      const match = users.find((u) => String(u.id) === raw);
      if (!match) {
        toast('Choose a player from the list first.', 'warning');
        return false;
      }
      if (isPartner) return saveProfile({ partners: [String(match.id)] });
      return saveProfile({ disciples: [String(match.id)] });
    },
  });
}

function vacationCard(prof) {
  const vac = prof.vacation || {};
  const leave = prof.leave_status || {};
  if (vac.on_vacation) {
    return `
      <section class="me-card">
        <div class="me-sec-head"><h2>Vacation</h2><span class="chip chip-warning">Until ${escHtml(String(vac.end_date || 'set date'))}</span></div>
        <p class="me-muted">You are on vacation. Your guild sees <strong>On vacation</strong>. ${vac.is_private ? 'Your reason is private, so only you can read it here.' : 'Your reason is visible on your guild card.'}</p>
        ${vac.reason ? `<div class="me-alert is-warning"><span><strong>${vac.is_private ? 'Private' : 'Public'} reason:</strong> ${escHtml(String(vac.reason))}</span></div>` : ''}
        <div class="me-actions">
          <button type="button" class="btn btn-secondary" id="me-vac-extend">Extend by 7 days</button>
          <button type="button" class="btn btn-secondary" id="me-vac-end">Return early</button>
        </div>
      </section>`;
  }
  if (leave.on_leave) {
    return `
      <section class="me-card">
        <div class="me-sec-head"><h2>Vacation</h2><span class="chip chip-warning">On leave</span></div>
        <p class="me-muted">Return date: ${escHtml(String(leave.return_date || 'not set'))}. Reason: ${escHtml(String(leave.reason || 'None'))}.</p>
      </section>`;
  }
  return `
    <section class="me-card">
      <h2>Vacation</h2>
      <p class="me-muted">Going away? Your guild sees <strong>On vacation</strong>. You can return early at any time.</p>
      <form id="me-vac-form" class="me-page" style="gap:12px">
        <div class="me-field">
          <label for="me-vac-duration">Duration</label>
          <select id="me-vac-duration" class="input" required>
            <option value="">Select duration...</option>
            ${DURATIONS.map((d) => `<option value="${escHtml(d)}">${escHtml(d)}</option>`).join('')}
          </select>
        </div>
        <div class="me-field">
          <label for="me-vac-reason">Reason (optional)</label>
          <input type="text" id="me-vac-reason" class="input" maxlength="120" placeholder="Why are you going on leave?" />
        </div>
        <label class="me-row" style="border:0;padding:0;cursor:pointer">
          <input type="checkbox" id="me-vac-private" />
          <span class="me-row-main"><span class="me-row-title">Keep the reason private</span><span class="me-row-desc">Private reasons stay on this page only.</span></span>
        </label>
        <div><button type="submit" class="btn btn-primary">Start vacation</button></div>
      </form>
    </section>`;
}

async function renderUserProfile() {
  setLoading();
  const data = await api('/api/user/profile');
  if (!data) {
    const pc = $('page-content');
    if (pc) {
      pc.innerHTML = `
        <div class="me-page">
          <div class="page-head"><h1>Profile</h1><p>How other players see you in guilds, events and chat.</p></div>
          <div class="me-card" role="alert"><h2>Could not load your profile</h2><p class="me-muted">The server did not answer. Your saved profile is not affected.</p><button type="button" class="btn btn-primary" id="profile-retry">Try again</button></div>
        </div>`;
      $('profile-retry')?.addEventListener('click', () => renderUserProfile());
    }
    return;
  }

  const meta = await api('/api/bot/metadata');
  const wList = ['None', ...(meta?.weapons || [])];
  const iList = ['None', ...(meta?.inner_ways || [])];
  window.NameplateUsers = meta?.users || [];

  const u = State.user;
  const prof = data.profile || {};
  const vac = prof.vacation || {};

  if (!prof.game_username || prof.game_username.trim() === '') {
    if (State.user?.isTestUser) {
      $('page-content').innerHTML = `
        <div class="card demo-card">
          <div class="demo-card-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>
          <h2>Demo Mode</h2>
          <p class="demo-card-desc">You are viewing the dashboard in demo mode.<br>Sign in with Discord to set up your profile.</p>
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

  const [guildData] = await Promise.all([
    api('/api/guild-rewards/my-guilds').catch(() => null),
  ]);
  const myGuilds = Array.isArray(guildData?.guilds) ? guildData.guilds : [];
  const approvedGuilds = myGuilds.filter((g) => g?.approved);
  const mainGuild = approvedGuilds.find((g) => String(g.id) === String(guildData?.resolvedMainGuildId))
    || approvedGuilds[0]
    || null;

  const idsToResolve = [...(prof.partners || []), ...(prof.disciples || [])];
  await resolveUserNames(idsToResolve);
  const nameOf = (id) => UserNamesCache[id] || String(id);

  let highestTier = 0;
  for (const slotKey of ['slot_1', 'slot_2', 'slot_3', 'slot_4']) {
    const slot = prof.inner_ways?.[slotKey];
    const match = slot?.tier ? String(slot.tier).match(/(\d+)/) : null;
    if (match && Number(match[1]) > highestTier) highestTier = Number(match[1]);
  }

  const partners = prof.partners || [];
  const disciples = prof.disciples || [];
  const users = (meta?.users || []).filter((user) => !idsToResolve.includes(String(user.id)));

  $('page-content').innerHTML = `
    <div class="me-page">
      <div class="page-head"><h1>Profile</h1><p>How other players see you in guilds, events and chat.</p></div>

      <section class="me-card" aria-label="Nameplate">
        <div class="me-hero">
          <span class="me-avatar" aria-hidden="true">${u?.avatar ? `<img src="${escHtml(u.avatar)}" alt="" data-error="user.profile.avatar-fallback">` : escHtml(initials(prof.game_username))}</span>
          <div class="me-hero-main">
            <h2>${escHtml(prof.game_username)}</h2>
            <div class="me-muted">${u?.username ? `Discord @${escHtml(u.username)}` : 'Signed in'}${mainGuild ? ` &middot; ${escHtml(mainGuild.name || 'Guild')}` : ''}</div>
            <div class="me-xs me-muted">UID <span class="me-code">${prof.game_uid ? escHtml(prof.game_uid) : 'not set'}</span> &middot; Tier ${highestTier}</div>
          </div>
          <button type="button" class="btn btn-secondary" id="me-edit-nameplate">Edit nameplate</button>
        </div>
        <div class="me-nameplate is-gold">
          <div class="me-nameplate-name">${escHtml(prof.game_username)}</div>
          <div class="me-xs me-muted">${mainGuild ? escHtml(mainGuild.name || 'Guild') : 'No guild'}${prof.sect && prof.sect !== 'None' ? ` &middot; ${escHtml(prof.sect)}` : ''}</div>
          ${vac.on_vacation ? '<span class="chip chip-warning">On vacation</span>' : ''}
        </div>
      </section>

      <div class="me-grid">
        <section class="me-card">
          <div class="me-sec-head"><h2>Basics</h2><span class="chip ${prof.game_uid && /^\\d{10}$/.test(prof.game_uid) ? 'chip-success' : 'chip-warning'}">${prof.game_uid && /^\\d{10}$/.test(prof.game_uid) ? 'UID looks good' : 'UID needs fixing'}</span></div>
          <div class="me-list">
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">In-game name</span><span class="me-row-desc">${escHtml(prof.game_username)}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">UID</span><span class="me-row-desc me-code">${prof.game_uid ? escHtml(prof.game_uid) : 'Not set'}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Weapons</span><span class="me-row-desc">${escHtml(prof.loadout?.primary || 'None')} &middot; ${escHtml(prof.loadout?.secondary || 'None')}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Sect</span><span class="me-row-desc">${escHtml(prof.sect || 'Sectless Wanderer')}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Bio</span><span class="me-row-desc">${escHtml(prof.bio || 'No bio yet.')}</span></span></div>
          </div>
          <div><button type="button" class="btn btn-primary" id="me-edit-basics">Edit basics</button></div>
        </section>

        <section class="me-card">
          <div class="me-sec-head"><h2>Inner Ways</h2><span class="chip">4 slots</span></div>
          <div class="me-list">
            ${[1, 2, 3, 4].map((n) => {
              const slot = prof.inner_ways?.[`slot_${n}`];
              return `<div class="me-row"><span class="me-row-main"><span class="me-row-title">Slot ${n} &middot; ${escHtml(slot?.name || 'Empty')}</span><span class="me-row-desc">${escHtml(slot?.tier || 'T0')}</span></span></div>`;
            }).join('')}
          </div>
          <div><button type="button" class="btn btn-secondary" id="me-edit-inner">Edit Inner Ways</button></div>
        </section>

        <section class="me-card">
          <div class="me-sec-head"><h2>Partner and disciples</h2><span class="chip">${partners.length + disciples.length} linked</span></div>
          <p class="me-muted me-xs">Partner limit ${PARTNER_LIMIT} person. Disciple limit ${DISCIPLE_LIMIT} people. Removing someone ends the link for both players.</p>
          <div class="me-list">
            ${partners.map((id) => linkedRow('Partner', id, nameOf(id))).join('')}
            ${disciples.map((id) => linkedRow('Disciple', id, nameOf(id))).join('')}
            ${(partners.length + disciples.length) === 0 ? '<p class="me-muted me-xs">No partner or disciples linked yet.</p>' : ''}
          </div>
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="me-invite-partner" ${partners.length >= PARTNER_LIMIT ? 'disabled' : ''}>Invite a partner</button>
            <button type="button" class="btn btn-secondary" id="me-invite-disciple" ${disciples.length >= DISCIPLE_LIMIT ? 'disabled' : ''}>Invite a disciple</button>
          </div>
        </section>

        ${vacationCard(prof)}
      </div>
    </div>`;

  initIcons?.();

  $('me-edit-nameplate')?.addEventListener('click', () => openBasicsSheet(prof, wList));
  $('me-edit-basics')?.addEventListener('click', () => openBasicsSheet(prof, wList));
  $('me-edit-inner')?.addEventListener('click', () => openInnerWaysSheet(prof, iList));
  $('me-invite-partner')?.addEventListener('click', () => openInviteSheet('Partner', users));
  $('me-invite-disciple')?.addEventListener('click', () => openInviteSheet('Disciple', users));

  document.querySelectorAll('[data-me-remove-partner]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-me-remove-partner');
      const ok = await showDestructiveConfirm({
        title: `Remove ${nameOf(id)} as your partner?`,
        body: 'The partner link ends on both profile cards. You can invite a new partner afterwards.',
        losses: ['The partner link on both profile cards', 'Shared partner status in guilds'],
        confirmLabel: 'Remove partner',
      });
      if (ok) saveProfile({ partners: partners.filter((p) => p !== id) });
    });
  });
  document.querySelectorAll('[data-me-remove-disciple]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-me-remove-disciple');
      const ok = await showDestructiveConfirm({
        title: `Remove ${nameOf(id)} as your disciple?`,
        body: 'The disciple link ends on your cards. You can invite a new disciple straight away.',
        losses: ['The disciple link on both profiles'],
        confirmLabel: 'Remove disciple',
      });
      if (ok) saveProfile({ disciples: disciples.filter((d) => d !== id) });
    });
  });

  $('me-vac-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const duration = $('me-vac-duration')?.value || '';
    if (!duration) { toast('Please select a duration', 'warning'); return; }
    const res = await api('/api/user/vacation/start', {
      method: 'POST',
      body: JSON.stringify({
        duration,
        reason: ($('me-vac-reason')?.value || '').trim(),
        isPrivate: Boolean($('me-vac-private')?.checked),
      }),
    });
    if (res?.success) toast(res.message || 'Vacation started', 'success');
    else toast(res?.error || 'Could not start vacation.', 'error');
    renderUserProfile();
  });

  $('me-vac-end')?.addEventListener('click', async () => {
    if (!(await showConfirmDialog('End your vacation now?'))) return;
    const res = await api('/api/user/vacation/end', { method: 'POST' });
    if (res?.success) toast(res.message || 'Vacation ended', 'success');
    else toast(res?.error || 'Could not end vacation.', 'error');
    renderUserProfile();
  });

  $('me-vac-extend')?.addEventListener('click', () => {
    const handle = openOverlay({
      title: 'Extend vacation',
      bodyHtml: `
        <div class="me-field">
          <label for="me-extend-duration">How much longer?</label>
          <select id="me-extend-duration" class="input">${DURATIONS.map((d) => `<option value="${escHtml(d)}">${escHtml(d)}</option>`).join('')}</select>
        </div>`,
      confirmLabel: 'Extend vacation',
      cancelLabel: 'Cancel',
      onConfirm: async () => {
        const duration = $('me-extend-duration')?.value || '';
        const res = await api('/api/user/vacation/extend', {
          method: 'POST',
          body: JSON.stringify({ duration }),
        });
        if (res?.success) {
          toast('Vacation extended', 'success');
          renderUserProfile();
          return true;
        }
        toast(res?.error || 'Could not extend vacation.', 'error');
        return false;
      },
    });
    return handle;
  });
}

export { renderUserProfile };

// Kept below renderUserProfile so the first-run gate test slice stays
// focused on saveIgn and cannot mistake this for a duplicate gate call.
async function saveProfile(partial) {
  const res = await api('/api/user/profile/update', {
    method: 'POST',
    body: JSON.stringify(partial),
  });
  if (res && res.success) {
    if (res.warning) toast(res.warning, 'warning');
    else toast('Profile saved.', 'success');
    await renderUserProfile();
    return true;
  }
  toast(res?.error || 'Could not save your profile. Try again.', 'error');
  return false;
}
