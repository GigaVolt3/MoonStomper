import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'libsql';
import {
  createInviteRecord,
  acceptInviteRecord,
  declineInviteRecord,
  cancelInviteRecord,
  listInvitations,
  invitationLimitFor,
  acceptInviteForParties,
} from './inviteService.js';
import { INVITATIONS_SCHEMA_STATEMENTS } from '../database/schema/features.js';

function makeHarness() {
  const db = new Database(':memory:');
  for (const statement of INVITATIONS_SCHEMA_STATEMENTS) db.exec(statement);
  const profiles = new Map();
  const profile = (id) => {
    if (!profiles.has(id)) profiles.set(id, { username: id, sect: 'None', partners: [], disciples: [] });
    return profiles.get(id);
  };
  const deps = {
    memoryGet: async (sql, args = []) => db.prepare(sql).get(...args),
    memoryAll: async (sql, args = []) => db.prepare(sql).all(...args),
    memoryRun: async (sql, args = []) => {
      const res = db.prepare(sql).run(...args);
      return { rowsAffected: Number(res.changes) || 0 };
    },
    getProfile: (id) => ({ ...profile(id) }),
    saveProfile: (id, data) => {
      const next = { ...profile(id), ...data };
      profiles.set(id, next);
      return next;
    },
    markTableDirty: () => {},
  };
  return { db, profiles, deps, profile };
}

const A = '111111111111111111';
const B = '222222222222222222';
const C = '333333333333333333';

describe('invitation service', () => {
  let h;
  beforeEach(() => { h = makeHarness(); });

  it('persists a pending partner invite for both inboxes', async () => {
    const created = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    expect(created.success).toBe(true);

    const forB = await listInvitations(B, h.deps);
    expect(forB.incoming).toHaveLength(1);
    expect(forB.incoming[0]).toMatchObject({ type: 'partner', status: 'pending' });
    expect(forB.incoming[0].inviter.id).toBe(A);
    expect(forB.counts.incoming).toBe(1);

    const forA = await listInvitations(A, h.deps);
    expect(forA.outgoing).toHaveLength(1);
    expect(forA.outgoing[0].invitee.id).toBe(B);
  });

  it('accepts once, links both profiles and is idempotent', async () => {
    const created = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    const first = await acceptInviteRecord({ inviteId: created.invitation.id, inviteeId: B, deps: h.deps });
    expect(first.success).toBe(true);
    expect(h.profile(A).partners).toEqual([B]);
    expect(h.profile(B).partners).toEqual([A]);

    const second = await acceptInviteRecord({ inviteId: created.invitation.id, inviteeId: B, deps: h.deps });
    expect(second).toMatchObject({ success: true, already: true });
    expect(h.profile(A).partners).toEqual([B]);
  });

  it('rejects a duplicate pending invite', async () => {
    const first = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    expect(first.success).toBe(true);
    const second = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    expect(second).toMatchObject({ success: false, code: 'duplicate' });
  });

  it('enforces the disciple limit of 5', async () => {
    const ids = ['4', '5', '6', '7', '8'].map((d) => d.repeat(18));
    h.profile(A).disciples = ids;
    const created = await createInviteRecord({ type: 'disciple', inviterId: A, inviteeId: C, deps: h.deps });
    expect(created).toMatchObject({ success: false, code: 'limit' });
  });

  it('uses the Velvet Shade 5-partner rule only while every partner is Velvet', () => {
    const velvet = { sect: 'Velvet Shade', partners: [] };
    expect(invitationLimitFor(velvet, 'Velvet Shade', h.deps)).toBe(5);
    expect(invitationLimitFor(velvet, 'Jade Lotus', h.deps)).toBe(1);
    const mixed = { sect: 'Velvet Shade', partners: [C] };
    h.profile(C).sect = 'Jade Lotus';
    expect(invitationLimitFor(mixed, 'Velvet Shade', h.deps)).toBe(1);
    expect(invitationLimitFor({ sect: 'Jade Lotus', partners: [] }, 'Velvet Shade', h.deps)).toBe(1);
  });

  it('expires a stale invite on accept', async () => {
    const created = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    await h.deps.memoryRun('UPDATE user_invitations SET expires_at = ? WHERE id = ?', [Date.now() - 1, created.invitation.id]);
    const result = await acceptInviteRecord({ inviteId: created.invitation.id, inviteeId: B, deps: h.deps });
    expect(result).toMatchObject({ success: false, code: 'expired' });
    const row = await h.deps.memoryGet('SELECT status FROM user_invitations WHERE id = ?', [created.invitation.id]);
    expect(row.status).toBe('expired');
  });

  it('only the invitee can decline and only the sender can cancel', async () => {
    const created = await createInviteRecord({ type: 'disciple', inviterId: A, inviteeId: B, deps: h.deps });
    const wrong = await declineInviteRecord({ inviteId: created.invitation.id, inviteeId: C, deps: h.deps });
    expect(wrong).toMatchObject({ success: false, code: 'forbidden' });
    const cancelled = await cancelInviteRecord({ inviteId: created.invitation.id, inviterId: A, deps: h.deps });
    expect(cancelled.success).toBe(true);
    const after = await declineInviteRecord({ inviteId: created.invitation.id, inviteeId: B, deps: h.deps });
    expect(after).toMatchObject({ success: false, code: 'cancelled' });
  });

  it('does not revive a cancelled or expired invite through its old DM button', async () => {
    const created = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    await cancelInviteRecord({ inviteId: created.invitation.id, inviterId: A, deps: h.deps });
    const result = await acceptInviteForParties({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    expect(result).toMatchObject({ success: false, code: 'not_found', error: 'This invitation is no longer valid.' });
    expect(h.profile(A).partners).toEqual([]);
  });

  it('rejects an old DM accept when no pending row exists', async () => {
    const result = await acceptInviteForParties({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    expect(result).toMatchObject({ success: false, code: 'not_found', error: 'This invitation is no longer valid.' });
    expect(h.profile(A).partners).toEqual([]);
    const rows = await h.deps.memoryAll('SELECT status FROM user_invitations');
    expect(rows).toEqual([]);
  });

  it('resolves DM buttons strictly by invitation id when present', async () => {
    const created = await createInviteRecord({ type: 'partner', inviterId: A, inviteeId: B, deps: h.deps });
    await cancelInviteRecord({ inviteId: created.invitation.id, inviterId: A, deps: h.deps });
    const result = await acceptInviteForParties({ type: 'partner', inviterId: A, inviteeId: B, inviteId: created.invitation.id, deps: h.deps });
    expect(result).toMatchObject({ success: false, code: 'cancelled' });
    expect(h.profile(A).partners).toEqual([]);
    const missing = await acceptInviteForParties({ type: 'partner', inviterId: A, inviteeId: B, inviteId: 'no-such-id', deps: h.deps });
    expect(missing).toMatchObject({ success: false, code: 'not_found', error: 'This invitation is no longer valid.' });
  });
});
