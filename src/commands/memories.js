import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder , MessageFlags } = _discordPkg;

export const data = new SlashCommandBuilder()
  .setName('memories')
  .setDescription('View what the AI has saved about you')
  .addSubcommand(sub => sub
    .setName('view')
    .setDescription('View your AI memories')
  );

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { getUserMemoryObjects } = await import('../database/memoryDb.js');
  const userId = interaction.user.id;

  try {
    const memories = getUserMemoryObjects(userId);

    if (memories.length === 0) {
      return interaction.editReply({
        content: 'No memories saved yet. Memories are saved from your chats with the bot.'
      });
    }

    const typeEmoji = { identity: '🪪', preference: '💜', skill: '⚔️', temporary: '⏳' };
    const typeBadge = { identity: 'Identity', preference: 'Preference', skill: 'Skill', temporary: 'Temporary' };

    const embed = new EmbedBuilder()
      .setColor(0x9b59b6)
      .setTitle('Your saved memories')
      .setDescription(`I have **${memories.length}** facts stored about you.\nFacts with higher importance are prioritized in conversations.`);

    for (const mem of memories.slice(0, 25)) {
      const emoji = typeEmoji[mem.type] || '📝';
      const badge = typeBadge[mem.type] || 'Unknown';
      const conf = Math.round((mem.confidence || 0.80) * 100);
      const importance = mem.importance || 5;

      embed.addFields({
        name: `${emoji} ${mem.text.slice(0, 80)}`,
        value: `**Type:** ${badge} | **Importance:** ${importance}/10 | **Confidence:** ${conf}%`,
        inline: false
      });
    }

    embed.setFooter({ text: 'Memories are learned automatically from our conversations. Use /memories view to check what I know.' });

    return interaction.editReply({ embeds: [embed] });
  } catch (err) {
    console.error('Memories command error:', err);
    return interaction.editReply({ content: 'Could not load your memories. Try again.' });
  }
}
