export const SECTS = {
  'Sectless': {
    name: 'Sectless',
    weaponStyle: 'None',
    passiveDescription: 'No passive bonuses.',
    preceptDescription: 'No restrictions.',
    combatPassive: (stats) => ({}),
    shopItems: []
  },
  'Well of Heaven': {
    name: 'Well of Heaven',
    weaponStyle: 'Thundercry Blade (Heavy Tanking)',
    passiveDescription: 'Boosts physical defense by 20% and provides Interruption Immunity.',
    preceptDescription: 'Cannot accumulate over 50,000 Coins weekly or friendly fire.',
    combatPassive: (stats) => ({
      defenseMult: 1.20,
      interruptionImmunity: true
    }),
    shopItems: [
      { name: 'Thundercry Blade Manual', price: 500, type: 'skill_book' },
      { name: 'Cold Iron Ore', price: 100, type: 'material' }
    ]
  },
  'Silver Needle': {
    name: 'Silver Needle',
    weaponStyle: 'Panacea Fan (Healing)',
    passiveDescription: 'Healing actions restore 20% more HP and converts 10% of damage dealt to health.',
    preceptDescription: 'Must perform healer duties and obtain community likes.',
    combatPassive: (stats) => ({
      healBoost: 1.20,
      lifesteal: 0.10
    }),
    shopItems: [
      { name: 'Panacea Fan Manual', price: 500, type: 'skill_book' },
      { name: 'Dried Dogwood Berries', price: 50, type: 'material' }
    ]
  },
  'Midnight Blades': {
    name: 'Midnight Blades',
    weaponStyle: 'Infernal Twinblades (Fast DPS)',
    passiveDescription: 'Increases critical strike chance by 10% and critical strike damage by 15%.',
    preceptDescription: 'Cannot flee from combat hunts or arena duels.',
    combatPassive: (stats) => ({
      critRateBonus: 10,
      critDamageBonus: 0.15
    }),
    shopItems: [
      { name: 'Infernal Twinblades Manual', price: 500, type: 'skill_book' },
      { name: 'Poison Attunement Stone', price: 200, type: 'material' }
    ]
  },
  'Nine Mortal Ways': {
    name: 'Nine Mortal Ways',
    weaponStyle: 'Mortal Rope Dart (Deception)',
    passiveDescription: 'Increases physical evasion by 15% and increases initial shield by 50.',
    preceptDescription: 'Must wear disguises and complete espionage.',
    combatPassive: (stats) => ({
      evasionBonus: 15,
      startingShield: 50
    }),
    shopItems: [
      { name: 'Mortal Rope Dart Manual', price: 500, type: 'skill_book' },
      { name: 'Blue Jade', price: 150, type: 'material' }
    ]
  },
  'Velvet Shade': {
    name: 'Velvet Shade',
    weaponStyle: 'Vernal Umbrella (Graceful DPS)',
    passiveDescription: 'Reduces shop prices by 15% and increases dodge rates by 10%.',
    preceptDescription: 'Must maintain active romantic bonds.',
    combatPassive: (stats) => ({
      evasionBonus: 10,
      shopDiscount: 0.15
    }),
    shopItems: [
      { name: 'Vernal Umbrella Manual', price: 500, type: 'skill_book' },
      { name: 'Silk Ribbon', price: 80, type: 'material' }
    ]
  },
  'Lone Cloud': {
    name: 'Lone Cloud',
    weaponStyle: 'Strategic Sword (Balanced DPS)',
    passiveDescription: 'Increases overall physical damage by 10% and unlocks Strategic stances.',
    preceptDescription: 'Must maintain single romantic bond and pass daily logic tests.',
    combatPassive: (stats) => ({
      damageMult: 1.10
    }),
    shopItems: [
      { name: 'Strategic Sword Manual', price: 500, type: 'skill_book' },
      { name: 'Ebon Iron', price: 250, type: 'material' }
    ]
  },
  'Raging Tides': {
    name: 'Raging Tides',
    weaponStyle: 'Heavenquaker Spear (Heavy AoE)',
    passiveDescription: 'Increases maximum Attack by 15% at the cost of 5% defense.',
    preceptDescription: 'Must maintain weekly alcohol intake.',
    combatPassive: (stats) => ({
      attackMult: 1.15,
      defenseMult: 0.95
    }),
    shopItems: [
      { name: 'Heavenquaker Spear Manual', price: 500, type: 'skill_book' },
      { name: 'Brewers Yeast', price: 40, type: 'material' }
    ]
  },
  'Masked Troupe': {
    name: 'Masked Troupe',
    weaponStyle: 'Unfettered Rope Dart (Control DPS)',
    passiveDescription: 'Increases Agility by 20% and grants a passive 10% speed debuff on target hits.',
    preceptDescription: 'Must register a stage name and roleplay.',
    combatPassive: (stats) => ({
      agilityMult: 1.20,
      onHitSlow: 10
    }),
    shopItems: [
      { name: 'Unfettered Rope Dart Manual', price: 500, type: 'skill_book' },
      { name: 'Cosmetic Fabric', price: 300, type: 'material' }
    ]
  }
};

export function getSect(name) {
  return SECTS[name] || SECTS['Sectless'];
}
