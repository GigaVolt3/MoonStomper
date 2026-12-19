function normalizeRoleData(roleData) {
  if (roleData && typeof roleData === 'object' && roleData.data && typeof roleData.data === 'object') {
    const inner = roleData.data;
    if (
      inner.kongfuMain !== undefined ||
      inner.kongfuSub !== undefined ||
      inner.passiveSlots ||
      inner.battleQs ||
      inner.wearEquipsDetailed
    ) {
      return inner;
    }
  }
  return roleData && typeof roleData === 'object' ? roleData : {};
}

function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactName(value) {
  return normalizeName(value).replace(/\s+/g, '');
}

function tokensOf(value) {
  const norm = normalizeName(value);
  return norm ? norm.split(/\s+/).filter(Boolean) : [];
}

export function jaroWinkler(a, b) {
  const s1 = String(a ?? '');
  const s2 = String(b ?? '');
  if (s1 === s2) return 1;
  if (!s1.length || !s2.length) return 0;
  const matchDistance = Math.max(Math.floor(Math.max(s1.length, s2.length) / 2) - 1, 0);
  const s1Matches = new Array(s1.length).fill(false);
  const s2Matches = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i += 1) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, s2.length);
    for (let j = start; j < end; j += 1) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches += 1;
      break;
    }
  }
  if (matches === 0) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i += 1) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k += 1;
    if (s1[i] !== s2[k]) t += 1;
    k += 1;
  }
  const transpositions = t / 2;
  const jaro = (matches / s1.length + matches / s2.length + (matches - transpositions) / matches) / 3;
  let prefix = 0;
  const maxPrefix = Math.min(4, s1.length, s2.length);
  while (prefix < maxPrefix && s1[prefix] === s2[prefix]) prefix += 1;
  return Math.min(1, jaro + prefix * 0.1 * (1 - jaro));
}

function tokenOverlap(a, b) {
  const ta = tokensOf(a);
  const tb = tokensOf(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const setA = new Set(ta);
  const setB = new Set(tb);
  let shared = 0;
  for (const token of setA) if (setB.has(token)) shared += 1;
  return (2 * shared) / (setA.size + setB.size);
}

export function nameSimilarity(a, b) {
  const normA = normalizeName(a);
  const normB = normalizeName(b);
  if (!normA || !normB) return 0;
  if (normA === normB || compactName(a) === compactName(b)) return 1;
  const jw = Math.max(jaroWinkler(normA, normB), jaroWinkler(compactName(a), compactName(b)));
  const overlap = tokenOverlap(a, b);
  return Math.max(0, Math.min(1, 0.65 * jw + 0.35 * overlap));
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function buildReverseMaps(profileMap) {
  const martialByKey = new Map();
  const martialByName = new Map();
  const arts = asObject(profileMap.martialArts);
  for (const [id, entry] of Object.entries(arts)) {
    if (!entry || typeof entry !== 'object') continue;
    const key = entry.weapon || entry.key || entry.repoKey || null;
    const name = entry.name || key || String(id);
    if (key) martialByKey.set(compactName(key), { key, name, id });
    martialByName.set(compactName(name), { key, name, id });
  }
  return { martialByKey, martialByName };
}

function resolveMartialArt(id, profileMap) {
  if (id === undefined || id === null || id === '') return { id: id ?? null, name: 'Unrecognized', key: null };
  const entry = asObject(profileMap.martialArts)[String(id)];
  if (entry && typeof entry === 'object') {
    const key = entry.weapon || entry.key || entry.repoKey || null;
    const name = entry.name || key || `Unrecognized (${id})`;
    return { id, name, key };
  }
  return { id, name: `Unrecognized (${id})`, key: null };
}

function resolveInnerWay(id, profileMap) {
  if (id === undefined || id === null || id === '') return { id: id ?? null, name: 'Unrecognized', key: null };
  const entry = asObject(profileMap.innerWays)[String(id)];
  if (entry && typeof entry === 'object') {
    const key = entry.innerWay || entry.key || entry.weapon || entry.repoKey || null;
    const name = entry.name || key || `Unrecognized (${id})`;
    return { id, name, key };
  }
  return { id, name: `Unrecognized (${id})`, key: null };
}

function resolveMysticSkill(id, profileMap) {
  if (id === undefined || id === null || id === '') return { id: id ?? null, name: 'Unrecognized', key: null };
  const maps = [profileMap.mysticSkills, profileMap.mystic, profileMap.qishu].map(asObject);
  for (const map of maps) {
    const entry = map[String(id)];
    if (entry && typeof entry === 'object') {
      const key = entry.key || entry.skill || entry.mystic || entry.mysticSkill || entry.repoKey || null;
      const name = entry.name || key || `Unrecognized (${id})`;
      return { id, name, key };
    }
  }
  return { id, name: `Unrecognized (${id})`, key: null };
}

function slotSort(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return String(a).localeCompare(String(b));
}

function buildMartialEntries(build, profileMap, reverse) {
  const raw = build?.raw && typeof build.raw === 'object' ? build.raw : {};
  const list = Array.isArray(raw.martialArts) ? raw.martialArts : [];
  const entries = [];
  for (const item of list) {
    let key = null;
    let name = null;
    if (item && typeof item === 'object') {
      const rawVal = item.weapon ?? item.key ?? item.id ?? item.name ?? null;
      if (rawVal !== null) {
        const idEntry = asObject(profileMap.martialArts)[String(rawVal)];
        if (idEntry && typeof idEntry === 'object') {
          key = idEntry.weapon || idEntry.key || null;
          name = idEntry.name || key;
        } else {
          const compact = compactName(rawVal);
          const found = reverse.martialByKey.get(compact) || reverse.martialByName.get(compact);
          if (found) {
            key = found.key;
            name = found.name;
          } else {
            key = String(item.key ?? item.weapon ?? rawVal);
            name = String(item.name ?? key);
          }
        }
      }
      if (!name && item.name) name = String(item.name);
    } else if (typeof item === 'string' && item.trim()) {
      const rawVal = item.trim();
      const idEntry = asObject(profileMap.martialArts)[rawVal];
      if (idEntry && typeof idEntry === 'object') {
        key = idEntry.weapon || idEntry.key || null;
        name = idEntry.name || key;
      } else {
        const compact = compactName(rawVal);
        const found = reverse.martialByKey.get(compact) || reverse.martialByName.get(compact);
        if (found) {
          key = found.key;
          name = found.name;
        } else {
          // Builds normally store repo keys; fall back to the raw key/name as-is.
          key = rawVal;
          name = rawVal;
        }
      }
    }
    if (key || name) entries.push({ key, name: name || key });
  }
  return entries;
}

function buildInnerWayKeys(build) {
  const raw = build?.raw && typeof build.raw === 'object' ? build.raw : {};
  const setup = raw.setup && typeof raw.setup === 'object' ? raw.setup : {};
  const list = Array.isArray(setup.innerWays) ? setup.innerWays : [];
  const keys = [];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') keys.push(item);
    else if (typeof item === 'object') {
      const key = item.innerWay ?? item.key ?? item.innerWayKey ?? item.name ?? null;
      if (typeof key === 'string' && key) keys.push(key);
    }
  }
  return keys;
}

function pairSimilarity(userArt, buildArt) {
  const candidatesA = [userArt.name, userArt.key].filter((v) => typeof v === 'string' && v.trim());
  const candidatesB = [buildArt.name, buildArt.key].filter((v) => typeof v === 'string' && v.trim());
  let best = 0;
  for (const a of candidatesA) {
    for (const b of candidatesB) {
      best = Math.max(best, nameSimilarity(a, b));
    }
  }
  return best;
}

function martialFuzzyScore(userArts, buildArts) {
  const activeUser = userArts.filter((art) => (art.name && !art.name.startsWith('Unrecognized')) || art.key);
  if (activeUser.length === 0 || buildArts.length === 0) return 0;
  let total = 0;
  for (const art of activeUser) {
    let best = 0;
    for (const buildArt of buildArts) best = Math.max(best, pairSimilarity(art, buildArt));
    total += best;
  }
  return total / activeUser.length;
}

function findPathId(build, paths) {
  if (!build) return null;
  for (const [pathId, pathRaw] of Object.entries(asObject(paths))) {
    if (!pathRaw || typeof pathRaw !== 'object') continue;
    if (
      (build.group && pathRaw.buildGroup === build.group) ||
      pathRaw.defaultBuild === build.id ||
      (Array.isArray(pathRaw.graduated) && pathRaw.graduated.includes(build.id)) ||
      (build.group && pathId === build.group)
    ) {
      return pathId;
    }
  }
  return null;
}

function emptyResult(martialMain, martialSub, innerWays, mysticSkills, candidates) {
  return {
    buildId: null,
    buildName: null,
    pathId: null,
    confidence: 0,
    method: 'none',
    martialMain,
    martialSub,
    innerWays,
    mysticSkills,
    candidates,
  };
}

export function matchBuild(roleData, bundle) {
  const data = normalizeRoleData(roleData);
  const safeBundle = bundle && typeof bundle === 'object' ? bundle : {};
  const profileMap = asObject(safeBundle.profileMap);
  const reverse = buildReverseMaps(profileMap);

  const martialMain = resolveMartialArt(data.kongfuMain, profileMap);
  const martialSub = resolveMartialArt(data.kongfuSub, profileMap);
  const passiveSlots = Array.isArray(data.passiveSlots) ? data.passiveSlots : [];
  const innerWays = passiveSlots.map((id) => resolveInnerWay(id, profileMap));

  const battleQs = asObject(data.battleQs);
  const mysticSkills = Object.keys(battleQs)
    .sort(slotSort)
    .map((slot) => resolveMysticSkill(battleQs[slot], profileMap));

  const userArts = [martialMain, martialSub];
  const userKeys = userArts
    .map((art) => (art.key ? compactName(art.key) : ''))
    .filter(Boolean)
    .sort();
  const userNames = userArts
    .map((art) => (art.name && !art.name.startsWith('Unrecognized') ? compactName(art.name) : ''))
    .filter(Boolean)
    .sort();
  const userInnerKeys = innerWays
    .map((way) => (way.key ? compactName(way.key) : ''))
    .filter(Boolean);

  const builds = Array.isArray(safeBundle.builds) ? safeBundle.builds : [];
  const evaluated = [];

  for (const build of builds) {
    if (!build || typeof build !== 'object') continue;
    const buildId = String(build.id ?? build.raw?.id ?? '');
    if (!buildId) continue;
    const buildName = String(build.name ?? build.raw?.name ?? buildId);
    const buildArts = buildMartialEntries(build, profileMap, reverse);
    const buildKeys = buildArts
      .map((art) => (art.key ? compactName(art.key) : ''))
      .filter(Boolean)
      .sort();
    const buildNames = buildArts
      .map((art) => (art.name ? compactName(art.name) : ''))
      .filter(Boolean)
      .sort();

    const exactId = userKeys.length > 0 && buildKeys.length === userKeys.length && userKeys.every((k, i) => k === buildKeys[i]);
    const exactName =
      !exactId &&
      userNames.length > 0 &&
      buildNames.length === userNames.length &&
      userNames.every((n, i) => n === buildNames[i]);
    const fuzzy = exactId || exactName ? 1 : martialFuzzyScore(userArts, buildArts);

    let method = 'none';
    if (exactId) method = 'id';
    else if (exactName) method = 'name';
    else if (fuzzy >= 0.85) method = 'fuzzy';

    const martialScore = exactId || exactName ? 1 : fuzzy;

    const buildInnerKeys = buildInnerWayKeys(build).map(compactName).filter(Boolean);
    let innerScore;
    if (userInnerKeys.length === 0) innerScore = 0.5;
    else if (buildInnerKeys.length === 0) innerScore = 0;
    else {
      const buildSet = new Set(buildInnerKeys);
      const matched = userInnerKeys.filter((key) => buildSet.has(key)).length;
      innerScore = matched / userInnerKeys.length;
    }

    const score = Math.max(0, Math.min(1, 0.8 * martialScore + 0.2 * innerScore));
    evaluated.push({
      build,
      buildId,
      buildName,
      method,
      score,
      confidence: Math.round(score * 10000) / 10000,
    });
  }

  evaluated.sort((a, b) => b.confidence - a.confidence || a.buildId.localeCompare(b.buildId));
  const toCandidate = (entry) => ({
    id: entry.buildId,
    name: entry.buildName,
    confidence: entry.confidence,
  });
  const topFallback = () => evaluated.slice(0, 5).map(toCandidate);

  const best = evaluated.find((entry) => entry.method !== 'none');
  if (!best) {
    return emptyResult(martialMain, martialSub, innerWays, mysticSkills, topFallback());
  }

  const paths = asObject(safeBundle.paths);
  const pathId = findPathId(best.build, paths);
  let candidates = topFallback();
  if (pathId) {
    const pathRaw = asObject(paths[pathId]);
    const bestGroup = best.build?.group || pathRaw.buildGroup || null;
    const pathArtIds = [
      pathRaw.defaultBuild,
      ...(Array.isArray(pathRaw.graduated) ? pathRaw.graduated : []),
      ...(Array.isArray(pathRaw.builds) ? pathRaw.builds : []),
    ].filter((v) => typeof v === 'string' && v);
    const isSamePath = (entry) => {
      if (entry.buildId === best.buildId) return true;
      const b = entry.build;
      if (bestGroup && b?.group === bestGroup) return true;
      if (pathArtIds.includes(entry.buildId)) return true;
      return findPathId(b, paths) === pathId;
    };
    const samePath = evaluated.filter(isSamePath);
    const otherTop = evaluated.filter((entry) => !isSamePath(entry)).slice(0, 5);
    candidates = [...samePath, ...otherTop]
      .sort((a, b) => b.confidence - a.confidence || a.buildId.localeCompare(b.buildId))
      .map(toCandidate);
  }

  return {
    buildId: best.buildId,
    buildName: best.buildName,
    pathId,
    confidence: best.confidence,
    method: best.method,
    martialMain,
    martialSub,
    innerWays,
    mysticSkills,
    candidates,
  };
}
