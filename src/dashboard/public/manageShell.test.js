import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MANAGE_SECTIONS, MANAGE_TABS, MANAGE_SETTINGS_TABS, manageTabForSection, sectionForRoute, isManageRoute } from './modules/manageShell.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = __dirname;
const readPublic = (rel) => readFileSync(join(PUBLIC_DIR, rel), 'utf8');
const readModule = (rel) => readFileSync(join(PUBLIC_DIR, 'modules', rel), 'utf8');

describe('M3 Manage shell sections', () => {
  it('defines the 9 Manage sections in mockup order', () => {
    expect(MANAGE_SECTIONS.map((s) => s.id)).toEqual([
      'overview', 'members', 'events', 'rewards', 'codes',
      'notifications', 'modules', 'settings', 'insights',
    ]);
    for (const s of MANAGE_SECTIONS) {
      expect(s.label).toBeTruthy();
      expect(s.route).toBeTruthy();
      expect(s.description).toBeTruthy();
    }
  });

  it('maps legacy guild routes to their sections (route preservation)', () => {
    expect(sectionForRoute('guild-overview')).toBe('overview');
    expect(sectionForRoute('guild-members')).toBe('members');
    expect(sectionForRoute('guild-advanced-roster')).toBe('members');
    expect(sectionForRoute('guild-events')).toBe('events');
    expect(sectionForRoute('guild-rewards')).toBeNull();
    expect(sectionForRoute('guild-modules')).toBe('modules');
    expect(sectionForRoute('guild-analytics')).toBe('insights');
    expect(sectionForRoute('guild-logs')).toBe('insights');
  });

  it('maps manage-* section URLs to sections and leaves other routes alone', () => {
    expect(sectionForRoute('manage')).toBeNull();
    expect(sectionForRoute('manage-events')).toBe('events');
    expect(sectionForRoute('manage-settings')).toBe('settings');
    expect(sectionForRoute('manage-bogus')).toBeNull();
    expect(sectionForRoute('guild-select')).toBeNull();
    expect(sectionForRoute('wiki-admin')).toBeNull();
    expect(sectionForRoute('codes')).toBeNull();
    expect(sectionForRoute('owner-overview')).toBeNull();
    expect(sectionForRoute('/guild-events?tab=history')).toBe('events');
  });

  it('shows the chrome on Manage routes but not member pages', () => {
    expect(isManageRoute('manage')).toBe(true);
    expect(isManageRoute('manage-rewards')).toBe(true);
    expect(isManageRoute('guild-overview')).toBe(true);
    expect(isManageRoute('guild-rewards')).toBe(false);
    expect(isManageRoute('guild-select')).toBe(true);
    expect(isManageRoute('wiki-admin')).toBe(true);
    expect(isManageRoute('guild-public')).toBe(false);
    expect(isManageRoute('codes')).toBe(false);
    expect(isManageRoute('user-events')).toBe(false);
    expect(isManageRoute('owner-overview')).toBe(false);
  });
});

describe('M2 native prompt/confirm removal in Manage and Admin modules', () => {
  const migrated = [
    'guildManagement.js',
    'guildEvents.js',
    'guildRewardsManage.js',
    'guildRewards.js',
    'ownerManagement.js',
  ];

  it('has no native prompt or confirm calls left in the listed modules', () => {
    for (const file of migrated) {
      expect(readModule(file), file).not.toMatch(/\b(prompt|confirm)\(/);
    }
  });

  it('uses the DS7 overlay helpers in place of the native dialogs', () => {
    expect(readModule('guildManagement.js')).toContain('showOverlayPrompt');
    expect(readModule('guildManagement.js')).toContain('showDestructiveConfirm');
    expect(readModule('guildEvents.js')).toContain('showDestructiveConfirm');
    expect(readModule('guildEvents.js')).toContain('showOverlayConfirm');
    expect(readModule('guildRewardsManage.js')).toContain('showOverlayConfirm');
    expect(readModule('guildRewardsManage.js')).toContain('confirmAction');
    expect(readModule('guildRewards.js')).not.toContain('showDestructiveConfirm');
  });

  it('routes owner restart/update through the DS7 overlay, update behind a typed phrase', () => {
    const owner = readModule('ownerManagement.js');
    expect(owner).toContain('showTypedConfirm');
    expect(owner).toContain("phrase: 'UPDATE'");
    expect(owner).toContain('showOverlayConfirm');
  });
});

describe('M3 Manage shell wiring', () => {
  it('adds manage section routes in app.js beside the legacy guild routes', () => {
    const app = readPublic('app.js');
    for (const route of ['manage', 'manage-overview', 'manage-members', 'manage-events', 'manage-rewards', 'manage-codes', 'manage-notifications', 'manage-modules', 'manage-settings', 'manage-insights']) {
      expect(app).toContain(`'${route}':`);
    }
    // Legacy routes keep working unchanged.
    for (const route of ['guild-select', 'guild-overview', 'guild-members', 'guild-modules', 'guild-analytics', 'guild-logs', 'guild-events', 'guild-advanced-roster', 'wiki-admin']) {
      expect(app).toContain(`'${route}':`);
    }
    expect(app).toContain('syncManageChrome(baseRoute)');
    const core = readPublic('core.js');
    expect(core).toContain("id: 'manage', destination: 'manage', entry: 'manage', label: 'Manage'");
    expect(core).toContain("roles: ['server_admin', 'owner']");
  });

  it('mounts the chrome with a server switcher and sub-nav', () => {
    const shell = readModule('manageShell.js');
    expect(shell).toContain("const CHROME_ID = 'manage-chrome';");
    expect(shell).toContain("api('/api/my-guilds')");
    expect(shell).toContain('aria-label="Manage sections"');
  });
  it('shows five tabs and keeps every section reachable under one of them', () => {
    expect(MANAGE_TABS.map((t) => t.label)).toEqual(['Overview', 'Members', 'Events', 'Rewards', 'Settings']);
    expect(MANAGE_SETTINGS_TABS.map((t) => t.route)).toContain('wiki-admin');
    const reachable = new Set([...MANAGE_TABS, ...MANAGE_SETTINGS_TABS].map((t) => t.route));
    for (const section of MANAGE_SECTIONS) expect(reachable.has(section.route), section.id).toBe(true);
    expect(manageTabForSection('insights')).toBe('settings');
    expect(manageTabForSection('wiki')).toBe('settings');
    expect(manageTabForSection('members')).toBe('members');
    expect(manageTabForSection(null)).toBeNull();
  });

  it('styles the shell with tokens only: compact horizontal bar at all widths', () => {
    const css = readPublic('manage.css');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\(\s*\d/);
    expect(css).toContain('.manage-chrome');
    expect(css).not.toContain('@media (min-width: 1024px)');
    expect(css).not.toContain('.main-content:has(> .manage-chrome)');
    expect(css).toContain('repeat(auto-fill, minmax(min(320px, 100%), 1fr))');
    expect(readPublic('index.html')).toContain('href="/manage.css"');
  });
});
