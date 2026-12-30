import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MANAGE_SECTIONS } from './modules/manageShell.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readPublic = (rel) => readFileSync(join(__dirname, rel), 'utf8');
const readModule = (rel) => readFileSync(join(__dirname, 'modules', rel), 'utf8');
const readRepo = (rel) => readFileSync(join(__dirname, '..', '..', '..', rel), 'utf8');

describe('M4-M7 Manage sections: navigation', () => {
  it('points every Manage section at its canonical manage-* route', () => {
    for (const section of MANAGE_SECTIONS) {
      expect(section.route, section.id).toMatch(/^manage-/);
    }
    const app = readPublic('app.js');
    for (const route of ['manage-members', 'manage-notifications', 'manage-modules', 'manage-settings', 'manage-insights', 'manage-codes']) {
      expect(app).toContain(`'${route}':`);
    }
  });

  it('routes Manage > Codes at the binding-status page, not the public list', () => {
    const app = readPublic('app.js');
    expect(app).toContain("'manage-codes':     () => import('./modules/guildCodesAdmin.js')");
  });
});

describe('M4 Members: roster, away and joining', () => {
  const src = readModule('guildManagement.js');

  it('keeps the three tabs and the advanced roster embed', () => {
    expect(src).toContain("const MEMBER_TABS = [['roster', 'Roster'], ['joining', 'Joining'], ['away', 'Away']]");
    expect(src).toContain('renderAdvancedRoster(root, { showHeader: false })');
  });

  it('saves the full joining payload, not just the policy', () => {
    expect(src).toContain('rules_text: nextRules');
    expect(src).toContain('auto_invite_channel_id: nextChannel');
    expect(src).toContain('manage-join-rules');
    expect(src).toContain('manage-join-invite');
  });

  it('lists people who ask to be accepted into the guild next to server requests', () => {
    expect(src).toContain('/rewards/memberships?status=pending');
    // Overview, the Joining tab and its number all read the same combined list.
    expect(src.match(/loadWaitingRequests\(\)/g).length).toBe(4);
    expect(src).toContain("r.requester?.ign || r.requester?.username || r.userId");
  });

  it('keeps the away-clear action and the reject reason sheet', () => {
    expect(src).toContain('data-clear-away');
    expect(src).toContain('The away note');
    expect(src).toContain('Decline request');
  });
});

describe('M7 Notification policy', () => {
  const src = readModule('guildManagement.js');

  it('saves the server keys the engine reads, plus camel-case aliases', () => {
    expect(src).toContain('events_enabled: events');
    expect(src).toContain('tournaments_enabled: tournaments');
    expect(src).toContain('membership_requests_enabled: membership');
    expect(src).toContain('announcements_enabled: announcements');
    expect(src).toContain('eventsEnabled: events');
    expect(src).toContain('systemAnnouncementsEnabled: announcements');
  });

  it('persists the enforcement mode with the policy', () => {
    expect(src).toContain("value=\"forced\"");
    expect(src).toContain('policyMode: nextMode');
  });
});

describe('M7 Settings and Insights', () => {
  const src = readModule('guildManagement.js');
  const guildService = readRepo('src/services/guildService.js');

  it('saves prefix, language, channels and welcome copy', () => {
    for (const key of ['leave_channel_id', 'welcomeChannel', 'logChannel', 'welcomeMessage', 'language', 'prefix']) {
      expect(src).toContain(`${key}:`);
    }
    expect(guildService).toContain('if (updates.prefix !== undefined) current.prefix = updates.prefix;');
    expect(guildService).toContain('if (updates.language !== undefined) current.language = updates.language;');
  });

  it('never renders a stored Groq key, only the masked hint', () => {
    expect(src).toContain("cfg.groq_api_key_hint");
    expect(src).not.toContain('value="${cfg.groq_api_key}');
    expect(src).toContain('groq_api_key_clear: true');
  });

  it('reads the command-history response key and supports search, paging and CSV', () => {
    expect(src).toContain('logState.rows = res.history || []');
    expect(src).toContain("query.set('search', logState.search)");
    expect(src).toContain('logState.page * LOG_PAGE_SIZE');
    expect(src).toContain("a.download = `command-log-page-");
  });
});

describe('M6 Rewards admin: API-only features get a UI', () => {
  const src = readModule('guildRewardsManage.js');

  it('has this week, repeating, history and all-players sections', () => {
    expect(src).toContain("t('rewards', 'Open rewards')");
    expect(src).toContain("t('schedules', 'Repeating')");
    expect(src).toContain("t('history', 'History')");
    expect(src).toContain("t('players', 'All players')");
    expect(src).toContain('data-gr-give');
  });

  it('wires announce, CSV, schedules, delete, withdraw and re-OCR', () => {
    expect(src).toContain('/announce');
    expect(src).toContain('/export.csv');
    expect(src).toContain('/rewards/schedules');
    expect(src).toContain("method: 'DELETE'");
    expect(src).toContain('/withdraw');
    expect(src).toContain('/audit-reocr');
  });

  it('players tab has only All / Left / Given / Unverified chips, starting on Left while someone is left', () => {
    expect(src).toContain("const filter = pl.filter || (counts.left ? 'left' : 'all');");
    expect(src).toContain("chip('all', 'All', counts.all)");
    expect(src).toContain("chip('left', 'Left', counts.left)");
    expect(src).toContain("chip('given', 'Given', counts.given)");
    expect(src).toContain("chip('unverified', 'Unverified', counts.unverified)");
    // Left = verified players only (own screenshot + OCR sent directly,
    // ownVerified), who still have a reward to hand out.
    expect(src).toContain('const verified = (p) => Boolean(p.evidence?.ownVerified);');
    expect(src).toContain('const leftToReward = (p) => verified(p) && wantsList(p).length > 0;');
    expect(src).toContain('left: all.filter(leftToReward).length');
    expect(src).toContain("if (filter === 'left') list = list.filter(leftToReward);");
    // Given = ALL rewards given, not just any given.
    expect(src).toContain('const allGiven = (p) => givenList(p).length > 0 && wantsList(p).length === 0;');
    expect(src).toContain('given: all.filter(allGiven).length');
    expect(src).toContain("if (filter === 'given') list = list.filter(allGiven);");
    expect(src).not.toContain("chip('uploaded'");
    expect(src).not.toContain("chip('wants'");
    expect(src).not.toContain("chip('todo'");
  });

  it('keeps clear-all owner-only and behind the typed CLEAR phrase', () => {
    expect(src).toContain("State.user?.role !== 'owner'");
    expect(src).toContain("phrase: 'CLEAR'");
    expect(src).toContain('/rewards/clear-all');
  });
});

describe('M7 Codes binding: honest UI while the endpoint is missing', () => {
  const src = readModule('guildCodesAdmin.js');

  it('uses existing read endpoints only and points at the Discord command', () => {
    expect(src).toContain("api('/api/codes?status=active')");
    expect(src).toContain('/exchangecode enable');
    expect(src).toContain('/exchangecode status');
    expect(src).toContain('/exchangecode disable');
    expect(src).not.toContain('/binding');
    expect(src).not.toContain('/code-channels');
  });

  it('does not render a fake binding toggle', () => {
    expect(src).not.toContain('role="switch"');
    expect(src).not.toContain('Save channel binding');
  });
});
