import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ChannelType, MessageFlags, PermissionFlagsBits } = _discordPkg;
import { isBotOwner } from '../utils/constants.js';
import { bindVoiceChannel } from '../services/voiceBridge.js';

export const data = new SlashCommandBuilder()
  .setName('set')
  .setDescription('Configure MoonStomper integrations')
  .addSubcommand(sub =>
    sub
      .setName('voice')
      .setDescription('Place the bot in a Discord voice channel (app voice ↔ Discord bridge)')
      .addChannelOption(opt =>
        opt
          .setName('channel')
          .setDescription('Voice channel the bot should sit in')
          .setRequired(true)
          .addChannelTypes(ChannelType.GuildVoice)
      )
  );

function isLeaderOrAdmin(interaction) {
  if (isBotOwner(interaction.user?.id)) return true;
  if (!interaction.member) return false;
  const hasAdminPerm = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
  const hasLeaderRole = interaction.member.roles?.cache?.some(r => r.name.toLowerCase() === 'leader');
  return hasAdminPerm || hasLeaderRole;
}

export async function execute(interaction) {
  if (!interaction.inGuild()) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  if (!isLeaderOrAdmin(interaction)) {
    return interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
  }

  const sub = interaction.options.getSubcommand(false);
  if (sub !== 'voice') {
    return interaction.reply({ content: 'Unknown subcommand.', flags: MessageFlags.Ephemeral });
  }

  const channel = interaction.options.getChannel('channel', true);
  const guild = interaction.guild;

  try {
    // Joining a channel can take longer than the 3 seconds Discord waits for a reply.
    await interaction.deferReply();
    const me = guild.members.me || await guild.members.fetchMe();
    const perms = channel.permissionsFor(me);
    if (perms && (!perms.has('Connect') || !perms.has('Speak'))) {
      return interaction.editReply({
        content: `The bot needs **Connect** and **Speak** permission in #${channel.name}. Ask a server administrator to fix the channel permissions.`
      });
    }

    await bindVoiceChannel(guild, channel.id);

    return interaction.editReply({
      content: `Bot is now in **#${channel.name}**.\n` +
        `• Bridge stays while anyone is present.\n` +
        `• Leaves on its own after **3 minutes** with nobody inside.\n` +
        `• It will **not** come back until you run \`/set voice\` again.`
    });
  } catch (err) {
    console.error('[VoiceBridge] /set voice failed:', err);
    return interaction.editReply({
      content: 'Could not join that channel. Check the channel permissions, then try again.'
    }).catch(() => null);
  }
}
