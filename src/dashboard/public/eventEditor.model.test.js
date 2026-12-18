import { describe, it, expect } from 'vitest';
import {
  FIELDS, TEMPLATE_FIELDS, STEPS, STEP_IDS, EVENT_TYPES, TYPE_LABELS, PRESET_FIELDS,
  defaults, stepHeading, isFieldVisible, computePhase, getEventPhase, lockReason,
  getFieldLocks, validateStep, validateAll, validateEventForm, allowedStatusTransitions,
  buildPayload, buildEventPayload, buildRolesPayload, buildRemindersPayload,
  buildCustomFieldsPayload, buildTemplateLayout, buildTemplateFromValues, applyTemplate,
  applyTemplatePreset, switchType, confirmCopy, parseDateTime, normalizeType,
  normalizeChannelConfig, normalizePodium
} from './js/eventEditorModel.js';

const FIXED_NOW = new Date(2026, 0, 1, 12, 2, 0).getTime();
const FUTURE_START = '2026-06-01T10:00';
const base = (type = 'standard', extra = {}) => ({
  ...defaults(type, { now: FIXED_NOW }), title: 'Weekly Raid', start_time: FUTURE_START, ...extra
});
const hasError = (step, values, fieldId, message, ctx = {}) =>
  validateStep(step, values, ctx).errors.some(e => e.fieldId === fieldId && e.message === message);

describe('eventEditorModel - field/default/options contract', () => {
  it('has 63 rows (57 main + 6 template), 7 steps, exact ids and type visibility counts', () => {
    expect(FIELDS).toHaveLength(63);
    expect(TEMPLATE_FIELDS).toHaveLength(6);
    const main = FIELDS.filter(f => f.step !== 'template');
    expect(main).toHaveLength(57);
    expect(main.map(f => f.id)).toEqual([
      'E1', 'B1', 'B2', 'B3', 'B4',
      'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8',
      'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11',
      'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18',
      'G1', 'G2', 'G3', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7',
      'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12',
      'A1', 'A2', 'A3', 'A4'
    ]);
    expect(TEMPLATE_FIELDS.map(f => f.id)).toEqual(['TP1', 'TP2', 'TP3', 'TP4', 'TP5', 'TP6']);
    expect(new Set(FIELDS.map(f => f.id)).size).toBe(63);
    expect(STEPS).toHaveLength(7);
    expect(STEP_IDS).toEqual(STEPS.map(s => s.id));
    expect(STEPS.map(s => s.label)).toEqual([
      'Type', 'Basics', 'Schedule', 'Signups & roles', 'Type-specific',
      'Channels & announcements', 'Advanced'
    ]);
    expect(stepHeading('typeSpecific', 'standard')).toBe('Standard options');
    expect(stepHeading('typeSpecific', 'giveaway')).toBe('Giveaway options');
    expect(stepHeading('typeSpecific', 'tournament')).toBe('Tournament options');
    expect(main.filter(f => f.types.includes('standard'))).toHaveLength(47);
    expect(main.filter(f => f.types.includes('giveaway'))).toHaveLength(50);
    expect(main.filter(f => f.types.includes('tournament'))).toHaveLength(54);
    expect(PRESET_FIELDS).toHaveLength(21);
  });

  it('exposes exact type/format/team-mode options', () => {
    const e1 = FIELDS.find(f => f.id === 'E1');
    expect(e1.options.map(o => o.value)).toEqual(['standard', 'giveaway', 'tournament']);
    expect(e1.options.map(o => o.label)).toEqual(['Standard', 'Giveaway', 'Tournament']);
    expect(FIELDS.find(f => f.id === 'T1').options.map(o => o.value)).toEqual(['1v1', '1v1v1', '3v3']);
    const t2 = FIELDS.find(f => f.id === 'T2');
    expect(t2.options.map(o => o.value)).toEqual(['random', 'fixed']);
    expect(t2.options[0].label).toBe('Random - teams redrawn every round');
    expect(t2.options[1].label).toBe('Fixed - players register as a team');
    expect(EVENT_TYPES).toEqual(['standard', 'giveaway', 'tournament']);
    expect(TYPE_LABELS).toEqual({ standard: 'Standard', giveaway: 'Giveaway', tournament: 'Tournament' });
  });

  it('conditional visibility covers type, recurrence, format and channel conditions', () => {
    const v = base('standard', {
      recurrence_type: 'weekly', recurrence_days: ['Mon'], tournament_format: '3v3',
      channel_config: { text: { mode: 'dedicated', channelId: 'c1' }, voice: null }
    });
    expect(isFieldVisible('G1', v)).toBe(false);
    expect(isFieldVisible('T1', v)).toBe(false);
    expect(isFieldVisible('S6', v)).toBe(true);
    expect(isFieldVisible('S7', v)).toBe(true);
    expect(isFieldVisible('S6', base())).toBe(false);
    expect(isFieldVisible('C5', v)).toBe(true);
    expect(isFieldVisible('C7', v)).toBe(true);
    expect(isFieldVisible('C10', v)).toBe(false);
    expect(isFieldVisible('T2', base('tournament', { tournament_format: '3v3' }))).toBe(true);
    expect(isFieldVisible('T2', base('tournament', { tournament_format: '1v1' }))).toBe(false);
    expect(isFieldVisible('G1', base('giveaway'))).toBe(true);
    expect(isFieldVisible('G3', base('giveaway'), 'create')).toBe(false);
    expect(isFieldVisible('G3', base('giveaway'), 'edit')).toBe(true);
    expect(isFieldVisible('S8', base('standard', { recurrence_type: 'weekly' }), 'edit')).toBe(true);
    expect(isFieldVisible('S8', base(), 'edit')).toBe(false);
  });

  it('defaults() matches section 4 defaults', () => {
    const d = defaults('standard', { now: FIXED_NOW });
    expect(d.event_type).toBe('standard');
    expect(d.status).toBe('published');
    expect(d.publish_immediately).toBe(true);
    expect(d.duration_hours).toBe(2);
    expect(d.duration_minutes).toBe(0);
    expect(d.allow_waitlist).toBe(true);
    expect(d.require_approval).toBe(false);
    expect(d.tournament_format).toBe('1v1');
    expect(d.team_mode).toBe('random');
    expect(d.max_lives).toBe(1);
    expect(d.placement_mode).toBe('podium_only');
    expect(d.winner_count).toBe(1);
    expect(d.embed_color).toBe('#5865F2');
    expect(d.auto_channel_type).toBe('none');
    expect(d.recurrence_type).toBe('none');
    expect(d.recurrence_weeks).toBe(0);
    expect(d.roles).toEqual([]);
    expect(d.custom_fields).toEqual([]);
    expect(d.reminders).toEqual([]);
    expect(d.judges).toEqual([]);
    const startMs = parseDateTime(d.start_time);
    expect(startMs).not.toBeNull();
    expect(Math.abs((startMs - FIXED_NOW) - 24 * 60 * 60 * 1000)).toBeLessThanOrEqual(5 * 60 * 1000);
    expect(new Date(startMs).getMinutes() % 5).toBe(0);
    expect(normalizeType('bogus')).toBe('standard');
    expect(parseDateTime('not a date')).toBeNull();
  });
});

describe('eventEditorModel - payload normalisation', () => {
  it('create payload per type normalises hidden fields', () => {
    const standard = buildPayload(base('standard', {
      reward: 'Should clear', winner_count: 9, tournament_format: '3v3', team_mode: 'fixed',
      max_lives: 3, placement_mode: 'none'
    }), 'create');
    expect(standard.reward).toBeNull();
    expect(standard.winner_count).toBe(1);
    expect(standard.tournament_format).toBe('1v1');
    expect(standard.team_mode).toBe('random');
    expect(standard.max_lives).toBe(1);
    expect(standard.placement_mode).toBe('podium_only');
    const giveaway = buildPayload(base('giveaway', {
      reward: 'Nitro', winner_count: 3, tournament_format: '3v3', team_mode: 'fixed', max_lives: 3, placement_mode: 'none'
    }), 'create');
    expect(giveaway.reward).toBe('Nitro');
    expect(giveaway.winner_count).toBe(3);
    expect(giveaway.tournament_format).toBe('1v1');
    expect(giveaway.team_mode).toBe('random');
    expect(giveaway.max_lives).toBe(1);
    expect(giveaway.placement_mode).toBe('podium_only');
    const tournament = buildPayload(base('tournament', {
      reward: 'Trophy', winner_count: 5, tournament_format: '3v3', team_mode: 'fixed', max_lives: 2, placement_mode: 'none'
    }), 'create');
    expect(tournament.reward).toBe('Trophy');
    expect(tournament.winner_count).toBe(1);
    expect(tournament.tournament_format).toBe('3v3');
    expect(tournament.team_mode).toBe('fixed');
    expect(tournament.max_lives).toBe(2);
    expect(tournament.placement_mode).toBe('none');
  });

  it('forces random team mode for non-3v3 and unknown team mode values', () => {
    expect(buildPayload(base('tournament', { tournament_format: '1v1', team_mode: 'fixed' }), 'create').team_mode).toBe('random');
    expect(buildPayload(base('tournament', { tournament_format: '1v1v1', team_mode: 'fixed' }), 'create').team_mode).toBe('random');
    expect(buildPayload(base('tournament', { tournament_format: '3v3', team_mode: 'weird' }), 'create').team_mode).toBe('random');
    expect(buildPayload(base('tournament', { tournament_format: '3v3', team_mode: 'fixed' }), 'create').team_mode).toBe('fixed');
  });

  it('create payload includes gap keys, null clears, channel_config shapes and custom fields', () => {
    const p = buildPayload(base('standard', {
      embed_color: '#112233', status: 'draft', duration_hours: 0, duration_minutes: 0,
      reg_open_time: null, reg_close_time: null, custom_messages_json: '{"hello":"world"}', template_id: 'tpl-1',
      channel_config: { text: { mode: 'dedicated', channelId: 'chan1' }, voice: { mode: 'temp' } },
      custom_fields: [
        { id: 'cf1', label: 'IGN', field_type: 'text', required: true, field_key: 'ign', validation_rules: '{"min":1}' },
        { label: 'Class', field_type: 'select', options: [' Tank ', '', 'DPS'], field_key: 'class' }
      ]
    }), 'create');
    expect(p.embed_color).toBe('#112233');
    expect(p.reg_open_time).toBeNull();
    expect(p.reg_close_time).toBeNull();
    expect(p.end_time).toBeNull();
    expect(p.custom_messages_json).toEqual({ hello: 'world' });
    expect(p.status).toBe('draft');
    expect(p.template_id).toBe('tpl-1');
    expect(p.channel_config).toEqual({ text: { mode: 'dedicated', channelId: 'chan1' }, voice: { mode: 'temp' } });
    expect(p.channel_config.voice).not.toHaveProperty('channelId');
    expect(p.custom_fields[0]).toEqual({
      id: 'cf1', label: 'IGN', field_type: 'text', required: true, options: [],
      field_key: 'ign', validation_rules: { min: 1 }
    });
    expect(p.custom_fields[1]).toEqual({
      label: 'Class', field_type: 'select', required: false, options: ['Tank', 'DPS'],
      field_key: 'class', validation_rules: {}
    });
    expect(p).not.toHaveProperty('podium_json');
    expect(p).not.toHaveProperty('winners_json');
    expect(p).not.toHaveProperty('judges');
    expect(p).not.toHaveProperty('reminders');
    expect(buildPayload(base('standard', { publish_immediately: false }), 'create').status).toBe('draft');
    expect(buildPayload(base('standard', { status: 'draft' }), 'create').status).toBe('draft');
    expect(buildPayload(base('standard'), 'create').status).toBe('published');
    expect(buildPayload(base('standard', { custom_messages_json: null }), 'create').custom_messages_json).toBeNull();
    expect(buildPayload(base('standard', { channel_config: null }), 'create').channel_config).toBeNull();
  });

  it('normalizeChannelConfig handles off, temp and dedicated shapes', () => {
    expect(normalizeChannelConfig(null)).toBeNull();
    expect(normalizeChannelConfig({ text: { mode: 'temp', channelId: 'old' }, voice: null })).toEqual({ text: { mode: 'temp' } });
    expect(normalizeChannelConfig({
      text: { mode: 'dedicated', channelId: 'chan-1' },
      voice: { mode: 'dedicated', channelId: 42 }
    })).toEqual({ text: { mode: 'dedicated', channelId: 'chan-1' }, voice: { mode: 'dedicated', channelId: '42' } });
    expect(normalizeChannelConfig({ text: { mode: 'none' } })).toEqual({});
  });

  it('builds roles/reminders/custom-field payloads', () => {
    expect(buildRolesPayload({
      apply_to: 'this',
      roles: [
        { id: 'row1', name: ' Healer ', emoji: 'x', max_slots: 2, guild_role_id: 'lib-1', sort_order: 99 },
        { name: '   ' },
        { name: 'DPS', emoji: '', max_slots: 0, guild_role_id: null }
      ]
    })).toEqual({
      apply_to: 'this',
      roles: [
        { name: 'Healer', emoji: 'x', max_slots: 2, guild_role_id: 'lib-1' },
        { name: 'DPS', emoji: null, max_slots: 0, guild_role_id: null }
      ]
    });
    expect(buildRemindersPayload({
      reminders: [
        { id: 'r1', remind_at: '2026-05-01T10:00', target_role_id: '123', status: 'pending' },
        { id: 'r2', remind_at: '2026-05-02T10:00', target_role_id: null, status: 'sent', sent: true },
        { remind_at: '2026-05-03T10:00', target_role_id: '' }
      ]
    })).toEqual({
      reminders: [
        { id: 'r1', remind_at: parseDateTime('2026-05-01T10:00'), target_role_id: '123' },
        { remind_at: parseDateTime('2026-05-03T10:00'), target_role_id: null }
      ]
    });
    expect(buildCustomFieldsPayload({
      custom_fields: [{ id: 'cf-1', label: 'IGN', field_type: 'text', required: true, field_key: 'ign', validation_rules: '{"min":1}' }]
    })[0]).toEqual({
      id: 'cf-1', label: 'IGN', field_type: 'text', required: true, options: [],
      field_key: 'ign', validation_rules: { min: 1 }
    });
  });

  it('edit payload sends changed status, apply_to when S8 shown, and changed tournament podium only', () => {
    const same = buildPayload(base('standard', { status: 'published' }), 'edit', { originalStatus: 'published' });
    expect(same).not.toHaveProperty('status');
    expect(same).not.toHaveProperty('apply_to');
    expect(same).not.toHaveProperty('podium_json');
    expect(buildPayload(base('standard', { status: 'paused' }), 'edit', { originalStatus: 'published' }).status).toBe('paused');
    expect(buildPayload(base('standard', { status: 'active' }), 'edit', { originalStatus: 'active' }).status).toBe('published');
    const series = buildPayload(base('standard', { recurrence_type: 'weekly', recurrence_days: ['Mon'], apply_to: 'this' }), 'edit', {
      originalStatus: 'published', original: { recurrence_type: 'weekly' }
    });
    expect(series.apply_to).toBe('this');
    const unchangedPodium = buildPayload(base('tournament', { podium_json: { '1st': 'A', '2nd': '', '3rd': '' } }), 'edit', {
      originalStatus: 'published', phase: 'P3', original: { podium_json: { '1st': 'A', '2nd': '', '3rd': '' } }
    });
    expect(unchangedPodium).not.toHaveProperty('podium_json');
    const changedPodium = buildPayload(base('tournament', { podium_json: { '1st': 'B', '2nd': '', '3rd': '' } }), 'edit', {
      originalStatus: 'published', phase: 'P3', original: { podium_json: { '1st': 'A', '2nd': '', '3rd': '' } }
    });
    expect(changedPodium.podium_json).toEqual({ '1st': 'B', '2nd': '', '3rd': '' });
    expect(buildPayload(base('giveaway', { podium_json: { '1st': 'X' } }), 'edit', { originalStatus: 'published', phase: 'P3' })).not.toHaveProperty('podium_json');
  });
});

describe('eventEditorModel - type switching', () => {
  it('carries reward text between Giveaway and Tournament and clears hidden values', () => {
    const giveaway = base('giveaway', { reward: '500 Gold', winner_count: 5 });
    const toTournament = switchType(giveaway, 'tournament', { mode: 'edit' });
    expect(toTournament.allowed).toBe(true);
    expect(toTournament.values.event_type).toBe('tournament');
    expect(toTournament.values.reward).toBe('500 Gold');
    expect(toTournament.values.winner_count).toBe(1);
    expect(toTournament.values.tournament_format).toBe('1v1');
    expect(toTournament.values.team_mode).toBe('random');
    expect(toTournament.values.max_lives).toBe(1);
    expect(toTournament.values.placement_mode).toBe('podium_only');
    expect(toTournament.clearedFields).toContain('winner_count');
    expect(toTournament.confirm).toBeTruthy();
    expect(toTournament.confirm.danger).toBe(true);

    const tournament = base('tournament', {
      reward: 'Trophy', tournament_format: '3v3', team_mode: 'fixed', max_lives: 3, placement_mode: 'none',
      judges: ['111', { user_id: '222' }]
    });
    const toGiveaway = switchType(tournament, 'giveaway', { mode: 'edit' });
    expect(toGiveaway.allowed).toBe(true);
    expect(toGiveaway.values.reward).toBe('Trophy');
    expect(toGiveaway.values.winner_count).toBe(1);
    expect(toGiveaway.values.tournament_format).toBe('1v1');
    expect(toGiveaway.values.team_mode).toBe('random');
    expect(toGiveaway.values.max_lives).toBe(1);
    expect(toGiveaway.values.placement_mode).toBe('podium_only');
    expect(toGiveaway.values.judges).toEqual([]);
    expect(toGiveaway.removedJudges).toEqual(['111', '222']);
    expect(toGiveaway.confirm.title).toBe('Change event type from Tournament to Giveaway?');
    expect(toGiveaway.confirm.body).toContain('removes 2 tournament judge(s)');

    const toStandard = switchType(tournament, 'standard', { mode: 'edit' });
    expect(toStandard.allowed).toBe(true);
    expect(toStandard.values.reward).toBeNull();
    expect(toStandard.values.winner_count).toBe(1);
    expect(toStandard.values.tournament_format).toBe('1v1');
    expect(toStandard.values.team_mode).toBe('random');
    expect(toStandard.values.max_lives).toBe(1);
    expect(toStandard.values.placement_mode).toBe('podium_only');
    expect(toStandard.values.judges).toEqual([]);
  });

  it('blocks type switching when registrations, bracket, winners or matches exist', () => {
    const v = base('giveaway');
    expect(switchType(v, 'standard', { hasRegistrations: true }).allowed).toBe(false);
    expect(switchType(v, 'standard', { bracketStarted: true }).allowed).toBe(false);
    expect(switchType(v, 'standard', { winners: [{ user_id: '1' }] }).allowed).toBe(false);
    expect(switchType(v, 'standard', { matches: [{ player_ids: ['1', '2'] }] }).allowed).toBe(false);
    expect(switchType(v, 'standard', { participants: [{ status: 'declined' }] }).allowed).toBe(true);
    expect(switchType(v, 'standard', { participants: [{ status: 'accepted' }] }).allowed).toBe(false);
    const blocked = switchType(v, 'standard', { hasRegistrations: true });
    expect(blocked.blocked).toBe(true);
    expect(blocked.values.event_type).toBe('giveaway');
    expect(switchType(base('giveaway'), 'tournament', { mode: 'create' }).confirm).toBeNull();
  });
});


describe('eventEditorModel - status transitions', () => {
  it('allows draft/published on create and exact edit transitions', () => {
    expect(allowedStatusTransitions('', { mode: 'create' })).toEqual(['draft', 'published']);
    expect(allowedStatusTransitions('draft')).toEqual(['draft', 'published']);
    expect(allowedStatusTransitions('published')).toEqual(['published', 'paused']);
    expect(allowedStatusTransitions('paused')).toEqual(['paused', 'published']);
    expect(allowedStatusTransitions('completed')).toEqual([]);
    expect(allowedStatusTransitions('cancelled')).toEqual([]);
    expect(allowedStatusTransitions('deleted')).toEqual([]);
    expect(allowedStatusTransitions('active')).toEqual(['published', 'paused']);
    expect(allowedStatusTransitions('published')).not.toContain('draft');
  });

  it('validates B4 per phase and rejects invalid transitions', () => {
    const edit = (status, originalStatus) => validateStep('basics', base('standard', { status }), { mode: 'edit', originalStatus });
    expect(edit('published', 'draft').valid).toBe(true);
    expect(edit('published', 'published').valid).toBe(true);
    expect(edit('paused', 'published').valid).toBe(true);
    expect(edit('published', 'paused').valid).toBe(true);
    expect(edit('draft', 'published').valid).toBe(false);
    expect(edit('published', 'completed').valid).toBe(false);
    expect(edit('published', 'cancelled').valid).toBe(false);
    expect(edit('unknown', 'published').errors.map(e => e.message)).toContain('Choose a valid status for this phase.');
    expect(validateStep('basics', base('standard', { status: 'bogus' }), { mode: 'create' }).valid).toBe(false);
    expect(validateStep('basics', base('standard', { publish_immediately: false }), { mode: 'create' }).valid).toBe(true);
  });

  it('create payload status follows publish toggle and draft status', () => {
    expect(buildPayload(base('standard', { publish_immediately: false }), 'create').status).toBe('draft');
    expect(buildPayload(base('standard', { status: 'draft' }), 'create').status).toBe('draft');
    expect(buildPayload(base('standard'), 'create').status).toBe('published');
  });
});

describe('eventEditorModel - phase computation', () => {
  const wrap = (event, participants = [], matches = []) => ({ event, participants, matches });
  const ev = (extra = {}) => ({ event_type: 'standard', status: 'published', ...extra });

  it('computes P0, P1, P2, P3 and P4 including BYE-only matches and giveaway winners', () => {
    expect(computePhase(null)).toBe('P0');
    expect(computePhase({ mode: 'create' })).toBe('P0');
    expect(computePhase(wrap(ev({ status: 'draft' })))).toBe('P0');
    expect(computePhase(wrap(ev({ status: 'draft' }), [{ status: 'declined' }]))).toBe('P0');
    expect(computePhase(wrap(ev()))).toBe('P1');
    expect(computePhase(wrap(ev({ status: 'paused' })))).toBe('P1');
    expect(computePhase(wrap(ev({ status: 'active' })))).toBe('P1');
    expect(getEventPhase(ev(), [], [])).toBe('P1');
    expect(computePhase(wrap(ev(), [{ status: 'accepted' }]))).toBe('P2');
    expect(computePhase(wrap(ev(), [{ status: 'pending' }]))).toBe('P2');
    expect(computePhase(wrap(ev(), [{ status: 'declined' }]))).toBe('P1');
    const tournament = ev({ event_type: 'tournament' });
    expect(computePhase(wrap(tournament, [{ status: 'accepted' }], [{ player_ids: ['BYE', 'BYE'] }]))).toBe('P2');
    expect(computePhase(wrap(tournament, [{ status: 'accepted' }], [{ player_ids: ['BYE'] }, { player_ids: [] }]))).toBe('P2');
    expect(computePhase(wrap(tournament, [{ status: 'accepted' }], [{ player_ids: ['p1', 'BYE'] }]))).toBe('P3');
    expect(computePhase(wrap(ev(), [], [{ player_ids: ['p1', 'p2'] }]))).toBe('P1');
    expect(computePhase(wrap(ev({ status: 'completed' })))).toBe('P4');
    expect(computePhase(wrap(ev({ status: 'cancelled' })))).toBe('P4');
    expect(computePhase(wrap(ev({ status: 'deleted' })))).toBe('P4');
    expect(computePhase(wrap(ev({ event_type: 'giveaway', status: 'published', winners_json: '[{"user_id":"1"}]' })))).toBe('P4');
    expect(computePhase(wrap(ev({ event_type: 'giveaway', status: 'published', winners_json: '[]' }), [{ status: 'accepted' }]))).toBe('P2');
  });
});

describe('eventEditorModel - status transitions and phase', () => {
  it('computes allowed status transitions and rejects invalid B4 edits', () => {
    expect(allowedStatusTransitions('', { mode: 'create' })).toEqual(['draft', 'published']);
    expect(allowedStatusTransitions('draft')).toEqual(['draft', 'published']);
    expect(allowedStatusTransitions('published')).toEqual(['published', 'paused']);
    expect(allowedStatusTransitions('paused')).toEqual(['paused', 'published']);
    expect(allowedStatusTransitions('completed')).toEqual([]);
    expect(allowedStatusTransitions('cancelled')).toEqual([]);
    expect(allowedStatusTransitions('active')).toEqual(['published', 'paused']);
    const edit = (status, originalStatus) => validateStep('basics', base('standard', { status }), { mode: 'edit', originalStatus });
    expect(edit('published', 'draft').valid).toBe(true);
    expect(edit('paused', 'published').valid).toBe(true);
    expect(edit('published', 'paused').valid).toBe(true);
    expect(edit('draft', 'published').valid).toBe(false);
    expect(edit('published', 'completed').valid).toBe(false);
    expect(edit('published', 'cancelled').valid).toBe(false);
    expect(edit('unknown', 'published').errors.map(e => e.message)).toContain('Choose a valid status for this phase.');
    expect(validateStep('basics', base('standard', { status: 'bogus' }), { mode: 'create' }).valid).toBe(false);
  });

  it('computes phases P0-P4 with the BYE-only bracket guard', () => {
    const wrap = (event, participants = [], matches = []) => ({ event, participants, matches });
    const ev = (extra = {}) => ({ event_type: 'standard', status: 'published', ...extra });
    expect(computePhase(null)).toBe('P0');
    expect(computePhase({ mode: 'create' })).toBe('P0');
    expect(computePhase(wrap(ev({ status: 'draft' })))).toBe('P0');
    expect(computePhase(wrap(ev()))).toBe('P1');
    expect(computePhase(wrap(ev({ status: 'paused' })))).toBe('P1');
    expect(computePhase(wrap(ev({ status: 'active' })))).toBe('P1');
    expect(getEventPhase(ev(), [], [])).toBe('P1');
    expect(computePhase(wrap(ev(), [{ status: 'accepted' }]))).toBe('P2');
    expect(computePhase(wrap(ev(), [{ status: 'declined' }]))).toBe('P1');
    const tournament = ev({ event_type: 'tournament' });
    expect(computePhase(wrap(tournament, [{ status: 'accepted' }], [{ player_ids: ['BYE', 'BYE'] }]))).toBe('P2');
    expect(computePhase(wrap(tournament, [{ status: 'accepted' }], [{ player_ids: ['BYE'] }, { player_ids: [] }]))).toBe('P2');
    expect(computePhase(wrap(tournament, [{ status: 'accepted' }], [{ player_ids: ['p1', 'BYE'] }]))).toBe('P3');
    expect(computePhase(wrap(ev(), [], [{ player_ids: ['p1', 'p2'] }]))).toBe('P1');
    expect(computePhase(wrap(ev({ status: 'completed' })))).toBe('P4');
    expect(computePhase(wrap(ev({ status: 'cancelled' })))).toBe('P4');
    expect(computePhase(wrap(ev({ status: 'deleted' })))).toBe('P4');
    expect(computePhase(wrap(ev({ event_type: 'giveaway', winners_json: '[{"user_id":"1"}]' })))).toBe('P4');
    expect(computePhase(wrap(ev({ event_type: 'giveaway', winners_json: '[]' }), [{ status: 'accepted' }]))).toBe('P2');
  });
});

describe('eventEditorModel - lock matrix P0-P4', () => {
  it('P0 no locks; P1 E1 confirm; P2 locks type/format/template and confirms team-mode/lives/placement', () => {
    const p0 = getFieldLocks('P0');
    for (const id of Object.keys(p0)) expect(p0[id].locked).toBe(false);
    const p1 = getFieldLocks('P1');
    expect(p1.E1).toMatchObject({ locked: false, confirm: true, state: 'confirm' });
    expect(lockReason('E1', 'P1')).toBeNull();
    const p2 = getFieldLocks('P2', { type: 'tournament', tournament_format: '3v3' });
    expect(p2.E1).toMatchObject({ locked: true, state: 'locked' });
    expect(p2.T1.locked).toBe(true);
    expect(p2.B3.locked).toBe(true);
    expect(lockReason('E1', 'P2')).toBe('Locked after signups start.');
    expect(lockReason('T1', 'P2')).toBe('Locked after signups start.');
    expect(p2.T2).toMatchObject({ locked: false, confirm: true });
    expect(p2.T3).toMatchObject({ locked: false, confirm: true });
    expect(p2.T4).toMatchObject({ locked: false, confirm: true });
    expect(p2.R1.locked).toBe(false);
    expect(p2.T5.locked).toBe(false);
    expect(p2.T6.locked).toBe(false);
  });

  it('P2 row locks: role rename when selected and custom type/options/key/validation when answered', () => {
    expect(lockReason('R5', 'P2')).toBeNull();
    expect(lockReason('R5', 'P2', { selectedRoleRegistrants: 3 })).toBe('Locked because 3 registrants selected this role.');
    for (const id of ['R13', 'R15', 'R16', 'R17']) {
      expect(lockReason(id, 'P2', { savedFieldAnswers: 2 })).toBe('Locked because 2 saved answers use this field.');
    }
    const locks = getFieldLocks('P2', { type: 'tournament', selectedRoleRegistrants: 1, savedFieldAnswers: 4 });
    expect(locks.R5).toMatchObject({ locked: true, reason: 'Locked because 1 registrants selected this role.' });
    expect(locks.R13).toMatchObject({ locked: true, reason: 'Locked because 4 saved answers use this field.' });
    expect(locks.R12.locked).toBe(false);
    expect(locks.R14.locked).toBe(false);
    expect(locks.R18.locked).toBe(false);
  });

  it('P3 locks registration/team_mode/lives/placement/recurrence/reminders and allows judges/presentation/podium with confirm', () => {
    const locks = getFieldLocks('P3', {
      type: 'tournament', tournament_format: '3v3', posted: true, channelChanged: true, existingPodium: true
    });
    for (const id of [
      'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18',
      'T2', 'T3', 'T4', 'S3', 'S4', 'S5', 'S6', 'S7', 'A2', 'A3'
    ]) {
      expect(locks[id].locked).toBe(true);
      expect(locks[id].reason).toBe('Locked after the bracket starts.');
    }
    expect(locks.T6).toMatchObject({ locked: false, confirm: true });
    expect(locks.T7).toMatchObject({ locked: false, confirm: true });
    expect(locks.C1).toMatchObject({ locked: false, confirm: true });
    expect(locks.C2.locked).toBe(false);
    expect(locks.B1.locked).toBe(false);
    expect(locks.T5.locked).toBe(false);
    expect(locks.S1.locked).toBe(false);
    expect(locks.S2.locked).toBe(false);
    expect(lockReason('T2', 'P3')).toBe('Locked after the bracket starts.');
    expect(lockReason('A2', 'P3')).toBe('Locked after the bracket starts.');
    expect(lockReason('T6', 'P3')).toBeNull();
  });

  it('P4 locks all except completed-tournament podium override and guild role library', () => {
    const locks = getFieldLocks('P4');
    for (const id of ['E1', 'B1', 'S1', 'R1', 'T1', 'C1', 'A1', 'G1', 'T6', 'T7']) {
      expect(locks[id].locked).toBe(true);
      expect(locks[id].reason).toBe('This event is completed or cancelled and can no longer be edited.');
    }
    for (const id of ['R9', 'R10', 'R11']) expect(lockReason(id, 'P4')).toBeNull();
    expect(lockReason('T7', 'P4', { type: 'tournament', status: 'completed' })).toBeNull();
    expect(lockReason('T7', 'P4', { type: 'tournament', status: 'cancelled' })).toBe('This event is completed or cancelled and can no longer be edited.');
    expect(lockReason('B1', 'P4', { type: 'tournament', status: 'completed' })).toBe('This event is completed or cancelled and can no longer be edited.');
    const completed = getFieldLocks('P4', { type: 'tournament', status: 'completed', existingPodium: true });
    expect(completed.T7).toMatchObject({ locked: false, confirm: true });
    expect(completed.B1.locked).toBe(true);
  });
});

describe('eventEditorModel - lock matrix', () => {
  it('P0 no locks; P1 E1 confirm; P2 locks type/format/template and confirms T2-T4', () => {
    const p0 = getFieldLocks('P0');
    for (const id of Object.keys(p0)) expect(p0[id].locked).toBe(false);
    expect(p0.E1.state).toBe('edit');
    const p1 = getFieldLocks('P1');
    expect(p1.E1).toMatchObject({ locked: false, confirm: true, state: 'confirm' });
    expect(lockReason('E1', 'P1')).toBeNull();
    const p2 = getFieldLocks('P2', { type: 'tournament' });
    expect(p2.E1).toMatchObject({ locked: true, state: 'locked', reason: 'Locked after signups start.' });
    expect(p2.T1.locked).toBe(true);
    expect(p2.B3.locked).toBe(true);
    expect(lockReason('E1', 'P2')).toBe('Locked after signups start.');
    expect(p2.R1.locked).toBe(false);
    expect(p2.T2).toMatchObject({ locked: false, confirm: true });
    expect(p2.T3).toMatchObject({ locked: false, confirm: true });
    expect(p2.T4).toMatchObject({ locked: false, confirm: true });
    expect(p2.T6.locked).toBe(false);
  });

  it('P2 row-level role and custom-field locks', () => {
    expect(lockReason('R5', 'P2')).toBeNull();
    expect(lockReason('R5', 'P2', { selectedRoleRegistrants: 3 })).toBe('Locked because 3 registrants selected this role.');
    expect(lockReason('R12', 'P2', { savedFieldAnswers: 2 })).toBeNull();
    for (const id of ['R13', 'R15', 'R16', 'R17']) {
      expect(lockReason(id, 'P2', { savedFieldAnswers: 2 })).toBe('Locked because 2 saved answers use this field.');
    }
    const locks = getFieldLocks('P2', { type: 'tournament', selectedRoleRegistrants: 1, savedFieldAnswers: 4 });
    expect(locks.R5.locked).toBe(true);
    expect(locks.R5.reason).toBe('Locked because 1 registrants selected this role.');
    expect(locks.R13.locked).toBe(true);
    expect(locks.R12.locked).toBe(false);
    expect(locks.R14.locked).toBe(false);
    expect(locks.R18.locked).toBe(false);
  });

  it('P3 locks registration/team_mode/lives/placement/recurrence/reminders; allows judges/presentation/podium', () => {
    const locks = getFieldLocks('P3', { type: 'tournament', posted: true, channelChanged: true, existingPodium: true });
    for (const id of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18',
      'T2', 'T3', 'T4', 'S3', 'S4', 'S5', 'S6', 'S7', 'A2', 'A3']) {
      expect(locks[id].locked).toBe(true);
      expect(locks[id].reason).toBe('Locked after the bracket starts.');
    }
    expect(locks.T6.locked).toBe(false);
    expect(locks.T6.confirm).toBe(true);
    expect(locks.T7.locked).toBe(false);
    expect(locks.T7.confirm).toBe(true);
    expect(locks.C1.locked).toBe(false);
    expect(locks.C1.confirm).toBe(true);
    expect(locks.B1.locked).toBe(false);
    expect(locks.T5.locked).toBe(false);
    expect(locks.S1.locked).toBe(false);
    expect(lockReason('A2', 'P3')).toBe('Locked after the bracket starts.');
    expect(lockReason('T6', 'P3')).toBeNull();
  });

  it('P4 terminal locks all except completed-tournament podium override and guild role library', () => {
    const terminal = 'This event is completed or cancelled and can no longer be edited.';
    const locks = getFieldLocks('P4');
    for (const id of ['E1', 'B1', 'S1', 'R1', 'T1', 'C1', 'A1', 'G1', 'T6', 'T7']) {
      expect(locks[id].locked).toBe(true);
      expect(locks[id].reason).toBe(terminal);
    }
    for (const id of ['R9', 'R10', 'R11']) expect(lockReason(id, 'P4')).toBeNull();
    expect(lockReason('T7', 'P4', { type: 'tournament', status: 'completed' })).toBeNull();
    expect(lockReason('T7', 'P4', { type: 'tournament', status: 'cancelled' })).toBe(terminal);
    expect(lockReason('B1', 'P4', { type: 'tournament', status: 'completed' })).toBe(terminal);
    const completed = getFieldLocks('P4', { type: 'tournament', status: 'completed', existingPodium: true });
    expect(completed.T7.locked).toBe(false);
    expect(completed.T7.confirm).toBe(true);
    expect(completed.B1.locked).toBe(true);
  });
});

describe('eventEditorModel - validation messages', () => {
  it('validates basics, type, schedule bounds and past-end guard', () => {
    expect(hasError('basics', base('standard', { title: '  ' }), 'B1', 'Enter a title.')).toBe(true);
    expect(hasError('type', base('standard', { event_type: 'bad' }), 'E1', 'Choose an event type.')).toBe(true);
    expect(hasError('schedule', base('standard', { start_time: 'nope' }), 'S1', 'Enter a valid start date and time.')).toBe(true);
    expect(hasError('schedule', base('standard', { duration_hours: 49 }), 'S2', 'Duration must be 0-48 hours and 0-59 minutes. A non-zero duration must end after the start.')).toBe(true);
    expect(hasError('schedule', base('standard', { duration_minutes: 60 }), 'S2', 'Duration must be 0-48 hours and 0-59 minutes. A non-zero duration must end after the start.')).toBe(true);
    const v = base('standard');
    expect(hasError('schedule', { ...v, reg_open_time: '2026-06-01T09:00', reg_close_time: '2026-06-01T08:00' }, 'S3', 'Registration open time must be before registration closes and before the event ends.')).toBe(true);
    expect(hasError('schedule', { ...v, reg_close_time: '2026-06-01T13:00' }, 'S4', 'Registration close time must be after registration opens and before the event ends.')).toBe(true);
    expect(validateStep('schedule', { ...v, duration_hours: 0, duration_minutes: 0 }).valid).toBe(true);
    expect(hasError('schedule', { ...v, start_time: '2026-06-01T08:00' }, 'S2', 'End time is in the past - the scheduler would complete this event. Extend it instead.', { bracketStarted: true, now: Date.UTC(2026, 5, 2) })).toBe(true);
  });

  it('validates recurrence, custom fields, giveaway and tournament options', () => {
    expect(hasError('schedule', base('standard', { recurrence_type: 'weird' }), 'S5', 'Choose a repeat frequency.')).toBe(true);
    expect(hasError('schedule', base('standard', { recurrence_type: 'weekly', recurrence_days: [] }), 'S6', 'Select at least one weekday for a repeating event.')).toBe(true);
    expect(hasError('schedule', base('standard', { recurrence_type: 'weekly', recurrence_days: ['Mon'], recurrence_indefinite: false, recurrence_weeks: 53 }), 'S7', 'Enter a whole number of 0-52 weeks (0 = indefinitely).')).toBe(true);
    expect(validateStep('schedule', base('standard', { recurrence_type: 'weekly', recurrence_days: ['Mon'], recurrence_indefinite: false, recurrence_weeks: 4 })).valid).toBe(true);
    expect(hasError('signups', base('standard', { custom_fields: [{ label: 'C', field_type: 'select', options: [], field_key: 'c' }] }), 'R15', 'Add at least one choice for a dropdown field.')).toBe(true);
    expect(hasError('signups', base('standard', { custom_fields: [{ label: 'A', field_type: 'text', field_key: 'same' }, { label: 'B', field_type: 'text', field_key: 'same' }] }), 'R16', 'Use 1-40 lowercase letters, numbers or underscores. Field keys must be unique.')).toBe(true);
    expect(hasError('signups', base('standard', { custom_fields: [{ label: 'A', field_type: 'text', field_key: 'Bad Key!' }] }), 'R16', 'Use 1-40 lowercase letters, numbers or underscores. Field keys must be unique.')).toBe(true);
    expect(hasError('signups', base('standard', { custom_fields: [{ label: 'A', field_type: 'text', field_key: 'a', validation_rules: '{bad' }] }), 'R17', 'Enter a JSON object, for example {"min": 1}.')).toBe(true);
    expect(hasError('typeSpecific', base('giveaway', { reward: ' ' }), 'G1', 'Enter a prize or reward description.')).toBe(true);
    expect(hasError('typeSpecific', base('tournament', { tournament_format: '2v2' }), 'T1', 'Choose a tournament format.')).toBe(true);
    expect(hasError('typeSpecific', base('tournament', { max_lives: 4 }), 'T3', 'Choose 1, 2 or 3 lives.')).toBe(true);
    expect(validateStep('typeSpecific', base('tournament', { max_lives: 5 }), { existingMaxLives: 5 }).valid).toBe(true);
    expect(hasError('typeSpecific', base('tournament', { judges: ['abc'] }), 'T6', 'Enter a Discord user ID using numbers only.')).toBe(true);
  });

  it('validates channels, reminders and custom messages JSON', () => {
    expect(hasError('channels', base('standard', { auto_channel_type: 'thread', channel_id: '' }), 'C3', 'Choose an announcement channel first, or set this to None.')).toBe(true);
    expect(hasError('channels', base('standard', { channel_config: { text: { mode: 'dedicated', channelId: '' } } }), 'C7', 'Choose a text channel.')).toBe(true);
    expect(hasError('channels', base('standard', { banner_url: 'ftp://x/y.png' }), 'C11', 'Enter a full http(s) image URL.')).toBe(true);
    expect(hasError('channels', base('standard', { embed_color: 'blue' }), 'C12', 'Enter a hex colour like #5865F2.')).toBe(true);
    expect(validateStep('channels', base('standard', { banner_url: 'https://example.com/x.png' })).valid).toBe(true);
    expect(hasError('advanced', base('standard', { reminders: [{ remind_at: '' }] }), 'A2', 'Enter a valid reminder date and time.', { now: Date.UTC(2026, 0, 2) })).toBe(true);
    expect(hasError('advanced', base('standard', { reminders: [{ remind_at: '2026-05-01T10:00' }] }), 'A2', 'Reminder time must be in the future.', { now: Date.UTC(2026, 4, 2) })).toBe(true);
    expect(hasError('advanced', base('standard', { reminders: [{ remind_at: '2026-06-01T10:00' }] }), 'A2', 'Reminder time must be before the event starts.', { now: Date.UTC(2026, 0, 2) })).toBe(true);
    expect(hasError('advanced', base('standard', { custom_messages_json: '[]' }), 'A4', 'Enter a JSON object or leave empty.')).toBe(true);
    expect(hasError('advanced', base('standard', { custom_messages_json: 42 }), 'A4', 'Enter a JSON object or leave empty.')).toBe(true);
    expect(validateStep('advanced', base('standard', { custom_messages_json: { a: 1 } })).valid).toBe(true);
    expect(validateAll(base('standard'), { mode: 'create' }).valid).toBe(true);
    expect(validateEventForm(base('standard'), { mode: 'create' }).valid).toBe(true);
  });
});

describe('eventEditorModel - template preset build/apply', () => {
  it('builds version 1 preset with only included fields', () => {
    const values = base('tournament', {
      title: 'Raid', description: 'Desc', banner_url: 'https://x/y.png', status: 'draft',
      template_id: 'tpl', custom_messages_json: '{"a":1}', judges: ['123'], reminders: [{ remind_at: '2026-05-01T10:00' }],
      podium_json: { '1st': 'A' }, custom_fields: [{ id: 'cf', label: 'IGN', field_type: 'text', required: true, field_key: 'ign', validation_rules: { min: 1 } }],
      duration_hours: 1, duration_minutes: 30, embed_color: '#112233', channel_id: 'chan'
    });
    const tpl = buildTemplateFromValues(values);
    expect(tpl.name).toBe('Raid template');
    expect(tpl.layout_config.version).toBe(1);
    expect(Object.keys(tpl.layout_config.preset).sort()).toEqual([...PRESET_FIELDS].sort());
    for (const excluded of ['title', 'description', 'banner_url', 'start_time', 'end_time', 'status', 'template_id',
      'custom_messages_json', 'judges', 'reminders', 'winners', 'podium', 'podium_json']) {
      expect(tpl.layout_config.preset).not.toHaveProperty(excluded);
    }
    expect(tpl.layout_config.preset.duration_minutes).toBe(90);
    expect(tpl.layout_config.preset.custom_fields[0]).toEqual({
      label: 'IGN', field_type: 'text', required: true, options: [], field_key: 'ign', validation_rules: { min: 1 }
    });
    expect(tpl.layout_config.preset).not.toHaveProperty('id');
  });

  it('roundtrips included fields through applyTemplate and preserves excluded values', () => {
    const src = base('giveaway', {
      reward: 'Nitro', winner_count: 3, duration_hours: 3, duration_minutes: 15,
      max_participants: 50, max_participants_unlimited: false, allow_waitlist: false,
      require_approval: true, channel_id: 'chan', auto_role_id: 'role1', auto_channel_type: 'thread',
      channel_config: { text: { mode: 'dedicated', channelId: 'chan' }, voice: { mode: 'temp' } },
      embed_color: '#123456', ping_everyone: true,
      recurrence_type: 'weekly', recurrence_days: ['Fri', 'Mon'], recurrence_weeks: 0,
      custom_fields: [{ label: 'IGN', field_type: 'text', required: true, field_key: 'ign', validation_rules: { min: 2 } }],
      roles: [{ name: 'Tank', emoji: 'T', max_slots: 4, guild_role_id: null }],
      title: 'Original', start_time: '2026-07-04T09:00', banner_url: 'https://orig/banner.png'
    });
    const built = buildTemplateFromValues(src);
    expect(built.roles).toEqual([{ name: 'Tank', emoji: 'T', max: 4, required: false }]);
    const dest = base('standard', {
      title: 'Keep title', description: 'Keep desc', start_time: '2026-08-08T08:00', banner_url: 'https://keep/img.png',
      custom_messages_json: '{"keep":true}', judges: ['777'], reminders: [{ remind_at: '2026-05-01T10:00' }]
    });
    const applied = applyTemplate(dest, built);
    expect(applied.applied).toBe(true);
    expect(applied.warnings).toEqual([]);
    const v = applied.values;
    expect(v.title).toBe('Keep title');
    expect(v.description).toBe('Keep desc');
    expect(v.start_time).toBe('2026-08-08T08:00');
    expect(v.banner_url).toBe('https://keep/img.png');
    expect(v.custom_messages_json).toBe('{"keep":true}');
    expect(v.judges).toEqual(['777']);
    expect(v.reminders).toHaveLength(1);
    expect(v.event_type).toBe('giveaway');
    expect(v.reward).toBe('Nitro');
    expect(v.winner_count).toBe(3);
    expect(v.duration_hours).toBe(3);
    expect(v.duration_minutes).toBe(15);
    expect(v.max_participants).toBe(50);
    expect(v.max_participants_unlimited).toBe(false);
    expect(v.allow_waitlist).toBe(false);
    expect(v.require_approval).toBe(true);
    expect(v.channel_id).toBe('chan');
    expect(v.auto_role_id).toBe('role1');
    expect(v.auto_channel_type).toBe('thread');
    expect(v.channel_config).toEqual({ text: { mode: 'dedicated', channelId: 'chan' }, voice: { mode: 'temp' } });
    expect(v.embed_color).toBe('#123456');
    expect(v.ping_everyone).toBe(true);
    expect(v.recurrence_type).toBe('weekly');
    expect(v.recurrence_days).toEqual(['Mon', 'Fri']);
    expect(v.custom_fields).toEqual([{ label: 'IGN', field_type: 'text', required: true, options: [], field_key: 'ign', validation_rules: { min: 2 } }]);
    expect(v.roles).toEqual([{ name: 'Tank', emoji: 'T', max_slots: 4, guild_role_id: null }]);
    expect(typeof applyTemplatePreset).toBe('function');
  });

  it('old layout_config {} leaves current values intact and applies roles only', () => {
    const dest = base('standard', { title: 'Stays', reward: '' });
    const applied = applyTemplate(dest, {
      roles: [{ name: 'DPS', emoji: null, max: 2, required: false }],
      layout_config: {}
    });
    expect(applied.applied).toBe(false);
    expect(applied.values.title).toBe('Stays');
    expect(applied.values.event_type).toBe('standard');
    expect(applied.values.embed_color).toBe(dest.embed_color);
    expect(applied.values.roles).toEqual([{ name: 'DPS', emoji: null, max_slots: 2, guild_role_id: null }]);
  });

  it('clears missing channel/role IDs with the exact inline warning', () => {
    const tpl = buildTemplateFromValues(base('tournament', {
      channel_id: 'missing-chan',
      auto_role_id: 'missing-role',
      channel_config: { text: { mode: 'dedicated', channelId: 'missing-chan' } }
    }));
    const applied = applyTemplate(base('tournament'), tpl, { channels: [{ id: 'ok-chan' }], guildRoles: [{ id: 'ok-role' }] });
    expect(applied.values.channel_id).toBe('');
    expect(applied.values.auto_role_id).toBeNull();
    expect(applied.values.channel_config.text.channelId).toBe('');
    expect(applied.warnings).toContain('Some saved channel or role IDs no longer exist and were cleared.');
    expect(buildTemplateLayout(base('standard'), { includeSettings: false })).toEqual({});
    const preserved = buildTemplateLayout(base('standard'), { existingLayoutConfig: { version: 1, preset: {}, extra: 'keep' } });
    expect(preserved.extra).toBe('keep');
  });
});

describe('eventEditorModel - template preset (spec 4.8/11.1.8)', () => {
  it('builds layout preset with excluded keys absent and roundtrips through applyTemplatePreset', () => {
    const values = {
      ...defaults('tournament', { now: FIXED_NOW }),
      title: 'Do Not Store', description: 'desc', banner_url: 'https://x/y.png', status: 'draft',
      custom_messages_json: { a: 1 }, judges: ['123'], reminders: [{ remind_at: FUTURE_START }],
      reward: 'Gold', tournament_format: '3v3', team_mode: 'fixed', max_lives: 2, placement_mode: 'none',
      duration_hours: 2, duration_minutes: 30, max_participants: 10, max_participants_unlimited: false,
      allow_waitlist: false, require_approval: true, channel_id: 'c1', auto_role_id: 'r1',
      auto_channel_type: 'thread', channel_config: { text: { mode: 'dedicated', channelId: 'c2' }, voice: null },
      embed_color: '#112233', ping_everyone: true, recurrence_type: 'weekly', recurrence_days: ['Mon'],
      recurrence_weeks: 4, recurrence_indefinite: false,
      custom_fields: [{ label: 'IGN', field_type: 'text', required: true, options: [], field_key: 'ign', validation_rules: { min: 1 } }],
      roles: [{ name: 'Tank', emoji: 'x', max_slots: 2, guild_role_id: 'lib1' }]
    };
    const layout = buildTemplateLayout(values);
    expect(layout.version).toBe(1);
    expect(Object.keys(layout.preset).sort()).toEqual([...PRESET_FIELDS].sort());
    for (const excluded of ['title', 'description', 'banner_url', 'start_time', 'end_time', 'reg_open_time', 'reg_close_time', 'status', 'template_id', 'custom_messages_json', 'judges', 'reminders', 'winners', 'winners_json', 'podium', 'podium_json', 'roles']) {
      expect(layout.preset).not.toHaveProperty(excluded);
    }
    expect(buildTemplateLayout(values, { includeSettings: false })).toEqual({});
    const built = buildTemplateFromValues(values);
    expect(built.name).toBe('Do Not Store template');
    expect(built.roles).toEqual([{ name: 'Tank', emoji: 'x', max: 2, required: false }]);
    const applied = applyTemplatePreset(defaults('standard', { now: FIXED_NOW }), built);
    expect(applied.applied).toBe(true);
    expect(applied.warnings).toEqual([]);
    expect(applied.values).toMatchObject({
      event_type: 'tournament', reward: 'Gold', tournament_format: '3v3', team_mode: 'fixed', max_lives: 2,
      placement_mode: 'none', duration_hours: 2, duration_minutes: 30, max_participants: 10,
      allow_waitlist: false, require_approval: true, channel_id: 'c1', auto_role_id: 'r1',
      auto_channel_type: 'thread', embed_color: '#112233', ping_everyone: true,
      recurrence_type: 'weekly', recurrence_days: ['Mon'], recurrence_weeks: 4
    });
    expect(applied.values.custom_fields).toHaveLength(1);
    expect(applied.values.custom_fields[0].field_key).toBe('ign');
    expect(applied.values.roles).toHaveLength(1);
  });

  it('legacy layout_config {} applies roles only and preserves unknown top-level keys when saving', () => {
    const baseVals = defaults('standard', { now: FIXED_NOW });
    const applied = applyTemplate(baseVals, { roles_json: JSON.stringify([{ name: 'Healer', emoji: null, max: 3, required: true }]), layout_config: {} });
    expect(applied.applied).toBe(false);
    expect(applied.values.reward).toBe(baseVals.reward);
    expect(applied.values.event_type).toBe('standard');
    expect(applied.values.embed_color).toBe('#5865F2');
    expect(applied.values.roles).toEqual([{ name: 'Healer', emoji: null, max_slots: 3, guild_role_id: null }]);
    const layout = buildTemplateLayout(baseVals, { existingLayoutConfig: { version: 1, preset: {}, custom_meta: { keep: true } } });
    expect(layout.version).toBe(1);
    expect(layout.custom_meta).toEqual({ keep: true });
  });

  it('drops missing channel/role IDs with the shipped inline warning', () => {
    const built = buildTemplateFromValues({
      ...defaults('standard', { now: FIXED_NOW }),
      channel_id: 'gone-chan',
      auto_role_id: 'gone-role',
      channel_config: { text: { mode: 'dedicated', channelId: 'gone-chan' } },
      roles: [{ name: 'Tank', emoji: null, max_slots: 1, guild_role_id: 'gone-lib' }]
    });
    const result = applyTemplate(defaults('standard', { now: FIXED_NOW }), built, {
      channels: [{ id: 'still-here' }], guildRoles: [{ id: 'still-role' }], libraryRoles: [{ id: 'still-lib' }]
    });
    expect(result.warnings).toEqual(['Some saved channel or role IDs no longer exist and were cleared.']);
    expect(result.values.channel_id).toBe('');
    expect(result.values.auto_role_id).toBeNull();
    expect(result.values.channel_config.text.channelId).toBe('');
    expect(result.values.roles[0].guild_role_id).toBeNull();
  });
});

describe('eventEditorModel - confirmation descriptors (spec 6.5)', () => {
  it('returns exact title/body/label/danger for every confirmation trigger', () => {
    const checks = [
      ['changeType', { oldType: 'standard', newType: 'tournament', judgeCount: 2 }, 'Change event type from Standard to Tournament?', 'Change type', true],
      ['applyTemplate', { name: 'Raid' }, 'Apply template "Raid"?', 'Apply template', false],
      ['teamModeChange', { teamMode: 'fixed' }, 'Switch 3v3 teams to Fixed?', 'Switch team mode', false],
      ['teamModeChange', { teamMode: 'random' }, 'Switch 3v3 teams to Random?', 'Switch team mode', false],
      ['bracketRulesChange', {}, 'Change bracket rules?', 'Change rules', false],
      ['lowerCapacity', { approvedCount: 5 }, 'Lower capacity below current signups?', 'Lower capacity', false],
      ['lowerRoleSlots', { roleName: 'Tank', approvedCount: 2 }, 'Lower slots for Tank?', 'Lower slots', false],
      ['closeSignups', { count: 4 }, 'Close signups now?', 'Close signups', false],
      ['changeChannel', { newChannel: 'new', oldChannel: 'old' }, 'Post this event in #new?', 'Change channel', false],
      ['pauseEvent', {}, 'Pause event?', 'Pause event', false],
      ['publishEvent', { channel: 'news' }, 'Publish event?', 'Publish', false],
      ['publishEvent', {}, 'Publish event?', 'Publish', false],
      ['drawWinners', { winnerCount: 3 }, 'Draw 3 winner(s)?', 'Draw winners', true],
      ['removeJudge', {}, 'Remove this judge?', 'Remove judge', true],
      ['deleteLibraryRole', { name: 'Tank', linkCount: 2 }, 'Delete library role "Tank"?', 'Delete role', true],
      ['replacePodium', {}, 'Replace podium?', 'Replace podium', false],
      ['cancelEvent', { title: 'Raid' }, 'Cancel "Raid"?', 'Cancel event', true],
      ['discardUnsaved', {}, 'Discard unsaved changes?', 'Discard changes', true]
    ];
    for (const [trigger, ctx, title, label, danger] of checks) {
      const out = confirmCopy(trigger, ctx);
      expect(out).toBeTruthy();
      expect(out.title).toBe(title);
      expect(out.confirmLabel).toBe(label);
      expect(out.danger).toBe(danger);
      expect(out.body.length).toBeGreaterThan(10);
    }
    expect(confirmCopy('publishEvent', { channel: 'news' }).body).toBe('Signups open immediately and the event is posted to #news.');
    expect(confirmCopy('publishEvent', {}).body).toBe('Signups open immediately. Choose an announcement channel if you want a Discord post.');
    expect(confirmCopy('drawWinners', { winnerCount: 3 }).body).toBe('Winners are final. This completes the giveaway and it cannot be drawn again.');
    expect(confirmCopy('typeChange', { oldType: 'standard', newType: 'tournament', judgeCount: 2 }).body).toBe(
      'This clears the existing type-specific fields and removes 2 tournament judge(s). Nothing is deleted because no registrations, bracket matches or winners exist yet.'
    );
    expect(confirmCopy('unknown', {})).toBeNull();
  });
});

describe('eventEditorModel - template preset build/apply', () => {
  it('builds version 1 preset with only included fields and roundtrips', () => {
    const src = base('tournament', {
      title: 'Raid', description: 'Desc', banner_url: 'https://x/y.png', status: 'draft', template_id: 'tpl',
      custom_messages_json: { a: 1 }, judges: ['123'], reminders: [{ remind_at: '2026-05-01T10:00' }],
      podium_json: { '1st': 'A' }, reward: 'Trophy', winner_count: 1, tournament_format: '3v3', team_mode: 'fixed',
      max_lives: 2, placement_mode: 'none', duration_hours: 1, duration_minutes: 30,
      max_participants: 50, max_participants_unlimited: false, allow_waitlist: false, require_approval: true,
      channel_id: 'chan', auto_role_id: 'role-1', auto_channel_type: 'thread',
      channel_config: { text: { mode: 'dedicated', channelId: 'chan' }, voice: { mode: 'temp' } },
      embed_color: '#112233', ping_everyone: true, recurrence_type: 'weekly', recurrence_days: ['Fri', 'Mon'], recurrence_weeks: 4,
      recurrence_indefinite: false, recurrence_weeks_indefinite: false,
      custom_fields: [
        { id: 'cf1', label: 'IGN', field_type: 'text', required: true, field_key: 'ign', validation_rules: { min: 1 } },
        { label: 'Class', field_type: 'select', options: ['A', ' B '], field_key: 'class' }
      ],
      roles: [{ name: 'Tank', emoji: 'T', max_slots: 4, guild_role_id: null }]
    });
    const built = buildTemplateFromValues(src);
    expect(built.name).toBe('Raid template');
    expect(built.roles).toEqual([{ name: 'Tank', emoji: 'T', max: 4, required: false }]);
    expect(built.layout_config.version).toBe(1);
    expect(Object.keys(built.layout_config.preset).sort()).toEqual([...PRESET_FIELDS].sort());
    for (const key of ['title', 'description', 'banner_url', 'start_time', 'end_time', 'reg_open_time', 'reg_close_time',
      'status', 'template_id', 'custom_messages_json', 'judges', 'reminders', 'winners', 'podium', 'podium_json']) {
      expect(built.layout_config.preset).not.toHaveProperty(key);
    }
    expect(built.layout_config.preset.duration_minutes).toBe(90);
    expect(built.layout_config.preset.custom_fields[0]).toEqual({
      label: 'IGN', field_type: 'text', required: true, options: [], field_key: 'ign', validation_rules: { min: 1 }
    });
    expect(built.layout_config.preset.custom_fields[0]).not.toHaveProperty('id');

    const dest = base('standard', {
      title: 'Keep title', description: 'Keep desc', start_time: '2026-08-08T08:00', banner_url: 'https://keep/img.png',
      custom_messages_json: '{"keep":true}', judges: ['777'], reminders: [{ remind_at: '2026-05-01T10:00' }]
    });
    const applied = applyTemplate(dest, built);
    expect(applied).toMatchObject({ applied: true, warnings: [] });
    expect(typeof applyTemplatePreset).toBe('function');
    const v = applied.values;
    expect(v.title).toBe('Keep title');
    expect(v.description).toBe('Keep desc');
    expect(v.start_time).toBe('2026-08-08T08:00');
    expect(v.banner_url).toBe('https://keep/img.png');
    expect(v.custom_messages_json).toBe('{"keep":true}');
    expect(v.judges).toEqual(['777']);
    expect(v.reminders).toHaveLength(1);
    expect(v).toMatchObject({
      event_type: 'tournament', reward: 'Trophy', winner_count: 1, tournament_format: '3v3', team_mode: 'fixed',
      max_lives: 2, placement_mode: 'none', duration_hours: 1, duration_minutes: 30,
      max_participants: 50, max_participants_unlimited: false, allow_waitlist: false, require_approval: true,
      channel_id: 'chan', auto_role_id: 'role-1', auto_channel_type: 'thread', embed_color: '#112233',
      ping_everyone: true, recurrence_type: 'weekly', recurrence_days: ['Mon', 'Fri'], recurrence_weeks: 4
    });
    expect(v.channel_config).toEqual({ text: { mode: 'dedicated', channelId: 'chan' }, voice: { mode: 'temp' } });
    expect(v.custom_fields[1]).toMatchObject({ label: 'Class', field_type: 'select', options: ['A', 'B'], field_key: 'class' });
    expect(v.roles).toEqual([{ name: 'Tank', emoji: 'T', max_slots: 4, guild_role_id: null }]);
  });

  it('legacy layout_config {} leaves values intact and applies roles only', () => {
    const dest = base('standard', { title: 'Stays', description: 'Keep', embed_color: '#abcdef' });
    const applied = applyTemplate(dest, { roles: [{ name: 'DPS', emoji: null, max: 2, required: false }], layout_config: {} });
    expect(applied.applied).toBe(false);
    expect(applied.values.title).toBe('Stays');
    expect(applied.values.description).toBe('Keep');
    expect(applied.values.event_type).toBe('standard');
    expect(applied.values.embed_color).toBe('#abcdef');
    expect(applied.values.roles).toEqual([{ name: 'DPS', emoji: null, max_slots: 2, guild_role_id: null }]);
  });

  it('clears missing channel/role IDs with exact warning and preserves unknown layout keys', () => {
    const tpl = buildTemplateFromValues(base('tournament', {
      channel_id: 'missing-chan', auto_role_id: 'missing-role',
      channel_config: { text: { mode: 'dedicated', channelId: 'missing-chan' } }
    }));
    const applied = applyTemplate(base('tournament'), tpl, { channels: ['ok-chan'], roles: ['ok-role'] });
    expect(applied.values.channel_id).toBe('');
    expect(applied.values.auto_role_id).toBeNull();
    expect(applied.values.channel_config.text.channelId).toBe('');
    expect(applied.warnings).toEqual(['Some saved channel or role IDs no longer exist and were cleared.']);
    expect(buildTemplateLayout(base('standard'), { includeSettings: false })).toEqual({});
    const layout = buildTemplateLayout(base('standard'), { existingLayoutConfig: { version: 1, preset: {}, futureKey: 'keep' } });
    expect(layout.futureKey).toBe('keep');
    expect(layout.version).toBe(1);
  });
});
