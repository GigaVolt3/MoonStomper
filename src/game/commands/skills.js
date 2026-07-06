import _discordPkg from 'discord.js';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle  } = _discordPkg;
import { getPlayer, getPlayerSkills, addPlayerSkill, updatePlayer } from '../database/db.js';
import { MYSTIC_SKILLS, getUpgradeCost } from '../core/skills.js';

export const data = new SlashCommandBuilder()
  .setName('skills')
  .setDescription('View and upgrade your Mystic Skills or select your Career path.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  const skills = getPlayerSkills(userId);
  const activeSkillsText = Object.keys(MYSTIC_SKILLS).map(key => {
    const pSkill = skills.find(s => s.skill_name === key);
    const tier = pSkill ? pSkill.tier : 0;
    const rank = pSkill ? pSkill.rank : 0;
    const cost = getUpgradeCost(rank + 1, tier || 1);
    
    return `• **${key}** (Tier ${tier}, Rank ${rank})\n  *Desc*: ${MYSTIC_SKILLS[key].description}\n  *Upgrade cost*: ${cost.gold} Coins, ${cost.ebonIron} Ebon Iron`;
  }).join('\n\n');

  const upgradeOptions = Object.keys(MYSTIC_SKILLS).map(key => {
    const pSkill = skills.find(s => s.skill_name === key);
    const tier = pSkill ? pSkill.tier : 1;
    const rank = pSkill ? pSkill.rank : 0;
    return {
      label: `Upgrade ${key}`,
      description: `Target: Tier ${tier}, Rank ${rank + 1}`,
      value: `up_${key}`
    };
  });

  // Career Selection
  const careerRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('game_skills_career_Scholar')
      .setLabel('Align Scholar Career')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(player.career === 'Scholar'),
    new ButtonBuilder()
      .setCustomId('game_skills_career_Healer')
      .setLabel('Align Healer Career')
      .setStyle(ButtonStyle.Success)
      .setDisabled(player.career === 'Healer')
  );

  const upgradeRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('game_skills_upgrade_menu')
      .setPlaceholder('Select a skill to learn/upgrade')
      .addOptions(upgradeOptions)
  );

  return interaction.reply({
    embeds: [{
      color: 0x3498db,
      title: '🧬 Mystic Skills & Careers',
      description: `Active Career: **${player.career || 'None'}** (Lv. ${player.career_level})\n\n**Mystic Skills Roster**:\n${activeSkillsText}`,
      timestamp: new Date().toISOString()
    }],
    components: [upgradeRow, careerRow]
  });
}

export async function handleSkillsButton(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);
  if (!player) return;

  if (interaction.isButton()) {
    // Select Career Action
    const careerSelected = interaction.customId.split('_')[3];
    updatePlayer(userId, { career: careerSelected, career_level: 1 });
    return interaction.reply({ content: `✅ Aligning successfully to Career path: **${careerSelected}**!`, ephemeral: true });
  }

  if (interaction.isStringSelectMenu()) {
    const selectedVal = interaction.values[0];
    if (selectedVal.startsWith('up_')) {
      const skillName = selectedVal.split('_')[1];
      const skills = getPlayerSkills(userId);
      const pSkill = skills.find(s => s.skill_name === skillName);
      
      const tier = pSkill ? pSkill.tier : 1;
      const rank = pSkill ? pSkill.rank : 0;
      
      const cost = getUpgradeCost(rank + 1, tier);

      if (player.gold < cost.gold) {
        return interaction.reply({ content: `❌ Insufficient coins! Required: **${cost.gold}**, Available: **${player.gold}**.`, ephemeral: true });
      }

      // Perform upgrade
      updatePlayer(userId, { gold: player.gold - cost.gold });
      addPlayerSkill(userId, skillName, MYSTIC_SKILLS[skillName].category, tier, rank + 1);

      return interaction.reply({
        content: `✅ Upgraded skill **${skillName}** to **Tier ${tier}, Rank ${rank + 1}**!`,
        ephemeral: true
      });
    }
  }
}
