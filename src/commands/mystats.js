import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder , MessageFlags } = _discordPkg;

export const data = new SlashCommandBuilder()
  .setName('mystats')
  .setDescription('View your personal command usage and activity stats');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { db } = await import('../database/memoryDb.js');
  const userId = interaction.user.id;

  try {
    const totalRow = db.prepare(`
      SELECT COUNT(*) as total, SUM(success) as success_count
      FROM command_history WHERE user_id = ?
    `).get(userId);

    const topCommands = db.prepare(`
      SELECT command_name, COUNT(*) as count, AVG(execution_time) as avg_time
      FROM command_history WHERE user_id = ?
      GROUP BY command_name ORDER BY count DESC LIMIT 5
    `).all(userId);

    const recentCommands = db.prepare(`
      SELECT command_name, execution_time, success, timestamp
      FROM command_history WHERE user_id = ?
      ORDER BY timestamp DESC LIMIT 10
    `).all(userId);

    if (!totalRow || totalRow.total === 0) {
      return interaction.editReply({ content: '📊 No command history found yet. Use some commands first!' });
    }

    const successRate = totalRow.total > 0 ? Math.round((totalRow.success_count / totalRow.total) * 100) : 0;
    const favoriteCmd = topCommands.length > 0 ? topCommands[0].command_name : 'None';

    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(`📊 ${interaction.user.username}'s Activity Stats`)
      .setThumbnail(interaction.user.displayAvatarURL())
      .addFields(
        { name: '📈 Total Commands', value: `${totalRow.total}`, inline: true },
        { name: '✅ Success Rate', value: `${successRate}%`, inline: true },
        { name: '⭐ Favorite Command', value: `/${favoriteCmd}`, inline: true }
      );

    if (topCommands.length > 0) {
      embed.addFields({
        name: '🏆 Top 5 Commands',
        value: topCommands.map((c, i) => {
          const medal = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'][i];
          return `${medal} **/${c.command_name}** — ${c.count} uses (${Math.round(c.avg_time)}ms avg)`;
        }).join('\n')
      });
    }

    if (recentCommands.length > 0) {
      embed.addFields({
        name: '🕐 Recent Activity',
        value: recentCommands.slice(0, 5).map(c => {
          const status = c.success ? '✅' : '❌';
          const time = new Date(c.timestamp).toLocaleDateString();
          return `${status} /${c.command_name} — ${time}`;
        }).join('\n')
      });
    }

    return interaction.editReply({ embeds: [embed] });
  } catch (err) {
    console.error('MyStats command error:', err);
    return interaction.editReply({ content: '❌ Failed to load your stats.' });
  }
}
