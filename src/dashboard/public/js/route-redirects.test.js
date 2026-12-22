import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROUTE_ALIASES,
  SERVER_PAGE_REDIRECTS,
  ROUTE_DESTINATION,
  resolveRouteAlias,
  destinationForRoute,
  entryForRoute,
  querySuffix,
} from './route-redirects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('SH3 redirect map', () => {
  it('maps every destination alias to a real SPA route', () => {
    expect(ROUTE_ALIASES).toEqual({
      events: 'user-events',
      chat: 'chat',
      me: 'me',
      profile: 'me',
      'community-chat': 'chat',
      notifications: 'user-notifications',
      advanced: 'me-advanced',
      'my-guild': 'me-guild',
      'get-the-app': 'downloads',
      'user-keys': 'me-advanced',
      'user-memory': 'me-advanced',
      'user-activity': 'me-advanced',
      'guild-select': 'manage',
      'guild-overview': 'manage-overview',
      'guild-members': 'manage-members',
      'guild-advanced-roster': 'manage-members',
      'guild-events': 'manage-events',
      'guild-modules': 'manage-modules',
      'guild-logs': 'manage-insights',
      'guild-analytics': 'manage-insights',
      'owner-overview': 'admin',
      'owner-analytics': 'admin-analytics',
      'owner-system': 'admin-system',
      'owner-controls': 'admin-controls',
      'owner-servers': 'admin-servers',
      'owner-console': 'admin-console',
      'owner-database': 'admin-data',
      'owner-storage': 'admin-storage',
      'owner-keys': 'admin-keys',
      'admin-status': 'admin',
      'admin-database': 'admin-data',
    });
    for (const target of Object.values(ROUTE_ALIASES)) {
      expect(ROUTE_DESTINATION[target]).toBeTruthy();
    }
    // Home is a real route now (HOME-W), not an alias.
    expect(ROUTE_DESTINATION.home).toBe('home');
  });

  it('resolves aliases while preserving the query string', () => {
    expect(resolveRouteAlias('home')).toBe('home');
    expect(resolveRouteAlias('events')).toBe('user-events');
    expect(resolveRouteAlias('chat?tab=servers')).toBe('chat?tab=servers');
    expect(resolveRouteAlias('profile')).toBe('me');
    expect(resolveRouteAlias('community-chat?dm=1')).toBe('chat?dm=1');
    expect(resolveRouteAlias('me')).toBe('me');
    expect(resolveRouteAlias('wiki?page=intro')).toBe('wiki?page=intro');
    expect(resolveRouteAlias('')).toBe('');
    expect(resolveRouteAlias(undefined)).toBeUndefined();
  });

  it('iterates the server map: every entry redirects, none loops', () => {
    expect(SERVER_PAGE_REDIRECTS.length).toBeGreaterThan(0);
    for (const { from, to, status } of SERVER_PAGE_REDIRECTS) {
      expect(from.startsWith('/')).toBe(true);
      expect(to.startsWith('/')).toBe(true);
      expect(status).toBe(301);
      expect(to).not.toBe(from);
      // The redirect target must not itself redirect back (no cycles).
      const targetBase = to.slice(1);
      expect(ROUTE_ALIASES[targetBase]).toBeUndefined();
    }
    const wikiMobile = SERVER_PAGE_REDIRECTS.find(r => r.from === '/wiki-mobile');
    expect(wikiMobile).toEqual({ from: '/wiki-mobile', to: '/wiki', status: 301 });
    // HOME-W serves /home; it must not be redirected away.
    expect(SERVER_PAGE_REDIRECTS.some(r => r.from === '/home')).toBe(false);
    // C1: /chat and /me are real SPA pages now, not server redirects.
    expect(SERVER_PAGE_REDIRECTS.some(r => r.from === '/chat')).toBe(false);
    expect(SERVER_PAGE_REDIRECTS.some(r => r.from === '/me')).toBe(false);
  });

  it('preserves query strings on server redirects', () => {
    expect(querySuffix({ originalUrl: '/wiki-mobile?page=combat' })).toBe('?page=combat');
    expect(querySuffix({ originalUrl: '/me' })).toBe('');
    expect(querySuffix({})).toBe('');
  });

  it('groups routes under their shell destination', () => {
    expect(destinationForRoute('codes')).toBe('codes');
    expect(destinationForRoute('downloads')).toBe('me');
    expect(destinationForRoute('player-search')).toBe('guild');
    expect(destinationForRoute('tournaments')).toBe('events');
    expect(destinationForRoute('user-events')).toBe('events');
    expect(destinationForRoute('guild-rewards')).toBe('guild');
    expect(destinationForRoute('wiki')).toBe('wiki');
    expect(destinationForRoute('chat')).toBe('chat');
    expect(destinationForRoute('me')).toBe('me');
    expect(destinationForRoute('user-chat')).toBe('chat');
    expect(destinationForRoute('messages')).toBe('chat');
    expect(destinationForRoute('user-notifications')).toBe('me');
    expect(destinationForRoute('notification-settings')).toBe('me');
    expect(destinationForRoute('me-guild')).toBe('guild');
    expect(destinationForRoute('me-advanced')).toBe('me');
    expect(destinationForRoute('settings')).toBe('me');
    expect(destinationForRoute('user-profile')).toBe('me');
    expect(destinationForRoute('guild-public')).toBe('guild');
    expect(destinationForRoute('manage-members')).toBe('manage');
    expect(destinationForRoute('wiki-admin')).toBe('manage');
    expect(destinationForRoute('admin-servers')).toBe('admin');
    expect(destinationForRoute('owner-overview')).toBe('admin');
  });

  it('assigns Manage/Admin entries by route, excluding member pages', () => {
    expect(entryForRoute('guild-select')).toBe('manage');
    expect(entryForRoute('guild-events')).toBe('manage');
    expect(entryForRoute('wiki-admin')).toBe('manage');
    expect(entryForRoute('guild-rewards')).toBeNull();
    expect(entryForRoute('guild-public')).toBeNull();
    expect(entryForRoute('owner-console')).toBe('admin');
    expect(entryForRoute('wiki')).toBeNull();
  });
});

describe('SH3 server + router wiring', () => {
  const server = read('../../server.js');
  const app = read('../app.js');

  it('server registers every map entry as a redirect', () => {
    expect(server).toContain("from './public/js/route-redirects.js'");
    // Destination aliases are registered by iterating the shared map.
    expect(server).toContain('for (const { from, to, status } of SERVER_PAGE_REDIRECTS)');
    expect(server).toContain("res.redirect(status, to + querySuffix(req))");
    expect(server).toContain("if (from === '/wiki-mobile') continue;");
    // /wiki-mobile redirects beside the wiki routes, preserving the query.
    expect(server).toMatch(/app\.get\('\/wiki-mobile'[\s\S]{0,160}redirect\(301, '\/wiki' \+ querySuffix\(req\)\)/);
  });

  it('SPA router resolves aliases in navigate, init and popstate', () => {
    expect(app).toContain("from './js/route-redirects.js'");
    expect(app).toContain('pageId = resolveRouteAlias(pageId);');
    expect(app).toContain('const urlPageId = rawUrlPageId ? resolveRouteAlias(rawUrlPageId) : rawUrlPageId;');
    expect(app).toContain('unmapped route:');
  });

  it('keeps /messages and every existing SPA route registered', () => {
    for (const route of ['home', 'user-events', 'tournaments', 'wiki-admin', 'owner-overview', 'guild-select']) {
      expect(app).toContain(`'${route}':`);
    }
    expect(app).toContain("window.location.assign('/messages')");
    // C1: Chat shell + Me hub routes registered beside the legacy pages.
    expect(app).toContain("'chat':");
    expect(app).toContain("'me':");
    const core = read('../core.js');
    expect(core).toContain("id: 'chat', destination: 'chat', label: 'Chat'");
    expect(core).toContain("id: 'me', destination: 'me', label: 'Me'");
  });
});
