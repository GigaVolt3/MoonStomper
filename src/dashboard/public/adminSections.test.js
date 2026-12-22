import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_SECTIONS,
  ADMIN_SUBTABS,
  ADMIN_ROUTES,
  ADMIN_LEGACY_ROUTES,
  adminLocationForRoute,
  adminPageLabel,
  isAdminRoute,
} from './modules/adminShell.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readPublic = (rel) => readFileSync(join(__dirname, rel), 'utf8');
const readModule = (rel) => readFileSync(join(__dirname, 'modules', rel), 'utf8');

describe('M8 Admin shell sections', () => {
  it('defines the five owner sections in mockup order', () => {
    expect(ADMIN_SECTIONS.map((s) => s.id)).toEqual([
      'status', 'servers', 'console', 'data', 'cluster',
    ]);
    for (const section of ADMIN_SECTIONS) {
      expect(section.label).toBeTruthy();
      expect(section.route).toMatch(/^admin/);
    }
  });

  it('merges overview, analytics, system and controls into Status', () => {
    expect(ADMIN_SUBTABS.status.map((s) => s.id)).toEqual([
      'overview', 'analytics', 'system', 'controls',
    ]);
  });

  it('merges database, storage and keys into Data', () => {
    expect(ADMIN_SUBTABS.data.map((s) => s.id)).toEqual([
      'database', 'storage', 'keys',
    ]);
  });

  it('maps every legacy owner route into a section', () => {
    const expected = {
      'owner-overview': { section: 'status', subtab: 'overview' },
      'owner-analytics': { section: 'status', subtab: 'analytics' },
      'owner-system': { section: 'status', subtab: 'system' },
      'owner-controls': { section: 'status', subtab: 'controls' },
      'owner-servers': { section: 'servers', subtab: null },
      'owner-console': { section: 'console', subtab: null },
      'owner-database': { section: 'data', subtab: 'database' },
      'owner-storage': { section: 'data', subtab: 'storage' },
      'owner-keys': { section: 'data', subtab: 'keys' },
    };
    for (const [route, location] of Object.entries(expected)) {
      expect(adminLocationForRoute(route), route).toEqual(location);
    }
    expect(ADMIN_LEGACY_ROUTES).toHaveLength(9);
  });

  it('maps canonical admin routes and leaves member pages alone', () => {
    expect(adminLocationForRoute('admin')).toEqual({ section: 'status', subtab: 'overview' });
    expect(adminLocationForRoute('admin-data')).toEqual({ section: 'data', subtab: 'database' });
    expect(adminLocationForRoute('admin-cluster').section).toBe('cluster');
    expect(ADMIN_ROUTES).toContain('admin-storage');
    expect(adminLocationForRoute('codes')).toBeNull();
    expect(adminLocationForRoute('manage-members')).toBeNull();
    expect(isAdminRoute('admin-console')).toBe(true);
    expect(isAdminRoute('owner-console')).toBe(true);
    expect(isAdminRoute('guild-members')).toBe(false);
    expect(adminPageLabel('admin-servers')).toBe('Admin · Servers');
    expect(adminPageLabel('codes')).toBeNull();
  });

  it('wires the shell into the SPA router and nav', () => {
    const app = readPublic('app.js');
    expect(app).toContain('syncAdminChrome(State.user?.role === \'owner\' ? baseRoute : \'\')');
    expect(app).toContain("import { syncAdminChrome, ADMIN_LEGACY_ROUTES, ADMIN_ROUTES, adminPageLabel }");
    for (const route of ['admin', 'admin-status', 'admin-servers', 'admin-console', 'admin-data', 'admin-database', 'admin-storage', 'admin-keys', 'admin-cluster']) {
      expect(app).toContain(`'${route}':`);
    }
    expect(app).toContain('getNavModel(State.user?.role || null)');
    const core = readPublic('core.js');
    expect(core).toContain("id: 'admin', destination: 'admin', entry: 'admin', label: 'Admin'");
    expect(core).toContain("roles: ['owner']");
    expect(core).not.toContain("id: 'owner-overview'");
    const redirects = readPublic('js/route-redirects.js');
    expect(redirects).toContain("if (base === 'admin' || base.startsWith('admin-')) return 'admin';");
    const html = readPublic('index.html');
    expect(html).toContain('href="/admin.css"');
  });
});

describe('M9 Admin destructive confirmations (web)', () => {
  const owner = readModule('ownerManagement.js');
  const storage = readModule('ownerStorage.js');

  it('uses the DS7 overlay for every owner confirmation', () => {
    for (const src of [owner, storage]) {
      expect(src).not.toContain('showConfirmDialog(');
      expect(src).toContain('showOverlayConfirm');
    }
    expect(owner).toContain('showDestructiveConfirm');
    expect(storage).toContain('showDestructiveConfirm');
  });

  it('states the losses for restart, GitHub restore, keys and storage deletes', () => {
    expect(owner).toContain('Restart the bot?');
    expect(owner).toContain('Everything changed on this copy since the last sync is replaced by the GitHub snapshot');
    expect(owner).toContain('Revoke this API key?');
    expect(storage).toContain('Delete files permanently');
    expect(storage).toContain('Reconcile storage?');
  });

  it('reads the console command back before it runs', () => {
    expect(owner).toContain('Run this command?');
    expect(owner).toContain('admin-command-readback');
    expect(owner).toContain('The command runs as the bot, with full permissions:');
  });

  it('keeps node suspend, restart and rollover behind a named-loss sheet', () => {
    expect(owner).toContain("title: 'Suspend this node?'");
    expect(owner).toContain("title: 'Restart this node?'");
    expect(owner).toContain("owner.rollover-reset");
    expect(owner).toContain('/api/cluster/rollover-reset');
  });

  it('reuses the existing cluster panel for the Cluster section', () => {
    expect(owner).toContain('id="owner-cluster-panel"');
    expect(owner).toContain('renderOwnerCluster');
    expect(owner).toContain('renderOwnerControls();');
  });

  it('keeps the Admin CSS token-only', () => {
    const css = readPublic('admin.css');
    expect(css).toContain('var(--ds-surface)');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
