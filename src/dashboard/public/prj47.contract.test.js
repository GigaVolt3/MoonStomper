import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('PRJ-47 row 10: nav and filter state exposed to assistive tech', () => {
  const app = read('app.js');

  it('marks the active nav item with aria-current and clears the rest', () => {
    const loop = app.slice(app.indexOf("document.querySelectorAll('.nav-item')"));
    expect(loop).toContain("b.setAttribute('aria-current', 'page')");
    expect(loop).toContain("b.removeAttribute('aria-current')");
  });

  it('keeps the active state on the CSS class as well', () => {
    expect(app).toContain("b.classList.toggle('active', active)");
  });

  it('publishes aria-pressed on the event filter tabs and updates it', () => {
    const events = read('modules/guildEvents.js');
    expect(events).toMatch(/id="filter-tab-active"[^>]*aria-pressed="true"/);
    expect(events).toMatch(/id="filter-tab-history"[^>]*aria-pressed="false"/);
    expect(events).toContain("tabActiveBtn.setAttribute('aria-pressed', 'true')");
    expect(events).toContain("tabActiveBtn.setAttribute('aria-pressed', 'false')");
    expect(events).toContain("tabHistoryBtn.setAttribute('aria-pressed', 'true')");
    expect(events).toContain("tabHistoryBtn.setAttribute('aria-pressed', 'false')");
    expect(events).toContain("btn.setAttribute('aria-pressed', selected ? 'true' : 'false')");
  });

  it('declares scope="col" on every table header cell in the events module', () => {
    const events = read('modules/guildEvents.js');
    const bare = events.match(/<th(?!ead)(?![^>]*scope=)[^>]*>/g) || [];
    expect(bare).toEqual([]);
    expect(events).toContain('<th scope="col"');
  });
});

describe('PRJ-47 row 11: dead HUD/state code removed', () => {
  it('has no syncHUD export or call sites left', () => {
    for (const file of ['core.js', 'app.js']) {
      expect(read(file)).not.toContain('syncHUD');
    }
    for (const mod of ['downloads.js', 'userActivity.js', 'userChat.js', 'userKeys.js', 'userMemory.js', 'userProfile.js']) {
      expect(read(`modules/${mod}`)).not.toContain('syncHUD');
    }
  });

  it('drops the unused EmptyState helper but keeps ErrorState (used by the crash card)', () => {
    const core = read('core.js');
    expect(core).not.toContain('function EmptyState');
    expect(core).toContain('function ErrorState');
    expect(core).toContain('ErrorState,');
    expect(read('app.js')).toContain("ErrorState('Could not load this page'");

    expect(read('modules/tournaments.js')).not.toContain('EmptyState');
  });

  it('handles perfHistory in exactly one branch and keeps no write-only sidebar timer', () => {
    const app = read('app.js');
    const branches = app.match(/msg\.event === 'perfHistory'/g) || [];
    expect(branches).toHaveLength(1);
    expect(app).not.toContain('_sidebarTimer');
  });
});

describe('PRJ-47 row 12: test-user guard compares the pathname only', () => {
  const app = read('app.js');

  it('uses baseRoute, not pageId, against the allowed nav list', () => {
    expect(app).toContain('if (!allowed.includes(baseRoute) && !baseRoute.startsWith(\'wiki\'))');
    expect(app).not.toContain('allowed.includes(pageId)');
  });

  it('computes baseRoute before the guard as path without the query string', () => {
    const base = app.indexOf("const baseRoute = pageId.split('?')[0].toLowerCase();");
    const guard = app.indexOf('allowed.includes(baseRoute)');
    expect(base).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(base);
  });
});
