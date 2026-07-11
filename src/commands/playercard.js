import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getIgnsByQuery, getAllIgns, getProfile, hasProfile } from '../database/db.js';
import { createNameplateEmbed } from '../utils/nameplate.js';

export const data = new SlashCommandBuilder()
  .setName('playercard')
  .setDescription('🎮 View a Wanderer\'s player card by their In-Game Name (IGN)')
  .addStringOption(opt =>
    opt.setName('ign')
      .setDescription('Type part of a player\'s IGN to search — case-insensitive, spaces ignored')
      .setRequired(true)
      .setAutocomplete(true)
  );

// ── Fuzzy / predictive IGN normaliser ────────────────────────────────────────
// Strips all whitespace and lowercases, so "Moon Stomper" ≈ "moonstomper" ≈ "  MoonStomper "
// Keep this helper for client-side matching score sorting
function normalise(str) {
  return (str || '').replace(/\s+/g, '').toLowerCase();
}

// Score a candidate against the query (higher = better match)
// Priority: starts-with > contains
function matchScore(normalQuery, normalCandidate) {
  if (!normalQuery) return 1;
  if (normalCandidate === normalQuery) return 3;         // exact
  if (normalCandidate.startsWith(normalQuery)) return 2; // prefix
  if (normalCandidate.includes(normalQuery)) return 1;   // substring
  return 0;
}

/**
 * Builds the sorted autocomplete choice list from all registered IGNs.
 * @param {string} rawQuery - Whatever the user has typed so far.
 * @returns {{ name: string, value: string }[]} Up to 25 choices.
 */
export function buildIgnChoices(rawQuery) {
  const query = normalise(rawQuery);
  const matchedRows = getIgnsByQuery(query, 25);
  const choices = [];

  for (const row of matchedRows) {
    const ign = (row.game_username || '').trim();
    if (!ign) continue; // skip players without an IGN set

    const normIgn = normalise(ign);
    const score = matchScore(query, normIgn);
    choices.push({ name: ign, value: row.user_id, score });
  }

  // Sort: best match first, then alphabetically for tie-breaks
  choices.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  // Discord allows at most 25 autocomplete choices
  return choices.map(c => ({ name: c.name, value: c.value }));
}

/**
 * Handles the autocomplete interaction for the `ign` option.
 */
export async function autocomplete(interaction) {
  const focusedValue = interaction.options.getFocused();
  const choices = buildIgnChoices(focusedValue);
  await interaction.respond(choices);
}

/**
 * Main execute handler — shows the player card (view-only, ephemeral).
 */
export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });

  // The value is the user ID stored during autocomplete
  const selectedUserId = interaction.options.getString('ign');

  // Attempt to resolve: value is a userId chosen via autocomplete
  let targetUserId = selectedUserId;
  let targetUser = null;

  // Try to fetch the user by stored ID
  targetUser = await interaction.client.users.fetch(targetUserId).catch(() => null);

  // Fallback: the user may have typed a raw IGN string (bypassing autocomplete).
  // In that case `selectedUserId` won't look like a Snowflake ID.
  // Search profiles by IGN text instead.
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
      content: '❌ **Player Not Found** — No registered Wanderer matches that IGN. Make sure you select a name from the dropdown suggestions!'
    });
  }

  const isReg = hasProfile(targetUserId);
  const profile = getProfile(targetUserId);

  const embed = createNameplateEmbed(profile, targetUser, isReg, false);

  // Add a subtle footer note so it is clear this is view-only
  embed.footer = {
    text: `👁️ View-only • MoonStomper Wanderer Register`
  };

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('🌐 Open Dashboard')
      .setStyle(ButtonStyle.Link)
      .setURL((process.env.DASHBOARD_URL || 'https://moonstomper.wisp.uno') + '/#user-profile')
  );

  return interaction.editReply({ embeds: [embed], components: [row] });
}
