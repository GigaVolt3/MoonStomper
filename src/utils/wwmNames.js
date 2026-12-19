// Shared Where Winds Meet name normalization. The official website is the
// source of truth for names; every other source (bot static lists, profile
// input, the where-builds-meet DPS site, the app, the wiki) is matched to it
// through nameKey(), which ignores case, spacing, punctuation, apostrophe
// styles, a trailing tier ("T3", "Tier 3") and Unicode width/compat forms.

const TIER_SUFFIX = /\s*(?:\(\s*)?(?:tier\s*\d+|t\d+)(?:\s*\))?\s*$/i;

// Trim and collapse whitespace; keeps the original spelling otherwise.
export function cleanName(value) {
  if (value === null || value === undefined || typeof value === 'object') return '';
  return String(value).normalize('NFKC').replace(/\s+/g, ' ').trim();
}

// Remove a trailing tier marker ("Evasive Charge T2" -> "Evasive Charge").
export function stripTier(value) {
  return cleanName(value).replace(TIER_SUFFIX, '').trim();
}

// Comparison key. Letters and digits of any script survive (Chinese names keep
// their characters); everything else is dropped, so "Rope-Dart", "rope dart"
// and "ROPE DART" share one key.
export function nameKey(value) {
  const s = stripTier(value)
    .toLowerCase()
    .replace(/[\u2018\u2019\u201B\u0060\u00B4']/g, '')
    .replace(/&/g, 'and');
  return s.replace(/[^\p{L}\p{N}]+/gu, '');
}

// Names that mean "nothing selected".
const EMPTY_KEYS = new Set(['', 'none', 'unknown', 'empty', 'na']);
export function isEmptyName(value) {
  return EMPTY_KEYS.has(nameKey(value));
}

// Placeholder labels the DPS site prints for ids it cannot name ("Inner 83",
// "Martial Art 20204", "Unknown #6"). They are never recorded as names.
const PLACEHOLDER = /^(?:inner(?:\s*way)?|martial(?:\s*art)?|kongfu|xinfa|skill|unknown)\s*#?\s*\d+$/i;
export function isPlaceholderName(value) {
  const s = stripTier(value);
  return !s || PLACEHOLDER.test(s) || /^unknown\b/i.test(s);
}

// Known alternative spellings, keyed by catalogue type. Values are the
// official names (base_school / kongfu / xinfa tables of the official site).
export const WWM_ALIASES = {
  sect: {
    'Sectless Wanderer': 'Sectless',
    'No Sect': 'Sectless',
    'Lone Cloud Sect': 'Lone Cloud',
    'Silver Needle Sect': 'Silver Needle',
    'Masked Troupe': 'The Masked Troupe',
    'Nine Mortal Sect': 'Nine Mortal Ways',
  },
  martial_art: {},
  inner_way: {},
  mystic_skill: {},
};

export const WWM_CATALOGUE_TYPES = ['sect', 'martial_art', 'inner_way', 'mystic_skill'];
