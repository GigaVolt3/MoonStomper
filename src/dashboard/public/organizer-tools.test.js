import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

const page = read('tournament.html');
const bracket = read('js/tournament.js');
const events = read('modules/userEvents.js');
const server = read('../server.js');
const service = read('../../services/eventSyncService.js');
const interaction = read('../../interactions/eventsInteraction.js');

describe('ORG-1 organizer tools sheet (web)', () => {
  it('adds one role-only entry point to the tournament page', () => {
    expect(page).toContain('id="btn-organizer-tools"');
    expect(bracket).toContain("document.getElementById('btn-organizer-tools')");
    expect(bracket).toContain("orgBtn.style.display = canManageTournament ? 'inline-block' : 'none'");
  });

  it('lists every organizer action behind the role gate', () => {
    for (const action of [
      'edit', 'generate', 'declare', 'changewinner', 'reopen', 'nocontest',
      'restart', 'skip', 'end', 'judges', 'role3'
    ]) {
      expect(bracket).toContain(`data-org-tool="${action}"`);
    }
    expect(bracket).toContain("Organizer tools are for organisers and judges only.");
  });

  it('offers Edit event as a non-destructive organizer tool wired to the shared editor', () => {
    expect(bracket).toContain('data-org-tool="edit">Edit event</button>');
    expect(bracket).not.toContain("await import('/modules/guildEvents.js')");
    expect(bracket).toContain("window.location.assign('/guild-events?' + params.toString())");
    expect(bracket).toContain('loadTournamentData(false, true)');
  });

  it('loads overlay and button styles on the standalone tournament page', () => {
    expect(page).toContain('href="/components.css"');
    expect(page).toContain('href="/modals.css"');
  });

  it('reuses the shared overlay and names losses on destructive actions', () => {
    expect(bracket).toContain("await import('/js/overlay.js')");
    expect(bracket).toContain('showDestructiveConfirm({');
    expect(bracket).toContain('losses:');
    for (const phrase of [
      'This match result',
      'Every later round and the podium',
      'The podium and champion'
    ]) {
      expect(bracket).toContain(phrase);
    }
  });

  it('restarts from the whole event or a chosen round and shows the audit log', () => {
    expect(bracket).toContain("value: 'all'");
    expect(bracket).toContain('From Round ${r}');
    expect(bracket).toContain('orgActionLogHtml');
    expect(bracket).toContain('action_logs');
  });

  it('keeps 3v3 role editing in the inline bracket panel and scrolls there from Organizer tools', () => {
    expect(bracket).toContain('chk-3v3-healer');
    expect(bracket).toContain('chk-3v3-checkin');
    expect(bracket).toContain('3v3 role confirmation and matchmaking');
    expect(bracket).toContain("if (tool === 'role3')");
    expect(bracket).toContain("document.getElementById('panel-3v3-roles-container')");
    expect(bracket).toContain('/3v3/confirm-roles');
    expect(bracket).not.toContain('openOrganizer3v3');
  });
});

describe('ORG-1 giveaway draw (web + server)', () => {
  it('shows the draw action to the creator and admins only', () => {
    expect(events).toContain('const canDrawGiveaway = ev.event_type === \'giveaway\'');
    expect(events).toContain('String(State.user.userId) === String(ev.leader_id)');
    expect(events).toContain('id="btn-giveaway-draw"');
    expect(events).toContain('/giveaway/draw');
  });

  it('adds an authorized, additive endpoint', () => {
    expect(server).toContain("app.post('/api/events/:eventId/giveaway/draw', requireAuth");
    expect(server).toContain('Only the giveaway creator or server admins can draw winners.');
    expect(server).toContain("(event.event_type || 'standard') !== 'giveaway'");
    expect(server).toContain('drawGiveawayWinners(botClient');
  });

  it('shares one draw implementation with the bot button', () => {
    expect(service).toContain('export function pickGiveawayWinners');
    expect(service).toContain('export async function drawGiveawayWinners');
    expect(interaction).toContain('drawGiveawayWinners');
    expect(interaction).toContain("await interaction.channel.send({");
  });
});
