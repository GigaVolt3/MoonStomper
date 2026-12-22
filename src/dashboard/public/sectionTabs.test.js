import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSectionTabs, getRouteMeta, getRouteAccess, NAV_MODEL } from './core.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('section tab strip model', () => {
  it('renders tabs for Events, Guild, Wiki and Chat with the expected children', () => {
    const events = getSectionTabs('user', 'user-events');
    expect(events.items.map((c) => c.label)).toEqual(['Events', 'Tournaments']);
    expect(getSectionTabs('user', 'tournaments').activeChildId).toBe('tournaments');
    expect(getSectionTabs('user', 'user-events?segment=tournaments').activeChildId).toBe('tournaments');

    const guild = getSectionTabs('user', 'guild-rewards');
    expect(guild.items.map((c) => c.label)).toEqual(['Weekly rewards', 'My guild', 'Players']);
    expect(guild.activeChildId).toBe('guild-rewards');
    expect(getSectionTabs('user', 'guild-public').activeChildId).toBe('me-guild');
    expect(getSectionTabs('user', 'player-search?q=a').activeChildId).toBe('player-search');

    const wiki = getSectionTabs('user', 'wiki');
    expect(wiki.items.map((c) => c.label)).toEqual(['Guides', 'Builds']);
    expect(getSectionTabs('user', 'wwm').activeChildId).toBe('wwm');

    const chat = getSectionTabs('user', 'chat?tab=servers');
    expect(chat.items.map((c) => c.label)).toEqual(['Servers', 'Messages', 'AI assistant']);
    expect(chat.activeChildId).toBe('chat-servers');
    expect(getSectionTabs('user', 'chat?tab=messages').activeChildId).toBe('messages');
    expect(getSectionTabs('user', 'chat?tab=assistant').activeChildId).toBe('user-chat');
  });

  it('gives single-page sections, Me, Manage and Admin no shell tabs', () => {
    for (const route of ['home', 'codes', 'me', 'settings', 'user-notifications', 'downloads', 'manage', 'manage-members', 'admin', 'admin-servers']) {
      expect(getSectionTabs('owner', route), route).toBeNull();
    }
    // Builds needs an account, so guests have one wiki page and no tabs.
    expect(getSectionTabs(null, 'wiki')).toBeNull();
  });

  it('uses the in-app Messages route', () => {
    const chat = NAV_MODEL.find((d) => d.id === 'chat');
    expect(chat.children.find((c) => c.id === 'messages').route).toBe('chat?tab=messages');
  });
});

describe('route access', () => {
  it('tells unknown addresses, sign-in and missing permission apart', () => {
    expect(getRouteAccess(null, 'codes')).toBe('ok');
    expect(getRouteAccess(null, 'wiki?page=combat')).toBe('ok');
    expect(getRouteAccess(null, 'user-events')).toBe('signin');
    expect(getRouteAccess('user', 'user-events')).toBe('ok');
    expect(getRouteAccess('user', 'me-advanced')).toBe('ok');
    expect(getRouteAccess('user', 'guild-public')).toBe('ok');
    expect(getRouteAccess('user', 'manage-members')).toBe('denied');
    expect(getRouteAccess('server_admin', 'manage-members')).toBe('ok');
    expect(getRouteAccess('server_admin', 'admin')).toBe('denied');
    expect(getRouteAccess('owner', 'admin-storage')).toBe('ok');
    expect(getRouteAccess('user', 'no-such-page')).toBe('unknown');
    expect(getRouteAccess('owner', 'manage-bogus')).toBe('unknown');
  });
});

describe('back links and breadcrumbs after tabs', () => {
  it('keeps breadcrumbs for Manage/Admin and drops them for tabbed sections', () => {
    const codes = getRouteMeta('user', 'codes');
    expect(codes.crumbs).toBeNull();
    expect(codes.back).toBeNull();
    expect(codes.pageLabel).toBe('Redeem codes');
    expect(getRouteMeta('user', 'player-search').pageLabel).toBe('Players');
    const manage = getRouteMeta('owner', 'manage-members');
    expect(manage.back).toBeNull();
    expect(manage.crumbs).not.toBeNull();
    expect(manage.crumbs[0].label).toBe('Manage');

    const admin = getRouteMeta('owner', 'admin-servers');
    expect(admin.back).toBeNull();
    expect(admin.crumbs).not.toBeNull();

  });

  it('gives every nested page exactly one way back', () => {
    expect(getRouteMeta('user', 'wiki?page=combat').back).toEqual({ label: 'Wiki', route: 'wiki' });
    expect(getRouteMeta('user', 'wiki').back).toBeNull();
    expect(getRouteMeta('user', 'guild-public').back.route).toBe('me-guild');
    expect(getRouteMeta('user', 'notification-settings').back.route).toBe('settings');
    expect(getRouteMeta('user', 'me-advanced').back.route).toBe('settings');
  });
});

describe('shell section tab strip markup', () => {
  const app = read('app.js');
  const html = read('index.html');

  it('mounts the shared container above #page-content', () => {
    const nav = html.indexOf('<nav id="section-tabs" class="section-tabs" aria-label="Section pages"');
    const content = html.indexOf('<div class="page-content" id="page-content"');
    expect(nav).toBeGreaterThan(-1);
    expect(content).toBeGreaterThan(nav);
    expect(html.slice(nav, content)).not.toContain('</main>');
  });

  it('keeps the Invitations badge on the Me entry in the sidebar and top bar', () => {
    expect(app).toContain("querySelectorAll('[data-invite-badge]')");
    expect(html.match(/data-invite-badge/g)).toHaveLength(2);
  });

  it('renders delegated buttons with aria-current on the active tab', () => {
    expect(app).toContain('function renderSectionTabs(pageId)');
    expect(app).toContain('getSectionTabs(State.user?.role || null, pageId)');
    expect(app).toContain('class="section-tab"');
    expect(app).toContain('data-click="app.navigate"');
    expect(app).toContain('data-page="${escHtml(child.route)}"');
    expect(app).toContain(`active ? ' aria-current="page"' : ''`);
    expect(app).toContain('host.hidden = true;');
  });
});
