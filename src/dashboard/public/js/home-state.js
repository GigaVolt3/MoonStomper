// HOME-W: pure data selection for the Home hub. No DOM access so the
// cards' rules can be unit-tested without a browser.

import { doneCodesLast, isDoneCode } from './code-order.js';
import { isTournamentRunning, isTournamentClosed } from './tournament-state.js';

const KILLED_EVENT_STATUSES = new Set(['cancelled', 'deleted', 'completed']);

function startOfEvent(ev) {
  const raw = ev?.start_time ?? ev?.startTime ?? ev?.timestamp ?? 0;
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function registrationOf(ev) {
  if (ev?.my_registration && typeof ev.my_registration === 'object') return ev.my_registration;
  if (ev?.myStatus != null || ev?.my_status != null) {
    return { status: ev.myStatus ?? ev.my_status, role_selected: ev.myRole ?? ev.my_role };
  }
  return null;
}

function hasLiveSignup(ev) {
  const reg = registrationOf(ev);
  if (!reg) return false;
  const status = String(reg.status || '').toLowerCase();
  return Boolean(status && status !== 'cancelled' && status !== 'declined');
}

/** Tournaments have their own Home section; they never join the events card. */
export function isTournamentEvent(ev) {
  const type = String(ev?.event_type ?? ev?.eventType ?? ev?.type ?? '').toLowerCase();
  return type === 'tournament';
}

function isUsableEvent(ev, now, graceMs) {
  if (isTournamentEvent(ev)) return false;
  const eventStatus = String(ev?.status || '').toLowerCase();
  if (KILLED_EVENT_STATUSES.has(eventStatus)) return false;
  const start = startOfEvent(ev);
  return start > 0 && start >= now - graceMs;
}

/**
 * Every event the member is signed up for, soonest first. Past sessions
 * are skipped after a short grace window so an event that started this
 * evening keeps showing while check-in is open.
 */
export function pickRegisteredEvents(events, now = Date.now(), graceMs = 6 * 60 * 60 * 1000) {
  const list = Array.isArray(events) ? events : [];
  return list
    .filter((ev) => hasLiveSignup(ev) && isUsableEvent(ev, now, graceMs))
    .sort((a, b) => startOfEvent(a) - startOfEvent(b));
}

export function pickNextSignup(events, now = Date.now(), graceMs = 6 * 60 * 60 * 1000) {
  return pickRegisteredEvents(events, now, graceMs)[0] || null;
}

/**
 * Home events carousel order: signed-up events first (soonest first), then
 * upcoming events the member has not joined yet (soonest first), so both
 * kinds rotate through the one small Home card.
 */
export function pickHomeEvents(events, now = Date.now(), graceMs = 6 * 60 * 60 * 1000) {
  const list = Array.isArray(events) ? events : [];
  const upcoming = list.filter((ev) => isUsableEvent(ev, now, graceMs));
  const signedUp = upcoming.filter(hasLiveSignup).sort((a, b) => startOfEvent(a) - startOfEvent(b));
  const notJoined = upcoming.filter((ev) => !hasLiveSignup(ev)).sort((a, b) => startOfEvent(a) - startOfEvent(b));
  return [...signedUp, ...notJoined];
}

/** The tournament that needs attention: live first, then open/upcoming. */
export function pickLiveTournament(tournaments, now = Date.now()) {
  const list = Array.isArray(tournaments) ? tournaments : [];
  const rank = (t) => {
    if (isTournamentRunning(t)) return 0;
    const s = String(t?.status || '').toLowerCase();
    if (s === 'active') return 0;
    if (s === 'open' || s === 'published') return 1;
    if (s === 'upcoming' || s === 'scheduled') return 2;
    return 99;
  };
  const usable = list.filter((t) => rank(t) < 99 && !isTournamentClosed(t, now));
  usable.sort((a, b) => rank(a) - rank(b) || startOfEvent(a) - startOfEvent(b));
  return usable.length ? usable[0] : null;
}

/** Active codes, newest first, limited for the hub card. */
export function latestCodes(codes, limit = 3) {
  const list = Array.isArray(codes) ? codes : [];
  const newestFirst = list
    .filter((code) => String(code?.status || '').toLowerCase() !== 'expired')
    .sort((a, b) => {
      const aTime = Date.parse(a?.addedAt || a?.verifiedAt || '') || Number(a?.firstSeenAt) || 0;
      const bTime = Date.parse(b?.addedAt || b?.verifiedAt || '') || Number(b?.firstSeenAt) || 0;
      return bTime - aTime;
    });
  return doneCodesLast(newestFirst, isDoneCode).slice(0, Math.max(0, limit));
}

/** Wiki pages sorted by their last update, newest first. */
export function topWikiPages(pages, limit = 3) {
  const list = Array.isArray(pages) ? pages : [];
  return list
    .slice()
    .sort((a, b) => {
      const aTime = Date.parse(a?.updated_at || a?.updatedAt || '') || 0;
      const bTime = Date.parse(b?.updated_at || b?.updatedAt || '') || 0;
      return bTime - aTime;
    })
    .slice(0, Math.max(0, limit));
}

/**
 * Four-step rewards progress shared by the Home card and the Flutter hub.
 * `due` is the only state that shows the gold upload button.
 */
export function rewardsProgress({ nameDone = false, approved = false, uploaded = false, claimed = false } = {}) {
  const steps = [Boolean(nameDone), Boolean(approved), Boolean(uploaded), Boolean(claimed)];
  const done = steps.filter(Boolean).length;
  return {
    steps,
    done,
    total: steps.length,
    due: Boolean(approved) && !uploaded,
    complete: done === steps.length,
  };
}

/** A member with no guild and no signups gets the three-step onboarding. */
export function isNewMember({ role = 'user', approvedGuilds = 0, events = [] } = {}) {
  if (String(role) !== 'user') return false;
  if (Number(approvedGuilds) > 0) return false;
  const list = Array.isArray(events) ? events : [];
  return !list.some((ev) => Boolean(registrationOf(ev)));
}

/** Home cache is short-lived: a stale copy is better than a blank hub. */
export function isFreshHomeCache(cache, now = Date.now(), maxAgeMs = 14 * 24 * 60 * 60 * 1000) {
  if (!cache || typeof cache !== 'object') return false;
  const savedAt = Number(cache.savedAt) || 0;
  if (!savedAt) return false;
  return now - savedAt <= maxAgeMs;
}
