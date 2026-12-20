import { State, $, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons, openOverlay, showDestructiveConfirm } from '../core.js';
import { escHtml, navigate } from '../app.js';
import { delegate } from '../js/delegated.js';
import { validateIgn, prefillIgn, IGN_MAX_LENGTH } from '../js/ign.js';
import { confirmAction, pageHeader } from '../js/ui-kit.js';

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
  const username = prefillIgn(State.user && State.user.username);
  return `
    <section class="card ign-gate-card" aria-labelledby="ign-gate-title">
      <div class="ign-gate-card-icon" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>
      <h2 class="ign-gate-card-title" id="ign-gate-title">Set up your nameplate</h2>
      <p class="ign-gate-card-text">
        Your nameplate stays hidden until you set an in-game name. Nothing else is blocked -
        you can set it here and keep using your profile.
      </p>
      <form id="ign-gate-form" class="me-page" style="gap:12px">
        <div class="me-field">
          <label for="custom-ign-input">In-game name</label>
          <input type="text" id="custom-ign-input" name="game_username" class="input" maxlength="${IGN_MAX_LENGTH}" autocomplete="nickname" placeholder="Your in-game name" aria-describedby="ign-gate-hint" />
          <span class="ign-gate-hint me-help" id="ign-gate-hint">${IGN_GATE_HINT}</span>
        </div>
        <div class="me-actions">
          <button type="submit" class="btn btn-primary" id="ign-gate-save">Save IGN</button>
          <button type="button" id="btn-use-discord-name" class="btn btn-secondary">Use @${escHtml(username)} in the field</button>
        </div>
      </form>
    </section>
  `;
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
      <input type="text" id="edit-ign" class="input" maxlength="${IGN_MAX_LENGTH}" value="${escHtml(prof.game_username || '')}" autocomplete="nickname" aria-describedby="edit-ign-help" />
      <span class="me-help" id="edit-ign-help">${IGN_GATE_HINT} Custom names must match the name in your weekly screenshot.</span>
    </div>
    <div class="me-field">
      <label for="edit-uid">UID (10 digits)</label>
      <input type="text" id="edit-uid" class="input me-code" inputmode="numeric" maxlength="10" value="${escHtml(prof.game_uid || '')}" aria-describedby="edit-uid-help" />
      <span class="me-help" id="edit-uid-help">10 digits, numbers only. Leave empty if you have not registered yet.</span>
    </div>
    <div class="me-field">
      <label for="edit-avatar-source">Profile picture</label>
      <select id="edit-avatar-source" class="input">
        <option value="auto" ${(prof.avatar_source || 'auto') === 'auto' ? 'selected' : ''}>Automatic - Discord picture, else in-game</option>
        <option value="discord" ${prof.avatar_source === 'discord' ? 'selected' : ''}>Discord picture</option>
        <option value="wwm" ${prof.avatar_source === 'wwm' ? 'selected' : ''}>In-game picture</option>
      </select>
      <span class="me-help">Automatic uses your Discord picture first; if you do not have one, it uses your linked Where Winds Meet picture.</span>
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

function innerWaysBody(prof, innerWays) {
  return `
    <h3 class="me-xs">Inner Ways</h3>
    <p class="me-muted me-xs">Four slots load in combat. Pick a name and a tier from T0 to T6 for each slot.</p>
    ${[1, 2, 3, 4].map((n) => `
      <div class="me-field">
        <label for="edit-iw${n}-name">Slot ${n} - Inner Way</label>
        <select id="edit-iw${n}-name" class="input">${renderOptions(innerWays, prof.inner_ways?.[`slot_${n}`]?.name || 'None')}</select>
        <label for="edit-iw${n}-tier">Slot ${n} - Tier</label>
        <select id="edit-iw${n}-tier" class="input">${renderOptions(TIERS, prof.inner_ways?.[`slot_${n}`]?.tier || 'T0')}</select>
      </div>`).join('')}`;
}

async function submitProfileEditForm() {
  const ignInput = $('edit-ign');
  const ignResult = validateIgn(ignInput ? ignInput.value : '');
  const ignHelp = $('edit-ign-help');
  if (!ignResult.ok) {
    if (ignHelp) { ignHelp.textContent = ignResult.error; ignHelp.classList.add('is-error'); }
    if (ignInput) { ignInput.setAttribute('aria-invalid', 'true'); ignInput.focus(); }
    toast(ignResult.error, 'warning');
    return false;
  }
  if (ignHelp) { ignHelp.textContent = `${IGN_GATE_HINT} Custom names must match the name in your weekly screenshot.`; ignHelp.classList.remove('is-error'); }
  if (ignInput) ignInput.setAttribute('aria-invalid', 'false');
  const ign = ignResult.value;
  const uid = String($('edit-uid')?.value || '').trim();
  const uidHelp = $('edit-uid-help');
  const uidInput = $('edit-uid');
  if (uid && !/^\d{10}$/.test(uid)) {
    if (uidHelp) { uidHelp.textContent = 'UID must be exactly 10 digits, numbers only.'; uidHelp.classList.add('is-error'); }
    if (uidInput) { uidInput.setAttribute('aria-invalid', 'true'); uidInput.focus(); }
    return false;
  }
  if (uidHelp) uidHelp.classList.remove('is-error');
  if (uidInput) uidInput.setAttribute('aria-invalid', 'false');
  const inner_ways = {};
  for (const n of [1, 2, 3, 4]) {
    inner_ways[`slot_${n}`] = {
      name: $(`edit-iw${n}-name`)?.value || 'None',
      tier: $(`edit-iw${n}-tier`)?.value || 'T0',
    };
  }
  return saveProfile({
    game_username: ign,
    game_uid: uid,
    avatar_source: $('edit-avatar-source')?.value || 'auto',
    bio: $('edit-bio')?.value || '',
    sect: $('edit-sect')?.value || '',
    loadout: {
      primary: $('edit-primary')?.value || 'None',
      secondary: $('edit-secondary')?.value || 'None',
    },
    inner_ways,
  });
}

function wireProfileEditForm(host) {
  const root = host || document;
  const uidInput = root.querySelector('#edit-uid');
  const uidHelp = root.querySelector('#edit-uid-help');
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
  const ignInput = root.querySelector('#edit-ign');
  const ignHelp = root.querySelector('#edit-ign-help');
  ignInput?.addEventListener('input', () => {
    if (ignHelp) { ignHelp.textContent = `${IGN_GATE_HINT} Custom names must match the name in your weekly screenshot.`; ignHelp.classList.remove('is-error'); }
    ignInput.removeAttribute('aria-invalid');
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

function userOptionLabel(u) {
  const ign = u.game_username || '';
  const username = u.username || '';
  if (ign && username) return `${ign} (@${username})`;
  if (ign) return ign;
  if (username) return `@${username}`;
  return String(u.id);
}

function openInviteSheet(kind, users) {
  const isPartner = kind === 'Partner';
  const handle = openOverlay({
    title: `Invite a ${kind.toLowerCase()}`,
    bodyHtml: `
      <div class="me-field">
        <label for="me-invite-search">Player</label>
        <input id="me-invite-search" type="search" class="input" placeholder="Search by IGN, Discord name or ID" autocomplete="off" aria-controls="me-invite-results" />
        <input type="hidden" id="me-invite-player" value="" />
        <div id="me-invite-results" class="me-list" role="listbox" aria-label="Players" style="max-height:220px;overflow:auto"></div>
        <span class="me-help" id="me-invite-empty" hidden>No players found.</span>
        <span class="me-help" id="me-invite-help">Search and pick a player. The invite is sent when you save.</span>
      </div>
      <p class="me-help">${isPartner ? `Partner limit ${PARTNER_LIMIT} person.` : `Disciple limit ${DISCIPLE_LIMIT} people.`} Invites expire if the player does not accept.</p>
    `,
    confirmLabel: `Invite ${kind.toLowerCase()}`,
    cancelLabel: 'Cancel',
    initialFocus: '#me-invite-search',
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

  const root = handle?.element || document;
  const search = root.querySelector('#me-invite-search');
  const results = root.querySelector('#me-invite-results');
  const hidden = root.querySelector('#me-invite-player');
  const empty = root.querySelector('#me-invite-empty');
  const help = root.querySelector('#me-invite-help');
  const renderList = () => {
    if (!results) return;
    const query = String(search?.value || '').trim().toLowerCase();
    const filtered = users.filter((u) => {
      if (!query) return true;
      return `${userOptionLabel(u)} ${u.id}`.toLowerCase().includes(query);
    });
    const shown = filtered.slice(0, 50);
    const selected = String(hidden?.value || '');
    results.innerHTML = shown.map((u) => `<button type="button" class="me-row" role="option" aria-selected="${String(u.id) === selected ? 'true' : 'false'}" data-invite-user="${escHtml(String(u.id))}"><span class="me-row-main"><span class="me-row-title">${escHtml(userOptionLabel(u))}</span></span></button>`).join('');
    results.querySelectorAll('[data-invite-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (hidden) hidden.value = btn.getAttribute('data-invite-user') || '';
        results.querySelectorAll('[role="option"]').forEach((opt) => opt.setAttribute('aria-selected', opt === btn ? 'true' : 'false'));
        if (help) help.textContent = `Selected ${btn.textContent.trim()}. The invite is sent when you save.`;
      });
    });
    if (empty) {
      empty.hidden = filtered.length > 0;
      empty.textContent = filtered.length ? '' : (query ? `No players match "${search.value.trim()}".` : 'No players found.');
    }
  };
  search?.addEventListener('input', () => {
    if (hidden) hidden.value = '';
    if (help) help.textContent = 'Search and pick a player. The invite is sent when you save.';
    renderList();
  });
  renderList();
  return handle;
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
        <p class="me-muted me-xs">If your guild admin placed you on leave, contact them or return early below.</p>
        <div class="me-actions">
          <button type="button" class="btn btn-secondary" id="me-vac-end">Return early</button>
        </div>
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

function onProfileRoute() {
  return !State.currentPage || State.currentPage === 'user-profile' || State.currentPage === 'profile';
}

async function renderUserProfile() {
  if (!onProfileRoute()) return;
  setLoading();
  const data = await api('/api/user/profile');
  if (!onProfileRoute()) return;
  if (!data) {
    const pc = $('page-content');
    if (pc) {
      pc.innerHTML = `
        <div class="me-page">
          <div class="page-head"><h1>Profile</h1><p>How other players see you in guilds, events and chat.</p></div>
          <div class="me-card" role="alert"><h2>Could not load your profile</h2><p class="me-muted">The server did not answer. Your saved profile is not affected.</p><button type="button" class="btn btn-primary" id="profile-retry">Try again</button></div>
        </div>`;
      $('profile-retry')?.addEventListener('click', () => renderUserProfile());
      initIcons?.(pc);
    }
    return;
  }

  const meta = await api('/api/bot/metadata');
  if (!onProfileRoute()) return;
  const wList = ['None', ...(meta?.weapons || [])];
  const iList = ['None', ...(meta?.inner_ways || [])];
  window.NameplateUsers = meta?.users || [];

  const u = State.user;
  const prof = data.profile || {};
  const vac = prof.vacation || {};
  const redeemCodesUsed = Number(data.redeemCodesUsed) || 0;
  const hasIgn = Boolean(prof.game_username && String(prof.game_username).trim());

  if (!hasIgn && State.user?.isTestUser) {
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
    return;
  }

  const [guildData] = await Promise.all([
    api('/api/guild-rewards/my-guilds').catch(() => null),
  ]);
  if (!onProfileRoute()) return;
  const myGuilds = Array.isArray(guildData?.guilds) ? guildData.guilds : [];
  const approvedGuilds = myGuilds.filter((g) => g?.approved);
  const mainGuild = approvedGuilds.find((g) => String(g.id) === String(guildData?.resolvedMainGuildId))
    || approvedGuilds[0]
    || null;

  const idsToResolve = [...(prof.partners || []), ...(prof.disciples || [])];
  await resolveUserNames(idsToResolve);
  if (!onProfileRoute()) return;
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
      <div id="profile-header"></div>
      ${!hasIgn ? `<div id="profile-ign-banner">${renderIgnGateCard()}</div>` : ''}
      <div id="profile-edit-host" hidden></div>

      <section class="me-card" aria-label="Nameplate">
        <div class="me-hero">
          <span class="me-avatar" aria-hidden="true">${(prof.avatar || u?.avatar) ? `<img src="${escHtml(prof.avatar || u.avatar)}" alt="" data-error="user.profile.avatar-fallback">` : escHtml(initials(prof.game_username || u?.username))}</span>
          <div class="me-hero-main">
            <h2>${escHtml(prof.game_username || 'In-game name not set')}</h2>
            <div class="me-muted">${u?.username ? `Discord @${escHtml(u.username)}` : 'Signed in'}${mainGuild ? ` &middot; ${escHtml(mainGuild.name || 'Guild')}` : ''}</div>
            <div class="me-xs me-muted">UID <span class="me-code">${prof.game_uid ? escHtml(prof.game_uid) : 'not set'}</span> &middot; Tier ${highestTier}</div>
          </div>
        </div>
        <div class="me-nameplate is-gold">
          <div class="me-nameplate-name">${escHtml(prof.game_username || 'Your nameplate')}</div>
          <div class="me-xs me-muted">${mainGuild ? escHtml(mainGuild.name || 'Guild') : 'No guild'}${prof.sect && prof.sect !== 'None' ? ` &middot; ${escHtml(prof.sect)}` : ''}</div>
          ${vac.on_vacation ? '<span class="chip chip-warning">On vacation</span>' : ''}
        </div>
      </section>

      <div class="me-grid">
        <section class="me-card" id="profile-basics-card">
          <div class="me-sec-head"><h2>Basics</h2><span class="chip ${prof.game_uid && /^\\d{10}$/.test(prof.game_uid) ? 'chip-success' : 'chip-warning'}">${prof.game_uid && /^\\d{10}$/.test(prof.game_uid) ? 'UID looks good' : 'UID needs fixing'}</span></div>
          <div class="me-list">
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">In-game name</span><span class="me-row-desc">${escHtml(prof.game_username || 'Not set')}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">UID</span><span class="me-row-desc me-code">${prof.game_uid ? escHtml(prof.game_uid) : 'Not set'}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Weapons</span><span class="me-row-desc">${escHtml(prof.loadout?.primary || 'None')} &middot; ${escHtml(prof.loadout?.secondary || 'None')}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Sect</span><span class="me-row-desc">${escHtml(prof.sect || 'Sectless Wanderer')}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Redeem codes used</span><span class="me-row-desc">${redeemCodesUsed} code${redeemCodesUsed === 1 ? '' : 's'} marked used</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Bio</span><span class="me-row-desc">${escHtml(prof.bio || 'No bio yet.')}</span></span></div>
          </div>
        </section>

        <section class="me-card" id="profile-innerways-card">
          <div class="me-sec-head"><h2>Inner Ways</h2><span class="chip">4 slots</span></div>
          <div class="me-list">
            ${[1, 2, 3, 4].map((n) => {
              const slot = prof.inner_ways?.[`slot_${n}`];
              return `<div class="me-row"><span class="me-row-main"><span class="me-row-title">Slot ${n} &middot; ${escHtml(slot?.name || 'Empty')}</span><span class="me-row-desc">${escHtml(slot?.tier || 'T0')}</span></span></div>`;
            }).join('')}
          </div>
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
            <button type="button" class="btn btn-secondary" id="me-invite-partner" ${partners.length >= PARTNER_LIMIT ? 'disabled' : ''}>${partners.length >= PARTNER_LIMIT ? `Invite a partner (limit reached - ${PARTNER_LIMIT})` : 'Invite a partner'}</button>
            <button type="button" class="btn btn-secondary" id="me-invite-disciple" ${disciples.length >= DISCIPLE_LIMIT ? 'disabled' : ''}>${disciples.length >= DISCIPLE_LIMIT ? `Invite a disciple (limit reached - ${DISCIPLE_LIMIT})` : 'Invite a disciple'}</button>
          </div>
        </section>

        ${vacationCard(prof)}
      </div>
    </div>`;

  function startEditProfile() {
    const host = $('profile-edit-host');
    const basicsCard = $('profile-basics-card');
    const innerCard = $('profile-innerways-card');
    if (!host) return;
    host.hidden = false;
    if (basicsCard) basicsCard.hidden = true;
    if (innerCard) innerCard.hidden = true;
    host.innerHTML = `
      <form id="profile-edit-form" class="me-card" novalidate>
        <div class="me-sec-head"><h2>Edit profile</h2><span class="chip">Inline</span></div>
        <div class="me-grid">
          <section class="me-page">
            <h3 class="me-xs">Basics</h3>
            ${basicsBody(prof, wList)}
          </section>
          <section class="me-page">
            ${innerWaysBody(prof, iList)}
          </section>
        </div>
        <div style="position:sticky;bottom:0;display:flex;justify-content:flex-end;gap:8px;padding:12px 0;background:var(--bg-surface, var(--ds-surface))">
          <button type="button" class="btn btn-secondary" id="profile-edit-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="profile-edit-save">Save profile</button>
        </div>
      </form>`;
    initIcons?.(host);
    wireProfileEditForm(host);
    $('profile-edit-cancel')?.addEventListener('click', () => {
      host.hidden = true;
      host.innerHTML = '';
      if (basicsCard) basicsCard.hidden = false;
      if (innerCard) innerCard.hidden = false;
      $('me-edit-profile')?.focus?.();
    });
    $('profile-edit-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const saveBtn = $('profile-edit-save');
      if (saveBtn) saveBtn.disabled = true;
      const ok = await submitProfileEditForm();
      if (saveBtn) saveBtn.disabled = false;
      return ok;
    });
    $('edit-ign')?.focus();
  }

  const header = pageHeader({
    title: 'Profile',
    primary: {
      label: 'Edit profile',
      id: 'me-edit-profile',
      onClick: () => startEditProfile(),
    },
  });
  if (header) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = 'How other players see you in guilds, events and chat.';
    header.querySelector('.page-header-main')?.appendChild(sub);
    $('profile-header')?.replaceWith(header);
  }

  initIcons?.();

  if (!hasIgn) {
    const ignInput = $('custom-ign-input');
    const username = prefillIgn(State.user && State.user.username);
    $('btn-use-discord-name')?.addEventListener('click', () => {
      if (!ignInput) return;
      ignInput.value = username;
      resetIgnGateError();
      ignInput.focus();
      if (ignInput.setSelectionRange) ignInput.setSelectionRange(ignInput.value.length, ignInput.value.length);
    });
    ignInput?.addEventListener('input', resetIgnGateError);
    $('ign-gate-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const result = validateIgn(ignInput ? ignInput.value : '');
      if (!result.ok) {
        setIgnGateError(result.error);
        if (ignInput) ignInput.focus();
        return;
      }
      await saveIgn(result.value, 'IGN set successfully!');
    });
  }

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
    const onLeave = Boolean(prof.leave_status?.on_leave && !prof.vacation?.on_vacation);
    const ok = await confirmAction({
      title: onLeave ? 'End your leave now?' : 'End your vacation now?',
      body: onLeave ? 'Your guild will see that you are back from leave.' : 'Your guild will see that you are back. You can start a new vacation at any time.',
      confirmLabel: onLeave ? 'End leave' : 'End vacation',
      danger: true,
    });
    if (!ok) return;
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
