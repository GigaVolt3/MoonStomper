export const ENGINE_VERSION = 'wwm-dps-1.1.0';

const BASE_CHARACTER_STATS = {
  minPhys: 263,
  maxPhys: 505,
  precision: 0.65,
};
const BASE_CRIT_DMG_BONUS = 0.35;
const BASE_AFFINITY_DMG_BONUS = 0.2;

// Standard level-100 target dummy.
const TARGET_DUMMY = {
  level: 100,
  defense: 500,
  physicalResistance: 0,
};

const WEAPON_FAMILY_STATS = {
  moblade: 'moBladeDmgBoost',
  hengblade: 'hengBladeDmgBoost',
  spear: 'spearDmgBoost',
  gauntlet: 'gauntletDmgBoost',
  sword: 'swordDmgBoost',
  fan: 'fanDmgBoost',
  umbrella: 'umbrellaDmgBoost',
  ropedart: 'ropeDartDmgBoost',
  dualblades: 'dualBladesDmgBoost',
  ribbonanddrum: 'ribbonAndDrumDmgBoost',
};

const ROTATION_FALLBACK_HITS = 1;
const ROTATION_FALLBACK_SECONDS = 1;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finite(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function emptyBreakdown() {
  return {
    critRate: 0,
    affinityRate: 0,
    abrasionRate: 0,
    normalRate: 0,
    penetrationMult: 0,
    dmgBonus: 0,
    avgHit: 0,
    rotationSeconds: 0,
  };
}

function fail(reason, notes = []) {
  return { dps: null, reason, breakdown: emptyBreakdown(), notes };
}

export function penetrationMultiplier(penetration, resistance = 0) {
  const gap = finite(resistance) - finite(penetration);
  if (gap <= 0) return 1 - gap / 200;
  if (gap <= 75) return 1 - gap / 100;
  return 100 / (100 + 4 * gap);
}

function compact(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function buildDefaults(build) {
  const raw = asObject(build?.raw);
  const gearByTier = asObject(raw.gearByTier);
  const tiers = Object.keys(gearByTier)
    .map((key) => ({ key, n: Number(key) }))
    .filter((entry) => Number.isFinite(entry.n))
    .sort((a, b) => a.n - b.n);
  const tierKey = tiers.length > 0 ? tiers[tiers.length - 1].key : Object.keys(gearByTier)[0];
  const gear = tierKey ? asObject(gearByTier[tierKey]) : {};
  const defaults = {};
  const add = (key, value) => {
    if (typeof key !== 'string' || !key) return;
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    defaults[key] = (defaults[key] || 0) + n;
  };
  for (const part of Object.values(gear)) {
    if (!part || typeof part !== 'object') continue;
    const baseAffix = asObject(part.baseAffix);
    if (baseAffix.key) add(baseAffix.key, baseAffix.value);
    if (Array.isArray(part.additionalAffixes)) {
      for (const affix of part.additionalAffixes) {
        const a = asObject(affix);
        if (a.key) add(a.key, a.value);
      }
    }
    const attunement = asObject(part.attunement);
    if (attunement.key) add(attunement.key, attunement.value);
  }
  return { tier: tierKey || null, stats: defaults };
}

function findPathForBuild(build, match, bundle) {
  const paths = asObject(bundle?.paths);
  if (match?.pathId && paths[match.pathId]) return { pathId: match.pathId, path: asObject(paths[match.pathId]) };
  for (const [pathId, pathRaw] of Object.entries(paths)) {
    const p = asObject(pathRaw);
    if (
      (build.group && p.buildGroup === build.group) ||
      p.defaultBuild === build.id ||
      (Array.isArray(p.graduated) && p.graduated.includes(build.id)) ||
      (build.group && pathId === build.group)
    ) {
      return { pathId, path: p };
    }
  }
  return { pathId: null, path: {} };
}

function resolveRotation(build, match, bundle) {
  const rotations = asObject(bundle?.rotations);
  const { path } = findPathForBuild(build, match, bundle);
  const rawBuild = asObject(build?.raw);
  const rotationName =
    (typeof path.defaultRotation === 'string' && path.defaultRotation) ||
    (typeof rawBuild.defaultRotation === 'string' && rawBuild.defaultRotation) ||
    (typeof rawBuild.rotation === 'string' && rawBuild.rotation) ||
    null;
  const group = build.group || path.buildGroup || null;
  const keys = Object.keys(rotations);

  let rotationKey = null;
  if (rotationName) {
    const directCandidates = [];
    if (group) directCandidates.push(`${group}/${rotationName}`);
    directCandidates.push(rotationName);
    directCandidates.push(`data/rotation/${group ? `${group}/` : ''}${rotationName}`, `data/rotation/${rotationName}`);
    for (const candidate of directCandidates) {
      if (rotations[candidate]) {
        rotationKey = candidate;
        break;
      }
    }
    if (!rotationKey) {
      rotationKey =
        keys.find((key) => group && key.startsWith(`${group}/`) && key.endsWith(`/${rotationName}`)) ||
        keys.find((key) => key === `${group}/${rotationName}` || key.endsWith(`/${rotationName}`)) ||
        null;
    }
  }
  if (!rotationKey && group) {
    rotationKey = keys.find((key) => key.startsWith(`${group}/`)) || null;
  }

  const raw = rotationKey ? asObject(rotations[rotationKey]) : null;
  const steps = Array.isArray(raw?.steps) ? raw.steps : [];
  const skillSteps = steps.filter(
    (step) => step && typeof step === 'object' && (step.type === 'skill' || typeof step.skill === 'string'),
  );

  if (raw && skillSteps.length > 0) {
    const mist = asObject(bundle?.mystic);
    let seconds = 0;
    const explicitDuration = finite(raw.duration ?? raw.rotationSeconds, 0);
    if (explicitDuration > 0) {
      seconds = explicitDuration;
    } else {
      for (const step of skillSteps) {
        const explicitStep = finite(step.duration, 0);
        if (explicitStep > 0) {
          seconds += explicitStep;
          continue;
        }
        const skillRaw = asObject(mist[step.skill]);
        const castTime = finite(step.castTime ?? skillRaw.castTime, 0);
        seconds += castTime > 0 ? castTime : 1;
      }
    }
    if (Number.isFinite(seconds) && seconds > 0) {
      return {
        parsed: true,
        key: rotationKey,
        hits: skillSteps.length,
        seconds,
        note: `Rotation parsed from ${rotationKey}: ${skillSteps.length} skill casts over ${seconds.toFixed(2)}s (estimated duration).`,
      };
    }
  }

  return {
    parsed: false,
    key: rotationKey,
    hits: ROTATION_FALLBACK_HITS,
    seconds: ROTATION_FALLBACK_SECONDS,
    note: 'Rotation data unavailable; using 1-hit/sec fallback.',
  };
}

function collectWeaponFamilies(build, match, bundle) {
  const profileMap = asObject(bundle?.profileMap);
  const profileArts = asObject(profileMap.martialArts);
  const profileByKey = new Map();
  const profileIdByKey = new Map();
  for (const [id, entry] of Object.entries(profileArts)) {
    if (!entry || typeof entry !== 'object') continue;
    const key = entry.weapon || entry.key || null;
    if (key) {
      profileByKey.set(compact(key), entry.name || key);
      profileIdByKey.set(compact(key), id);
    }
  }

  const rawMartialArts = asObject(bundle?.martialArts);
  const familyByName = new Map();
  const familyByFileStem = new Map();
  for (const [stem, raw] of Object.entries(rawMartialArts)) {
    if (!raw || typeof raw !== 'object') continue;
    if (typeof raw.weapon === 'string') {
      if (typeof raw.name === 'string') familyByName.set(compact(raw.name), raw.weapon);
      familyByFileStem.set(compact(stem), raw.weapon);
    }
  }

  const candidateNames = [];
  const rawBuildArts = Array.isArray(build?.raw?.martialArts) ? build.raw.martialArts : [];
  for (const item of rawBuildArts) {
    if (typeof item === 'string') candidateNames.push(item);
    else if (item && typeof item === 'object') {
      if (typeof item.name === 'string') candidateNames.push(item.name);
      if (typeof item.weapon === 'string') candidateNames.push(item.weapon);
    }
  }
  for (const art of [match?.martialMain, match?.martialSub]) {
    if (!art) continue;
    if (typeof art.name === 'string') candidateNames.push(art.name);
    if (typeof art.key === 'string') candidateNames.push(art.key);
  }

  const families = new Set();
  const visit = (value) => {
    const c = compact(value);
    if (!c) return;
    const profileName = profileByKey.get(c);
    if (profileName && familyByName.has(compact(profileName))) {
      families.add(familyByName.get(compact(profileName)));
      return;
    }
    if (familyByName.has(c)) {
      families.add(familyByName.get(c));
      return;
    }
    if (familyByFileStem.has(c)) {
      families.add(familyByFileStem.get(c));
      return;
    }
    const profileId = profileIdByKey.get(c);
    if (profileId) {
      const entry = asObject(profileArts[profileId]);
      const name = typeof entry.name === 'string' ? entry.name : '';
      if (name && familyByName.has(compact(name))) families.add(familyByName.get(compact(name)));
    }
  };
  for (const name of candidateNames) visit(name);

  return families;
}

export function estimateDps(input) {
  try {
    const args = asObject(input);
    const { match, bundle } = args;
    const buildId = args.buildId ?? match?.buildId ?? null;

    if (!buildId) {
      return fail('Unmatched build (Custom build): no matching repo build');
    }

    const builds = Array.isArray(bundle?.builds) ? bundle.builds : [];
    const build = builds.find((b) => b && (b.id === buildId || b.raw?.id === buildId));
    if (!build) {
      return fail(`Build ${buildId} not found in bundle`);
    }

    if (!args.stats || typeof args.stats !== 'object' || Array.isArray(args.stats)) {
      return fail('Missing mapped gear stats');
    }

    const userStats = {};
    for (const [key, value] of Object.entries(args.stats)) {
      if (Number.isFinite(Number(value))) userStats[key] = Number(value);
    }

    const defaults = buildDefaults(build);
    const effective = {};
    const fallbackKeys = [];
    const allKeys = new Set([...Object.keys(userStats), ...Object.keys(defaults.stats), ...Object.keys(BASE_CHARACTER_STATS)]);
    for (const key of allKeys) {
      const hasUser = Object.prototype.hasOwnProperty.call(userStats, key);
      const hasDefault = Object.prototype.hasOwnProperty.call(defaults.stats, key);
      let chosen = 0;
      if (hasUser) chosen = userStats[key];
      else if (hasDefault) {
        chosen = defaults.stats[key];
        if (!(key in BASE_CHARACTER_STATS)) fallbackKeys.push(key);
      }
      effective[key] = (BASE_CHARACTER_STATS[key] || 0) + chosen;
    }

    const minAtk = finite(effective.minPhys, 0);
    const maxAtk = Math.max(finite(effective.maxPhys, 0), minAtk);
    if (!(minAtk > 0) && !(maxAtk > 0)) {
      return fail('Missing attack stats (minPhys/maxPhys)');
    }

    const precision = clamp(finite(effective.precision, BASE_CHARACTER_STATS.precision), 0.05, 1);
    const affinityRate = clamp(finite(effective.affinity, 0) + finite(effective.directAffinity, 0), 0, 1);
    const critRaw = finite(effective.crit, 0) + finite(effective.directCrit, 0);
    const critRate = clamp(critRaw * precision, 0, 1);
    const abrasionRate = Math.max(0, (1 - precision) * (1 - affinityRate));
    const normalRate = Math.max(0, 1 - abrasionRate - affinityRate - critRate);

    const critBonus = clamp(BASE_CRIT_DMG_BONUS + finite(effective.critDmgBonus, 0), 0.35, 1.5);
    const affinityBonus = clamp(BASE_AFFINITY_DMG_BONUS + finite(effective.affinityDmgBonus, 0), 0.2, 1.3);
    const abrasionBonus = finite(effective.abrasionDmgBonus, 0);

    const penetrationMult = penetrationMultiplier(
      finite(effective.physicalPenetration, 0),
      TARGET_DUMMY.physicalResistance,
    );

    let bonusSum = finite(effective.allMartialArts, 0) + finite(effective.vsBossDmg, 0) + finite(effective.dmgBonus, 0);
    const families = collectWeaponFamilies(build, match, bundle);
    const usedArtKeys = new Set();
    for (const family of families) {
      const statKey = WEAPON_FAMILY_STATS[compact(family)];
      if (statKey && !usedArtKeys.has(statKey)) {
        usedArtKeys.add(statKey);
        bonusSum += finite(effective[statKey], 0);
      }
    }
    const dmgBonus = 1 + bonusSum;

    const avgAtk = (minAtk + maxAtk) / 2;
    const hit = (attack) =>
      Math.max(0, Math.max(attack - TARGET_DUMMY.defense, 0.1 * minAtk)) * penetrationMult * dmgBonus;

    const abrasionHit = hit(minAtk) * (1 + abrasionBonus);
    const normalHit = hit(avgAtk);
    const critHit = hit(avgAtk) * (1 + critBonus);
    const affinityHit = hit(maxAtk) * (1 + affinityBonus);

    const avgHit =
      abrasionRate * abrasionHit +
      normalRate * normalHit +
      critRate * critHit +
      affinityRate * affinityHit;

    const rotation = resolveRotation(build, match, bundle);
    const rotationSeconds = rotation.seconds;
    const dps = (avgHit * rotation.hits) / rotationSeconds;
    if (!Number.isFinite(dps)) {
      return fail('DPS calculation produced a non-finite value');
    }

    const notes = [rotation.note];
    if (fallbackKeys.length > 0) {
      notes.push(`Missing stats filled from matched build defaults (tier ${defaults.tier ?? 'unknown'}): ${fallbackKeys.sort().join(', ')}.`);
    }

    return {
      dps,
      breakdown: {
        critRate,
        affinityRate,
        abrasionRate,
        normalRate,
        penetrationMult,
        dmgBonus,
        avgHit,
        rotationSeconds,
      },
      notes,
    };
  } catch (err) {
    return fail(`DPS engine error: ${err?.message || err}`);
  }
}
