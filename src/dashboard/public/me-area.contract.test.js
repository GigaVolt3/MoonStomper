import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('Me, My guild, Notifications, Settings and Advanced (M1-M6)', () => {
  it('ships the Me area modules and registers their routes', () => {
    for (const file of ['modules/meGuild.js', 'modules/meAdvanced.js', 'modules/settings.js']) {
      expect(existsSync(join(__dirname, file)), file).toBe(true);
    }
    const app = read('app.js');
    for (const route of ['me-guild', 'me-advanced', 'settings', 'notification-settings']) {
      expect(app).toContain(`'${route}':`);
    }
  });

  it('Me hub lists every destination and keeps Manage/Admin role-gated', () => {
    const me = read('modules/me.js');
    for (const label of ['Profile', 'Inbox', 'Invitations', 'Notification settings', 'Settings', 'Redeem codes', 'Get the app', 'Log out']) {
      expect(me).toContain(label);
    }
    expect(me).not.toContain('My guild and rewards');
    expect(me).not.toContain("id: 'me-advanced'");
    expect(me).toContain("user?.role === 'server_admin'");
    expect(me).toContain("user?.role === 'owner'");
    expect(me).toContain('confirmAction');
  });

  it('flattened profile keeps the APIs and validation', () => {
    const profile = read('modules/userProfile.js');
    expect(profile).toContain('renderUserProfile');
    expect(profile).toContain('/api/user/profile/update');
    expect(profile).toContain('validateIgn(');
    expect(profile).toContain('/api/user/vacation/start');
    expect(profile).toContain('/api/user/vacation/extend');
    expect(profile).toContain('/api/user/vacation/end');
    expect(profile).toContain('showDestructiveConfirm');
    expect(profile).toContain("inner_ways");
    expect(profile).toContain("/^\\d{10}$/");
  });

  it('My guild reuses the existing discovery and membership APIs', () => {
    const guild = read('modules/meGuild.js');
    expect(guild).toContain('/api/guild-rewards/my-guilds');
    expect(guild).toContain('/api/servers/discover');
    expect(guild).toContain('/join-request');
    expect(guild).toContain('/activity/membership/request');
    expect(guild).toContain('/activity/my-status');
    // Roster belongs on the guild pages, not on the rewards screen.
    expect(guild).not.toContain('>Roster</a>');
  });

  it('notifications inbox and settings use the existing route APIs', () => {
    const notif = read('modules/userNotifications.js');
    for (const route of ['/api/notifications/history', '/api/notifications/history/read', '/api/notifications/settings', '/api/notifications/levels', '/api/notifications/mutes']) {
      expect(notif).toContain(route);
    }
    for (const tab of ['mentions', 'voice', 'system']) {
      expect(notif).toContain(tab);
    }
  });

  it('settings and advanced keep existing features and destructive confirms', () => {
    const settings = read('modules/settings.js');
    for (const feature of ['Appearance', 'Chat translation', 'Data and offline', 'Updates', 'Account and devices', '/auth/app-login', '/api/account/password/request']) {
      expect(settings).toContain(feature);
    }
    const advanced = read('modules/meAdvanced.js');
    for (const feature of ['AI memories', 'Command activity', 'API keys', '/api/user/memory', '/api/user/commands', '/api/user/keys', '/api/notifications/diag']) {
      expect(advanced).toContain(feature);
    }
    expect(advanced).toContain('showDestructiveConfirm');
    expect(advanced).not.toMatch(/apiKey[^\n]{0,40}(innerHTML|textContent)/);
  });

  it('removes in-page Me back buttons and breadcrumbs now that section tabs exist', () => {
    for (const file of ['modules/userProfile.js', 'modules/settings.js', 'modules/meGuild.js', 'modules/invitations.js', 'modules/userNotifications.js', 'modules/meAdvanced.js']) {
      const module = read(file);
      expect(module, file).not.toContain('Back to Me');
      expect(module, file).not.toContain('Back to Inbox');
      expect(module, file).not.toContain('crumbs: [{ label: \'Me\'');
    }
  });

  it('keeps legacy pages and routes registered', () => {
    const app = read('app.js');
    for (const route of ['user-memory', 'user-activity', 'user-keys', 'guild-public', 'user-profile', 'user-notifications']) {
      expect(app).toContain(`'${route}':`);
    }
  });

  it('has no raw colours in the Me area', () => {
    for (const file of ['modules/me.js', 'modules/meGuild.js', 'modules/meAdvanced.js', 'modules/settings.js', 'modules/userNotifications.js', 'modules/userProfile.js', 'modules/downloads.js', 'me.css']) {
      expect(read(file), file).not.toMatch(/(^|[^&])#[0-9a-fA-F]{6}\b/);
    }
  });
});
