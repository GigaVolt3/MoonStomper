import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('native full-screen chat shell contract', () => {
  const chat = read('modules/chat.js');
  const servers = read('modules/chatServers.js');
  const css = read('chat.css');

  it('mounts the full-height page hook without the old page header', () => {
    expect(chat).toContain("classList.add('page-chat')");
    expect(chat).toContain('class="chat-shell chat-app"');
    expect(chat).toContain('<h1 class="sr-only">Chat</h1>');
    expect(chat).not.toContain('Servers, messages and the assistant in one place.');
    expect(css).toContain('body.page-chat[data-page="chat"] .page-content');
    expect(css).toContain('height: 100dvh;');
  });

  it('renders the server rail, channel column and slim conversation header', () => {
    expect(servers).toContain('class="cs-rail"');
    expect(servers).toContain('id="cs-back-btn"');
    expect(servers).toContain('id="cs-search-toggle"');
    expect(servers).toContain('id="cs-search"');
    expect(servers).toContain('id="cs-server-name"');
    expect(servers).toContain('title="${escHtml(s.name || \'\')}"');
    expect(css).toMatch(/\.cs-layout\s*\{[^}]*grid-template-columns:\s*72px 240px minmax\(0, 1fr\)/s);
  });

  it('keeps the send button inside the composer input row', () => {
    const row = servers.match(/<div class="cs-composer-row">([\s\S]*?)<\/div>/);
    expect(row).not.toBeNull();
    expect(row[1]).toContain('id="cs-input"');
    expect(row[1]).toContain('id="cs-send"');
    expect(row[1].indexOf('id="cs-input"')).toBeLessThan(row[1].indexOf('id="cs-send"'));
    expect(css).toMatch(/\.cs-composer-row\s*\{[^}]*display:\s*flex/s);
  });
});
