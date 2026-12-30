import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder , MessageFlags } = _discordPkg;
import { getGuildApproval } from '../database/db.js';
import { getBotOwnerId } from '../utils/constants.js';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show the commands you can use');

export function getHelpEmbed(client, user = null, guild = null, member = null, memberPermissions = null) {

  let approval = { status: 'approved', modules: { nameplate: true, ai: true } };
  if (guild) {
    approval = getGuildApproval(guild.id);
  }

  const fields = [];


  if (approval.modules?.nameplate) {
    fields.push({
      name: 'Profile',
      value: [
        '`/profile` — View and manage your profile.',
        '`/lookup` — Find a member\'s profile.',
        '`/playercard <ign>` — Find a profile by in-game name.',
        '`/stats` — Server totals: sects, weapons, and martial art paths.',
        '`/invite vc` — Invite members playing Where Winds Meet to your voice channel.',
        '`/event create` — Create a new event using the interactive wizard.',
        '`/event manage` — Get a link to manage events via the Web Dashboard.',
        '`/giveaway create` — Create a giveaway.',
        '`/tournament create` — Create a 1v1, 1v1v1, or 3v3 tournament.',
        '`/tournament judge` — Add or remove a tournament judge.',
      ].join('\n'),
      inline: false
    });

    fields.push({
      name: 'Leave',
      value: [
        '`/vacation` — Record your leave.',
      ].join('\n'),
      inline: false
    });
  }


  const isServerAdmin = guild && member && memberPermissions?.has(PermissionFlagsBits.Administrator);
  if (isServerAdmin) {
    const adminCommands = [
      '`/admin set-leave-channel <channel>` — Set the channel for leave announcements.',
      '`/admin vacationers` or `/admin leaves` — List members on leave, including private reasons.',
      '`/admin clear-vacation <member>` — Clear a member\'s leave.',
      '`/admin file-leave <member> <duration>` — Record leave for a member.',
      '`/admin addprofile` — Send registration DMs to members without a profile.',
      '`/admin addprofilemanual` — Send a registration DM to selected members.',
      '`/admin sync` — Resync the member and leave channels.',
      '`/set voice <channel>` — Place the bot in a Discord voice channel.',
      '`/exchangecode enable` — Bind the current channel to receive new redeem codes.',
      '`/exchangecode disable` — Stop posting redeem codes in this server.',
      '`/exchangecode status` — Check the bound redeem code channel and sync status.',
    ];
    fields.push({
      name: 'Server admin',
      value: adminCommands.join('\n'),
      inline: false
    });
  }


  const isGuildOwnerOrAdmin = guild && user && (user.id === guild.ownerId || memberPermissions?.has(PermissionFlagsBits.Administrator));
  if (guild && approval.status !== 'approved' && isGuildOwnerOrAdmin) {
    fields.push({
      name: 'Server registration',
      value: '`/register` — Request approval to use MoonStomper on this server.',
      inline: false
    });
  }


  if (user && user.id === getBotOwnerId()) {
    fields.push({
      name: 'Bot owner',
      value: [
        '`/server` — Manage server approvals and modules.',
        '`/cluster` — View cluster status.',
        '`/admin db-status` — View database backup status.',
        '`/admin db-sync` — Download the latest backup and upload local changes.',
        '`/admin db-pull` — Replace the local database with the latest backup.',
        '`/admin bump-web-version` — Update the website cache version and reload open pages.',
      ].join('\n'),
      inline: false
    });
  }


  fields.push({
    name: 'General',
    value: [
      '`/help` — Show this guide.',
      '`/reward` — Get the Guild Rewards website link.',
      '`/key` — Add or manage your API key.',
      '`/status` — AI network capacity and status.',
      '`/wiki` — Open the game wiki.',
      '`/mystats` — Your command usage.',
      '`/memories view` — What the AI has saved about you.',
    ].join('\n'),
    inline: false
  });

  return new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle('MoonStomper commands')
    .setDescription('Commands you can use:')
    .addFields(fields)
    .setThumbnail(client.user.displayAvatarURL())
    .setTimestamp()
    .setFooter({ text: 'MoonStomper • Where Winds Meet' });
}

export async function execute(interaction) {
  const { member, memberPermissions, guild, client, user } = interaction;
  const embed = getHelpEmbed(client, user, guild, member, memberPermissions);

  return interaction.reply({
    embeds: [embed],
    flags: MessageFlags.Ephemeral
  });
}
