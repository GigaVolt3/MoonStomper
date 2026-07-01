// Wuxia Style Art Engine
export const PORTRAITS = {
  Sectless: 'https://i.imgur.com/8QkP4pW.png',
  'Well of Heaven': 'https://i.imgur.com/G4lEozR.png',
  'Silver Needle': 'https://i.imgur.com/0wA3CqC.png',
  'Midnight Blades': 'https://i.imgur.com/mU1x3Bq.png',
  'Nine Mortal Ways': 'https://i.imgur.com/QhXoO1M.png',
  'Velvet Shade': 'https://i.imgur.com/KzXjT0d.png',
  'Lone Cloud': 'https://i.imgur.com/x4Wl5pX.png',
  'Raging Tides': 'https://i.imgur.com/9wzQWjE.png',
  'Masked Troupe': 'https://i.imgur.com/3Qp5Sod.png'
};

export const ENEMY_PORTRAITS = {
  bandit: 'https://i.imgur.com/KzXjT0d.png',      // Velvet Shade style outlaw
  cultivator: 'https://i.imgur.com/QhXoO1M.png',  // Nine Mortal Ways corrupted practitioner
  wraith: 'https://i.imgur.com/G4lEozR.png',      // Well of Heaven ethereal phantom
  assassin: 'https://i.imgur.com/mU1x3Bq.png',    // Midnight Blades shadow assassin
  beast: 'https://i.imgur.com/9wzQWjE.png',       // Raging Tides tiger beast
  default: 'https://i.imgur.com/8QkP4pW.png'     // Landscaped background
};

export const WEAPON_ICONS = {
  Sword: '⚔️',
  Spear: '🔱',
  Fan: '🪭',
  Umbrella: '🌂',
  'Twin Blades': '⚔️',
  'Rope Dart': '🪢',
  Bow: '🏹'
};

export function getSectBanner(sectName) {
  return PORTRAITS[sectName] || PORTRAITS.Sectless;
}

export function getEnemyPortrait(enemyName) {
  const name = enemyName.toLowerCase();
  if (name.includes('bandit') || name.includes('marauder') || name.includes('scout') || name.includes('seventeen')) {
    return ENEMY_PORTRAITS.bandit;
  }
  if (name.includes('monk') || name.includes('disciple') || name.includes('lord') || name.includes('cultivator')) {
    return ENEMY_PORTRAITS.cultivator;
  }
  if (name.includes('wraith') || name.includes('phantom') || name.includes('ghost')) {
    return ENEMY_PORTRAITS.wraith;
  }
  if (name.includes('assassin') || name.includes('servant') || name.includes('ying')) {
    return ENEMY_PORTRAITS.assassin;
  }
  if (name.includes('beast') || name.includes('tiger') || name.includes('fighter')) {
    return ENEMY_PORTRAITS.beast;
  }
  return ENEMY_PORTRAITS.default;
}

export function getWeaponIcon(weaponType) {
  return WEAPON_ICONS[weaponType] || '🗡️';
}

export function generateArtPrompt(subject) {
  // Generates high quality wuxia art prompt
  return `Ancient Chinese fantasy Wuxia artwork, ${subject}, high quality RPG portrait, mystical Qi energy glow, majestic ancient atmosphere, highly detailed, 4k, optimized game art.`;
}
