import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getPlayer, getPlayerStory } from '../database/db.js';
import {
  activeRaids,
  createRaidLobby,
  joinRaidLobby,
  leaveRaidLobby,
  executeRaidTurn,
  claimRaidRewards,
  BOSS_ENCOUNTERS
} from '../raid/raidEngine.js';
import { renderRaidMessage } from '../raid/raidVisuals.js';
import { isActionLocked, acquireActionLock, releaseActionLock } from '../gameStateLock.js';

// Define Boss progression locks based on campaign story completion
export function isBossUnlocked(userId, bossId) {
  const story = getPlayerStory(userId);
  if (!story) return false;
  
  if (bossId === 'dalang') {
    // Requires completing Chapter 1 (meaning chapter is 2+)
    return story.chapter >= 2;
  }
  if (bossId === 'swordsman' || bossId === 'general') {
    // Requires completing Chapter 2 (meaning chapter is 3+)
    return story.chapter >= 3;
  }
  return false;
}

export const data = new SlashCommandBuilder()
  .setName('raid')
  .setDescription('Launch a multiplayer Co-op Boss Raid from Where Winds Meet')
  .addStringOption(opt =>
    opt.setName('boss')
      .setDescription('Select the Raid Boss to challenge')
      .setRequired(true)
      .addChoices(
        { name: 'Dalang (The Demon Steed) - Campaign Ch.1 Completed', value: 'dalang' },
        { name: 'The Wandering Swordsman - Campaign Ch.2 Completed', value: 'swordsman' },
        { name: 'The Corrupted General - Campaign Ch.2 Completed', value: 'general' }
      )
  )
  .addIntegerOption(opt =>
    opt.setName('team_size')
      .setDescription('Max party size')
      .setRequired(true)
      .addChoices(
        { name: '5-Player Raid', value: 5 },
        { name: '10-Player Raid', value: 10 }
      )
  )
  .addIntegerOption(opt =>
    opt.setName('multiplier')
      .setDescription('Loot/Energy multiplier (1x, 2x, or 3x)')
      .addChoices(
        { name: '1x Loot (60 Energy)', value: 1 },
        { name: '2x Loot (120 Energy)', value: 2 },
        { name: '3x Loot (180 Energy)', value: 3 }
      )
  )
  .addUserOption(opt =>
    opt.setName('invite_user')
      .setDescription('Tag a specific member to invite exclusively')
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const username = interaction.user.username;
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

  // Check if player is already in an active raid lobby or fight
  const existingRaid = Array.from(activeRaids.values()).find(r =>
    r.participants.some(p => p.userId === userId)
  );

  if (existingRaid) {
    return interaction.reply({
      content: `❌ You are already in an active raid lobby or battle (ID: ${existingRaid.id})! Complete or leave it first.`,
      ephemeral: true
    });
  }

  const bossId = interaction.options.getString('boss');
  const teamSize = interaction.options.getInteger('team_size');
  const multiplier = interaction.options.getInteger('multiplier') || 1;
  const inviteUser = interaction.options.getUser('invite_user');
  const invitedUserIds = inviteUser ? [inviteUser.id] : [];

  // Co-op Bypass Check: At least one participant (host or invitee) must have unlocked the boss
  const hostUnlocked = isBossUnlocked(userId, bossId);
  const inviteUnlocked = inviteUser ? isBossUnlocked(inviteUser.id, bossId) : false;

  if (!hostUnlocked && !inviteUnlocked) {
    return interaction.reply({
      content: "🔒 **Campaign Progression Gate**: Neither you nor the invited user has beaten this boss in the Solo Story Campaign. Play `/story` to unlock!",
      ephemeral: true
    });
  }

  if (!acquireActionLock(userId)) {
    return interaction.reply({ content: '⏳ You are already in an action. Please wait...', ephemeral: true });
  }
  try {
    // Create Lobby
    const raid = createRaidLobby(userId, username, bossId, teamSize, multiplier, invitedUserIds);
    const payload = renderRaidMessage(raid);

    // If targeted invite, add mention text to ping the invited player in channel
    if (inviteUser) {
      payload.content = `📢 **Co-Op Raid Invite**: <@${inviteUser.id}> has been recruited by <@${userId}> to challenge **${BOSS_ENCOUNTERS[bossId].name}**!`;
    }

    return interaction.reply(payload);
  } finally {
    releaseActionLock(userId);
  }
}

/**
 * Handles all game button clicks prefixed with `game_raid_`.
 */
export async function handleRaidInteraction(interaction) {
  const customId = interaction.customId;
  const userId = interaction.user.id;

  const parts = customId.split('_');
  const action = parts[2]; // 'join', 'leave', 'start', 'cancel', 'strike', 'shield', 'evade', 'parry', 'claim'
  const raidId = parts[3];

  const raid = activeRaids.get(raidId);
  if (!raid) {
    return interaction.reply({
      content: '❌ This raid lobby or combat session has expired or no longer exists.',
      ephemeral: true
    });
  }

  switch (action) {
    case 'join': {
      if (isActionLocked(userId)) {
        return interaction.reply({
          content: '❌ **Action Locked**: You are busy with another action.',
          ephemeral: true
        });
      }
      const res = joinRaidLobby(raidId, userId, interaction.user.username);
      if (!res.success) {
        return interaction.reply({ content: `❌ ${res.msg}`, ephemeral: true });
      }
      acquireActionLock(userId);
      await interaction.update(renderRaidMessage(raid));
      break;
    }

    case 'leave': {
      const participants = [...raid.participants];
      const res = leaveRaidLobby(raidId, userId);
      if (!res.success) {
        // If the raid is Victory or Defeat, and they clicked Leave Raid
        if (raid.state === 'victory' || raid.state === 'defeat') {
          if (userId === raid.hostId) {
            activeRaids.delete(raidId);
            for (const p of participants) {
              releaseActionLock(p.userId);
            }
            await interaction.update({ content: '🏁 **Raid instance closed.**', embeds: [], components: [] });
          } else {
            // Remove from participant listing
            const index = raid.participants.findIndex(p => p.userId === userId);
            if (index !== -1) {
              raid.participants.splice(index, 1);
            }
            releaseActionLock(userId);
            await interaction.update(renderRaidMessage(raid));
          }
          return;
        }
        return interaction.reply({ content: '❌ Failed to leave lobby.', ephemeral: true });
      }

      if (res.dissolved) {
        for (const p of participants) {
          releaseActionLock(p.userId);
        }
        await interaction.update({ content: '❌ **Raid lobby dissolved (host left or party empty).**', embeds: [], components: [] });
      } else {
        releaseActionLock(userId);
        await interaction.update(renderRaidMessage(raid));
      }
      break;
    }

    case 'start': {
      if (raid.hostId !== userId) {
        return interaction.reply({ content: '❌ Only the host can launch the fight!', ephemeral: true });
      }
      raid.state = 'combat';
      raid.logQueue.push(`🚀 Combat initialized! Boss level is scaled to: Lv. ${raid.bossLevel}`);
      await interaction.update(renderRaidMessage(raid));
      break;
    }

    case 'cancel': {
      if (raid.hostId !== userId) {
        return interaction.reply({ content: '❌ Only the host can dissolve the lobby!', ephemeral: true });
      }
      const participants = [...raid.participants];
      activeRaids.delete(raidId);
      for (const p of participants) {
        releaseActionLock(p.userId);
      }
      await interaction.update({ content: '❌ **Raid lobby dissolved by host.**', embeds: [], components: [] });
      break;
    }

    case 'strike':
    case 'shield':
    case 'evade':
    case 'parry': {
      // Combat moves
      const p = raid.participants.find(x => x.userId === userId);
      if (!p) {
        return interaction.reply({ content: '❌ You are not a participant in this active raid.', ephemeral: true });
      }
      if (p.status === 'ko') {
        return interaction.reply({ content: '💀 You are knocked out and cannot act!', ephemeral: true });
      }

      const updatedRaid = executeRaidTurn(raidId, userId, action);
      if (!updatedRaid) {
        return interaction.reply({ content: '❌ Failed to resolve combat turn.', ephemeral: true });
      }

      await interaction.update(renderRaidMessage(updatedRaid));
      break;
    }

    case 'claim': {
      const res = claimRaidRewards(raidId, userId);
      if (!res.success) {
        return interaction.reply({ content: `❌ ${res.msg}`, ephemeral: true });
      }

      releaseActionLock(userId);

      // Notify the player of their specific item roll ephemerally
      const lootNames = res.lootItems.map(item => `[${item.rarity}] ${item.name}`).join('\n• ');
      await interaction.reply({
        content: `🎁 **Raid Rewards Claimed!**\n` +
                 `• **Loot Drops**:\n• ${lootNames}\n` +
                 `• **Gold**: +${res.goldReward} Coins\n` +
                 `• **XP**: +${res.xpReward} Experience Points`,
        ephemeral: true
      });

      // Update the victory screen ledger on the single message embed
      await interaction.message.edit(renderRaidMessage(raid));
      break;
    }

    default:
      await interaction.reply({ content: '⚠️ Unknown interaction action.', ephemeral: true });
  }
}

