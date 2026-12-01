import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');


function ruleBody(css, selector) {
  const start = css.indexOf(selector + ' {');
  expect(start).toBeGreaterThan(-1);
  return css.slice(start + selector.length, css.indexOf('}', start));
}

describe('PRJ-47: closed chat widget semantics', () => {
  const css = read('chat-widget.css');
  const js = read('chat-widget.js');

  it('hides the closed window with visibility, not only opacity/pointer-events', () => {
    const closed = ruleBody(css, '.ms-chat-window');
    expect(closed).toContain('visibility: hidden');
    expect(closed).toContain('pointer-events: none');
    expect(closed).toContain('opacity: 0');
  });

  it('restores visibility for the open state', () => {
    const open = ruleBody(css, '.ms-chat-window.is-open');
    expect(open).toContain('visibility: visible');
    expect(open).toContain('pointer-events: auto');
  });

  it('renders the window inert with no dialog role and no aria-modal', () => {
    const tag = js.match(/<div class="ms-chat-window"[^>]*>/);
    expect(tag).not.toBeNull();
    expect(tag[0]).toContain('inert');
    expect(tag[0]).not.toContain('aria-modal');
    expect(tag[0]).not.toMatch(/\brole="dialog"/);
  });

  it('adds dialog semantics and clears inert only while open', () => {
    const open = js.slice(js.indexOf('if (isOpen) {'), js.indexOf('} else {'));
    expect(open).toContain("removeAttribute('inert')");
    expect(open).toContain("setAttribute('role', 'dialog')");
    expect(open).toContain("setAttribute('aria-modal', 'true')");

    const close = js.slice(js.indexOf('} else {', js.indexOf('function toggleChat')));
    expect(close).toContain("removeAttribute('role')");
    expect(close).toContain("removeAttribute('aria-modal')");
    expect(close).toContain("setAttribute('inert', '')");
  });

  it('keeps the launcher state in sync for assistive tech', () => {
    expect(js).toContain("launcher.setAttribute('aria-expanded', 'true')");
    expect(js).toContain("launcher.setAttribute('aria-expanded', 'false')");
  });
});
