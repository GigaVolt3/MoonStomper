import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// HOME-W wiring: the hub route, server page, stylesheet and card actions
// must stay connected. Static checks catch a refactor that drops home.

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicRoot = join(__dirname, '..');
const dashboardRoot = join(publicRoot, '..');
const read = (rel) => readFileSync(join(publicRoot, rel), 'utf8');

describe('HOME-W route wiring', () => {
  const app = read('app.js');
  const core = read('core.js');
  const server = readFileSync(join(dashboardRoot, 'server.js'), 'utf8');
  const index = read('index.html');
  const home = read('modules/home.js');

  it('registers the SPA route and makes Home a shell destination', () => {
    expect(app).toContain("'home':");
    expect(app).toContain('renderHome()');
    expect(core).toContain("id: 'home', destination: 'home', label: 'Home'");
    expect(app).toContain("savedPage = allowedPages.includes('home')");
  });

  it('serves /home instead of redirecting it and loads home.css', () => {
    expect(server).toMatch(/app\.get\('\/home', \(req, res\) => \{\s*sendIndexHtml\(res, req\);/);
    expect(index).toContain('href="/home.css"');
  });

  it('keeps card retries and actions delegated, never inline handlers', () => {
    expect(home).toContain('data-home-retry');
    expect(home).toContain('data-home-nav');
    expect(home).toContain('data-home-copy');
    expect(home).not.toMatch(/\son(click|error|load)=/i);
  });

  it('renders the dedicated tournament card on Home', () => {
    expect(home).toContain('loadTournamentCard');
    expect(home).toContain('tournamentCardHtml()');
    expect(home).toContain('pickLiveTournament');
  });

  it('preserves Manage section routes and hidden user routes in allowedPages across refreshes', () => {
    expect(app).toContain('MANAGE_SECTIONS.map(s => s.route)');
    expect(app).toContain("'wiki-admin'");
    expect(app).toContain("'user-chat'");
  });
});
