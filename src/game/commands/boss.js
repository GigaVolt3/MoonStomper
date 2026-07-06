import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getPlayer } from '../database/db.js';
import { isActionLocked, acquireActionLock, releaseActionLock } from '../gameStateLock.js';

export const data = new SlashCommandBuilder()
  .setName('boss')
  .setDescription('Challenge the seasonal Global World Boss.');

// Simple in-memory shared World Boss state
const WORLD_BOSS = {
  name: 'Coffin Keeper Lord',
  level: 50,
  hp: 2500,
  maxHp: 2500,
  atk: 90,
  def: 30
};

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  if (isActionLocked(userId)) {
    return interaction.reply({
      content: '❌ **Action Locked**: You are busy with another action.',
      ephemeral: true
    });
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('game_boss_challenge')
      .setLabel('Challenge Boss')
      .setStyle(ButtonStyle.Danger)
  );

  return interaction.reply({
    embeds: [{
      color: 0xc0392b,
      title: `👺 WORLD BOSS: ${WORLD_BOSS.name}`,
      description: `A colossal demon has spawned in the outskirts of Kaifeng! Gather your weapons and strike it down.\n\n` +
                  `• **Level**: ${WORLD_BOSS.level}\n` +
                  `• **Current Health**: ${WORLD_BOSS.hp}/${WORLD_BOSS.maxHp} HP\n` +
                  `• **Base Attack**: ${WORLD_BOSS.atk} | **Defense**: ${WORLD_BOSS.def}`,
      timestamp: new Date().toISOString()
    }],
    components: [row]
  });
}

export async function handleBossButton(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);
  if (!player) return;

  if (isActionLocked(userId)) {
    return interaction.reply({
      content: '❌ **Action Locked**: You are busy with another action.',
      ephemeral: true
    });
  }

  acquireActionLock(userId);
  try {
    await interaction.deferReply({ ephemeral: true });
    const { renderCombatPrep } = await import('../combat/combat.js');
    await renderCombatPrep(interaction, userId, 'bss', WORLD_BOSS.name);
  } catch (err) {
    throw err;
  } finally {
    releaseActionLock(userId);
  }
}

