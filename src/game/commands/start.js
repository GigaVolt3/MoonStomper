import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits  } = _discordPkg;
import { getPlayer, createPlayer, createItem, updatePlayer } from '../database/db.js';
import { getWeaponIcon } from '../assets/art.js';

export const data = new SlashCommandBuilder()
  .setName('start')
  .setDescription('Begin your Wuxia cultivation journey!')
  .addStringOption(option =>
    option.setName('weapon')
      .setDescription('Select your starting martial weapon archetype')
      .setRequired(true)
      .addChoices(
        { name: 'Sword (Balanced DPS)', value: 'Sword' },
        { name: 'Spear (Heavy Breaking)', value: 'Spear' },
        { name: 'Fan (Healing & Sustain)', value: 'Fan' },
        { name: 'Umbrella (Control & Evasion)', value: 'Umbrella' },
        { name: 'Twin Blades (Fast Critical)', value: 'Twin Blades' },
        { name: 'Rope Dart (Combo Attacks)', value: 'Rope Dart' }
      )
  );

export async function execute(interaction) {
  const userId = interaction.user.id;
  const username = interaction.user.username;
  const selectedWeapon = interaction.options.getString('weapon');

  const guild = interaction.guild;
  if (!guild) {
    return interaction.reply({
      content: '❌ **Server Only**: This command can only be used inside a Discord server.',
      ephemeral: true
    });
  }

  // Find or create the Forum Channel named "game"
  let forumChannel = guild.channels.cache.find(
    c => c.name.toLowerCase() === 'game' && c.type === ChannelType.GuildForum
  );

  if (!forumChannel) {
    try {
      forumChannel = await guild.channels.create({
        name: 'game',
        type: ChannelType.GuildForum,
        permissionOverwrites: [
          {
            id: guild.roles.everyone.id,
            deny: [
              PermissionFlagsBits.CreatePublicThreads,
              PermissionFlagsBits.CreatePrivateThreads,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.SendMessagesInThreads
            ],
            allow: [
              PermissionFlagsBits.ViewChannel
            ]
          },
          {
            id: guild.members.me.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.CreatePublicThreads,
              PermissionFlagsBits.SendMessagesInThreads,
              PermissionFlagsBits.ManageChannels
            ]
          }
        ]
      });
    } catch (err) {
      console.error('❌ Failed to create game forum channel:', err);
      const isCommunityError = err.code === 50024 || err.message?.toLowerCase().includes('community') || err.message?.toLowerCase().includes('type');
      return interaction.reply({
        content: isCommunityError
          ? '⚠️ **Community Feature Required**: Forum channels can only exist in Discord servers with **Community enabled** (Server Settings > Enable Community). Please enable Community first and try again!'
          : '⚠️ **Missing Permissions**: The bot needs permission to manage channels to set up the `#game` forum channel. Please contact a server administrator.',
        ephemeral: true
      });
    }
  } else {
    // Ensure permission overwrites deny typing/posting to @everyone on the existing channel
    try {
      await forumChannel.permissionOverwrites.edit(guild.roles.everyone.id, {
        [PermissionFlagsBits.CreatePublicThreads]: false,
        [PermissionFlagsBits.CreatePrivateThreads]: false,
        [PermissionFlagsBits.SendMessages]: false,
        [PermissionFlagsBits.SendMessagesInThreads]: false,
        [PermissionFlagsBits.ViewChannel]: true
      });
      await forumChannel.permissionOverwrites.edit(guild.members.me.id, {
        [PermissionFlagsBits.ViewChannel]: true,
        [PermissionFlagsBits.SendMessages]: true,
        [PermissionFlagsBits.CreatePublicThreads]: true,
        [PermissionFlagsBits.SendMessagesInThreads]: true,
        [PermissionFlagsBits.ManageChannels]: true
      });
    } catch (err) {
      console.warn('⚠️ Warning: Failed to update permission overwrites on existing forum channel:', err.message);
    }
  }

  let player = getPlayer(userId);
  let thread = null;

  // 1. Look up existing thread in DB
  if (player && player.game_thread_id) {
    thread = await guild.channels.fetch(player.game_thread_id).catch(() => null);
  }

  // 2. Fallback: Search the forum channel for a thread named after the user
  if (!thread) {
    try {
      const activeThreads = await forumChannel.threads.fetchActive();
      thread = activeThreads.threads.find(t => t.name === username);
      if (!thread) {
        const archivedThreads = await forumChannel.threads.fetchArchived().catch(() => ({ threads: new Map() }));
        thread = archivedThreads.threads.find(t => t.name === username);
      }
    } catch (err) {
      console.warn('⚠️ Warning checking threads:', err.message);
    }
  }

  // If forum post already exists, direct user to it
  if (thread) {
    if (thread.archived) {
      await thread.setArchived(false).catch(() => null);
    }
    if (player && player.game_thread_id !== thread.id) {
      updatePlayer(userId, { game_thread_id: thread.id });
    }
    return interaction.reply({
      content: `⚠️ **Active Game Found**: You already have an active game forum post! Go to <#${thread.id}> to continue your journey.`,
      ephemeral: true
    });
  }

  // If forum post does not exist, but player exists, recreate forum post and link them
  if (player) {
    try {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('game_state_to_town')
          .setLabel('🏡 Enter Kaifeng Town Square')
          .setStyle(ButtonStyle.Success)
      );

      thread = await forumChannel.threads.create({
        name: username,
        autoArchiveDuration: 1440,
        message: {
          content: `Welcome back to your Wuxia cultivation journey, **${username}**!\n\nYour game forum post was recreated. Click the button below to resume.`,
          components: [row]
        },
        reason: 'Recreating game forum post for existing player'
      });

      updatePlayer(userId, { game_thread_id: thread.id });

      return interaction.reply({
        content: `🌅 **Game Recreated**: Your game forum post has been recreated! Go to <#${thread.id}> to continue your journey.`,
        ephemeral: true
      });
    } catch (err) {
      console.error('❌ Failed to create game forum post:', err);
      return interaction.reply({
        content: '⚠️ Failed to create your game forum post in the `#game` forum channel. Check bot permissions.',
        ephemeral: true
      });
    }
  }

  // Create character profile
  player = createPlayer(userId, username);

  // Generate starting weapon
  const weaponId = 'weap_' + Math.random().toString(36).substring(2, 9);
  const startWeapon = {
    id: weaponId,
    item_type: 'weapon',
    name: `[Common] Initiate's ${selectedWeapon}`,
    rarity: 'Common',
    slot: 'primary',
    weapon_type: selectedWeapon,
    stat_atk_min: 5,
    stat_atk_max: 12,
    stat_def: 0,
    stat_hp: 0,
    tuning_slots: 1,
    quantity: 1,
    description: `A standard initiate's weapon made of plain iron. Fits your chosen path of the ${selectedWeapon}.`
  };

  createItem(userId, startWeapon);
  updatePlayer(userId, { primary_weapon_id: weaponId });

  const icon = getWeaponIcon(selectedWeapon);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('game_state_to_town')
      .setLabel('🏡 Enter Kaifeng Town Square')
      .setStyle(ButtonStyle.Success)
  );

  // Create forum post and post starting message
  try {
    thread = await forumChannel.threads.create({
      name: username,
      autoArchiveDuration: 1440,
      message: {
        embeds: [{
          color: 0x3498db,
          title: '🌅 Cultivation Journey Begins',
          description: `Welcome to the Jianghu, **${username}**!\n\nYou have embarked on your path as an initiate. Power resides in your hands, guided by the path of the **${selectedWeapon}**.`,
          fields: [
            { name: '👤 Character Name', value: username, inline: true },
            { name: '🥋 Realm', value: 'Beginner (Level 1)', inline: true },
            { name: `${icon} Equipped Weapon`, value: startWeapon.name, inline: false },
            { name: '🛡️ Stats', value: '• Body: 10\n• Power: 10\n• Defense: 10\n• Agility: 10\n• Momentum: 10', inline: true },
            { name: '🎒 Next Steps', value: 'Click the button below to enter Kaifeng Town Square and access wilderness exploration, shopping, solo campaigns, and co-op raids!', inline: false }
          ],
          timestamp: new Date().toISOString()
        }],
        components: [row]
      },
      reason: 'Creating Wuxia game forum post for new player'
    });

    updatePlayer(userId, { game_thread_id: thread.id });

    return interaction.reply({
      content: `🌅 **Journey Started!** Your Wuxia cultivation journey has begun. Go to <#${thread.id}> to start your adventure!`,
      ephemeral: true
    });
  } catch (err) {
    console.error('❌ Failed to create game forum post:', err);
    return interaction.reply({
      content: '⚠️ Failed to create your game forum post in the `#game` forum channel. Check bot permissions.',
      ephemeral: true
    });
  }
}
