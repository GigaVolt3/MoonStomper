// token-check-allow-file: event default embed colour and validation copy are model data, not CSS.
/**
 * eventEditorModel.js - pure model for the shared event / giveaway / tournament editor.
 *
 * ES module. No DOM access, no imports from other dashboard modules.
 * The editor UI owns rendering/state; this module owns field metadata,
 * defaults, phase computation, lock rules, validation, payload building,
 * template preset build/apply, status transitions and confirm copy.
 *
 * PUBLIC API (all pure):
 *   FIELDS                      63 field rows (57 main + 6 template modal)
 *   STEPS                       7 wizard steps { id, label, heading, number }
 *   STEP_IDS                    wizard step ids in order
 *   EVENT_TYPES, TYPE_LABELS    ['standard','giveaway','tournament'], display labels
 *   PRESET_FIELDS               included layout_config.preset keys
 *   TEMPLATE_STEP_LABEL         'template' (validateStep id for template modal)
 *   stepHeading(stepId, type)   heading text for a step
 *   isFieldVisible(fieldIdOrField, values, mode?, ctx?) conditional visibility
 *   defaults(type?, opts?)      create-mode values; opts.now pins start_time
 *   computePhase(serverData, participants?, matches?) -> 'P0'|'P1'|'P2'|'P3'|'P4'
 *   lockReason(fieldId, phase, ctx?) -> string|null
 *   getFieldLocks(phase, ctx?) -> { [fieldId]: { locked, confirm, state, reason } }
 *   validateStep(step, values, ctx?) -> { valid, errors: [{ fieldId, path, message }] }
 *   validateAll(values, ctx?) -> { valid, errors, firstInvalidStep }
 *   buildPayload(values, mode='create', ctx={}) -> event JSON body
 *   buildRolesPayload(values, ctx?) -> { roles, apply_to }
 *   buildRemindersPayload(values) -> { reminders } (sent rows excluded)
 *   buildTemplateLayout(values, opts?) -> layout_config object
 *   buildTemplateFromValues(values, opts?) -> { name, roles, layout_config }
 *   applyTemplate(values, template, ctx?) -> { values, applied, warnings, cleared }
 *   allowedStatusTransitions(currentStatus, ctx?) -> string[]
 *   switchType(values, nextType, ctx?) ->
 *     { allowed, blocked, values, confirm, removedJudges, clearedFields, blockedReason }
 *   confirmCopy(trigger, ctx={}) -> { title, body, confirmLabel, danger } | null
 *   Aliases: buildEventPayload=buildPayload, validateEventForm=validateAll,
 *   getEventPhase=computePhase, applyTemplatePreset=applyTemplate.
 *
 * VALIDATION RESULT: { valid, errors: [{ fieldId, path, message }] }.
 * validateAll also includes firstInvalidStep.
 *
 * VALUES SHAPE (defaults(type, { now })):
 *   event_type, title, description, template_id, status, publish_immediately,
 *   start_time (datetime-local), duration_hours, duration_minutes,
 *   end_time, reg_open_time, reg_close_time, recurrence_type, recurrence_days,
 *   recurrence_weeks, recurrence_weeks_indefinite, recurrence_indefinite, apply_to,
 *   max_participants, max_participants_unlimited, allow_waitlist,
 *   require_approval, roles[], custom_fields[], role_library[],
 *   reward, winner_count, tournament_format, team_mode, max_lives,
 *   placement_mode, judges[], podium_json, channel_id, auto_role_id,
 *   auto_channel_type, channel_config, banner_url, embed_color,
 *   ping_everyone, reminders[], custom_messages_json.
 * ROWS:
 *   roles[]: { guild_role_id, name, emoji, max_slots }
 *   custom_fields[]: { id?, label, field_type, required, options[],
 *                      field_key, validation_rules (object|JSON string) }
 *   reminders[]: { id?, remind_at (datetime-local|ISO|ms), target_role_id,
 *                  status? ('sent' rows are read-only/excluded from writes) }
 *   judges[]: string IDs or { user_id }
 *   role_library[]: { id?, name, emoji, color }
 *   channel_config: null (off) OR { text: null|{mode,channelId?}, voice: null|{mode,channelId?} }
 *   custom_messages_json: '' | null | plain object | JSON object string
 *   podium_json: null | { '1st'?: string, '2nd'?: string, '3rd'?: string }
 *
 * CONTEXTS:
 * validateStep/validateAll ctx: { now, mode, phase, original, originalEvent,
 *   originalStatus, bracketStarted, eventType, roleLibrary[] }.
 * getFieldLocks/lockReason ctx: { eventType, type, status, cancelled,
 *   completed, selectedRoleRegistrants, savedFieldAnswers, posted,
 *   channelChanged, existingPodium, hasExistingPodium, lowerCapacity,
 *   lowerRoleSlots, closeInPast, pausing, desiredStatus, templateReplaces }.
 * buildPayload ctx: { original, originalEvent, originalStatus, currentStatus,
 *   existingRecurrenceType, phase, podiumChanged, originalPodium, applyTo }.
 * applyTemplate ctx: { channels/channelIds/validChannelIds,
 *   guildRoles/roles, libraryRoles/roleLibrary/libraryRoleIds }.
 * switchType ctx: { mode, phase, hasRegistrations|activeRegistrations|participants,
 *   bracketStarted, winners|winnersDrawn|hasWinners, matches, confirm }.
 * confirmCopy triggers: changeType (alias typeChange), applyTemplate,
 *   teamModeChange, bracketRulesChange (alias bracketRules), lowerCapacity,
 *   lowerRoleSlots, closeSignups (alias closeSignupsNow), changeChannel,
 *   pauseEvent, publishEvent, drawWinners, removeJudge, deleteLibraryRole,
 *   replacePodium, cancelEvent, discardUnsaved.
 * allowedStatusTransitions(currentStatus, ctx): ctx.mode='create'.
 */

export const EVENT_TYPES = ['standard', 'giveaway', 'tournament'];
export const TYPE_LABELS = { standard: 'Standard', giveaway: 'Giveaway', tournament: 'Tournament' };
export const TEMPLATE_STEP_LABEL = 'template';
export const STEP_IDS = ['type', 'basics', 'schedule', 'signups', 'typeSpecific', 'channels', 'advanced'];

export const STEPS = [
  { id: 'type', number: 1, label: 'Type', heading: 'Event type' },
  { id: 'basics', number: 2, label: 'Basics', heading: 'Basics' },
  { id: 'schedule', number: 3, label: 'Schedule', heading: 'Schedule' },
  { id: 'signups', number: 4, label: 'Signups & roles', heading: 'Signups & roles' },
  { id: 'typeSpecific', number: 5, label: 'Type-specific', heading: 'Type-specific' },
  { id: 'channels', number: 6, label: 'Channels & announcements', heading: 'Channels & announcements' },
  { id: 'advanced', number: 7, label: 'Advanced', heading: 'Advanced' }
];

export const TYPE_SPECIFIC_HEADINGS = {
  standard: 'Standard options',
  giveaway: 'Giveaway options',
  tournament: 'Tournament options'
};

export const PRESET_FIELDS = [
  'event_type', 'reward', 'winner_count', 'tournament_format', 'team_mode',
  'max_lives', 'placement_mode', 'duration_minutes', 'max_participants',
  'allow_waitlist', 'require_approval', 'channel_id', 'auto_role_id',
  'auto_channel_type', 'channel_config', 'embed_color', 'ping_everyone',
  'recurrence_type', 'recurrence_days', 'recurrence_weeks', 'custom_fields'
];

const ALL_TYPES = [...EVENT_TYPES];
const FORMATS = ['1v1', '1v1v1', '3v3'];
const FIELD_TYPES = ['text', 'textarea', 'number', 'select'];
const RECURRENCE_TYPES = ['none', 'weekly', 'biweekly', 'monthly'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TERMINAL_STATUSES = ['completed', 'cancelled', 'deleted'];
const LEGACY_LIVE_STATUSES = ['active', 'in_progress', 'open'];
const DEFAULT_EMBED_COLOR = '#5865F2';

export const MESSAGES = {
  E1: 'Choose an event type.',
  B1: 'Enter a title.',
  B4: 'Choose a valid status for this phase.',
  S1: 'Enter a valid start date and time.',
  S2: 'Duration must be 0-48 hours and 0-59 minutes. A non-zero duration must end after the start.',
  S2_END_PAST: 'End time is in the past - the scheduler would complete this event. Extend it instead.',
  S3: 'Registration open time must be before registration closes and before the event ends.',
  S4: 'Registration close time must be after registration opens and before the event ends.',
  S5: 'Choose a repeat frequency.',
  S6: 'Select at least one weekday for a repeating event.',
  S7: 'Enter a whole number of 0-52 weeks (0 = indefinitely).',
  S8: 'Choose which sessions to update.',
  R1: 'Enter a whole number of 0 or more. Leave Unlimited checked for no cap.',
  R4: 'Choose a library role or Custom.',
  R5: 'Enter a role name.',
  R7: 'Enter a whole number of 0 or more (0 = unlimited).',
  R9: 'Enter a library role name.',
  R11: 'Enter a hex colour like #5865F2, or leave empty.',
  R12: 'Enter a field label.',
  R13: 'Choose a field type.',
  R15: 'Add at least one choice for a dropdown field.',
  R16: 'Use 1-40 lowercase letters, numbers or underscores. Field keys must be unique.',
  R17: 'Enter a JSON object, for example {"min": 1}.',
  G1: 'Enter a prize or reward description.',
  G2: 'Enter a whole number of at least 1.',
  T1: 'Choose a tournament format.',
  T2: 'Choose how 3v3 teams are formed.',
  T3: 'Choose 1, 2 or 3 lives.',
  T4: 'Choose whether to play placement matches.',
  T6: 'Enter a Discord user ID using numbers only.',
  T7: 'Enter a player or team for each filled place.',
  C3: 'Choose an announcement channel first, or set this to None.',
  C6: 'Choose how the text channel is provided.',
  C7: 'Choose a text channel.',
  C9: 'Choose how the voice channel is provided.',
  C10: 'Choose a voice channel.',
  C11: 'Enter a full http(s) image URL.',
  C12: 'Enter a hex colour like #5865F2.',
  A2: 'Enter a valid reminder date and time.',
  A2_BEFORE_START: 'Reminder time must be before the event starts.',
  A2_PAST: 'Reminder time must be in the future.',
  A4: 'Enter a JSON object or leave empty.',
  TP1: 'Enter a template name.',
  TP2: 'Enter a role name.',
  TP4: 'Enter a whole number of 0 or more (0 = unlimited).'
};

const LOCK_TEXT = {
  signups: 'Locked after signups start.',
  bracket: 'Locked after the bracket starts.',
  winners: 'Locked after winners are drawn.',
  terminal: 'This event is completed or cancelled and can no longer be edited.',
  roleSelected: (n) => `Locked because ${n} registrants selected this role.`,
  fieldAnswers: (n) => `Locked because ${n} saved answers use this field.`
};

const WARNING_MISSING_IDS = 'Some saved channel or role IDs no longer exist and were cleared.';

function field(def) { return Object.freeze(def); }

export const FIELDS = Object.freeze([
  field({
    id: 'E1', label: 'Event type', step: 'type', types: ALL_TYPES, control: 'radiogroup',
    options: [
      { value: 'standard', label: 'Standard', description: 'One-off community event with roles or custom signup fields' },
      { value: 'giveaway', label: 'Giveaway', description: 'Random winners drawn from accepted entrants' },
      { value: 'tournament', label: 'Tournament', description: '1v1, 1v1v1 or 3v3 bracket' }
    ],
    default: 'standard', message: MESSAGES.E1, backendKey: 'events.event_type'
  }),
  field({ id: 'B1', label: 'Title', step: 'basics', types: ALL_TYPES, control: 'text', maxlength: 120, default: '', message: MESSAGES.B1, backendKey: 'events.title' }),
  field({ id: 'B2', label: 'Description', step: 'basics', types: ALL_TYPES, control: 'textarea', rows: 5, default: '', message: null, backendKey: 'events.description' }),
  field({ id: 'B3', label: 'Template', step: 'basics', types: ALL_TYPES, control: 'select', default: null, message: null, backendKey: 'events.template_id' }),
  field({ id: 'B4', label: 'Status / Publish now', step: 'basics', types: ALL_TYPES, control: 'status', default: 'published', message: MESSAGES.B4, backendKey: 'events.status' }),
  field({ id: 'S1', label: 'Start date and time', step: 'schedule', types: ALL_TYPES, control: 'datetime-local', default: '+24h rounded to 5m', message: MESSAGES.S1, backendKey: 'events.start_time' }),
  field({ id: 'S2', label: 'Duration (hours and minutes)', step: 'schedule', types: ALL_TYPES, control: 'duration', default: '2h 0m', message: MESSAGES.S2, backendKey: 'events.end_time' }),
  field({ id: 'S3', label: 'Registration opens', step: 'schedule', types: ALL_TYPES, control: 'datetime-local', default: null, message: MESSAGES.S3, backendKey: 'events.reg_open_time' }),
  field({ id: 'S4', label: 'Registration closes', step: 'schedule', types: ALL_TYPES, control: 'datetime-local', default: null, message: MESSAGES.S4, backendKey: 'events.reg_close_time' }),
  field({
    id: 'S5', label: 'Repeat frequency', step: 'schedule', types: ALL_TYPES, control: 'select',
    options: [
      { value: 'none', label: 'Does not repeat' },
      { value: 'weekly', label: 'Every week' },
      { value: 'biweekly', label: 'Every 2 weeks' },
      { value: 'monthly', label: 'Every month' }
    ],
    default: 'none', message: MESSAGES.S5, backendKey: 'events.recurrence_type'
  }),
  field({ id: 'S6', label: 'Repeat weekdays', step: 'schedule', types: ALL_TYPES, control: 'weekday-toggles', options: WEEKDAYS, default: [], message: MESSAGES.S6, backendKey: 'events.recurrence_days', conditional: 'S5 != none' }),
  field({ id: 'S7', label: 'Repeat ends after', step: 'schedule', types: ALL_TYPES, control: 'weeks', default: '0 / indefinitely', message: MESSAGES.S7, backendKey: 'events.recurrence_weeks', conditional: 'S5 != none' }),
  field({
    id: 'S8', label: 'Apply changes to', step: 'schedule', types: ALL_TYPES, control: 'radio',
    options: [{ value: 'series', label: 'All sessions in this series' }, { value: 'this', label: 'Only this session' }],
    default: 'series', message: MESSAGES.S8, backendKey: 'request.apply_to', editOnly: true, conditional: 'edit && recurrence_type != none'
  }),
  field({ id: 'R1', label: 'Max participants', step: 'signups', types: ALL_TYPES, control: 'number+unlimited', default: '0 / unlimited', message: MESSAGES.R1, backendKey: 'events.max_participants' }),
  field({ id: 'R2', label: 'Enable waitlist when full', step: 'signups', types: ALL_TYPES, control: 'toggle', default: true, message: null, backendKey: 'events.allow_waitlist' }),
  field({ id: 'R3', label: 'Require host approval for signups', step: 'signups', types: ALL_TYPES, control: 'toggle', default: false, message: null, backendKey: 'events.require_approval' }),
  field({ id: 'R4', label: 'Library role link', step: 'signups', types: ALL_TYPES, control: 'select', default: null, message: MESSAGES.R4, backendKey: 'event_event_roles.guild_role_id', row: 'role' }),
  field({ id: 'R5', label: 'Role name', step: 'signups', types: ALL_TYPES, control: 'text', default: '', message: MESSAGES.R5, backendKey: 'event_event_roles.name', row: 'role' }),
  field({ id: 'R6', label: 'Role icon', step: 'signups', types: ALL_TYPES, control: 'icon-picker', default: null, message: null, backendKey: 'event_event_roles.emoji', row: 'role' }),
  field({ id: 'R7', label: 'Max slots', step: 'signups', types: ALL_TYPES, control: 'number+unlimited', default: '0 / unlimited', message: MESSAGES.R7, backendKey: 'event_event_roles.max_slots', row: 'role' }),
  field({ id: 'R8', label: 'Role order', step: 'signups', types: ALL_TYPES, control: 'order-buttons', default: 'array order', message: null, backendKey: 'event_event_roles.sort_order', row: 'role' }),
  field({ id: 'R9', label: 'Library role name', step: 'signups', types: ALL_TYPES, control: 'text', default: '', message: MESSAGES.R9, backendKey: 'event_guild_roles.name', row: 'roleLibrary' }),
  field({ id: 'R10', label: 'Library role emoji', step: 'signups', types: ALL_TYPES, control: 'icon-picker', default: null, message: null, backendKey: 'event_guild_roles.emoji', row: 'roleLibrary' }),
  field({ id: 'R11', label: 'Library role colour', step: 'signups', types: ALL_TYPES, control: 'color+hex', default: null, message: MESSAGES.R11, backendKey: 'event_guild_roles.color', row: 'roleLibrary' }),
  field({ id: 'R12', label: 'Field label', step: 'signups', types: ALL_TYPES, control: 'text', default: '', message: MESSAGES.R12, backendKey: 'event_custom_fields.label', row: 'customField' }),
  field({
    id: 'R13', label: 'Field type', step: 'signups', types: ALL_TYPES, control: 'select',
    options: [
      { value: 'text', label: 'Short text' },
      { value: 'textarea', label: 'Long text' },
      { value: 'number', label: 'Number' },
      { value: 'select', label: 'Dropdown choices' }
    ],
    default: 'text', message: MESSAGES.R13, backendKey: 'event_custom_fields.field_type', row: 'customField'
  }),
  field({ id: 'R14', label: 'Required', step: 'signups', types: ALL_TYPES, control: 'checkbox', default: false, message: null, backendKey: 'event_custom_fields.required', row: 'customField' }),
  field({ id: 'R15', label: 'Dropdown choices', step: 'signups', types: ALL_TYPES, control: 'repeater-inputs', default: [], message: MESSAGES.R15, backendKey: 'event_custom_fields.options_json', row: 'customField', conditional: 'R13 = select' }),
  field({ id: 'R16', label: 'Field key (advanced)', step: 'signups', types: ALL_TYPES, control: 'text', default: 'field_<index>', message: MESSAGES.R16, backendKey: 'event_custom_fields.field_key', row: 'customField' }),
  field({ id: 'R17', label: 'Validation rules (advanced)', step: 'signups', types: ALL_TYPES, control: 'textarea-json', default: '{}', message: MESSAGES.R17, backendKey: 'event_custom_fields.validation_rules_json', row: 'customField' }),
  field({ id: 'R18', label: 'Field order', step: 'signups', types: ALL_TYPES, control: 'order-buttons', default: 'array order', message: null, backendKey: 'event_custom_fields.order_index', row: 'customField' }),
  field({ id: 'G1', label: 'Prize / Reward', step: 'typeSpecific', types: ['giveaway'], control: 'text', default: '', message: MESSAGES.G1, backendKey: 'events.reward' }),
  field({ id: 'G2', label: 'Number of winners', step: 'typeSpecific', types: ['giveaway'], control: 'number', default: 1, message: MESSAGES.G2, backendKey: 'events.winner_count' }),
  field({ id: 'G3', label: 'Winners and draw', step: 'typeSpecific', types: ['giveaway'], control: 'panel', default: null, message: null, backendKey: 'events.winners_json', editOnly: true }),
  field({
    id: 'T1', label: 'Format', step: 'typeSpecific', types: ['tournament'], control: 'radio-cards',
    options: [
      { value: '1v1', label: '1v1 (Duel / Pairs)' },
      { value: '1v1v1', label: '1v1v1 (3-way FFA)' },
      { value: '3v3', label: '3v3 (Teams of 3)' }
    ],
    default: '1v1', message: MESSAGES.T1, backendKey: 'events.tournament_format'
  }),
  field({
    id: 'T2', label: 'Team formation', step: 'typeSpecific', types: ['tournament'], control: 'segmented',
    options: [
      { value: 'random', label: 'Random - teams redrawn every round' },
      { value: 'fixed', label: 'Fixed - players register as a team' }
    ],
    default: 'random', message: MESSAGES.T2, backendKey: 'events.team_mode', conditional: 'T1 = 3v3'
  }),
  field({
    id: 'T3', label: 'Bracket type (lives / elimination)', step: 'typeSpecific', types: ['tournament'], control: 'select',
    options: [
      { value: 1, label: 'Single elimination - knocked out on 1st loss' },
      { value: 2, label: 'Double elimination - knocked out on 2nd loss' },
      { value: 3, label: 'Triple elimination - knocked out on 3rd loss' }
    ],
    default: 1, message: MESSAGES.T3, backendKey: 'events.max_lives'
  }),
  field({
    id: 'T4', label: 'Placement matches', step: 'typeSpecific', types: ['tournament'], control: 'select',
    options: [
      { value: 'podium_only', label: 'Play placement matches' },
      { value: 'none', label: 'Skip placement matches' }
    ],
    default: 'podium_only', message: MESSAGES.T4, backendKey: 'events.placement_mode'
  }),
  field({ id: 'T5', label: 'Championship reward', step: 'typeSpecific', types: ['tournament'], control: 'text', default: '', message: null, backendKey: 'events.reward' }),
  field({ id: 'T6', label: 'Judges', step: 'typeSpecific', types: ['tournament'], control: 'judge-repeater', default: [], message: MESSAGES.T6, backendKey: 'tournament_judges.user_id' }),
  field({ id: 'T7', label: 'Podium (manual override)', step: 'typeSpecific', types: ['tournament'], control: 'podium-panel', default: null, message: MESSAGES.T7, backendKey: 'events.podium_json', editOnly: true }),
  field({ id: 'C1', label: 'Announcement channel', step: 'channels', types: ALL_TYPES, control: 'select', default: '', message: null, backendKey: 'events.channel_id' }),
  field({ id: 'C2', label: 'Auto-assign Discord role', step: 'channels', types: ALL_TYPES, control: 'select', default: null, message: null, backendKey: 'events.auto_role_id' }),
  field({
    id: 'C3', label: 'Auto-created discussion', step: 'channels', types: ALL_TYPES, control: 'select',
    options: [
      { value: 'none', label: 'No automatic thread or channel' },
      { value: 'thread', label: 'Create a thread on the announcement post' },
      { value: 'channel', label: 'Create a new text channel' }
    ],
    default: 'none', message: MESSAGES.C3, backendKey: 'events.auto_channel_type'
  }),
  field({ id: 'C4', label: 'Enable event channels', step: 'channels', types: ALL_TYPES, control: 'toggle', default: null, message: null, backendKey: 'events.channel_config' }),
  field({ id: 'C5', label: 'Text channel', step: 'channels', types: ALL_TYPES, control: 'checkbox', default: false, message: null, backendKey: 'channel_config.text', conditional: 'C4 on' }),
  field({
    id: 'C6', label: 'Text channel mode', step: 'channels', types: ALL_TYPES, control: 'radio',
    options: [{ value: 'temp', label: 'Create temp channel' }, { value: 'dedicated', label: 'Use dedicated channel' }],
    default: 'temp', message: MESSAGES.C6, backendKey: 'channel_config.text.mode', conditional: 'C5 on'
  }),
  field({ id: 'C7', label: 'Text dedicated channel', step: 'channels', types: ALL_TYPES, control: 'select', default: '', message: MESSAGES.C7, backendKey: 'channel_config.text.channelId', conditional: 'C5 on && C6 = dedicated' }),
  field({ id: 'C8', label: 'Voice channel', step: 'channels', types: ALL_TYPES, control: 'checkbox', default: false, message: null, backendKey: 'channel_config.voice', conditional: 'C4 on' }),
  field({
    id: 'C9', label: 'Voice channel mode', step: 'channels', types: ALL_TYPES, control: 'radio',
    options: [{ value: 'temp', label: 'Create temp channel' }, { value: 'dedicated', label: 'Use dedicated channel' }],
    default: 'temp', message: MESSAGES.C9, backendKey: 'channel_config.voice.mode', conditional: 'C8 on'
  }),
  field({ id: 'C10', label: 'Voice dedicated channel', step: 'channels', types: ALL_TYPES, control: 'select', default: '', message: MESSAGES.C10, backendKey: 'channel_config.voice.channelId', conditional: 'C8 on && C9 = dedicated' }),
  field({ id: 'C11', label: 'Banner image URL', step: 'channels', types: ALL_TYPES, control: 'url', default: null, message: MESSAGES.C11, backendKey: 'events.banner_url' }),
  field({ id: 'C12', label: 'Embed colour', step: 'channels', types: ALL_TYPES, control: 'color+hex', default: '#5865F2', message: MESSAGES.C12, backendKey: 'events.embed_color' }),
  field({ id: 'A1', label: 'Mention @everyone', step: 'advanced', types: ALL_TYPES, control: 'toggle', default: false, message: null, backendKey: 'events.ping_everyone' }),
  field({ id: 'A2', label: 'Reminder time', step: 'advanced', types: ALL_TYPES, control: 'reminder-repeater', default: [], message: MESSAGES.A2, backendKey: 'event_reminders.remind_at', row: 'reminder' }),
  field({ id: 'A3', label: 'Reminder role mention', step: 'advanced', types: ALL_TYPES, control: 'select', default: null, message: null, backendKey: 'event_reminders.target_role_id', row: 'reminder' }),
  field({ id: 'A4', label: 'Custom messages (advanced JSON)', step: 'advanced', types: ALL_TYPES, control: 'textarea-json', default: null, message: MESSAGES.A4, backendKey: 'events.custom_messages_json' }),
  field({ id: 'TP1', label: 'Template name', step: 'template', types: ALL_TYPES, control: 'text', default: '<title or type label> template', message: MESSAGES.TP1, backendKey: 'event_templates.name', template: true }),
  field({ id: 'TP2', label: 'Template role name', step: 'template', types: ALL_TYPES, control: 'text', default: 'copied from roles', message: MESSAGES.TP2, backendKey: 'event_templates.roles_json[].name', template: true, row: 'templateRole' }),
  field({ id: 'TP3', label: 'Template role emoji', step: 'template', types: ALL_TYPES, control: 'icon-picker', default: null, message: null, backendKey: 'event_templates.roles_json[].emoji', template: true, row: 'templateRole' }),
  field({ id: 'TP4', label: 'Template role max slots', step: 'template', types: ALL_TYPES, control: 'number', default: 0, message: MESSAGES.TP4, backendKey: 'event_templates.roles_json[].max', template: true, row: 'templateRole' }),
  field({ id: 'TP5', label: 'Template role required', step: 'template', types: ALL_TYPES, control: 'checkbox', default: false, message: null, backendKey: 'event_templates.roles_json[].required', template: true, row: 'templateRole' }),
  field({ id: 'TP6', label: 'Include event settings in template', step: 'template', types: ALL_TYPES, control: 'toggle', default: true, message: null, backendKey: 'event_templates.layout_config', template: true })
]);

export const TEMPLATE_FIELDS = FIELDS.filter(f => f.step === 'template');
const FIELDS_BY_ID = Object.fromEntries(FIELDS.map(f => [f.id, f]));

function clone(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  const out = {};
  for (const key of Object.keys(value)) out[key] = clone(value[key]);
  return out;
}
function trimStr(value) { return value == null ? '' : String(value).trim(); }
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date); }
function toInteger(value, fallback = NaN) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}
function parseDateMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) { const t = value.getTime(); return Number.isNaN(t) ? null : t; }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{10,}$/.test(str)) return Number(str);
  const t = Date.parse(str);
  return Number.isNaN(t) ? null : t;
}
function toIsoOrNull(value) { const ms = parseDateMs(value); return ms === null ? null : new Date(ms).toISOString(); }
function pad2(n) { return String(n).padStart(2, '0'); }
function formatLocalDateTime(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
export function defaultStartTime(nowValue = Date.now(), offsetMs = 24 * 60 * 60 * 1000) {
  const nowMs = nowValue instanceof Date ? nowValue.getTime() : Number(nowValue);
  const base = Number.isFinite(nowMs) ? nowMs : Date.now();
  const d = new Date(base + offsetMs);
  const roundedMinutes = Math.round(d.getMinutes() / 5) * 5;
  d.setMinutes(roundedMinutes, 0, 0);
  return formatLocalDateTime(d);
}
function normalizeEventType(type) { return EVENT_TYPES.includes(type) ? type : 'standard'; }
function normalizeFormat(format) { return FORMATS.includes(format) ? format : '1v1'; }
function normalizeTeamMode(mode) { return mode === 'fixed' ? 'fixed' : 'random'; }
function normalizePlacementMode(mode) { return mode === 'none' ? 'none' : 'podium_only'; }
function normalizeFieldType(type) { return FIELD_TYPES.includes(type) ? type : 'text'; }
function normalizeRecurrenceType(type) { return RECURRENCE_TYPES.includes(type) ? type : 'none'; }
function normalizeRecurrenceDays(days) {
  const arr = Array.isArray(days) ? days : [];
  const map = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
  return WEEKDAYS.filter(day => arr.includes(day) || arr.includes(map[day]));
}
function isValidHex(value) { return /^#[0-9a-fA-F]{6}$/.test(trimStr(value)); }
function isValidHttpUrl(value) {
  const str = trimStr(value);
  if (!str) return false;
  try { const u = new URL(str); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
}
function parseJsonObject(value) {
  if (isPlainObject(value)) return { ok: true, value: clone(value) };
  if (typeof value !== 'string') return { ok: false, value: null };
  const str = value.trim();
  if (!str) return { ok: true, value: null };
  try {
    const parsed = JSON.parse(str);
    if (!isPlainObject(parsed)) return { ok: false, value: null };
    return { ok: true, value: parsed };
  } catch { return { ok: false, value: null }; }
}
function normalizeValidationRules(value) {
  if (value === null || value === undefined || value === '') return {};
  if (isPlainObject(value)) return clone(value);
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); return isPlainObject(parsed) ? parsed : {}; } catch { return {}; }
  }
  return {};
}
function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  const str = value.trim();
  if (!str || (!str.startsWith('{') && !str.startsWith('[') && !str.startsWith('"'))) return value;
  try { return JSON.parse(str); } catch { return value; }
}
function normalizeChannelConfig(config) {
  if (config === null || config === undefined || config === false) return null;
  if (typeof config === 'string') {
    try { return normalizeChannelConfig(JSON.parse(config)); } catch { return null; }
  }
  if (!isPlainObject(config)) return null;
  const out = {};
  const normSide = (side) => {
    if (!side) return null;
    if (side === true) return { mode: 'temp' };
    if (!isPlainObject(side)) return null;
    const mode = side.mode === 'dedicated' ? 'dedicated' : (side.mode === 'temp' ? 'temp' : (side.mode === 'none' ? null : 'temp'));
    if (!mode) return null;
    if (mode === 'dedicated') return { mode: 'dedicated', channelId: trimStr(side.channelId ?? side.channel_id ?? side.channel ?? '') };
    return { mode: 'temp' };
  };
  const text = normSide(config.text);
  const voice = normSide(config.voice);
  if (text) out.text = text;
  if (voice) out.voice = voice;
  return out;
}
function rawChannelConfig(values = {}) {
  const cc = values.channel_config;
  if (cc === null || cc === undefined || cc === '') return null;
  if (typeof cc === 'string') { try { const p = JSON.parse(cc); return p && typeof p === 'object' ? p : null; } catch { return null; } }
  return typeof cc === 'object' ? cc : null;
}
function sideConfig(cc, side) {
  if (!cc || typeof cc !== 'object') return null;
  const s = cc[side];
  if (!s || typeof s !== 'object') return null;
  if (s.mode === 'none') return null;
  return s;
}
function getRolesSource(values) {
  if (Array.isArray(values.roles)) return values.roles;
  if (Array.isArray(values.event_roles)) return values.event_roles;
  return [];
}
function getJudgesArray(values) { return Array.isArray(values.judges) ? values.judges : []; }
function judgeId(judge) {
  return judge && typeof judge === 'object' ? trimStr(judge.user_id ?? judge.userId ?? judge.id ?? judge.value ?? '') : trimStr(judge);
}
function getReminderRows(values) { return Array.isArray(values.reminders) ? values.reminders : []; }
function isReminderSent(r) { return Boolean(r && (r.sent === true || r.status === 'sent' || r.sent_at)); }
function getTemplateRoleRows(values) {
  if (Array.isArray(values.template_roles)) return values.template_roles;
  if (Array.isArray(values.roles)) return values.roles;
  return [];
}
function effectiveCreateStatus(values) {
  if (values.publish_immediately === false) return 'draft';
  if (values.status === 'draft') return 'draft';
  if (values.status === 'published' || values.status === undefined || values.status === null || values.status === '') return 'published';
  return values.status;
}

export function defaults(type, opts = {}) {
  const eventType = normalizeEventType(type);
  const now = opts.now !== undefined ? opts.now : Date.now();
  return {
    event_type: eventType,
    title: '', description: '', template_id: null,
    status: 'published', publish_immediately: true,
    start_time: defaultStartTime(now), duration_hours: 2, duration_minutes: 0, end_time: null,
    reg_open_time: null, reg_close_time: null,
    recurrence_type: 'none', recurrence_days: [], recurrence_weeks: 0,
    recurrence_weeks_indefinite: true, recurrence_indefinite: true, apply_to: 'series',
    max_participants: 0, max_participants_unlimited: true,
    allow_waitlist: true, require_approval: false,
    roles: [], custom_fields: [], role_library: [],
    reward: '', winner_count: 1,
    tournament_format: '1v1', team_mode: 'random', max_lives: 1, placement_mode: 'podium_only',
    judges: [], podium_json: null,
    channel_id: '', auto_role_id: null, auto_channel_type: 'none', channel_config: null,
    banner_url: null, embed_color: DEFAULT_EMBED_COLOR, ping_everyone: false,
    reminders: [], custom_messages_json: '',
    template_name: '', template_roles: [], include_settings_in_template: true
  };
}

export function stepHeading(stepId, type = 'standard') {
  if (stepId === 'typeSpecific') return TYPE_SPECIFIC_HEADINGS[normalizeEventType(type)] || TYPE_SPECIFIC_HEADINGS.standard;
  const step = STEPS.find(s => s.id === stepId);
  return step ? step.heading : '';
}

function getFieldById(fieldId) {
  return fieldId && typeof fieldId === 'object' ? fieldId : (FIELDS_BY_ID[fieldId] || null);
}

export function isFieldVisible(fieldId, values = {}, mode = 'create', ctx = {}) {
  if (mode && typeof mode === 'object') {
    ctx = mode;
    mode = ctx.mode || undefined;
  }
  const def = getFieldById(fieldId);
  if (!def) return false;
  if (def.template) return true;
  const type = normalizeEventType(values.event_type ?? ctx.type ?? ctx.eventType);
  if (Array.isArray(def.types) && !def.types.includes(type)) return false;
  const effectiveMode = mode || ctx.mode || (ctx.phase && ctx.phase !== 'P0' ? 'edit' : 'create');
  if (def.id === 'T2') return normalizeFormat(values.tournament_format) === '3v3';
  if (def.id === 'T7' || def.id === 'G3') return effectiveMode === 'edit';
  if (def.id === 'S8') return effectiveMode === 'edit' && normalizeRecurrenceType(values.recurrence_type) !== 'none';
  if (def.id === 'S6' || def.id === 'S7') return normalizeRecurrenceType(values.recurrence_type) !== 'none';
  if (def.id === 'R15') return normalizeFieldType(values.field_type) === 'select';
  if (['C5', 'C6', 'C7', 'C8', 'C9', 'C10'].includes(def.id)) {
    const cfg = normalizeChannelConfig(values.channel_config);
    if (!cfg) return false;
    if (def.id === 'C5' || def.id === 'C8') return true;
    if (def.id === 'C6') return Boolean(cfg.text);
    if (def.id === 'C7') return Boolean(cfg.text && cfg.text.mode === 'dedicated');
    if (def.id === 'C9') return Boolean(cfg.voice);
    if (def.id === 'C10') return Boolean(cfg.voice && cfg.voice.mode === 'dedicated');
  }
  return true;
}

function parseParticipants(serverData) {
  if (!isPlainObject(serverData)) return [];
  const source = serverData.participants ?? serverData.responses ?? [];
  return Array.isArray(source) ? source : [];
}
function getMatches(serverData, matchesArg) {
  if (Array.isArray(matchesArg)) return matchesArg;
  if (!isPlainObject(serverData)) return [];
  const source = serverData.matches ?? serverData.tournamentMatches ?? serverData.tournament_matches ?? [];
  return Array.isArray(source) ? source : [];
}
function parsePlayerIds(match) {
  if (!match || typeof match !== 'object') return [];
  let ids = match.player_ids ?? match.players ?? match.playerIds;
  if (typeof ids === 'string') ids = parseMaybeJson(ids);
  return Array.isArray(ids) ? ids : [];
}
function isBracketStarted(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return false;
  return matches.some((m) => {
    const ids = parsePlayerIds(m);
    if (ids.length === 0) return false;
    return !ids.every(p => String(p).toUpperCase().includes('BYE'));
  });
}
function hasGiveawayWinners(event, serverData) {
  if (!event) return false;
  for (const source of [event.winners_json, event.winners, serverData && serverData.winners]) {
    if (source === null || source === undefined || source === '') continue;
    let parsed = source;
    if (typeof source === 'string') { try { parsed = JSON.parse(source); } catch { parsed = source; } }
    if (Array.isArray(parsed)) { if (parsed.length > 0) return true; }
    else if (isPlainObject(parsed)) { if (Object.keys(parsed).length > 0) return true; }
    else if (parsed) return true;
  }
  return false;
}

export function computePhase(serverData, participantsArg, matchesArg) {
  if (serverData === null || serverData === undefined || !isPlainObject(serverData)) return 'P0';
  if (serverData.mode === 'create' && !serverData.event) return 'P0';
  let event, participants, matches;
  if (Object.prototype.hasOwnProperty.call(serverData, 'event')) {
    event = serverData.event;
    if (!event) return 'P0';
    participants = Array.isArray(participantsArg) ? participantsArg : parseParticipants(serverData);
    matches = getMatches(serverData, matchesArg);
  } else if ('status' in serverData || 'event_type' in serverData || 'eventType' in serverData) {
    event = serverData;
    participants = Array.isArray(participantsArg) ? participantsArg : parseParticipants(serverData);
    matches = getMatches(serverData, matchesArg);
  } else {
    event = serverData.event || null;
    if (!event) return 'P0';
    participants = Array.isArray(participantsArg) ? participantsArg : parseParticipants(serverData);
    matches = getMatches(serverData, matchesArg);
  }
  const rawStatus = event.status;
  const status = LEGACY_LIVE_STATUSES.includes(rawStatus) ? 'published' : rawStatus;
  const type = normalizeEventType(event.event_type ?? event.eventType ?? 'standard');
  if (TERMINAL_STATUSES.includes(status)) return 'P4';
  if (type === 'giveaway' && hasGiveawayWinners(event, serverData)) return 'P4';
  if (type === 'tournament' && isBracketStarted(matches)) return 'P3';
  const activeRegistrations = participants.filter((p) => {
    if (!p || typeof p !== 'object') return true;
    return String(p.status || '').toLowerCase() !== 'declined';
  });
  if (activeRegistrations.length > 0) return 'P2';
  if (status === 'draft') return 'P0';
  return 'P1';
}
export function getEventPhase(serverData, participantsArg, matchesArg) {
  return computePhase(serverData, participantsArg, matchesArg);
}

function phaseNorm(phase) {
  const p = String(phase || '').toUpperCase();
  return ['P0', 'P1', 'P2', 'P3', 'P4'].includes(p) ? p : 'P0';
}
function completedTournamentPodiumAllowed(ctx = {}) {
  if (ctx.completedTournament === true) return true;
  const status = String(ctx.status || ctx.originalStatus || ctx.event?.status || '').toLowerCase();
  if (status && status !== 'completed') return false;
  const type = ctx.type || ctx.eventType || ctx.event?.event_type;
  if (type && normalizeEventType(type) !== 'tournament') return false;
  return status === 'completed' && (type === undefined || normalizeEventType(type) === 'tournament');
}

export function lockReason(fieldId, phase, ctx = {}) {
  const p = phaseNorm(phase);
  if (!FIELDS_BY_ID[fieldId]) return null;
  if (fieldId === 'R9' || fieldId === 'R10' || fieldId === 'R11') return null;
  if (p === 'P4') {
    if (fieldId === 'T7' && completedTournamentPodiumAllowed(ctx)) return null;
    if (fieldId === 'G3') return LOCK_TEXT.winners;
    return LOCK_TEXT.terminal;
  }
  if (p === 'P0' || p === 'P1') return null;
  const selectedRoleCount = toInteger(ctx.selectedRoleRegistrants ?? ctx.roleRegistrantsSelected ?? ctx.roleSelectedCount ?? 0, 0);
  const answersCount = toInteger(ctx.savedFieldAnswers ?? ctx.fieldResponseCount ?? ctx.fieldAnswers ?? 0, 0);
  if (p === 'P2') {
    if (fieldId === 'E1' || fieldId === 'B3' || fieldId === 'T1') return LOCK_TEXT.signups;
    if (fieldId === 'R5' && selectedRoleCount > 0) return LOCK_TEXT.roleSelected(selectedRoleCount);
    if (['R13', 'R15', 'R16', 'R17'].includes(fieldId) && answersCount > 0) return LOCK_TEXT.fieldAnswers(answersCount);
    return null;
  }
  if (p === 'P3') {
    if (fieldId === 'E1' || fieldId === 'B3' || fieldId === 'T1') return LOCK_TEXT.signups;
    if (['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18'].includes(fieldId)) return LOCK_TEXT.bracket;
    if (['T2', 'T3', 'T4'].includes(fieldId)) return LOCK_TEXT.bracket;
    if (['S3', 'S4', 'S5', 'S6', 'S7'].includes(fieldId)) return LOCK_TEXT.bracket;
    if (fieldId === 'A2' || fieldId === 'A3') return LOCK_TEXT.bracket;
    return null;
  }
  return null;
}

function confirmEdit(fieldId, ctx = {}) {
  const phase = ctx._phase;
  const values = ctx.values || {};
  const currentStatus = String(ctx.currentStatus || ctx.originalStatus || ctx.original?.status || ctx.event?.status || values.existing_status || '').toLowerCase();
  const desiredStatus = String(ctx.desiredStatus || values.status || '').toLowerCase();
  const pausing = desiredStatus === 'paused' && currentStatus !== 'paused';
  if (phase === 'P0') return false;
  if (phase === 'P4') {
    if (fieldId === 'T7' && completedTournamentPodiumAllowed(ctx)) {
      return Boolean(ctx.replacingPodium ?? ctx.existingPodium ?? values.podium_existing);
    }
    return false;
  }
  if (fieldId === 'E1') return phase === 'P1';
  if (fieldId === 'B3') return Boolean(ctx.templateReplaces);
  if (fieldId === 'B4') return pausing;
  if (fieldId === 'C1') return Boolean(ctx.posted && (ctx.channelChanged ?? true));
  if (fieldId === 'S4') return Boolean(ctx.regCloseInPast);
  if (fieldId === 'R1') return Boolean(ctx.capacityBelowApproved);
  if (fieldId === 'R7') return Boolean(ctx.roleSlotsBelowAssigned);
  if (fieldId === 'G3') return phase === 'P2';
  if (fieldId === 'T2' || fieldId === 'T3' || fieldId === 'T4') return phase === 'P2';
  if (fieldId === 'T6') return phase === 'P3';
  if (fieldId === 'T7') return phase === 'P3' ? Boolean(ctx.replacingPodium ?? ctx.existingPodium ?? true) : Boolean(ctx.replacingPodium);
  return false;
}

export function getFieldLocks(phase, ctx = {}) {
  const p = phaseNorm(phase);
  const c = { ...(ctx || {}), _phase: p };
  const values = c.values || {};
  const typeCtx = c.type || c.eventType || values.event_type;
  const type = typeCtx ? normalizeEventType(typeCtx) : null;
  const existingRec = existingRecurrenceType(values, c);
  const edit = isEditMode(c, values) || Boolean(c.original || c.originalEvent || c.eventId) || p === 'P1' || p === 'P2' || p === 'P3' || p === 'P4';
  const formatExplicit = c.tournament_format ?? c.format ?? values.tournament_format;
  const out = {};
  for (const f of FIELDS) {
    if (f.step === 'template') continue;
    const id = f.id;
    const reason = lockReason(id, p, c);
    if (reason) { out[id] = { state: 'locked', locked: true, confirm: false, reason }; continue; }
    if (type && f.types && !f.types.includes(type)) { out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue; }
    if ((id === 'S6' || id === 'S7') && normalizeRecurrenceType(values.recurrence_type || c.recurrence_type || 'none') === 'none') {
      out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue;
    }
    if (id === 'S8') {
      if (!edit || p === 'P0' || p === 'P1') { out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue; }
      if (existingRec !== null && existingRec === 'none') { out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue; }
    }
    if (id === 'T2' && formatExplicit !== undefined && formatExplicit !== null && formatExplicit !== '3v3') {
      out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue;
    }
    if (id === 'G3' && (!edit || p === 'P0' || p === 'P1' || p === 'P3')) { out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue; }
    if (id === 'T7' && (!edit || p === 'P0' || p === 'P1' || p === 'P2')) { out[id] = { state: 'n/a', locked: false, confirm: false, reason: null }; continue; }
    if (p === 'P4' && id === 'T7' && !completedTournamentPodiumAllowed(c)) { out[id] = { state: 'locked', locked: true, confirm: false, reason: LOCK_TEXT.terminal }; continue; }
    if (p === 'P4' && id === 'T7' && completedTournamentPodiumAllowed(c)) {
      const rep = Boolean(c.replacingPodium ?? c.existingPodium ?? values.podium_existing);
      out[id] = { state: rep ? 'confirm' : 'edit', locked: false, confirm: rep, reason: null }; continue;
    }
    const needConfirm = confirmEdit(id, c);
    out[id] = needConfirm ? { state: 'confirm', locked: false, confirm: true, reason: null } : { state: 'edit', locked: false, confirm: false, reason: null };
  }
  return out;
}

export function allowedStatusTransitions(currentStatus, ctx = {}) {
  if (ctx.mode === 'create') return ['draft', 'published'];
  const raw = String(currentStatus ?? '').toLowerCase();
  if (!raw) return ['draft', 'published'];
  if (raw === 'draft') return ['draft', 'published'];
  if (raw === 'published') return ['published', 'paused'];
  if (raw === 'paused') return ['paused', 'published'];
  if (LEGACY_LIVE_STATUSES.includes(raw)) return ['published', 'paused'];
  return [];
}

function normalizeTransitionStatus(status) {
  const s = String(status || '').toLowerCase();
  return LEGACY_LIVE_STATUSES.includes(s) ? 'published' : s;
}
function existingRecurrenceType(values, ctx = {}) {
  const explicit = ctx.existingRecurrenceType ?? ctx.original?.recurrence_type ?? ctx.originalEvent?.recurrence_type ?? ctx.event?.recurrence_type ?? values?.existing_recurrence_type;
  if (explicit !== undefined && explicit !== null) return String(explicit);
  if ((ctx.mode === 'edit' || ctx.isEdit) && values?.recurrence_type !== undefined) return String(values.recurrence_type);
  return null;
}
function isEditMode(ctx = {}, values = {}) {
  if (ctx.mode === 'edit') return true;
  if (ctx.mode === 'create') return false;
  return Boolean(ctx.isEdit || ctx.edit || ctx.original || ctx.originalEvent || values?.existing_recurrence_type !== undefined);
}

function mkError(fieldId, message, step, path) {
  const f = FIELDS_BY_ID[fieldId];
  return { fieldId, path: path || fieldId, message, step: step || (f ? f.step : null) };
}
function isWholeNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) && Math.floor(v) === v;
  return /^-?\d+$/.test(trimStr(v));
}
function normalizeFieldOptions(raw) {
  if (Array.isArray(raw)) return raw.map(x => trimStr(x)).filter(Boolean);
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return [];
    if (s.startsWith('[')) {
      try { const p = JSON.parse(s); if (Array.isArray(p)) return p.map(x => trimStr(x)).filter(Boolean); } catch { /* fall through */ }
    }
    return s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  }
  return [];
}
function normalizeCustomFieldsForPayload(values) {
  const list = Array.isArray(values.custom_fields) ? values.custom_fields : [];
  return list.map((f, i) => {
    const row = f && typeof f === 'object' ? f : {};
    const fieldType = FIELD_TYPES.includes(row.field_type) ? row.field_type : 'text';
    const out = {
      label: trimStr(row.label),
      field_type: fieldType,
      required: Boolean(row.required),
      options: fieldType === 'select' ? normalizeFieldOptions(row.options) : [],
      field_key: trimStr(row.field_key) || `field_${i}`,
      validation_rules: normalizeValidationRules(row.validation_rules)
    };
    if (row.id !== undefined && row.id !== null && trimStr(row.id) !== '') out.id = row.id;
    return out;
  });
}
function normalizePodiumForPayload(raw) {
  let obj = raw;
  if (typeof obj === 'string') {
    const s = obj.trim();
    if (!s) return { '1st': '', '2nd': '', '3rd': '' };
    try { obj = JSON.parse(s); } catch { return { '1st': '', '2nd': '', '3rd': '' }; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { '1st': '', '2nd': '', '3rd': '' };
  return { '1st': trimStr(obj['1st']), '2nd': trimStr(obj['2nd']), '3rd': trimStr(obj['3rd']) };
}
function normalizeCustomMessageValue(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') return Array.isArray(v) ? null : clone(v);
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    try { const p = JSON.parse(s); return p && typeof p === 'object' && !Array.isArray(p) ? p : null; } catch { return null; }
  }
  return null;
}
function recurrenceIsIndefinite(values) {
  if (values.recurrence_weeks_indefinite === false || values.recurrence_indefinite === false) return false;
  return values.recurrence_weeks_indefinite === true || values.recurrence_indefinite === true || values.recurrence_weeks_unlimited === true;
}

function validateStepTemplate(values) {
  const errors = [];
  const name = trimStr(values.name ?? values.template_name ?? values.template?.name ?? '');
  if (!name) errors.push(mkError('TP1', MESSAGES.TP1, 'template', 'name'));
  const roles = Array.isArray(values.roles) ? values.roles : getTemplateRoleRows(values);
  roles.forEach((raw, i) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    if (!trimStr(r.name)) errors.push(mkError('TP2', MESSAGES.TP2, 'template', `roles[${i}].name`));
    const max = r.max ?? r.max_slots;
    if (max !== undefined && max !== null && max !== '' && !(isWholeNumber(max) && Number(max) >= 0)) {
      errors.push(mkError('TP4', MESSAGES.TP4, 'template', `roles[${i}].max`));
    }
  });
  return { valid: errors.length === 0, errors };
}

export function validateStep(step, values = {}, ctx = {}) {
  if (step === 'template') return validateStepTemplate(values || {});
  const errors = [];
  const v = values || {};
  if (step === 'type') {
    if (!EVENT_TYPES.includes(trimStr(v.event_type).toLowerCase())) errors.push(mkError('E1', MESSAGES.E1, 'type'));
    return { valid: errors.length === 0, errors };
  }
  if (step === 'basics') {
    if (!trimStr(v.title)) errors.push(mkError('B1', MESSAGES.B1, 'basics'));
    const create = ctx.mode === 'create' || (!isEditMode(ctx, v) && ctx.mode !== 'edit');
    if (create) {
      const status = effectiveCreateStatus(v);
      if (status !== 'draft' && status !== 'published') errors.push(mkError('B4', MESSAGES.B4, 'basics'));
      else if (v.status !== undefined && v.status !== null && v.status !== '' && !['draft', 'published'].includes(String(v.status).toLowerCase()) && v.publish_immediately !== false) {
        errors.push(mkError('B4', MESSAGES.B4, 'basics'));
      }
    } else {
      const currentOrig = ctx.currentStatus ?? ctx.originalStatus ?? ctx.original?.status ?? ctx.originalEvent?.status ?? ctx.event?.status;
      const currentRaw = String(currentOrig ?? '').toLowerCase();
      const current = normalizeTransitionStatus(currentRaw);
      const desiredRaw = v.status !== undefined && v.status !== null && v.status !== '' ? String(v.status).toLowerCase() : current;
      const desired = normalizeTransitionStatus(desiredRaw);
      if (currentRaw && TERMINAL_STATUSES.includes(currentRaw)) {
        if (desiredRaw !== currentRaw) errors.push(mkError('B4', MESSAGES.B4, 'basics'));
      } else if (currentRaw) {
        const allowed = allowedStatusTransitions(currentRaw, ctx);
        if (allowed.length === 0) { if (desired !== current) errors.push(mkError('B4', MESSAGES.B4, 'basics')); }
        else if (desired && !allowed.includes(desired)) errors.push(mkError('B4', MESSAGES.B4, 'basics'));
      }
    }
    return { valid: errors.length === 0, errors };
  }
  if (step === 'schedule') {
    const startMs = parseDateMs(v.start_time);
    if (startMs === null) errors.push(mkError('S1', MESSAGES.S1, 'schedule', 'start_time'));
    const hRaw = v.duration_hours === undefined ? 2 : v.duration_hours;
    const mRaw = v.duration_minutes === undefined ? 0 : v.duration_minutes;
    const hOk = isWholeNumber(hRaw) && Number(hRaw) >= 0 && Number(hRaw) <= 48;
    const mOk = isWholeNumber(mRaw) && Number(mRaw) >= 0 && Number(mRaw) <= 59;
    let durMs = 0;
    if (!hOk || !mOk) errors.push(mkError('S2', MESSAGES.S2, 'schedule', 'duration_hours'));
    else {
      durMs = (Number(hRaw) * 60 + Number(mRaw)) * 60000;
      if (durMs > 0 && startMs !== null && startMs + durMs <= startMs) errors.push(mkError('S2', MESSAGES.S2, 'schedule', 'duration_minutes'));
      if (durMs > 0 && ctx.bracketStarted) {
        const endMs = startMs !== null ? startMs + durMs : null;
        const origEnd = parseDateMs(ctx.originalEndMs);
        const changed = ctx.endChanged === true || (origEnd !== null && origEnd !== endMs) || (origEnd === null && ctx.originalEndMs === undefined && ctx.endChanged !== false);
        const now = parseDateMs(ctx.now) ?? Date.now();
        if (endMs !== null && endMs < now && changed) errors.push(mkError('S2', MESSAGES.S2_END_PAST, 'schedule', 'duration_minutes'));
      }
    }
    const endMs = startMs !== null && durMs > 0 ? startMs + durMs : null;
    const openRaw = v.reg_open_time, closeRaw = v.reg_close_time;
    const openMs = openRaw === null || openRaw === undefined || openRaw === '' ? null : parseDateMs(openRaw);
    const closeMs = closeRaw === null || closeRaw === undefined || closeRaw === '' ? null : parseDateMs(closeRaw);
    if (openRaw !== null && openRaw !== undefined && openRaw !== '') {
      let bad = openMs === null;
      if (!bad && closeMs !== null && openMs >= closeMs) bad = true;
      if (!bad && endMs !== null && openMs >= endMs) bad = true;
      if (bad) errors.push(mkError('S3', MESSAGES.S3, 'schedule', 'reg_open_time'));
    }
    if (closeRaw !== null && closeRaw !== undefined && closeRaw !== '') {
      let bad = closeMs === null;
      if (!bad && openMs !== null && closeMs <= openMs) bad = true;
      if (!bad && endMs !== null && closeMs >= endMs) bad = true;
      if (bad) errors.push(mkError('S4', MESSAGES.S4, 'schedule', 'reg_close_time'));
    }
    const recType = trimStr(v.recurrence_type ?? 'none').toLowerCase() || 'none';
    if (!RECURRENCE_TYPES.includes(recType)) errors.push(mkError('S5', MESSAGES.S5, 'schedule', 'recurrence_type'));
    if (recType !== 'none' && RECURRENCE_TYPES.includes(recType)) {
      if (normalizeRecurrenceDays(v.recurrence_days).length === 0) errors.push(mkError('S6', MESSAGES.S6, 'schedule', 'recurrence_days'));
      if (!recurrenceIsIndefinite(v)) {
        const w = v.recurrence_weeks;
        if (!(isWholeNumber(w) && Number(w) >= 0 && Number(w) <= 52)) errors.push(mkError('S7', MESSAGES.S7, 'schedule', 'recurrence_weeks'));
      }
    }
    const mode = ctx.mode || (ctx.phase && ctx.phase !== 'P0' ? 'edit' : 'create');
    if (mode === 'edit' && normalizeRecurrenceType(existingRecurrenceType(v, ctx) ?? 'none') !== 'none') {
      const at = trimStr(v.apply_to ?? 'series');
      if (!['series', 'this'].includes(at) || (ctx.seriesForcedThis && at === 'series')) errors.push(mkError('S8', MESSAGES.S8, 'schedule', 'apply_to'));
    }
    return { valid: errors.length === 0, errors };
  }
  if (step === 'signups') {
    if (v.max_participants_unlimited !== true) {
      const cap = v.max_participants;
      if (!(isWholeNumber(cap) && Number(cap) >= 0)) errors.push(mkError('R1', MESSAGES.R1, 'signups', 'max_participants'));
    }
    const roles = getRolesSource(v);
    roles.forEach((raw, i) => {
      const r = raw && typeof raw === 'object' ? raw : {};
      if (!trimStr(r.name)) errors.push(mkError('R5', MESSAGES.R5, 'signups', `roles[${i}].name`));
      const link = r.guild_role_id;
      if (link !== null && link !== undefined && link !== '' && typeof link !== 'string') errors.push(mkError('R4', MESSAGES.R4, 'signups', `roles[${i}].guild_role_id`));
      const slots = r.max_slots;
      if (slots !== undefined && slots !== null && slots !== '' && !(isWholeNumber(slots) && Number(slots) >= 0)) errors.push(mkError('R7', MESSAGES.R7, 'signups', `roles[${i}].max_slots`));
    });
    if (Array.isArray(v.role_library)) {
      v.role_library.forEach((raw, i) => {
        const r = raw && typeof raw === 'object' ? raw : {};
        if (!trimStr(r.name)) errors.push(mkError('R9', MESSAGES.R9, 'signups', `role_library[${i}].name`));
        const color = trimStr(r.color);
        if (color && !isValidHex(color)) errors.push(mkError('R11', MESSAGES.R11, 'signups', `role_library[${i}].color`));
      });
    }
    const fields = Array.isArray(v.custom_fields) ? v.custom_fields : [];
    const seenKeys = new Map();
    fields.forEach((raw, i) => {
      const f = raw && typeof raw === 'object' ? raw : {};
      if (!trimStr(f.label)) errors.push(mkError('R12', MESSAGES.R12, 'signups', `custom_fields[${i}].label`));
      const ftype = trimStr(f.field_type ?? 'text');
      if (!FIELD_TYPES.includes(ftype)) errors.push(mkError('R13', MESSAGES.R13, 'signups', `custom_fields[${i}].field_type`));
      if (ftype === 'select' && normalizeFieldOptions(f.options).length === 0) errors.push(mkError('R15', MESSAGES.R15, 'signups', `custom_fields[${i}].options`));
      const key = trimStr(f.field_key);
      if (!/^[a-z0-9_]{1,40}$/.test(key) || seenKeys.has(key)) errors.push(mkError('R16', MESSAGES.R16, 'signups', `custom_fields[${i}].field_key`));
      else seenKeys.set(key, i);
      const vr = f.validation_rules;
      if (vr !== undefined && vr !== null && !(typeof vr === 'string' && vr.trim() === '')) {
        if (typeof vr === 'string') {
          try {
            const parsed = JSON.parse(vr);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) errors.push(mkError('R17', MESSAGES.R17, 'signups', `custom_fields[${i}].validation_rules`));
          } catch { errors.push(mkError('R17', MESSAGES.R17, 'signups', `custom_fields[${i}].validation_rules`)); }
        } else if (typeof vr !== 'object' || Array.isArray(vr)) errors.push(mkError('R17', MESSAGES.R17, 'signups', `custom_fields[${i}].validation_rules`));
      }
    });
    return { valid: errors.length === 0, errors };
  }
  if (step === 'typeSpecific') {
    const type = normalizeEventType(v.event_type);
    if (type === 'giveaway') {
      if (!trimStr(v.reward)) errors.push(mkError('G1', MESSAGES.G1, 'typeSpecific', 'reward'));
      const wc = v.winner_count === undefined || v.winner_count === null ? 1 : v.winner_count;
      if (!(isWholeNumber(wc) && Number(wc) >= 1)) errors.push(mkError('G2', MESSAGES.G2, 'typeSpecific', 'winner_count'));
    } else if (type === 'tournament') {
      const fmt = trimStr(v.tournament_format ?? '1v1').toLowerCase() || '1v1';
      if (!FORMATS.includes(fmt)) errors.push(mkError('T1', MESSAGES.T1, 'typeSpecific', 'tournament_format'));
      if (fmt === '3v3') {
        const tm = trimStr(v.team_mode ?? 'random').toLowerCase() || 'random';
        if (!['random', 'fixed'].includes(tm)) errors.push(mkError('T2', MESSAGES.T2, 'typeSpecific', 'team_mode'));
      }
      const livesRaw = v.max_lives === undefined || v.max_lives === null || v.max_lives === '' ? 1 : v.max_lives;
      const lives = isWholeNumber(livesRaw) ? Number(livesRaw) : null;
      const existingLivesRaw = ctx.existingMaxLives ?? ctx.originalMaxLives ?? ctx.original?.max_lives ?? v.original_max_lives;
      const existingLives = existingLivesRaw !== undefined && existingLivesRaw !== null ? Number(existingLivesRaw) : null;
      const allowImported = existingLives !== null && Number.isFinite(existingLives) && existingLives > 3 && lives === existingLives;
      if (lives === null || !([1, 2, 3].includes(lives) || allowImported)) errors.push(mkError('T3', MESSAGES.T3, 'typeSpecific', 'max_lives'));
      const pm = v.placement_mode;
      if (pm !== undefined && pm !== null && pm !== '' && !['podium_only', 'none'].includes(String(pm))) errors.push(mkError('T4', MESSAGES.T4, 'typeSpecific', 'placement_mode'));
      getJudgesArray(v).forEach((j, i) => {
        if (!/^\d+$/.test(judgeId(j))) errors.push(mkError('T6', MESSAGES.T6, 'typeSpecific', `judges[${i}]`));
      });
      if (v.podium_json !== undefined && v.podium_json !== null && v.podium_json !== '') {
        let p = v.podium_json, ok = true;
        if (typeof p === 'string') { try { p = JSON.parse(p); } catch { ok = false; } }
        if (!ok || !p || typeof p !== 'object' || Array.isArray(p)) errors.push(mkError('T7', MESSAGES.T7, 'typeSpecific', 'podium_json'));
        else if (!Object.keys(p).every(k => ['1st', '2nd', '3rd'].includes(k) && typeof p[k] === 'string')) errors.push(mkError('T7', MESSAGES.T7, 'typeSpecific', 'podium_json'));
      }
    }
    return { valid: errors.length === 0, errors };
  }
  if (step === 'channels') {
    const autoType = trimStr(v.auto_channel_type ?? 'none') || 'none';
    if (!['none', 'thread', 'channel'].includes(autoType) || (autoType !== 'none' && !trimStr(v.channel_id))) errors.push(mkError('C3', MESSAGES.C3, 'channels', 'auto_channel_type'));
    const cc = rawChannelConfig(v);
    if (cc) {
      const text = sideConfig(cc, 'text');
      if (text) {
        const mode = trimStr(text.mode ?? 'temp') || 'temp';
        if (!['temp', 'dedicated'].includes(mode)) errors.push(mkError('C6', MESSAGES.C6, 'channels'));
        else if (mode === 'dedicated' && !trimStr(text.channelId)) errors.push(mkError('C7', MESSAGES.C7, 'channels'));
      }
      const voice = sideConfig(cc, 'voice');
      if (voice) {
        const mode = trimStr(voice.mode ?? 'temp') || 'temp';
        if (!['temp', 'dedicated'].includes(mode)) errors.push(mkError('C9', MESSAGES.C9, 'channels'));
        else if (mode === 'dedicated' && !trimStr(voice.channelId)) errors.push(mkError('C10', MESSAGES.C10, 'channels'));
      }
    }
    const banner = v.banner_url;
    if (banner !== null && banner !== undefined && trimStr(banner) !== '' && !isValidHttpUrl(banner)) errors.push(mkError('C11', MESSAGES.C11, 'channels', 'banner_url'));
    const color = v.embed_color === undefined || v.embed_color === null ? DEFAULT_EMBED_COLOR : v.embed_color;
    if (!isValidHex(color)) errors.push(mkError('C12', MESSAGES.C12, 'channels', 'embed_color'));
    return { valid: errors.length === 0, errors };
  }
  if (step === 'advanced') {
    const now = parseDateMs(ctx.now) ?? Date.now();
    const startMs = parseDateMs(v.start_time);
    getReminderRows(v).forEach((raw, i) => {
      const r = raw && typeof raw === 'object' ? raw : {};
      if (isReminderSent(r)) return;
      const ms = parseDateMs(r.remind_at);
      if (r.remind_at === null || r.remind_at === undefined || r.remind_at === '' || ms === null) {
        errors.push(mkError('A2', MESSAGES.A2, 'advanced', `reminders[${i}].remind_at`)); return;
      }
      if (startMs !== null && ms >= startMs) { errors.push(mkError('A2', MESSAGES.A2_BEFORE_START, 'advanced', `reminders[${i}].remind_at`)); return; }
      if (ms <= now) errors.push(mkError('A2', MESSAGES.A2_PAST, 'advanced', `reminders[${i}].remind_at`));
    });
    const cm = v.custom_messages_json;
    if (cm !== null && cm !== undefined && !(typeof cm === 'string' && cm.trim() === '')) {
      let ok = isPlainObject(cm);
      if (typeof cm === 'string') { try { ok = isPlainObject(JSON.parse(cm)); } catch { ok = false; } }
      if (!isPlainObject(cm) && typeof cm !== 'string') ok = false;
      if (!ok) errors.push(mkError('A4', MESSAGES.A4, 'advanced', 'custom_messages_json'));
    }
    return { valid: errors.length === 0, errors };
  }
  return { valid: true, errors };
}

export function validateAll(values = {}, ctx = {}) {
  const errors = [];
  const byStep = {};
  let firstInvalidStep = null;
  for (const s of STEPS) {
    const res = validateStep(s.id, values, ctx);
    byStep[s.id] = res.errors;
    if (!res.valid && !firstInvalidStep) firstInvalidStep = s.id;
    errors.push(...res.errors);
  }
  return { valid: errors.length === 0, errors, byStep, firstInvalidStep };
}
export function validateEventForm(values = {}, ctx = {}) { return validateAll(values, ctx); }

export function buildCustomFieldsPayload(values = {}) { return normalizeCustomFieldsForPayload(values || {}); }

export function buildRolesPayload(values = {}, ctx = {}) {
  const roles = getRolesSource(values)
    .filter(r => r && trimStr(r.name) !== '')
    .map(r => ({
      name: trimStr(r.name),
      emoji: trimStr(r.emoji) || null,
      max_slots: (() => { const n = toInteger(r.max_slots, 0); return Number.isFinite(n) && n > 0 ? n : 0; })(),
      guild_role_id: r.guild_role_id ? String(r.guild_role_id) : null
    }));
  return { roles, apply_to: (ctx.applyTo ?? values.apply_to) === 'this' ? 'this' : 'series' };
}
export function buildRemindersPayload(values = {}) {
  const reminders = getReminderRows(values).filter(r => !isReminderSent(r)).map((raw) => {
    const r = raw && typeof raw === 'object' ? raw : { remind_at: raw };
    const item = {
      remind_at: parseDateMs(r.remind_at),
      target_role_id: trimStr(r.target_role_id) || null
    };
    if (r.id !== undefined && r.id !== null && trimStr(r.id) !== '') item.id = r.id;
    return item;
  });
  return { reminders };
}

export function buildPayload(values = {}, mode = 'create', ctx = {}) {
  const v = values || {};
  const editing = mode === 'edit';
  const type = normalizeEventType(v.event_type);
  const startMs = parseDateMs(v.start_time);
  const startIso = startMs === null ? null : new Date(startMs).toISOString();
  const hours = v.duration_hours === undefined ? 2 : v.duration_hours;
  const minutes = v.duration_minutes === undefined ? 0 : v.duration_minutes;
  const hInt = isWholeNumber(hours) ? Number(hours) : 0;
  const mInt = isWholeNumber(minutes) ? Number(minutes) : 0;
  let endIso = null;
  if (startMs !== null && (hInt > 0 || mInt > 0)) endIso = new Date(startMs + (hInt * 60 + mInt) * 60000).toISOString();
  else if (startMs !== null && v.end_time && v.duration_hours === undefined && v.duration_minutes === undefined) {
    const endMs = parseDateMs(v.end_time);
    endIso = endMs === null ? null : new Date(endMs).toISOString();
  }
  const recTypeRaw = trimStr(v.recurrence_type ?? 'none').toLowerCase() || 'none';
  const recType = RECURRENCE_TYPES.includes(recTypeRaw) ? recTypeRaw : 'none';
  let recDays = recType === 'none' ? [] : normalizeRecurrenceDays(v.recurrence_days);
  let finalRecType = recType;
  if (finalRecType === 'none' && recDays.length > 0) finalRecType = 'weekly';
  const recWeeks = recurrenceIsIndefinite(v) ? 0 : Math.max(0, Math.min(52, toInteger(v.recurrence_weeks, 0) || 0));
  const maxParticipants = v.max_participants_unlimited === true ? 0 : Math.max(0, toInteger(v.max_participants, 0) || 0);
  let reward = null;
  if (type !== 'standard') reward = trimStr(v.reward) || null;
  let winnerCount = 1;
  if (type === 'giveaway') { const n = toInteger(v.winner_count, 1); winnerCount = Number.isFinite(n) && n >= 1 ? n : 1; }
  let format = '1v1', teamMode = 'random', maxLives = 1, placementMode = 'podium_only';
  if (type === 'tournament') {
    const fRaw = trimStr(v.tournament_format ?? '1v1').toLowerCase() || '1v1';
    format = FORMATS.includes(fRaw) ? fRaw : '1v1';
    teamMode = format === '3v3' && trimStr(v.team_mode).toLowerCase() === 'fixed' ? 'fixed' : 'random';
    const lv = toInteger(v.max_lives, 1);
    maxLives = Number.isFinite(lv) && lv >= 1 ? lv : 1;
    placementMode = String(v.placement_mode || '') === 'none' ? 'none' : 'podium_only';
  }
  const autoChannel = trimStr(v.auto_channel_type ?? 'none') || 'none';
  const payload = {
    title: trimStr(v.title),
    description: trimStr(v.description),
    template_id: v.template_id === null || v.template_id === undefined || trimStr(v.template_id) === '' ? null : String(v.template_id),
    event_type: type,
    status: null,
    start_time: startIso,
    end_time: endIso,
    reg_open_time: toIsoOrNull(v.reg_open_time),
    reg_close_time: toIsoOrNull(v.reg_close_time),
    max_participants: maxParticipants,
    allow_waitlist: v.allow_waitlist !== false,
    require_approval: Boolean(v.require_approval),
    channel_id: trimStr(v.channel_id),
    auto_role_id: v.auto_role_id === null || v.auto_role_id === undefined || trimStr(v.auto_role_id) === '' ? null : String(v.auto_role_id),
    auto_channel_type: ['none', 'thread', 'channel'].includes(autoChannel) ? autoChannel : 'none',
    banner_url: trimStr(v.banner_url) || null,
    embed_color: isValidHex(v.embed_color) ? trimStr(v.embed_color) : DEFAULT_EMBED_COLOR,
    ping_everyone: Boolean(v.ping_everyone),
    channel_config: normalizeChannelConfig(v.channel_config),
    recurrence_type: finalRecType,
    recurrence_days: recDays,
    recurrence_weeks: recWeeks,
    reward,
    winner_count: winnerCount,
    tournament_format: format,
    team_mode: teamMode,
    max_lives: maxLives,
    placement_mode: placementMode,
    custom_messages_json: normalizeCustomMessageValue(v.custom_messages_json),
    custom_fields: normalizeCustomFieldsForPayload(v)
  };
  if (!editing) {
    payload.status = effectiveCreateStatus(v) === 'draft' ? 'draft' : 'published';
    return payload;
  }
  const currentOrig = ctx.currentStatus ?? ctx.originalStatus ?? ctx.original?.status ?? ctx.originalEvent?.status ?? ctx.event?.status;
  const current = currentOrig === undefined || currentOrig === null ? '' : String(currentOrig).toLowerCase();
  const desiredRaw = v.status !== undefined && v.status !== null && v.status !== '' ? String(v.status).toLowerCase() : (current || 'published');
  const desired = normalizeTransitionStatus(desiredRaw);
  const currentNormalized = normalizeTransitionStatus(current);
  const legacyNeedsNormalize = LEGACY_LIVE_STATUSES.includes(current);
  if (ctx.statusChanged === true || (current && (desired !== currentNormalized || legacyNeedsNormalize)) || (!current && ctx.includeStatus !== false && v.status !== undefined)) {
    payload.status = desired;
  } else delete payload.status;
  if (applyToVisible(v, ctx, editing)) payload.apply_to = trimStr(v.apply_to) === 'this' ? 'this' : 'series';
  if (type === 'tournament' && podiumVisibleForEdit(v, ctx, editing)) {
    const nextPodium = normalizePodiumForPayload(v.podium_json);
    const originalRaw = ctx.originalPodium ?? ctx.original?.podium_json ?? ctx.originalEvent?.podium_json ?? ctx.event?.podium_json ?? v.original_podium_json;
    const originalPodium = normalizePodiumForPayload(originalRaw);
    const changed = ctx.podiumChanged === true || JSON.stringify(nextPodium) !== JSON.stringify(originalPodium);
    if (changed) payload.podium_json = nextPodium;
  }
  return payload;
}
function applyToVisible(values, ctx, editing) {
  if (!editing) return false;
  if (ctx.applyToShown === true) return true;
  const existing = existingRecurrenceType(values, ctx);
  if (existing !== null) return existing !== 'none';
  return ctx.originalStatus !== undefined && normalizeRecurrenceType(values.recurrence_type) !== 'none' && ctx.showApplyTo === true;
}
function podiumVisibleForEdit(values, ctx, editing) {
  if (!editing) return false;
  if (ctx.podiumShown === true) return true;
  const phase = ctx.phase ? phaseNorm(ctx.phase) : null;
  if (phase === 'P3' || phase === 'P4') return true;
  const status = String(ctx.currentStatus || ctx.originalStatus || ctx.original?.status || ctx.event?.status || '').toLowerCase();
  return Boolean(ctx.bracketStarted || status === 'completed' || ctx.completedTournament);
}
export function buildEventPayload(values = {}, mode = 'create', ctx = {}) { return buildPayload(values, mode, ctx); }

export function switchType(values = {}, nextType, ctx = {}) {
  const nextT = normalizeEventType(nextType);
  const oldT = normalizeEventType(values.event_type);
  const v = clone({ ...defaults(oldT), ...(values || {}) });
  const participantsActive = Array.isArray(ctx.participants)
    ? ctx.participants.filter(p => String(p && p.status || '').toLowerCase() !== 'declined').length > 0 : false;
  const hasRegs = Boolean(ctx.hasRegistrations === true || ctx.hasActiveRegistrations === true ||
    (Array.isArray(ctx.registrations) && ctx.registrations.length > 0) || (ctx.registrations > 0) ||
    (ctx.activeRegistrations > 0) || participantsActive);
  const matchesArr = Array.isArray(ctx.matches) ? ctx.matches : [];
  const bracketStarted = Boolean(ctx.bracketStarted === true || (matchesArr.length > 0 && matchesArr.some(m => {
    const ids = parsePlayerIds(m);
    return ids.length > 0 && !ids.every(p => String(p).toUpperCase().includes('BYE'));
  })));
  const hasWinners = Boolean(ctx.hasWinners === true || ctx.winnersDrawn === true ||
    (Array.isArray(ctx.winners) && ctx.winners.length > 0) || hasGiveawayWinners(ctx.event));
  const hasMatches = Boolean(ctx.hasMatches === true || matchesArr.length > 0 || (ctx.matchCount ?? 0) > 0);
  const phase = ctx.phase ? phaseNorm(ctx.phase) : null;
  const phaseBlocks = phase === 'P3' || phase === 'P4';
  if (hasRegs || bracketStarted || hasWinners || hasMatches || phaseBlocks) {
    let reason = 'Cannot change event type after registrations exist.';
    if (bracketStarted || phase === 'P3') reason = 'Cannot change event type after the bracket starts.';
    else if (hasWinners) reason = 'Cannot change event type after winners are drawn.';
    else if (hasMatches) reason = 'Cannot change event type after bracket matches exist.';
    else if (phase === 'P4') reason = 'Cannot change event type on a completed or cancelled event.';
    return { blocked: true, allowed: false, reason, values: v, removedJudges: [], clearedFields: [], confirm: null, blockedReason: reason };
  }
  if (oldT === nextT) return { blocked: false, allowed: true, reason: null, values: v, removedJudges: [], clearedFields: [], confirm: null, blockedReason: null };
  const clearedFields = [];
  const removedJudges = [];
  if (oldT === 'tournament' && nextT !== 'tournament') {
    const judgesSrc = getJudgesArray(v).length > 0 ? getJudgesArray(v) : (Array.isArray(ctx.existingJudges) ? ctx.existingJudges : []);
    judgesSrc.forEach(j => { const id = judgeId(j); if (id) removedJudges.push(id); });
    if (judgesSrc.length > 0) clearedFields.push('judges');
    v.judges = [];
  }
  if (oldT === 'tournament') clearedFields.push('tournament_format', 'team_mode', 'max_lives', 'placement_mode');
  if (oldT === 'giveaway' && nextT !== 'giveaway') clearedFields.push('winner_count');
  if (nextT === 'standard') {
    if (oldT !== 'standard') clearedFields.push('reward');
    v.reward = null; v.winner_count = 1; v.tournament_format = '1v1'; v.team_mode = 'random';
    v.max_lives = 1; v.placement_mode = 'podium_only'; v.judges = [];
  } else if (nextT === 'giveaway') {
    if (oldT === 'standard' || v.reward === null || v.reward === undefined) v.reward = v.reward === null || v.reward === undefined ? '' : v.reward;
    v.tournament_format = '1v1'; v.team_mode = 'random'; v.max_lives = 1; v.placement_mode = 'podium_only';
    if (oldT === 'tournament') { v.winner_count = 1; v.judges = []; }
  } else if (nextT === 'tournament') {
    if (oldT === 'standard' && (v.reward === null || v.reward === undefined)) v.reward = '';
    if (oldT !== 'tournament') {
      if (!FORMATS.includes(trimStr(v.tournament_format).toLowerCase())) v.tournament_format = '1v1';
      else v.tournament_format = trimStr(v.tournament_format).toLowerCase();
      v.team_mode = normalizeTeamMode(v.team_mode);
      const lv = toInteger(v.max_lives, 1); v.max_lives = Number.isFinite(lv) && lv >= 1 ? lv : 1;
      v.placement_mode = normalizePlacementMode(v.placement_mode);
    }
    v.winner_count = 1;
  }
  v.event_type = nextT;
  const wantConfirm = ctx.mode === 'edit' || ctx.isEdit === true || Boolean(ctx.confirm) || (ctx.phase && phaseNorm(ctx.phase) !== 'P0');
  const confirm = wantConfirm ? confirmCopy('changeType', { oldType: oldT, newType: nextT, judgeCount: removedJudges.length, clearedFields }) : null;
  return { blocked: false, allowed: true, reason: null, values: v, removedJudges, clearedFields, confirm, blockedReason: null };
}

function presetCustomFields(fields) {
  const list = Array.isArray(fields) ? fields : [];
  return list.map((f, idx) => {
    const row = f && typeof f === 'object' ? f : {};
    return {
      label: trimStr(row.label),
      field_type: normalizeFieldType(row.field_type),
      required: Boolean(row.required),
      options: normalizeFieldOptions(row.options),
      field_key: trimStr(row.field_key) || `field_${idx}`,
      validation_rules: normalizeValidationRules(row.validation_rules)
    };
  });
}
function normalizeTemplateRoles(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(r => r && typeof r === 'object' && trimStr(r.name) !== '')
    .map(r => {
      const max = toInteger(r.max ?? r.max_slots, 0);
      return { name: trimStr(r.name), emoji: trimStr(r.emoji) || null, max: Number.isFinite(max) && max > 0 ? max : 0, required: Boolean(r.required) };
    });
}

export function buildTemplateLayout(values = {}, options = {}) {
  const v = values || {};
  const include = options.includeSettings !== undefined
    ? Boolean(options.includeSettings)
    : (v.include_settings_in_template ?? v.include_settings ?? true) !== false;
  if (!include) return {};
  const type = normalizeEventType(v.event_type);
  const durationHours = toInteger(v.duration_hours ?? 0, 0);
  const durationMins = toInteger(v.duration_minutes ?? 0, 0);
  const totalDuration = v.duration_minutes !== undefined && v.duration_hours === undefined
    ? toInteger(v.duration_minutes, 0)
    : durationHours * 60 + durationMins;
  const preset = {
    event_type: type,
    reward: v.reward === undefined ? null : (trimStr(v.reward) || null),
    winner_count: (() => { const n = toInteger(v.winner_count, 1); return Number.isFinite(n) && n >= 1 ? n : 1; })(),
    tournament_format: normalizeFormat(v.tournament_format),
    team_mode: normalizeTeamMode(v.team_mode),
    max_lives: (() => { const n = toInteger(v.max_lives, 1); return Number.isFinite(n) && n >= 1 ? n : 1; })(),
    placement_mode: normalizePlacementMode(v.placement_mode),
    duration_minutes: Number.isFinite(totalDuration) && totalDuration >= 0 ? totalDuration : 120,
    max_participants: v.max_participants_unlimited === true ? 0 : Math.max(0, toInteger(v.max_participants, 0) || 0),
    allow_waitlist: v.allow_waitlist !== false,
    require_approval: Boolean(v.require_approval),
    channel_id: trimStr(v.channel_id),
    auto_role_id: v.auto_role_id ? String(v.auto_role_id) : null,
    auto_channel_type: ['none', 'thread', 'channel'].includes(v.auto_channel_type) ? v.auto_channel_type : 'none',
    channel_config: normalizeChannelConfig(v.channel_config),
    embed_color: isValidHex(v.embed_color) ? trimStr(v.embed_color) : DEFAULT_EMBED_COLOR,
    ping_everyone: Boolean(v.ping_everyone),
    recurrence_type: normalizeRecurrenceType(v.recurrence_type),
    recurrence_days: normalizeRecurrenceDays(v.recurrence_days),
    recurrence_weeks: normalizeRecurrenceType(v.recurrence_type) === 'none' || recurrenceIsIndefinite(v)
      ? 0 : Math.max(0, Math.min(52, toInteger(v.recurrence_weeks, 0) || 0)),
    custom_fields: presetCustomFields(v.custom_fields)
  };
  const base = {};
  const existing = options.existingLayoutConfig ?? options.existing_layout_config;
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const key of Object.keys(existing)) if (key !== 'version' && key !== 'preset') base[key] = clone(existing[key]);
  }
  base.version = 1;
  base.preset = preset;
  return base;
}

export function buildTemplateFromValues(values = {}, options = {}) {
  const v = values || {};
  const type = normalizeEventType(v.event_type);
  const title = trimStr(v.title);
  const defaultName = `${title || TYPE_LABELS[type]} template`;
  const name = trimStr(options.name ?? v.template_name ?? v.name) || defaultName;
  const roleSource = Array.isArray(options.roles) ? options.roles
    : (Array.isArray(v.template_roles) && v.template_roles.length > 0 ? v.template_roles : getRolesSource(v));
  const roles = normalizeTemplateRoles(roleSource);
  const layout_config = buildTemplateLayout(v, options);
  return { name, roles, layout_config };
}

function toIdSet(list) {
  if (!Array.isArray(list)) return null;
  return new Set(list.map(item => (item && typeof item === 'object' ? String(item.id ?? item.value ?? '') : String(item ?? ''))).filter(Boolean));
}

export function applyTemplate(values = {}, template = {}, ctx = {}) {
  const base = clone(values || {});
  const result = { ...defaults(base.event_type), ...base };
  const tpl = template && typeof template === 'object' ? template : {};
  let layout = tpl.layout_config ?? tpl.layoutConfig ?? {};
  if (typeof layout === 'string') { try { layout = JSON.parse(layout); } catch { layout = {}; } }
  if (!isPlainObject(layout)) layout = {};
  const preset = isPlainObject(layout.preset) ? layout.preset : null;
  const presetKeys = preset ? Object.keys(preset) : [];
  const applied = presetKeys.length > 0;
  if (preset) {
    if (Object.prototype.hasOwnProperty.call(preset, 'event_type')) result.event_type = normalizeEventType(preset.event_type);
    if (Object.prototype.hasOwnProperty.call(preset, 'reward')) result.reward = preset.reward ?? null;
    if (Object.prototype.hasOwnProperty.call(preset, 'winner_count')) { const n = toInteger(preset.winner_count, 1); result.winner_count = Number.isFinite(n) && n >= 1 ? n : 1; }
    if (Object.prototype.hasOwnProperty.call(preset, 'tournament_format')) result.tournament_format = normalizeFormat(preset.tournament_format);
    if (Object.prototype.hasOwnProperty.call(preset, 'team_mode')) result.team_mode = normalizeTeamMode(preset.team_mode);
    if (Object.prototype.hasOwnProperty.call(preset, 'max_lives')) { const n = toInteger(preset.max_lives, 1); result.max_lives = Number.isFinite(n) && n >= 1 ? n : 1; }
    if (Object.prototype.hasOwnProperty.call(preset, 'placement_mode')) result.placement_mode = normalizePlacementMode(preset.placement_mode);
    if (Object.prototype.hasOwnProperty.call(preset, 'duration_minutes')) {
      const total = Math.max(0, toInteger(preset.duration_minutes, 120) || 0);
      result.duration_hours = Math.floor(total / 60);
      result.duration_minutes = total % 60;
    }
    if (Object.prototype.hasOwnProperty.call(preset, 'max_participants')) {
      const max = Math.max(0, toInteger(preset.max_participants, 0) || 0);
      result.max_participants = max;
      result.max_participants_unlimited = max === 0;
    }
    if (Object.prototype.hasOwnProperty.call(preset, 'allow_waitlist')) result.allow_waitlist = Boolean(preset.allow_waitlist);
    if (Object.prototype.hasOwnProperty.call(preset, 'require_approval')) result.require_approval = Boolean(preset.require_approval);
    if (Object.prototype.hasOwnProperty.call(preset, 'channel_id')) result.channel_id = trimStr(preset.channel_id);
    if (Object.prototype.hasOwnProperty.call(preset, 'auto_role_id')) result.auto_role_id = preset.auto_role_id ? String(preset.auto_role_id) : null;
    if (Object.prototype.hasOwnProperty.call(preset, 'auto_channel_type')) result.auto_channel_type = ['none', 'thread', 'channel'].includes(preset.auto_channel_type) ? preset.auto_channel_type : 'none';
    if (Object.prototype.hasOwnProperty.call(preset, 'channel_config')) result.channel_config = normalizeChannelConfig(preset.channel_config);
    if (Object.prototype.hasOwnProperty.call(preset, 'embed_color')) result.embed_color = isValidHex(preset.embed_color) ? trimStr(preset.embed_color) : DEFAULT_EMBED_COLOR;
    if (Object.prototype.hasOwnProperty.call(preset, 'ping_everyone')) result.ping_everyone = Boolean(preset.ping_everyone);
    if (Object.prototype.hasOwnProperty.call(preset, 'recurrence_type')) result.recurrence_type = normalizeRecurrenceType(preset.recurrence_type);
    if (Object.prototype.hasOwnProperty.call(preset, 'recurrence_days')) result.recurrence_days = normalizeRecurrenceDays(preset.recurrence_days);
    if (Object.prototype.hasOwnProperty.call(preset, 'recurrence_weeks')) {
      const weeks = Math.max(0, Math.min(52, toInteger(preset.recurrence_weeks, 0) || 0));
      result.recurrence_weeks = weeks;
      result.recurrence_weeks_indefinite = weeks === 0;
      result.recurrence_indefinite = weeks === 0;
    }
    if (Object.prototype.hasOwnProperty.call(preset, 'custom_fields')) {
      const source = Array.isArray(preset.custom_fields) ? preset.custom_fields : [];
      result.custom_fields = source.map((f, idx) => {
        const row = f && typeof f === 'object' ? f : {};
        return {
          label: trimStr(row.label),
          field_type: normalizeFieldType(row.field_type),
          required: Boolean(row.required),
          options: normalizeFieldOptions(row.options),
          field_key: trimStr(row.field_key) || `field_${idx}`,
          validation_rules: normalizeValidationRules(row.validation_rules)
        };
      });
    }
  }
  const rawRoles = tpl.roles !== undefined ? tpl.roles : parseMaybeJson(tpl.roles_json);
  if (Array.isArray(rawRoles)) {
    result.roles = normalizeTemplateRoles(rawRoles).map(r => ({ name: r.name, emoji: r.emoji || null, max_slots: r.max || 0, guild_role_id: null }));
  }
  const warnings = [];
  const cleared = [];
  const channelSet = toIdSet(ctx.channels ?? ctx.channelIds ?? ctx.validChannelIds);
  const guildRoleSet = toIdSet(ctx.guildRoles ?? ctx.roles ?? ctx.discordRoles);
  const libraryRoleSet = toIdSet(ctx.libraryRoles ?? ctx.roleLibrary ?? ctx.libraryRoleIds);
  if (channelSet) {
    if (result.channel_id && !channelSet.has(String(result.channel_id))) { result.channel_id = ''; cleared.push('channel_id'); }
    if (isPlainObject(result.channel_config)) {
      const cfg = clone(result.channel_config);
      if (cfg.text && cfg.text.channelId && !channelSet.has(String(cfg.text.channelId))) { cfg.text.channelId = ''; cleared.push('channel_config.text.channelId'); }
      if (cfg.voice && cfg.voice.channelId && !channelSet.has(String(cfg.voice.channelId))) { cfg.voice.channelId = ''; cleared.push('channel_config.voice.channelId'); }
      result.channel_config = normalizeChannelConfig(cfg);
    }
  }
  if (guildRoleSet && result.auto_role_id && !guildRoleSet.has(String(result.auto_role_id))) { result.auto_role_id = null; cleared.push('auto_role_id'); }
  if (libraryRoleSet && Array.isArray(result.roles)) {
    result.roles.forEach((role, idx) => {
      if (role && role.guild_role_id && !libraryRoleSet.has(String(role.guild_role_id))) {
        result.roles[idx] = { ...role, guild_role_id: null };
        cleared.push(`roles[${idx}].guild_role_id`);
      }
    });
  }
  if (cleared.length > 0) warnings.push(WARNING_MISSING_IDS);
  return { values: result, applied, warnings, cleared };
}
export const applyTemplatePreset = applyTemplate;

function typeClearList(oldType, newType, clearedFields) {
  if (Array.isArray(clearedFields) && clearedFields.length > 0) {
    const names = clearedFields
      .filter(k => k !== 'judges')
      .map(k => ({
        reward: 'reward', winner_count: 'winner count', tournament_format: 'tournament format',
        team_mode: 'team mode', max_lives: 'bracket lives', placement_mode: 'placement matches'
      }[k] || k));
    const uniq = [...new Set(names)];
    if (uniq.length === 1) return `the ${uniq[0]}`;
    if (uniq.length > 1) return `the ${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
  }
  if (oldType === 'giveaway') return newType === 'standard' ? 'the prize and winner count' : 'the giveaway winner count';
  if (oldType === 'tournament') return newType === 'standard'
    ? 'the championship reward, tournament format, team mode, bracket lives and placement matches'
    : 'the tournament format, team mode, bracket lives and placement matches';
  return 'the existing type-specific fields';
}

export function confirmCopy(trigger, ctx = {}) {
  const c = ctx || {};
  switch (trigger) {
    case 'changeType':
    case 'typeChange': {
      const oldType = normalizeEventType(c.oldType ?? c.from ?? 'standard');
      const newType = normalizeEventType(c.newType ?? c.to ?? 'standard');
      const oldLabel = TYPE_LABELS[oldType];
      const newLabel = TYPE_LABELS[newType];
      const judges = Math.max(0, toInteger(c.judgeCount ?? c.judges ?? 0, 0));
      const list = c.typeFieldsList || typeClearList(oldType, newType, c.clearedFields);
      return {
        title: `Change event type from ${oldLabel} to ${newLabel}?`,
        body: `This clears ${list} and removes ${judges} tournament judge(s). Nothing is deleted because no registrations, bracket matches or winners exist yet.`,
        confirmLabel: 'Change type',
        danger: true
      };
    }
    case 'applyTemplate': {
      const name = c.name ?? c.templateName ?? '';
      return {
        title: `Apply template "${name}"?`,
        body: 'This replaces type-specific settings, signup rules, roles and custom fields. Title, description, schedule, channel and results stay.',
        confirmLabel: 'Apply template',
        danger: false
      };
    }
    case 'teamModeChange': {
      const target = normalizeTeamMode(c.teamMode ?? c.newMode ?? c.mode ?? c.to);
      if (target === 'fixed') {
        return {
          title: 'Switch 3v3 teams to Fixed?',
          body: 'Existing solo registrants have no team name. They must set the same team name (signup or 3v3 Roles panel); incomplete teams are not fielded.',
          confirmLabel: 'Switch team mode',
          danger: false
        };
      }
      return {
        title: 'Switch 3v3 teams to Random?',
        body: 'Existing team names will be ignored and teams redrawn every round. Healer flags are kept.',
        confirmLabel: 'Switch team mode',
        danger: false
      };
    }
    case 'bracketRulesChange':
    case 'bracketRules':
      return {
        title: 'Change bracket rules?',
        body: 'This applies when matches are generated. Existing registrations are kept.',
        confirmLabel: 'Change rules',
        danger: false
      };
    case 'lowerCapacity': {
      const n = Math.max(0, toInteger(c.approvedCount ?? c.registrants ?? c.count ?? 0, 0));
      return {
        title: 'Lower capacity below current signups?',
        body: `${n} approved registrants stay. New signups will be waitlisted when full (or refused if waitlist is off).`,
        confirmLabel: 'Lower capacity',
        danger: false
      };
    }
    case 'lowerRoleSlots': {
      const n = Math.max(0, toInteger(c.approvedCount ?? c.registrants ?? c.count ?? 0, 0));
      const role = c.roleName ?? c.role ?? '';
      return {
        title: `Lower slots for ${role}?`,
        body: `${n} approved registrants already picked this role and stay. New signups see it as full and join the waitlist.`,
        confirmLabel: 'Lower slots',
        danger: false
      };
    }
    case 'closeSignups':
    case 'closeSignupsNow': {
      const n = Math.max(0, toInteger(c.registrants ?? c.count ?? c.approvedCount ?? 0, 0));
      return {
        title: 'Close signups now?',
        body: `Registration closes immediately. ${n} existing registrants stay; new signups are refused.`,
        confirmLabel: 'Close signups',
        danger: false
      };
    }
    case 'changeChannel': {
      const newChannel = trimStr(c.newChannel ?? c.newChannelName ?? c.channel ?? '');
      const oldChannel = trimStr(c.oldChannel ?? c.oldChannelName ?? c.previousChannel ?? '');
      return {
        title: `Post this event in #${newChannel}?`,
        body: `A new Discord post is created in the new channel. The existing post in #${oldChannel} is not moved or deleted by this editor; remove it in Discord if needed.`,
        confirmLabel: 'Change channel',
        danger: false
      };
    }
    case 'pauseEvent':
      return {
        title: 'Pause event?',
        body: 'Signups stop and Discord buttons are disabled. Registrations and bracket stay.',
        confirmLabel: 'Pause event',
        danger: false
      };
    case 'publishEvent': {
      const channel = trimStr(c.channelName ?? c.channel ?? c.channelId ?? '');
      return {
        title: 'Publish event?',
        body: channel
          ? `Signups open immediately and the event is posted to #${channel}.`
          : 'Signups open immediately. Choose an announcement channel if you want a Discord post.',
        confirmLabel: 'Publish',
        danger: false
      };
    }
    case 'drawWinners': {
      const n = Math.max(1, toInteger(c.winnerCount ?? c.count ?? c.winners ?? 1, 1));
      return {
        title: `Draw ${n} winner(s)?`,
        body: 'Winners are final. This completes the giveaway and it cannot be drawn again.',
        confirmLabel: 'Draw winners',
        danger: true
      };
    }
    case 'removeJudge':
      return {
        title: 'Remove this judge?',
        body: 'They lose access to edit this event and run bracket actions.',
        confirmLabel: 'Remove judge',
        danger: true
      };
    case 'deleteLibraryRole': {
      const name = c.name ?? c.roleName ?? '';
      const n = Math.max(0, toInteger(c.linkCount ?? c.roleCount ?? c.count ?? 0, 0));
      return {
        title: `Delete library role "${name}"?`,
        body: `${n} event role(s) still link to it. They keep their name and icon but lose the library link.`,
        confirmLabel: 'Delete role',
        danger: true
      };
    }
    case 'replacePodium':
      return {
        title: 'Replace podium?',
        body: 'Current 1st/2nd/3rd places will be overwritten. Bracket matches, champion and status do not change.',
        confirmLabel: 'Replace podium',
        danger: false
      };
    case 'cancelEvent': {
      const title = c.title ?? '';
      return {
        title: `Cancel "${title}"?`,
        body: 'Signups stop, the event leaves active lists and Discord buttons are disabled. Registrations, winners and bracket history are kept. This cannot be undone from the editor.',
        confirmLabel: 'Cancel event',
        danger: true
      };
    }
    case 'discardUnsaved':
      return {
        title: 'Discard unsaved changes?',
        body: 'Your edits to this event have not been saved.',
        confirmLabel: 'Discard changes',
        danger: true
      };
    default:
      return null;
  }
}

export function normalizeType(type) { return normalizeEventType(type); }
export const parseDateTime = parseDateMs;
export { normalizeChannelConfig };
export { normalizePodiumForPayload as normalizePodium };

export default {
  FIELDS, STEPS, TEMPLATE_FIELDS, EVENT_TYPES, TYPE_LABELS, PRESET_FIELDS, STEP_IDS,
  defaults, stepHeading, isFieldVisible, computePhase, getEventPhase, lockReason, getFieldLocks,
  validateStep, validateAll, validateEventForm, allowedStatusTransitions, buildPayload,
  buildEventPayload, buildRolesPayload, buildRemindersPayload, buildCustomFieldsPayload,
  buildTemplateLayout, buildTemplateFromValues, applyTemplate, applyTemplatePreset,
  switchType, confirmCopy, parseDateTime, normalizeType,
  normalizeChannelConfig, normalizePodium: normalizePodiumForPayload
};
