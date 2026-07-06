import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder  } = _discordPkg;
import { hasProfile, getProfile } from '../database/db.js';
import { createNameplateEmbed } from '../utils/nameplate.js';

export const data = new SlashCommandBuilder()
  .setName('lookup')
  .setDescription('Search for a Wanderer nameplate with custom filters')
  .addStringOption(opt =>
    opt.setName('name')
      .setDescription('Part of the member\'s name or username to search for')
      .setRequired(false)
      .setMinLength(2)
  )
  .addStringOption(opt =>
    opt.setName('sect')
      .setDescription('Filter by player Sect')
      .setRequired(false)
  )
  .addStringOption(opt =>
    opt.setName('weapon')
      .setDescription('Filter by equipped Weapon (primary or secondary)')
      .setRequired(false)
  )
  .addStringOption(opt =>
    opt.setName('inner_way')
      .setDescription('Filter by slotted Inner Way')
      .setRequired(false)
  );

export async function execute(interaction) {
  if (!interaction.guild) {
    return interaction.reply({ content: '❌ This command can only be used inside a server.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const nameQuery = interaction.options.getString('name')?.toLowerCase().trim() || null;
  const sectQuery = interaction.options.getString('sect')?.toLowerCase().trim() || null;
  const weaponQuery = interaction.options.getString('weapon')?.toLowerCase().trim() || null;
  const innerWayQuery = interaction.options.getString('inner_way')?.toLowerCase().trim() || null;

  if (!nameQuery && !sectQuery && !weaponQuery && !innerWayQuery) {
    return interaction.editReply({
      content: '❌ Please provide at least one search parameter (Name, Sect, Weapon, or Inner Way).'
    });
  }

  // Read members from cache
  const allMembers = interaction.guild.members.cache;
  const matches = [];

  for (const [memberId, member] of allMembers) {
    if (member.user.bot) continue;

    const profile = getProfile(memberId);
    const isReg = hasProfile(memberId);

    // 1. Name Check
    if (nameQuery) {
      const displayName = member.displayName.toLowerCase();
      const username = member.user.username.toLowerCase();
      if (!displayName.includes(nameQuery) && !username.includes(nameQuery)) {
        continue;
      }
    }

    // 2. Sect Check
    if (sectQuery) {
      if (!isReg || !profile.sect || !profile.sect.toLowerCase().includes(sectQuery)) {
        continue;
      }
    }

    // 3. Weapon Check
    if (weaponQuery) {
      if (!isReg || !profile.loadout) continue;
      const primary = profile.loadout.primary?.toLowerCase() || "";
      const secondary = profile.loadout.secondary?.toLowerCase() || "";
      if (!primary.includes(weaponQuery) && !secondary.includes(weaponQuery)) {
        continue;
      }
    }

    // 4. Inner Way Check
    if (innerWayQuery) {
      if (!isReg || !profile.inner_ways) continue;
      const hasArt = Object.values(profile.inner_ways).some(slot => 
        slot && slot.name && slot.name.toLowerCase().includes(innerWayQuery)
      );
      if (!hasArt) {
        continue;
      }
    }

    matches.push(member);
  }

  if (matches.length === 0) {
    return interaction.editReply({
      embeds: [{
        color: 0xe74c3c,
        title: '🔍 No Results Found',
        description: 'No members found matching the specified filters.',
        timestamp: new Date().toISOString()
      }]
    });
  }

  if (matches.length > 10) {
    return interaction.editReply({
      embeds: [{
        color: 0xe67e22,
        title: '🔍 Too Many Results',
        description: `Found **${matches.length}** members matching those filters. Please narrow your search query.`,
        timestamp: new Date().toISOString()
      }]
    });
  }

  // Single exact match → show nameplate directly
  if (matches.length === 1) {
    const member = matches[0];
    const profile = getProfile(member.id);
    const isReg = hasProfile(member.id);
    const embed = createNameplateEmbed(profile, member.user, isReg, false);
    return interaction.editReply({ embeds: [embed] });
  }

  // Multiple matches → show select menu
  const options = matches.map(m => ({
    label: m.displayName,
    description: `@${m.user.username}`,
    value: m.id
  }));

  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`select_lookup_result_${interaction.user.id}`)
      .setPlaceholder('Select a member to view their nameplate')
      .addOptions(options)
  );

  return interaction.editReply({
    content: `🔍 Found **${matches.length}** members matching your filters. Select one to view their nameplate:`,
    components: [row]
  });
}
