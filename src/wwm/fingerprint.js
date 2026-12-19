import { createHash } from 'node:crypto';

function normalizeRoleData(roleData) {
  if (roleData && typeof roleData === 'object' && roleData.data && typeof roleData.data === 'object') {
    const inner = roleData.data;
    if (
      inner.wearEquipsDetailed ||
      inner.wearEquips ||
      inner.kongfuMain !== undefined ||
      inner.passiveSlots ||
      inner.battleQs
    ) {
      return inner;
    }
  }
  return roleData && typeof roleData === 'object' ? roleData : {};
}

function cleanId(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

function sortedIds(values) {
  return values
    .map(cleanId)
    .filter((value) => value !== null)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function slotSort(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return String(a).localeCompare(String(b));
}

function extractAffixIds(exVo) {
  const list = Array.isArray(exVo?.baseAffixes) ? exVo.baseAffixes : [];
  const ids = [];
  for (const entry of list) {
    const details = Array.isArray(entry?.equipmentDetails) ? entry.equipmentDetails : Array.isArray(entry) ? entry : null;
    if (!details) continue;
    const id = cleanId(details[0]);
    if (id !== null) ids.push(id);
  }
  return ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function buildFingerprint(roleData) {
  const data = normalizeRoleData(roleData);

  const kongfu = sortedIds([data.kongfuMain, data.kongfuSub]);
  const passiveSlots = sortedIds(Array.isArray(data.passiveSlots) ? data.passiveSlots : []);

  const battleQs =
    data.battleQs && typeof data.battleQs === 'object' && !Array.isArray(data.battleQs)
      ? data.battleQs
      : {};
  const battleQValues = Object.keys(battleQs)
    .sort(slotSort)
    .map((key) => cleanId(battleQs[key]))
    .filter((value) => value !== null)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  const wearEquips = data.wearEquips && typeof data.wearEquips === 'object' ? data.wearEquips : {};
  const detailed =
    data.wearEquipsDetailed && typeof data.wearEquipsDetailed === 'object' ? data.wearEquipsDetailed : {};
  const slots = Array.from(new Set([...Object.keys(detailed), ...Object.keys(wearEquips)])).sort(slotSort);

  const gear = slots.map((slot) => {
    const detail = detailed[slot] && typeof detailed[slot] === 'object' ? detailed[slot] : {};
    const exVo = detail.exVo && typeof detail.exVo === 'object' ? detail.exVo : {};
    const itemId = cleanId(detail.no ?? exVo.no ?? wearEquips[slot]);
    return {
      slot: String(slot),
      itemId,
      affixIds: extractAffixIds(exVo),
    };
  });

  const canonical = JSON.stringify({
    kongfuMainSub: kongfu,
    passiveSlots,
    battleQs: battleQValues,
    gear,
  });

  return createHash('sha1').update(canonical).digest('hex');
}
