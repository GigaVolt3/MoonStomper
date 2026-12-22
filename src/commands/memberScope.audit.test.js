import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findGuildMember, fetchMembersByIds } from '../utils/guildMembers.js';
import { parseVacationDuration, MAX_LEAVE_DAYS } from '../utils/vacationScheduler.js';
import { enqueueGuildTask } from '../utils/rosterSync.js';
import { syncMemberRoles } from '../utils/roles.js';
import { isLeaderOrManager } from '../utils/discordUtils.js';

const m = vi.hoisted(() => ({ profile: {}, saved: [] }));
vi.mock('../database/db.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getProfile: () => m.profile,
  saveProfile: (id, data) => { m.saved.push(data); return data; }
}));
const { extendVacation } = await import('../services/vacationService.js');

const DAY = 86400000;
const daysUntil = (date) => Math.round((date - Date.now()) / DAY);
let guildNo = 0;
const guild = (fetch, cached = []) => ({ id: `guild-${++guildNo}`, members: { cache: new Map(cached), fetch } });

beforeEach(() => { m.saved.length = 0; });

describe('member lookups', () => {
  it('reports a departure only when Discord says the user is unknown', async () => {
    const fails = (code) => guild(async () => { throw Object.assign(new Error('x'), { code }); });
    expect(await findGuildMember(fails(10007), '1')).toEqual({ member: null, left: true });
    expect(await findGuildMember(fails(500), '1')).toEqual({ member: null, left: false });
  });

  it('loads members the cache does not hold and remembers who is absent', async () => {
    const fetch = vi.fn(async ({ user }) => new Map(user.filter((id) => id !== '3').map((id) => [id, { id }])));
    const g = guild(fetch, [['1', { id: '1' }]]);
    expect([...(await fetchMembersByIds(g, ['1', '2', '3'])).keys()].sort()).toEqual(['1', '2']);
    await fetchMembersByIds(g, ['1', '3']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('leave dates', () => {
  it('uses the next occurrence of a date without a year', () => {
    const soon = new Date(Date.now() + 40 * DAY);
    const text = soon.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
    expect(Math.abs(daysUntil(parseVacationDuration(text)) - 40)).toBeLessThanOrEqual(1);
  });

  it('understands months and limits the length', () => {
    expect(daysUntil(parseVacationDuration('1 month'))).toBe(30);
    expect(daysUntil(parseVacationDuration('999999 days'))).toBe(MAX_LEAVE_DAYS);
  });

  it('keeps a private reason private when leave is extended', async () => {
    m.profile = { vacation: { on_vacation: true, end_date: new Date().toISOString(), duration_raw: '2 days', reason: 'surgery', is_private: true } };
    expect((await extendVacation('1', 'ann', '3 days')).success).toBe(true);
    expect(JSON.stringify(m.saved[0].leave_status)).not.toContain('surgery');
    expect((await extendVacation('1', 'ann', '10m')).success).toBe(false);
  });
});

describe('server sync', () => {
  it('never runs two tasks of one server at the same time', async () => {
    let active = 0;
    let most = 0;
    const task = async () => {
      active++;
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    };
    await Promise.all([1, 2, 3].map(() => enqueueGuildTask('g', task)));
    expect(most).toBe(1);
  });

  it('changes only managed roles', async () => {
    const roles = { cache: new Map([['x', { id: 'x', name: 'Moderator' }]]), add: vi.fn(async () => {}), remove: vi.fn(async () => {}), set: vi.fn() };
    const list = [];
    const guildRoles = {
      cache: { find: (fn) => list.find(fn) },
      create: async ({ name }) => { const role = { id: `r-${name}`, name }; list.push(role); return role; }
    };
    const member = { roles, user: { tag: 'ann' }, guild: { id: 'g', name: 'G', roles: guildRoles, members: { me: { permissions: { has: () => true }, roles: { highest: { position: 9 } } } } } };
    await syncMemberRoles(member, 'Strategic Sword', 'None');
    expect(roles.set).not.toHaveBeenCalled();
    expect(roles.add).toHaveBeenCalled();
  });
});

describe('manager check', () => {
  const who = (permissions = [], roleNames = []) => ({
    user: { id: '5' },
    member: { permissions: { has: (p) => permissions.includes(p) }, roles: { cache: { some: (fn) => roleNames.map((name) => ({ name })).some(fn) } } }
  });
  it('accepts managers and leaders only', () => {
    expect(isLeaderOrManager(who(['ManageGuild']))).toBe(true);
    expect(isLeaderOrManager(who([], ['Leader']))).toBe(true);
    expect(isLeaderOrManager(who())).toBe(false);
  });
});
