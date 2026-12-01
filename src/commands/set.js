import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ChannelType, MessageFlags } = _discordPkg;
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

export async function execute(interaction) {
  if (!interaction.inGuild()) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  const sub = interaction.options.getSubcommand(false);
  if (sub !== 'voice') {
    return interaction.reply({ content: 'Unknown subcommand.', flags: MessageFlags.Ephemeral });
  }

  const channel = interaction.options.getChannel('channel', true);
  const guild = interaction.guild;

  try {
    const me = guild.members.me || await guild.members.fetchMe();
    const perms = channel.permissionsFor(me);
    if (perms && (!perms.has('Connect') || !perms.has('Speak'))) {
      return interaction.reply({
        content: `❌ I need **Connect** and **Speak** permissions in #${channel.name}.`,
        flags: MessageFlags.Ephemeral
      });
    }

    await bindVoiceChannel(guild, channel.id);

    return interaction.reply({
      content: `🔊 Bot is now in **#${channel.name}**.\n` +
        `• Bridge stays while anyone is present.\n` +
        `• Leaves on its own after **3 minutes** with nobody inside.\n` +
        `• It will **not** come back until you run \`/set voice\` again.`
    });
  } catch (err) {
    console.error('[VoiceBridge] /set voice failed:', err);
    return interaction.reply({
      content: `❌ Could not join that channel: ${err.message}`,
      flags: MessageFlags.Ephemeral
    });
  }
}
