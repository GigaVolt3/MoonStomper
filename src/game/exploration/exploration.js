import { getPlayer, updatePlayer, addPlayerSkill, createItem } from '../database/db.js';
import { generateEnemy, runCombat, calculatePlayerStats } from '../combat/combat.js';
import { generateLoot } from '../inventory/loot.js';

export const REGIONS = {
  'Qinghe': { name: 'Qinghe Forest', baseLevel: 1, staminaCost: 10 },
  'Kaifeng': { name: 'Kaifeng Outskirts', baseLevel: 25, staminaCost: 15 }
};

export function updatePlayerStamina(player) {
  const now = Math.floor(Date.now() / 1000);
  const elapsed = now - player.stamina_last_regen;
  const regenRate = 180; // 1 stamina every 3 minutes (180 seconds)
  
  if (elapsed >= regenRate && player.stamina < player.max_stamina) {
    const gained = Math.floor(elapsed / regenRate);
    const newStamina = Math.min(player.max_stamina, player.stamina + gained);
    const remainder = elapsed % regenRate;
    
    updatePlayer(player.user_id, {
      stamina: newStamina,
      stamina_last_regen: now - remainder
    });
    
    return { ...player, stamina: newStamina, stamina_last_regen: now - remainder };
  }
  
  return player;
}

export function performExploration(userId, regionName) {
  let player = getPlayer(userId);
  player = updatePlayerStamina(player);

  const region = REGIONS[regionName] || REGIONS['Qinghe'];
  
  // Stamina calculations
  let cost = region.staminaCost;
  // Apply Fan Glider discount if level/rank warrants
  if (player.level >= 20) {
    cost = Math.floor(cost * 0.85); // 15% discount
  }

  if (player.stamina < cost) {
    return {
      success: false,
      message: `❌ You do not have enough Stamina! Required: **${cost}**, Available: **${player.stamina}**.\n*Stamina regenerates at a rate of 1 per 3 minutes.*`
    };
  }

  // Deduct stamina
  updatePlayer(userId, { stamina: player.stamina - cost });

  const roll = Math.random();
  
  if (roll < 0.40) {
    // ── Combat Encounter ────────────
    const enemyLevel = Math.max(1, player.level + Math.floor(Math.random() * 5) - 2);
    const enemy = generateEnemy(enemyLevel, false);
    
    return {
      success: true,
      type: 'combat',
      enemy,
      cost,
      description: `⚔️ While exploring **${region.name}**, you were ambushed by a **${enemy.name}**!`
    };
  } else if (roll < 0.75) {
    // ── Puzzle Encounter ────────────
    const puzzles = [
      { name: 'Ancient Statue Gate', skillNeeded: 'Meridian Touch', desc: 'An ancient locking gate sealed by martial pressure points.' },
      { name: 'Floating Chest', skillNeeded: 'Celestial Seize', desc: 'A glittering treasure chest hovering far across a bottomless ravine.' },
      { name: 'Deep Fishing Hole', skillNeeded: 'Tai Chi', desc: 'A swirling ripple in the lake indicating legendary fish.' }
    ];
    
    const puzzle = puzzles[Math.floor(Math.random() * puzzles.length)];
    
    return {
      success: true,
      type: 'puzzle',
      puzzle,
      cost,
      description: `🧩 You discovered an **${puzzle.name}**! *${puzzle.desc}*`
    };
  } else {
    // ── Fortune Encounter ───────────
    const goldFound = Math.floor(50 + Math.random() * 150);
    updatePlayer(userId, { gold: player.gold + goldFound });
    
    return {
      success: true,
      type: 'fortune',
      gold: goldFound,
      cost,
      description: `🍀 You stumbled upon a hidden cache of coins inside a hollow tree! You gained **${goldFound} Coins**.`
    };
  }
}
