import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSectionTabs, getRouteMeta, NAV_MODEL } from './core.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('section tab strip model', () => {
  it('renders tabs for Home, Events, Chat and Me with the expected children', () => {
    const home = getSectionTabs('user', 'home');
    expect(home).not.toBeNull();
    expect(home.items.map((c) => c.label)).toEqual(['Home', 'Redeem Codes', 'Player Search', 'WWM Builds', 'Get the app']);
    expect(home.activeChildId).toBe('home');

    const events = getSectionTabs('user', 'user-events');
    expect(events.items.map((c) => c.label)).toEqual(['Events', 'Tournaments', 'Guild Rewards']);
    expect(getSectionTabs('user', 'tournaments').activeChildId).toBe('tournaments');
    expect(getSectionTabs('user', 'user-events?segment=tournaments').activeChildId).toBe('tournaments');

    const chat = getSectionTabs('user', 'chat?tab=servers');
    expect(chat.items.map((c) => c.label)).toEqual(['Servers', 'Messages', 'AI Chat']);
    expect(chat.activeChildId).toBe('chat-servers');
    expect(getSectionTabs('user', 'chat?tab=messages').activeChildId).toBe('messages');
    expect(getSectionTabs('user', 'chat?tab=assistant').activeChildId).toBe('user-chat');

    const me = getSectionTabs('user', 'me');
    expect(me.items.map((c) => c.label)).toEqual(['Overview', 'Profile', 'My guild & rewards', 'Inbox', 'Invitations', 'Settings']);
    expect(me.activeChildId).toBe('me-overview');
    expect(getSectionTabs('user', 'settings').activeChildId).toBe('settings');
  });

  it('maps Me routes without a dedicated tab onto their owning tab', () => {
    expect(getSectionTabs('user', 'notification-settings').activeChildId).toBe('user-notifications');
    for (const route of ['me-advanced', 'user-keys', 'user-memory', 'user-activity']) {
      expect(getSectionTabs('user', route).activeChildId).toBe('settings');
    }
    expect(getSectionTabs('user', 'guild-public').activeChildId).toBe('me-overview');
  });

  it('does not render tabs for Manage, Admin or Wiki', () => {
    expect(getSectionTabs('owner', 'manage')).toBeNull();
    expect(getSectionTabs('owner', 'manage-members')).toBeNull();
    expect(getSectionTabs('owner', 'admin')).toBeNull();
    expect(getSectionTabs('owner', 'admin-servers')).toBeNull();
    expect(getSectionTabs('user', 'wiki')).toBeNull();
    expect(getSectionTabs('user', 'wiki?page=combat')).toBeNull();
  });

  it('drops Bookmarks from the Wiki nav model and uses in-app Messages route', () => {
    const wiki = NAV_MODEL.find((d) => d.id === 'wiki');
    expect(wiki.children.map((c) => c.id)).toEqual(['wiki-hub']);
    const chat = NAV_MODEL.find((d) => d.id === 'chat');
    expect(chat.children.find((c) => c.id === 'messages').route).toBe('chat?tab=messages');
  });
});

describe('back links and breadcrumbs after tabs', () => {
  it('keeps breadcrumbs for Manage/Admin and drops them for tabbed sections', () => {
    const me = getRouteMeta('user', 'user-profile');
    expect(me.back).toBeNull();
    expect(me.crumbs).toBeNull();
    expect(me.pageLabel).toBe('Me');

    const home = getRouteMeta('user', 'codes');
    expect(home.crumbs).toBeNull();
    expect(home.pageLabel).toBe('Home');

    const manage = getRouteMeta('owner', 'manage-members');
    expect(manage.back).toBeNull();
    expect(manage.crumbs).not.toBeNull();
    expect(manage.crumbs[0].label).toBe('Manage');

    const admin = getRouteMeta('owner', 'admin-servers');
    expect(admin.back?.label).toBe('Admin');
    expect(admin.crumbs).not.toBeNull();

    const wikiArticle = getRouteMeta('user', 'wiki?page=combat');
    expect(wikiArticle.crumbs).not.toBeNull();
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

  it('keeps the Invitations badge on the section tab and Me sidebar link', () => {
    expect(app).toContain('.section-tab[data-page="invitations"]');
    expect(app).toContain('#sidebar-nav .nav-item[data-page="me"]');
    expect(app).not.toContain('.nav-item[data-page="invitations"]');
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
