import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  updateNameplate,
  getProfile,
  saveProfile,
  hasProfile,
  getGuildConfig,
  markDmSent,
  clearVacationStatus,
  updateOriginalProfileMessage,
} = vi.hoisted(() => ({
  updateNameplate: vi.fn(),
  getProfile: vi.fn(() => ({ game_username: 'OldName' })),
  saveProfile: vi.fn(),
  hasProfile: vi.fn(() => true),
  getGuildConfig: vi.fn(() => ({})),
  markDmSent: vi.fn(),
  clearVacationStatus: vi.fn(),
  updateOriginalProfileMessage: vi.fn(async () => {}),
}));

vi.mock('../services/profileService.js', () => ({ updateNameplate }));
vi.mock('../database/db.js', () => ({
  getProfile,
  saveProfile,
  hasProfile,
  getGuildConfig,
  markDmSent,
  clearVacationStatus,
}));
vi.mock('./selects.js', () => ({ updateOriginalProfileMessage }));
vi.mock('../utils/constants.js', () => ({
  getBotOwnerId: () => 'owner-1',
  isBotOwner: (id) => id === 'owner-1',
}));

const { handleButton } = await import('./buttons.js');

function makeButtonInteraction(customId, userId = 'user-1', extra = {}) {
  return {
    customId,
    user: { id: userId, username: 'tester' },
    guild: null,
    member: null,
    client: { guilds: { cache: new Map() } },
    deferred: false,
    replied: false,
    reply: vi.fn(async () => {}),
    deferReply: vi.fn(async function () { this.deferred = true; }),
    editReply: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    deferUpdate: vi.fn(async function () { this.deferred = true; }),
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buttons.js audit fixes', () => {
  it('returns early for owner_db_confirm without replying', async () => {
    const interaction = makeButtonInteraction('owner_db_confirm', 'owner-1');
    await handleButton(interaction);
    expect(interaction.reply).not.toHaveBeenCalled();
    expect(interaction.update).not.toHaveBeenCalled();
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.deferUpdate).not.toHaveBeenCalled();
  });

  it('returns early for owner_db_cancel without replying', async () => {
    const interaction = makeButtonInteraction('owner_db_cancel', 'owner-1');
    await handleButton(interaction);
    expect(interaction.reply).not.toHaveBeenCalled();
    expect(interaction.update).not.toHaveBeenCalled();
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.deferUpdate).not.toHaveBeenCalled();
  });

  it('reports failure when updateNameplate fails on Use Discord Display Name', async () => {
    updateNameplate.mockResolvedValueOnce({
      success: false,
      error: 'That in-game name is already registered by another player.',
    });
    const interaction = makeButtonInteraction('btn_game_username_discord_user-1', 'user-1', {
      guild: { id: 'g1' },
      member: { displayName: 'TakenName' },
    });

    await handleButton(interaction);

    expect(interaction.deferReply).toHaveBeenCalledTimes(1);
    expect(updateNameplate).toHaveBeenCalledWith('user-1', 'tester', { game_username: 'TakenName' });
    expect(interaction.editReply).toHaveBeenCalledWith({
      content: 'That in-game name is already registered by another player.',
    });
    expect(updateOriginalProfileMessage).not.toHaveBeenCalled();
  });

  it('reports success when updateNameplate succeeds on Use Discord Display Name', async () => {
    updateNameplate.mockResolvedValueOnce({ success: true });
    const interaction = makeButtonInteraction('btn_game_username_discord_user-1', 'user-1', {
      guild: { id: 'g1' },
      member: { displayName: 'HeroName' },
    });

    await handleButton(interaction);

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'In-game name set to `HeroName`.' }),
    );
    expect(updateOriginalProfileMessage).toHaveBeenCalledTimes(1);
  });
});
