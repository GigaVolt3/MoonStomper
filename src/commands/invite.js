import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;

export const data = new SlashCommandBuilder()
  .setName('invite')
  .setDescription('Invite other guild members to join you')
  .addSubcommand(subcmd =>
    subcmd.setName('vc')
      .setDescription('Send a VC invite to members currently playing Where Winds Meet')
  );

export async function execute(interaction) {
  // Ensure we are in a guild
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used inside a server.', ephemeral: true });
  }

  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'vc') {
    await interaction.deferReply({ ephemeral: true });

    const GAME_NAME = 'where winds meet';
    const GAME_VC_NAME = 'game vc';

    // Find the voice channel to invite them to
    const gameVC = interaction.guild.channels.cache.find(
      ch => ch.name.toLowerCase() === GAME_VC_NAME && ch.isVoiceBased()
    );

    const vcMention = gameVC ? `<#${gameVC.id}>` : `**Game VC**`;

    // Fetch members to ensure presence is populated (since presence intent requires cache check/fetch)
    await interaction.guild.members.fetch({ withPresences: true }).catch(() => null);

    const members = interaction.guild.members.cache;
    const playingMembers = [];

    for (const [memberId, member] of members) {
      if (member.user.bot) continue;
      if (member.id === interaction.user.id) continue;

      // Check if they are playing Where Winds Meet
      const presence = member.presence;
      if (!presence || !presence.activities) continue;

      const isPlaying = presence.activities.some(
        act => act.name && act.name.toLowerCase() === GAME_NAME
      );

      if (isPlaying) {
        // Skip if they are already in the target voice channel
        if (member.voice.channelId && member.voice.channelId === gameVC?.id) {
          continue;
        }
        playingMembers.push(member);
      }
    }

    if (playingMembers.length === 0) {
      return interaction.editReply({
        content: 'ℹ️ No other members are currently playing **Where Winds Meet** (or they are already in the VC).'
      });
    }

    let successCount = 0;
    const invitedList = [];

    for (const member of playingMembers) {
      try {
        const inviteMessage = 
          `🎮 **Hey ${member.user.username}!** <@${interaction.user.id}> is playing **Where Winds Meet** and has invited you to join them in the **Game VC** voice channel! 🌊⚔️\n\n` +
          `Come hang out and join ${vcMention}! 🏯✨`;

        const sent = await member.user.send(inviteMessage).then(() => true).catch(() => false);
        if (sent) {
          successCount++;
          invitedList.push(member.toString());
        }
      } catch (err) {
        console.warn(`Failed to send VC invite DM to ${member.user.tag}:`, err.message);
      }
      // Stagger slightly
      await new Promise(r => setTimeout(r, 1000));
    }

    if (successCount === 0) {
      return interaction.editReply({
        content: '❌ Failed to send invitations. The players might have their DMs disabled.'
      });
    }

    return interaction.editReply({
      content: `✅ Sent voice channel invitation${successCount > 1 ? 's' : ''} to **${successCount}** player(s): ${invitedList.join(', ')}`
    });
  }
}
