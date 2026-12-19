const SLOT_NAMES = {
  '1': 'Left Weapon',
  '2': 'Right Weapon',
  '3': 'Headgear',
  '4': 'Chest',
  '5': 'Greaves',
  '8': 'Bracers',
  '9': 'Archery Ring',
  '10': 'Ring',
  '11': 'Pendant',
  '21': 'Bow',
};

function normalizeRoleData(roleData) {
  if (roleData && typeof roleData === 'object' && roleData.data && typeof roleData.data === 'object') {
    const inner = roleData.data;
    if (inner.wearEquipsDetailed || inner.wearEquips) return inner;
  }
  return roleData && typeof roleData === 'object' ? roleData : {};
}

function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function slotSort(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return String(a).localeCompare(String(b));
}

function affixLabel(bundle, repoKey) {
  const fromGear = bundle?.gear?.affixes?.[repoKey]?.name;
  if (typeof fromGear === 'string' && fromGear.trim()) return fromGear;
  return repoKey;
}

function addStat(stats, repoKey, value) {
  if (!repoKey) return;
  stats[repoKey] = (stats[repoKey] || 0) + value;
}

export function mapGear(roleData, bundle) {
  const data = normalizeRoleData(roleData);
  const safeBundle = bundle && typeof bundle === 'object' ? bundle : {};
  const importMap = safeBundle.importMap && typeof safeBundle.importMap === 'object' ? safeBundle.importMap : {};
  const affixMap = safeBundle.affixMap && typeof safeBundle.affixMap === 'object' ? safeBundle.affixMap : {};
  const baseKeyMap =
    importMap.baseAttributeKeys && typeof importMap.baseAttributeKeys === 'object'
      ? importMap.baseAttributeKeys
      : {};

  const wearEquips = data.wearEquips && typeof data.wearEquips === 'object' ? data.wearEquips : {};
  const detailed =
    data.wearEquipsDetailed && typeof data.wearEquipsDetailed === 'object' ? data.wearEquipsDetailed : {};

  const stats = {};
  const gear = [];
  const unknown = [];
  const seenUnknown = new Set();

  const pushUnknown = (kind, id) => {
    const rawId = String(id);
    const key = `${kind}:${rawId}`;
    if (seenUnknown.has(key)) return;
    seenUnknown.add(key);
    unknown.push({ kind, id: rawId });
  };

  const slots = Array.from(new Set([...Object.keys(detailed), ...Object.keys(wearEquips)])).sort(slotSort);

  for (const slot of slots) {
    const detail = detailed[slot] && typeof detailed[slot] === 'object' ? detailed[slot] : {};
    const exVo = detail.exVo && typeof detail.exVo === 'object' ? detail.exVo : {};
    const slotKey = String(slot);
    const slotName = SLOT_NAMES[slotKey] || `Slot ${slotKey}`;
    const itemId = detail.no ?? exVo.no ?? wearEquips[slot] ?? null;
    const durability = Number.isFinite(Number(exVo.durability)) && exVo.durability !== undefined ? Number(exVo.durability) : null;

    const baseAttrs = [];
    const rawBaseAttrs =
      exVo.baseAttrs && typeof exVo.baseAttrs === 'object' && !Array.isArray(exVo.baseAttrs) ? exVo.baseAttrs : {};
    for (const [key, rawValue] of Object.entries(rawBaseAttrs)) {
      const value = num(rawValue, 0);
      const mapped = baseKeyMap[key];
      const repoKey = typeof mapped === 'string' && mapped ? mapped : null;
      const known = Boolean(repoKey);
      const label = known ? affixLabel(safeBundle, repoKey) : `Unrecognized stat (${key})`;
      if (known) addStat(stats, repoKey, value);
      else pushUnknown('stat', key);
      baseAttrs.push({ key, repoKey, label, value, known });
    }

    const affixes = [];
    const rawAffixes = Array.isArray(exVo.baseAffixes) ? exVo.baseAffixes : [];
    for (const entry of rawAffixes) {
      if (!entry || typeof entry !== 'object') continue;
      const details = Array.isArray(entry.equipmentDetails)
        ? entry.equipmentDetails
        : Array.isArray(entry)
          ? entry
          : null;
      if (!details || details.length === 0) continue;
      const affixId = details[0];
      if (affixId === undefined || affixId === null || affixId === '') continue;
      const value = num(details[1], 0);
      const rollQuality = details[2] !== undefined && details[2] !== null && Number.isFinite(Number(details[2]))
        ? Number(details[2])
        : null;
      const tier = details[3] !== undefined && details[3] !== null && Number.isFinite(Number(details[3]))
        ? Number(details[3])
        : null;
      const mapped = affixMap[String(affixId)] ?? affixMap[affixId];
      const repoKey = typeof mapped === 'string' && mapped ? mapped : null;
      const known = Boolean(repoKey);
      const flag = details[4];
      // Set/engrave effects use 29xxxx ids flagged false with a boolean value;
      // they are not stats and must stay visible without counting as unknowns.
      const isSetEffect = !known && flag === false && /^29\d{4}$/.test(String(affixId));
      const label = known
        ? affixLabel(safeBundle, repoKey)
        : isSetEffect
          ? `Set effect #${affixId}`
          : `Unrecognized affix (${affixId})`;
      if (known) addStat(stats, repoKey, value);
      else if (!isSetEffect) pushUnknown('affix', affixId);
      const affix = { affixId, repoKey, label, value, rollQuality, tier, known };
      if (isSetEffect) affix.kind = 'setEffect';
      affixes.push(affix);
    }

    gear.push({ slot: slotKey, slotName, itemId, durability, baseAttrs, affixes });
  }

  return { stats, gear, unknown };
}
