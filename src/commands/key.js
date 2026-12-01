import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder  } = _discordPkg;
import { dashboardUrl } from '../utils/dashboardLinks.js';

export const data = new SlashCommandBuilder()
  .setName('key')
  .setDescription('Contribute or manage contributed Groq API keys to help the community AI network');

export async function execute(interaction) {
  const embed = new EmbedBuilder()
    .setTitle('🤖 Community AI Network')
    .setDescription(
      'This bot runs using API resources contributed by server members. ' +
      'Adding your Groq API key helps keep the bot online and unlocks better reasoning capabilities.\n\n' +
      '**Why contribute?**\n' +
      '✓ Increases available daily request pool\n' +
      '✓ Bypasses minute rate limits via rotation\n' +
      '✓ Unlocks larger context sizes and better memory logic\n' +
      '✓ Keeps the bot running free for everyone\n\n' +
      '*(Getting a Groq API key is completely free! You do not need to enter any credit card or billing details; a simple email or Google login is all you need to sign up.)*\n\n' +
      '⚠️ **Notice:** You can contribute multiple keys, but please ensure each key is from a **different Groq account**! Keys from the same Groq account share rate limits and do not increase capacity.\n\n' +
      '*Note: Contributed keys are securely encrypted, used exclusively by this bot, and can be disabled or deleted by you at any time. Contributing does not grant any special roles or privileges.*'
    )
    .setColor(0x5865F2);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('btn_key_contribute')
      .setLabel('➕ Contribute API Key')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('btn_key_help')
      .setLabel('❓ How to get a key')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('btn_key_enable_models_help')
      .setLabel('⚙️ Enable All Models')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('btn_key_manage')
      .setLabel('🗑 Manage My Keys')
      .setStyle(ButtonStyle.Danger)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('🔑 Manage API Keys')
      .setStyle(ButtonStyle.Link)
      .setURL(dashboardUrl('user-keys'))
  );

  return interaction.reply({
    embeds: [embed],
    components: [row, row2]
  });
}
