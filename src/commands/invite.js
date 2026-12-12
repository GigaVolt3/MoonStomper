import _discordPkg from 'discord.js';
const { SlashCommandBuilder , MessageFlags } = _discordPkg;

export const data = new SlashCommandBuilder()
  .setName('invite')
  .setDescription('Invite other guild members to join you')
  .addSubcommand(subcmd =>
    subcmd.setName('vc')
      .setDescription('Invite members playing Where Winds Meet to your voice channel')
  );

export async function execute(interaction) {

  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'vc') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const GAME_NAME = 'where winds meet';
    const GAME_VC_NAME = 'game vc';


    const gameVC = interaction.guild.channels.cache.find(
      ch => ch.name.toLowerCase() === GAME_VC_NAME && ch.isVoiceBased()
    );

    const vcMention = gameVC ? `<#${gameVC.id}>` : `**Game VC**`;




    const members = interaction.guild.members.cache;
    const playingMembers = [];

    for (const [memberId, member] of members) {
      if (member.user.bot) continue;
      if (member.id === interaction.user.id) continue;


      const presence = member.presence;
      if (!presence || !presence.activities) continue;

      const isPlaying = presence.activities.some(
        act => act.name && act.name.toLowerCase() === GAME_NAME
      );

      if (isPlaying) {

        if (member.voice.channelId && member.voice.channelId === gameVC?.id) {
          continue;
        }
        playingMembers.push(member);
      }
    }

    if (playingMembers.length === 0) {
      return interaction.editReply({
        content: 'No other members are playing **Where Winds Meet** right now, or they are already in the voice channel.'
      });
    }

    let successCount = 0;
    const invitedList = [];

    for (const member of playingMembers) {
      try {
        const inviteMessage =
          `<@${interaction.user.id}> is playing **Where Winds Meet** and invited you to join **Game VC**.\n\n` +
          `Join here: ${vcMention}`;

        const sent = await member.user.send(inviteMessage).then(() => true).catch(() => false);
        if (sent) {
          successCount++;
          invitedList.push(member.toString());
        }
      } catch (err) {
        console.warn(`Failed to send VC invite DM to ${member.user.tag}:`, err.message);
      }

      await new Promise(r => setTimeout(r, 1000));
    }

    if (successCount === 0) {
      return interaction.editReply({
        content: 'Invitations could not be sent. The players may have direct messages turned off.'
      });
    }

    return interaction.editReply({
      content: `Invitations sent to: ${invitedList.join(', ')}`
    });
  }
}
