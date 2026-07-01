export const MYSTIC_SKILLS = {
  'Tai Chi': {
    name: 'Tai Chi',
    category: 'Puzzle',
    description: 'Pulls and hurls enemies for high physical damage. Sweeps leaves or creates ripples for fishing.',
    effect: (rank, tier) => ({
      damage: 80 + rank * 15 + tier * 50,
      utility: 'fishing_ripples'
    })
  },
  'Meridian Touch': {
    name: 'Meridian Touch',
    category: 'Puzzle',
    description: 'Freezes and immobilizes minor enemies, lowering defense. Activates ancient statues.',
    effect: (rank, tier) => ({
      debuffDef: 10 + rank * 2 + tier * 5,
      utility: 'activate_statues'
    })
  },
  'Celestial Seize': {
    name: 'Celestial Seize',
    category: 'Puzzle',
    description: 'Disarms target, redirecting their physical weapon stats. Pulls far chests during exploration.',
    effect: (rank, tier) => ({
      atkSteal: 5 + rank * 2 + tier * 4,
      utility: 'pull_chests'
    })
  },
  'Cloud Steps': {
    name: 'Cloud Steps',
    category: 'General',
    description: 'Aerial leap strike that drains target stun gauge. Traverses high gaps.',
    effect: (rank, tier) => ({
      stunDrain: 15 + rank * 3 + tier * 10,
      utility: 'traverse_gaps'
    })
  },
  'Golden Body': {
    name: 'Golden Body',
    category: 'Support',
    description: 'Grants an indestructible shield and boosts physical defense by 30%.',
    effect: (rank, tier) => ({
      shieldHP: 100 + rank * 20 + tier * 60,
      defBoost: 30
    })
  },
  'Glow of Fireflies': {
    name: 'Glow of Fireflies',
    category: 'Support',
    description: 'Illuminates dark caves, reducing exploration stamina costs by 20%.',
    effect: (rank, tier) => ({
      staminaSaving: 20 + rank * 0.5 + tier * 2,
      utility: 'illuminate_caves'
    })
  }
};

// Scholar Career Config
export const SCHOLAR_DEBATE_SKILLS = {
  'Nagging': {
    name: 'Nagging',
    power: 15,
    cooldown: 0,
    desc: 'Unrelenting minor complaints that chip away composure.'
  },
  'Ranting': {
    name: 'Ranting',
    power: 35,
    cooldown: 2,
    desc: 'Loud tirades that inflict high composure damage.'
  },
  'Rebuttal': {
    name: 'Rebuttal',
    power: 60,
    cooldown: 3,
    desc: 'Points out errors directly to crush composure and silence the target.'
  }
};

// Healer Triage Config
export const TRADITIONAL_REMEDIES = {
  'fever': 'Dried Dogwood Berries',
  'fracture': 'Bai Zhu',
  'poisoning': 'Panacea Leaves',
  'congestion': 'Blue Ginger'
};

export const SYMPTOM_DESCRIPTIONS = {
  'fever': 'Flushed face, high body temperature, sweating profusely.',
  'fracture': 'Severe swelling in limbs, unable to bear weight, visible bone bruising.',
  'poisoning': 'Purplish lips, rapid weakening pulse, nausea and dark veins.',
  'congestion': 'Shortness of breath, wheezing chest sounds, heavy coughing.'
};

export function getUpgradeCost(rank, tier) {
  // Upgrading costs scale based on rank and tier
  const gold = 100 * rank * tier;
  const iron = Math.max(1, Math.floor(rank * 0.5 + tier));
  return { gold, ebonIron: iron };
}
