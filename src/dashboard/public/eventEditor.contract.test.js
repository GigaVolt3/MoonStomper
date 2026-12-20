import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');
const events = read('modules/guildEvents.js');
const userEvents = read('modules/userEvents.js');
const bracket = read('js/tournament.js');
const model = read('js/eventEditorModel.js');

describe('event editor contract - shared editor + entry points', () => {
  it('exports openEventEditorModal and uses the documented save pipeline', () => {
    expect(events).toContain('export async function openEventEditorModal(guildId, eventId = null, options = {})');
    expect(events).toContain('events:changed');
    expect(events).toContain('CustomEvent');
    expect(events).toContain('Event created and published.');
    expect(events).not.toContain('Draft saved.');
    expect(events).not.toContain('evt-publish-now');
    expect(events).not.toContain('publish_immediately');
    expect(events).toContain('Event updated and synced to Discord.');
    expect(events).toContain('Event updated for this session only.');
    expect(events).toContain('Event saved, but ${part} failed: ${message || \'Unknown error\'}. Press Save to retry.');
    expect(events).toContain('/api/guild/${currentGuildId}/events`');
    expect(events).toContain("method: 'POST'");
    expect(events).toContain('/api/guild/${currentGuildId}/events/${currentEventId}`');
    expect(events).toContain("method: 'PUT'");
    expect(events).toContain('/api/guild/${currentGuildId}/events/${finalId}/roles');
    expect(events).toContain('/api/events/${finalId}/reminders');
    expect(events).toContain('/api/tournament/${finalId}/judges');
    expect(events).toContain('/api/tournament/${finalId}/judges/${encodeURIComponent(id)}');
    expect(events).toContain('/giveaway/draw');
    expect(events).toContain('layout_config');
    expect(events).toContain('event-templates');
    expect(events).toContain('roles: validRoles');
  });

  it('offers Create event and Create tournament entry points', () => {
    expect(events).toContain('id="btn-create-event"');
    expect(events).toContain('id="btn-create-tournament"');
    expect(events).toContain('data-lucide="trophy"');
    expect(events).toContain("openEventEditorModal(State.currentGuildId, null, { type: 'tournament' })");
    expect(events).toContain('guild.events.new-tournament');
    expect(events).toContain('data-click="guild.events.new-tournament"');
    expect(events).toContain('function buildInitialEditorValues(bootstrap, mode, createType');
    expect(events).toContain('const createWithPresetType = mode === \'create\' && EVENT_TYPES.includes(opts.type);');
    expect(events).toContain('let stepIndex = (createWithPresetType || mode === \'edit\') ? 1 : 0;');
    expect(events).toContain('defaults(type, { now: Date.now() })');
  });

  it('uses the same editor from E-1..E-4 and has no second event form', () => {
    expect(events).toContain('id="btn-create-event"');
    expect(events).toContain('openEventEditorModal(State.currentGuildId, null)');
    expect(events).toContain('openEventEditorModal(guildId, btn.dataset.id)');
    expect(userEvents).toContain('id="btn-create-event-direct"');
    expect(userEvents).toContain("await import('./guildEvents.js')");
    expect(userEvents).toContain('openEventEditorModal(resolvedGuildId, null');
    expect(userEvents).toContain("'+ Create tournament'");
    expect(userEvents).toContain("'+ Create event'");
    expect(userEvents).toContain("type: 'tournament'");
    const handler = userEvents.slice(userEvents.indexOf('const createDirectBtn'), userEvents.indexOf('renderEventsList();'));
    expect(handler).not.toContain("navigate('guild-events')");
    expect(bracket).toContain('data-org-tool="edit">Edit event</button>');
    // E-4: the standalone tournament page lacks the dashboard shell (styles, app
    // wiring), so it must not import the editor; it deep-links into Manage > Events.
    expect(bracket).not.toContain("await import('/modules/guildEvents.js')");
    expect(bracket).toContain("window.location.assign('/guild-events?' + params.toString())");
    expect(bracket).toMatch(/edit: String\(eventId\)/);
    expect(bracket).toContain('return: window.location.pathname');
    expect(events).toContain('openEventEditorModal(deepLink.guild, deepLink.edit)');
    // Return target is restricted to same-site tournament pages (no open redirect).
    expect(events).toContain('/^\\/tournament\\/[A-Za-z0-9_-]+$/.test(ret)');
    expect(userEvents).not.toContain('id="event-editor-form"');
    expect(bracket).not.toContain('id="event-editor-form"');
    const formCount = (events.match(/id="event-editor-form"/g) || []).length;
    expect(formCount).toBe(1);
  });

  it('has exact step labels, type cards, formats and team-mode hints', () => {
    for (const label of ['Type', 'Basics', 'Schedule', 'Signups & roles', 'Type-specific', 'Channels & announcements', 'Advanced']) {
      expect(events).toContain(label);
    }
    for (const value of ['standard', 'giveaway', 'tournament']) expect(events).toContain(value);
    for (const label of ['Standard', 'Giveaway', 'Tournament']) expect(events).toContain(label);
    for (const fmt of ['1v1', '1v1v1', '3v3']) expect(events).toContain(fmt);
    for (const mode of ['fixed', 'random']) {
      expect(events).toContain(mode);
      expect(model).toContain(mode);
    }
    expect(events).toContain('Fixed: each player enters the same team name when registering. Random: players register solo and teams are drawn fresh each round.');
    expect(model).toContain('Random - teams redrawn every round');
    expect(model).toContain('Fixed - players register as a team');
  });

  it('renders the sticky footer in the required order and confines Cancel event to edit', () => {
    const footerIdx = events.indexOf('event-editor-footer sticky-footer');
    expect(footerIdx).toBeGreaterThan(-1);
    const footer = events.slice(footerIdx, footerIdx + 1200);
    expect(footer).toContain('Save as template');
    const back = footer.indexOf('>Back<');
    const next = footer.indexOf('>Next<');
    const save = footer.indexOf('>Save<');
    expect(back).toBeGreaterThan(-1);
    expect(next).toBeGreaterThan(back);
    expect(save).toBeGreaterThan(next);
    expect(footer).not.toContain('>Cancel<');
    expect(events).not.toContain('id="editor-cancel"');
    expect(events).toContain("mode === 'edit' && phase !== 'P4'");
    expect(events).toContain('id="evt-cancel-event"');
    expect(events).toContain('Danger zone');
    expect(events).toContain('No changes can be saved.');
  });
});

describe('event editor contract - field coverage and controls', () => {
  it('covers every backend key and field control from section 4', () => {
    const combined = events + '\n' + model;
    for (const key of [
      'embed_color', 'evt-embed-color', 'reg_open_time', 'evt-reg-open', 'reg_close_time', 'evt-reg-close',
      'auto_channel_type', 'placement_mode', 'podium_json', 'guild_role_id', 'field_key', 'validation_rules',
      'event-templates', 'layout_config', '/reminders', 'target_role_id', 'custom_messages_json',
      'event_type', 'recurrence_days', 'recurrence_weeks', 'max_lives', 'winner_count', 'team_mode',
      'template_id', 'channel_config', 'banner_url', 'auto_role_id', 'auto_channel_type', 'ping_everyone',
      'max_participants', 'allow_waitlist', 'require_approval', 'allow_waitlist'
    ]) {
      expect(combined).toContain(key);
    }
  });

  it('has custom-field, role, role-library, reminder, judge and podium editors', () => {
    expect(events).toContain('field-choices');
    expect(events).toContain('field-choice-input');
    expect(events).toContain('field-key');
    expect(events).toContain('field-validation-rules');
    expect(events).toContain('role-library-link');
    expect(events).toContain('btn-open-role-picker');
    expect(events).toContain('role-name');
    expect(events).toContain('role-slots');
    expect(events).toContain('btn-role-up');
    expect(events).toContain('id="role-library-panel"');
    expect(events).toContain('data-reminder-row');
    expect(events).toContain('evt-judge-input');
    expect(events).toContain('inputmode="numeric"');
    expect(events).toContain('evt-podium-panel');
    expect(events).toContain('evt-podium-1st');
    expect(events).toContain('evt-podium-2nd');
    expect(events).toContain('evt-podium-3rd');
    expect(events).toContain('evt-giveaway-draw');
    expect(events).not.toContain('id="btn-giveaway-draw"');
  });

  it('does not invent settings and keeps read-only tournament facts', () => {
    for (const bad of ['bracket_type', 'name="seed"', 'id="seed"', 'best_of', 'round_count', 'checkin_window', 'cooldown_minutes', 'team_size']) {
      expect(events).not.toContain(bad);
      expect(model).not.toContain(bad);
    }
    expect(events).toContain('No manual seeding');
    expect(events).toContain('always 3 players per team');
    expect(events).toContain('is_healer');
  });

  it('uses shared overlay confirmations and never native confirm/prompt/alert', () => {
    expect(events).not.toContain('window.confirm');
    expect(events).not.toContain('window.prompt');
    expect(events).not.toContain('alert(');
    expect(model).not.toContain('window.confirm');
    expect(model).not.toContain('window.prompt');
    expect(model).not.toContain('alert(');
    expect(events).toContain('confirmAction');
    expect(events).toContain("confirmCopy('discardUnsaved')");
    expect(events).toContain("confirmCopy('cancelEvent'");
    expect(events).toContain("confirmCopy('drawWinners'");
    expect(events).toContain("confirmCopy('removeJudge')");
    expect(events).toContain("confirmCopy('deleteLibraryRole'");
    expect(events).toContain("confirmCopy('replacePodium')");
  });

  it('meets static accessibility, mobile and CSP expectations', () => {
    expect(events).toContain('aria-current="step"');
    expect(events).toContain('role="radio"');
    expect(events).toContain('aria-checked');
    expect(events).toContain('role="radiogroup"');
    expect(events).toContain('aria-describedby');
    expect(events).toContain('role="alert"');
    expect(events).toContain('sticky-footer');
    expect(events).not.toContain('<script');
    expect(events).not.toContain(' onclick=');
    const css = read('components.css');
    expect(css).toContain('.modal.modal-event-editor');
    expect(css).toContain('overflow-x: hidden');
    expect(css).toContain('position: sticky');
  });

  it('keeps existing event signup team/healer contract intact', () => {
    expect(userEvents).toContain('const regBody = { status, role_selected, form_responses, note };');
    expect(userEvents).toContain('regBody.team_id');
    expect(userEvents).toContain('regBody.is_healer');
    expect(events).toContain('is_healer');
    expect(events).toContain('team_id');
  });
});
