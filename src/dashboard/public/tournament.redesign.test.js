import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

const directory = read('modules/tournaments.js');
const events = read('modules/userEvents.js');
const page = read('tournament.html');
const bracket = read('js/tournament.js');
const app = read('app.js');
const core = read('core.js');

describe('TOUR-1 tournaments live under Events', () => {
  it('mounts the real directory in the Tournaments segment', () => {
    expect(events).toContain("import { renderTournamentDirectory } from './tournaments.js';");
    expect(events).toContain('void renderTournamentDirectory(panel);');
    expect(events).not.toContain('data-evsegment');
    expect(core).toContain("id: 'tournaments', label: 'Tournaments', icon: 'trophy', route: 'tournaments'");
    expect(events).toContain("const path = isTournaments ? '/tournaments' : '/user-events'");
  });

  it('keeps the legacy /tournaments route on the same shell page', () => {
    expect(app).toContain("'tournaments':");
    expect(app).toContain("m.renderUserEvents({ segment: 'tournaments' })");
    expect(app).toContain("window.location.assign(`/tournament/${encodeURIComponent(deepId)}`)");
    expect(directory).toContain('export async function renderTournaments()');
  });

  it('redirects /tournaments?eventId= on the server too', () => {
    const server = read('../server.js');
    expect(server).toContain("app.get('/tournaments'");
    expect(server).toContain('req.query.eventId');
    expect(server).toContain('/tournament/${encodeURIComponent(eventId)}');
  });

  it('directory has search, the three filters and full cards', () => {
    expect(directory).toContain('id="tournament-search-input"');
    for (const filter of ['all', 'active', 'completed']) {
      expect(directory).toContain(`data-filter="${filter}"`);
    }
    expect(directory).toContain('participant_count');
    expect(directory).toContain('match_count');
    expect(directory).toContain('max_lives');
    expect(directory).toContain('Champion:');
    expect(directory).toContain('btn-copy-link');
    expect(directory).toContain('/tournament/');
  });
});

describe('TOUR-2 bracket, rounds, standings and rules tabs', () => {
  it('offers the five tournament sub-pages plus the directory', () => {
    for (const tab of ['bracket-map', 'rounds', 'players', 'standings', 'rules']) {
      expect(page).toContain(`data-tab="${tab}"`);
      expect(page).toContain(`data-tab-panel="${tab}"`);
    }
    expect(page).toContain('href="/user-events?segment=tournaments"');
  });

  it('keeps the shared shell destinations and the existing bracket controls', () => {
    for (const href of ['/home', '/user-events', '/me-guild', '/wiki', '/chat', '/me']) {
      expect(page).toContain(`href="${href}"`);
    }
    expect(page).toContain('data-destination="events" aria-current="page"');
    expect(page).toContain('class="tournament-shell-mobile');
    expect(bracket).toContain('id="btn-retry-tournament"');
    for (const id of ['btn-zoom-in', 'btn-zoom-out', 'btn-fit-screen', 'btn-zoom-reset', 'btn-trace-toggle']) {
      expect(page).toContain(`id="${id}"`);
    }
  });

  it('renders a round-by-round list and switches tabs from JS', () => {
    expect(bracket).toContain('function activateTournamentTab(');
    expect(bracket).toContain('function renderRounds(matches)');
    expect(bracket).toContain("const TOURNAMENT_TABS = ['bracket-map', 'rounds', 'players', 'standings', 'rules'];");
    expect(bracket).toContain('renderRounds(data.matches);');
    expect(page).toContain('id="rounds-list"');
    expect(page).toContain('id="rounds-tabs"');
  });

  it('moves the rules content into the Rules tab instead of a floating modal', () => {
    expect(bracket).toContain('function mountRulesContent()');
    expect(bracket).toContain("host.appendChild(body);");
    expect(bracket).toContain("activateTournamentTab('rules')");
  });

  it('keeps the Why/History sheets and the Unavailable group', () => {
    for (const id of ['rank-reason-modal', 'history-modal', 'unavailable-section', 'scoreboard-unavailable-tbody']) {
      expect(page).toContain(`id="${id}"`);
    }
    expect(bracket).toContain("_clickActions['tournament.open-rank-reason']");
    expect(bracket).toContain("_clickActions['tournament.open-history']");
  });
});
