import { MessageFlags } from '../utils/discordConstants.js';
import { isBotActive } from '../utils/syncManager.js';
import { waitForDb, isDbLocked } from '../utils/dbLock.js';
import { getGuildApproval } from '../database/db.js';
import { db as memoryDb } from '../database/memoryDb.js';
import { handleButton } from '../interactions/buttons.js';
import { handleSelect } from '../interactions/selects.js';
import { handleModal } from '../interactions/modals.js';

const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
if (!process.env.BOT_OWNER_ID) {
  console.warn(`[Security] BOT_OWNER_ID is not set in environment. Falling back to hardcoded OWNER_ID (${OWNER_ID}). Set BOT_OWNER_ID to your Discord user ID.`);
}






export async function handleInteractionCreate(client, interaction) {
  if (!isBotActive()) {


    return;
  }


  await waitForDb();

  if (!isBotActive()) {
    return;
  }


  try {
    if (interaction.user.id !== OWNER_ID) {
      const maintRow = memoryDb.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'maintenance_mode'").get();
      if (maintRow && maintRow.stat_value === 'true') {
        const maintMsg = { content: '🛠️ **The bot is currently under maintenance.** Please try again later. Commands are temporarily disabled.', flags: MessageFlags.Ephemeral };
        if (interaction.isRepliable()) {
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp(maintMsg).catch(() => null);
          } else {
            await interaction.reply(maintMsg).catch(() => null);
          }
        }
        return;
      }
    }
  } catch (e) {

    console.warn('[Maintenance] Could not check maintenance mode:', e.message);
  }

  try {

    if (interaction.guildId) {
      const approval = getGuildApproval(interaction.guildId);
      if (approval.status !== 'approved') {
        const isRegisterCommand = interaction.isChatInputCommand() && interaction.commandName === 'register';
        const isServerCommand = interaction.isChatInputCommand() && interaction.commandName === 'server';
        const isOwner = interaction.user.id === OWNER_ID;

        if (!isRegisterCommand && !(isServerCommand && isOwner)) {
          const blockMsg = { content: '❌ **This server is not approved yet.** Ask a server administrator to run `/register` to request access.', flags: MessageFlags.Ephemeral };
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp(blockMsg).catch(() => null);
          } else {
            await interaction.reply(blockMsg).catch(() => null);
          }
          return;
        }
      } else {

        const PROFILE_COMMANDS = ['profile', 'vacation', 'lookup', 'stats', 'admin', 'playercard'];
        const isProfileInteraction = (interaction.isChatInputCommand() && PROFILE_COMMANDS.includes(interaction.commandName)) ||
                                     (interaction.isButton() && (
                                       interaction.customId && (
                                         interaction.customId.startsWith('btn_loadout_') ||
                                         interaction.customId.startsWith('btn_inner_ways_') ||
                                         interaction.customId.startsWith('btn_manage_profile_') ||
                                         interaction.customId.startsWith('btn_edit_game_username_') ||
                                         interaction.customId.startsWith('btn_setloadout_') ||
                                         interaction.customId.startsWith('btn_vacation_') ||
                                         interaction.customId.startsWith('btn_return_leave_') ||
                                         interaction.customId.startsWith('btn_confirm_remove_') ||
                                         interaction.customId.startsWith('btn_cancel_remove_')
                                       )
                                     )) ||
                                     (interaction.isAnySelectMenu() && (
                                       interaction.customId && (
                                         interaction.customId.startsWith('select_vacation_') ||
                                         interaction.customId.startsWith('select_weapons_') ||
                                         interaction.customId.startsWith('select_primary_') ||
                                         interaction.customId.startsWith('select_secondary_') ||
                                         interaction.customId.startsWith('select_sect_') ||
                                         interaction.customId.startsWith('select_inner_way_') ||
                                         interaction.customId.startsWith('select_inner_') ||
                                         interaction.customId.startsWith('select_relationship_') ||
                                         interaction.customId.startsWith('select_remove_')
                                       )
                                     )) ||
                                     (interaction.isModalSubmit() && (
                                       interaction.customId && (
                                         interaction.customId.startsWith('modal_game_username_') ||
                                         interaction.customId.startsWith('modal_profile_bio_') ||
                                         interaction.customId.startsWith('modal_bio_') ||
                                         interaction.customId.startsWith('modal_vacation_') ||
                                         interaction.customId.startsWith('modal_leave_')
                                       )
                                     ));

        const modules = approval?.modules || {};
        if (isProfileInteraction && !modules.nameplate) {
          const msg = { content: '❌ The **Wanderer Profile Nameplate module** is currently disabled on this server.', flags: MessageFlags.Ephemeral };
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp(msg).catch(() => null);
          } else {
            await interaction.reply(msg).catch(() => null);
          }
          return;
        }
      }
    }

    if (interaction.isChatInputCommand()) {
      const commandName = interaction.commandName;

      const runCommand = async () => {
        const startTime = performance.now();
        let success = 1;
        let errMsg = null;
        try {
          const command = client.commands.get(commandName);
          if (command) {
            await command.execute(interaction);
          } else {
            success = 0;
            errMsg = 'Command not registered';
          }
        } catch (err) {
          success = 0;
          errMsg = err.message || String(err);
          if (err.code === 10062) {
            console.warn(`⚠️ Interaction timed out (10062) for command ${commandName}.`);
          } else {
            console.error(`❌ Error executing command ${commandName}:`, err);
          }
          const errMessage = { content: '⚠️ An error occurred while processing this command!', flags: MessageFlags.Ephemeral };
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp(errMessage).catch(() => null);
          } else {
            await interaction.reply(errMessage).catch(() => null);
          }
        } finally {
          const duration = Math.round(performance.now() - startTime);
          try {
            const { db } = await import('../database/memoryDb.js');
            db.prepare(`
              INSERT INTO command_history (command_name, user_id, username, guild_id, execution_time, success, error_message, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              commandName,
              interaction.user.id,
              interaction.user.tag || interaction.user.username,
              interaction.guildId || null,
              duration,
              success,
              errMsg,
              Date.now()
            );
          } catch (dbErr) {
            console.error("❌ Failed to log command metrics to database:", dbErr.message);
          }
        }
      };


      runCommand();
      return;
    }
    else if (interaction.isAutocomplete()) {
      const command = client.commands.get(interaction.commandName);
      if (command && typeof command.autocomplete === 'function') {
        await command.autocomplete(interaction);
      }
    }
    else if (interaction.isButton()) {
      await handleButton(interaction);
    }
    else if (interaction.isAnySelectMenu()) {
      await handleSelect(interaction);
    }
    else if (interaction.isModalSubmit()) {
      await handleModal(interaction);
    }
  } catch (error) {
    if (error.code === 10062) {
      console.warn("⚠️ Interaction timed out (Unknown Interaction: 10062). This occurs when Discord takes longer than 3 seconds to process the reply or the interaction token has expired.");
      return;
    }
    if (error.code === 40060) {
      const label = interaction.customId || interaction.commandName || interaction.id;
      console.warn(`⚠️ Interaction already acknowledged (40060): ${label}. Another handler or active instance likely consumed it first.`);
      return;
    }
    console.error("❌ Error handling interaction:", error);

    const errMessage = { content: '⚠️ An error occurred while processing this interaction!', flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(errMessage).catch(() => null);
    } else {
      await interaction.reply(errMessage).catch(() => null);
    }
  }
}
