import _discordPkg from 'discord.js';
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder , MessageFlags } = _discordPkg;
import { getGuildApproval } from '../database/db.js';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('View all MoonStomper bot commands you have access to');

const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';

function isLeaderOrAdmin(member, memberPermissions) {
  if (!member) return false;
  const hasAdminPerm = memberPermissions?.has(PermissionFlagsBits.Administrator);
  const hasLeaderRole = member.roles?.cache?.some(r => r.name.toLowerCase() === 'leader');
  return hasAdminPerm || hasLeaderRole;
}

export function getHelpEmbed(client, user = null, guild = null, member = null, memberPermissions = null) {

  let approval = { status: 'approved', modules: { nameplate: true, ai: true } };
  if (guild) {
    approval = getGuildApproval(guild.id);
  }

  const fields = [];


  if (approval.modules?.nameplate) {
    fields.push({
      name: '🪪 Wanderer Profile & Lookup',
      value: [
        '`/profile` — View and manage your own Wanderer Nameplate card.',
        '`/lookup <member>` — Search for and view any member\'s Wanderer Nameplate.',
        '`/playercard <ign>` — View a Wanderer\'s player card by their In-Game Name (IGN).',
        '`/stats` — View guild-wide weapon, sect, and martial art build statistics.',
        '`/invite vc` — Send a VC invite to members currently playing Where Winds Meet.',
        '`/giveaway create` — Create a random winner giveaway event (Open to all members).',
        '`/tournament create` — Create a 1v1, 1v1v1, or 3v3 tournament event (Open to all members).',
        '`/tournament judge` — Assign or remove a judge for a tournament.',
      ].join('\n'),
      inline: false
    });

    fields.push({
      name: '🏝️ Leave of Absence (LOA)',
      value: [
        '`/vacation` — File a Leave of Absence for yourself to hide nameplate warnings.',
      ].join('\n'),
      inline: false
    });
  }


  const isLeader = guild && isLeaderOrAdmin(member, memberPermissions);
  if (isLeader) {
    const adminCommands = [
      '`/admin set-leave-channel <channel>` — Set Leave of Absence announcement channel.',
      '`/admin vacationers` or `/admin leaves` — View all server vacationers with real private reasons visible.',
      '`/admin clear-vacation <member>` — Force-clear a stuck vacation status.',
      '`/admin file-leave <member> <duration>` — File leave on behalf of a member.',
      '`/admin addprofile` — Checklist to send welcome nameplate DM to unregistered members.',
      '`/admin addprofilemanual <members>` — Manually invite target member(s) to register nameplates.',
      '`/admin sync` — Re-synchronize registry (#active-member and #vacation) channels.',
    ];
    fields.push({
      name: '⚙️ Admin Panel (Leaders & Admins only)',
      value: adminCommands.join('\n'),
      inline: false
    });
  }


  const isGuildOwnerOrAdmin = guild && user && (user.id === guild.ownerId || memberPermissions?.has(PermissionFlagsBits.Administrator));
  if (guild && approval.status !== 'approved' && isGuildOwnerOrAdmin) {
    fields.push({
      name: '🔑 Server Registration',
      value: '`/register` — Request access for this server to use MoonStomper bot.',
      inline: false
    });
  }


  if (user && user.id === OWNER_ID) {
    fields.push({
      name: '👑 Bot Owner Panel (You only)',
      value: '`/server` — Manage server approvals, whitelist, and modules.',
      inline: false
    });
  }


  fields.push({
    name: '❓ General Info',
    value: [
      '`/help` — Show this guide.',
      '`/key` — View/contribute API keys to speed up the bot.',
      '`/status` — View community AI capacity, health, and top supporters.',
      '`/wiki` — Open the game wiki in your browser for guides and tips.',
      '`/mystats` — View your personal command usage and activity stats.',
      '`/memories` — View what the AI has learned about you.',
    ].join('\n'),
    inline: false
  });


  const tips = [];
  if (approval.modules?.nameplate) {
    tips.push('> 💡 **Tip:** New members automatically receive a nameplate DM when joining.');
  }
  if (tips.length > 0) {
    fields.push({
      name: '\u200b',
      value: tips.join('\n'),
      inline: false
    });
  }

  return new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle('📖 MoonStomper — Command Guide')
    .setDescription('Here are the commands you have access to in this context:\n\u200b')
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
