import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('C1-C3 Chat, Me routes and legacy aliases', () => {
  it('ships chat, chatServers and me modules', () => {
    for (const f of ['modules/chat.js', 'modules/chatServers.js', 'modules/me.js']) {
      expect(existsSync(join(__dirname, f)), f).toBe(true);
    }
  });

  it('chat shell has Servers, Messages and Assistant views without a duplicate switcher', () => {
    const chat = read('modules/chat.js');
    expect(chat).toContain('renderChat');
    expect(chat).toContain("'servers'");
    expect(chat).toContain("'messages'");
    expect(chat).toContain("'assistant'");
    // Messages reuses the standalone page unchanged (C3) inside the iframe.
    expect(chat).toContain("'/messages");
    // Assistant keeps its existing page/APIs.
    expect(chat).toContain('user-chat');
    expect(chat).toContain('renderChatServers');
    // Section tabs live in the shell now; the chat module renders no own tabs.
    expect(chat).not.toContain('chat-shell-tabs');
    expect(chat).not.toContain('data-chat-tab');
  });

  it('servers mirror uses the unchanged beta APIs', () => {
    const cs = read('modules/chatServers.js');
    expect(cs).toContain("'/api/beta/servers'");
    expect(cs).toContain('/channels');
    expect(cs).toContain('/members');
    expect(cs).toContain("method: 'POST'");
    expect(cs).toContain("method: 'PATCH'");
    expect(cs).toContain("method: 'DELETE'");
    expect(cs).toContain('/api/beta/stream');
    expect(cs).toContain('EventSource');
    expect(cs).toContain('/api/beta/translate');
    expect(cs).toContain('/api/beta/unfurl');
    expect(cs).toContain('/api/notifications/channel-read');
    expect(cs).toContain('showDestructiveConfirm');
    expect(cs).toContain('stopChatServersStream');
  });

  it('me hub links the existing pages without removing them', () => {
    const me = read('modules/me.js');
    expect(me).toContain('renderMe');
    for (const id of ['user-profile', 'user-notifications', 'invitations', 'notification-settings', 'settings', 'codes', 'downloads']) {
      expect(me).toContain(id);
    }
    expect(me).not.toContain('me-guild');
    expect(me).toContain('/auth/logout');
  });

  it('legacy routes stay registered in the SPA router', () => {
    const app = read('app.js');
    for (const route of ['user-chat', 'user-profile', 'user-notifications', 'downloads', 'chat', 'me', 'me-guild', 'me-advanced', 'settings', 'notification-settings']) {
      expect(app).toContain(`'${route}':`);
    }
    expect(app).toContain("window.location.assign('/messages')");
  });

  it('no raw hex colours in the new modules', () => {
    for (const f of ['modules/chat.js', 'modules/chatServers.js', 'modules/me.js', 'modules/meGuild.js', 'modules/meAdvanced.js', 'modules/settings.js', 'modules/userNotifications.js']) {
      const src = read(f);
      expect(src, f).not.toMatch(/(^|[^&])#[0-9a-fA-F]{6}\b/);
    }
  });
});
