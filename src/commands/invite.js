import _discordPkg from 'discord.js';
const { SlashCommandBuilder , MessageFlags } = _discordPkg;
import { playingUserIds } from '../services/discordPresence.js';
import { fetchMembersByIds } from '../utils/guildMembers.js';
import { isLeaderOrManager } from '../utils/discordUtils.js';
import { pooledMap } from '../utils/bounded.js';
import { LRUCache } from 'lru-cache';

export const data = new SlashCommandBuilder()
  .setName('invite')
  .setDescription('Invite other guild members to join you')
  .addSubcommand(subcmd =>
    subcmd.setName('vc')
      .setDescription('Invite members playing Where Winds Meet to your voice channel')
  );

const USER_COOLDOWN_MS = 10 * 60 * 1000;
const GUILD_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_INVITES_PER_USE = 25;
const inviteCooldowns = new LRUCache({ max: 10000, ttl: 60 * 60 * 1000 });

function cooldownLeftMs(key, cooldownMs) {
  const at = inviteCooldowns.get(key);
  if (!at) return 0;
  const left = at + cooldownMs - Date.now();
  return left > 0 ? left : 0;
}

export async function execute(interaction) {

  if (!interaction.guild) {
    return interaction.reply({ content: 'This command only works in a server.', flags: MessageFlags.Ephemeral });
  }

  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'vc') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    // Only people in a voice channel or server managers may DM the server.
    let callerVoiceChannelId = interaction.member?.voice?.channelId || null;
    if (!callerVoiceChannelId && !isLeaderOrManager(interaction)) {
      const caller = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      callerVoiceChannelId = caller?.voice?.channelId || null;
    }
    if (!callerVoiceChannelId && !isLeaderOrManager(interaction)) {
      return interaction.editReply({
        content: 'Join a voice channel first, then run `/invite vc`. Server managers can use it from anywhere.'
      });
    }

    const userKey = `user:${interaction.guild.id}:${interaction.user.id}`;
    const guildKey = `guild:${interaction.guild.id}`;
    const userLeft = cooldownLeftMs(userKey, USER_COOLDOWN_MS);
    if (userLeft > 0) {
      return interaction.editReply({ content: `You can send voice invites again in ${Math.ceil(userLeft / 60000)} minute(s).` });
    }
    const guildLeft = cooldownLeftMs(guildKey, GUILD_COOLDOWN_MS);
    if (guildLeft > 0) {
      return interaction.editReply({ content: `Voice invites were just sent in this server. Try again in ${Math.ceil(guildLeft / 60000)} minute(s).` });
    }

    const GAME_VC_NAME = 'game vc';
    const gameVC = interaction.guild.channels.cache.find(
      ch => ch.name.toLowerCase() === GAME_VC_NAME && ch.isVoiceBased()
    );
    const vcMention = gameVC ? `<#${gameVC.id}>` : (callerVoiceChannelId ? `<#${callerVoiceChannelId}>` : `**Game VC**`);

    const members = await fetchMembersByIds(interaction.guild, playingUserIds());
    const playingMembers = [...members.values()].filter(member =>
      !member.user.bot
      && member.id !== interaction.user.id
      && !(gameVC && member.voice.channelId === gameVC.id))
      .slice(0, MAX_INVITES_PER_USE);

    if (playingMembers.length === 0) {
      return interaction.editReply({
        content: 'No other members are playing **Where Winds Meet** right now, or they are already in the voice channel.'
      });
    }

    const now = Date.now();
    inviteCooldowns.set(userKey, now);
    inviteCooldowns.set(guildKey, now);

    const inviteMessage =
      `<@${interaction.user.id}> is playing **Where Winds Meet** and invited you to join **Game VC**.\n\n` +
      `Join here: ${vcMention}`;
    const results = await pooledMap(playingMembers, async (member) => {
      const sent = await member.user.send({ content: inviteMessage, allowedMentions: { parse: ['users'] } })
        .then(() => true)
        .catch(() => false);
      return sent ? member.toString() : null;
    }, 3);
    const invitedList = results.filter(Boolean);

    if (invitedList.length === 0) {
      return interaction.editReply({
        content: 'Invitations could not be sent. The players may have direct messages turned off.'
      });
    }

    return interaction.editReply({
      content: `Invitations sent to: ${invitedList.join(', ')}`
    });
  }
}
