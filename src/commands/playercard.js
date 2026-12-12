import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle , MessageFlags } = _discordPkg;
import { getIgnsByQuery, getAllIgns, getProfile, hasProfile } from '../database/db.js';
import { createNameplateEmbed } from '../utils/nameplate.js';
import { dashboardUrl } from '../utils/dashboardLinks.js';

export const data = new SlashCommandBuilder()
  .setName('playercard')
  .setDescription('Find a profile by in-game name')
  .addStringOption(opt =>
    opt.setName('ign')
      .setDescription('Type part of a player\'s IGN to search — case-insensitive, spaces ignored')
      .setRequired(true)
      .setAutocomplete(true)
  );




function normalise(str) {
  return (str || '').replace(/\s+/g, '').toLowerCase();
}



function matchScore(normalQuery, normalCandidate) {
  if (!normalQuery) return 1;
  if (normalCandidate === normalQuery) return 3;
  if (normalCandidate.startsWith(normalQuery)) return 2;
  if (normalCandidate.includes(normalQuery)) return 1;
  return 0;
}






export function buildIgnChoices(rawQuery) {
  const query = normalise(rawQuery);
  const matchedRows = getIgnsByQuery(query, 25);
  const choices = [];

  for (const row of matchedRows) {
    const ign = (row.game_username || '').trim();
    if (!ign) continue;

    const normIgn = normalise(ign);
    const score = matchScore(query, normIgn);
    choices.push({ name: ign, value: row.user_id, score });
  }


  choices.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));


  return choices.map(c => ({ name: c.name, value: c.value }));
}




export async function autocomplete(interaction) {
  const focusedValue = interaction.options.getFocused();
  const choices = buildIgnChoices(focusedValue);
  await interaction.respond(choices);
}




export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });


  const selectedUserId = interaction.options.getString('ign');


  let targetUserId = selectedUserId;
  let targetUser = null;


  targetUser = await interaction.client.users.fetch(targetUserId).catch(() => null);




  if (!targetUser) {
    const allIgns = getAllIgns();
    const normQuery = normalise(selectedUserId);

    let bestScore = 0;
    let bestId = null;

    for (const row of allIgns) {
      const ign = (row.game_username || '').trim();
      if (!ign) continue;
      const score = matchScore(normQuery, normalise(ign));
      if (score > bestScore) {
        bestScore = score;
        bestId = row.user_id;
      }
    }

    if (bestId) {
      targetUserId = bestId;
      targetUser = await interaction.client.users.fetch(targetUserId).catch(() => null);
    }
  }

  if (!targetUser) {
    return interaction.editReply({
      content: '**No match found.** No profile uses that in-game name. Pick a name from the suggestions.'
    });
  }

  const isReg = hasProfile(targetUserId);
  const profile = getProfile(targetUserId);

  const embed = createNameplateEmbed(profile, targetUser, isReg, false);


  embed.footer = {
    text: `👁️ View-only • MoonStomper Profile`
  };

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Open my profile')
      .setStyle(ButtonStyle.Link)
      .setURL(dashboardUrl('user-profile'))
  );

  return interaction.editReply({ embeds: [embed], components: [row] });
}
