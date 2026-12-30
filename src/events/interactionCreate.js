import { MessageFlags } from '../utils/discordConstants.js';
import { isBotActive } from '../utils/syncManager.js';
import { waitForDb } from '../utils/dbLock.js';
import { getGuildApproval } from '../database/db.js';
import { db as memoryDb } from '../database/memoryDb.js';
import { handleButton } from '../interactions/buttons.js';
import { handleSelect } from '../interactions/selects.js';
import { handleModal } from '../interactions/modals.js';
import { getBotOwnerId } from '../utils/constants.js';







// Buttons, menus and forms that belong to profiles. They stop working together
// with the profile commands when a server turns the profile module off.
const PROFILE_COMPONENT = new RegExp('^(?:' + [
  'btn_(?:loadout|inner_ways|inner|inner_tiers|arttiers|manage_profile|edit_game_username|edit_game_uid|edit_bio|game_username|setloadout|vacation|leave|return|confirm_remove|cancel_remove|remove_relations|removerelations|addprofile|send_addprofile|send_addprofilemanual)_',
  'select_(?:vacation|weapons|primary|secondary|sect|inner_way|inner|relationship|remove|addprofile|addprofilemanual|lookup_result|partner|disciple)_',
  'modal_(?:game_username|game_uid|tiers|profile_bio|bio|vacation|leave)_'
].join('|') + ')');

export async function handleInteractionCreate(client, interaction) {
  if (!isBotActive()) {


    return;
  }


  // Discord drops an interaction that gets no answer within 3 seconds, so a
  // longer database pause is reported instead of waited out.
  const ready = await Promise.race([
    waitForDb().then(() => true, () => false),
    new Promise(resolve => { setTimeout(() => resolve(false), 2000).unref?.(); })
  ]);
  if (!ready) {
    if (interaction.isRepliable?.()) {
      await interaction.reply({ content: 'The bot is busy saving data. Try again in a few seconds.', flags: MessageFlags.Ephemeral }).catch(() => null);
    }
    return;
  }

  if (!isBotActive()) {
    return;
  }


  try {
    if (interaction.user.id !== getBotOwnerId()) {
      const maintRow = memoryDb.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'maintenance_mode'").get();
      if (maintRow && maintRow.stat_value === 'true') {
        const maintMsg = { content: 'The bot is temporarily unavailable for maintenance. Try again later.', flags: MessageFlags.Ephemeral };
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
        const isOwner = interaction.user.id === getBotOwnerId();

        if (!isRegisterCommand && !(isServerCommand && isOwner)) {
          const blockMsg = { content: 'This server is not approved yet. Ask a server administrator to run `/register`.', flags: MessageFlags.Ephemeral };
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp(blockMsg).catch(() => null);
          } else {
            await interaction.reply(blockMsg).catch(() => null);
          }
          return;
        }
      } else {

        const PROFILE_COMMANDS = ['profile', 'vacation', 'lookup', 'stats', 'admin', 'playercard'];
        const isProfileInteraction = (interaction.isChatInputCommand() && PROFILE_COMMANDS.includes(interaction.commandName))
          || ((interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit()) && PROFILE_COMPONENT.test(interaction.customId || ''));

        const isOwnerDbCommand = interaction.isChatInputCommand()
          && interaction.commandName === 'admin'
          && interaction.user.id === getBotOwnerId()
          && String(interaction.options?.getSubcommand?.(false) || '').startsWith('db-');

        const modules = approval?.modules || {};
        if (isProfileInteraction && !isOwnerDbCommand && !modules.nameplate) {
          const msg = { content: 'Profile is turned off on this server. Contact a server administrator.', flags: MessageFlags.Ephemeral };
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
          const errMessage = { content: 'Something went wrong. Try again. If it keeps failing, contact a server administrator.', flags: MessageFlags.Ephemeral };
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

    const errMessage = { content: 'Something went wrong. Try again. If it keeps failing, contact a server administrator.', flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(errMessage).catch(() => null);
    } else {
      await interaction.reply(errMessage).catch(() => null);
    }
  }
}
