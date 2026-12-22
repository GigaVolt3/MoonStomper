import { describe, it, expect } from 'vitest';
import { computeGuildClaims } from './guildClaims.js';

describe('computeGuildClaims', () => {
  it('keeps only approved guilds where the user is a member', () => {
    const claims = computeGuildClaims({
      userId: 'u1',
      ownerId: 'owner-1',
      approvedGuildIds: ['g1', 'g2'],
      memberships: [
        { id: 'g1', member: true },
        { id: 'g2', member: false },
        { id: 'g3', member: true },
      ],
    });
    expect(claims).toMatchObject({
      role: 'user',
      sharedGuilds: ['g1'],
      managedGuilds: [],
      allowed: true,
    });
  });

  it('counts only owner and Administrator as managed (ManageGuild stays a plain member)', () => {
    const claims = computeGuildClaims({
      userId: 'u1',
      ownerId: 'owner-1',
      approvedGuildIds: ['g1', 'g2', 'g3'],
      memberships: [
        { id: 'g1', member: true, owner: true },
        { id: 'g2', member: true, admin: true },
        { id: 'g3', member: true, manageGuild: true },
      ],
    });
    expect(claims.role).toBe('server_admin');
    expect(claims.managedGuilds).toEqual(['g1', 'g2']);
    expect(claims.sharedGuilds).toEqual(['g1', 'g2', 'g3']);
    expect(claims.allowed).toBe(true);
  });

  it('denies a non-owner with no approved guild membership', () => {
    const claims = computeGuildClaims({
      userId: 'u1',
      ownerId: 'owner-1',
      approvedGuildIds: [],
      memberships: [{ id: 'g1', member: true, admin: true }],
    });
    expect(claims).toMatchObject({ role: 'user', sharedGuilds: [], managedGuilds: [], allowed: false });
  });

  it('always allows the bot owner', () => {
    const claims = computeGuildClaims({
      userId: 'owner-1',
      ownerId: 'owner-1',
      approvedGuildIds: [],
      memberships: [],
    });
    expect(claims).toMatchObject({ role: 'owner', allowed: true });
  });
});
