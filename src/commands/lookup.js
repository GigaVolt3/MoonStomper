import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder , MessageFlags } = _discordPkg;
import { hasProfile, getProfile, getRegisteredUserIds } from '../database/db.js';
import { fetchMembersByIds } from '../utils/guildMembers.js';
import { createNameplateEmbed } from '../utils/nameplate.js';

export const data = new SlashCommandBuilder()
  .setName('lookup')
  .setDescription('Find a profile by name, sect, weapon, or inner way')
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
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const nameQuery = interaction.options.getString('name')?.toLowerCase().trim() || null;
  const sectQuery = interaction.options.getString('sect')?.toLowerCase().trim() || null;
  const weaponQuery = interaction.options.getString('weapon')?.toLowerCase().trim() || null;
  const innerWayQuery = interaction.options.getString('inner_way')?.toLowerCase().trim() || null;

  if (!nameQuery && !sectQuery && !weaponQuery && !innerWayQuery) {
    return interaction.editReply({
      content: 'Enter at least one filter: name, sect, weapon, or inner way.'
    });
  }


  const allMembers = new Map([
    ...interaction.guild.members.cache,
    ...await fetchMembersByIds(interaction.guild, getRegisteredUserIds())
  ]);
  const matches = [];

  for (const [memberId, member] of allMembers) {
    if (member.user.bot) continue;

    const profile = getProfile(memberId);
    const isReg = hasProfile(memberId);


    if (nameQuery) {
      const displayName = member.displayName.toLowerCase();
      const username = member.user.username.toLowerCase();
      if (!displayName.includes(nameQuery) && !username.includes(nameQuery)) {
        continue;
      }
    }


    if (sectQuery) {
      if (!isReg || !profile.sect || !profile.sect.toLowerCase().includes(sectQuery)) {
        continue;
      }
    }


    if (weaponQuery) {
      if (!isReg || !profile.loadout) continue;
      const primary = profile.loadout.primary?.toLowerCase() || "";
      const secondary = profile.loadout.secondary?.toLowerCase() || "";
      if (!primary.includes(weaponQuery) && !secondary.includes(weaponQuery)) {
        continue;
      }
    }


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
        title: 'No matches',
        description: 'No members found matching the specified filters.',
        timestamp: new Date().toISOString()
      }]
    });
  }

  if (matches.length > 10) {
    return interaction.editReply({
      embeds: [{
        color: 0xe67e22,
        title: 'Too many matches',
        description: `Found **${matches.length}** members matching those filters. Please narrow your search query.`,
        timestamp: new Date().toISOString()
      }]
    });
  }


  if (matches.length === 1) {
    const member = matches[0];
    const profile = getProfile(member.id);
    const isReg = hasProfile(member.id);
    const embed = createNameplateEmbed(profile, member.user, isReg, false);
    return interaction.editReply({ embeds: [embed] });
  }


  const options = matches.map(m => ({
    label: m.displayName,
    description: `@${m.user.username}`,
    value: m.id
  }));

  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`select_lookup_result_${interaction.user.id}`)
      .setPlaceholder('Select a member to view their profile')
      .addOptions(options)
  );

  return interaction.editReply({
    content: `Found **${matches.length}** matching members. Select one to view the profile:`,
    components: [row]
  });
}
