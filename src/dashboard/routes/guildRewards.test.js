import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
db.prepare('INSERT OR REPLACE INTO guild_approval (guild_id, guild_name, status, approved_by, modules, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
  'guild-1', 'Guild One', 'approved', 'admin1', '{}', Date.now(),
);
db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)').run(
  'u1', 'player1', JSON.stringify({ game_username: 'Volt-Z', game_uid: '0019608928' }), Date.now(),
);
const express = (await import('express')).default;
const { registerGuildRewardRoutes } = await import('./src/dashboard/routes/guildRewards.js');
const R = await import('./src/database/rewardDb.js');
const { buildAnnouncementPayload, buildMembershipRequestNotice } = await import('./src/services/rewardDiscordService.js');
const { saveExtractorReport } = await import('./src/database/guildActivityDb.js');
const crypto = await import('node:crypto');
const assert = (cond, code, extra) => { if (!cond) { console.error('assert failed', code, extra || ''); process.exit(code); } };

const G = 'guild-1';
R.saveWeeklyConsensusRows(G, '2026-W01', [
  { user_id: 'u1', ign_registered: 'Volt-Z', position: 'Army Breaker', level: 100, last_week_activity: 6100, hero_realm_clears: 2, activity_rank: 1 },
  { user_id: 'u2', ign_registered: 'Mei', position: 'Guild Steward', level: 100, last_week_activity: 5000, hero_realm_clears: 2, activity_rank: 2 },
], 'admin1');
R.lockWeeklySnapshot(G, '2026-W01', 'admin1');
R.requestGuildMembership(G, 'u1', 'Volt-Z', 'u1');
R.reviewGuildMembership(G, 'u1', { approve: true }, 'admin1', 'admin');
R.requestGuildMembership(G, 'u2', 'Mei', 'u2');
R.reviewGuildMembership(G, 'u2', { approve: true }, 'admin1', 'admin');

// Announcement payload pure-builder check: every reward listed with its
// requirement and how many are left, and registration is a website link
// (upload screenshot + OCR), never a direct Discord claim.
const payload = buildAnnouncementPayload({
  campaign: { id: 'c1', title: 'Weekly', week_key: '2026-W01', status: 'open', description: null, closes_at: 1767225600000 },
  registerUrl: 'https://example.test',
  perItem: [{ item: { id: 'i1', name: 'Pack', quantity: 2, status: 'active', criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: 5000 }] } }, counts: { reserved: 1 }, reservedNames: [{ ign: 'Volt-Z', status: 'reserved' }], remaining: 1 }],
});
assert(payload.embeds[0].data.fields.length === 1, 30);
assert(payload.embeds[0].data.fields[0].name === 'Pack — 1 left', 310, JSON.stringify(payload.embeds[0].data.fields[0]));
assert(payload.embeds[0].data.fields[0].value.includes('Requirement: last week activity >= 5000'), 311, payload.embeds[0].data.fields[0].value);
assert(payload.embeds[0].data.fields[0].value.includes('Left: **1** of 2'), 312, payload.embeds[0].data.fields[0].value);
assert(payload.embeds[0].data.description.includes('upload your guild screenshot'), 313, payload.embeds[0].data.description);
// Applied/registered website picks count against "left" even before lock.
const appliedPayload = buildAnnouncementPayload({
  campaign: { id: 'c2', title: 'Weekly', week_key: '2026-W01', status: 'open', description: null, closes_at: 1767225600000 },
  registerUrl: 'https://example.test',
  perItem: [{ item: { id: 'i2', name: 'Chest', quantity: 5, status: 'active', criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: 5000 }] } }, counts: { applied: 2, waitlisted: 2 }, registered: 4, remaining: 1, reservedNames: [{ ign: 'Mei', status: 'applied', queue_kind: 'applied' }, { ign: 'Rin', status: 'waitlisted', queue_kind: 'standby' }] }],
});
assert(appliedPayload.embeds[0].data.fields[0].value.includes('Left: **1** of 5 · 4 registered'), 314, appliedPayload.embeds[0].data.fields[0].value);
assert(appliedPayload.embeds[0].data.fields[0].value.includes('\u25b0\u25b0\u25b0\u25b0\u25b1 4/5'), 315, appliedPayload.embeds[0].data.fields[0].value);
assert(appliedPayload.embeds[0].data.fields[0].value.includes("Standby/waitlist:"), 316, appliedPayload.embeds[0].data.fields[0].value);
assert(appliedPayload.embeds[0].data.fields[0].value.includes("Rin"), 317, appliedPayload.embeds[0].data.fields[0].value);
assert(!appliedPayload.embeds[0].data.fields[0].value.includes("Mei"), 318, appliedPayload.embeds[0].data.fields[0].value);
const linkBtn = payload.components[0].components[0].data;
assert(linkBtn.style === 5 && !linkBtn.custom_id && linkBtn.url === 'https://example.test/#guild-rewards', 31, JSON.stringify(linkBtn));
const notice = buildMembershipRequestNotice({ guildId: 'g-1', userId: 'u-1', guildName: 'Midnight Blades', requesterName: 'Player One', ign: 'Volt-Z' });
assert(notice.content.startsWith('**New guild membership request') && notice.content.includes('Volt-Z'), 70);
assert(notice.components[0].components[0].data.custom_id === 'membership_review:g-1:u-1:accept'
  && notice.components[0].components[1].data.custom_id === 'membership_review:g-1:u-1:reject', 71);

const app = express();
app.use(express.json());
const requireAuth = (req, res, next) => { req.user = JSON.parse(req.headers['x-test-user'] || '{"userId":"u1","role":"user"}'); next(); };
const requireGuildAccess = (req, res, next) => {
  req.user = JSON.parse(req.headers['x-admin-user'] || '{"userId":"u1","role":"user"}');
  if (req.user.role === 'owner') return next();
  if (req.user.role === 'server_admin' && (req.user.managedGuilds || []).includes(req.params.guildId)) return next();
  return res.status(403).json({ error: 'forbidden' });
};
const optionalAuth = (req, res, next) => { if (req.headers['x-test-user']) req.user = JSON.parse(req.headers['x-test-user']); next(); };
registerGuildRewardRoutes(app, { requireAuth, optionalAuth, requireGuildAccess, getClientInstance: () => null });
const server = app.listen(0);
const port = server.address().port;
const base = 'http://127.0.0.1:' + port + '/api/guilds/' + G;
const asPlayer = (uid) => ({ 'x-test-user': JSON.stringify({ userId: uid, role: 'user', sharedGuilds: [G] }) });
const asAdmin = () => ({ 'x-admin-user': JSON.stringify({ userId: 'admin1', role: 'server_admin', managedGuilds: [G] }) });
const j = async (path, opts = {}) => {
  const res = await fetch(base + path, opts);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data };
};

// Overview (player).
let r = await j('/activity/overview?week=2026-W01', { headers: asPlayer('u1') });
assert(r.status === 200 && r.data.rows.length === 2, 2, JSON.stringify(r.data));

// Create + open campaign (admin).
r = await j('/rewards/campaigns', { method: 'POST', headers: { ...asAdmin(), 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Weekly Pack', weekKey: '2026-W01', items: [{ name: 'Pack A', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 5000 }] } }] }) });
assert(r.status === 201, 3, JSON.stringify(r.data));
const campaignId = r.data.campaign.id;
const itemId = r.data.items[0].id;
// Draft campaigns are invisible to regular members until opened.
{
  const draftList = await j('/rewards/campaigns', { headers: asPlayer('u1') });
  assert(draftList.status === 200 && !draftList.data.campaigns.some((c) => c.id === campaignId), 43, JSON.stringify(draftList.data));
}
r = await j('/rewards/campaigns/' + campaignId + '/open', { method: 'POST', headers: asAdmin() });
assert(r.status === 200 && r.data.campaign.status === 'open', 4, JSON.stringify(r.data));

// Event start/end are editable for the whole round (guild rewards only).
{
  const opensAt = Date.now() - 3600000;
  const closesAt = Date.now() + 7 * 24 * 3600000;
  const patchRes = await j('/rewards/campaigns/' + campaignId, {
    method: 'PATCH',
    headers: { ...asAdmin(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ opensAt, closesAt }),
  });
  assert(patchRes.status === 200 && patchRes.data.campaign.opens_at === opensAt && patchRes.data.campaign.closes_at === closesAt, 308, JSON.stringify(patchRes.data));
  const badRes = await j('/rewards/campaigns/' + campaignId, {
    method: 'PATCH',
    headers: { ...asAdmin(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ opensAt: closesAt, closesAt: opensAt }),
  });
  assert(badRes.status === 400, 314, JSON.stringify(badRes.data));
}

// Claims: u1 reserved, u2 waitlisted.
r = await j('/rewards/claims', { method: 'POST', headers: { ...asPlayer('u1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId, itemId }) });
assert(r.status === 201 && r.data.claim.status === 'reserved', 5, JSON.stringify(r.data));
// A player without a complete profile is locked out; give u2 one just for the claim.
r = await j('/rewards/claims', { method: 'POST', headers: { ...asPlayer('u2'), 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId, itemId }) });
assert(r.status === 403 && r.data.code === 'PROFILE_INCOMPLETE', 304, JSON.stringify(r.data));
db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)').run(
  'u2', 'player2', JSON.stringify({ game_username: 'Player-Two', game_uid: '0011223344' }), Date.now(),
);
r = await j('/rewards/claims', { method: 'POST', headers: { ...asPlayer('u2'), 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId, itemId }) });
assert(r.status === 201 && r.data.claim.status === 'waitlisted', 6, JSON.stringify(r.data));
// Opt-out: only the owner can withdraw, and the player can tick it again later.
{
  const u2ClaimId = r.data.claim.id;
  const other = await j('/rewards/claims/' + u2ClaimId + '/withdraw', { method: 'POST', headers: { ...asPlayer('u1'), 'Content-Type': 'application/json' }, body: '{}' });
  assert(other.status === 404, 305, JSON.stringify(other.data));
  const out = await j('/rewards/claims/' + u2ClaimId + '/withdraw', { method: 'POST', headers: { ...asPlayer('u2'), 'Content-Type': 'application/json' }, body: '{}' });
  assert(out.status === 200 && out.data.claim.status === 'released' && out.data.claim.release_reason === 'self_withdrawn', 306, JSON.stringify(out.data));
  const again = await j('/rewards/claims', { method: 'POST', headers: { ...asPlayer('u2'), 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId, itemId }) });
  assert(again.status === 201 && again.data.claim.status === 'waitlisted', 307, JSON.stringify(again.data));
}
db.prepare('DELETE FROM profiles WHERE user_id = ?').run('u2');

// Schedule create + generate (admin).
r = await j('/rewards/schedules', { method: 'POST', headers: { ...asAdmin(), 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Weekly', recurrence_type: 'weekly', timezone: 'UTC', start_at: '2026-01-05T10:00:00Z', items: [{ name: 'Pack', quantity: 1, criteria: { conditions: [{ field: 'level', op: '>=', value: 100 }] } }] }) });
assert(r.status === 201, 7, JSON.stringify(r.data));
const firstScheduleId = r.data.schedule.id;
// The round is judged on an earlier week, whose uploads close during this one.
// Saved points for the last weeks keep the result the same on every weekday.
{
  const { submissionWeekAt, shiftWeekKey } = await import('./src/services/rewardEngine.js');
  for (const back of [1, 2, 3]) {
    const week = shiftWeekKey(submissionWeekAt(new Date()), -back);
    R.saveWeeklyConsensusRows(G, week, [{ user_id: 'u1', ign_registered: 'Volt-Z', level: 100, last_week_activity: 6100 }], 'admin1');
    R.lockWeeklySnapshot(G, week, 'admin1');
  }
}
r = await j('/rewards/schedules/' + r.data.schedule.id + '/generate', { method: 'POST', headers: asAdmin() });
assert(r.status === 200 && r.data.generated.length === 1 && !r.data.reason, 8, JSON.stringify(r.data));
// Asking again explains why nothing happened.
r = await j('/rewards/schedules/' + firstScheduleId + '/generate', { method: 'POST', headers: asAdmin() });
assert(r.status === 200 && r.data.generated.length === 0 && r.data.reason === 'exists' && r.data.message.includes('already created'), 81, JSON.stringify(r.data));

// Nameplate endpoint: identity comes from the registered profile.
{
  const npRes = await fetch(base.replace('/api/guilds/' + G, '/api/guild-rewards/nameplate'), { headers: asPlayer('u1') });
  const np = await npRes.json();
  assert(npRes.status === 200 && np.nameplate.ign === 'Volt-Z' && np.nameplate.uid === '0019608928', 28, JSON.stringify(np));
}

// Main guild selection + membership approval lifecycle via API.
{
  const rootBase = base.replace('/api/guilds/' + G, '/api/guild-rewards');
  let mgRes = await fetch(rootBase + '/my-guilds', { headers: asPlayer('u1') });
  let mg = await mgRes.json();
  assert(mgRes.status === 200 && mg.guilds.some((g) => g.id === G) && mg.guilds.find((g) => g.id === G).approved === true && mg.guilds.find((g) => g.id === G).joined === true && mg.guilds.find((g) => g.id === G).leader === false, 31, JSON.stringify(mg));
  mgRes = await fetch(rootBase + '/main-guild', { method: 'POST', headers: { ...asPlayer('u1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: G }) });
  mg = await mgRes.json();
  assert(mgRes.status === 200 && mg.mainGuildId === G, 32, JSON.stringify(mg));
  mgRes = await fetch(rootBase + '/main-guild', { method: 'POST', headers: { ...asPlayer('u1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: '999999999' }) });
  assert(mgRes.status === 403, 33, 'main-guild outside user guild list must be forbidden');

  let mr = await j('/activity/membership', { headers: asPlayer('u3') });
  assert(mr.data.membership.status === 'none', 34, JSON.stringify(mr.data));
  mr = await j('/activity/membership/request', { method: 'POST', headers: { ...asPlayer('u3'), 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
  assert(mr.status === 201 && mr.data.membership.status === 'pending', 35, JSON.stringify(mr.data));
  mr = await j('/rewards/memberships?status=pending', { headers: asAdmin() });
  assert(mr.data.memberships.some((m) => m.user_id === 'u3'), 36, JSON.stringify(mr.data));
  mr = await j('/rewards/memberships/u3/review', { method: 'POST', headers: { ...asAdmin(), 'Content-Type': 'application/json' }, body: JSON.stringify({ approve: true }) });
  assert(mr.status === 200 && mr.data.membership.status === 'approved', 37, JSON.stringify(mr.data));
  mr = await j('/activity/membership', { headers: asPlayer('u3') });
  assert(mr.data.membership.approved === true, 38, JSON.stringify(mr.data));
  // Same Discord server is not the same guild: a never-accepted user sees no rewards and cannot claim.
  const outsiderList = await j('/rewards/campaigns', { headers: asPlayer('u-outsider') });
  assert(outsiderList.status === 200 && outsiderList.data.campaigns.length === 0 && outsiderList.data.membershipStatus === 'none', 301, JSON.stringify(outsiderList.data));
  const outsiderOverview = await j('/activity/overview', { headers: asPlayer('u-outsider') });
  assert(outsiderOverview.status === 200 && outsiderOverview.data.rows.length === 0, 302, JSON.stringify(outsiderOverview.data));
  const outsiderClaim = await j('/rewards/claims', { method: 'POST', headers: { ...asPlayer('u-outsider'), 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId: 'x', itemId: 'y' }) });
  assert(outsiderClaim.status === 403 && outsiderClaim.data.code === 'NOT_GUILD_MEMBER', 303, JSON.stringify(outsiderClaim.data));
}

// Owner-only DM with Accept/Reject buttons when a fresh request arrives.
{
  const sent = [];
  const channelSent = [];
  const fakeChannel = { id: 'chan-1', isTextBased: () => true, send: async (payload) => { channelSent.push(payload); } };
  const fakeOwner = { id: 'owner-9', send: async (payload) => { sent.push(payload); } };
  const fakeGuild = { id: G, name: 'Guild One', ownerId: 'owner-9', systemChannel: fakeChannel, channels: { cache: new Map([['chan-1', fakeChannel]]) } };
  const fakeClient = { isDummy: false, guilds: { cache: new Map([[G, fakeGuild]]) }, channels: { cache: new Map([['chan-1', fakeChannel]]) }, users: { cache: new Map([['owner-9', fakeOwner]]), fetch: async () => fakeOwner } };
  const notifApp = express();
  notifApp.use(express.json());
  registerGuildRewardRoutes(notifApp, { requireAuth, requireGuildAccess, getClientInstance: () => fakeClient });
  const notifServer = notifApp.listen(0);
  const notifBase = 'http://127.0.0.1:' + notifServer.address().port + '/api/guilds/' + G;
  const notifRes = await fetch(notifBase + '/activity/membership/request', { method: 'POST', headers: { ...asPlayer('u4'), 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
  assert(notifRes.status === 201, 72, String(notifRes.status));
  assert(channelSent.length === 0, 73, 'membership request must not go to a server channel');
  assert(sent.length === 1 && sent[0].content.startsWith('**New guild membership request')
    && sent[0].components?.[0]?.components?.length === 2, 74, JSON.stringify(sent));
  notifServer.close();
}

// Roster: accepted screenshot rows incl. unregistered members + footer counts.
{
  saveExtractorReport({
    week_key: '2026-W01', source: 'website', image_sha256: 'roster-hash-1',
    page: { activity_kind: 'weekly_current', members_footer: '79/80', members_current: 79, members_total: 80, apprentice_footer: '20/20', apprentice_current: 20, apprentice_total: 20, footer_raw: 'Members79/80 Apprentice20/20' },
    rows: [
      { row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u1', matched_name: 'Volt-Z', matched_uid: '0019608928', position: 'Army Breaker', level: 100, online_status: 'Online', online_raw: 'Online', activity_kind: 'weekly_current', activity_value: 4155, weekly_activity_table: 4155, hero_realm_clears: 2, is_selected: true, card: { name: 'Volt-Z', guild_name: 'Midnight Blades', position: 'Army Breaker', avatar_level: 100, region: 'Southeast Asia', language: 'English', days_joined_days: 286, weekly_activity_current: 4155, weekly_treasure_tokens: 2590, total_treasure_tokens: 130305, weekly_clears: 2, last_week_clears: 3, skyward_bond: null, highest_floor: 19 }, flags: [] },
      { row_index: 1, name_raw: 'GhostPlayer', matched_user_id: null, matched_name: null, position: 'Apprentice', level: 89, online_status: 'Online', online_raw: 'Online', activity_kind: 'weekly_current', activity_value: 850, weekly_activity_table: 850, hero_realm_clears: 0, is_selected: false, card: null, flags: [] },
    ],
  }, { guildId: G, submittedBy: 'u1', status: 'accepted' });
  const ro = await j('/activity/roster?week=2026-W01', { headers: asAdmin() });
  assert(ro.status === 200, 80, JSON.stringify(ro.data));
  const ghost = ro.data.members.find((m) => m.ign === 'GhostPlayer');
  assert(!ghost, 81, 'unregistered players must be filtered out: ' + JSON.stringify(ro.data.members));
  assert(ro.data.members.every((m) => m.registered && m.user_id), 81, JSON.stringify(ro.data.members));
  const volt = ro.data.members.find((m) => m.user_id === 'u1');
  assert(volt && volt.card?.guild_name === 'Midnight Blades' && volt.card?.highest_floor === 19 && volt.card?.total_treasure_tokens === 130305, 82, JSON.stringify(volt));
  assert(ro.data.footer?.members_current === 79 && ro.data.footer?.apprentice_current === 20 && ro.data.footer?.apprentice_total === 20, 83, JSON.stringify(ro.data.footer));
  assert(ro.data.guild_name === 'Midnight Blades' && ro.data.counts.unregistered === 0, 84, JSON.stringify(ro.data.counts));
  assert(ro.data.stats && ro.data.stats.total_seen === 1 && ro.data.stats.card_profiles === 1
    && ro.data.stats.max_highest_floor === 19 && ro.data.stats.weekly_tokens_total === 2590
    && ro.data.stats.positions.some((p) => p.name === 'Army Breaker'), 86, JSON.stringify(ro.data.stats));
  const roPlayer = await j('/activity/roster?week=2026-W01', { headers: asPlayer('u1') });
  assert(roPlayer.status === 403, 85, String(roPlayer.status));
}

// Admin advanced roster: all readable names + period history.
{
  const adv = await j('/activity/roster/advanced?period=weekly&week=2026-W01', { headers: asAdmin() });
  assert(adv.status === 200 && adv.data.players.some((p) => p.ign === 'GhostPlayer' && !p.registered)
    && adv.data.players.some((p) => p.ign === 'Volt-Z' && p.registered), 92, JSON.stringify(adv.data.players));
  const overall = await j('/activity/roster/advanced?period=overall', { headers: asAdmin() });
  assert(overall.status === 200 && overall.data.period === 'overall'
    && overall.data.players.every((p) => Array.isArray(p.history)) && overall.data.weeks.includes('2026-W01'), 93, JSON.stringify(overall.data).slice(0, 400));
  const cleanAdv = await j('/activity/roster/advanced?period=weekly&include_all=0', { headers: asAdmin() });
  assert(cleanAdv.status === 200 && cleanAdv.data.players.every((p) => p.verified)
    && !cleanAdv.data.players.some((p) => p.ign === 'GhostPlayer'), 95, JSON.stringify(cleanAdv.data.players));
  const deniedAdv = await j('/activity/roster/advanced?period=weekly', { headers: asPlayer('u1') });
  assert(deniedAdv.status === 403, 94, String(deniedAdv.status));
}

// Public Guild Overview: anonymous, approved guild only, no private IDs.
{
  const pubBase = base.replace('/api/guilds/' + G, '/api/public/guilds/' + G);
  const pub = await fetch(pubBase + '/roster?week=2026-W01');
  const pubData = await pub.json();
  assert(pub.status === 200 && pubData.members.length >= 1 && ['Guild One', 'Midnight Blades'].includes(pubData.guild_name), 87, JSON.stringify(pubData).slice(0, 400));
  assert(pubData.members.every((m) => !('user_id' in m) && !('matched_uid' in m) && !('membership_status' in m)), 88, JSON.stringify(pubData.members[0]));
  assert(pubData.members.some((m) => m.ign === 'Volt-Z' && m.verified === true), 96, JSON.stringify(pubData.members));
  const ghostPub = pubData.members.find((m) => m.ign === 'GhostPlayer');
  assert(ghostPub && ghostPub.verified === false && ghostPub.card === null && ghostPub.level === 89, 97, JSON.stringify(pubData.members));
  assert(pubData.stats.registered === 1 && pubData.stats.total_seen === pubData.members.length && pubData.counts.unregistered >= 1, 98, JSON.stringify(pubData.stats));
  assert(pubData.stats && pubData.stats.total_seen >= 1 && !('approved_members' in pubData.stats), 89, JSON.stringify(pubData.stats));
  // The admin asks first, so a leak through the shared roster cache would show.
  const askAs = async (user) => (await (await fetch(pubBase + '/roster?week=2026-W01', user ? { headers: { 'x-test-user': JSON.stringify(user) } } : {})).json()).canManage;
  assert(await askAs({ userId: 'a1', role: 'server_admin', managedGuilds: [G] }) === true, 101, 'admin of this guild');
  assert(await askAs({ userId: 'o1', role: 'owner' }) === true, 102, 'bot owner');
  assert(await askAs(null) === false, 103, 'guest');
  assert(await askAs({ userId: 'u1', role: 'user', managedGuilds: [G] }) === false, 104, 'member');
  assert(await askAs({ userId: 'a2', role: 'server_admin', managedGuilds: ['other'] }) === false, 105, 'admin of another guild');
  const missing = await fetch(base.replace('/api/guilds/' + G, '/api/public/guilds/nope') + '/roster');
  assert(missing.status === 404, 90, String(missing.status));
}

// Admin player data view: seeded u1 is approved, appears with evidence.
{
  const pr = await j('/activity/players?week=2026-W01', { headers: asAdmin() });
  assert(pr.status === 200 && pr.data.players.some((p) => p.user_id === 'u1' && p.membershipStatus === 'approved' && typeof p.evidence === 'object'), 39, JSON.stringify(pr.data).slice(0, 400));
  const u1Row = pr.data.players.find((p) => p.user_id === 'u1');
  assert(u1Row.evidence.ownUpload === true && typeof u1Row.evidence.ownVerified === 'boolean', 99, JSON.stringify(u1Row.evidence));
  const det = await j('/activity/players/u1/detail?week=2026-W01', { headers: asAdmin() });
  assert(det.status === 200 && det.data.player && det.data.player.user_id === 'u1' && Array.isArray(det.data.reports), 40, JSON.stringify(det.data).slice(0, 400));
  const hist = await j('/activity/players/u1/history?weeks=8', { headers: asAdmin() });
  assert(hist.status === 200 && hist.data.summary && Array.isArray(hist.data.weeks) && hist.data.weeks.length >= 1 && typeof hist.data.weeks[0].own_screenshot === 'boolean', 60, JSON.stringify(hist.data).slice(0, 400));
  const histPlayer = await j('/activity/players/u1/history', { headers: asPlayer('u1') });
  assert(histPlayer.status === 401 || histPlayer.status === 403, 61, String(histPlayer.status));
  // Browser reading: config is public to members, server reading is switched off by default,
  // and all OCR runtime assets are self-hosted on the website (no external CDN dependency).
  const ocrCfg = await j('/activity/ocr/config', { headers: asPlayer('u1') });
  assert(
    ocrCfg.status === 200
      && ocrCfg.data.clientEnabled === true
      && ocrCfg.data.serverEnabled === false
      && ocrCfg.data.engine.tesseractUrl === '/vendor/ocr/tesseract/tesseract.esm.min.js'
      && ocrCfg.data.engine.workerPath === '/vendor/ocr/tesseract/worker.min.js'
      && ocrCfg.data.engine.corePath === '/vendor/ocr/tesseract-core/'
      && ocrCfg.data.engine.langPathFor === '/vendor/ocr/tessdata'
      && ocrCfg.data.engine.ppocr.ortUrl === '/vendor/ocr/ort/ort.wasm.min.mjs'
      && ocrCfg.data.engine.ppocr.wasmBase === '/vendor/ocr/ort/',
    62,
    JSON.stringify(ocrCfg.data),
  );
  const srvOff = await fetch(base + '/activity/reports', { method: 'POST', headers: asPlayer('u1') });
  const srvOffData = await srvOff.json();
  assert(srvOff.status === 403 && srvOffData.code === 'SERVER_OCR_DISABLED', 63, JSON.stringify(srvOffData));
  const stepBad = await j('/activity/ocr/step', { method: 'POST', headers: { ...asPlayer('u1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ width: 10, height: 10, transcript: {} }) });
  assert(stepBad.status === 400, 64, JSON.stringify(stepBad.data));
  const wkRes = await j('/activity/weeks', { headers: asAdmin() });
  assert(wkRes.status === 200 && wkRes.data.weeks.some((w) => w.week_key === '2026-W01' && w.locked === true && w.players === 2), 44, JSON.stringify(wkRes.data).slice(0, 400));
  const dlRes = await fetch(base + '/activity/deadline', { headers: asAdmin() });
  const dl = await dlRes.json();
  assert(dlRes.status === 200 && dl.source === 'schedule' && dl.closesAt.endsWith('T15:00:00.000Z') && new Date(dl.closesAt).getTime() > Date.now(), 45, JSON.stringify(dl));
  const dl2Res = await fetch(base.replace('/api/guilds/' + G, '/api/guilds/guild-2') + '/activity/deadline', { headers: asPlayer('u1') });
  const dl2 = await dl2Res.json();
  assert(dl2Res.status === 200 && dl2.source === 'default' && dl2.closesAt.endsWith('T15:00:00.000Z'), 46, JSON.stringify(dl2));
  // Two enabled schedules with different deadlines: the one that closes first
  // within a week wins on every day (Friday before the following Monday), so
  // the choice does not change as the week goes on.
  const s2 = R.createSchedule(G, {
    name: 'Friday deadline', recurrence_type: 'weekly', timezone: 'Asia/Kolkata',
    start_at: '2026-01-05T10:00:00+05:30',
    submission_deadline_weekday: 5, submission_deadline_time: '09:30', submission_deadline_timezone: 'Asia/Kolkata',
    items: [{ name: 'Fri Pack', quantity: 1, criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }],
  }, 'admin1', 'admin');
  const nextUtcWeekday = (dow, hh, mm) => {
    const n = new Date();
    const c = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), hh, mm));
    while (c.getUTCDay() !== dow || c.getTime() <= Date.now()) c.setUTCDate(c.getUTCDate() + 1);
    return c;
  };
  const friDl = nextUtcWeekday(5, 4, 0);
  let dlNow = await (await fetch(base + '/activity/deadline', { headers: asAdmin() })).json();
  assert(dlNow.source === 'schedule' && dlNow.scheduleId === s2.id && dlNow.closesAt === friDl.toISOString(), 47, JSON.stringify(dlNow));
  // Disabled schedule no longer drives the returned close time.
  R.setScheduleEnabled(s2.id, G, false, 'admin1', 'admin');
  dlNow = await (await fetch(base + '/activity/deadline', { headers: asAdmin() })).json();
  assert(dlNow.scheduleId !== s2.id && dlNow.closesAt.endsWith('T15:00:00.000Z'), 48, JSON.stringify(dlNow));
  // Deadline that just passed (today 00:00 UTC) rolls to next week.
  const todayDow = new Date().getUTCDay();
  const s3 = R.createSchedule(G, {
    name: 'Passed deadline', recurrence_type: 'weekly', timezone: 'UTC',
    start_at: '2026-01-05T10:00:00Z',
    submission_deadline_weekday: todayDow, submission_deadline_time: '00:00', submission_deadline_timezone: 'UTC',
    items: [{ name: 'Passed Pack', quantity: 1, criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }],
  }, 'admin1', 'admin');
  R.setScheduleEnabled(firstScheduleId, G, false, 'admin1', 'admin');
  dlNow = await (await fetch(base + '/activity/deadline', { headers: asAdmin() })).json();
  assert(dlNow.scheduleId === s3.id && new Date(dlNow.closesAt).getTime() > Date.now()
    && new Date(dlNow.closesAt).getUTCDay() === todayDow && dlNow.closesAt.endsWith('T00:00:00.000Z'), 49, JSON.stringify(dlNow));
  // Later steps test default upload windows; stop the closed-deadline schedule.
  R.setScheduleEnabled(s3.id, G, false, 'admin1', 'admin');
}

// Client-extracted report: wrong hash rejected, correct hash accepted + server-recomputed verification.
const sharp = (await import('sharp')).default;
const imgBytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#888888' } }).png().toBuffer();
const goodHash = crypto.createHash('sha256').update(imgBytes).digest('hex');
const mkForm = (hash, withIdentity = true) => {
  const fd = new FormData();
  fd.append('screenshot', new Blob([imgBytes], { type: 'image/png' }), 'shot.png');
  if (withIdentity) {
    fd.append('ign', 'Volt-Z');
    fd.append('uid', '0019608928');
  }
  fd.append('extraction_json', JSON.stringify({
    image_sha256: hash,
    page: { screenshot_owner_uid: '0019608928' },
    rows: [{ row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u1', matched_name: 'Volt-Z', position: 'Army Breaker', level: 100, activity_value: 6100, hero_realm_clears: 2 }],
  }));
  return fd;
};
r = await j('/activity/reports/client', { method: 'POST', headers: asPlayer('u2'), body: mkForm('deadbeef') });
assert(r.status === 400, 9, JSON.stringify(r.data));
// No ign/uid fields sent: server resolves both from u1's nameplate profile.
r = await j('/activity/reports/client', { method: 'POST', headers: asPlayer('u1'), body: mkForm(goodHash, false) });
assert(r.status === 201 && r.data.verification.status === 'verified', 10, JSON.stringify(r.data));
const clientReportId = r.data.reportId;
{
  const imgRes = await fetch(base + '/activity/reports/' + clientReportId + '/image', { headers: asAdmin() });
  const imgBuf = Buffer.from(await imgRes.arrayBuffer());
  assert(imgRes.status === 200 && imgBuf.length > 0, 41, 'stored screenshot must stream for admin verification');
  const deniedRes = await fetch(base + '/activity/reports/' + clientReportId + '/image', { headers: asPlayer('u2') });
  assert(deniedRes.status === 403, 42, 'non-submitter non-admin must not view screenshot');
}

// Privacy: a player only gets their own row and no raw extraction; leaders get everything.
{
  const own = await j('/activity/reports/' + clientReportId, { headers: asPlayer('u1') });
  assert(own.status === 200 && own.data.rows.length === 1 && own.data.rows[0].matched_user_id === 'u1'
    && own.data.report.raw_extraction === undefined && own.data.report.raw_extraction_json === undefined, 53, JSON.stringify(own.data).slice(0, 300));
  const adm = await j('/activity/reports/' + clientReportId, { headers: asAdmin() });
  assert(adm.status === 200 && adm.data.rows.length >= 1 && !('card_json' in own.data.rows[0]), 54, JSON.stringify(adm.data.rows).slice(0, 300));
}

// Live eligible-count preview: admin only, validates criteria, read-only.
r = await j('/rewards/preview-eligible', { method: 'POST', headers: { ...asAdmin(), 'Content-Type': 'application/json' }, body: JSON.stringify({ criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: 0 }] } }) });
assert(r.status === 200 && Number.isInteger(r.data.eligible) && Number.isInteger(r.data.total), 50, JSON.stringify(r.data));
r = await j('/rewards/preview-eligible', { method: 'POST', headers: { ...asAdmin(), 'Content-Type': 'application/json' }, body: JSON.stringify({ criteria: { conditions: [{ field: 'nope', op: '>=', value: 1 }] } }) });
assert(r.status === 400, 51, JSON.stringify(r.data));
r = await j('/rewards/preview-eligible', { method: 'POST', headers: { ...asPlayer('u2'), 'Content-Type': 'application/json' }, body: JSON.stringify({ criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }) });
assert(r.status === 403, 52, JSON.stringify(r.data));

// My status includes the claim.
r = await j('/activity/my-status', { headers: asPlayer('u1') });
assert(r.status === 200 && r.data.claims.length >= 1, 11, JSON.stringify(r.data));
assert('current' in r.data, 12, 'my-status must return the live current-week row (or null)');

// Pre-lock claim: ign snapshot comes from the profile at insert time, and
// legacy NULL rows are enriched on read — never a raw Discord ID.
{
  r = await j('/rewards/campaigns', { method: 'POST', headers: { ...asAdmin(), 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Unlocked Week Pack', weekKey: '2026-W02', items: [{ name: 'Pack B', quantity: 1, criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }] }) });
  assert(r.status === 201, 320, JSON.stringify(r.data));
  const c2 = r.data.campaign.id;
  const i2 = r.data.items[0].id;
  await j('/rewards/campaigns/' + c2 + '/open', { method: 'POST', headers: asAdmin() });
  r = await j('/rewards/claims', { method: 'POST', headers: { ...asPlayer('u1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId: c2, itemId: i2 }) });
  assert(r.status === 201 && r.data.claim.status === 'applied', 321, JSON.stringify(r.data));
  assert(r.data.claim.ign_registered === 'Volt-Z', 322, JSON.stringify(r.data.claim));
  // Simulate a legacy row written before the fix: read path enriches it.
  db.prepare('UPDATE reward_claims SET ign_registered = NULL WHERE id = ?').run(r.data.claim.id);
  const detail = await j('/rewards/campaigns/' + c2, { headers: asAdmin() });
  const enriched = (detail.data.claims || []).find((x) => x.id === r.data.claim.id);
  assert(enriched && enriched.ign_registered === 'Volt-Z', 323, JSON.stringify(detail.data.claims));
}

server.close();
process.exit(0);
`;

describe('guildRewards dashboard routes (fresh schema, stub auth)', () => {
  it('overview, campaign lifecycle, claims, schedule generation, client report hash + verification', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-grewards-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
        cwd: repoRoot,
        input: script,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DEV_MODE: 'true',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
          GUILD_ACTIVITY_IMAGE_DIR: path.join(tmpDir, 'images'),
        },
        encoding: 'utf8',
        timeout: 90000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 180000);
});
