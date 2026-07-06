import _discordPkg from 'discord.js';
const { SlashCommandBuilder  } = _discordPkg;
import { getPlayer, getPlayerItems, updatePlayer, getCooldown, setCooldown } from '../database/db.js';
import { calculatePlayerStats, generateEnemy, runCombat } from '../combat/combat.js';
import { getLevelCap } from './adventure.js';
import { narrateCombatWithLLM } from '../../utils/groqChat.js';

export const data = new SlashCommandBuilder()
  .setName('breakthrough')
  .setDescription('Challenge a Breakthrough Realm Boss to unlock higher level tiers.');

const REALM_UPGRADES = {
  'Beginner': { next: 'Martial Disciple', bossName: 'Xuanyuan Trial Sentinel' },
  'Martial Disciple': { next: 'Martial Expert', bossName: 'Guardian of the Void' },
  'Martial Expert': { next: 'Master', bossName: 'Shadow Phantom Boss' },
  'Master': { next: 'Grandmaster', bossName: 'Palace Gate Keeper' },
  'Grandmaster': { next: 'Legend', bossName: 'Elder Ancestor Spirit' },
  'Legend': { next: 'Immortal', bossName: 'Immortal Ascendant' }
};

export async function execute(interaction) {
  const userId = interaction.user.id;
  const player = getPlayer(userId);

  if (!player) {
    return interaction.reply({
      content: '❌ **No Character Found**: You have not started your cultivation journey. Use `/start` to begin!',
      ephemeral: true
    });
  }

  const cap = getLevelCap(player.realm);
  if (player.level < cap) {
    return interaction.reply({
      content: `❌ **Underlevelled**: You must reach **Level ${cap}** to challenge the breakthrough boss for the next realm. Current level: **${player.level}**.`,
      ephemeral: true
    });
  }

  // Check 24-hour Cooldown
  const now = Math.floor(Date.now() / 1000);
  const cdEnds = getCooldown(userId, 'breakthrough');
  if (cdEnds > now) {
    const diff = cdEnds - now;
    const hours = Math.floor(diff / 3600);
    const mins = Math.floor((diff % 3600) / 60);
    return interaction.reply({
      content: `⏳ **Breakthrough Defeat Recovery**: You must wait **${hours}h ${mins}m** before challenging the breakthrough boss again.`,
      ephemeral: true
    });
  }

  await interaction.deferReply();

  const realmInfo = REALM_UPGRADES[player.realm];
  if (!realmInfo) {
    return interaction.editReply({
      content: '🎉 **Apex Cultivator**: You have reached the maximum possible cultivation realm in this season!'
    });
  }

  // Generate Breakthrough Boss: Level cap + 3
  const bossLevel = cap + 3;
  const boss = generateEnemy(bossLevel, true);
  boss.name = `[Breakthrough Boss] ${realmInfo.bossName} (Lv. ${bossLevel})`;

  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);
  const primaryWeapon = items.find(i => i.id === player.primary_weapon_id);
  const secondaryWeapon = items.find(i => i.id === player.secondary_weapon_id);

  const battle = runCombat(stats, player, boss, primaryWeapon, secondaryWeapon);

  const formattedLogs = battle.log.map(line => {
    if (line.startsWith('+')) return `+ ${line.substring(2)}`;
    if (line.startsWith('-')) return `- ${line.substring(2)}`;
    if (line.startsWith('!')) return `! ${line.substring(2)}`;
    return `  ${line.substring(2)}`;
  }).join('\n');

  // Generate dynamic LLM narration
  let narration = null;
  try {
    narration = await narrateCombatWithLLM(player.username, battle.log, battle.success, boss.name);
  } catch (narrateErr) {
    console.error('❌ Error generating breakthrough narration:', narrateErr);
  }

  if (battle.success) {
    // Breakthrough Success!
    const nextRealm = realmInfo.next;
    const newLevel = player.level + 1; // Unlock next level
    
    // Process stored experience: release some into rested XP
    const restedXpGained = player.stored_xp;
    
    updatePlayer(userId, {
      realm: nextRealm,
      level: newLevel,
      stored_xp: 0,
      rested_xp: player.rested_xp + restedXpGained
    });

    const victoryFields = [];
    if (narration) {
      victoryFields.push({ name: '📖 Breakthrough Narration', value: narration, inline: false });
    }
    victoryFields.push(
      { name: '🥋 New Cultivation Realm', value: `**${nextRealm}**`, inline: true },
      { name: '📈 New Level Cap', value: `Level ${getLevelCap(nextRealm)}`, inline: true },
      { name: '✨ Rested XP Released', value: `+${restedXpGained} rested bonus XP unlocked.`, inline: false }
    );

    return interaction.editReply({
      embeds: [{
        color: 0x2ecc71,
        title: `🌟 BREAKTHROUGH SUCCESSFUL!`,
        description: `\`\`\`diff\n============================================================\n${formattedLogs}\n============================================================\n\`\`\``,
        fields: victoryFields
      }]
    });
  } else {
    // Breakthrough Failure: 24 hours CD
    setCooldown(userId, 'breakthrough', 86400); // 24 hours

    const defeatFields = [];
    if (narration) {
      defeatFields.push({ name: '📖 Breakthrough Narration', value: narration, inline: false });
    }
    defeatFields.push(
      { name: '❌ Trial Result', value: 'The Realm Boss defeated you. Your cultivation remains locked.', inline: true },
      { name: '⏳ Cooldown Triggered', value: 'You must wait 24 hours before trying again.', inline: true }
    );

    return interaction.editReply({
      embeds: [{
        color: 0xe74c3c,
        title: `💀 BREAKTHROUGH TRIAL FAILED`,
        description: `\`\`\`diff\n============================================================\n${formattedLogs}\n============================================================\n\`\`\``,
        fields: defeatFields
      }]
    });
  }
}
