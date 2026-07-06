import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, getPlayerItems } from '../database/db.js';
import { calculatePlayerStats, runCombat } from '../combat/combat.js';
import { isActionLocked, acquireActionLock, releaseActionLock } from '../gameStateLock.js';

export const data = new SlashCommandBuilder()
  .setName('arena')
  .setDescription('Spar/duel another guild member in a friendly PVP contest.')
  .addUserOption(option =>
    option.setName('target')
      .setDescription('The member you want to duel')
      .setRequired(true)
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const targetUser = interaction.options.getUser('target');

  if (targetUser.id === userId) {
    return interaction.reply({ content: '❌ You cannot duel yourself!', ephemeral: true });
  }

  if (isActionLocked(userId)) {
    return interaction.reply({ content: '❌ **Action Locked**: You are busy with another action.', ephemeral: true });
  }
  if (isActionLocked(targetUser.id)) {
    return interaction.reply({ content: `❌ **Action Locked**: **${targetUser.username}** is busy with another action.`, ephemeral: true });
  }

  const p1 = getPlayer(userId);
  const p2 = getPlayer(targetUser.id);

  if (!p1) {
    return interaction.reply({ content: '❌ You must start your cultivation journey first using `/start`.', ephemeral: true });
  }
  if (!p2) {
    return interaction.reply({ content: `❌ **${targetUser.username}** has not started their cultivation journey yet!`, ephemeral: true });
  }

  acquireActionLock(userId);
  acquireActionLock(targetUser.id);

  try {
    await interaction.deferReply();

    const p1Items = getPlayerItems(userId);
    const p2Items = getPlayerItems(targetUser.id);

    const stats1 = calculatePlayerStats(p1, p1Items);
    const stats2 = calculatePlayerStats(p2, p2Items);

    const p2Enemy = {
      name: `${p2.username} (Lv. ${p2.level})`,
      maxHp: Math.max(1, stats2.maxHp || 1),
      hp: Math.max(1, stats2.maxHp || 1),
      atk: Math.max(1, (stats2.minAtk + stats2.maxAtk) / 2 || 1),
      def: Math.max(1, stats2.defMit || 1),
      agility: Math.max(1, p2.agility || 1),
      momentum: Math.max(1, p2.momentum || 1)
    };

    const primaryWeapon = p1Items.find(i => i.id === p1.primary_weapon_id);
    const secondaryWeapon = p1Items.find(i => i.id === p1.secondary_weapon_id);

    const battle = runCombat(stats1, p1, p2Enemy, primaryWeapon, secondaryWeapon);

    const formattedLogs = battle.log.map(line => {
      if (line.startsWith('+')) return `+ ${line.substring(2)}`;
      if (line.startsWith('-')) return `- ${line.substring(2)}`;
      return `  ${line.substring(2)}`;
    }).join('\n');

    return interaction.editReply({
      embeds: [{
        color: 0x9b59b6,
        title: `🥊 Spar Arena: ${p1.username} vs ${p2.username}`,
        description: `\`\`\`diff\n============================================================\n${formattedLogs}\n============================================================\n\`\`\``,
        timestamp: new Date().toISOString()
      }]
    });
  } finally {
    releaseActionLock(userId);
    releaseActionLock(targetUser.id);
  }
}
