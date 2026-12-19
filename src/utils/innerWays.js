
import { nameKey } from './wwmNames.js';

// Official spellings (base_school table of the official WWM website). Older
// spellings such as "Lone Cloud Sect" still resolve through WWM_ALIASES.
export const SECTS_LIST = [
  "Sectless",
  "Hollow Vale",
  "Inkbound Order",
  "Lone Cloud",
  "Midnight Blades",
  "Mohist Hill",
  "Nine Mortal Ways",
  "Raging Tides",
  "Silver Needle",
  "The Masked Troupe",
  "Velvet Shade",
  "Well of Heaven"
];

export const WEAPONS_LIST = [
  "Strategic Sword",
  "Heavenquaker Spear",
  "Nameless Sword",
  "Nameless Spear",
  "Infernal Twinblades",
  "Mortal Rope Dart",
  "Everspring Umbrella",
  "Unfettered Rope Dart",
  "Snowparting Blade",
  "Phalanxbane Blade",
  "Thundercry Blade",
  "Stormbreaker Spear",
  "Inkwell Fan",
  "Vernal Umbrella",
  "Ninefold Umbrella",
  "Panacea Fan",
  "Soulshade Umbrella"
];

export const WEAPON_PATHS = {
  "Strategic Sword": "Bellstrike Umbra",
  "Heavenquaker Spear": "Bellstrike Umbra",
  "Nameless Sword": "Bellstrike Splendor",
  "Nameless Spear": "Bellstrike Splendor",
  "Infernal Twinblades": "Bamboocut Wind",
  "Mortal Rope Dart": "Bamboocut Wind",
  "Everspring Umbrella": "Bamboocut Dust",
  "Unfettered Rope Dart": "Bamboocut Dust",
  "Snowparting Blade": "Stonesplit Strength",
  "Phalanxbane Blade": "Stonesplit Strength",
  "Thundercry Blade": "Stonesplit Might",
  "Stormbreaker Spear": "Stonesplit Might",
  "Inkwell Fan": "Skillbind Jade",
  "Vernal Umbrella": "Skillbind Jade",
  "Ninefold Umbrella": "Skillbind Jade",
  "Panacea Fan": "Skillbind Deluge",
  "Soulshade Umbrella": "Skillbind Deluge"
};

export const INNER_WAYS_DB = {

  "Adaptive Steel": {
    type: "Weapon Specific",
    weapons: ["Strategic Sword", "Heavenquaker Spear"],
    path: "Bellstrike Umbra"
  ,
    trigger_effect: "Restores shield and gains physical defense based on current missing health: up to +15% Physical Defense at <30% HP. If HP is >85%, grants +5% Crit Rate. When running swords/spears, it applies Bleed/defense ignore."
  },
  "Insightful Strike": {
    type: "Weapon Specific",
    weapons: ["Strategic Sword", "Heavenquaker Spear"],
    path: "Bellstrike Umbra"
  ,
    trigger_effect: "Weak point strikes have a 25% chance to bypass 100% of target defense and apply a stack of Bleed."
  },
  "Sword Horizon": {
    type: "Weapon Specific",
    weapons: ["Strategic Sword", "Heavenquaker Spear"],
    path: "Bellstrike Umbra"
  ,
    trigger_effect: "Strategic Sword skills generate a circular zone. While inside, you gain +10% attack speed and your hits apply Weeping Blood bleed effects."
  },
  "Wolfchaser's Art": {
    type: "Weapon Specific",
    weapons: ["Strategic Sword", "Heavenquaker Spear"],
    path: "Bellstrike Umbra"
  },

  "Crisscrossing Swords": {
    type: "Weapon Specific",
    weapons: ["Strategic Sword", "Heavenquaker Spear"],
    path: "Bellstrike Umbra",
    trigger_effect: "Consuming 5 stacks of Bleed on a target triggers a follow-up execute slash dealing 150% of Physical Attack as instant critical damage."
  },


  "Battle Anthem": {
    type: "Weapon Specific",
    weapons: ["Nameless Sword", "Nameless Spear"],
    path: "Bellstrike Splendor"
  ,
    trigger_effect: "Increases Charged Skill damage by 15% and increases Critical Damage against Bosses/Elite targets by 10%."
  },

  "Mountain's Might": {
    type: "Weapon Specific",
    weapons: ["Nameless Sword", "Nameless Spear"],
    path: "Bellstrike Splendor"
  },
  "Sandswirl Tail": {
    type: "Weapon Specific",
    weapons: ["Nameless Sword", "Nameless Spear"],
    path: "Bellstrike Splendor"
  ,
    trigger_effect: "Spear sweeps create a dust storm, reducing enemy accuracy and dealing minor ticking physical damage."
  },
  "Sword Morph": {
    type: "Weapon Specific",
    weapons: ["Nameless Sword", "Nameless Spear"],
    path: "Bellstrike Splendor"
  ,
    trigger_effect: "Martial Art Sword skills release an extra energy wave dealing 30% of Physical Attack as damage and restoring 2 Endurance. Breakthrough: Waves pierce targets."
  },
  "Wildfire Spark": {
    type: "Weapon Specific",
    weapons: ["Nameless Sword", "Nameless Spear"],
    path: "Bellstrike Splendor"
  ,
    trigger_effect: "Spending 30 Endurance triggers an explosion dealing Fire damage and refunding 5 Endurance."
  },


  "Breaking Point": {
    type: "Weapon Specific",
    weapons: ["Infernal Twinblades", "Mortal Rope Dart"],
    path: "Bamboocut Wind"
  ,
    trigger_effect: "When entering Wrathful Form, instantly gain +15% Physical Penetration and ignore 10% of Bamboocut Resistance for 8s."
  },
  "Echoes of Oblivion": {
    type: "Weapon Specific",
    weapons: ["Infernal Twinblades", "Mortal Rope Dart"],
    path: "Bamboocut Wind"
  ,
    trigger_effect: "Dealing Affinity DMG builds Focus. At max Focus, enter \"Oblivion State\": +12% Affinity Damage and +10% movement speed for 8s."
  },
  "Riptide Reflex": {
    type: "Weapon Specific",
    weapons: ["Infernal Twinblades", "Mortal Rope Dart"],
    path: "Bamboocut Wind"
  ,
    trigger_effect: "Dodging or parrying an attack instantly refunds 15% of your active cooldowns."
  },
  "Vendetta": {
    type: "Weapon Specific",
    weapons: ["Infernal Twinblades", "Mortal Rope Dart"],
    path: "Bamboocut Wind"
  ,
    trigger_effect: "Extends the duration of \"Vendetta Tokens\" (sustain buff) and restores \"Tokens of Gratitude\" (health/stamina) on hit."
  },


  "Light Anew": {
    type: "Weapon Specific",
    weapons: ["Everspring Umbrella", "Unfettered Rope Dart"],
    path: "Bamboocut Dust"
  ,
    trigger_effect: "Summoning a Phantom Umbrella instantly blinds surrounding targets for 2s."
  },
  "Phantom Rally": {
    type: "Weapon Specific",
    weapons: ["Everspring Umbrella", "Unfettered Rope Dart"],
    path: "Bamboocut Dust"
  ,
    trigger_effect: "Increases Phantom Umbrella summon damage by 20% and makes them attack 15% faster."
  },
  "Song of Tang": {
    type: "Weapon Specific",
    weapons: ["Everspring Umbrella", "Unfettered Rope Dart"],
    path: "Bamboocut Dust"
  ,
    trigger_effect: "Increases your damage by 1.5% for every meter of distance between you and the target (max +12% at 8m)."
  },
  "Towline Sweep": {
    type: "Weapon Specific",
    weapons: ["Everspring Umbrella", "Unfettered Rope Dart"],
    path: "Bamboocut Dust"
  ,
    trigger_effect: "Rope Dart pull skills drag in up to 3 additional surrounding targets."
  },


  "Blossom Barrage": {
    type: "Weapon Specific",
    weapons: ["Inkwell Fan", "Vernal Umbrella", "Ninefold Umbrella"],
    path: "Skillbind Jade"
  ,
    trigger_effect: "Blossom explosion triggers deal 25% increased damage and reduce target movement speed by 30% for 3s."
  },
  "Flying Gourds": {
    type: "Weapon Specific",
    weapons: ["Inkwell Fan", "Vernal Umbrella", "Ninefold Umbrella"],
    path: "Skillbind Jade"
  ,
    trigger_effect: "Ranged fan attacks have a chance to throw a bouncing gourd that deals minor AoE damage and applies a wind-resistance debuff."
  },
  "Star Reacher": {
    type: "Weapon Specific",
    weapons: ["Inkwell Fan", "Vernal Umbrella", "Ninefold Umbrella"],
    path: "Skillbind Jade"
  ,
    trigger_effect: "Aerial attacks deal +15% damage and consume 20% less Endurance."
  },
  "Thunderous Bloom": {
    type: "Weapon Specific",
    weapons: ["Inkwell Fan", "Vernal Umbrella", "Ninefold Umbrella"],
    path: "Skillbind Jade"
  ,
    trigger_effect: "Blossom resources build 20% faster when attacking debuffed targets."
  },


  "Esoteric Revival": {
    type: "Weapon Specific",
    weapons: ["Panacea Fan", "Soulshade Umbrella"],
    path: "Skillbind Deluge"
  ,
    trigger_effect: "Reduces the cooldown of your auto-revive passive by 60s and grants revived targets a 20% Max HP shield."
  },
  "Mending Loom": {
    type: "Weapon Specific",
    weapons: ["Panacea Fan", "Soulshade Umbrella"],
    path: "Skillbind Deluge"
  ,
    trigger_effect: "Healing an ally below 30% HP increases their defense by 25% for 5s."
  },
  "Restoring Blossom": {
    type: "Weapon Specific",
    weapons: ["Panacea Fan", "Soulshade Umbrella"],
    path: "Skillbind Deluge"
  ,
    trigger_effect: "Healing skills leave a seed on the target. After 3s, the seed blooms, restoring another 5% of their missing HP."
  },
  "Royal Remedy": {
    type: "Weapon Specific",
    weapons: ["Panacea Fan", "Soulshade Umbrella"],
    path: "Skillbind Deluge"
  ,
    trigger_effect: "Increases your raw Healing Power by 15%."
  },


  "Art of Resistance": {
    type: "Weapon Specific",
    weapons: ["Thundercry Blade", "Stormbreaker Spear"],
    path: "Stonesplit Might"
  ,
    trigger_effect: "Increases block shield health by 30% and reduces block chip damage taken by 15%."
  },
  "Exquisite Scenery": {
    type: "Weapon Specific",
    weapons: ["Thundercry Blade", "Stormbreaker Spear"],
    path: "Stonesplit Might"
  ,
    trigger_effect: "Taunting an enemy increases your threat generation by 50% and heals you for 3% of your Max HP."
  },
  "Rock Solid": {
    type: "Weapon Specific",
    weapons: ["Thundercry Blade", "Stormbreaker Spear"],
    path: "Stonesplit Might"
  ,
    trigger_effect: "While your HP is above 75%, you gain 15% knockback and stagger resistance."
  },
  "Trapped Beast": {
    type: "Weapon Specific",
    weapons: ["Thundercry Blade", "Stormbreaker Spear"],
    path: "Stonesplit Might"
  ,
    trigger_effect: "Taking damage equal to 20% of your Max HP within 3s triggers a roar, knocking back surrounding enemies."
  },


  "Frost-Clad Night": {
    type: "Weapon Specific",
    weapons: ["Snowparting Blade"],
    path: "Stonesplit Strength"
  ,
    trigger_effect: "Perfect Deflection triggers \"Frost-Clad Counter\": next counter-attack deals +35% damage and inflicts Chill (slows attack/movement speed by 20% for 4s)."
  },
  "Steadfast Devotion": {
    type: "Weapon Specific",
    weapons: ["Phalanxbane Blade"],
    path: "Stonesplit Strength"
  ,
    trigger_effect: "Mo Blade skills summon an extra Anxi Soldier. Summoned Anxi Soldiers gain +20% HP and attack speed, and their damage counts as Stonesplit damage."
  },
  "Throat-Piercing Art": {
    type: "Weapon Specific",
    weapons: ["Snowparting Blade", "Thundercry Blade", "Inkwell Fan", "Vernal Umbrella"],
    path: "Stonesplit Strength"
  ,
    trigger_effect: "Boosts Heng Blade skill effectiveness. It can be equipped with Snowparting Blade, Thundercry Blade, Inkwell Fan, and Vernal Umbrella to add armor-piercing elements to active attacks."
  },
  "Wildfire Surge": {
    type: "Weapon Specific",
    weapons: ["Snowparting Blade", "Phalanxbane Blade"],
    path: "Stonesplit Strength"
  ,
    trigger_effect: "Blade Momentum cashout charge attacks deal 20% increased damage and apply a minor fire DoT to target."
  },


  "Bitter Seasons": {
    type: "Universal",
    desc: "Deal ticking poison and reduce physical defense."
  },
  "Divine Roulette": {
    type: "Universal",
    desc: "Gain randomized combat buffs upon successful deflection."
  },
  "Envigorated Warrior": {
    type: "Universal",
    desc: "Increases all damage done by 5% but take more damage when hit."
  },
  "Evening Snow": {
    type: "Universal",
    desc: "Emergency healing below 60% HP in combat."
  },
  "Fivefold Bleed": {
    type: "Universal",
    desc: "Apply Weeping Blood to deal damage over time and burst Piercing damage."
  },
  "Fury Harvest": {
    type: "Universal",
    desc: "Recovery actions have a 50% chance to grant bonus Vitality."
  },
  "Heart of Fire": {
    type: "Universal",
    desc: "Triggers low HP healing and damage reduction."
  },
  "Light and Shadow Alike": {
    type: "Universal",
    desc: "Gains Verdict to boost damage based on target's lower HP."
  },
  "Morale Chant": {
    type: "Universal",
    desc: "Attacking or healing has a chance to stack damage/healing boost."
  },
  "Evasive Charge": {
    type: "Universal",
    desc: "After a Perfect Dodge, there is a 50% chance to refund 100% of the Endurance consumed."
  },
  "Seasonal Edge": {
    type: "Universal",
    desc: "Continuous attribute boosts after using weapon skills."
  },
  "Shadow Assault": {
    type: "Universal",
    desc: "Increases Touch of Death range and damage, heals on ambush."
  },
  "Steadfast Stance": {
    type: "Universal",
    desc: "Reduces stagger effect from normal enemies."
  },
  "Vital Leech": {
    type: "Universal",
    desc: "Casting an Exhaustion Execution Skill restores HP equal to 8% of damage."
  },
  "Wind Beneath Wings": {
    type: "Universal",
    desc: "Reduces movement stamina cost and boosts speed/HP recovery."
  }
};




let innerWayKeyIndex = null;
// Case/spacing/punctuation-insensitive INNER_WAYS_DB lookup. Returns
// { name, data } with the DB's own key, or null for names it does not know
// (for example ones learned from profile scans).
export function findInnerWay(name) {
  if (!name) return null;
  if (typeof name !== 'string') return null;
  if (Object.hasOwn(INNER_WAYS_DB, name)) return { name, data: INNER_WAYS_DB[name] };
  if (!innerWayKeyIndex) {
    innerWayKeyIndex = new Map(Object.keys(INNER_WAYS_DB).map((k) => [nameKey(k), k]));
  }
  const hit = innerWayKeyIndex.get(nameKey(name));
  return hit ? { name: hit, data: INNER_WAYS_DB[hit] } : null;
}

export function validateLoadout(primary, secondary, innerWays) {
  const warnings = [];
  const equippedKeys = [primary, secondary].filter(Boolean).map(nameKey);

  if (!innerWays) return warnings;

  Object.entries(innerWays).forEach(([slotKey, item]) => {
    if (!item || !item.name) return;
    const dbItem = findInnerWay(item.name)?.data;
    if (dbItem && dbItem.type === "Weapon Specific") {
      const hasRequiredWeapon = dbItem.weapons.some(w => equippedKeys.includes(nameKey(w)));
      if (!hasRequiredWeapon) {
        const slotNum = slotKey.replace("slot_", "");
        warnings.push(`Slot ${slotNum}: ${item.name} requires ${dbItem.weapons.join(' or ')}`);
      }
    }
  });

  return warnings;
}
