import { getPlayer, getPlayerItems, updatePlayer, updatePlayerGold, createItem } from '../database/db.js';
import { calculatePlayerStats } from '../combat/combat.js';
import { generateLoot } from '../inventory/loot.js';
import { acquireActionLock, releaseActionLock } from '../gameStateLock.js';
import resourceManager from '../../utils/resourceManager.js';

export const activeRaids = new Map();

const RAID_CLEANUP_INTERVAL = 10 * 60 * 1000;
const RAID_MAX_IDLE_MS = 60 * 60 * 1000;

function cleanupStaleRaids() {
  const now = Date.now();
  for (const [raidId, raid] of activeRaids) {
    if ((raid.state === 'victory' || raid.state === 'defeat') && now - raid.lastActivity > RAID_MAX_IDLE_MS) {
      activeRaids.delete(raidId);
    } else if (raid.state === 'lobby' && now - raid.lastActivity > RAID_MAX_IDLE_MS) {
      activeRaids.delete(raidId);
    }
  }
}

let stopRaidCleanupFn = null;
if (resourceManager.start) {
  stopRaidCleanupFn = resourceManager.scheduleBackgroundTask(cleanupStaleRaids, RAID_CLEANUP_INTERVAL, {
    priority: 'low',
    label: 'raid-cleanup',
  });
} else {
  const timer = setInterval(cleanupStaleRaids, RAID_CLEANUP_INTERVAL);
  stopRaidCleanupFn = () => clearInterval(timer);
}

export function stopRaidCleanup() {
  if (stopRaidCleanupFn) { stopRaidCleanupFn(); stopRaidCleanupFn = null; }
}

export const BOSS_ENCOUNTERS = {
  dalang: {
    id: 'dalang',
    name: 'Dalang (The Demon Steed)',
    maxHp: 1800,
    atk: 36,
    def: 8,
    banner: 'https://i.imgur.com/9wzQWjE.png',
    mechanics: 'Highly mobile horse demon. Prepares leaped stomps. Click Evade to dodge.'
  },
  swordsman: {
    id: 'swordsman',
    name: 'The Wandering Swordsman',
    maxHp: 1500,
    atk: 45,
    def: 12,
    banner: 'https://i.imgur.com/x4Wl5pX.png',
    mechanics: 'Precision parrier. Enters Deflecting Stance. Strike will counter; click Parry to stagger.'
  },
  general: {
    id: 'general',
    name: 'The Corrupted General',
    maxHp: 2600,
    atk: 32,
    def: 22,
    banner: 'https://i.imgur.com/QhXoO1M.png',
    mechanics: 'Armor behemoth. Charges heavy shockwaves. Shield up to mitigate party-wide blast.'
  }
};

export function getScaledBossLevel(minLevel) {
  if (minLevel <= 5) return 5;
  if (minLevel <= 15) return 15;
  if (minLevel <= 25) return 25;
  if (minLevel <= 40) return 40;
  return 60; // 41+ bracket
}

export function createRaidLobby(hostId, hostUsername, bossId, teamSize, multiplier, invitedUserIds = []) {
  const boss = BOSS_ENCOUNTERS[bossId] || BOSS_ENCOUNTERS.dalang;
  const player = getPlayer(hostId);
  const items = getPlayerItems(hostId);
  const stats = calculatePlayerStats(player, items);

  const raidId = Math.random().toString(36).substring(2, 9);
  
  const hostStats = {
    userId: hostId,
    username: hostUsername,
    level: player.level,
    maxHp: stats.maxHp,
    hp: stats.maxHp,
    def: stats.defMit,
    atk: (stats.minAtk + stats.maxAtk) / 2,
    threat: 0,
    shield: 0,
    status: 'active'
  };

  const scaledLvl = getScaledBossLevel(player.level);
  const scaleMult = Math.sqrt(scaledLvl);
  const bossMaxHp = Math.floor(boss.maxHp * scaleMult * (teamSize === 10 ? 1.8 : 1.0));
  const bossAtk = Math.floor(boss.atk * (1 + scaledLvl * 0.08));
  const bossDef = Math.floor(boss.def * (1 + scaledLvl * 0.05));

  const raidSession = {
    id: raidId,
    bossId: bossId,
    bossName: boss.name,
    baseMaxHp: boss.maxHp,
    baseAtk: boss.atk,
    baseDef: boss.def,
    bossHp: bossMaxHp,
    bossMaxHp: bossMaxHp,
    bossAtk: bossAtk,
    bossDef: bossDef,
    bossLevel: scaledLvl,
    banner: boss.banner,
    state: 'lobby', // 'lobby', 'combat', 'victory', 'defeat'
    hostId: hostId,
    teamSize: teamSize,
    multiplier: multiplier,
    invitedUserIds: invitedUserIds,
    participants: [hostStats],
    logQueue: [`* Co-op Lobby created by ${hostUsername}. [${teamSize}P Max, ${multiplier}x Loot]`],
    bossStance: 'normal', // 'normal', 'leaping', 'deflecting', 'charging_shockwave'
    bossStanceTurnsLeft: 0,
    turnCount: 0,
    lastActivity: Date.now()
  };

  activeRaids.set(raidId, raidSession);
  return raidSession;
}

export function joinRaidLobby(raidId, userId, username) {
  const raid = activeRaids.get(raidId);
  if (!raid || raid.state !== 'lobby') return { success: false, msg: 'Raid lobby no longer active.' };

  // Check capacity
  if (raid.participants.length >= raid.teamSize) {
    return { success: false, msg: 'Lobby is full!' };
  }

  // Check invitation restriction
  if (raid.invitedUserIds.length > 0 && !raid.invitedUserIds.includes(userId) && userId !== raid.hostId) {
    return { success: false, msg: 'This is a targeted invite. You are not on the recruitment list!' };
  }

  // Check duplicates
  if (raid.participants.some(p => p.userId === userId)) {
    return { success: false, msg: 'You are already in this party.' };
  }

  const player = getPlayer(userId);
  const items = getPlayerItems(userId);
  const stats = calculatePlayerStats(player, items);

  const participant = {
    userId: userId,
    username: username,
    level: player.level,
    maxHp: stats.maxHp,
    hp: stats.maxHp,
    def: stats.defMit,
    atk: (stats.minAtk + stats.maxAtk) / 2,
    threat: 0,
    shield: 0,
    status: 'active'
  };

  raid.participants.push(participant);
  raid.logQueue.push(`+ ${username} joined the party.`);
  
  // Recalculate crunched level whenever players join
  const minLevel = Math.min(...raid.participants.map(p => p.level));
  const scaledLvl = getScaledBossLevel(minLevel);
  const scaleMult = Math.sqrt(scaledLvl);

  raid.bossLevel = scaledLvl;
  raid.bossMaxHp = Math.floor(raid.baseMaxHp * scaleMult * (raid.teamSize === 10 ? 1.8 : 1.0));
  raid.bossHp = raid.bossMaxHp;
  raid.bossAtk = Math.floor(raid.baseAtk * (1 + scaledLvl * 0.08));
  raid.bossDef = Math.floor(raid.baseDef * (1 + scaledLvl * 0.05));

  return { success: true, raid };
}

export function leaveRaidLobby(raidId, userId) {
  const raid = activeRaids.get(raidId);
  if (!raid || raid.state !== 'lobby') return { success: false };

  raid.lastActivity = Date.now();

  const index = raid.participants.findIndex(p => p.userId === userId);
  if (index === -1) return { success: false };

  const name = raid.participants[index].username;
  raid.participants.splice(index, 1);
  raid.logQueue.push(`- ${name} left the party.`);

  if (raid.participants.length === 0 || userId === raid.hostId) {
    // If host leaves or party empty, dissolve lobby
    activeRaids.delete(raidId);
    return { success: true, dissolved: true };
  }

  // Recalculate scale
  const minLevel = Math.min(...raid.participants.map(p => p.level));
  const scaledLvl = getScaledBossLevel(minLevel);
  const scaleMult = Math.sqrt(scaledLvl);

  raid.bossLevel = scaledLvl;
  raid.bossMaxHp = Math.floor(raid.baseMaxHp * scaleMult * (raid.teamSize === 10 ? 1.8 : 1.0));
  raid.bossHp = raid.bossMaxHp;
  
  return { success: true, raid };
}

export function executeRaidTurn(raidId, userId, action) {
  const raid = activeRaids.get(raidId);
  if (!raid || raid.state !== 'combat') return null;

  // Acquire per-raid lock to prevent concurrent mutation of raid state
  if (!acquireActionLock('raid_' + raidId, 10000)) {
    return null;
  }
  try {
    const player = raid.participants.find(p => p.userId === userId);
    if (!player || player.status !== 'active') return raid;

    raid.lastActivity = Date.now();

    // Clear previous shield on player
    player.shield = 0;

  let tickerLines = [];
  raid.turnCount++;

  // 1. Process Player Choice
  if (action === 'strike') {
    if (raid.bossStance === 'deflecting') {
      // Counter-strike attacker
      const counterDmg = Math.max(10, Math.floor(raid.bossAtk * 0.8));
      player.hp = Math.max(0, player.hp - counterDmg);
      tickerLines.push(`⚡ Swordsman counters standard Strike! Deals ${counterDmg} dmg to ${player.username}.`);
      if (player.hp <= 0) player.status = 'ko';
    } else {
      let dmg = Math.floor(player.atk - raid.bossDef);
      if (dmg < 10) dmg = 10 + Math.floor(Math.random() * 15);
      raid.bossHp = Math.max(0, raid.bossHp - dmg);
      player.threat += 25;
      tickerLines.push(`+ ${player.username} strikes ${raid.bossName} for ${dmg} dmg!`);
    }
  } else if (action === 'shield') {
    player.shield = 50 + player.level * 2;
    tickerLines.push(`🛡️ ${player.username} channels defense (+${player.shield} Shield).`);
  } else if (action === 'evade') {
    player.evadeActive = true;
    tickerLines.push(`🏃 ${player.username} enters timed evasion window.`);
  } else if (action === 'parry') {
    if (raid.bossStance === 'deflecting') {
      raid.bossStance = 'normal';
      raid.bossStanceTurnsLeft = 0;
      const staggerDmg = Math.floor(player.atk * 1.5);
      raid.bossHp = Math.max(0, raid.bossHp - staggerDmg);
      tickerLines.push(`☯️ ${player.username} deflects the swordsman's stance! Staggered for ${staggerDmg} dmg!`);
    } else {
      let dmg = Math.floor(player.atk * 0.6);
      raid.bossHp = Math.max(0, raid.bossHp - dmg);
      tickerLines.push(`+ ${player.username} parries and clips the boss for ${dmg} dmg.`);
    }
  }

  // Check victory condition
  if (raid.bossHp <= 0) {
    raid.state = 'victory';
    raid.logQueue.push(`🏆 ${raid.bossName} defeated! Clear rewards ready.`);
    return raid;
  }

  // 2. Boss Reaction AI Turn (Every player click progresses threat/turns)
  // Check special triggers
  if (raid.bossId === 'dalang') {
    if (raid.turnCount > 0 && raid.turnCount % 4 === 0 && raid.bossStance !== 'leaping') {
      raid.bossStance = 'leaping';
      tickerLines.push(`* Dalang rears up, preparing a heavy Leaping Stomp! [Dodge next turn]`);
    } else if (raid.bossStance === 'leaping') {
      // Unleash leap stomp
      raid.bossStance = 'normal';
      let hitCount = 0;
      raid.participants.forEach(p => {
        if (p.status === 'active') {
          if (p.evadeActive) {
            p.evadeActive = false; // consumed
          } else {
            let dmg = Math.floor(raid.bossAtk * 1.2);
            if (p.shield > 0) {
              const absorbed = Math.min(p.shield, dmg);
              p.shield -= absorbed;
              dmg -= absorbed;
            }
            p.hp = Math.max(0, p.hp - dmg);
            if (p.hp <= 0) p.status = 'ko';
            hitCount++;
          }
        }
      });
      tickerLines.push(`💥 Dalang stomps down! Dealt massive stomping damage to ${hitCount} players.`);
    }
  } else if (raid.bossId === 'swordsman') {
    if (raid.turnCount > 0 && raid.turnCount % 5 === 0 && raid.bossStance !== 'deflecting') {
      raid.bossStance = 'deflecting';
      raid.bossStanceTurnsLeft = 2;
      tickerLines.push(`* Swordsman enters Deflecting Stance! [Avoid standard Strikes]`);
    } else if (raid.bossStance === 'deflecting') {
      raid.bossStanceTurnsLeft--;
      if (raid.bossStanceTurnsLeft <= 0) {
        raid.bossStance = 'normal';
        tickerLines.push(`~ Swordsman stance expires.`);
      }
    }
  } else if (raid.bossId === 'general') {
    if (raid.turnCount > 0 && raid.turnCount % 6 === 0 && raid.bossStance !== 'charging_shockwave') {
      raid.bossStance = 'charging_shockwave';
      tickerLines.push(`* General charges a Heavy Shockwave! [Shield up to mitigate]`);
    } else if (raid.bossStance === 'charging_shockwave') {
      raid.bossStance = 'normal';
      
      const shieldCount = raid.participants.filter(p => p.status === 'active' && p.shield > 0).length;
      const isMitigated = shieldCount >= 2;
      const baseDmg = isMitigated ? Math.floor(raid.bossAtk * 0.2) : Math.floor(raid.bossAtk * 1.5);
      
      raid.participants.forEach(p => {
        if (p.status === 'active') {
          let dmg = baseDmg;
          if (p.shield > 0) {
            const absorbed = Math.min(p.shield, dmg);
            p.shield -= absorbed;
            dmg -= absorbed;
          }
          p.hp = Math.max(0, p.hp - dmg);
          if (p.hp <= 0) p.status = 'ko';
        }
      });

      if (isMitigated) {
        tickerLines.push(`🛡️ Shockwave mitigated by defensive shields! All units took minor damage.`);
      } else {
        tickerLines.push(`💥 Shockwave blast hits! Severe damage dealt across the party!`);
      }
    }
  }

  // Regular single-target attack if no special stance resolve occurred
  const lastLine = tickerLines[tickerLines.length - 1];
  if (!lastLine || (!lastLine.includes('stomps down') && !lastLine.includes('mitigated') && !lastLine.includes('blast hits'))) {
    // Attack highest threat active player
    let targetPlayer = null;
    let maxThreat = -1;
    raid.participants.forEach(p => {
      if (p.status === 'active' && p.threat > maxThreat) {
        maxThreat = p.threat;
        targetPlayer = p;
      }
    });

    // Fallback to random if threat is equal
    if (!targetPlayer) {
      const activeUnits = raid.participants.filter(p => p.status === 'active');
      if (activeUnits.length > 0) {
        targetPlayer = activeUnits[Math.floor(Math.random() * activeUnits.length)];
      }
    }

    if (targetPlayer) {
      if (targetPlayer.evadeActive) {
        tickerLines.push(`🏃 ${targetPlayer.username} dodges boss swing!`);
        targetPlayer.evadeActive = false;
      } else {
        let dmg = Math.floor(raid.bossAtk * (0.8 + Math.random() * 0.4));
        if (targetPlayer.shield > 0) {
          const absorbed = Math.min(targetPlayer.shield, dmg);
          targetPlayer.shield -= absorbed;
          dmg -= absorbed;
        }
        targetPlayer.hp = Math.max(0, targetPlayer.hp - dmg);
        tickerLines.push(`- Boss strikes ${targetPlayer.username} for ${dmg} net damage.`);
        if (targetPlayer.hp <= 0) targetPlayer.status = 'ko';
      }
    }
  }

  // Reset evade states after resolving turn
  raid.participants.forEach(p => {
    p.evadeActive = false;
  });

  // Append new ticker lines to logs
  tickerLines.forEach(line => raid.logQueue.push(line));

  // Check defeat condition (all participants dead)
  const activeCount = raid.participants.filter(p => p.status === 'active').length;
  if (activeCount === 0) {
    raid.state = 'defeat';
    raid.logQueue.push(`💀 Party wiped out! Raid failed.`);
  }

  return raid;
  } finally {
    releaseActionLock('raid_' + raidId);
  }
}

export function claimRaidRewards(raidId, userId) {
  const raid = activeRaids.get(raidId);
  if (!raid || raid.state !== 'victory') return { success: false, msg: 'Rewards no longer active.' };

  const participant = raid.participants.find(p => p.userId === userId);
  if (!participant) return { success: false, msg: 'You did not participate in this raid.' };

  if (!raid.claims) raid.claims = [];
  if (!raid.claimLogs) raid.claimLogs = [];

  if (raid.claims.includes(userId)) {
    return { success: false, msg: 'You have already claimed your rewards!' };
  }

  // Acquire per-user + per-raid lock
  if (!acquireActionLock(userId, 10000)) {
    return { success: false, msg: 'Please wait for your current action to complete.' };
  }
  // Use raid-level lock as well for consistency with executeRaidTurn
  if (!acquireActionLock('raid_' + raidId, 10000)) {
    releaseActionLock(userId);
    return { success: false, msg: 'Raid is busy, please try again.' };
  }
  try {
    const player = getPlayer(userId);
    if (!player) return { success: false, msg: 'Player not found.' };

    const cost = 60 * raid.multiplier;
    if (player.energy < cost) {
      return { success: false, msg: `Insufficient Energy. Requires ${cost} energy (you have ${player.energy}).` };
    }

    updatePlayer(userId, { energy: player.energy - cost });

    // Generate Loot matching the scaled boss level
    const lootItems = [];
    for (let i = 0; i < raid.multiplier; i++) {
      const roll = Math.random();
      let loot = generateLoot(raid.bossLevel);
      if (roll < 0.60) {
        const rarities = ['Rare', 'Epic', 'Legendary'];
        loot.rarity = rarities[Math.floor(Math.random() * rarities.length)];
        loot.name = `[${loot.rarity}] ${loot.name.split('] ')[1] || loot.name}`;
      }
      
      if (loot.rarity === 'Common' || loot.rarity === 'Normal') {
        loot.tuning_slots = 3;
      } else if (loot.rarity === 'Uncommon' || loot.rarity === 'Rare') {
        loot.tuning_slots = 4;
      } else if (loot.rarity === 'Epic') {
        loot.tuning_slots = 5;
      } else if (loot.rarity === 'Legendary' || loot.rarity === 'Mythic' || loot.rarity === 'Divine') {
        loot.tuning_slots = 6;
      } else {
        loot.tuning_slots = 3;
      }

      createItem(userId, loot);
      lootItems.push(loot);
    }

    // Use atomic gold update via SQL to avoid lost-update race
    const goldReward = (80 + raid.bossLevel * 10) * raid.multiplier;
    const xpReward = (50 + raid.bossLevel * 5) * raid.multiplier;

    let newXp = player.xp + xpReward;
    let newLevel = player.level;
    
    while (newXp >= newLevel * 100) {
      newXp -= newLevel * 100;
      newLevel += 1;
    }

    updatePlayer(userId, { xp: newXp, level: newLevel });
    // Use atomic gold update to avoid lost-update race
    updatePlayerGold(userId, goldReward);
    getPlayer(userId); // flush pending to DB

    // Log the claim in ledger
    raid.claims.push(userId);
    const lootNames = lootItems.map(item => item.name).join(', ');
    raid.claimLogs.push(`✅ **${participant.username}** claimed: ${lootNames} | +${goldReward} Gold | +${xpReward} XP`);

    return {
      success: true,
      lootItems,
      goldReward,
      xpReward
    };
  } finally {
    releaseActionLock(userId);
    releaseActionLock('raid_' + raidId);
  }
}
