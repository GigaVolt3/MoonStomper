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
    const { getCommandTotals, getTopCommands, getRecentCommands } = await import('../utils/commandMetrics.js');
    const one = (sql, args = []) => db.prepare(sql).get(...args);
    const many = (sql, args = []) => db.prepare(sql).all(...args);

    const totals = await getCommandTotals(one, { userId, window: 'all' });
    const topCommands = await getTopCommands(many, { userId, window: 'all', limit: 5 });
    const recentCommands = await getRecentCommands(many, { userId, window: 'all', limit: 10 });

    if (!totals || totals.total === 0) {
      return interaction.editReply({ content: '📊 No command history found yet. Use some commands first!' });
    }

    const successRate = totals.total > 0 ? Math.round((totals.successCount / totals.total) * 100) : 0;
    const favoriteCmd = topCommands.length > 0 ? topCommands[0].command_name : 'None';

    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(`📊 ${interaction.user.username}'s Activity Stats`)
      .setThumbnail(interaction.user.displayAvatarURL())
      .addFields(
        { name: '📈 Total Commands', value: `${totals.total}`, inline: true },
        { name: '✅ Success Rate', value: `${successRate}%`, inline: true },
        { name: '⭐ Favorite Command', value: `/${favoriteCmd}`, inline: true }
      );

    if (topCommands.length > 0) {
      embed.addFields({
        name: '🏆 Top 5 Commands',
        value: topCommands.map((c, i) => {
          const medal = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'][i];
          return `${medal} **/${c.command_name}** — ${c.count} uses (${Math.round(c.avgTime)}ms avg)`;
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
