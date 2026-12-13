import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

// SH5: one global search entry (top bar field, phone Menu entry, Ctrl+K)
// over pages, wiki guides and players. Hits come from the existing
// search APIs, debounced. A player hit lands on Player Search
// pre-filtered, where the card opens the player card (A13).
describe('SH5 global search entry (web)', () => {
  const html = read('index.html');
  const app = read('app.js');
  const core = read('core.js');
  const playerSearch = read('modules/playerSearch.js');

  it('ships a labelled top-bar search entry', () => {
    expect(html).toContain('id="global-search-btn"');
    expect(html).toContain('aria-label="Search guides and players"');
    expect(html).toContain('Search guides and players');
  });

  it('wires the top-bar entry to the palette and adds a phone Menu entry', () => {
    expect(app).toContain("getElementById('global-search-btn')");
    expect(app).toContain('showCommandPalette()');
    expect(app).toContain('id="mobile-nav-search"');
    expect(app).toContain("querySelector('#mobile-nav-search')");
  });

  it('keeps Ctrl+K as the palette shortcut', () => {
    expect(app).toContain("registerShortcut('Ctrl+k', 'Command palette'");
  });

  it('searches wiki and players from the palette with debounce and caps', () => {
    expect(core).toContain("/api/wiki/search?q=' + encodeURIComponent(term)");
    expect(core).toContain("/api/player-search?q=' + encodeURIComponent(term)");
    expect(core).toContain('}, 250);');
    expect(core).toContain('rows.slice(0, 5)');
    expect(core).toContain('playerHits = rows.slice(0, 5)');
  });

  it('navigates wiki hits by slug and player hits pre-filtered', () => {
    expect(core).toContain("window.navigate('wiki?page=' + encodeURIComponent(slug))");
    expect(core).toContain("window.navigate('player-search?q=' + encodeURIComponent(playerQ))");
  });

  it('only queries players when signed in', () => {
    expect(core).toContain('if (State.user) {');
    expect(core).toContain("playerHits = [];");
  });

  it('opens the player card from Player Search cards and honours ?q=', () => {
    expect(playerSearch).toContain('function openPlayerCard(r)');
    expect(playerSearch).toContain('openOverlay({');
    expect(playerSearch).toContain('player.search.open-card');
    expect(playerSearch).toContain("new URLSearchParams(window.location.search).get('q')");
    expect(playerSearch).toContain('await fetchAndRender(initialQ);');
  });
});
