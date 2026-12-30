import { describe, it, expect } from 'vitest';
import {
  pickNextSignup, pickHomeEvents,
  pickLiveTournament,
  latestCodes,
  topWikiPages,
  rewardsProgress,
  isNewMember,
  isFreshHomeCache,
} from './home-state.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-13T12:00:00Z');

const event = (over = {}) => ({
  id: 'e1',
  title: 'Guild War',
  status: 'upcoming',
  start_time: NOW + 24 * HOUR,
  ...over,
});

describe('HOME-W next signup', () => {
  it('picks the earliest upcoming registration', () => {
    const late = event({ id: 'late', start_time: NOW + 48 * HOUR });
    const soon = event({ id: 'soon', start_time: NOW + 2 * HOUR });
    const next = pickNextSignup(
      [late, soon],
      NOW,
    );
    expect(next).toBeNull();

    const withRegs = pickNextSignup(
      [
        event({ id: 'late', start_time: NOW + 48 * HOUR, my_registration: { status: 'accepted' } }),
        event({ id: 'soon', start_time: NOW + 2 * HOUR, my_registration: { status: 'waitlist' } }),
      ],
      NOW,
    );
    expect(withRegs?.id).toBe('soon');
  });

  it('ignores other people\'s signups, declined rows and dead events', () => {
    const list = [
      event({ id: 'not-mine' }),
      event({ id: 'declined', my_registration: { status: 'declined' } }),
      event({ id: 'cancelled', status: 'cancelled', my_registration: { status: 'accepted' } }),
      event({ id: 'done', status: 'completed', my_registration: { status: 'accepted' } }),
    ];
    expect(pickNextSignup(list, NOW)).toBeNull();
  });

  it('keeps an event visible during its check-in grace window', () => {
    const live = event({ start_time: NOW - 2 * HOUR, my_registration: { status: 'accepted' } });
    expect(pickNextSignup([live], NOW)?.id).toBe('e1');
  });
});

describe('HOME-W home events carousel order', () => {
  it('puts signed-up events first, then unjoined upcoming ones, soonest first in each group', () => {
    const list = [
      event({ id: 'gvg', title: 'GVG', start_time: NOW + 2 * HOUR }),
      event({ id: 'raid', start_time: NOW + 30 * HOUR, my_registration: { status: 'accepted' } }),
      event({ id: 'war', start_time: NOW + 5 * HOUR, my_registration: { status: 'waitlist' } }),
      event({ id: 'old', start_time: NOW - 30 * HOUR, my_registration: { status: 'accepted' } }),
      event({ id: 'done', status: 'completed', start_time: NOW + HOUR }),
      event({ id: 'past-unjoined', start_time: NOW - 30 * HOUR }),
    ];
    expect(pickHomeEvents(list, NOW).map((e) => e.id)).toEqual(['war', 'raid', 'gvg']);
  });

  it('keeps tournaments out of the events card (they have their own section)', () => {
    const list = [
      event({ id: 'tourny', event_type: 'tournament', start_time: NOW + HOUR, my_registration: { status: 'accepted' } }),
      event({ id: 'raid', start_time: NOW + 2 * HOUR }),
    ];
    expect(pickHomeEvents(list, NOW).map((e) => e.id)).toEqual(['raid']);
    expect(pickNextSignup(list, NOW)).toBeNull();
  });

  it('treats declined/cancelled signups as not joined', () => {
    const list = [
      event({ id: 'declined', start_time: NOW + HOUR, my_registration: { status: 'declined' } }),
      event({ id: 'in', start_time: NOW + 3 * HOUR, my_registration: { status: 'accepted' } }),
    ];
    expect(pickHomeEvents(list, NOW).map((e) => e.id)).toEqual(['in', 'declined']);
    expect(pickNextSignup(list, NOW)?.id).toBe('in');
  });
});

describe('HOME-W live tournament', () => {
  it('prefers in-progress over open and sorts by start', () => {
    const picked = pickLiveTournament([
      { id: 'open', status: 'open', start_time: NOW + HOUR },
      { id: 'live', status: 'in_progress', start_time: NOW },
    ]);
    expect(picked?.id).toBe('live');
  });

  it('falls back to open and ignores completed tournaments', () => {
    expect(pickLiveTournament([{ id: 'fin', status: 'completed' }])).toBeNull();
    expect(pickLiveTournament([{ id: 'open', status: 'open' }])?.id).toBe('open');
    expect(pickLiveTournament([{ id: 'act', status: 'active' }])?.id).toBe('act');
  });

  it('agrees with the tournament list on who can still sign up', () => {
    const old = { id: 'old', status: 'published', start_time: NOW - 72 * HOUR, match_count: 0 };
    const closed = { id: 'closed', status: 'published', start_time: NOW + HOUR, reg_close_time: NOW - HOUR, match_count: 0 };
    const played = { id: 'played', status: 'published', start_time: NOW - 72 * HOUR, match_count: 4 };
    const next = { id: 'next', status: 'published', start_time: NOW + 24 * HOUR, match_count: 0 };
    expect(pickLiveTournament([old, closed], NOW)).toBeNull();
    expect(pickLiveTournament([old, next], NOW).id).toBe('next');
    expect(pickLiveTournament([next, played], NOW).id).toBe('played');
  });
});

describe('HOME-W code and wiki cards', () => {
  it('drops expired codes and keeps the newest three', () => {
    const codes = latestCodes([
      { code: 'OLD', status: 'active', firstSeenAt: 1 },
      { code: 'EXPIRED', status: 'expired', firstSeenAt: 5 },
      { code: 'NEW', status: 'active', firstSeenAt: 999 },
      { code: 'MID', status: 'active', firstSeenAt: 50 },
      { code: 'OLDEST', status: 'active', firstSeenAt: 2 },
    ]);
    expect(codes.map((c) => c.code)).toEqual(['NEW', 'MID', 'OLDEST']);
  });

  it('sorts wiki pages by updated_at descending', () => {
    const pages = topWikiPages([
      { slug: 'a', updated_at: '2026-12-10T00:00:00Z' },
      { slug: 'b', updated_at: '2026-12-12T00:00:00Z' },
      { slug: 'c', updated_at: 'not-a-date' },
    ]);
    expect(pages.map((p) => p.slug)).toEqual(['b', 'a', 'c']);
  });
});

describe('HOME-W rewards and member state', () => {
  it('exposes the upload as due only for an approved guild without a score', () => {
    expect(rewardsProgress({ approved: true }).due).toBe(true);
    expect(rewardsProgress({ approved: true, uploaded: true }).due).toBe(false);
    expect(rewardsProgress({ approved: false }).due).toBe(false);
    const done = rewardsProgress({ nameDone: true, approved: true, uploaded: false, claimed: false });
    expect(done.done).toBe(2);
    expect(done.total).toBe(4);
  });

  it('only flags a plain member with no guild and no signup as new', () => {
    expect(isNewMember({ role: 'user', approvedGuilds: 0, events: [] })).toBe(true);
    expect(isNewMember({ role: 'user', approvedGuilds: 1, events: [] })).toBe(false);
    expect(isNewMember({ role: 'user', approvedGuilds: 0, events: [event({ my_registration: { status: 'accepted' } })] })).toBe(false);
    expect(isNewMember({ role: 'server_admin', approvedGuilds: 0, events: [] })).toBe(false);
  });

  it('rejects empty or expired cache blobs', () => {
    expect(isFreshHomeCache(null)).toBe(false);
    expect(isFreshHomeCache({ savedAt: NOW - 30 * 24 * HOUR }, NOW)).toBe(false);
    expect(isFreshHomeCache({ savedAt: NOW - HOUR }, NOW)).toBe(true);
  });
});
