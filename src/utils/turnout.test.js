import { describe, it, expect } from 'vitest';
import { participantsInState, turnoutSummary } from './turnout.js';

const participants = [
  { user_id: 'u1', status: 'accepted', approval_status: 'approved' },
  { user_id: 'u2', status: 'accepted' },
  { user_id: 'u3', status: 'accepted', approval_status: 'pending' },
  { user_id: 'u4', status: 'waitlist', approval_status: 'pending' },
  { user_id: 'u5', status: 'tentative' },
  { user_id: 'u6', status: 'late' },
  { user_id: 'u7', status: 'absent' }
];

describe('participantsInState named states', () => {
  it("'approved' counts signed-up rows whose approval is approved (default fallback)", () => {
    expect(participantsInState(participants, 'approved').map(p => p.user_id)).toEqual(['u1', 'u2']);
  });

  it("'accepted' counts every signed-up row regardless of approval", () => {
    expect(participantsInState(participants, 'accepted').map(p => p.user_id)).toEqual(['u1', 'u2', 'u3']);
  });

  it("'pending' counts rows awaiting approval, regardless of row status", () => {
    expect(participantsInState(participants, 'pending').map(p => p.user_id)).toEqual(['u3', 'u4']);
  });

  it("'all' returns the roster untouched", () => {
    expect(participantsInState(participants, 'all')).toBe(participants);
  });

  it("per-status shapes serve the tournament card (waitlist/tentative/late/absent)", () => {
    expect(participantsInState(participants, 'waitlist').map(p => p.user_id)).toEqual(['u4']);
    expect(participantsInState(participants, 'tentative').map(p => p.user_id)).toEqual(['u5']);
    expect(participantsInState(participants, 'late').map(p => p.user_id)).toEqual(['u6']);
    expect(participantsInState(participants, 'absent').map(p => p.user_id)).toEqual(['u7']);
  });

  it('fails closed on an unknown state name', () => {
    expect(() => participantsInState(participants, 'maybe')).toThrow("Unknown turnout state 'maybe'");
  });

  it('is null-safe', () => {
    expect(participantsInState(null, 'all')).toEqual([]);
    expect(participantsInState(null, 'approved')).toEqual([]);
  });
});

describe('turnoutSummary', () => {
  it('carries every named count in one object', () => {
    expect(turnoutSummary(participants)).toEqual({
      accepted: 3,
      approved: 2,
      pending: 2,
      all: 7,
      waitlist: 1,
      tentative: 1,
      late: 1,
      absent: 1,
      declined: 0
    });
  });

  it('is null-safe', () => {
    expect(turnoutSummary(null).all).toBe(0);
  });
});
