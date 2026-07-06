import _discordPkg from 'discord.js';
const { SlashCommandBuilder, EmbedBuilder  } = _discordPkg;

export const data = new SlashCommandBuilder()
  .setName('wiki')
  .setDescription('Search and read the game wiki')
  .addSubcommand(sub => sub
    .setName('search')
    .setDescription('Search wiki pages')
    .addStringOption(opt => opt.setName('query').setDescription('Search term').setRequired(true))
  )
  .addSubcommand(sub => sub
    .setName('read')
    .setDescription('Read a wiki page by slug')
    .addStringOption(opt => opt.setName('slug').setDescription('Page slug').setRequired(true))
  )
  .addSubcommand(sub => sub
    .setName('list')
    .setDescription('List wiki pages in a category')
    .addStringOption(opt => opt.setName('category').setDescription('Category name'))
  )
  .addSubcommand(sub => sub
    .setName('categories')
    .setDescription('List all wiki categories')
  );

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });

  const { db } = await import('../database/memoryDb.js');
  const subcommand = interaction.options.getSubcommand();

  try {
    if (subcommand === 'search') {
      const query = interaction.options.getString('query');
      const rows = db.prepare(`
        SELECT id, slug, title, category, summary, tags, status
        FROM guide_pages
        WHERE status = 'published'
          AND (lower(title) LIKE ? OR lower(content) LIKE ? OR lower(tags) LIKE ? OR lower(category) LIKE ?)
        ORDER BY updated_at DESC
        LIMIT 10
      `).all(`%${query.toLowerCase()}%`, `%${query.toLowerCase()}%`, `%${query.toLowerCase()}%`, `%${query.toLowerCase()}%`);

      if (rows.length === 0) {
        return interaction.editReply({ content: `🔍 No wiki pages found for **"${query}"**.` });
      }

      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle(`📖 Wiki Search: "${query}"`)
        .setDescription(rows.map((r, i) => {
          const tags = r.tags ? ` \`${r.tags.split(',').slice(0, 3).join('` `')}\`` : '';
          return `**${i + 1}.** [${r.title}](slug: ${r.slug}) — ${r.category}${tags}\n> ${r.summary || 'No summary'}`;
        }).join('\n\n'))
        .setFooter({ text: `Use /wiki read slug:<slug> to read a page` });

      return interaction.editReply({ embeds: [embed] });

    } else if (subcommand === 'read') {
      const slug = interaction.options.getString('slug');
      const page = db.prepare(`
        SELECT id, slug, title, category, content, tags, game_version, summary, version, updated_at, created_by_name
        FROM guide_pages
        WHERE slug = ? AND status = 'published'
      `).get(slug);

      if (!page) {
        return interaction.editReply({ content: `📄 Page not found: **"${slug}"**. Use /wiki search to find pages.` });
      }

      const content = page.content.length > 3500 ? page.content.slice(0, 3500) + '\n\n*...truncated — view full page on the dashboard*' : page.content;
      const tags = page.tags ? page.tags.split(',').map(t => `\`${t.trim()}\``).join(' ') : '';

      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle(page.title)
        .setDescription(content)
        .addFields(
          { name: 'Category', value: page.category, inline: true },
          { name: 'Version', value: `v${page.version}`, inline: true }
        )
        .setFooter({ text: `Updated by ${page.created_by_name || 'Unknown'} • ${new Date(page.updated_at).toLocaleDateString()}` });

      if (tags) embed.addFields({ name: 'Tags', value: tags });

      return interaction.editReply({ embeds: [embed] });

    } else if (subcommand === 'list') {
      const category = interaction.options.getString('category');
      let pages;
      if (category) {
        pages = db.prepare(`
          SELECT slug, title, category, summary, updated_at
          FROM guide_pages WHERE status = 'published' AND lower(category) = ?
          ORDER BY title ASC LIMIT 20
        `).all(category.toLowerCase());
      } else {
        pages = db.prepare(`
          SELECT slug, title, category, summary, updated_at
          FROM guide_pages WHERE status = 'published'
          ORDER BY category, title ASC LIMIT 25
        `).all();
      }

      if (pages.length === 0) {
        return interaction.editReply({ content: `📂 No wiki pages${category ? ` in category **"${category}"**` : ''} found.` });
      }

      const grouped = {};
      for (const p of pages) {
        if (!grouped[p.category]) grouped[p.category] = [];
        grouped[p.category].push(p);
      }

      const embed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle('📖 Wiki Pages')
        .setDescription(Object.entries(grouped).map(([cat, items]) =>
          `**${cat}**\n${items.map(p => `• [${p.title}](slug: ${p.slug})`).join('\n')}`
        ).join('\n\n'));

      return interaction.editReply({ embeds: [embed] });

    } else if (subcommand === 'categories') {
      const cats = db.prepare(`
        SELECT name, description, icon FROM wiki_categories ORDER BY sort_order, name
      `).all();

      if (cats.length === 0) {
        const pageCats = db.prepare(`
          SELECT category, COUNT(*) as count FROM guide_pages WHERE status = 'published' GROUP BY category ORDER BY count DESC
        `).all();

        const embed = new EmbedBuilder()
          .setColor(0xf39c12)
          .setTitle('📂 Wiki Categories')
          .setDescription(pageCats.map(c => `**${c.category}** — ${c.count} page(s)`).join('\n'));

        return interaction.editReply({ embeds: [embed] });
      }

      const embed = new EmbedBuilder()
        .setColor(0xf39c12)
        .setTitle('📂 Wiki Categories')
        .setDescription(cats.map(c => `${c.icon || '📄'} **${c.name}** — ${c.description || 'No description'}`).join('\n'));

      return interaction.editReply({ embeds: [embed] });
    }
  } catch (err) {
    console.error('Wiki command error:', err);
    return interaction.editReply({ content: '❌ An error occurred while accessing the wiki.' });
  }
}
