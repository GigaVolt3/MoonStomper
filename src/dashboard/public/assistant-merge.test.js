import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('C4 (A10): assistant merged into Chat > Assistant', () => {
  const chat = read('modules/chat.js');
  const assistant = read('modules/userChat.js');
  const html = read('index.html');

  it('renders the assistant inline in the Chat shell', () => {
    expect(chat).toContain('renderUserChat');
    expect(chat).toContain('await renderUserChat(body');
    expect(chat).not.toContain("navigate('user-chat')");
    // The standalone /user-chat route stays available for bookmarks.
    expect(chat).toContain('user-chat');
  });

  it('routes the Assistant tab and ?q= wiki search inside the shell', () => {
    expect(chat).toContain("tab === 'servers' || tab === 'messages' || tab === 'assistant'");
    expect(chat).toContain("navigate(`chat?tab=${next}`)");
    expect(chat).toContain("params.get('q')");
    expect(chat).toContain('messagesFrameSrc');
    expect(chat).toContain("out.set('conversationId', conversationId)");
  });

  it('keeps the assistant behaviours the widget had', () => {
    // SSE stream, stop, model picker and contributor gate are unchanged.
    expect(assistant).toContain("fetch('/api/user/chat'");
    expect(assistant).toContain("mode: 'chat'");
    expect(assistant).toContain("mode: 'wiki'");
    expect(assistant).toContain('chat-stop-btn');
    expect(assistant).toContain('chat-model-select');
    expect(assistant).toContain('Contribute to Unlock');
    // New: regenerate, memories link, suggestions, named-loss clear.
    expect(assistant).toContain('chat-regenerate-btn');
    expect(assistant).toContain('chat-memories-btn');
    expect(assistant).toContain('data-chat-suggestion');
    expect(assistant).toContain('showDestructiveConfirm');
    expect(assistant).toContain('Wiki Guide Finder');
    expect(assistant).toContain('/api/user/chat'); // clear + history untouched
  });

  it('retires the floating widget mount', () => {
    expect(html).not.toContain('/chat-widget.js');
    expect(html).not.toContain('/chat-widget.css');
  });

  it('does not add raw hex colours to the assistant files', () => {
    for (const src of [assistant, chat]) {
      expect(src).not.toMatch(/(^|[^&])#[0-9a-fA-F]{6}\b/);
    }
  });
});
