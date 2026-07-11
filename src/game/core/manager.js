import { getGuildConfig } from '../../database/db.js';

// Check if game is enabled for a specific guild
export function isGameEnabled(guildId) {
  if (!guildId) return true; // Direct messages or undefined guild default to enabled
  const config = getGuildConfig(guildId);
  // Default to enabled (true) unless explicitly set to false
  return config && config.game_enabled !== false;
}

/**
 * Verifies if the interaction/command is allowed inside the current channel/thread.
 * Prevents players from running commands or clicking buttons in another member's thread.
 */
async function isInteractionAllowed(interaction) {
  const guild = interaction.guild;
  if (!guild) return true; // DMs are always allowed

  const channel = interaction.channel;
  if (!channel || !channel.isThread()) return true;

  const { ChannelType } = await import('discord.js');
  const parentChannel = channel.parent || await guild.channels.fetch(channel.parentId).catch(() => null);

  if (parentChannel && parentChannel.name.toLowerCase() === 'game' && parentChannel.type === ChannelType.GuildForum) {
    const { getPlayerByThreadId } = await import('../database/db.js');
    const threadOwner = getPlayerByThreadId(channel.id);
    const userId = interaction.user.id;
    const username = interaction.user.username;

    if (threadOwner) {
      if (threadOwner.user_id !== userId) {
        return false;
      }
    } else {
      // Fallback: If thread is unmapped, check if thread name matches user username
      if (channel.name.toLowerCase() !== username.toLowerCase()) {
        return false;
      }
    }
  }
  return true;
}

// Router for game commands
export async function routeGameCommand(interaction) {
  const { commandName } = interaction;
  
  if (!isGameEnabled(interaction.guildId)) {
    return interaction.reply({
      embeds: [{
        color: 0xe74c3c,
        title: '⏸️ RPG Engine Offline',
        description: 'The Where Winds Meet RPG game module has been temporarily disabled by the administrator to save server/PC resources. Please check back later!',
        timestamp: new Date().toISOString()
      }],
      ephemeral: true
    });
  }

  // Check if inside correct channel or thread
  const channel = interaction.channel;
  const guild = interaction.guild;

  if (!await isInteractionAllowed(interaction)) {
    return interaction.reply({
      content: '⚠️ **Not Your Game**: You cannot run game commands inside another player\'s thread.',
      ephemeral: true
    });
  }

  if (guild) {
    const { ChannelType } = await import('discord.js');
    const gameForumChannel = guild.channels.cache.find(
      c => c.name.toLowerCase() === 'game' && c.type === ChannelType.GuildForum
    );

    const isGameChannel = channel?.id === gameForumChannel?.id;
    let isGameThread = false;
    let threadOwner = null;

    if (channel && channel.isThread()) {
      const parentChannel = channel.parent || await guild.channels.fetch(channel.parentId).catch(() => null);
      if (parentChannel && parentChannel.id === gameForumChannel?.id) {
        isGameThread = true;
        const { getPlayerByThreadId } = await import('../database/db.js');
        threadOwner = getPlayerByThreadId(channel.id);
      }
    }

    if (!isGameChannel && !isGameThread) {
      const { getPlayer } = await import('../database/db.js');
      const player = getPlayer(interaction.user.id);
      
      const gameChannelMention = gameForumChannel ? `<#${gameForumChannel.id}>` : 'the `#game` channel';
      const destination = (player && player.game_thread_id) ? `<#${player.game_thread_id}>` : gameChannelMention;

      return interaction.reply({
        content: `⚠️ **Wrong Channel**: Please go to ${destination} or ${gameChannelMention} to use game commands.`,
        ephemeral: true
      });
    }

    // Now check if inside someone else's game post
    if (isGameThread && threadOwner && threadOwner.user_id !== interaction.user.id) {
      return interaction.reply({
        content: '⚠️ **Not Your Game**: Go to the game channel and `/start` to start game.',
        ephemeral: true
      });
    }
  }

  try {
    // Lazy-load command handler
    let handler;
    switch (commandName) {
      case 'start':
        handler = await import('../commands/start.js');
        break;
      case 'story':
        handler = await import('../commands/story.js');
        break;
      case 'rpg-profile':
        handler = await import('../commands/profile.js');
        break;
      case 'adventure':
        handler = await import('../commands/adventure.js');
        break;
      case 'hunt':
        handler = await import('../commands/hunt.js');
        break;
      case 'explore':
        handler = await import('../commands/explore.js');
        break;
      case 'inventory':
        handler = await import('../commands/inventory.js');
        break;
      case 'equip':
        handler = await import('../commands/equip.js');
        break;
      case 'craft':
        handler = await import('../commands/craft.js');
        break;
      case 'sect':
        handler = await import('../commands/sect.js');
        break;
      case 'skills':
        handler = await import('../commands/skills.js');
        break;
      case 'breakthrough':
        handler = await import('../commands/breakthrough.js');
        break;
      case 'leaderboard':
        handler = await import('../commands/leaderboard.js');
        break;
      case 'boss':
        handler = await import('../commands/boss.js');
        break;
      case 'raid':
        handler = await import('../commands/raid.js');
        break;
      case 'arena':
        handler = await import('../commands/arena.js');
        break;
      case 'map':
        handler = await import('../commands/map.js');
        break;
      case 'shop':
        handler = await import('../commands/shop.js');
        break;
      case 'upgrade':
        handler = await import('../commands/upgrade.js');
        break;
      default:
        return interaction.reply({ content: `❌ Command ${commandName} not recognized as a game command.`, ephemeral: true });
    }

    if (handler && handler.execute) {
      await handler.execute(interaction);
    } else {
      await interaction.reply({ content: `❌ Game command handler for /${commandName} failed to load.`, ephemeral: true });
    }
  } catch (err) {
    console.error(`❌ Error executing game command /${commandName}:`, err);
    const errMsg = { content: '⚠️ An error occurred while processing this game command!', ephemeral: true };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(errMsg).catch(() => null);
    } else {
      await interaction.reply(errMsg).catch(() => null);
    }
  }
}

// Router for game button interactions
export async function routeGameInteraction(interaction) {
  if (!isGameEnabled(interaction.guildId)) {
    return interaction.reply({
      content: '⚠️ The RPG game module is currently offline.',
      ephemeral: true
    });
  }

  const customId = interaction.customId;
  const userId = interaction.user.id;

  if (customId === 'game_lobby_start') {
    await handleLobbyStart(interaction);
    return;
  }

  if (customId === 'game_select_rpg_start_weapon') {
    await handleSelectStartWeapon(interaction);
    return;
  }

  // Check if inside someone else's game thread (exempt co-op raids)
  if (!customId.startsWith('game_raid_')) {
    if (!await isInteractionAllowed(interaction)) {
      return interaction.reply({
        content: '⚠️ **Not Your Game**: You cannot interact with another player\'s game buttons.',
        ephemeral: true
      });
    }
  }
  
  try {
    if (customId.startsWith('game_state_')) {
      const handler = await import('./stateManager.js');
      await handler.handleStateInteraction(interaction);
    } else if (customId.startsWith('game_cbt_')) {
      const handler = await import('../combat/combat.js');
      await handler.handleCombatInteraction(interaction);
    } else if (customId.startsWith('game_story_')) {
      const handler = await import('../commands/story.js');
      await handler.handleStoryInteraction(interaction);
    } else if (customId.startsWith('game_inv_')) {
      const handler = await import('../commands/inventory.js');
      await handler.handleInventoryButton(interaction);
    } else if (customId.startsWith('game_loot_')) {
      const handler = await import('../inventory/loot.js');
      await handler.handleLootButton(interaction);
    } else if (customId.startsWith('game_boss_')) {
      const handler = await import('../commands/boss.js');
      await handler.handleBossButton(interaction);
    } else if (customId.startsWith('game_raid_')) {
      const handler = await import('../commands/raid.js');
      await handler.handleRaidInteraction(interaction);
    } else if (customId.startsWith('game_sect_')) {
      const handler = await import('../commands/sect.js');
      await handler.handleSectButton(interaction);
    } else if (customId.startsWith('game_explore_')) {
      const handler = await import('../commands/explore.js');
      await handler.handleExploreButton(interaction);
    } else if (customId.startsWith('game_skills_')) {
      const handler = await import('../commands/skills.js');
      await handler.handleSkillsButton(interaction);
    } else if (customId.startsWith('game_map_')) {
      const handler = await import('../commands/map.js');
      await handler.handleMapInteraction(interaction);
    } else if (customId.startsWith('game_menu_')) {
      const menuAction = customId.split('_')[2];
      const { updatePlayer } = await import('../database/db.js');
      const { renderState } = await import('./stateManager.js');
      
      let handler;
      switch (menuAction) {
        case 'inventory':
          handler = await import('../commands/inventory.js');
          break;
        case 'shop': {
          updatePlayer(userId, { active_state: 'shop' });
          const shopPayload = await renderState(userId, 'shop');
          try { if (!interaction.deferred && !interaction.replied) await interaction.update(shopPayload); } catch {}
          return;
        }
        case 'upgrade': {
          updatePlayer(userId, { active_state: 'develop' });
          const devPayload = await renderState(userId, 'develop');
          try { if (!interaction.deferred && !interaction.replied) await interaction.update(devPayload); } catch {}
          return;
        }
        case 'sect':
          handler = await import('../commands/sect.js');
          break;
        case 'skills': {
          updatePlayer(userId, { active_state: 'skills' });
          const skillsPayload = await renderState(userId, 'skills');
          try { if (!interaction.deferred && !interaction.replied) await interaction.update(skillsPayload); } catch {}
          return;
        }
        case 'map': {
          updatePlayer(userId, { active_state: 'explore_select' });
          const mapPayload = await renderState(userId, 'explore_select');
          try { if (!interaction.deferred && !interaction.replied) await interaction.update(mapPayload); } catch {}
          return;
        }
        case 'adventure':
          handler = await import('../commands/adventure.js');
          break;
      }
      if (handler && handler.execute) {
        await handler.execute(interaction);
      }
    }
  } catch (err) {
    console.error(`❌ Error in game interaction routing for ${customId}:`, err);
    await interaction.reply({ content: '⚠️ Failed to process this interaction.', ephemeral: true }).catch(() => null);
  }
}

// Action lock to prevent concurrent duplicate operations
const actionLocks = new Map();

/**
 * Handles the lobby "Start Adventure" button click.
 */
async function handleLobbyStart(interaction) {
  const userId = interaction.user.id;

  if (actionLocks.get(userId)) return;
  actionLocks.set(userId, true);
  try {
  const username = interaction.user.username;
  const guild = interaction.guild;

  if (!guild) {
    return interaction.reply({
      content: '❌ **Server Only**: This button can only be used inside a Discord server.',
      ephemeral: true
    });
  }

  await interaction.deferReply({ ephemeral: true });

  const { ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');
  const { getPlayer, updatePlayer } = await import('../database/db.js');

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
      return interaction.editReply({
        content: isCommunityError
          ? '⚠️ **Community Feature Required**: Forum channels can only exist in Discord servers with **Community enabled** (Server Settings > Enable Community). Please enable Community first and try again!'
          : '⚠️ **Missing Permissions**: The bot needs permission to manage channels to set up the `#game` forum channel. Please contact a server administrator.'
      });
    }
  } else {
    // Ensure permissions are set correctly on the existing channel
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
    
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('🎮 Go to Game Thread')
        .setStyle(ButtonStyle.Link)
        .setURL(`https://discord.com/channels/${guild.id}/${thread.id}`)
    );

    return interaction.editReply({
      content: `🌅 **Adventure Awaits!** Your Wuxia thread is active. Click below to enter the Jianghu directly:`,
      components: [row]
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

      const linkRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('🎮 Go to Game Thread')
          .setStyle(ButtonStyle.Link)
          .setURL(`https://discord.com/channels/${guild.id}/${thread.id}`)
      );

      return interaction.editReply({
        content: `🌅 **Game Recreated**: Your Wuxia game thread has been recreated! Click below to enter the Jianghu directly:`,
        components: [linkRow]
      });
    } catch (err) {
      console.error('❌ Failed to create game forum post:', err);
      return interaction.editReply({
        content: '⚠️ Failed to create your game forum post in the `#game` forum channel. Check bot permissions.'
      });
    }
  }

  // Character does not exist -> Ask them to select a starting weapon
  const { StringSelectMenuBuilder } = await import('discord.js');
  const weaponRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('game_select_rpg_start_weapon')
      .setPlaceholder('Choose your starting weapon archetype...')
      .addOptions([
        { label: 'Sword (Balanced DPS)', value: 'Sword', description: 'A balanced weapon for offense and defense.' },
        { label: 'Spear (Heavy Breaking)', value: 'Spear', description: 'Deals heavy damage and breaks defenses.' },
        { label: 'Fan (Healing & Sustain)', value: 'Fan', description: 'Sustains HP and heals in combat.' },
        { label: 'Umbrella (Control & Evasion)', value: 'Umbrella', description: 'Evades attacks and controls the battlefield.' },
        { label: 'Twin Blades (Fast Critical)', value: 'Twin Blades', description: 'Deals fast, critical damage.' },
        { label: 'Rope Dart (Combo Attacks)', value: 'Rope Dart', description: 'Chains rapid combos together.' }
      ])
  );

  return interaction.editReply({
    content: '🥋 **Choose Your Weapon Archetype**\n\nTo begin your cultivation journey in the Jianghu, select your starting martial weapon archetype from the menu below:',
    components: [weaponRow]
  });
  } finally {
    actionLocks.delete(userId);
  }
}

/**
 * Handles starting weapon selection and character registration for new players.
 */
async function handleSelectStartWeapon(interaction) {
  const userId = interaction.user.id;
  const username = interaction.user.username;
  const selectedWeapon = interaction.values[0];
  const guild = interaction.guild;

  if (!guild) {
    return interaction.reply({
      content: '❌ **Server Only**: This action can only be performed inside a Discord server.',
      ephemeral: true
    });
  }

  await interaction.deferUpdate();

  const { ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import('discord.js');
  const { getPlayer, createPlayer, createItem, updatePlayer } = await import('../database/db.js');
  const { getWeaponIcon } = await import('../assets/art.js');
  const { setupGameTextChannel } = await import('../../utils/activeMemberSync.js');

  // Double check player doesn't exist
  let player = getPlayer(userId);
  if (player) {
    return interaction.followUp({
      content: '❌ You already have a character profile!',
      ephemeral: true
    });
  }

  // Find the forum channel
  let forumChannel = guild.channels.cache.find(
    c => c.name.toLowerCase() === 'game' && c.type === ChannelType.GuildForum
  );

  if (!forumChannel) {
    return interaction.editReply({
      content: '❌ Game forum channel not found. Please contact an administrator.',
      components: []
    });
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
    const thread = await forumChannel.threads.create({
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

    // Update the welcome message in the lobby (play-game) channel with the new active player count!
    await setupGameTextChannel(guild).catch(err => {
      console.error(`❌ Failed to sync game text channel welcome message after new player start:`, err);
    });

    const linkRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('🎮 Go to Game Thread')
        .setStyle(ButtonStyle.Link)
        .setURL(`https://discord.com/channels/${guild.id}/${thread.id}`)
    );

    return interaction.editReply({
      content: `🌅 **Journey Started!** Your Wuxia cultivation journey has begun. Click the button below to go directly to your thread and start playing:`,
      components: [linkRow]
    });
  } catch (err) {
    console.error('❌ Failed to create game forum post:', err);
    return interaction.editReply({
      content: '⚠️ Failed to create your game forum post in the `#game` forum channel. Check bot permissions.',
      components: []
    });
  }
}
