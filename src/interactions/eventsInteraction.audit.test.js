import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  updateNameplate,
  getEvent,
  getParticipants,
  registerParticipantTx,
  syncEventDiscordEmbed,
  updateOriginalProfileMessage,
  getProfile,
} = vi.hoisted(() => ({
  updateNameplate: vi.fn(async () => ({ success: true })),
  getEvent: vi.fn(() => ({ id: '550e8400-e29b-41d4-a716-446655440000', guild_id: 'g1', title: 'Boss Raid', status: 'published' })),
  getParticipants: vi.fn(() => []),
  registerParticipantTx: vi.fn((eventId, userId, payload) => ({
    ok: true,
    event: { id: eventId, guild_id: 'g1', title: 'Boss Raid' },
    status: payload.status || 'accepted',
    approval_status: 'approved',
    promoted: null,
    existing: null,
  })),
  syncEventDiscordEmbed: vi.fn(async () => {}),
  updateOriginalProfileMessage: vi.fn(async () => {}),
  getProfile: vi.fn(() => ({})),
}));

vi.mock('../services/profileService.js', () => ({ updateNameplate }));
vi.mock('../database/eventsDb.js', () => ({
  getEvent,
  updateEvent: vi.fn(),
  upsertParticipant: vi.fn(),
  getParticipants,
  getCustomFields: vi.fn(() => []),
  saveFormResponse: vi.fn(),
  getFormResponsesForUser: vi.fn(() => []),
  registerParticipantTx,
  addTournamentJudge: vi.fn(),
  isTournamentJudge: vi.fn(() => false),
  getTournamentMatches: vi.fn(() => []),
  logEventAction: vi.fn(),
}));
vi.mock('../database/eventRolesDb.js', () => ({
  saveEventRolesBatch: vi.fn(),
  getEventRoles: vi.fn(() => []),
}));
vi.mock('../database/db.js', () => ({ getProfile }));
vi.mock('../services/eventSyncService.js', () => ({
  buildEventEmbed: vi.fn(),
  buildEventComponents: vi.fn(),
  syncEventDiscordEmbed,
  handleAutoRoleAssignment: vi.fn(),
  handleAutoChannelCreation: vi.fn(),
  generateInitialTournamentMatches: vi.fn(),
  setAndAdvanceMatchWinner: vi.fn(),
  drawGiveawayWinners: vi.fn(),
}));
vi.mock('./selects.js', () => ({ updateOriginalProfileMessage }));
vi.mock('../utils/constants.js', () => ({
  isBotOwner: () => false,
}));

const { showIgnModalForEvent, handleEventIgnModal } = await import('./eventsInteraction.js');

const EVENT_ID = '550e8400-e29b-41d4-a716-446655440000';

function makeModalSubmit(customId, ign = 'BladeRunner') {
  return {
    customId,
    user: { id: 'u1', username: 'player1', displayName: 'Player 1' },
    guildId: 'g1',
    guild: { id: 'g1' },
    client: {},
    deferred: false,
    replied: false,
    fields: {
      getTextInputValue: vi.fn(() => ign),
    },
    reply: vi.fn(async () => {}),
    deferReply: vi.fn(async function () { this.deferred = true; }),
    editReply: vi.fn(async () => {}),
    followUp: vi.fn(async () => {}),
  };
}

function makeModalTrigger() {
  let shownModal = null;
  return {
    showModal: vi.fn(async (modal) => { shownModal = modal; }),
    getCustomId: () => shownModal?.data?.custom_id ?? shownModal?.customId,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('eventsInteraction.js IGN modal fixes', () => {
  it('stops and reports the error when updateNameplate fails', async () => {
    updateNameplate.mockResolvedValueOnce({
      success: false,
      error: 'In-Game Username cannot exceed 30 characters.',
    });
    const interaction = makeModalSubmit(`event_ign_modal_${EVENT_ID}_accepted_none`, 'X'.repeat(35));

    await handleEventIgnModal(interaction);

    expect(interaction.editReply).toHaveBeenCalledWith({
      content: 'In-Game Username cannot exceed 30 characters.',
    });
    expect(updateOriginalProfileMessage).not.toHaveBeenCalled();
    expect(registerParticipantTx).not.toHaveBeenCalled();
    expect(syncEventDiscordEmbed).not.toHaveBeenCalled();
  });

  it('round-trips roles containing underscores through showIgnModalForEvent and handleEventIgnModal', async () => {
    const trigger = makeModalTrigger();
    await showIgnModalForEvent(trigger, EVENT_ID, 'accepted', 'Main_Tank_Lead');

    const customId = trigger.getCustomId();
    expect(customId.length).toBeLessThanOrEqual(100);

    const submit = makeModalSubmit(customId);
    await handleEventIgnModal(submit);

    expect(registerParticipantTx).toHaveBeenCalledWith(
      EVENT_ID,
      'u1',
      expect.objectContaining({ status: 'accepted', role_selected: 'Main_Tank_Lead' }),
    );
  });

  it('handles very long role names without exceeding Discord 100-char customId limit', async () => {
    const longRole = 'Heavy_Shield_Frontline_Commander_Division_Alpha_Squad_One_Backup_Captain';
    const trigger = makeModalTrigger();
    await showIgnModalForEvent(trigger, EVENT_ID, 'accepted', longRole);

    const customId = trigger.getCustomId();
    expect(customId.length).toBeLessThanOrEqual(100);

    const submit = makeModalSubmit(customId);
    await handleEventIgnModal(submit);

    expect(registerParticipantTx).toHaveBeenCalledWith(
      EVENT_ID,
      'u1',
      expect.objectContaining({ status: 'accepted', role_selected: longRole }),
    );

    const replay = makeModalSubmit(customId);
    await handleEventIgnModal(replay);
    expect(replay.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'This form expired. Try signing up again.' }),
    );
  });

  it('still parses legacy customId formats including unencoded underscores in roles', async () => {
    const legacyUnderscore = makeModalSubmit(`event_ign_modal_${EVENT_ID}_accepted_Main_Tank`);
    await handleEventIgnModal(legacyUnderscore);
    expect(registerParticipantTx).toHaveBeenCalledWith(
      EVENT_ID,
      'u1',
      expect.objectContaining({ status: 'accepted', role_selected: 'Main_Tank' }),
    );

    vi.clearAllMocks();
    const legacyEncoded = makeModalSubmit(`event_ign_modal_${EVENT_ID}_accepted_Ranged%20DPS`);
    await handleEventIgnModal(legacyEncoded);
    expect(registerParticipantTx).toHaveBeenCalledWith(
      EVENT_ID,
      'u1',
      expect.objectContaining({ status: 'accepted', role_selected: 'Ranged DPS' }),
    );

    vi.clearAllMocks();
    const legacyCheckin = makeModalSubmit(`event_ign_modal_${EVENT_ID}_checkin_none`);
    await handleEventIgnModal(legacyCheckin);
    expect(registerParticipantTx).toHaveBeenCalledWith(
      EVENT_ID,
      'u1',
      expect.objectContaining({ status: 'accepted', check_in_time: expect.any(Number) }),
    );
  });

  it('does not throw on malformed percent encoding in role customId', async () => {
    const bad = makeModalSubmit(`event_ign_modal_${EVENT_ID}_accepted_%E0%A4%A`);
    await expect(handleEventIgnModal(bad)).resolves.toBeUndefined();
    expect(registerParticipantTx).toHaveBeenCalledWith(
      EVENT_ID,
      'u1',
      expect.objectContaining({ status: 'accepted', role_selected: '%E0%A4%A' }),
    );
  });
});
