import { getSect } from '../core/sects.js';
import { getPlayer, getPlayerItems, getPlayerSkills, updatePlayer, createItem, getCooldown, setCooldown, createCombatState, getCombatState, updateCombatState, deleteCombatState, getPlayerStory, updatePlayerStory } from '../database/db.js';
import { getEnemyPortrait } from '../assets/art.js';
import { MYSTIC_SKILLS } from '../core/skills.js';
import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder  } = _discordPkg;
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import { getLevelCap } from '../commands/adventure.js';
import { generateLoot, buildLootEmbed, getLootButtons } from '../inventory/loot.js';
import { narrateCombatWithLLM } from '../../utils/groqChat.js';
import { acquireActionLock, releaseActionLock } from '../gameStateLock.js';


// Base stats for enemies at level 1
const BASE_ENEMY = {
  names: ['Greenwood Marauder', 'Aureate Gale Guard', 'Rogue Monk', 'Xuanyuan Servant', 'Bloodscale Fighter', 'Wraith Outpost Scout', 'Gale Bandit'],
  bossNames: ['Lucky Seventeen', 'Heartseeker', 'Dao Lord', 'River Master', 'Tian Ying', 'God of Avarice', 'Coffin Keeper Lord', 'Drunk Striker'],
  hp: 120,
  atk: 15,
  def: 5,
  agility: 5,
  momentum: 5
};

export function calculatePlayerStats(player, items) {
  // Base stats from core attributes
  let maxHp = player.body * 15 + player.defense * 5;
  let maxAtk = player.power * 3.5;
  let defMit = player.defense * 1.2;
  let critRate = Math.min(80, player.agility / 5);
  let affRate = Math.min(50, player.momentum / 8);
  let bonusPhys = 0;
  let critDamage = 1.35; // 35% base crit damage
  let lifesteal = 0;
  let healingBoost = 1.0;
  let startingShield = 0;

  // Add Sect modifications
  const sect = getSect(player.sect);
  if (sect && sect.combatPassive) {
    const passive = sect.combatPassive(player);
    if (passive.defenseMult) defMit *= passive.defenseMult;
    if (passive.damageMult) maxAtk *= passive.damageMult;
    if (passive.attackMult) maxAtk *= passive.attackMult;
    if (passive.critRateBonus) critRate += passive.critRateBonus;
    if (passive.critDamageBonus) critDamage += passive.critDamageBonus;
    if (passive.lifesteal) lifesteal += passive.lifesteal;
    if (passive.healBoost) healingBoost = passive.healBoost;
    if (passive.startingShield) startingShield = passive.startingShield;
  }

  // Factor in active equipment
  const activeGearIds = [
    player.primary_weapon_id, player.secondary_weapon_id, player.ranged_weapon_id,
    player.head_id, player.chest_id, player.arms_id, player.legs_id,
    player.pendant_id, player.disc_id, player.ring_id
  ].filter(Boolean);

  const equippedItems = items.filter(item => activeGearIds.includes(item.id));

  for (const item of equippedItems) {
    maxHp += item.stat_hp || 0;
    maxAtk += item.stat_atk_max || 0;
    defMit += item.stat_def || 0;
    
    // Parse tuning rolls
    for (let i = 1; i <= 5; i++) {
      const tuningStr = item[`tuning_${i}`];
      if (tuningStr) {
        try {
          const tuning = JSON.parse(tuningStr);
          if (tuning.stat === 'hp') maxHp += tuning.value;
          if (tuning.stat === 'atk') maxAtk += tuning.value;
          if (tuning.stat === 'def') defMit += tuning.value;
          if (tuning.stat === 'crit') critRate += tuning.value;
          if (tuning.stat === 'aff') affRate += tuning.value;
        } catch (e) {
          // Ignore parse errors
        }
      }
    }
  }

  // Min Atk scales with Agility
  let minAtk = maxAtk * (0.4 + player.agility / 200);

  return {
    maxHp: Math.max(1, maxHp || 1),
    maxAtk: Math.max(1, maxAtk || 1),
    minAtk: Math.max(1, minAtk || 1),
    defMit: Math.max(1, defMit || 1),
    critRate,
    affRate,
    bonusPhys,
    critDamage,
    lifesteal,
    healingBoost,
    startingShield
  };
}

export function generateEnemy(level, isElite = false) {
  const scale = 1 + (level - 1) * 0.15;
  const namePool = isElite ? BASE_ENEMY.bossNames : BASE_ENEMY.names;
  const name = namePool[Math.floor(Math.random() * namePool.length)];

  const maxHp = Math.max(1, Math.floor(BASE_ENEMY.hp * scale * (isElite ? 2.5 : 1.0)) || 1);
  const hp = maxHp;
  const atk = Math.max(1, Math.floor(BASE_ENEMY.atk * scale * (isElite ? 1.5 : 1.0)) || 1);
  const def = Math.max(1, Math.floor(BASE_ENEMY.def * scale * (isElite ? 1.3 : 1.0)) || 1);
  const agility = Math.max(1, Math.floor(BASE_ENEMY.agility * scale) || 1);
  const momentum = Math.max(1, Math.floor(BASE_ENEMY.momentum * scale) || 1);

  return {
    name: `${isElite ? '[Elite] ' : ''}${name} (Lv. ${level})`,
    level,
    maxHp,
    hp,
    atk,
    def,
    agility,
    momentum
  };
}

// ── SHARED COMBAT TURN CALCULATOR ────────────────────────────────────────────
/**
 * Executes a single player-turn + enemy-turn calculation and returns the results.
 * Used by both runCombat (simulation loop) and runCombatTurn (interactive buttons)
 * to keep all formulas in one place.
 *
 * @param {object} p - Player stats (output of calculatePlayerStats)
 * @param {object} weapon - Currently equipped weapon object
 * @param {object} enemy  - { atk, def } values for enemy this phase
 * @param {string} action - Action chosen for this phase
 * @param {object} buffs  - Mutable buff state: { enemyDefDebuff, enemyAtkStolen, playerDefBoostTimer, playerDefBoostAmount, enemyStunnedThisPhase }
 * @param {Array}  playerSkills - Array of player skill rows from DB
 * @param {number} [vitality=0] - Current vitality (interactive mode only)
 * @returns {object} { playerDmgDealt, enemyDmgDealt, selfHeal, shieldGained, attackType, counterDmg,
 *                     vitalityCost, enemyStunned, buffs }
 */
export function executeCombatTurnCalc(p, weapon, enemy, action, buffs, playerSkills, vitality = 0) {
  const getSkillInfo = (name) => {
    const s = playerSkills.find(sk => sk.skill_name.toLowerCase() === name.toLowerCase());
    return { rank: s ? s.rank : 1, tier: s ? s.tier : 1 };
  };

  // ── Player Turn ───────────────────────────────────────────────────────────
  let multiplier = 1.0;
  let attackType = 'Normal Hit';
  let extraCritChance = action === 'special' ? 25 : 0;

  const pr = Math.random() * 100;
  if (pr <= 60) {
    const cr = Math.random() * 100;
    if (cr <= (p.critRate + extraCritChance)) {
      multiplier = p.critDamage;
      attackType = 'CRITICAL STRIKE';
    } else {
      attackType = 'Precision Hit';
    }
  } else {
    const ar = Math.random() * 100;
    if (ar <= p.affRate) {
      multiplier = 1.20;
      attackType = 'AFFINITY STRIKE';
    }
  }

  const baseDamage = p.minAtk + Math.random() * (p.maxAtk - p.minAtk);
  let skillDmgMultiplier = 1.0;
  let isMysticSkill = false;
  let mysticDmg = 0;
  let selfHeal = 0;
  let shieldGained = 0;
  let vitalityCost = 0;

  buffs.enemyStunnedThisPhase = false;

  if (action === 'martial') {
    skillDmgMultiplier = 1.5; attackType = 'Martial Skill Strike';
  } else if (action === 'special') {
    skillDmgMultiplier = 1.2; attackType = 'Special Skill Strike';
  } else if (action === 'charged') {
    skillDmgMultiplier = 2.0; attackType = 'Charged Skill Strike';
  } else if (action === 'block') {
    skillDmgMultiplier = 0.5; attackType = 'Block Strike';
  } else if (action === 'taichi') {
    isMysticSkill = true;
    const { rank, tier } = getSkillInfo('Tai Chi');
    mysticDmg = 80 + rank * 15 + tier * 50;
    selfHeal = p.maxHp * 0.10;
    vitalityCost = 35;
    attackType = 'Tai Chi Strike';
  } else if (action === 'meridian') {
    isMysticSkill = true;
    const { rank, tier } = getSkillInfo('Meridian Touch');
    mysticDmg = baseDamage;
    buffs.enemyStunnedThisPhase = true;
    const defDebuffVal = 10 + rank * 2 + tier * 5;
    buffs.enemyDefDebuff += defDebuffVal;
    vitalityCost = 45;
    attackType = `Meridian Touch [Enemy Stunned & Def -${defDebuffVal}]`;
  } else if (action === 'celestial') {
    isMysticSkill = true;
    const { rank, tier } = getSkillInfo('Celestial Seize');
    mysticDmg = baseDamage * 1.2;
    const atkStolenVal = 5 + rank * 2 + tier * 4;
    buffs.enemyAtkStolen += atkStolenVal;
    vitalityCost = 40;
    attackType = `Celestial Seize [Stole ${atkStolenVal} Enemy Atk]`;
  } else if (action === 'golden') {
    isMysticSkill = true;
    const { rank, tier } = getSkillInfo('Golden Body');
    shieldGained = 100 + rank * 20 + tier * 60;
    buffs.playerDefBoostTimer = 2;
    buffs.playerDefBoostAmount = 1.5;
    vitalityCost = 50;
    attackType = `Golden Body [Gained ${shieldGained} Shield & Def +50%]`;
  }

  // Weapon passive bonuses
  let bonusDamage = 0;
  if (!isMysticSkill) {
    if (weapon.weapon_type === 'Sword') {
      if (Math.random() < 0.25) { bonusDamage += baseDamage * 0.2; attackType += ' (Relentless Chase)'; }
    } else if (weapon.weapon_type === 'Spear') {
      if (Math.random() < 0.3)  { bonusDamage += baseDamage * 0.3; attackType += ' (Guard Break)'; }
    } else if (weapon.weapon_type === 'Fan') {
      selfHeal += p.maxHp * 0.05 * p.healingBoost;
    } else if (weapon.weapon_type === 'Umbrella') {
      shieldGained += 25;
    } else if (weapon.weapon_type === 'Twin Blades') {
      if (attackType.includes('CRITICAL')) multiplier += 0.2;
    } else if (weapon.weapon_type === 'Rope Dart') {
      if (Math.random() < 0.2)  { bonusDamage += baseDamage * 0.4; attackType += ' (Thread Combo)'; }
    }
  }

  const calculatedPlayerDamage = isMysticSkill ? mysticDmg : (baseDamage * multiplier * skillDmgMultiplier + bonusDamage);
  const enemyCurrentDef = Math.max(0, enemy.def - buffs.enemyDefDebuff);
  const playerDmgDealt = Math.max(1, Math.floor(calculatedPlayerDamage - enemyCurrentDef));

  // ── Enemy Turn ────────────────────────────────────────────────────────────
  let enemyDmgDealt = 0;
  let counterDmg = 0;

  if (!buffs.enemyStunnedThisPhase) {
    const enemyCurrentAtk = Math.max(1, enemy.atk - buffs.enemyAtkStolen);
    const enemyRawDmg = enemyCurrentAtk * (0.8 + Math.random() * 0.4);
    let currentDefMit = p.defMit * buffs.playerDefBoostAmount;
    if (action === 'charged') currentDefMit *= 0.8;
    let dmg = Math.max(1, Math.floor(enemyRawDmg - currentDefMit));
    if (action === 'block') dmg = Math.floor(dmg * 0.5);
    enemyDmgDealt = dmg;

    if (action === 'block') {
      counterDmg = Math.max(1, Math.floor(baseDamage * 0.5 - enemyCurrentDef));
    }
  }

  return { playerDmgDealt, enemyDmgDealt, selfHeal, shieldGained, attackType, counterDmg, vitalityCost, baseDamage, buffs };
}

export function runCombat(playerStats, playerInfo, enemy, primaryWeapon, secondaryWeapon, skillsChosen = ['none', 'none'], playerSkills = []) {
  let playerHp = playerStats.maxHp;
  let playerShield = playerStats.startingShield;
  let enemyHp = enemy.maxHp;

  const log = [];
  log.push(`* Combat Starts: ${playerInfo.username} vs ${enemy.name}`);
  log.push(`* Chosen Skills Queue: 1️⃣ ${skillsChosen[0]} | 2️⃣ ${skillsChosen[1]}`);
  log.push(`* Player: HP ${playerHp}/${playerStats.maxHp} | Atk ${Math.floor(playerStats.minAtk)}-${Math.floor(playerStats.maxAtk)} | Def ${Math.floor(playerStats.defMit)}`);
  log.push(`* Enemy: HP ${enemyHp}/${enemy.maxHp} | Atk ${enemy.atk} | Def ${enemy.def}`);

  if (playerShield > 0) {
    log.push(`+ Player activates Sect Shield of ${playerShield} HP.`);
  }

  const pWeap = primaryWeapon || { name: 'Fists', weapon_type: 'Sword', stat_atk_min: 5, stat_atk_max: 10 };
  const sWeap = secondaryWeapon || { name: 'Fists', weapon_type: 'Sword', stat_atk_min: 5, stat_atk_max: 10 };
  
  let currentWeapon = pWeap;
  let isPrimaryActive = true;

  // Stun state, Defense debuff state, Attack steal state, Golden body state (buffs)
  const buffs = {
    enemyStunnedThisPhase: false,
    enemyDefDebuff: 0,
    enemyAtkStolen: 0,
    playerDefBoostTimer: 0,
    playerDefBoostAmount: 1.0
  };

  const maxPhases = 10;
  let phase = 1;
  let success = false;


  for (phase = 1; phase <= maxPhases; phase++) {
    log.push(`\n--- Phase ${phase} ---`);

    // Dual weapon swap logic: swap weapon every 3rd phase
    if (phase > 1 && phase % 3 === 0 && secondaryWeapon) {
      isPrimaryActive = !isPrimaryActive;
      currentWeapon = isPrimaryActive ? pWeap : sWeap;
      log.push(`! Player triggers DUAL-WEAPON SWAP: Equipped ${currentWeapon.name}!`);
    }

    // Determine this phase's action
    let action = 'none';
    if (phase === 1) action = skillsChosen[0] || 'none';
    else if (phase === 2) action = skillsChosen[1] || 'none';

    // Tick buff timers
    if (buffs.playerDefBoostTimer > 0) {
      buffs.playerDefBoostTimer--;
      if (buffs.playerDefBoostTimer === 0) {
        buffs.playerDefBoostAmount = 1.0;
        log.push(`~ Golden Body Defense boost expired.`);
      }
    }

    // Run the shared turn calculator
    const turn = executeCombatTurnCalc(
      playerStats, currentWeapon,
      { atk: enemy.atk, def: enemy.def },
      action, buffs, playerSkills
    );

    // Apply player damage
    enemyHp -= turn.playerDmgDealt;
    let playerTurnMsg = `+ Player uses [${turn.attackType}] with ${currentWeapon.name}! Deals ${turn.playerDmgDealt} dmg to ${enemy.name}.`;
    if (turn.selfHeal > 0) {
      playerHp = Math.min(playerStats.maxHp, playerHp + turn.selfHeal);
      playerTurnMsg += ` (Restored ${Math.floor(turn.selfHeal)} HP)`;
    }
    if (turn.shieldGained > 0) {
      playerShield += turn.shieldGained;
      playerTurnMsg += ` (Gained ${turn.shieldGained} Shield)`;
    }
    log.push(playerTurnMsg);

    if (enemyHp <= 0) { success = true; break; }

    // Apply enemy damage
    if (buffs.enemyStunnedThisPhase) {
      log.push(`~ ${enemy.name} is STUNNED and cannot strike back!`);
    } else {
      let netDmg = turn.enemyDmgDealt;
      let defenseMsg = '';
      if (playerShield > 0) {
        const absorbed = Math.min(playerShield, netDmg);
        playerShield -= absorbed;
        netDmg -= absorbed;
        defenseMsg = `(Shield absorbs ${absorbed} dmg)`;
      }
      playerHp -= netDmg;
      log.push(`- ${enemy.name} strikes back! Deals ${netDmg} net dmg. ${defenseMsg}`);

      if (turn.counterDmg > 0) {
        enemyHp -= turn.counterDmg;
        log.push(`+ Player counter-strikes for ${turn.counterDmg} dmg!`);
        if (enemyHp <= 0) { success = true; break; }
      }

      if (playerHp <= 0) { success = false; break; }
    }
  }

  if (enemyHp <= 0) {
    success = true;
    log.push(`\n+ ${enemy.name} has been defeated!`);
  } else if (playerHp <= 0) {
    success = false;
    log.push(`\n- You were defeated!`);
  } else {
    success = false;
    log.push(`\n- 🚨 Battle limit of 10 phases exceeded! You failed to defeat ${enemy.name} in time.`);
  }

  return {
    success,
    log,
    playerHpRemaining: Math.max(0, playerHp),
    enemyHpRemaining: Math.max(0, enemyHp)
  };
}

export function initStoryCombatState(userId, enemy, nextStage) {
  const player = getPlayer(userId);
  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);

  const initialLog = `* Story Battle Starts: ${player.username} vs ${enemy.name}\n* Vitality starts at 0. Build it to invoke Mystic Skills!`;

  createCombatState(userId, {
    type: 'sty',
    target: nextStage.toString(),
    phase: 1,
    player_hp: stats.maxHp,
    player_max_hp: stats.maxHp,
    player_shield: stats.startingShield,
    vitality: 0,
    enemy_name: enemy.name,
    enemy_hp: enemy.hp,
    enemy_max_hp: enemy.hp,
    enemy_atk: enemy.atk,
    enemy_def: enemy.def,
    enemy_lvl: enemy.level,
    enemy_elite: 0,
    enemy_def_debuff: 0,
    enemy_atk_stolen: 0,
    player_def_boost_timer: 0,
    player_def_boost_amount: 1.0,
    combat_log: initialLog
  });
}

// ── INTERACTIVE COMBAT PREPARATION AND EXECUTION COORDINATOR ────────────────

export function initCombatState(userId, type, target) {
  const player = getPlayer(userId);
  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);

  let enemyName = '';
  let enemyHp = 0;
  let enemyAtk = 0;
  let enemyDef = 0;
  let enemyLvl = 1;
  let isElite = 0;

  if (type === 'exp') {
    enemyLvl = target === 'Kaifeng' ? 25 : 1;
    enemyLvl = Math.max(1, enemyLvl + Math.floor(Math.random() * 5) - 2);
    const enemyObj = generateEnemy(enemyLvl, false);
    enemyName = enemyObj.name;
    enemyHp = enemyObj.maxHp;
    enemyAtk = enemyObj.atk;
    enemyDef = enemyObj.def;
  } else if (type === 'adv') {
    enemyLvl = parseInt(target, 10) || player.level;
    const enemyObj = generateEnemy(enemyLvl, false);
    enemyName = enemyObj.name;
    enemyHp = enemyObj.maxHp;
    enemyAtk = enemyObj.atk;
    enemyDef = enemyObj.def;
  } else if (type === 'hnt') {
    enemyLvl = parseInt(target, 10) || player.level;
    isElite = 1;
    const enemyObj = generateEnemy(enemyLvl, true); // elite
    enemyName = enemyObj.name;
    enemyHp = enemyObj.maxHp;
    enemyAtk = enemyObj.atk;
    enemyDef = enemyObj.def;
  } else if (type === 'bss') {
    enemyName = 'Coffin Keeper Lord (Lv. 50)';
    enemyHp = 2500;
    enemyAtk = 90;
    enemyDef = 30;
    enemyLvl = 50;
  }

  const initialLog = `* Combat Starts: ${player.username} vs ${enemyName}\n* Vitality starts at 0. Build it to invoke Mystic Skills!`;

  createCombatState(userId, {
    type,
    target,
    phase: 1,
    player_hp: stats.maxHp,
    player_max_hp: stats.maxHp,
    player_shield: stats.startingShield,
    vitality: 0,
    enemy_name: enemyName,
    enemy_hp: enemyHp,
    enemy_max_hp: enemyHp,
    enemy_atk: enemyAtk,
    enemy_def: enemyDef,
    enemy_lvl: enemyLvl,
    enemy_elite: isElite,
    enemy_def_debuff: 0,
    enemy_atk_stolen: 0,
    player_def_boost_timer: 0,
    player_def_boost_amount: 1.0,
    combat_log: initialLog
  });
}

export async function renderCombatPrep(interaction, userId, type, target) {
  let cState = getCombatState(userId);
  if (!cState) {
    initCombatState(userId, type, target);
    cState = getCombatState(userId);
  }

  const playerSkills = getPlayerSkills(userId);
  const hasTaiChi = playerSkills.some(s => s.skill_name === 'Tai Chi' && s.rank > 0);
  const hasMeridian = playerSkills.some(s => s.skill_name === 'Meridian Touch' && s.rank > 0);
  const hasCelestial = playerSkills.some(s => s.skill_name === 'Celestial Seize' && s.rank > 0);
  const hasGolden = playerSkills.some(s => s.skill_name === 'Golden Body' && s.rank > 0);

  const v = cState.vitality;

  const enemyPortraitUrl = getEnemyPortrait(cState.enemy_name);

  const embed = {
    color: 0xe74c3c,
    title: `⚔️ Phase ${cState.phase}/10: ${cState.enemy_name}`,
    thumbnail: { url: enemyPortraitUrl },
    description: `Choose an action to fight! Mystic Skills require Vitality. Defeat the enemy before phase 10.`,
    fields: [
      { name: '👤 Player Status', value: `❤️ HP: **${cState.player_hp}/${cState.player_max_hp}**\n🛡️ Shield: **${cState.player_shield}**\n🔋 Vitality: **${v}/100**`, inline: true },
      { name: '👺 Enemy Status', value: `❤️ HP: **${cState.enemy_hp}/${cState.enemy_max_hp}**\n⚔️ Atk: **${Math.max(1, cState.enemy_atk - cState.enemy_atk_stolen)}**\n🛡️ Def: **${Math.max(0, cState.enemy_def - cState.enemy_def_debuff)}**`, inline: true },
      { name: '📜 Combat Log', value: `\`\`\`diff\n${cState.combat_log.split('\n').slice(-8).join('\n')}\n\`\`\``, inline: false }
    ],
    timestamp: new Date().toISOString()
  };

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`game_cbt_action_martial`).setLabel('⚔️ Martial').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`game_cbt_action_special`).setLabel('💥 Special').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`game_cbt_action_charged`).setLabel('⚡ Charged').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`game_cbt_action_block`).setLabel('🛡️ Block').setStyle(ButtonStyle.Danger)
  );

  const getMysticBtn = (id, label, cost, hasSkill) => {
    const btn = new ButtonBuilder().setCustomId(`game_cbt_action_${id}`);
    if (!hasSkill) {
      return btn.setLabel(`🔒 ${label}`).setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else if (v < cost) {
      return btn.setLabel(`🔋 ${label} (${cost}v)`).setStyle(ButtonStyle.Secondary).setDisabled(true);
    } else {
      return btn.setLabel(`☯️ ${label} (${cost}v)`).setStyle(ButtonStyle.Primary).setDisabled(false);
    }
  };

  const row2 = new ActionRowBuilder().addComponents(
    getMysticBtn('taichi', 'Tai Chi', 35, hasTaiChi),
    getMysticBtn('meridian', 'Meridian Touch', 45, hasMeridian),
    getMysticBtn('celestial', 'Celestial Seize', 40, hasCelestial),
    getMysticBtn('golden', 'Golden Body', 50, hasGolden)
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('game_cbt_action_flee').setLabel('🏃 Flee to Town').setStyle(ButtonStyle.Secondary)
  );

  const payload = { embeds: [embed], components: [row1, row2, row3], files: [], attachments: [] };

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload).catch(() => null);
  } else {
    await interaction.reply(payload).catch(() => null);
  }
}

export async function handleCombatInteraction(interaction) {
  const customId = interaction.customId;
  const userId = interaction.user.id;

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferUpdate().catch(() => null);
  }

  if (customId.startsWith('game_cbt_action_')) {
    const action = customId.split('_')[3];
    if (action === 'flee') {
      deleteCombatState(userId);
      updatePlayer(userId, { active_state: 'town' });
      const { renderState } = await import('../core/stateManager.js');
      const payload = await renderState(userId, 'town');
      await interaction.editReply(payload).catch(() => null);
    } else {
      if (!acquireActionLock(userId)) {
        await interaction.followUp({ content: '⏳ You are already in an action. Please wait...', ephemeral: true }).catch(() => null);
        return;
      }
      try {
        await runCombatTurn(interaction, userId, action);
      } finally {
        releaseActionLock(userId);
      }
    }
  }
}

export async function runCombatTurn(interaction, userId, action) {
  const cState = getCombatState(userId);
  if (!cState) return;

  const player = getPlayer(userId);
  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);
  const playerSkills = getPlayerSkills(userId);

  const pWeap = items.find(i => i.id === player.primary_weapon_id) || { name: 'Fists', weapon_type: 'Sword', stat_atk_min: 5, stat_atk_max: 10 };
  const sWeap = items.find(i => i.id === player.secondary_weapon_id) || { name: 'Fists', weapon_type: 'Sword', stat_atk_min: 5, stat_atk_max: 10 };
  
  let currentWeapon = pWeap;
  let isPrimaryActive = true;
  if (cState.phase > 1) {
    const swapCount = Math.floor((cState.phase - 1) / 3);
    if (swapCount % 2 !== 0 && player.secondary_weapon_id) {
      currentWeapon = sWeap;
      isPrimaryActive = false;
    }
  }

  let logLines = [];
  
  let playerHp = cState.player_hp;
  let playerShield = cState.player_shield;
  let enemyHp = cState.enemy_hp;
  let vitality = cState.vitality;

  const buffs = {
    enemyDefDebuff: cState.enemy_def_debuff,
    enemyAtkStolen: cState.enemy_atk_stolen,
    playerDefBoostTimer: cState.player_def_boost_timer,
    playerDefBoostAmount: cState.player_def_boost_amount,
    enemyStunnedThisPhase: false
  };

  if (buffs.playerDefBoostTimer > 0) {
    buffs.playerDefBoostTimer--;
    if (buffs.playerDefBoostTimer === 0) {
      buffs.playerDefBoostAmount = 1.0;
      logLines.push(`~ Golden Body Defense boost expired.`);
    }
  }

  // Run the shared turn calculator
  const turn = executeCombatTurnCalc(
    stats, currentWeapon,
    { atk: cState.enemy_atk, def: cState.enemy_def },
    action, buffs, playerSkills, vitality
  );

  // Apply vitality cost for mystic skills
  vitality = Math.max(0, vitality - turn.vitalityCost);

  // Apply player damage
  enemyHp -= turn.playerDmgDealt;
  let playerTurnMsg = `+ Player uses [${turn.attackType}] with ${currentWeapon.name}! Deals ${turn.playerDmgDealt} dmg to ${cState.enemy_name}.`;
  if (turn.selfHeal > 0) {
    playerHp = Math.min(stats.maxHp, playerHp + turn.selfHeal);
    playerTurnMsg += ` (Restored ${Math.floor(turn.selfHeal)} HP)`;
  }
  if (turn.shieldGained > 0) {
    playerShield += turn.shieldGained;
    playerTurnMsg += ` (Gained ${turn.shieldGained} Shield)`;
  }
  logLines.push(playerTurnMsg);

  let battleEnded = false;
  let playerWon = false;

  if (enemyHp <= 0) {
    battleEnded = true;
    playerWon = true;
  }

  // Apply enemy damage
  if (!battleEnded) {
    if (buffs.enemyStunnedThisPhase) {
      logLines.push(`~ ${cState.enemy_name} is STUNNED and cannot strike back!`);
    } else {
      let netDmg = turn.enemyDmgDealt;
      let defenseMsg = '';
      if (playerShield > 0) {
        const absorbed = Math.min(playerShield, netDmg);
        playerShield -= absorbed;
        netDmg -= absorbed;
        defenseMsg = `(Shield absorbs ${absorbed} dmg)`;
      }
      playerHp -= netDmg;
      logLines.push(`- ${cState.enemy_name} strikes back! Deals ${netDmg} net dmg. ${defenseMsg}`);

      let vitGained = action === 'block' ? 30 : 15;
      vitality = Math.min(100, vitality + vitGained);
      logLines.push(`+ Gained ${vitGained} Vitality from the exchange.`);

      if (turn.counterDmg > 0) {
        enemyHp -= turn.counterDmg;
        logLines.push(`+ Player counter-strikes for ${turn.counterDmg} dmg!`);
        if (enemyHp <= 0) { battleEnded = true; playerWon = true; }
      }

      if (playerHp <= 0) { battleEnded = true; playerWon = false; }
    }
  }

  const nextPhase = cState.phase + 1;
  const newCombatLog = cState.combat_log + '\n' + logLines.join('\n');

  if (battleEnded) {
    deleteCombatState(userId);
    const mockBattle = {
      success: playerWon,
      log: newCombatLog.split('\n'),
      enemyHpRemaining: Math.max(0, enemyHp)
    };
    await resolveCombatEnd(interaction, userId, cState.type, cState.target, mockBattle, cState.enemy_lvl);
  } else if (nextPhase > 10) {
    deleteCombatState(userId);
    const timeoutLog = newCombatLog + `\n- 🚨 Battle limit of 10 phases exceeded! You failed to defeat ${cState.enemy_name} in time.`;
    const mockBattle = {
      success: false,
      log: timeoutLog.split('\n'),
      enemyHpRemaining: Math.max(0, enemyHp)
    };
    await resolveCombatEnd(interaction, userId, cState.type, cState.target, mockBattle, cState.enemy_lvl);
  } else {
    updateCombatState(userId, {
      phase: nextPhase,
      player_hp: playerHp,
      player_shield: playerShield,
      enemy_hp: enemyHp,
      vitality: vitality,
      enemy_def_debuff: buffs.enemyDefDebuff,
      enemy_atk_stolen: buffs.enemyAtkStolen,
      player_def_boost_timer: buffs.playerDefBoostTimer,
      player_def_boost_amount: buffs.playerDefBoostAmount,
      combat_log: newCombatLog
    });

    await renderCombatPrep(interaction, userId, cState.type, cState.target);
  }
}

export async function resolveCombatEnd(interaction, userId, type, target, battle, enemyLevel) {
  const player = getPlayer(userId);
  if (!player) return;

  let xpReward = 0;
  let goldReward = 0;
  let lootDropped = null;

  if (battle.success) {
    if (type === 'exp' || type === 'adv') {
      xpReward = 15 + enemyLevel * 4;
      goldReward = 20 + enemyLevel * 3 + Math.floor(Math.random() * 15);
      if (Math.random() < 0.35) {
        lootDropped = generateLoot(player.level);
        createItem(userId, lootDropped);
      }
    } else if (type === 'hnt') {
      xpReward = 40 + enemyLevel * 8;
      goldReward = 50 + enemyLevel * 6 + Math.floor(Math.random() * 30);
      lootDropped = generateLoot(player.level, null);
      if (lootDropped.rarity === 'Common' || lootDropped.rarity === 'Uncommon') {
        const rarities = ['Rare', 'Epic', 'Legendary'];
        lootDropped.rarity = rarities[Math.floor(Math.random() * rarities.length)];
        lootDropped.name = `[${lootDropped.rarity}] ${lootDropped.name.split('] ')[1]}`;
      }
      createItem(userId, lootDropped);
    } else if (type === 'bss') {
      goldReward = 800;
    }

    let newXp = player.xp + xpReward;
    let newLevel = player.level;
    let storedXp = player.stored_xp;
    const cap = getLevelCap(player.realm);

    if (player.level >= cap) {
      storedXp += xpReward;
      newXp = player.xp;
    } else {
      while (newLevel < cap) {
        const xpRequired = newLevel * 100;
        if (newXp >= xpRequired) {
          newXp -= xpRequired;
          newLevel += 1;
        } else {
          break;
        }
      }
    }

    const updates = {
      xp: newXp,
      level: newLevel,
      stored_xp: storedXp,
      gold: player.gold + goldReward
    };

    if (type === 'bss') {
      updates.boss_kills = player.boss_kills + 1;
    }

    updatePlayer(userId, updates);
  } else {
    if (type === 'bss') {
      const damageDealt = 2500 - battle.enemyHpRemaining;
      goldReward = Math.min(200, Math.floor(damageDealt * 0.1));
      updatePlayer(userId, { gold: player.gold + goldReward });
    }
  }

  const formattedLogs = battle.log.map(line => {
    if (line.startsWith('+')) return `+ ${line.substring(2)}`;
    if (line.startsWith('-')) return `- ${line.substring(2)}`;
    if (line.startsWith('!')) return `! ${line.substring(2)}`;
    return `  ${line.substring(2)}`;
  }).join('\n');

  const battleLogsAbbrev = battle.log.slice(-12).map(line => {
    if (line.startsWith('+')) return `+ ${line.substring(2)}`;
    if (line.startsWith('-')) return `- ${line.substring(2)}`;
    if (line.startsWith('!')) return `! ${line.substring(2)}`;
    return `  ${line.substring(2)}`;
  }).join('\n');

  // Extract enemy name for narration
  let enemyNameForNarration = 'Enemy';
  if (battle.log && battle.log[0]) {
    const parts = battle.log[0].split(' vs ');
    if (parts.length > 1) {
      enemyNameForNarration = parts[1].trim();
    }
  }

  // Generate dynamic LLM narration
  let narration = null;
  try {
    narration = await narrateCombatWithLLM(player.username, battle.log, battle.success, enemyNameForNarration);
  } catch (narrateErr) {
    console.error('❌ Error generating combat narration:', narrateErr);
  }

  const thumbFileName = battle.success ? 'loot_thumbnail.png' : 'combat_thumbnail.png';
  const thumbPath = path.join(__dirname, '../generated_art/', thumbFileName);
  const thumbAttachment = new AttachmentBuilder(thumbPath, { name: thumbFileName });

  const outcomeFields = battle.success ? [
    { name: '✨ Rewards Earned', value: `📈 **+${xpReward} XP**\n🪙 **+${goldReward} Coins**`, inline: true }
  ] : (type === 'bss' ? [
    { name: '🪙 Consolidation Spoils', value: `Earned **${goldReward} Coins** for dealing damage before falling.`, inline: true }
  ] : [
    { name: '💀 Outcome', value: 'You retreated to town to recover. No rewards earned.', inline: true }
  ]);

  const finalFields = [];
  if (narration) {
    finalFields.push({ name: '📖 Battle Narration', value: narration, inline: false });
  }
  finalFields.push(...outcomeFields);

  const embeds = [{
    color: battle.success ? 0x2ecc71 : 0xe74c3c,
    title: battle.success ? `🏆 Victory!` : `💀 Defeat`,
    thumbnail: { url: `attachment://${thumbFileName}` },
    description: `\`\`\`diff\n============================================================\n${battle.log.length > 15 ? '... (combat log truncated) ...\n' + battleLogsAbbrev : formattedLogs}\n============================================================\n\`\`\``,
    fields: finalFields,
    timestamp: new Date().toISOString()
  }];

  const components = [];
  
  let nextActionRow;
  if (type === 'sty') {
    if (battle.success) {
      const nextStage = parseInt(target, 10);
      const story = getPlayerStory(userId);
      if (story) {
        updatePlayerStory(userId, { stage: nextStage });
      }
      nextActionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_story_advance').setLabel('📜 Continue Story').setStyle(ButtonStyle.Primary)
      );
    } else {
      nextActionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('game_story_advance').setLabel('📜 Try Story Again').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
      );
    }
  } else if (type === 'exp') {
    nextActionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`game_state_explore_${target}`).setLabel('🧭 Venture Again').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
    );
  } else if (type === 'adv') {
    nextActionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`game_state_to_explore_select`).setLabel('🧗 Seek Another Battle').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
    );
  } else {
    nextActionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('game_state_to_town').setLabel('🏡 Return to Town').setStyle(ButtonStyle.Secondary)
    );
  }
  
  components.push(nextActionRow);

  const files = [thumbAttachment];
  if (lootDropped) {
    embeds.push(buildLootEmbed(lootDropped));
    components.push(...getLootButtons(lootDropped));
  }

  await interaction.editReply({ embeds, components, files, attachments: [] }).catch(() => null);
}

