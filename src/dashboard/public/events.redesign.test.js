import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');
const src = read('modules/userEvents.js');

describe('EVT-1 direct create entry (E-2)', () => {
  it('wires the create button to the shared editor instead of navigating to Manage > Events', () => {
    expect(src).toContain('id="btn-create-event-direct"');
    expect(src).toContain("await import('./guildEvents.js')");
    expect(src).toContain('openEventEditorModal(resolvedGuildId, null');
    expect(src).toContain('resolveManagedGuildForCreate');
    expect(src).toContain('/api/my-guilds');
    expect(src).toContain('managedGuildServers.length > 0');
    expect(src).toContain("eventsSegment === 'tournaments' ? '+ Create tournament' : '+ Create event'");
    expect(src).toContain("type: 'tournament'");
    expect(src).toContain("eventsSegment === 'tournaments' ? { type: 'tournament' } : {}");
    expect(src).toContain("State.currentPage = nextPage;");
    const handler = src.slice(src.indexOf('const createDirectBtn'), src.indexOf('renderEventsList();'));
    expect(handler).not.toContain("navigate('guild-events')");
  });
});

describe('EVT-1 events list + tournaments view', () => {
  it('mounts tournaments from the route/segment without its own Events|Tournaments switcher', () => {
    expect(src).not.toContain("id = 'events-segment'");
    expect(src).not.toContain('segmentBar');
    expect(src).not.toContain('data-evsegment="events"');
    expect(src).toContain('renderTournamentDirectory(panel)');
    expect(src).toContain("import { renderTournamentDirectory } from './tournaments.js';");
  });

  it('offers Upcoming/My signups/History tabs', () => {
    for (const id of ['btn-filter-all', 'btn-filter-mine', 'btn-filter-history']) {
      expect(src).toContain(`id="${id}"`);
    }
    expect(src).toContain('Upcoming (');
    expect(src).toContain('My signups (');
    expect(src).toContain('History (');
  });

  it('filters by type chips on every tab, not only history', () => {
    expect(src).toContain('data-evtype="standard"');
    expect(src).toContain('data-evtype="giveaway"');
    expect(src).toContain('data-evtype="tournament"');
    expect(src).toContain("if (selectedEventType !== 'all')");
    expect(src).not.toContain('selectedHistoryType');
  });

  it('shows all eight registration/event status badges', () => {
    for (const label of [
      'Not signed up',
      'Pending approval',
      'Waitlist',
      'Tentative',
      'Declined',
      'Did not join',
      'Paused'
    ]) {
      expect(src).toContain(`>${label}<`);
    }
    expect(src).toContain('>Signed up');
  });

  it('keeps capacity/FULL and recurrence on cards', () => {
    expect(src).toContain('(FULL)');
    expect(src).toContain('event-recurrence');
    expect(src).toContain('Repeats ');
  });
});

describe('EVT-2 single sign-up sheet + roster tab', () => {
  it('uses the unified overlay as one sheet, not separate modals', () => {
    expect(src).toContain('openOverlay({');
    expect(src).toContain('openEventSheet');
    expect(src).not.toContain('openRegistrationModal');
    expect(src).not.toContain('showConfirmDialog');
    expect(src).not.toContain("prompt('Shareable Roster Link:'");
  });

  it('has attendance including Declined, roles, custom fields and a note', () => {
    expect(src).toContain('value="declined"');
    expect(src).toContain('value="tentative"');
    expect(src).toContain('id="reg-note"');
    expect(src).toContain('custom-field-input');
    expect(src).toContain("f.field_type === 'select'");
    expect(src).toContain("label: 'Tank (defense and crowd control)'");
    expect(src).toContain("label: 'Healer (support)'");
    expect(src).toContain("label: 'DPS (offense)'");
    expect(src).not.toContain('Substitute / flex reserve');
  });

  it('disables full roles with a waitlist reason unless already yours', () => {
    expect(src).toContain('const roleDisabled = isFull && !isSelected;');
    expect(src).toContain("roleDisabled ? 'disabled' : ''");
    expect(src).toContain('· Full — waitlist');
    expect(src).toContain('signing up joins the waitlist');
  });

  it('gates signup on an in-game name inside the overlay', () => {
    expect(src).toContain('Set your in-game name first');
    expect(src).toContain("navigate('user-profile')");
  });

  it('includes a Roster tab sharing the public roster rendering', () => {
    expect(src).toContain('data-sheet-tab="roster"');
    expect(src).toContain('data-sheet-tab="details"');
    expect(src).toContain('function rosterDetailsHtml(details)');
    expect(src).toContain('openEventSheet(ev, \'roster\')');
    expect(src).toContain('/roster/${escHtml(ev.id)}');
  });

  it('cancels with an undo toast that re-registers the snapshot', () => {
    expect(src).toContain('showUndoToast(');
    expect(src).toContain('async function restoreRegistration(ev)');
    expect(src).toContain("myReg.status === 'waitlist' ? 'accepted'");
  });

  it('keeps the register POST contract (status/role_selected/form_responses)', () => {
    expect(src).toContain("const regBody = { status, role_selected, form_responses, note };");
    expect(src).toContain("body: JSON.stringify(regBody)");
    expect(src).toContain("regBody.team_id");
    expect(src).toContain("regBody.is_healer");
    expect(src).toContain("api(`/api/user-events/${ev.id}/register`");
    expect(src).toContain("api(`/api/user-events/${ev.id}/cancel`");
  });
});
