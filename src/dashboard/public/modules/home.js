import {
  $, api, State, toast, initIcons, formatBrowserLocalTime, ago,
  escHtml, showUndoToast,
} from '../core.js';
import { navigate, openLoginScreen } from '../app.js';
import {
  pickNextSignup, pickHomeEvents, pickLiveTournament, latestCodes, topWikiPages,
  rewardsProgress, isNewMember, isFreshHomeCache, isTournamentEvent,
} from '../js/home-state.js';
import { isOffline } from '../js/list-state.js';

// HOME-W: one hub for every role. Cards load independently so a single
// failing source never blanks the page (the plan's main risk).

const HOME_CACHE_KEY = 'moonstomper_home_cache_v1';
const CARD_KEYS = ['events', 'rewards', 'tournament', 'codes', 'wiki'];
const LOADERS = {
  events: loadEventsCard,
  rewards: loadRewardsCard,
  tournament: loadTournamentCard,
  codes: loadCodesCard,
  wiki: loadWikiCard,
};

let homeState = null;
let renderSeq = 0;
let evCarouselIndex = 0;
let evCarouselTimer = null;
const EV_ROTATE_MS = 4000;

function emptyState() {
  const out = {};
  for (const key of CARD_KEYS) out[key] = { status: 'loading' };
  return out;
}

function readCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HOME_CACHE_KEY) || 'null');
    return isFreshHomeCache(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(state) {
  const payload = { savedAt: Date.now() };
  if (state.events.status === 'ok' && state.events.data) payload.events = { next: state.events.data.next || null, carousel: state.events.data.carousel || [] };
  if (state.rewards.status === 'ok' && state.rewards.data) payload.rewards = state.rewards.data;
  if (state.tournament.status === 'ok' && state.tournament.data) payload.tournament = { live: state.tournament.data.live || null };
  if (state.codes.status === 'ok' && state.codes.data) payload.codes = { entries: state.codes.data.entries || [] };
  if (state.wiki.status === 'ok' && state.wiki.data) payload.wiki = { pages: state.wiki.data.pages || [] };
  try { localStorage.setItem(HOME_CACHE_KEY, JSON.stringify(payload)); } catch {}
}

function stateFromCache(cache) {
  const state = emptyState();
  if (cache.events) {
    // Drop tournaments saved by older caches: they belong to their own
    // section, not the events card.
    const cachedNext = !isTournamentEvent(cache.events.next) ? (cache.events.next || null) : null;
    const cachedCarousel = (cache.events.carousel?.length ? cache.events.carousel : (cachedNext ? [cachedNext] : [])).filter((ev) => !isTournamentEvent(ev));
    state.events = { status: 'ok', data: { next: cachedNext, carousel: cachedCarousel, items: null }, stale: true };
  }
  if (cache.rewards) state.rewards = { status: 'ok', data: cache.rewards, stale: true };
  if (cache.tournament) state.tournament = { status: 'ok', data: { live: cache.tournament.live || null }, stale: true };
  if (cache.codes) state.codes = { status: 'ok', data: { entries: cache.codes.entries || [] }, stale: true };
  if (cache.wiki) state.wiki = { status: 'ok', data: { pages: cache.wiki.pages || [] }, stale: true };
  return state;
}

async function fetchArray(url, label) {
  const res = await api(url, { silent: true });
  if (!Array.isArray(res)) throw new Error(`Could not load ${label}.`);
  return res;
}

async function loadEventsCard() {
  const events = await fetchArray('/api/user-events', 'your events');
  return { next: pickNextSignup(events), carousel: pickHomeEvents(events), items: events };
}

async function loadTournamentCard() {
  const list = await fetchArray('/api/tournaments', 'tournaments');
  return { live: pickLiveTournament(list) };
}

async function loadCodesCard() {
  const res = await api('/api/codes?status=all', { silent: true });
  if (!res || !Array.isArray(res.codes)) throw new Error('Could not load redeem codes.');
  return { entries: latestCodes(res.codes, 3) };
}

async function loadWikiCard() {
  const pages = await fetchArray('/api/wiki/pages', 'wiki pages');
  return { pages: topWikiPages(pages, 3) };
}

async function loadRewardsCard() {
  const mine = await api('/api/guild-rewards/my-guilds', { silent: true });
  if (!mine || !Array.isArray(mine.guilds)) throw new Error('Could not load your rewards.');
  const approved = mine.guilds.filter((g) => g && g.approved);
  const guild = approved.find((g) => String(g.id) === String(mine.resolvedMainGuildId)) || approved[0] || null;
  if (!guild) {
    return {
      approvedCount: 0, guild: null, nameDone: false, statusKnown: false,
      uploaded: false, claimed: false, membership: null, progress: rewardsProgress({}),
    };
  }

  const guildId = String(guild.id);
  const [plateRes, statusRes] = await Promise.allSettled([
    api('/api/guild-rewards/nameplate', { silent: true }),
    api(`/api/guilds/${encodeURIComponent(guildId)}/activity/my-status`),
  ]);
  const plate = plateRes.status === 'fulfilled' ? plateRes.value : null;
  const status = statusRes.status === 'fulfilled' ? statusRes.value : null;
  const statusKnown = Boolean(status && typeof status === 'object');
  const nameDone = Boolean(plate?.hasNameplate || plate?.nameplate?.ign);
  const uploaded = statusKnown && (Boolean(status.weekly) || (Array.isArray(status.reports) && status.reports.length > 0));
  const claims = statusKnown && Array.isArray(status.claims) ? status.claims : [];
  const claimed = claims.some((cl) => ['not_eligible', 'applied', 'reserved', 'pending_confirmation', 'waitlisted', 'distributed', 'received'].includes(cl.status));
  const progress = rewardsProgress({ nameDone, approved: true, uploaded, claimed });
  return {
    approvedCount: approved.length, guild, nameDone, statusKnown,
    uploaded, claimed, membership: status?.membership || null, progress,
  };
}

function onHomeRoute() {
  return !State.currentPage || State.currentPage === 'home';
}

export async function renderHome() {
  const container = $('page-content');
  if (!container) return;
  const token = ++renderSeq;
  const guest = !State.user;

  const cached = readCache();
  homeState = cached ? stateFromCache(cached) : emptyState();

  if (cached) {
    renderPage();
    if (isOffline()) return;
  } else {
    container.innerHTML = homeSkeletonHtml(guest);
  }

  const activeKeys = guest ? ['codes', 'wiki'] : CARD_KEYS;
  const results = await Promise.allSettled(activeKeys.map((key) => LOADERS[key]()));
  if (token !== renderSeq || !onHomeRoute()) return;

  activeKeys.forEach((key, index) => {
    const result = results[index];
    const previous = homeState[key];
    if (result.status === 'fulfilled') {
      homeState[key] = { status: 'ok', data: result.value };
      return;
    }
    const message = result.reason?.message || 'This card could not load.';
    homeState[key] = previous?.status === 'ok'
      ? { status: 'ok', data: previous.data, stale: true, error: message }
      : { status: 'error', error: message };
  });

  const failedAll = activeKeys.every((key) => homeState[key].status === 'error');
  if (failedAll && !cached) {
    renderPageError();
    return;
  }

  writeCache(homeState);
  renderPage();
}

function renderPageError() {
  const container = $('page-content');
  if (!container) return;
  container.innerHTML = `
    <div class="page-header home-header">
      <div>
        <h1 class="page-header-title">Home</h1>
        <p class="page-header-sub">Here is what is happening in your guild.</p>
      </div>
    </div>
    <div class="card home-card" role="alert">
      <div class="home-card-head">
        <div>
          <span class="home-kicker">Home</span>
          <h2 class="home-card-title" id="home-error-title">Couldn't load your home</h2>
        </div>
      </div>
      <p class="home-card-sub">Check your connection and try again. Your saved data is safe.</p>
      <div class="home-card-actions">
        <button type="button" class="btn btn-secondary" data-home-retry="all">Try again</button>
      </div>
    </div>
  `;
  bindHomeEvents();
  initIcons();
}

function renderPage() {
  const container = $('page-content');
  if (!container) return;
  const guest = !State.user;
  const newMember = !guest && isNewMemberView();
  const header = guest
    ? { title: 'Welcome to MoonStomper', sub: 'Redeem codes and the wiki are open to everyone. Sign in for events and rewards.' }
    : {
        title: `Welcome back, ${State.user?.username || 'Wanderer'}`,
        sub: newMember ? 'Three quick steps to get set up.' : "Here's what needs you this week.",
      };

  let body;
  if (guest) {
    body = `
      <div class="home-grid">
        <div class="home-col">${codesCardHtml()}</div>
        <div class="home-col">${wikiCardHtml()}${signInCardHtml()}</div>
      </div>
    `;
  } else if (newMember) {
    body = `
      <div class="home-grid">
        <div class="home-col">
          ${stepCardHtml(1, 'users', 'Join your guild', 'Search for your guild by name. An admin approves you, usually within a day.', 'Find my guild', 'guild-rewards', true)}
          ${stepCardHtml(2, 'calendar', 'Sign up for an event', 'Pick a role (Tank, Healer, DPS or Substitute) for the next guild event.', 'See events', 'user-events', false)}
          ${stepCardHtml(3, 'book-open', 'Browse the wiki', 'Builds, bosses and weekly guides, searchable and always up to date.', 'Open wiki', 'wiki', false)}
        </div>
        <div class="home-col">${codesCardHtml()}</div>
      </div>
    `;
  } else {
    body = `
      <div class="home-grid">
        <div class="home-col">
          ${eventsCardHtml()}
          ${rewardsCardHtml()}
          ${codesCardHtml()}
        </div>
        <div class="home-col">
          ${tournamentCardHtml()}
          ${wikiCardHtml()}
        </div>
      </div>
    `;
  }

  const offlineNote = isOffline()
    ? '<p class="home-offline-note">Showing saved data while the connection is unavailable.</p>'
    : '';
  container.innerHTML = `
    <div class="page-header home-header">
      <div>
        <h1 class="page-header-title">${escHtml(header.title)}</h1>
        <p class="page-header-sub">${escHtml(header.sub)}</p>
      </div>
    </div>
    ${offlineNote}
    ${body}
  `;
  bindHomeEvents();
  initIcons();
}

function isNewMemberView() {
  const events = homeState?.events;
  const rewards = homeState?.rewards;
  if (events?.status !== 'ok' || rewards?.status !== 'ok') return false;
  if (events.data?.next) return false;
  return isNewMember({
    role: State.user?.role,
    approvedGuilds: rewards.data?.approvedCount || 0,
    events: events.data?.items || [],
  });
}

function cardShell(id, kicker, title, bodyHtml, aside = '') {
  return `
    <section class="card home-card" aria-labelledby="${id}">
      <div class="home-card-head">
        <div class="home-card-heading">
          <span class="home-kicker">${escHtml(kicker)}</span>
          <h2 class="home-card-title" id="${id}">${escHtml(title)}</h2>
        </div>
        ${aside}
      </div>
      ${bodyHtml}
    </section>
  `;
}

function cardErrorHtml(key, id, kicker, title, message) {
  const offline = isOffline();
  return cardShell(id, kicker, title, `
    <div class="home-card-error" role="alert">
      <p>${escHtml(offline ? "You're offline. Reconnect and try again." : message || 'This card could not load.')}</p>
      <button type="button" class="btn btn-secondary btn-sm" data-home-retry="${key}">Try again</button>
    </div>
  `);
}

function cardSkeletonHtml(id, kicker, title) {
  return cardShell(id, kicker, title, `
    <div class="home-card-skeleton" aria-hidden="true">
      <span class="skeleton-block"></span>
      <span class="skeleton-block"></span>
      <span class="skeleton-block"></span>
    </div>
  `);
}

function registrationChip(ev) {
  const reg = ev?.my_registration || {};
  const status = String(reg.status || '').toLowerCase();
  const role = reg.role_selected ? ` as ${reg.role_selected}` : '';
  if (!status || status === 'cancelled' || status === 'declined') {
    return { chipClass: 'chip chip-info', chipLabel: 'Not signed up', signedUp: false };
  }
  if (status === 'waitlist') return { chipClass: 'chip chip-warning', chipLabel: 'On the waitlist', signedUp: true };
  if (status === 'accepted') return { chipClass: 'chip chip-success', chipLabel: `You're in${role}`, signedUp: true };
  if (status === 'tentative') return { chipClass: 'chip chip-info', chipLabel: 'Tentative', signedUp: true };
  return { chipClass: 'chip', chipLabel: 'Signed up', signedUp: true };
}

function eventSlideHtml(ev, stale) {
  const start = formatBrowserLocalTime(ev.start_time || ev.timestamp);
  const { chipClass, chipLabel, signedUp } = registrationChip(ev);
  const participants = Number(ev.participant_count) || 0;
  const capacity = Number(ev.max_participants) || 0;
  const countText = capacity > 0
    ? `${participants} of ${capacity} signed up`
    : `${participants} signed up`;
  const idAttr = escHtml(encodeURIComponent(ev.id));
  return `
    <p class="home-card-sub">${escHtml(start)} · ${escHtml(countText)}</p>
    <div class="home-chips">
      <span class="${chipClass}">${escHtml(chipLabel)}</span>
      ${ev.guild_name ? `<span class="chip">${escHtml(ev.guild_name)}</span>` : ''}
    </div>
    <div class="home-card-actions">
      ${signedUp
        ? `<button type="button" class="btn btn-secondary" data-home-event="${idAttr}">View details</button>
           <button type="button" class="btn btn-ghost" data-home-cancel="${idAttr}">Cancel signup</button>`
        : `<button type="button" class="btn btn-primary" data-home-event="${idAttr}">Sign up</button>`}
    </div>
    ${stale ? '<p class="home-stale-note">Saved from your last visit.</p>' : ''}
  `;
}

function eventsCardHtml() {
  const state = homeState.events;
  if (state.status === 'loading') return cardSkeletonHtml('home-next-title', 'Next event', 'Loading your next event');
  if (state.status === 'error') return cardErrorHtml('events', 'home-next-title', 'Next event', 'Your next event', state.error);

  const list = state.data?.carousel?.length
    ? state.data.carousel
    : (state.data?.next ? [state.data.next] : []);
  const tournamentsLink = '<button type="button" class="btn btn-ghost btn-sm" data-home-nav="user-events?segment=tournaments">Browse tournaments</button>';
  if (!list.length) {
    return cardShell('home-next-title', 'Next event', 'Nothing on your calendar yet', `
      <p class="home-card-sub">Sign up for a guild event and it will show up here with your role.</p>
      <div class="home-card-actions">
        <button type="button" class="btn btn-secondary" data-home-nav="user-events">Browse events</button>
        ${tournamentsLink}
      </div>
    `);
  }

  const [first] = list;
  if (list.length === 1) {
    return cardShell('home-next-title', first.my_registration ? 'Next event' : 'Upcoming event', first.title || 'Guild event', `${eventSlideHtml(first, state.stale)}<div class="home-card-actions">${tournamentsLink}</div>`);
  }

  // Multiple upcoming events (signed-up and not-yet-joined) rotate in this
  // one card: auto-advance every few seconds, transparent arrows on both
  // edges of the card, dots below. See bindHomeEvents for the timer.
  const slides = list.map((ev) => `<div class="home-ev-slide" role="group" aria-label="${escHtml(ev.title || 'Guild event')}">${eventSlideHtml(ev, state.stale)}</div>`).join('');
  const dots = list.map((ev, i) => `<button type="button" class="home-ev-dot${i === 0 ? ' on' : ''}" data-home-ev-dot="${i}" aria-label="Show ${escHtml(ev.title || 'event')}"><span></span></button>`).join('');
  const counter = `<span class="home-ev-count" data-home-ev-count>1 / ${list.length}</span>`;
  return cardShell('home-next-title', 'Your events', first.title || 'Guild event', `
    <div class="home-ev-carousel" data-home-ev-carousel>
      <div class="home-ev-viewport">
        <div class="home-ev-track" data-home-ev-track>${slides}</div>
      </div>
      <button type="button" class="home-ev-arrow home-ev-prev" data-home-ev-prev aria-label="Previous event">‹</button>
      <button type="button" class="home-ev-arrow home-ev-next" data-home-ev-next aria-label="Next event">›</button>
      <div class="home-ev-dots">${dots}</div>
    </div>
    <div class="home-card-actions">${tournamentsLink}</div>
  `, counter);
}

function rewardsCardHtml() {
  const state = homeState.rewards;
  if (state.status === 'loading') return cardSkeletonHtml('home-rewards-title', 'Guild rewards', 'Loading this week');
  if (state.status === 'error') return cardErrorHtml('rewards', 'home-rewards-title', 'Guild rewards', 'Guild rewards', state.error);

  const data = state.data || {};
  const guildName = data.guild?.name || data.guild?.guild_name || 'Your guild';
  if (!data.guild) {
    return cardShell('home-rewards-title', 'Guild rewards', 'Join a guild to earn weekly rewards', `
      <p class="home-card-sub">A guild leader accepts you once. Then upload your weekly screenshot from this card.</p>
      <div class="home-card-actions">
        <button type="button" class="btn btn-secondary" data-home-nav="guild-rewards">Find my guild</button>
      </div>
    `);
  }

  const progress = data.progress || rewardsProgress({});
  const pct = Math.round((progress.done / progress.total) * 100);
  const title = !data.statusKnown
    ? 'Guild rewards are ready to check'
    : progress.complete
      ? 'All four steps are done'
      : data.uploaded
        ? 'Weekly screenshot received'
        : 'Upload your weekly screenshot';
  const nextHint = !data.statusKnown
    ? 'Open rewards to see this week and reserve your item.'
    : progress.complete
      ? 'Your reward choices are on the list for this week.'
      : data.uploaded
        ? (data.claimed ? 'Pick your reward from the list.' : 'Next: reserve the reward you qualify for.')
        : 'The guild members page, full screen. We read your points from it.';

  const action = progress.due
    ? `<button type="button" class="btn btn-primary" data-home-nav="guild-rewards?guild=${escHtml(encodeURIComponent(data.guild.id))}">Upload screenshot</button>`
    : `<button type="button" class="btn btn-secondary" data-home-nav="guild-rewards?guild=${escHtml(encodeURIComponent(data.guild.id))}">Open rewards</button>`;

  return cardShell('home-rewards-title', `Guild rewards · ${guildName}`, title, `
    <p class="home-card-sub">${escHtml(nextHint)}</p>
    <div class="home-progress" role="progressbar" aria-valuenow="${progress.done}" aria-valuemin="0" aria-valuemax="${progress.total}" aria-label="Rewards progress">
      <span class="home-progress-fill" style="width:${pct}%"></span>
    </div>
    <p class="home-progress-label">${progress.done} of ${progress.total} steps done</p>
    <div class="home-card-actions">${action}</div>
    ${state.stale ? '<p class="home-stale-note">Saved from your last visit.</p>' : ''}
  `);
}

function tournamentCardHtml() {
  const state = homeState.tournament;
  if (state.status === 'loading') return cardSkeletonHtml('home-tournament-title', 'Tournament', 'Loading tournaments');
  if (state.status === 'error') return cardErrorHtml('tournament', 'home-tournament-title', 'Tournament', 'Tournament', state.error);

  const live = state.data?.live;
  if (!live) {
    return cardShell('home-tournament-title', 'Tournament', 'No tournament live right now', `
      <p class="home-card-sub">Brackets, standings and rules for every guild tournament live under Events.</p>
      <div class="home-card-actions">
        <button type="button" class="btn btn-secondary" data-home-nav="user-events?segment=tournaments">Browse tournaments</button>
      </div>
    `);
  }

  const status = String(live.status || '').toLowerCase();
  const isLive = status === 'in_progress' || status === 'live' || status === 'active';
  const isPaused = status === 'paused';
  const chipLabel = isLive ? 'Live' : (isPaused ? 'Paused' : 'Registration Open');
  const chipClass = isLive ? 'chip-danger' : (isPaused ? 'chip-warning' : 'chip-success');
  const format = live.tournament_format || '1v1';
  const players = Number(live.participant_count) || 0;
  const matches = Number(live.match_count) || 0;
  const meta = `${format} · ${players} players · ${matches} matches`;
  const mine = (homeState.events?.data?.items || []).find(e => String(e.id) === String(live.id));
  const reg = mine?.my_registration;
  const regLabel = reg && reg.status !== 'declined' ? 'Edit registration' : 'Register';
  return cardShell('home-tournament-title', 'Tournament', live.title || 'Tournament', `
    <p class="home-card-sub">${escHtml(meta)}</p>
    ${live.reward ? `<p class="home-card-sub">Reward: ${escHtml(live.reward)}</p>` : ''}
    <div class="home-card-actions">
      <button type="button" class="btn btn-primary btn-sm" data-home-event="${escHtml(encodeURIComponent(live.id))}">${regLabel}</button>
      <a class="btn btn-secondary" href="/tournament/${encodeURIComponent(live.id)}">View bracket</a>
      <button type="button" class="btn btn-ghost btn-sm" data-home-nav="user-events?segment=tournaments">Browse tournaments</button>
    </div>
    ${state.stale ? '<p class="home-stale-note">Saved from your last visit.</p>' : ''}
  `, `<span class="chip ${chipClass}">${isLive ? '<span class="live-dot" aria-hidden="true"></span> ' : ''}${chipLabel}</span>`);
}

function isNewCode(code) {
  const raw = Date.parse(code?.addedAt || code?.verifiedAt || '') || Number(code?.firstSeenAt) || 0;
  return raw > 0 && Date.now() - raw < 7 * 24 * 60 * 60 * 1000;
}

function codesCardHtml() {
  const state = homeState.codes;
  if (state.status === 'loading') return cardSkeletonHtml('home-codes-title', 'Redeem codes', 'Loading codes');
  if (state.status === 'error') return cardErrorHtml('codes', 'home-codes-title', 'Redeem codes', 'Redeem codes', state.error);

  const entries = state.data?.entries || [];
  const rows = entries.map((code) => `
    <div class="home-code-row">
      <div class="home-code-main">
        <span class="home-code">${escHtml(code.code)}</span>
        ${isNewCode(code) ? '<span class="chip chip-brand">New</span>' : ''}
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-home-copy="${escHtml(code.code)}" aria-label="Copy code ${escHtml(code.code)}">Copy</button>
    </div>
  `).join('');

  return cardShell('home-codes-title', 'Redeem codes', entries.length ? 'Free in-game rewards' : 'No active codes right now', `
    ${entries.length ? `<div class="home-code-list">${rows}</div>` : '<p class="home-card-sub">New codes appear here as soon as they are verified.</p>'}
    <div class="home-card-actions">
      <button type="button" class="home-text-link" data-home-nav="codes">See all codes</button>
    </div>
    ${state.stale ? '<p class="home-stale-note">Saved from your last visit.</p>' : ''}
  `);
}

function updatedLabel(raw) {
  const ts = Date.parse(raw || '');
  if (!Number.isFinite(ts)) return 'Recently updated';
  return `Updated ${ago(ts)}`;
}

function wikiCardHtml() {
  const state = homeState.wiki;
  if (state.status === 'loading') return cardSkeletonHtml('home-wiki-title', 'Fresh in the wiki', 'Loading guides');
  if (state.status === 'error') return cardErrorHtml('wiki', 'home-wiki-title', 'Fresh in the wiki', 'Fresh in the wiki', state.error);

  const pages = state.data?.pages || [];
  if (!pages.length) {
    return cardShell('home-wiki-title', 'Fresh in the wiki', 'The wiki is just getting started', `
      <p class="home-card-sub">Boss mechanics, builds and weekly guides appear here once they are published.</p>
      <div class="home-card-actions">
        <button type="button" class="btn btn-secondary" data-home-nav="wiki">Open wiki</button>
      </div>
    `);
  }
  const rows = pages.map((page) => `
    <button type="button" class="home-wiki-row" data-home-wiki="${escHtml(page.slug || '')}">
      <span class="home-wiki-main">
        <span class="home-wiki-title">${escHtml(page.title || 'Guide')}</span>
        <span class="home-wiki-meta">${escHtml(updatedLabel(page.updated_at))}</span>
      </span>
      <i data-lucide="chevron-right" aria-hidden="true"></i>
    </button>
  `).join('');
  return cardShell('home-wiki-title', 'Fresh in the wiki', 'Guides worth a read', `
    <div class="home-wiki-list">${rows}</div>
    <div class="home-card-actions">
      <button type="button" class="home-text-link" data-home-nav="wiki">Open wiki</button>
    </div>
    ${state.stale ? '<p class="home-stale-note">Saved from your last visit.</p>' : ''}
  `);
}

function signInCardHtml() {
  return cardShell('home-signin-title', 'Account', 'Save your progress', `
    <p class="home-card-sub">Sign in to sign up for events, track your roles and claim guild rewards.</p>
    <div class="home-card-actions">
      <button type="button" class="btn btn-primary" data-home-login>Sign in</button>
    </div>
  `);
}

function stepCardHtml(step, icon, title, body, label, target, primary) {
  return `
    <section class="card home-card home-step-card" aria-labelledby="home-step-${step}">
      <div class="home-step-head">
        <span class="chip chip-brand">Step ${step}</span>
        <i data-lucide="${icon}" aria-hidden="true"></i>
      </div>
      <h2 class="home-card-title" id="home-step-${step}">${escHtml(title)}</h2>
      <p class="home-card-sub">${escHtml(body)}</p>
      <div class="home-card-actions">
        <button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" data-home-nav="${escHtml(target)}">${escHtml(label)}</button>
      </div>
    </section>
  `;
}

function homeSkeletonHtml(guest) {
  const card = `
    <div class="card home-card" aria-hidden="true">
      <div class="home-card-skeleton">
        <span class="skeleton-block"></span>
        <span class="skeleton-block"></span>
        <span class="skeleton-block"></span>
      </div>
    </div>
  `;
  return `
    <div class="page-header home-header">
      <div>
        <h1 class="page-header-title">${guest ? 'Welcome to MoonStomper' : `Welcome back, ${escHtml(State.user?.username || 'Wanderer')}`}</h1>
        <p class="page-header-sub">Loading your home...</p>
      </div>
    </div>
    <div class="home-grid">
      <div class="home-col">${card}${card}</div>
      <div class="home-col">${card}${card}</div>
    </div>
  `;
}

function eventById(id) {
  const items = homeState?.events?.data?.items;
  if (!Array.isArray(items)) return null;
  return items.find((ev) => String(ev.id) === String(id)) || null;
}

async function openEventDetails(id) {
  const ev = eventById(id) || (homeState?.events?.data?.next?.id === id ? homeState.events.data.next : null);
  if (!ev) return;
  try {
    const mod = await import('./userEvents.js');
    await mod.openEventSheet(ev);
  } catch (err) {
    toast(err?.message || 'Could not open this event.', 'error');
    return;
  }
  await refreshCard('events');
}

async function cancelSignup(id) {
  const ev = eventById(id) || (homeState?.events?.data?.next?.id === id ? homeState.events.data.next : null);
  if (!ev) return;
  const res = await api(`/api/user-events/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  if (!res || res.success !== true) {
    toast(res?.error || 'Could not cancel this signup.', 'error');
    return;
  }
  showUndoToast(`Registration cancelled for "${ev.title}".`, () => restoreSignup(ev));
  if (onHomeRoute()) await refreshCard('events');
}

async function restoreSignup(ev) {
  const reg = ev.my_registration || {};
  const body = {
    status: reg.status === 'waitlist' ? 'accepted' : (reg.status || 'accepted'),
    role_selected: reg.role_selected || null,
    form_responses: ev.my_responses || {},
    note: reg.note || '',
    team_id: reg.team_id || null,
    is_healer: !!reg.is_healer,
  };
  const res = await api(`/api/user-events/${encodeURIComponent(ev.id)}/register`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (res && res.success) {
    toast('Registration restored.');
  } else {
    toast(res?.error || 'Could not restore your registration.', 'error');
  }
  if (onHomeRoute()) await refreshCard('events');
}

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    toast(`Copied ${code}.`);
  } catch {
    toast('Could not copy the code. Select it and copy manually.', 'error');
  }
}

async function refreshCard(key) {
  const loader = LOADERS[key];
  if (!loader || !onHomeRoute()) return;
  const previous = homeState[key];
  homeState[key] = { status: 'loading' };
  renderPage();
  try {
    const data = await loader();
    homeState[key] = { status: 'ok', data };
  } catch (err) {
    homeState[key] = previous?.status === 'ok'
      ? { status: 'ok', data: previous.data, stale: true, error: err?.message }
      : { status: 'error', error: err?.message || 'This card could not load.' };
  }
  writeCache(homeState);
  if (!onHomeRoute()) return;
  renderPage();
}

// Home events carousel: rotates through signed-up + upcoming events in the
// one card. Auto-advances every few seconds; transparent edge arrows and
// dots jump manually. Pauses on hover/focus and for reduced-motion users.
function wireEventsCarousel(container) {
  clearInterval(evCarouselTimer);
  evCarouselTimer = null;
  const track = container.querySelector('[data-home-ev-track]');
  if (!track) return;
  const slides = [...track.children];
  if (slides.length < 2) return;
  const titleEl = container.querySelector('#home-next-title');
  const countEl = container.querySelector('[data-home-ev-count]');
  const dots = [...container.querySelectorAll('[data-home-ev-dot]')];
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  const show = (i) => {
    evCarouselIndex = ((i % slides.length) + slides.length) % slides.length;
    track.style.transform = `translateX(-${evCarouselIndex * 100}%)`;
    const label = slides[evCarouselIndex].getAttribute('aria-label');
    if (titleEl && label) titleEl.textContent = label;
    if (countEl) countEl.textContent = `${evCarouselIndex + 1} / ${slides.length}`;
    dots.forEach((d, di) => d.classList.toggle('on', di === evCarouselIndex));
  };
  const start = () => {
    clearInterval(evCarouselTimer);
    if (reduced) return;
    evCarouselTimer = setInterval(() => {
      if (document.hidden || !document.contains(track)) { clearInterval(evCarouselTimer); evCarouselTimer = null; return; }
      show(evCarouselIndex + 1);
    }, EV_ROTATE_MS);
  };
  const restart = () => { show(evCarouselIndex); start(); };

  container.querySelector('[data-home-ev-prev]')?.addEventListener('click', () => { show(evCarouselIndex - 1); start(); });
  container.querySelector('[data-home-ev-next]')?.addEventListener('click', () => { show(evCarouselIndex + 1); start(); });
  dots.forEach((d) => d.addEventListener('click', () => { show(Number(d.getAttribute('data-home-ev-dot')) || 0); start(); }));
  const carousel = container.querySelector('[data-home-ev-carousel]');
  carousel?.addEventListener('mouseenter', () => clearInterval(evCarouselTimer));
  carousel?.addEventListener('mouseleave', start);
  carousel?.addEventListener('focusin', () => clearInterval(evCarouselTimer));
  carousel?.addEventListener('focusout', restart);

  show(evCarouselIndex);
  start();
}

function bindHomeEvents() {
  const container = $('page-content');
  if (!container) return;
  wireEventsCarousel(container);

  container.querySelectorAll('[data-home-retry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-home-retry');
      if (key === 'all') {
        renderHome();
        return;
      }
      refreshCard(key);
    });
  });

  container.querySelectorAll('[data-home-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.getAttribute('data-home-nav')));
  });

  container.querySelectorAll('[data-home-login]').forEach((btn) => {
    btn.addEventListener('click', () => openLoginScreen({ returnPath: '/home', canReturnToCodes: true }));
  });

  container.querySelectorAll('[data-home-event]').forEach((btn) => {
    btn.addEventListener('click', () => openEventDetails(decodeURIComponent(btn.getAttribute('data-home-event'))));
  });

  container.querySelectorAll('[data-home-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => cancelSignup(decodeURIComponent(btn.getAttribute('data-home-cancel'))));
  });

  container.querySelectorAll('[data-home-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copyCode(btn.getAttribute('data-home-copy')));
  });

  container.querySelectorAll('[data-home-wiki]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slug = btn.getAttribute('data-home-wiki');
      navigate(slug ? `wiki?page=${encodeURIComponent(slug)}` : 'wiki');
    });
  });
}
