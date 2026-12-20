import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

const css = read('components.css');
const userEvents = read('modules/userEvents.js');
const guildEvents = read('modules/guildEvents.js');
const tournaments = read('modules/tournaments.js');

describe('website fixes', () => {
  it('keeps all event status tabs visible on narrow screens', () => {
    expect(css).toContain('.events-filter-row { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap;');
    const rule = css.match(/\.events-filter-row \.ds-tabs \{([^}]*)\}/)[1];
    expect(rule).toContain('flex: 0 0 auto');
    expect(rule).toContain('max-width: 100%');
    expect(rule).not.toContain('scrollbar-width: none');
    expect(css).not.toContain('scrollbar-width: none');
  });

  it('counts past paused events as History in user events and guild events', () => {
    expect(userEvents).toContain("const isHistorical = isPast || e.status === 'completed' || e.status === 'cancelled' || e.status === 'deleted';");
    expect(userEvents).not.toContain("isPast && e.status !== 'paused'");
    expect(userEvents).not.toContain("(e.start_time || e.timestamp) < Date.now() && e.status !== 'paused'");
    expect(guildEvents).toContain("if (!(isPast || ev.status === 'completed' || ev.status === 'cancelled' || ev.status === 'deleted')) return false;");
  });

  it('does not treat past paused events as upcoming', () => {
    expect(userEvents).not.toContain('!isPast || e.status === \'paused\'');
    expect(guildEvents).not.toContain('!isPast || e.status === \'paused\'');
  });

  it('treats stale active tournaments as Completed and paused ones as Active', () => {
    expect(tournaments).toContain("const isStaleActive = s === 'active' && Number.isFinite(startMs) && startMs < now - 86400000;");
    expect(tournaments).toContain("return s === 'in_progress' || s === 'open' || s === 'published' || s === 'paused' || (s === 'active' && !isStaleActive);");
    expect(tournaments).toContain("return s === 'completed' || s === 'ended' || s === 'archived' || isStaleActive;");
    expect(tournaments).toContain('startMs = typeof t.start_time');
  });

  it('labels published/open tournaments as Registration Open, not Live', () => {
    expect(tournaments).toContain("label: 'REGISTRATION OPEN'");
    expect(tournaments).toContain("s === 'published' || s === 'open' || s === 'upcoming' || s === 'scheduled'");
    expect(tournaments).toContain("s === 'in_progress' || s === 'live' || s === 'active'");
  });
});
