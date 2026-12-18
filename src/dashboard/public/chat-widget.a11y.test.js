import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('PRJ-47: retired Wiki Guide Finder widget is removed', () => {
  it('removes the dead chat widget script', () => {
    expect(existsSync(join(__dirname, 'chat-widget.js'))).toBe(false);
  });

  it('removes the dead chat widget stylesheet', () => {
    expect(existsSync(join(__dirname, 'chat-widget.css'))).toBe(false);
  });

  it('is not mounted by the app shell', () => {
    const html = read('index.html');
    expect(html).not.toContain('/chat-widget.js');
    expect(html).not.toContain('/chat-widget.css');
  });

  it('is not mounted by the messages page', () => {
    const html = read('messages.html');
    expect(html).not.toContain('/chat-widget.js');
    expect(html).not.toContain('/chat-widget.css');
  });

  it('leaves the working assistant in Chat > Assistant', () => {
    expect(existsSync(join(__dirname, 'modules/userChat.js'))).toBe(true);
    expect(read('modules/userChat.js')).toContain('/api/user/chat');
  });
});
