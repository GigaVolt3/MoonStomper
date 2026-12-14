import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { tuneSharp } from '../utils/nativeMemory.js';

tuneSharp(sharp);

// ---------------------------------------------------------------------------
// Guild screenshot extractor (library-only, no Groq / no cloud OCR).
//
// Pipeline optimized for a limited-memory server:
//   validate template -> header/footer strips -> ONE table OCR pass (word
//   boxes) -> ONE right-card OCR pass -> targeted fallbacks only on flagged
//   cells (digit crops, inverted badge, lazy CJK name crops) -> stitch by
//   fragment position -> registry name matching.
// One Tesseract worker per image batch, terminated at the end. Calls are
// serialized through an internal chain so two screenshots never OCR at once.
//
// Template coordinates are fractions of image width/height, calibrated from
// the PC landscape guild page (1920x1080 sample). Mobile portrait needs its
// own profile. Screenshots are not rejected by aspect ratio; calibration
// locates the page from on-screen anchors and required rows must be readable.
// ---------------------------------------------------------------------------

export const KNOWN_POSITIONS = [
  'Guild Steward',
  'Vice Master',
  'Jungle Ruler',
  'Army Breaker',
  'Architect',
  'Unrivaled Might',
  'Members',
  'Apprentice',
];

export const GUILD_PAGE_TEMPLATE = {
  name: 'pc_landscape_v1',
  // Nominal range for the fixed layout. Outside it (or when the header is not
  // where expected) the layout is calibrated from on-screen anchors instead.
  aspectMin: 1.45,
  aspectMax: 2.0,
  hardAspectMin: 1.15,
  hardAspectMax: 2.9,
  minWidth: 80,
  // Anchor positions in the reference layout (full-image fractions) used to
  // fit an affine map when the screenshot has a different resolution/aspect.
  anchors: { nameX: 0.1189, levelX: 0.2817, onlineX: 0.3354, statusX: 0.3719, headerY: 0.1494, uidY: 0.9775, refAspect: 1917 / 1198, refW: 1917, refH: 1198, card: { x: 0.6826, personalY: 0.3418, highestY: 0.8372 } },
  // Table header strip and footer strip (full-image fractions).
  // Tall enough for the three-line "Last / Week's / Activity" cell: a tighter
  // strip clipped "Last" and "Activity" and rejected valid screenshots.
  headerRect: { x: 0.064, y: 0.116, w: 0.569, h: 0.072 },
  footerRect: { x: 0.064, y: 0.836, w: 0.22, h: 0.05 },
  // Bottom-left "ID:0019608928" - screenshot owner's in-game UID.
  uidRect: { x: 0.002, y: 0.972, w: 0.09, h: 0.026 },
  // Table body. Crop starts after the avatar column to drop avatar noise and
  // the floating overlay tag seen in samples.
  tableRect: { x: 0.098, y: 0.18, w: 0.534, h: 0.632 },
  headerBottom: 0.18,
  rowCount: 8,
  // Column zones (full-image fractions) used for digit/anchor fallbacks.
  columns: {
    name: { x: 0.112, w: 0.080 },
    badge: { x: 0.19, w: 0.085 },
    level: { x: 0.275, w: 0.045 },
    status: { x: 0.325, w: 0.075 },
    activity: { x: 0.412, w: 0.068 },
    clears: { x: 0.503, w: 0.055 },
  },
  // Darkness probe strip inside the empty tail of each row (selected row is
  // dark across the full table width).
  selectedProbe: { x: 0.56, w: 0.06 },
  // Right player card.
  cardRect: { x: 0.672, y: 0.128, w: 0.265, h: 0.755 },
  cardBadge: { x: 0.860, y: 0.228, w: 0.072, h: 0.040 },
  // Player name on the card banner (left of the position badge).
  cardName: { x: 0.738, y: 0.228, w: 0.118, h: 0.040 },
};

const CARD_LABELS = [
  // [normalized token sequence, field, type]
  [['weekly', 'treasure', 'tokens'], 'weekly_treasure_tokens', 'int'],
  [['total', 'treasure', 'tokens'], 'total_treasure_tokens', 'int'],
  [['last', 'weeks', 'clears'], 'last_week_clears', 'int'],
  [['skyward', 'bond'], 'skyward_bond', 'string'],
  [['highest', 'floor'], 'highest_floor', 'int'],
  [['days', 'joined'], 'days_joined', 'days'],
  [['weekly', 'activity'], 'weekly_activity_current', 'int'],
  [['weekly', 'clears'], 'weekly_clears', 'int'],
  [['region'], 'region', 'string'],
  [['language'], 'language', 'string'],
];
// Longest label first so "weekly treasure tokens" wins over "weekly ...".
CARD_LABELS.sort((a, b) => b[0].length - a[0].length);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function toPixelRect(spec, width, height) {
  const left = clamp(Math.floor(spec.x * width), 0, width - 1);
  const top = clamp(Math.floor(spec.y * height), 0, height - 1);
  const w = clamp(Math.round(spec.w * width), 1, width - left);
  const h = clamp(Math.round(spec.h * height), 1, height - top);
  return { left, top, width: w, height: h };
}


// Fit an x/y affine map from on-screen anchors ("Name"/"Level"/"Status" header
// words, bottom-left UID line) and re-project every template rect through it.
// Returns null when the anchors are not found or look implausible.
export function deriveCalibratedTemplate(base, topWords, bottomWords, W, H) {
  const A = base.anchors;
  if (!A) return null;
  const pick = (re) => {
    const hits = (topWords || []).filter((w) => re.test(String(w.text).replace(/[^A-Za-z]/g, '')) && w.y0 / H < 0.65);
    // Header row is the topmost occurrence (row cells repeat words like "Online" below it).
    hits.sort((a, b) => a.y0 - b.y0);
    return hits.find((h) => h.confidence >= 40) || null;
  };
  const found = [
    [pick(/^name$/i), A.nameX],
    [pick(/^level$/i), A.levelX],
    [pick(/^status$/i), A.statusX],
    [pick(/^online$/i), A.onlineX],
  ].filter(([w]) => w);
  if (found.length >= 3) {
    // Drop an outlier that is not on the header row.
    const ys = found.map(([w]) => w.y0).sort((p, q) => p - q);
    const med = ys[Math.floor(ys.length / 2)];
    for (let i = found.length - 1; i >= 0; i--) if (Math.abs(found[i][0].y0 - med) > H * 0.02) found.splice(i, 1);
  }
  if (found.length < 2) return null;
  // Widest-spaced pair gives the steadiest horizontal scale.
  found.sort((p, q) => p[0].x0 - q[0].x0);
  const [lo, hi] = [found[0], found[found.length - 1]];
  if (hi[0].x0 - lo[0].x0 < W * 0.03 || hi[1] <= lo[1]) return null;
  const ax = ((hi[0].x0 - lo[0].x0) / W) / (hi[1] - lo[1]);
  if (!(ax > 0.15 && ax < 8)) return null;
  const name = lo[0];
  const nameX = lo[1];
  const headerYs = found.map(([w]) => w.y0 / H).sort((p, q) => p - q);
  const nameY = headerYs[Math.floor(headerYs.length / 2)];
  const bx = name.x0 / W - ax * nameX;
  // The table block scales uniformly (same pixel scale in x and y); the HUD ID line is
  // positioned independently, so it is not used for the vertical scale.
  const digitWords = (bottomWords || []).filter((w) => /\d/.test(w.text) && w.x0 / W < 0.25);
  const ay = ax * (W / H) / A.refAspect;
  const by = nameY - ay * A.headerY;
  // The ID line is found directly when readable (it sits bottom-left on every layout).
  let uidOverride = null;
  let uidDigits = null;
  const idWords = digitWords.filter((w) => (String(w.text).match(/\d/g) || []).length >= 6);
  if (idWords.length) {
    const lowest = idWords.sort((p, q) => q.y0 - p.y0)[0];
    const line = (bottomWords || []).filter((w) => Math.abs(w.y0 - lowest.y0) < Math.max(6, (lowest.y1 - lowest.y0) * 0.6) && w.x0 / W < 0.3);
    const x0 = Math.min(...line.map((w) => w.x0));
    const x1 = Math.max(...line.map((w) => w.x1));
    const y0 = Math.min(...line.map((w) => w.y0));
    const y1 = Math.max(...line.map((w) => w.y1));
    const h = Math.max(8, y1 - y0);
    // The OCR may split the ID into pieces ("10:", "89", "19608928"): try each piece start.
    const dw = line.filter((w) => /\d/.test(w.text)).sort((p, q) => p.x0 - q.x0);
    const dx1 = Math.max(...dw.map((w) => w.x1));
    uidDigits = {
      starts: dw.slice(0, 3).map((w) => Math.max(0, (w.x0 - h * 0.3) / W)),
      x1: Math.min(1, (dx1 + h * 0.4) / W),
    };
    if (x1 > x0 && (x1 - x0) < W * 0.3) {
      uidOverride = {
        x: Math.max(0, (x0 - h * 0.8) / W), y: Math.max(0, (y0 - h * 0.4) / H),
        w: Math.min(1, (x1 - x0 + h * 1.6) / W), h: Math.min(1, (h * 1.8) / H),
      };
    }
  }
  const mx = (v) => ax * v + bx;
  const my = (v) => ay * v + by;
  const rect = (r) => ({ x: mx(r.x), y: my(r.y), w: r.w * ax, h: r.h * ay });
  const cols = {};
  for (const [k, c] of Object.entries(base.columns)) cols[k] = { x: mx(c.x), w: c.w * ax };
  return {
    ...base,
    name: `${base.name}+calibrated`,
    calibrated: { ax, bx, ay, by },
    headerRect: rect(base.headerRect),
    footerRect: rect(base.footerRect),
    uidRect: uidOverride || rect(base.uidRect),
    uidDigits: uidOverride ? uidDigits : null,
    tableRect: rect(base.tableRect),
    headerBottom: my(base.headerBottom),
    columns: cols,
    selectedProbe: { x: mx(base.selectedProbe.x), w: base.selectedProbe.w * ax },
    cardRect: rect(base.cardRect),
    cardBadge: rect(base.cardBadge),
    cardName: rect(base.cardName),
  };
}

// The player card moves independently of the member table on other layouts
// (phone vs PC). Fit its own uniform scale + offset from its label words.
export function applyCardCalibration(tpl, cardWords, W, H) {
  const A = tpl.anchors;
  const find = (re) => (cardWords || []).filter((w) => re.test(String(w.text).replace(/[^A-Za-z]/g, '')) && w.confidence >= 50)
    .sort((a, b) => b.confidence - a.confidence)[0] || null;
  const pe = find(/^personal$/i);
  const hi = find(/^highest$/i);
  if (!pe || !hi || !A?.card) return tpl;
  const refDy = (A.card.highestY - A.card.personalY) * A.refH;
  const sc = (hi.y0 - pe.y0) / refDy;
  if (!(sc > 0.3 && sc < 3)) return tpl;
  const ax = (sc * A.refW) / W;
  const ay = (sc * A.refH) / H;
  const bx = pe.x0 / W - ax * A.card.x;
  const by = pe.y0 / H - ay * A.card.personalY;
  const rect = (r) => ({ x: ax * r.x + bx, y: ay * r.y + by, w: r.w * ax, h: r.h * ay });
  return {
    ...tpl,
    cardCalibrated: { ax, bx, ay, by },
    cardRect: rect(tpl.cardRect),
    cardBadge: rect(tpl.cardBadge),
    cardName: rect(tpl.cardName),
  };
}

export function getRowBands(width, height, template = GUILD_PAGE_TEMPLATE) {
  const bodyTop = Math.floor(template.tableRect.y * height);
  const bodyH = Math.floor(template.tableRect.h * height);
  const bands = [];
  for (let i = 0; i < template.rowCount; i++) {
    const top = Math.max(0, bodyTop + Math.floor((i * bodyH) / template.rowCount));
    const bottom = Math.min(height, bodyTop + Math.floor(((i + 1) * bodyH) / template.rowCount));
    if (top >= height - 4 || bottom <= top + 4) continue;
    bands.push({ index: bands.length, top, bottom, height: bottom - top });
  }
  return bands;
}

/**
 * Refine the template's equal-height row bands from the actual OCR word
 * positions. Game UI scale differs per resolution/aspect ratio, so fixed
 * fractions drift by ~20px across 8 rows. Row centres come from words in the
 * level / status / activity / clears columns (clustered by y), pitch from the
 * median spacing. Falls back to the template bands when evidence is thin.
 */
export function refineRowBands(words, width, height, template = GUILD_PAGE_TEMPLATE, baseBands = null) {
  const base = baseBands || getRowBands(width, height, template);
  const basePitch = base[0].height;
  const zones = [template.columns.level, template.columns.status, template.columns.activity, template.columns.clears];
  const inAnyZone = (w) => zones.some((z) => w.x0 >= z.x * width - 6 && w.x0 <= (z.x + z.w) * width + 6);
  const useful = (words || []).filter((w) => inAnyZone(w) && /^(\d{1,6}|online|offline)$/i.test(String(w.text).trim()));
  const ys = useful.map((w) => (w.y0 + w.y1) / 2).sort((a, b) => a - b);
  const clusters = [];
  for (const y of ys) {
    const last = clusters[clusters.length - 1];
    if (last && y - last.mean < basePitch * 0.35) {
      last.sum += y; last.n += 1; last.mean = last.sum / last.n;
    } else {
      clusters.push({ sum: y, n: 1, mean: y });
    }
  }
  const centers = clusters.filter((c) => c.n >= 2).map((c) => c.mean);
  if (centers.length < 3) return base;
  const unit = [];
  for (let i = 1; i < centers.length; i++) {
    const gap = centers[i] - centers[i - 1];
    const k = Math.max(1, Math.round(gap / basePitch));
    unit.push(gap / k);
  }
  unit.sort((a, b) => a - b);
  const pitch = unit[Math.floor(unit.length / 2)];
  if (!(pitch > basePitch * 0.7 && pitch < basePitch * 1.4)) return base;
  const firstIdx = Math.max(0, Math.round((centers[0] - (base[0].top + basePitch / 2)) / pitch));
  const bands = [];
  for (let i = 0; i < template.rowCount; i++) {
    const center = centers[0] + (i - firstIdx) * pitch;
    const top = Math.max(0, Math.round(center - pitch / 2));
    const bottom = Math.min(height, Math.round(center + pitch / 2));
    if (top >= height - 4 || bottom <= top + 4) continue;
    bands.push({ index: bands.length, top, bottom, height: Math.max(1, bottom - top), center: Math.round(center) });
  }
  return bands.length ? bands : base;
}

/** Cell rectangle inside a row band; trims neighbour-row bleed vertically. */
export function rowCellRect(band, zone, width, trim = 0.14) {
  const cut = Math.round(band.height * trim);
  return {
    left: Math.floor(zone.x * width),
    top: band.top + cut,
    width: Math.round(zone.w * width),
    height: Math.max(8, band.height - 2 * cut),
  };
}

export function normalizeKey(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function looseNameKey(text) {
  return normalizeKey(text).replace(/[\s_-]+/g, '');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

export function nameSimilarity(a, b) {
  const ka = looseNameKey(a);
  const kb = looseNameKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const max = Math.max(ka.length, kb.length);
  return 1 - levenshtein(ka, kb) / max;
}

function normalizeUid(value) {
  if (value === null || value === undefined || value === '') return null;
  const digits = String(value).replace(/[^0-9]/g, '');
  return digits.length ? digits : null;
}

// OCR routinely drops leading zeros from the small italic ID line. They carry
// no identity (game UIDs are 10-digit numbers), so compare the significant
// digits: 19608928 and 0019608928 are the same player.
export function uidsEquivalent(a, b) {
  const ua = normalizeUid(a);
  const ub = normalizeUid(b);
  if (!ua || !ub) return false;
  if (ua === ub) return true;
  const sa = ua.replace(/^0+/, '');
  const sb = ub.replace(/^0+/, '');
  return sa.length > 0 && sa === sb;
}

function registryEntry(entry) {
  if (typeof entry === 'string') return { userId: null, name: entry, uid: null };
  if (!entry || typeof entry !== 'object') return null;
  const name = entry.name || entry.ign || entry.game_username || entry.gameUsername || entry.username;
  if (!name) return null;
  return {
    userId: entry.userId || entry.user_id || entry.id || null,
    name: String(name),
    uid: normalizeUid(entry.uid || entry.game_uid || entry.gameUid || entry.gameID),
  };
}

export function matchRegisteredName(candidate, registry = [], options = {}) {
  const threshold = options.threshold ?? 0.86;
  const entries = (registry || []).map(registryEntry).filter(Boolean);
  const empty = { matched: null, matchedUserId: null, matchedName: null, matchedUid: null, score: 0, suggestion: null, suggestionScore: 0, suggestionUid: null };
  if (!candidate || !entries.length) return empty;
  let best = null;
  let bestScore = -1;
  let secondScore = -1;
  for (const entry of entries) {
    const score = nameSimilarity(candidate, entry.name);
    if (score > bestScore) { secondScore = bestScore; bestScore = score; best = entry; }
    else if (score > secondScore) { secondScore = score; }
  }
  if (!best) return empty;
  const margin = bestScore - Math.max(0, secondScore);
  const strict = bestScore >= threshold;
  // Closed-world relaxed accept (stylized CJK fonts): the read is close to
  // exactly one registered name and far from all others. Latin reads must be
  // near-identical: short OCR noise ("vote") can otherwise look 60% similar to
  // a real name ("Volt-Z") and silently rename another player's row.
  const scriptedCandidate = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(candidate);
  const relaxedOk = Boolean(options.relaxed) && (
    scriptedCandidate
      ? ((bestScore >= 0.6 && margin >= 0.3) || (bestScore >= 0.3 && margin >= 0.25))
      : (bestScore >= 0.82 && margin >= 0.2)
  );
  const accepted = strict || relaxedOk;
  return {
    lowConfidence: !strict && relaxedOk,
    matched: accepted ? best : null,
    matchedUserId: accepted ? best.userId : null,
    matchedName: accepted ? best.name : null,
    matchedUid: accepted ? best.uid : null,
    score: accepted ? bestScore : 0,
    suggestion: best.name,
    suggestionUid: best.uid,
    suggestionScore: bestScore,
    margin,
  };
}


// Script each OCR language is expected to produce. Used to reject "reads"
// where a CJK/Thai model hallucinated Latin noise.
const LANG_SCRIPT = {
  chi_sim: /\p{Script=Han}/u, chi_tra: /\p{Script=Han}/u,
  jpn: /\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Han}/u,
  kor: /\p{Script=Hangul}/u, tha: /\p{Script=Thai}/u, khm: /\p{Script=Khmer}/u,
  lao: /\p{Script=Lao}/u, mya: /\p{Script=Myanmar}/u, rus: /\p{Script=Cyrillic}/u,
  ara: /\p{Script=Arabic}/u, vie: /[\u0103\u00e2\u0111\u00ea\u00f4\u01a1\u01b0\u0102\u00c2\u0110\u00ca\u00d4\u01a0\u01af\u1ea0-\u1ef9]|[\u0300-\u036f]/u,
};
// Order = likeliest first for this game's community (CJK + SEA).
// Client-side neural reader (PP-OCR via onnxruntime in the browser/app). It reads
// stylized CJK + Latin names far better than Tesseract; the server only replays
// its transcript, it never runs these.
export const CLIENT_OPEN_WORLD_LANGS = ['ppocr_cjk'];
const isPpocr = (lang) => String(lang || '').startsWith('ppocr');
export const OPEN_WORLD_LANGS = ['jpn', 'kor', 'chi_sim', 'chi_tra', 'tha', 'vie', 'khm', 'lao', 'mya'];
const NO_SPACE_SCRIPTS = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai}|\p{Script=Khmer}|\p{Script=Lao}|\p{Script=Myanmar}/u;


const LATIN_PURE = /^[\p{Script=Latin}\p{N}\s_.\-'\u00b7]+$/u;
const EXOTIC_LANGS = new Set(['tha', 'khm', 'lao', 'mya', 'ara', 'rus']);
const latinKey = (t) => String(t).normalize('NFKC').toLowerCase().replace(/[\s_.\-'\u00b7]/g, '');

// Choose the best name from multi-language OCR reads of one cell.
// Latin-capable models (jpn/chi/vie) read Latin names well while Thai/Khmer/
// Lao/Burmese models hallucinate confident script from Latin glyphs, so:
//  1. Latin reads that two models agree on win outright.
//  2. Otherwise scripted reads compete after penalising noise (spaces and
//     symbols inside CJK/Hangul text), rewarding cross-model character
//     agreement, and demanding a high bar from rare scripts.
export function pickOpenWorldName(reads, engConf = 0, engText = '') {
  // A lone Latin read that drops most of a clean English read's letters is a
  // misread (NoooFace -> NFE), not a better name.
  const engKey = LATIN_PURE.test(engText || '') ? latinKey(engText) : '';
  const tooShort = (x) => engKey.length >= 4 && latinKey(x.text).length < engKey.length * 0.75;
  const latin = reads.filter((x) => LATIN_PURE.test(x.text) && x.conf >= 50);
  const groups = new Map();
  for (const x of latin) {
    const k = latinKey(x.text);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  let bestGroup = null;
  for (const g of groups.values()) {
    if (g.length >= 2 || (g[0].conf >= 85 && !tooShort(g[0]))) {
      const score = g.length * 100 + Math.max(...g.map((x) => x.conf));
      if (!bestGroup || score > bestGroup.score) bestGroup = { score, read: g.reduce((a, x) => (x.conf > a.conf ? x : a)) };
    }
  }
  if (bestGroup) return { text: bestGroup.read.text, lang: null };

  const scripted = reads.filter((x) => x.valid && !LATIN_PURE.test(x.text));
  let best = null;
  for (const x of scripted) {
    let score = x.conf;
    if (EXOTIC_LANGS.has(x.lang) && x.conf < 80) continue;
    if (x.lang === 'kor' || NO_SPACE_SCRIPTS.test(x.text)) score -= 8 * (x.text.match(/\s/g) || []).length;
    score -= 8 * (x.text.match(/[\p{P}\p{S}]/gu) || []).length;
    const chars = new Set([...x.text].filter((ch) => /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(ch)));
    const agrees = scripted.some((y) => y !== x && y.lang !== x.lang && [...y.text].filter((ch) => chars.has(ch)).length >= 2);
    if (agrees) score += 10;
    if (!best || score > best.score) best = { score, read: x };
  }
  const minScore = isPpocr(best?.read?.lang) ? 15 : 40;
  if (!best || best.score < minScore || best.read.conf < engConf) return null;
  return { text: best.read.text, lang: best.read.lang };
}


// Stylised CJK name fonts rarely OCR identically twice. Reading the same
// cell at several scales/binarisations and pooling the reads recovers the
// characters that recur, which a single read loses.
const CJK_VARIANT_MAP = { '薫': '薰', '风': '風', '烬': '燼', '俩': '倆', '辞': '辭', '台': '臺', '滩': '灘', '澹': '澹', '术': '術', '剑': '劍', '龙': '龍', '凤': '鳳', '云': '雲', '梦': '夢', '雪': '雪', '残': '殘', '灵': '靈', '无': '無', '极': '極', '乐': '樂', '爱': '愛', '兰': '蘭', '丽': '麗', '俪': '儷', '叶': '葉', '华': '華', '岚': '嵐', '线': '線', '红': '紅', '纤': '纖', '绿': '綠', '蓝': '藍', '紫': '紫', '黑': '黑', '魔': '魔', '时': '時', '间': '間', '门': '門', '飞': '飛', '马': '馬', '鸟': '鳥', '鱼': '魚', '齐': '齊', '岁': '歲', '艺': '藝', '荣': '榮', '药': '藥', '萝': '蘿', '蝶': '蝶', '泪': '淚', '归': '歸', '随': '隨', '虚': '虛', '宝': '寶', '实': '實', '旧': '舊', '烟': '煙', '灯': '燈', '热': '熱', '点': '點', '独': '獨', '轩': '軒', '辉': '輝', '尘': '塵', '浅': '淺', '渊': '淵', '玛': '瑪', '琳': '琳', '诗': '詩', '语': '語', '谁': '誰', '谢': '謝', '贝': '貝', '贤': '賢', '远': '遠', '连': '連', '邻': '鄰', '阳': '陽', '阴': '陰', '隐': '隱', '离': '離', '难': '難', '青': '青' };
function normCjkName(t) {
  return [...String(t || '').normalize('NFKC').toLowerCase().replace(/[\s_.\-'\u00b7|!]/g, '')].map((ch) => CJK_VARIANT_MAP[ch] || ch).join('');
}
function lcsLen(a, b) {
  const A = [...a]; const B = [...b];
  if (!A.length || !B.length) return 0;
  const prev = new Array(B.length + 1).fill(0);
  for (let i = 1; i <= A.length; i++) {
    let diag = 0;
    for (let j = 1; j <= B.length; j++) {
      const tmp = prev[j];
      prev[j] = A[i - 1] === B[j - 1] ? diag + 1 : Math.max(prev[j], prev[j - 1]);
      diag = tmp;
    }
  }
  return prev[B.length];
}
export function readSimilarity(a, b) {
  const x = normCjkName(a); const y = normCjkName(b);
  if (!x || !y) return 0;
  return (2 * lcsLen(x, y)) / ([...x].length + [...y].length);
}
// Pool many noisy reads of one cell and pick the registered name they
// collectively point to (closed world). Requires a clear margin.
export function pooledRegistryMatch(reads, registry) {
  const entries = (registry || []).map(registryEntry).filter(Boolean);
  const texts = (reads || []).map((r) => (typeof r === 'string' ? r : r.text)).filter((t) => t && [...t].length >= 1);
  if (!entries.length || texts.length < 2) return null;
  const scored = entries.map((entry) => {
    const sims = texts.map((t) => readSimilarity(t, entry.name)).sort((p, q) => q - p);
    const top = sims.slice(0, Math.min(4, sims.length));
    return { entry, score: top.reduce((a, v) => a + v, 0) / top.length };
  }).sort((p, q) => q.score - p.score);
  const best = scored[0];
  const second = scored[1]?.score ?? 0;
  if (!best || best.score < 0.45 || best.score - second < 0.2) return null;
  return { entry: best.entry, score: best.score, margin: best.score - second };
}
// The read most similar to all the others (robust "consensus" display text).
export function consensusRead(reads) {
  const texts = (reads || []).map((r) => (typeof r === 'string' ? r : r.text)).filter(Boolean);
  if (texts.length < 3) return texts[0] || null;
  let best = null;
  for (const t of texts) {
    const score = texts.reduce((a, o) => a + (o === t ? 0 : readSimilarity(t, o)), 0);
    if (!best || score > best.score) best = { t, score };
  }
  return best.t;
}
const NAME_READ_VARIANTS = [
  { scale: 3, binarize: undefined }, { scale: 3, binarize: 'otsu' }, { scale: 3, binarize: false },
  { scale: 5, binarize: 'otsu' }, { scale: 5, binarize: false }, { scale: 4, binarize: undefined },
];
async function readNameVariants(worker, buffer, nameRect, imageSize, options = {}) {
  const variants = options.variants || NAME_READ_VARIANTS;
  const out = [];
  for (const v of variants) {
    const res = options.ocr
      ? await options.ocr(nameRect, { scale: v.scale, binarize: v.binarize, borderCheck: true }, { psm: 7 }, { worker, lang: options.lang })
      : await recognizeWords(worker, await cropFragment(buffer, nameRect, { imageSize, scale: v.scale, binarize: v.binarize, borderCheck: true }), { psm: 7, timeoutMs: options.timeoutMs });
    const text = joinOcrWords(res.words);
    const conf = res.words.length ? res.words.reduce((a, x) => a + x.confidence, 0) / res.words.length : 0;
    if (text) out.push({ text, conf });
  }
  return out;
}

// Name cell that looks like OCR noise rather than a real Latin name: low
// engine confidence, stray punctuation, or lone fragments.
export function nameLooksUnreadable(name, confidence) {
  const n = String(name || '').trim();
  if (!n) return true;
  if (confidence != null && confidence < 85) return true;
  if (/[^\p{L}\p{N}\s_.\-'\u00b7]/u.test(n)) return true;
  const tokens = n.split(/\s+/);
  return tokens.length >= 2 && tokens.filter((t) => t.length <= 2).length >= Math.ceil(tokens.length / 2);
}

const HANGUL = /\p{Script=Hangul}/u;
export function joinOcrWords(words) {
  const parts = words.map((w) => w.text).filter(Boolean);
  let out = '';
  for (const part of parts) {
    const prev = out.slice(-1);
    const gap = prev && !((NO_SPACE_SCRIPTS.test(prev) || HANGUL.test(prev)) && (NO_SPACE_SCRIPTS.test(part[0]) || HANGUL.test(part[0]))) ? ' ' : '';
    out += gap + part;
  }
  return out;
}

// Which extra Tesseract workers are worth loading depends only on the
// scripts actually present in this guild's registered names. A guild with
// no Korean names never pays the Korean worker load cost, and vice versa.
export function detectRegistryLanguages(registry = []) {
  const names = (registry || []).map((e) => registryEntry(e)?.name).filter(Boolean);
  if (!names.length) return ['chi_tra', 'chi_sim', 'jpn', 'kor'];
  const joined = names.join('\n');
  const langs = [];
  if (/\p{Script=Han}/u.test(joined)) langs.push('chi_tra', 'chi_sim');
  if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(joined)) langs.push('jpn');
  if (/\p{Script=Hangul}/u.test(joined)) langs.push('kor');
  if (/\p{Script=Cyrillic}/u.test(joined)) langs.push('rus');
  if (/\p{Script=Arabic}/u.test(joined)) langs.push('ara');
  if (/\p{Script=Thai}/u.test(joined)) langs.push('tha');
  if (/\p{Script=Devanagari}/u.test(joined)) langs.push('hin');
  return langs;
}

export function extractUidFromText(text) {
  const t = String(text ?? '');
  const idMatch = t.match(/ID[:\s]*([0-9OoIl|]{6,})/i);
  const raw = idMatch ? idMatch[1] : (t.match(/[0-9OoIl|]{8,}/)?.[0] || null);
  if (!raw) return null;
  const uid = normalizeUid(raw);
  return uid && uid.length >= 6 ? uid : null;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Loose regex for a claimed IGN: tokens joined by flexible separators
// (space/hyphen/underscore/dot optional), case-insensitive. Tested against
// both the raw extracted name and its normalized form.
export function buildLooseIgnRegex(claimedIgn) {
  const tokens = String(claimedIgn ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/gu)
    .filter(Boolean)
    .map(escapeRegExp);
  if (!tokens.length) return null;
  return new RegExp(`^${tokens.join('[\\s\\-_.\u200B]*')}$`, 'iu');
}

// Ladder: exact loose-key -> loose regex -> substring -> fuzzy (>= threshold).
export function findIgnInRows(claimedIgn, rows = [], options = {}) {
  const claimed = String(claimedIgn ?? '').trim();
  const none = { found: false, rowIndex: null, matchedNameRaw: null, method: null, score: 0 };
  if (!claimed || !rows?.length) return none;
  const claimedLoose = looseNameKey(claimed);
  if (!claimedLoose) return none;
  const regex = buildLooseIgnRegex(claimed);
  let bestFuzzy = null;

  for (let i = 0; i < rows.length; i++) {
    const raw = String(rows[i].name_raw || rows[i].name || '');
    if (!raw) continue;
    const loose = looseNameKey(raw);
    if (loose === claimedLoose) {
      return { found: true, rowIndex: i, matchedNameRaw: raw, method: 'exact', score: 1 };
    }
    if (regex && (regex.test(raw) || regex.test(normalizeKey(raw)))) {
      return { found: true, rowIndex: i, matchedNameRaw: raw, method: 'regex_loose', score: 0.98 };
    }
    if (claimedLoose.length >= 3 && (loose.includes(claimedLoose) || claimedLoose.includes(loose))) {
      return { found: true, rowIndex: i, matchedNameRaw: raw, method: 'substring', score: 0.92 };
    }
    const score = nameSimilarity(claimed, raw);
    if (!bestFuzzy || score > bestFuzzy.score) {
      bestFuzzy = { found: score >= (options.threshold ?? 0.86), rowIndex: i, matchedNameRaw: raw, method: 'fuzzy', score };
    }
  }
  if (bestFuzzy?.found) return bestFuzzy;
  return { ...none, suggestion: bestFuzzy?.matchedNameRaw || null, suggestionScore: bestFuzzy?.score || 0 };
}

// Bind uploader identity to the screenshot: claimed IGN (user input) must be
// present among extracted rows, and the screenshot-owner UID read from the
// image must match the UID registered for that IGN (or the UID the user
// claimed). Name-in-list alone is weak (any guild screenshot contains
// everyone); UID is what proves whose account/screen this is.
export function verifySubmitterIdentity({
  claimedIgn,
  claimedUid,
  rows = [],
  extractedUid,
  registry = [],
  submittedBy = null,
} = {}) {
  const reasons = [];
  const claimedUidNorm = normalizeUid(claimedUid);
  const extractedUidNorm = normalizeUid(extractedUid);
  const regMatch = claimedIgn ? matchRegisteredName(claimedIgn, registry) : null;
  const expectedUid = regMatch?.matched ? regMatch.matchedUid : null;
  const expectedUserId = regMatch?.matched ? regMatch.matchedUserId : null;
  let find = findIgnInRows(claimedIgn, rows);
  if (!find.found && submittedBy) {
    // IGNs are unique project-wide, so a row the registry already resolved to
    // this submitter proves the name even when stylized glyphs (CJK) were
    // read imperfectly and text matching fell short.
    const idx = rows.findIndex((r) => r.matched_user_id && String(r.matched_user_id) === String(submittedBy));
    if (idx >= 0) {
      find = { found: true, rowIndex: idx, matchedNameRaw: rows[idx].name_raw || null, method: 'registry_unique', score: Math.max(0.86, Number(rows[idx].name_match_confidence) || 0.86) };
    }
  }

  const ignFound = Boolean(claimedIgn) && find.found;
  const isSelectedRow = ignFound ? Boolean(rows[find.rowIndex]?.is_selected) : false;
  const uidMatchesClaimed = uidsEquivalent(extractedUidNorm, claimedUidNorm);
  const uidMatchesRegistered = uidsEquivalent(extractedUidNorm, expectedUid);
  const hasExpectedUid = Boolean(claimedUidNorm || expectedUid);
  const uidVerified = uidMatchesClaimed || uidMatchesRegistered;
  const uidMismatch = Boolean(extractedUidNorm && hasExpectedUid && !uidVerified);
  const accountMismatch = Boolean(
    submittedBy && expectedUserId && String(submittedBy) !== String(expectedUserId),
  );

  if (!claimedIgn) reasons.push('submitter_ign_missing');
  if (claimedIgn && !ignFound) reasons.push('claimed_ign_not_in_screenshot');
  if (uidMismatch) reasons.push('uid_mismatch_screenshot_owner');
  if (extractedUidNorm && !hasExpectedUid) reasons.push('uid_extracted_but_no_expected_uid');
  if (!extractedUidNorm) reasons.push('uid_not_readable_in_screenshot');
  if (accountMismatch) reasons.push('registered_to_different_user');

  let status;
  if (!claimedIgn) status = 'unverifiable';
  else if (!ignFound) status = 'not_found';
  else if (uidMismatch) status = 'mismatch';
  else if (uidVerified && !accountMismatch) status = 'verified';
  else status = 'partial';

  return {
    status,
    claimed_ign: claimedIgn || null,
    claimed_uid: claimedUidNorm,
    ign_found_in_screenshot: ignFound,
    ign_row_index: ignFound ? find.rowIndex : null,
    ign_matched_name_raw: ignFound ? find.matchedNameRaw : null,
    ign_match_method: ignFound ? find.method : null,
    ign_match_score: ignFound ? Math.round(find.score * 100) : 0,
    ign_suggestion: find.suggestion || null,
    ign_is_selected_row: isSelectedRow,
    extracted_uid: extractedUidNorm,
    registered_uid_for_ign: expectedUid,
    registered_user_for_ign: expectedUserId || null,
    uid_matches_claimed: uidMatchesClaimed,
    uid_matches_registered: uidMatchesRegistered,
    uid_verified: uidVerified,
    account_matches_registered: submittedBy && expectedUserId ? !accountMismatch : null,
    reasons,
  };
}

export function normalizeDigitsToken(text) {
  return String(text ?? '')
    .replace(/[Oo]/g, '0')
    .replace(/[lI|]/g, '1')
    .replace(/[^0-9]/g, '');
}

export function parseIntegerToken(text) {
  const digits = normalizeDigitsToken(text);
  if (!digits) return null;
  // Reject tokens that are mostly letters (e.g. "Online" must not become a number).
  const raw = String(text ?? '');
  const digitLike = (raw.match(/[0-9OoIl|]/g) || []).length;
  if (digitLike < Math.ceil(raw.length * 0.6)) return null;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

function isDigitToken(text) {
  const t = String(text ?? '').trim();
  if (/^\d+(m|h|d)$/i.test(t)) return false; // offline duration, not a value
  return parseIntegerToken(t) !== null && /^[0-9OoIl|]+$/.test(t);
}

export function isClearCurrentWeekHeader(headerText) {
  const key = normalizeKey(headerText).replace(/\s+/g, '');
  if (key.includes('weeklyactivity')) return true;
  const words = normalizeKey(headerText).split(' ').filter(Boolean);
  const near = (target, maxDist, ok = () => true) => words.some((w) =>
    ok(w) && Math.abs(w.length - target.length) <= maxDist && levenshtein(w, target) <= maxDist);
  const hasLast = near('last', 1, (w) => w.length >= 3 && w !== 'list');
  const hasWeeks = near('weeks', 1, (w) => w.length >= 5 && !w.startsWith('weekl'));
  const weeklyCount = words.filter((w) => w.length >= 4 && levenshtein(w, 'weekly') <= 1).length;
  return !hasLast && !hasWeeks && weeklyCount >= 2;
}

export function isClearLastWeekHeader(headerText) {
  const key = normalizeKey(headerText).replace(/\s+/g, '');
  return key.includes('lastweeksactivity') || key.includes('lastweekactivity');
}

export function detectActivityKind(headerText) {
  const key = normalizeKey(headerText).replace(/\s+/g, '');
  if (key.includes('lastweeksactivity')) return 'last_week';
  if (key.includes('lastweekactivity')) return 'last_week';
  if (key.includes('weeklyactivity')) return 'weekly_current';
  // Fuzzy word match first so noisy words between "Last" and "Week" (e.g.
  // "Last io Week! ... Activity") don't fall into the generic "week"+"activity"
  // branch below before "last" is checked.
  const words = normalizeKey(headerText).split(' ').filter(Boolean);
  const near = (target, maxDist, ok = () => true) => words.some((w) =>
    ok(w) && Math.abs(w.length - target.length) <= maxDist && levenshtein(w, target) <= maxDist);
  const hasActivity = key.includes('activity') || near('activity', 3, (w) => w.length >= 6 && (w.startsWith('ac') || /i?ty$/.test(w)));
  const hasLast = near('last', 1, (w) => w.length >= 3 && w !== 'list');
  // "Week's" (normalized "weeks") only appears in the last-week header; the
  // current tab says "Weekly". Exclude 4-letter "week" so a split "Week / ly"
  // doesn't trigger last-week unless "last" was also seen.
  const hasWeeks = near('weeks', 1, (w) => w.length >= 5 && !w.startsWith('weekl'));
  const weeklyCount = words.filter((w) => w.length >= 4 && levenshtein(w, 'weekly') <= 1).length;
  if ((hasActivity && (hasLast || hasWeeks)) || (hasLast && (hasWeeks || words.includes('week')))) return 'last_week';
  // Two-line header cells ("Weekly" / "Activity") are read row-by-row, so the
  // words arrive split by the neighbouring column's text.
  if (key.includes('activity') && /last\s*week/.test(headerText.toLowerCase().replace(/[^a-z\s]/g, ''))) return 'last_week';
  if (key.includes('activity') && key.includes('week')) return 'weekly_current';
  // Do not match "clears" alone without "weekly", because the adjacent
  // "Weekly Hero's Realm Clears" column appears on both tabs.
  if (hasActivity && near('weekly', 1)) return 'weekly_current';
  // On the current-week tab both columns start with "Weekly" ("Weekly Activity"
  // and "Weekly Hero's Realm Clears"), whereas Last Week only uses "Weekly" once.
  if (!hasLast && !hasWeeks && weeklyCount >= 2) return 'weekly_current';
  return 'unknown';
}

// True when a header strip looks like the Guild Members table header. Accepts
// the exact "Member Name" read or, when OCR mangles it, at least two of the
// fixed column titles matched by edit distance.
export function isGuildMembersHeader(headerText) {
  if (/member\s*name/i.test(String(headerText ?? ''))) return true;
  const words = normalizeKey(headerText).split(' ').filter(Boolean);
  const titles = ['member', 'name', 'positions', 'level', 'online', 'status'];
  const hits = titles.filter((t) => words.some((w) =>
    Math.abs(w.length - t.length) <= 1 && levenshtein(w, t) <= (t.length >= 6 ? 2 : 1)));
  return hits.length >= 2;
}

export function parseFooterCounts(text) {
  const t = String(text ?? '');
  const members = t.match(/members\s*(\d+)\s*\/\s*(\d+)/i);
  const apprentice = t.match(/apprentice\s*(\d+)\s*\/\s*(\d+)/i);
  return {
    members: members ? `${members[1]}/${members[2]}` : null,
    membersCurrent: members ? Number.parseInt(members[1], 10) : null,
    membersTotal: members ? Number.parseInt(members[2], 10) : null,
    apprentice: apprentice ? `${apprentice[1]}/${apprentice[2]}` : null,
    apprenticeCurrent: apprentice ? Number.parseInt(apprentice[1], 10) : null,
    apprenticeTotal: apprentice ? Number.parseInt(apprentice[2], 10) : null,
    raw: t.trim(),
  };
}

export function groupWordsIntoLines(words, toleranceY) {
  const sorted = [...(words || [])].sort((a, b) => {
    const ca = (a.y0 + a.y1) / 2;
    const cb = (b.y0 + b.y1) / 2;
    return ca !== cb ? ca - cb : a.x0 - b.x0;
  });
  const lines = [];
  for (const w of sorted) {
    const cy = (w.y0 + w.y1) / 2;
    let line = lines.find((l) => Math.abs(l.cy - cy) <= toleranceY);
    if (!line) {
      line = { cy, words: [] };
      lines.push(line);
    }
    line.words.push(w);
    line.cy = line.words.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / line.words.length;
  }
  lines.sort((a, b) => a.cy - b.cy);
  for (const l of lines) l.words.sort((a, b) => a.x0 - b.x0);
  return lines;
}

function wordConfidence(words) {
  if (!words?.length) return null;
  const vals = words.map((w) => w.confidence).filter((c) => Number.isFinite(c));
  if (!vals.length) return null;
  return Math.round(vals.reduce((s, c) => s + c, 0) / vals.length);
}

function findKnownBadge(tokens, limitIdx, knownPositions) {
  const keys = tokens.slice(0, limitIdx).map((t) => normalizeKey(t.text));
  let best = null;
  for (const pos of knownPositions) {
    const posKeys = normalizeKey(pos).split(' ').filter(Boolean);
    for (let i = 0; i + posKeys.length <= keys.length; i++) {
      if (posKeys.every((k, j) => keys[i + j] === k)) {
        if (!best || i < best.start || (i === best.start && posKeys.length > best.len)) {
          best = { start: i, len: posKeys.length, position: pos };
        }
        break;
      }
    }
  }
  return best;
}

export function parseTableWords(words, options = {}) {
  const width = options.width;
  const height = options.height;
  const template = options.template || GUILD_PAGE_TEMPLATE;
  const knownPositions = options.knownPositions || KNOWN_POSITIONS;
  if (!width || !height) throw new Error('parseTableWords requires width and height');
  const bands = options.rowBands || getRowBands(width, height, template);
  const byRow = bands.map(() => []);
  for (const w of words || []) {
    const cy = (w.y0 + w.y1) / 2;
    const band = bands.find((b) => cy >= b.top && cy < b.bottom);
    if (band) byRow[band.index].push(w);
  }

  return byRow.map((rowWords, idx) => {
    const tokens = [...rowWords].sort((a, b) => a.x0 - b.x0);
    const flags = [];
    const statusIdx = tokens.findIndex((t) => {
      const k = normalizeKey(t.text);
      return k === 'online' || k === 'offline';
    });
    let statusEnd = statusIdx;
    let onlineStatus = null;
    let onlineRaw = null;
    if (statusIdx >= 0) {
      const rawTokens = [tokens[statusIdx].text];
      const isOffline = normalizeKey(tokens[statusIdx].text) === 'offline';
      const next = tokens[statusIdx + 1];
      if (isOffline && next && /^\d+(m|h|d)$/i.test(next.text.trim())) {
        rawTokens.push(next.text);
        statusEnd = statusIdx + 1;
      }
      onlineRaw = rawTokens.join(' ');
      onlineStatus = isOffline ? 'Offline' : 'Online';
    } else {
      flags.push('status_missing');
    }

    const colZoneEarly = template.columns;
    const intBefore = (limit) => {
      for (let i = limit - 1; i >= 0; i--) {
        if (isDigitToken(tokens[i].text)) return i;
      }
      return -1;
    };
    const intAfter = (from) => {
      for (let i = from + 1; i < tokens.length; i++) {
        if (isDigitToken(tokens[i].text)) return i;
      }
      return -1;
    };

    const zoneLevel = tokens.findIndex((t) => t.x0 >= colZoneEarly.level.x * width - 6 && t.x0 <= (colZoneEarly.level.x + colZoneEarly.level.w) * width + 6 && isDigitToken(t.text));
    let levelIdx = zoneLevel >= 0 ? zoneLevel : (statusIdx > 0 ? intBefore(statusIdx) : -1);
    let activityIdx = statusIdx >= 0 ? intAfter(statusEnd) : -1;
    let clearsIdx = activityIdx >= 0 ? intAfter(activityIdx) : -1;

    // Column-zone fallback (x-position is authoritative when anchors fail).
    const colZone = template.columns;
    const inZone = (tok, zone) => tok.x0 >= zone.x * width - 4 && tok.x0 <= (zone.x + zone.w) * width + 4;
    if (levelIdx < 0) levelIdx = tokens.findIndex((t) => inZone(t, colZone.level) && isDigitToken(t.text));
    if (activityIdx < 0) activityIdx = tokens.findIndex((t) => inZone(t, colZone.activity) && isDigitToken(t.text));
    if (clearsIdx < 0) clearsIdx = tokens.findIndex((t) => inZone(t, colZone.clears) && isDigitToken(t.text));

    const level = levelIdx >= 0 ? parseIntegerToken(tokens[levelIdx].text) : null;
    const activityValue = activityIdx >= 0 ? parseIntegerToken(tokens[activityIdx].text) : null;
    const heroClears = clearsIdx >= 0 ? parseIntegerToken(tokens[clearsIdx].text) : null;
    if (level === null) flags.push('level_missing');
    if (activityValue === null) flags.push('activity_missing');
    if (heroClears === null) flags.push('hero_clears_missing');
    if (activityIdx >= 0) {
      const tok = tokens[activityIdx];
      const zone = template.columns.activity;
      if (tok.x0 < (zone.x - 0.02) * width || tok.x1 > (zone.x + zone.w + 0.02) * width) {
        flags.push('activity_position_suspicious');
      }
    }

    const limitIdx = levelIdx >= 0 ? levelIdx : (statusIdx >= 0 ? statusIdx : tokens.length);
    const badge = findKnownBadge(tokens, limitIdx, knownPositions);
    let position = null;
    let nameTokens = [];
    if (badge) {
      position = badge.position;
      nameTokens = tokens.slice(0, badge.start);
    } else {
      // Heuristic: badge tokens sit in the badge x-zone just before level.
      const badgeZoneLo = colZone.badge.x * width;
      const badgeZoneHi = (colZone.badge.x + colZone.badge.w) * width;
      let firstBadge = limitIdx;
      for (let i = limitIdx - 1; i >= 0; i--) {
        const t = tokens[i];
        if (t.x0 >= badgeZoneLo && t.x0 <= badgeZoneHi && !isDigitToken(t.text)) firstBadge = i;
        else break;
      }
      const badgeTokens = tokens.slice(firstBadge, limitIdx);
      if (badgeTokens.length && badgeTokens.length <= 3) {
        position = badgeTokens.map((t) => t.text).join(' ');
        nameTokens = tokens.slice(0, firstBadge);
        flags.push('position_unverified');
      } else {
        nameTokens = tokens.slice(0, limitIdx);
        flags.push('position_missing');
      }
    }

    const nameLo = (template.columns.name.x - 0.006) * width;
    const nameClean = nameTokens.filter((t) => t.x0 >= nameLo);
    const nameRaw = (nameClean.length ? nameClean : nameTokens).map((t) => t.text).join(' ').trim();
    if (!nameRaw) flags.push('name_missing');

    const tokenAt = (i) => (i >= 0 && tokens[i] ? tokens[i] : null);
    return {
      row_index: idx,
      name_raw: nameRaw,
      position,
      level,
      online_status: onlineStatus,
      online_raw: onlineRaw,
      activity_value: activityValue,
      hero_realm_clears: heroClears,
      is_selected: false,
      card: null,
      flags,
      position_bbox: (() => {
        const zl = (colZone.badge.x - 0.006) * width;
        const zh = (colZone.badge.x + colZone.badge.w + 0.012) * width;
        const toks = tokens.filter((t) => t.x0 >= zl && t.x1 <= zh && !isDigitToken(t.text));
        if (!toks.length) return null;
        return { x0: Math.min(...toks.map((t) => t.x0)), y0: Math.min(...toks.map((t) => t.y0)), x1: Math.max(...toks.map((t) => t.x1)), y1: Math.max(...toks.map((t) => t.y1)) };
      })(),
      confidence: {
        name: wordConfidence(nameTokens),
        position: wordConfidence(tokens.slice(badge ? badge.start : 0, limitIdx)),
        level: wordConfidence([tokenAt(levelIdx)].filter(Boolean)),
        activity: wordConfidence([tokenAt(activityIdx)].filter(Boolean)),
        clears: wordConfidence([tokenAt(clearsIdx)].filter(Boolean)),
      },
      debug_tokens: tokens.map((t) => t.text),
    };
  });
}

// Parse Guild Members rows directly from full-image OCR words without relying on
// fixed template coordinates, so cropped screenshots of any ratio or region work
// whenever OCR detects readable member row text.
export function parseFreeformTableRows(words, { width = 1024, height = 639, knownPositions = KNOWN_POSITIONS } = {}) {
  const lines = groupWordsIntoLines(words, Math.max(8, Math.round(height * 0.018)));
  const nonRowRe = /^\s*(?:guild\s*members|members\s*\d+|apprentice\s*\d+|personal\s*info|region|language|days\s*joined|weekly\s*treasure|total\s*treasure|guild\s*hero|skyward\s*bond|highest\s*floor|return|leave\s*guild|search\s*member|id[:\s])/i;
  const rows = [];
  const rowBands = [];

  for (const line of lines) {
    const tokens = [...line.words].sort((a, b) => a.x0 - b.x0);
    if (tokens.length < 3) continue;
    const lineText = tokens.map((t) => t.text).join(' ');
    if (isGuildMembersHeader(lineText) || nonRowRe.test(lineText)) continue;

    const statusIdx = tokens.findIndex((t) => {
      const k = normalizeKey(t.text);
      return k === 'online' || k === 'offline';
    });
    let statusEnd = statusIdx;
    let onlineStatus = null;
    let onlineRaw = null;
    if (statusIdx >= 0) {
      const rawTokens = [tokens[statusIdx].text];
      const isOffline = normalizeKey(tokens[statusIdx].text) === 'offline';
      const next = tokens[statusIdx + 1];
      if (isOffline && next && /^\d+(m|h|d)$/i.test(next.text.trim())) {
        rawTokens.push(next.text);
        statusEnd = statusIdx + 1;
      }
      onlineRaw = rawTokens.join(' ');
      onlineStatus = isOffline ? 'Offline' : 'Online';
    }

    let levelIdx = -1;
    let activityIdx = -1;
    let clearsIdx = -1;
    if (statusIdx >= 0) {
      for (let i = statusIdx - 1; i >= 0; i--) {
        if (isDigitToken(tokens[i].text)) {
          const v = parseIntegerToken(tokens[i].text);
          if (v !== null && v >= 1 && v <= 200) { levelIdx = i; break; }
        }
      }
      for (let i = statusEnd + 1; i < tokens.length; i++) {
        if (isDigitToken(tokens[i].text)) { activityIdx = i; break; }
      }
      if (activityIdx >= 0) {
        for (let i = activityIdx + 1; i < tokens.length; i++) {
          if (isDigitToken(tokens[i].text)) { clearsIdx = i; break; }
        }
      }
    } else {
      const intIndices = [];
      for (let i = 0; i < tokens.length; i++) {
        if (isDigitToken(tokens[i].text)) intIndices.push(i);
      }
      if (intIndices.length >= 3) {
        const cCand = parseIntegerToken(tokens[intIndices[intIndices.length - 1]].text);
        const aCand = parseIntegerToken(tokens[intIndices[intIndices.length - 2]].text);
        const lCand = parseIntegerToken(tokens[intIndices[intIndices.length - 3]].text);
        if (lCand !== null && lCand >= 1 && lCand <= 200 && aCand !== null && cCand !== null && cCand <= 50) {
          levelIdx = intIndices[intIndices.length - 3];
          activityIdx = intIndices[intIndices.length - 2];
          clearsIdx = intIndices[intIndices.length - 1];
        }
      }
      if (activityIdx < 0 && intIndices.length >= 2) {
        const aCand = parseIntegerToken(tokens[intIndices[intIndices.length - 1]].text);
        const lCand = parseIntegerToken(tokens[intIndices[intIndices.length - 2]].text);
        if (lCand !== null && lCand >= 1 && lCand <= 200 && aCand !== null) {
          levelIdx = intIndices[intIndices.length - 2];
          activityIdx = intIndices[intIndices.length - 1];
        }
      }
    }

    const level = levelIdx >= 0 ? parseIntegerToken(tokens[levelIdx].text) : null;
    const activityValue = activityIdx >= 0 ? parseIntegerToken(tokens[activityIdx].text) : null;
    const heroClears = clearsIdx >= 0 ? parseIntegerToken(tokens[clearsIdx].text) : null;
    if (activityValue === null || (level === null && onlineStatus === null)) continue;

    const limitIdx = levelIdx >= 0 ? levelIdx : (statusIdx >= 0 ? statusIdx : activityIdx);
    const badge = findKnownBadge(tokens, limitIdx, knownPositions);
    const position = badge ? badge.position : null;
    let nameTokens = badge ? tokens.slice(0, badge.start) : tokens.slice(0, limitIdx);
    while (nameTokens.length > 1) {
      const first = nameTokens[0].text.trim();
      const gap = nameTokens[1].x0 - nameTokens[0].x1;
      const lineH = Math.max(8, nameTokens[1].y1 - nameTokens[1].y0);
      if (/^[^\p{L}\p{N}]$/u.test(first) || (first.length <= 2 && gap > Math.max(4, lineH * 0.45))) {
        nameTokens = nameTokens.slice(1);
      } else {
        break;
      }
    }
    const nameRaw = nameTokens.map((t) => t.text).join(' ').trim();
    if (!nameRaw || /^\d+$/.test(nameRaw)) continue;

    const flags = [];
    if (level === null) flags.push('level_missing');
    if (heroClears === null) flags.push('hero_clears_missing');
    if (!position) flags.push('position_missing');
    if (!onlineStatus) flags.push('status_missing');

    const minY = Math.min(...tokens.map((t) => t.y0));
    const maxY = Math.max(...tokens.map((t) => t.y1));
    const padY = Math.max(4, Math.round((maxY - minY) * 0.35));
    const top = Math.max(0, Math.floor(minY - padY));
    const bandH = Math.min(height - top, Math.max(12, Math.ceil(maxY - minY + padY * 2)));
    const rowIdx = rows.length;
    rowBands.push({ index: rowIdx, top, height: bandH });

    const nameMinX = nameTokens.length ? Math.max(0, Math.floor(Math.min(...nameTokens.map((t) => t.x0)) - 6)) : 0;
    const nameMaxX = nameTokens.length ? Math.min(width, Math.ceil(Math.max(...nameTokens.map((t) => t.x1)) + 6)) : Math.round(width * 0.25);
    const actTok = tokens[activityIdx];
    const tokenAt = (i) => (i >= 0 && tokens[i] ? tokens[i] : null);

    rows.push({
      row_index: rowIdx,
      name_raw: nameRaw,
      position,
      level,
      online_status: onlineStatus,
      online_raw: onlineRaw,
      activity_value: activityValue,
      hero_realm_clears: heroClears,
      is_selected: false,
      card: null,
      flags,
      _nameRect: { left: nameMinX, top, width: Math.max(20, nameMaxX - nameMinX), height: bandH },
      _activityRect: actTok ? {
        left: Math.max(0, Math.floor(actTok.x0 - 6)),
        top,
        width: Math.min(width - Math.max(0, Math.floor(actTok.x0 - 6)), Math.max(16, Math.ceil(actTok.x1 - actTok.x0 + 12))),
        height: bandH,
      } : null,
      confidence: {
        name: wordConfidence(nameTokens),
        position: wordConfidence(badge ? tokens.slice(badge.start, limitIdx) : []),
        level: wordConfidence([tokenAt(levelIdx)].filter(Boolean)),
        activity: wordConfidence([tokenAt(activityIdx)].filter(Boolean)),
        clears: wordConfidence([tokenAt(clearsIdx)].filter(Boolean)),
      },
      debug_tokens: tokens.map((t) => t.text),
    });
  }

  return { rows, rowBands };
}

function findLabelInLine(lineWords) {
  const keys = lineWords.map((w) => normalizeKey(w.text));
  for (const [labelKeys, field, type] of CARD_LABELS) {
    if (labelKeys.length > keys.length) continue;
    if (labelKeys.every((k, j) => keys[j] === k)) {
      return { field, type, labelTokenCount: labelKeys.length, score: 1 };
    }
  }
  // Fuzzy fallback for OCR label typos: compare joined prefix keys.
  const joined = keys.join(' ');
  let best = null;
  for (const [labelKeys, field, type] of CARD_LABELS) {
    const labelText = labelKeys.join(' ');
    const prefix = keys.slice(0, labelKeys.length).join(' ');
    if (!prefix) continue;
    const score = 1 - levenshtein(prefix, labelText) / Math.max(prefix.length, labelText.length);
    if (score >= 0.82 && (!best || score > best.score)) {
      best = { field, type, labelTokenCount: labelKeys.length, score };
    }
  }
  void joined;
  return best;
}

export function parseCardWords(words, options = {}) {
  const width = options.width;
  const height = options.height;
  if (!width || !height) throw new Error('parseCardWords requires width and height');
  const tolerance = Math.max(8, height * 0.011);
  const lines = groupWordsIntoLines(words || [], tolerance);

  const card = {
    name: null,
    guild_name: null,
    position: null,
    avatar_level: null,
    region: null,
    language: null,
    days_joined_raw: null,
    days_joined_days: null,
    weekly_activity_current: null,
    weekly_treasure_tokens: null,
    total_treasure_tokens: null,
    weekly_clears: null,
    last_week_clears: null,
    skyward_bond: null,
    highest_floor: null,
    missing_fields: [],
  };

  const personalIdx = lines.findIndex((l) =>
    l.words.map((w) => normalizeKey(w.text)).join(' ') === 'personal info');
  const headerLines = personalIdx >= 0 ? lines.slice(0, personalIdx) : lines.filter((l) => l.cy < height * 0.34);

  if (headerLines.length) {
    // Badge sits at the far right of the name line (full-image x >= 0.855w).
    const cr = options.cardRect;
    const badgeLo = width * (cr ? cr.x + 0.679 * cr.w : 0.852);
    const first = headerLines[0].words;
    const badgeToks = first.filter((w) => w.x0 >= badgeLo);
    const nameToks = first.filter((w) => w.x0 < badgeLo && parseIntegerToken(w.text) === null);
    if (nameToks.length) card.name = nameToks.map((w) => w.text).join(' ').trim();
    if (badgeToks.length) card.position = badgeToks.map((w) => w.text).join(' ').trim();

    const avatarHi = width * (cr ? cr.x + 0.238 * cr.w : 0.735);
    // Avatar level digits sit inside the avatar at the left of the guild line.
    for (const line of headerLines.slice(0, 3)) {
      for (const w of line.words) {
        if (w.x0 < avatarHi && isDigitToken(w.text)) {
          const v = parseIntegerToken(w.text);
          if (v !== null && v >= 1 && v <= 200) card.avatar_level = v;
        }
      }
    }
    if (headerLines[1]) {
      const guildToks = headerLines[1].words.filter(
        (w) => !(w.x0 < avatarHi && isDigitToken(w.text)),
      );
      const guild = guildToks.map((w) => w.text).join(' ').trim();
      if (guild) card.guild_name = guild;
    }
    if (!card.position && headerLines[0].words.length > nameToks.length + badgeToks.length) {
      // no-op: badge already attempted above
    }
  }

  const bodyLines = personalIdx >= 0 ? lines.slice(personalIdx + 1) : lines;
  for (const line of bodyLines) {
    const hit = findLabelInLine(line.words);
    if (!hit) continue;
    const valueToks = line.words.slice(hit.labelTokenCount);
    const valueText = valueToks.map((w) => w.text).join(' ').trim();
    if (hit.type === 'int') {
      card[hit.field] = valueText ? parseIntegerToken(valueText.replace(/\s+/g, '')) : null;
    } else if (hit.type === 'days') {
      card.days_joined_raw = valueText || null;
      card.days_joined_days = valueText ? parseIntegerToken(valueText) : null;
    } else {
      card[hit.field] = valueText || null;
    }
  }

  for (const [, field] of CARD_LABELS) {
    // Skyward Bond can be visibly blank: null means blank, not unreadable.
    if (field === 'skyward_bond') continue;
    const key = field === 'days_joined' ? 'days_joined_raw' : field;
    if (card[key] === null || card[key] === undefined) {
      if (!card.missing_fields.includes(field)) card.missing_fields.push(field);
    }
  }
  if (!card.name) card.missing_fields.unshift('name');
  return card;
}

/** Label lines of the right card with their y centre, used to place per-line digit crops (F10-F19). */
export function cardValueLines(words, height) {
  const tolerance = Math.max(8, height * 0.011);
  const out = [];
  for (const line of groupWordsIntoLines(words || [], tolerance)) {
    const hit = findLabelInLine(line.words);
    if (hit && (hit.type === 'int' || hit.type === 'days')) out.push({ field: hit.field, type: hit.type, cy: line.cy });
  }
  return out;
}

export function chooseSelectedIndex(rowMeans) {
  if (!rowMeans?.length) return null;
  const sorted = [...rowMeans].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  let minIdx = 0;
  let minVal = Infinity;
  rowMeans.forEach((m, i) => { if (m < minVal) { minVal = m; minIdx = i; } });
  if (minVal < 130 && median - minVal > 35) return minIdx;
  return null;
}

export function stitchCardIntoRows(rows, card, selectedIndex, options = {}) {
  const out = (rows || []).map((r) => ({ ...r, is_selected: false, card: null }));
  const flags = [];
  if (!card || selectedIndex === null || selectedIndex === undefined || !out[selectedIndex]) {
    return { rows: out, flags: ['card_not_stitched'] };
  }
  const row = out[selectedIndex];
  const nameScore = nameSimilarity(card.name || '', row.name_raw || '');
  const posOk = !card.position || !row.position ||
    normalizeKey(card.position) === normalizeKey(row.position);
  // Name text can be unreadable (stylized CJK); the dark selected row plus
  // agreeing numbers links the card without trusting the name read.
  const numbersAgree = (card.weekly_activity_current != null && row.activity_value != null
      && Number(card.weekly_activity_current) === Number(row.activity_value))
    || (card.weekly_clears != null && row.hero_realm_clears != null
      && Number(card.weekly_clears) === Number(row.hero_realm_clears)
      && (card.avatar_level == null || row.level == null || card.avatar_level === row.level));
  const nameOk = nameScore >= (options.nameThreshold ?? 0.86);
  if (!posOk || (!nameOk && !numbersAgree)) {
    flags.push(`card_link_mismatch(name_similarity=${nameScore.toFixed(2)})`);
    return { rows: out, flags };
  }
  if (!nameOk) flags.push('card_name_unverified');
  if (card.avatar_level != null && row.level != null && card.avatar_level !== row.level) {
    flags.push('card_level_mismatch');
  }
  // Same-week activity must agree between table column and card when the
  // table header is the current Weekly Activity variant.
  if (options.activityKind === 'weekly_current'
    && card.weekly_activity_current != null && row.activity_value != null
    && Number(card.weekly_activity_current) !== Number(row.activity_value)) {
    flags.push('card_activity_mismatch');
  }
  if (card.weekly_clears != null && row.hero_realm_clears != null
    && Number(card.weekly_clears) !== Number(row.hero_realm_clears)) {
    flags.push('card_clears_mismatch');
  }
  row.is_selected = true;
  row.card = card;
  return { rows: out, flags };
}

// ---------------------------------------------------------------------------
// Image fragments (sharp). Border-touch expansion only applies to small cell
// crops on light backgrounds: partial dark pixels on the crop edge mean a
// glyph was cut, so expand into the gutter and retry.
// ---------------------------------------------------------------------------

async function borderDarkRatio(buffer, width, height) {
  const { data } = await sharp(buffer).grayscale().raw().toBuffer({ resolveWithObject: true });
  let dark = 0;
  let total = 0;
  const isDark = (x, y) => data[y * width + x] < 140;
  for (let x = 0; x < width; x++) {
    total += 2;
    if (isDark(x, 0)) dark++;
    if (isDark(x, height - 1)) dark++;
  }
  for (let y = 0; y < height; y++) {
    total += 2;
    if (isDark(0, y)) dark++;
    if (isDark(width - 1, y)) dark++;
  }
  return total ? dark / total : 0;
}


// Otsu threshold (0-255) for a single-channel 8-bit buffer.
export function otsuThreshold(data) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < data.length; i++) hist[data[i]]++;
  const total = data.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let level = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; level = t; }
  }
  return level;
}

export async function cropFragment(imageBuffer, rect, options = {}) {
  const { width: imgW, height: imgH } = options.imageSize;
  const initLeft = clamp(Math.floor(rect.left || 0), 0, imgW - 1);
  const initTop = clamp(Math.floor(rect.top || 0), 0, imgH - 1);
  let cur = {
    left: initLeft,
    top: initTop,
    width: clamp(Math.round(rect.width || 1), 1, imgW - initLeft),
    height: clamp(Math.round(rect.height || 1), 1, imgH - initTop),
  };
  const meta = { rect: { ...cur }, scale: options.scale ?? 2, invert: Boolean(options.invert), pad: options.pad ?? 20 };
  if (options.borderCheck) {
    for (let iter = 0; iter < 3; iter++) {
      const rawCrop = await sharp(imageBuffer).extract(cur).grayscale().png().toBuffer();
      const ratio = await borderDarkRatio(rawCrop, cur.width, cur.height);
      if (ratio <= 0.03 || ratio >= 0.6) break; // clean, or full-bleed background fill
      const dx = Math.max(6, Math.round(imgW * 0.008));
      const dy = Math.max(4, Math.round(imgH * 0.008));
      const left = clamp(cur.left - dx, 0, imgW - 1);
      const top = clamp(cur.top - dy, 0, imgH - 1);
      const right = clamp(cur.left + cur.width + dx, left + 1, imgW);
      const bottom = clamp(cur.top + cur.height + dy, top + 1, imgH);
      if (left === cur.left && top === cur.top && right === cur.left + cur.width && bottom === cur.top + cur.height) break;
      cur = { left, top, width: right - left, height: bottom - top };
    }
  }
  meta.rect = cur;
  const maxW = options.maxWidth ?? 1800;
  const scale = Math.min(meta.scale, Math.max(1, maxW / cur.width));
  meta.scale = scale;
  let pipeline = sharp(imageBuffer)
    .extract(cur)
    .resize({ width: Math.max(1, Math.round(cur.width * scale)), kernel: 'lanczos3' })
    .grayscale();
  if (meta.invert) pipeline = pipeline.negate({ alpha: false });
  let prepared = pipeline.normalize().sharpen();
  if (options.binarize === 'otsu') {
    // Single-cell crops (badge pill): plain Otsu, then flip so ink is black.
    const grayBuf = await prepared.png().toBuffer();
    const g = await sharp(grayBuf).removeAlpha().toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
    const level = otsuThreshold(g.data);
    // Polarity from the centre of the crop (the cell content), not the border.
    let dark = 0;
    let total = 0;
    const { width: gw, height: gh } = g.info;
    for (let y = Math.floor(gh * 0.25); y < Math.ceil(gh * 0.75); y++) {
      for (let x = Math.floor(gw * 0.25); x < Math.ceil(gw * 0.75); x++) {
        total++;
        if (g.data[y * gw + x] <= level) dark++;
      }
    }
    const flip = dark > total / 2;
    const out = Buffer.allocUnsafe(g.data.length);
    for (let i = 0; i < out.length; i++) out[i] = (g.data[i] > level) !== flip ? 255 : 0;
    // Remove dark margins connected to the crop edge (area around a flipped pill).
    const stack = [];
    const push = (x, y) => { const i = y * gw + x; if (out[i] === 0) { out[i] = 255; stack.push(i); } };
    for (let x = 0; x < gw; x++) { push(x, 0); push(x, gh - 1); }
    for (let y = 0; y < gh; y++) { push(0, y); push(gw - 1, y); }
    while (stack.length) {
      const i = stack.pop();
      const x = i % gw;
      const y = (i - x) / gw;
      if (x > 0) push(x - 1, y);
      if (x < gw - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < gh - 1) push(x, y + 1);
    }
    prepared = sharp(out, { raw: { width: g.info.width, height: g.info.height, channels: 1 } });
  } else if (options.binarize !== false && options.binarize !== 'none') {
    // Tesseract returns empty/garbled text on mid-gray game UI crops and drops
    // light text on dark bars (selected row, card header, badge pills). Ink is
    // taken as |pixel - local background| so both polarities become black text
    // on white, then Otsu picks the cut.
    const grayBuf = await prepared.png().toBuffer();
    const mono = () => sharp(grayBuf).removeAlpha().toColourspace('b-w');
    const g = await mono().raw().toBuffer({ resolveWithObject: true });
    const bg = await mono().blur(Math.max(2, options.bgSigma ?? Math.min(40, Math.max(6, Math.round(g.info.height * 0.25))))).raw().toBuffer();
    const diff = Buffer.allocUnsafe(g.data.length);
    for (let i = 0; i < diff.length; i++) diff[i] = Math.min(255, Math.abs(g.data[i] - bg[i]) * 3);
    const cut = Math.max(12, otsuThreshold(diff));
    const out = Buffer.allocUnsafe(diff.length);
    for (let i = 0; i < out.length; i++) out[i] = diff[i] > cut ? 0 : 255;
    prepared = sharp(out, { raw: { width: g.info.width, height: g.info.height, channels: 1 } });
  }
  const buffer = await prepared
    .extend({ top: meta.pad, bottom: meta.pad, left: meta.pad, right: meta.pad, background: { r: 255, g: 255, b: 255 } })
    .png()
    .toBuffer();
  return { buffer, meta };
}

async function recognizeWords(worker, fragment, options = {}) {
  const psm = options.psm ?? 6;
  const whitelist = options.whitelist ?? '';
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm),
    tessedit_char_whitelist: whitelist,
  });
  let timer = null;
  const timeoutMs = options.timeoutMs ?? 45000;
  // tesseract.js >= 6 only returns word boxes when blocks output is requested.
  const recognizePromise = worker.recognize(fragment.buffer, {}, { blocks: true });
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('OCR pass timeout'), { code: 'OCR_PASS_TIMEOUT' })), timeoutMs);
  });
  let ret;
  try {
    ret = await Promise.race([recognizePromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  const rawWords = Array.isArray(ret.data?.words) && ret.data.words.length
    ? ret.data.words
    : (ret.data?.blocks || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => (p.lines || []).flatMap((l) => l.words || [])));
  const words = rawWords
    .map((w) => ({
      text: String(w.text || '').trim(),
      confidence: Number(w.confidence ?? 0),
      x0: fragment.meta.rect.left + (w.bbox.x0 - fragment.meta.pad) / fragment.meta.scale,
      y0: fragment.meta.rect.top + (w.bbox.y0 - fragment.meta.pad) / fragment.meta.scale,
      x1: fragment.meta.rect.left + (w.bbox.x1 - fragment.meta.pad) / fragment.meta.scale,
      y1: fragment.meta.rect.top + (w.bbox.y1 - fragment.meta.pad) / fragment.meta.scale,
    }))
    .filter((w) => w.text.length > 0);
  const text = String(ret.data?.text || '').trim();
  return { words, text };
}

// Smallest practical stored copy: AVIF of the (already masked) screenshot.
// Falls back to the given bytes when AVIF encoding is unavailable.
export async function compactImageAvif(buffer) {
  try {
    const out = await sharp(buffer).avif({ quality: 50, effort: 4 }).toBuffer();
    return out.length && out.length < buffer.length ? out : buffer;
  } catch {
    return buffer;
  }
}

export async function getImageSize(buffer) {
  const m = await sharp(buffer).metadata();
  return { width: m.width || 0, height: m.height || 0 };
}

// Run one browser-style pass spec locally (reference implementation of what the
// browser does). Used by tests and the admin audit to prove replay parity.
export async function runPassSpecLocal(buffer, imageSize, spec, worker, timeoutMs) {
  const b = spec.crop.binarize;
  const frag = await cropFragment(buffer, spec.rect, {
    imageSize,
    scale: spec.crop.scale,
    binarize: b === 'otsu' ? 'otsu' : b === 'none' ? false : undefined,
    bgSigma: spec.crop.bgSigma ?? undefined,
    borderCheck: spec.crop.borderCheck,
    invert: spec.crop.invert,
    maxWidth: spec.crop.maxWidth,
    pad: spec.crop.pad,
  });
  return recognizeWords(worker, frag, { psm: spec.ocr.psm, whitelist: spec.ocr.whitelist, timeoutMs });
}

// Self-hosted language data: CJK packs ship in node_modules/@tesseract.js-data
// (lazy-loaded from disk, never fetched from a CDN). English uses the bundled
// default. Worker errors must never become uncaught exceptions in the bot.
function localLangPath(lang) {
  if (lang === 'eng') return null;
  try {
    const dir = path.join(path.dirname(createRequire(import.meta.url).resolve(`@tesseract.js-data/${lang}/package.json`)), '4.0.0_best_int');
    return fs.existsSync(dir) ? dir : null;
  } catch {
    return null;
  }
}

export async function defaultWorkerFactory(lang) {
  const { createWorker } = await import('tesseract.js');
  const langPath = localLangPath(lang);
  return createWorker(lang, 1, {
    ...(langPath ? { langPath, gzip: true } : {}),
    errorHandler: (err) => { console.warn(`[guildActivityExtractor] OCR worker (${lang}) error:`, err?.message || err); },
  });
}

function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dayNum + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const fDayNum = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fDayNum + 3);
  const week = 1 + Math.round((d - firstThu) / (7 * 86400000));
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export async function analyzeSelectedRowDarkness(imageBuffer, options = {}) {
  const { width, height } = options.imageSize;
  const template = options.template || GUILD_PAGE_TEMPLATE;
  const bands = options.rowBands || getRowBands(width, height, template);
  const probe = toPixelRect(
    { x: template.selectedProbe.x, y: template.tableRect.y, w: template.selectedProbe.w, h: template.tableRect.h },
    width, height,
  );
  const { data, info } = await sharp(imageBuffer)
    .extract(probe)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const means = bands.map((band) => {
    const top = clamp(band.top - probe.top, 0, info.height);
    const bottom = clamp(band.bottom - probe.top, top, info.height);
    let sum = 0;
    let count = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = 0; x < info.width; x++) {
        sum += data[y * info.width + x];
        count++;
      }
    }
    return count ? sum / count : 255;
  });
  return { means, selectedIndex: chooseSelectedIndex(means) };
}

const EDITOR_SIGNATURES = ['adobe photoshop', 'photoshop', 'gimp', 'paint.net', 'canva', 'adobe imageready'];

export function parsePngTextKeywords(buffer) {
  const keywords = [];
  if (!buffer || buffer.length < 12) return keywords;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (!isPng) return keywords;
  let offset = 8;
  let chunks = 0;
  while (offset + 12 <= buffer.length && chunks < 200) {
    const len = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    if (type === 'tEXt' || type === 'iTXt') {
      const data = buffer.subarray(offset + 8, offset + 8 + Math.min(len, 4096));
      const nul = data.indexOf(0);
      if (nul > 0) keywords.push(data.subarray(0, nul).toString('latin1'));
    }
    if (type === 'IEND') break;
    offset += 12 + len;
    chunks++;
  }
  return [...new Set(keywords)];
}

// Weak-but-cheap forgery signals. None of these alone proves forgery:
// editor signatures flag files last saved by an image editor, JPEG
// recompression difference (ELA-lite) is stored as a metric for admins.
// PNG screenshots carry no JPEG artifacts, so ELA only applies to JPEGs.
export async function analyzeImageIntegrity(buffer) {
  const head = Buffer.from(buffer).subarray(0, 262144).toString('latin1').toLowerCase();
  const editorSignatures = EDITOR_SIGNATURES.filter((s) => head.includes(s));
  let format = null;
  try {
    format = (await sharp(buffer).metadata()).format || null;
  } catch {}
  let jpegElaMeanAbsDiff = null;
  if (format === 'jpeg') {
    try {
      const orig = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
      const recompressed = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
      const redo = await sharp(recompressed).raw().toBuffer({ resolveWithObject: true });
      if (orig.data.length === redo.data.length) {
        let sum = 0;
        let n = 0;
        const step = 4 * (orig.info.channels || 3);
        for (let i = 0; i < orig.data.length; i += step) {
          sum += Math.abs(orig.data[i] - redo.data[i]);
          n++;
        }
        jpegElaMeanAbsDiff = n ? Math.round((sum / n) * 100) / 100 : null;
      }
    } catch {}
  }
  return {
    format,
    editor_signatures: editorSignatures,
    png_text_keywords: parsePngTextKeywords(buffer),
    jpeg_ela_mean_abs_diff: jpegElaMeanAbsDiff,
  };
}

let extractChain = Promise.resolve();

export async function extractGuildScreenshot(input, options = {}) {
  const run = extractChain.then(() => extractGuildScreenshotInner(input, options));
  extractChain = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------------------
// Browser OCR (replay) mode. The browser runs Tesseract and sends a transcript
// of OCR results keyed by a stable pass spec; the server re-runs this exact
// extraction logic against that transcript with no OCR of its own. When a pass
// is missing, the run stops at the next stage barrier and reports what to read.
// ---------------------------------------------------------------------------
export class NeedMoreOcr extends Error {}

export function normalizePassCrop(crop = {}) {
  const b = crop.binarize;
  return {
    scale: crop.scale ?? 2,
    binarize: b === 'otsu' ? 'otsu' : (b === false || b === 'none') ? 'none' : 'ink',
    bgSigma: crop.bgSigma ?? null,
    borderCheck: Boolean(crop.borderCheck),
    invert: Boolean(crop.invert),
    maxWidth: crop.maxWidth ?? 1800,
    pad: crop.pad ?? 20,
  };
}

export function buildPassSpec(rect, crop, ocr = {}, lang = 'eng') {
  const r = { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
  const c = normalizePassCrop(crop);
  const o = { psm: ocr.psm ?? 6, whitelist: ocr.whitelist || '' };
  const key = [lang, r.left, r.top, r.width, r.height, c.scale, c.binarize, c.bgSigma ?? '', c.borderCheck ? 1 : 0, c.invert ? 1 : 0, c.maxWidth, c.pad, o.psm, o.whitelist].join(':');
  return { key, rect: r, crop: c, ocr: o, lang };
}

// Reject malformed browser transcripts early. Returns a clean transcript object.
export function sanitizeOcrTranscript(raw, { width, height } = {}) {
  const out = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Object.assign(new Error('transcript must be an object'), { code: 'VALIDATION_FAILED' });
  const keys = Object.keys(raw);
  if (keys.length > 900) throw Object.assign(new Error('transcript too large'), { code: 'VALIDATION_FAILED' });
  const okNum = (n) => typeof n === 'number' && Number.isFinite(n);
  for (const key of keys) {
    if (key.length > 160) continue;
    const e = raw[key];
    if (!e || typeof e !== 'object') continue;
    const words = Array.isArray(e.words) ? e.words : [];
    if (words.length > 1500) throw Object.assign(new Error('too many words in one pass'), { code: 'VALIDATION_FAILED' });
    const cleanWords = [];
    for (const w of words) {
      if (!w || typeof w.text !== 'string') continue;
      const text = w.text.slice(0, 80).trim();
      if (!text) continue;
      const box = [w.x0, w.y0, w.x1, w.y1];
      if (!box.every(okNum)) continue;
      if (width && height && (w.x0 < -50 || w.y0 < -50 || w.x1 > width + 50 || w.y1 > height + 50 || w.x1 < w.x0 || w.y1 < w.y0)) continue;
      cleanWords.push({ text, confidence: okNum(w.confidence) ? Math.max(0, Math.min(100, w.confidence)) : 0, x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 });
    }
    out[key] = { words: cleanWords, text: String(e.text || '').slice(0, 2000).trim() };
  }
  return out;
}

async function extractGuildScreenshotInner(input, options = {}) {
  let template = options.template || GUILD_PAGE_TEMPLATE;
  const knownPositions = options.knownPositions || KNOWN_POSITIONS;
  const registry = options.registry || [];
  const submittedAt = options.submittedAt ? new Date(options.submittedAt) : new Date();
  const passStats = { passes: 0, fallbacks: 0 };
  const fragmentMetas = [];
  const fragments = options.collectFragments ? new Map() : null;
  const startedAt = Date.now();
  const rssStart = process.memoryUsage().rss;

  const replay = Boolean(options.ocrTranscript);
  const needs = [];
  const needKeys = new Set();
  let buffer;
  if (replay && input == null) buffer = null;
  else if (Buffer.isBuffer(input)) buffer = input;
  else if (input instanceof Uint8Array) buffer = Buffer.from(input);
  else if (typeof input === 'string') {
    buffer = Buffer.from(input.replace(/^data:image\/\w+;base64,/, ''), 'base64');
  } else {
    throw new TypeError('extractGuildScreenshot expects a Buffer, Uint8Array, or base64 string');
  }

  const imageSha256 = buffer ? createHash('sha256').update(buffer).digest('hex') : (options.imageSha256 || null);
  const baseMeta = {
    schema_version: 1,
    guild_id: options.guildId || null,
    week_key: options.weekKey || isoWeekKey(submittedAt),
    source: options.source || 'website',
    processing_location: replay ? 'client' : 'server',
    trust_level: replay ? 'client_extracted' : 'server_extracted',
    extractor: {
      engine: options.engineName || (replay ? 'tesseract.js-browser' : 'tesseract.js'),
      version: options.engineVersion || '7.x',
      template_profile: template.name,
    },
    image_sha256: imageSha256,
    submitted_by: options.submittedBy || null,
    submitted_at: submittedAt.toISOString(),
    supersedes_report_id: options.supersedesReportId || null,
  };

  const finish = (status, report, reasons) => ({
    status,
    reasons,
    report,
    fragmentMetas,
    fragments,
    stats: {
      durationMs: Date.now() - startedAt,
      passes: passStats.passes,
      fallbacks: passStats.fallbacks,
      rssDeltaMb: Math.round(((process.memoryUsage().rss - rssStart) / 1048576) * 10) / 10,
    },
  });

  // Memory gate (same policy as other heavy image work). Skippable for CLI/dev.
  let memoryExclusiveName = null;
  if (options.memoryGate !== false && !replay) {
    try {
      const mp = await import('../utils/memoryPressure.js');
      const gate = mp.canAfford('large', { name: 'guild-activity-ocr' });
      if (!gate.ok) {
        return finish('deferred_memory', { ...baseMeta, rows: [], page: {} }, [`memory_gate:${gate.reason}`]);
      }
      mp.beginExclusive('guild-activity-ocr');
      memoryExclusiveName = 'guild-activity-ocr';
    } catch { /* gate unavailable in this runtime; proceed */ }
  }

  let engWorker = null;
  try {
    const sharpMeta = buffer ? await sharp(buffer).metadata() : { width: options.imageSize?.width, height: options.imageSize?.height, format: null };
    const W = sharpMeta.width;
    const H = sharpMeta.height;
    if (!W || !H) {
      return finish('rejected', { ...baseMeta, rows: [], page: {} }, ['invalid_image']);
    }
    if (W < template.minWidth || H < 30) {
      return finish('rejected', { ...baseMeta, rows: [], page: {}, image: { width: W, height: H } }, ['image_too_small']);
    }
    // No aspect-ratio rejection: the page is located from its on-screen
    // anchors and re-projected below, so a cropped screenshot is accepted as
    // long as the required row details are readable.
    const imageSize = { width: W, height: H };
    const integrity = buffer
      ? await analyzeImageIntegrity(buffer).catch(() => ({
        format: sharpMeta.format || null, editor_signatures: [], png_text_keywords: [], jpeg_ela_mean_abs_diff: null,
      }))
      : { format: null, editor_signatures: [], png_text_keywords: [], jpeg_ela_mean_abs_diff: null };
    const engFactory = options.engWorkerFactory || (() => defaultWorkerFactory('eng'));
    engWorker = replay ? null : await engFactory();

    // Single OCR entry point: local Tesseract (crop + recognise) or transcript replay.
    // Scale relative to the effective full-UI width (using calibration when cropped)
    // and cap upscaling so cropped regions aren't shredded by 8x-10x magnification.
    const ocr = async (rect, crop0 = {}, ocrOpts = {}, extra = {}) => {
      if (!rect || rect.left >= W - 2 || rect.top >= H - 2 || rect.width < 4 || rect.height < 4) {
        return { words: [], text: '' };
      }
      const effW = template.calibrated?.ax ? (template.calibrated.ax * W) : W;
      const lowResUp = effW < 1600 ? Math.min(2.4, 1600 / effW) : 1;
      const baseScale = crop0.scale ?? 2;
      const scaled = Math.min(Math.max(baseScale, 4.2), baseScale * lowResUp);
      const crop = lowResUp > 1 && !extra.noLowRes && !String(extra.name || '').startsWith('calib')
        ? { ...crop0, scale: scaled, maxWidth: Math.max(crop0.maxWidth ?? 1800, 3200) }
        : crop0;
      if (!replay) {
        const frag = await cropFragment(buffer, rect, { imageSize, ...crop });
        extra.book?.(frag);
        return recognizeWords(extra.worker || engWorker, frag, { timeoutMs: options.passTimeoutMs, ...ocrOpts });
      }
      const spec = buildPassSpec(rect, crop, ocrOpts, extra.lang || 'eng');
      const hit = options.ocrTranscript[spec.key];
      if (hit) return hit;
      if (!needKeys.has(spec.key)) { needKeys.add(spec.key); needs.push({ ...spec, name: extra.name || null }); }
      return { words: [], text: '' };
    };
    // Stop at a stage boundary when the browser still owes passes.
    const barrier = () => { if (replay && needs.length) throw new NeedMoreOcr('need_more_ocr'); };

    const runFragment = async (name, rectSpec, fragOptions = {}, ocrOptions = {}) => {
      const rect = toPixelRect(rectSpec, W, H);
      passStats.passes++;
      return ocr(rect, fragOptions, ocrOptions, {
        name,
        book: (fragment) => {
          fragmentMetas.push({ name, rect: fragment.meta.rect, scale: fragment.meta.scale, invert: fragment.meta.invert });
          if (fragments) fragments.set(name, fragment.buffer);
        },
      });
    };

    // Header/footer validation strips first: cheap early exit on wrong image.
    let headerRes = await runFragment('header', template.headerRect, { scale: 2 }, { psm: 6 });
    let activityKind = detectActivityKind(headerRes.text);
    let headerOk = isGuildMembersHeader(headerRes.text);
    // Different resolution/aspect/crop: locate the page from on-screen anchors
    // and re-project the template. A layout that already matches is untouched.
    // Requested in the same round as the header so it costs no extra round trip.
    const earlyReject = replay && headerOk && (
      (options.rejectLastWeek && activityKind === 'last_week')
      || (options.rejectCurrentWeek && activityKind === 'weekly_current' && isClearCurrentWeekHeader(headerRes.text))
    );
    let calTop = null;
    let calBottom = null;
    if (options.calibrate !== false && !earlyReject) {
      calTop = await ocr(toPixelRect({ x: 0, y: 0, w: 1, h: 0.55 }, W, H), { scale: 3, maxWidth: 3000 }, { psm: 11 }, { name: 'calib_top' });
      calBottom = await ocr(toPixelRect({ x: 0, y: 0.86, w: 0.5, h: 0.14 }, W, H), { scale: 3, maxWidth: 3000 }, { psm: 11 }, { name: 'calib_bottom' });
    }
    barrier();
    if (calTop) {
      const calibrated = deriveCalibratedTemplate(template, calTop.words, calBottom.words, W, H);
      const c = calibrated?.calibrated;
      const identity = c && Math.abs(c.ax - 1) < 0.03 && Math.abs(c.ay - 1) < 0.03 && Math.abs(c.bx) < 0.012 && Math.abs(c.by) < 0.012;
      if (calibrated && !identity) {
        const baseTpl = template;
        template = calibrated;
        // The card may sit elsewhere than the table suggests: fit it on its own labels.
        const calCard = await ocr(toPixelRect({ x: 0.4, y: 0.1, w: 0.6, h: 0.9 }, W, H), { scale: 2, maxWidth: 3000 }, { psm: 11 }, { name: 'calib_card' });
        barrier();
        template = applyCardCalibration({ ...calibrated, cardRect: baseTpl.cardRect, cardBadge: baseTpl.cardBadge, cardName: baseTpl.cardName }, calCard.words, W, H);
        if (!template.cardCalibrated) template = calibrated;
        // Smaller UI scale needs a bigger upscale for the two-line header cells.
        const uiScale = (c.ax * W) / (template.anchors?.refW || 1917);
        const hdrScale = Math.min(4, Math.max(3, 2.6 / Math.max(0.3, uiScale)));
        headerRes = await ocr(toPixelRect(template.headerRect, W, H), { scale: hdrScale, maxWidth: 4000 }, { psm: 6 }, { name: 'header', noLowRes: true });
        barrier();
        activityKind = detectActivityKind(headerRes.text);
        headerOk = isGuildMembersHeader(headerRes.text);
      }
    }
    // Tesseract's first header read can mangle "Activity" at some resolutions
    // ("etiity"), which used to reject a perfectly good screenshot. Before
    // giving up, retry the strip with stronger upscales and thresholds. The
    // browser path already retries with different sharpening.
    if (!replay && (!headerOk || activityKind === 'unknown')) {
      const retries = [
        { crop: { scale: 3 }, ocr: { psm: 6 } },
        { crop: { scale: 4, maxWidth: 5000 }, ocr: { psm: 6 } },
        { crop: { scale: 3, binarize: 'otsu' }, ocr: { psm: 6 } },
        { crop: { scale: 3, invert: true }, ocr: { psm: 6 } },
      ];
      for (let i = 0; i < retries.length; i++) {
        const r = retries[i];
        const res = await runFragment(`header_retry_${i + 1}`, template.headerRect, r.crop, r.ocr);
        const kind = detectActivityKind(res.text);
        const ok = isGuildMembersHeader(res.text);
        if (ok && kind !== 'unknown') {
          headerRes = res;
          activityKind = kind;
          headerOk = true;
          break;
        }
      }
      barrier();
    }
    // Full-image OCR fallback when the fixed header strip didn't match (e.g. tight/cropped screenshot).
    // Any cropped screenshot with readable guild member rows is accepted regardless of aspect ratio or crop bounds.
    let usedFullCropFallback = false;
    let fullCropRes = null;
    let freeformParsed = null;
    if (!headerOk || activityKind === 'unknown') {
      fullCropRes = await ocr(
        { left: 0, top: 0, width: W, height: H },
        { scale: W < 1000 ? 3 : 2, binarize: false, maxWidth: 3200 },
        { psm: 6 },
        { name: 'full_crop', noLowRes: true },
      );
      barrier();
      let fullKind = detectActivityKind(fullCropRes.text);
      let fullHeaderOk = isGuildMembersHeader(fullCropRes.text);
      if (fullKind !== 'unknown') activityKind = fullKind;
      if (fullHeaderOk) headerOk = true;
      freeformParsed = parseFreeformTableRows(fullCropRes.words, { width: W, height: H, knownPositions });
      if (!freeformParsed.rows.length) {
        const inkCrop = await ocr(
          { left: 0, top: 0, width: W, height: H },
          { scale: W < 1000 ? 2.5 : 2, binarize: 'ink', maxWidth: 3200 },
          { psm: 6 },
          { name: 'full_crop_ink', noLowRes: true },
        );
        barrier();
        const inkKind = detectActivityKind(inkCrop.text);
        if (inkKind !== 'unknown' && activityKind === 'unknown') activityKind = inkKind;
        if (isGuildMembersHeader(inkCrop.text)) headerOk = true;
        const inkParsed = parseFreeformTableRows(inkCrop.words, { width: W, height: H, knownPositions });
        if (inkParsed.rows.length) {
          freeformParsed = inkParsed;
          fullCropRes = inkCrop;
        }
      }
      let activityKindInferred = false;
      if (freeformParsed.rows.length >= 1) {
        usedFullCropFallback = true;
        if (activityKind === 'unknown') {
          activityKind = options.rejectCurrentWeek ? 'last_week' : 'weekly_current';
          activityKindInferred = true;
        }
        headerOk = true;
      }
    }

    const visibleAreaRatio = (r) => {
      if (!r || !(r.w > 0) || !(r.h > 0)) return 0;
      const ox = Math.max(0, Math.min(1, r.x + r.w) - Math.max(0, r.x));
      const oy = Math.max(0, Math.min(1, r.y + r.h) - Math.max(0, r.y));
      return (ox / r.w) * (oy / r.h);
    };
    const hasFooterInImage = visibleAreaRatio(template.footerRect) >= 0.35;
    const hasUidInImage = visibleAreaRatio(template.uidRect) >= 0.35;
    const hasCardInImage = visibleAreaRatio(template.cardRect) >= 0.5;
    const hasTableInImage = visibleAreaRatio(template.tableRect) >= 0.1;

    // Disambiguate the activity column header cell in isolation when the wide
    // header read couldn't distinguish "Last Week's Activity" vs "Weekly Activity"
    // (or returned an ambiguous single "Weekly" from the adjacent clears column).
    if (!usedFullCropFallback && headerOk && (
      activityKind === 'unknown'
      || (options.rejectCurrentWeek && activityKind === 'weekly_current' && !isClearCurrentWeekHeader(headerRes.text))
      || (options.rejectLastWeek && activityKind === 'last_week' && !isClearLastWeekHeader(headerRes.text))
    )) {
      const actHdrX = Math.max(0, template.columns.activity.x - 0.015);
      const actHdrY = Math.max(0, template.headerRect.y - 0.015);
      const actHdrSpec = {
        x: actHdrX,
        y: actHdrY,
        w: Math.min(1 - actHdrX, template.columns.activity.w + 0.025),
        h: Math.min(1 - actHdrY, template.headerRect.h + 0.025),
      };
      const actHdrRect = toPixelRect(actHdrSpec, W, H);
      const actCellInkP = ocr(actHdrRect, { scale: 4, maxWidth: 2400, binarize: 'ink' }, { psm: 6 }, { name: 'activity_header_ink', noLowRes: true });
      const actCellNoneP = ocr(actHdrRect, { scale: 4, maxWidth: 2400, binarize: false }, { psm: 6 }, { name: 'activity_header_none', noLowRes: true });
      const [actCellInk, actCellNone] = await Promise.all([actCellInkP, actCellNoneP]);
      barrier();
      const cellKinds = [actCellInk, actCellNone].map((r) => detectActivityKind(r?.text || ''));
      if (cellKinds.includes('last_week') && !cellKinds.includes('weekly_current')) {
        activityKind = 'last_week';
      } else if (cellKinds.includes('weekly_current') && !cellKinds.includes('last_week')) {
        activityKind = 'weekly_current';
      } else if (cellKinds.includes('last_week')) {
        activityKind = 'last_week';
      } else if (cellKinds.includes('weekly_current')) {
        activityKind = 'weekly_current';
      }
    }

    // Browser mode: reject a wrong tab before the browser reads the rest.
    let footerRes = { text: '', words: [] };
    const wrongWeekTab = (options.rejectLastWeek && activityKind === 'last_week')
      || (options.rejectCurrentWeek && activityKind === 'weekly_current' && usedFullCropFallback === false);
    if (!usedFullCropFallback && (!replay || (headerOk && activityKind !== 'unknown' && !wrongWeekTab))) {
      if (replay) {
        // Fixed template passes, requested together to save round trips.
        if (hasFooterInImage) await runFragment('footer', template.footerRect, { scale: 2 }, { psm: 6 });
        if (hasUidInImage) await runFragment('uid', template.uidRect, { scale: 4 }, { psm: 7 });
        if (hasTableInImage) await runFragment('table', template.tableRect, { scale: 2 }, { psm: 6 });
        if (hasCardInImage) {
          await runFragment('card', template.cardRect, { scale: 2 }, { psm: 6 });
          await ocr(toPixelRect(template.cardName, W, H), { scale: 3, binarize: 'otsu' }, { psm: 7 }, { name: 'card_name' });
        }
        barrier();
      }
      if (hasFooterInImage) footerRes = await runFragment('footer', template.footerRect, { scale: 2 }, { psm: 6 });
    }
    const footer = parseFooterCounts(usedFullCropFallback ? fullCropRes.text : footerRes.text);
    if (!headerOk || activityKind === 'unknown') {
      return finish('rejected', {
        ...baseMeta,
        page: { header_text: headerRes.text || fullCropRes?.text || '', footer_raw: footer.raw, activity_kind: activityKind },
        rows: [],
      }, ['full_image_validation_failed']);
    }
    if (options.rejectLastWeek && activityKind === 'last_week') {
      // Past-week tab ("Last Week's Activity"): only accepted during the Monday grace window.
      return finish('rejected', {
        ...baseMeta,
        page: { header_text: headerRes.text || fullCropRes?.text || '', footer_raw: footer.raw, activity_kind: activityKind },
        rows: [],
      }, ['wrong_week_tab']);
    }
    if (options.rejectCurrentWeek && activityKind === 'weekly_current' && !usedFullCropFallback) {
      // Monday before the closing cutoff: the in-game Weekly Activity tab already
      // reset for the new week, so players must upload "Last Week's Activity".
      return finish('rejected', {
        ...baseMeta,
        page: { header_text: headerRes.text || fullCropRes?.text || '', footer_raw: footer.raw, activity_kind: activityKind },
        rows: [],
      }, ['wrong_week_tab_monday']);
    }

    let extractedUid = null;
    let rowBands;
    let rows;
    let darkness = { means: [], selectedIndex: null };
    let card = {
      name: null, guild_name: null, position: null, avatar_level: null, region: null, language: null,
      days_joined_raw: null, days_joined_days: null, weekly_activity_current: null, weekly_treasure_tokens: null,
      total_treasure_tokens: null, weekly_clears: null, last_week_clears: null, skyward_bond: null, highest_floor: null,
      missing_fields: [],
    };
    const expectedUidForRead = normalizeUid(options.submitterUid || options.claimedUid);
    const uidPpocr = replay ? (options.openWorldLangs || []).find(isPpocr) : null;

    if (usedFullCropFallback) {
      extractedUid = extractUidFromText(fullCropRes.text);
      rowBands = freeformParsed.rowBands;
      rows = freeformParsed.rows;
    } else {
      if (hasUidInImage) {
        // Screenshot-owner UID (bottom-left "ID:..."): binds this image to the
        // game account that took it, used by submitter verification below.
        const uidRes = await runFragment('uid', template.uidRect, { scale: 4 }, { psm: 7 });
        extractedUid = extractUidFromText(uidRes.text);
        if (uidPpocr) {
          passStats.passes++;
          const nres = await ocr(toPixelRect(template.uidRect, W, H), { scale: 4 }, { psm: 7 }, { name: 'uid_neural', lang: uidPpocr });
          const nUid = extractUidFromText(nres.text);
          const nConf = nres.words?.length ? nres.words.reduce((a, x) => a + x.confidence, 0) / nres.words.length : 0;
          if (nUid && nUid.length === 10 && nConf >= 85) extractedUid = nUid;
        }
        const uidNeedsRecheck = expectedUidForRead && !uidsEquivalent(extractedUid, expectedUidForRead);
        if (!extractedUid || extractedUid.length !== 10 || uidNeedsRecheck) {
          const votes = new Map();
          const ud = template.uidDigits;
          const starts = ud ? ud.starts : [0.016, 0.020, 0.022];
          const endX = ud ? ud.x1 : 0.096;
          for (const x0 of starts) {
            for (const scale of [4, 5]) {
              for (const mode of ['otsu', 'ink']) {
                const rectSpec = { x: x0, y: template.uidRect.y, w: endX - x0, h: template.uidRect.h };
                const res = await runFragment(`uid_digits_${x0}_${scale}_${mode}`, rectSpec, { scale, binarize: mode, bgSigma: 10 }, { psm: 7, whitelist: '0123456789' });
                let digits = String(res.text || '').replace(/[^0-9]/g, '');
                if (digits.length > 10 && digits.length <= 13) digits = digits.slice(-10);
                if (digits.length >= 8) votes.set(digits, (votes.get(digits) || 0) + (digits.length === 10 ? 2 : 1));
              }
            }
          }
          const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
          if (ranked.length) {
            const expectedVote = expectedUidForRead
              ? ranked.find(([digits]) => uidsEquivalent(digits, expectedUidForRead))
              : null;
            extractedUid = expectedVote ? expectedVote[0] : ranked[0][0];
          }
          barrier();
        }
      }

      // Main table pass: one recognition over the body crop, words carry boxes.
      const tableRes = hasTableInImage ? await runFragment('table', template.tableRect, { scale: 2 }, { psm: 6 }) : { words: [], text: '' };
      rowBands = refineRowBands(tableRes.words, W, H, template);
      rows = parseTableWords(tableRes.words, { width: W, height: H, template, knownPositions, rowBands });
      if (!rows.some((r) => r.name_raw && r.activity_value !== null)) {
        const rescued = parseFreeformTableRows(tableRes.words, { width: W, height: H, knownPositions });
        if (rescued.rows.length) {
          rows = rescued.rows;
          rowBands = rescued.rowBands;
        } else {
          const bodyRes = await ocr(
            { left: 0, top: 0, width: W, height: H },
            { scale: W < 1000 ? 3 : 2, binarize: false, maxWidth: 3200 },
            { psm: 6 },
            { name: 'full_crop', noLowRes: true },
          );
          barrier();
          const bodyParsed = parseFreeformTableRows(bodyRes.words, { width: W, height: H, knownPositions });
          if (bodyParsed.rows.length) {
            rows = bodyParsed.rows;
            rowBands = bodyParsed.rowBands;
            usedFullCropFallback = true;
            if (!extractedUid) extractedUid = extractUidFromText(bodyRes.text);
          }
        }
      }

      if (!usedFullCropFallback) {
        // Selected row by darkness (cheap pixel probe, no OCR).
        darkness = buffer
          ? await analyzeSelectedRowDarkness(buffer, { imageSize, template, rowBands })
          : { means: [], selectedIndex: null };

        // Targeted fallbacks on the same English worker.
        const digitField = async (rowIdx, field) => {
          const rect = rowCellRect(rowBands[rowIdx], template.columns[field], W);
          if (rect.left >= W - 2 || rect.top >= H - 2) return null;
          const res = await ocr(rect, { scale: 3, borderCheck: true, binarize: 'otsu' }, { psm: 7, whitelist: '0123456789' }, {
            name: `row${rowIdx + 1}_${field}_digits`,
            book: (frag) => {
              fragmentMetas.push({ name: `row${rowIdx + 1}_${field}_digits`, rect: frag.meta.rect, scale: frag.meta.scale, invert: false });
              if (fragments) fragments.set(`row${rowIdx + 1}_${field}_digits`, frag.buffer);
              passStats.fallbacks++;
            },
          });
          const text = res.words.map((w) => w.text).join('') || res.text;
          return parseIntegerToken(text.replace(/[^0-9OoIl|]/g, ''));
        };

        for (const row of rows) {
          if (row.activity_value === null || (row.confidence.activity !== null && row.confidence.activity < 75)) {
            const v = await digitField(row.row_index, 'activity');
            if (v !== null) { row.activity_value = v; row.flags = row.flags.filter((f) => f !== 'activity_missing'); }
          }
          if (row.hero_realm_clears === null || (row.confidence.clears !== null && row.confidence.clears < 75)) {
            const v = await digitField(row.row_index, 'clears');
            if (v !== null) { row.hero_realm_clears = v; row.flags = row.flags.filter((f) => f !== 'hero_clears_missing'); }
          }
          if (row.level === null || row.level < 1 || row.level > 200) {
            const v = await digitField(row.row_index, 'level');
            if (v !== null && v >= 1 && v <= 200) { row.level = v; row.flags = row.flags.filter((f) => f !== 'level_missing'); }
          }
          if (!row.position || row.flags.includes('position_unverified') || !knownPositions.some((p) => normalizeKey(p) === normalizeKey(row.position))) {
            const bb = row.position_bbox;
            const rects = [];
            if (bb) {
              const bLeft = clamp(Math.floor(bb.x0 - 6), 0, W - 1);
              const bTop = clamp(Math.floor(bb.y0 - 6), 0, H - 1);
              rects.push({
                left: bLeft,
                top: bTop,
                width: clamp(Math.ceil(bb.x1 - bb.x0 + 12), 1, W - bLeft),
                height: clamp(Math.ceil(bb.y1 - bb.y0 + 12), 1, H - bTop),
              });
            }
            const colBadge = rowCellRect(rowBands[row.row_index], template.columns.badge, W, 0.2);
            if (colBadge.left < W - 2 && colBadge.top < H - 2) rects.push(colBadge);
            let bestPos = null;
            let bestScore = 0.6;
            outer: for (const badgeRect of rects) {
              for (const mode of ['otsu', 'ink']) {
                const res = await ocr(badgeRect, { scale: 4, binarize: mode, bgSigma: 12 }, { psm: 7 }, {
                  name: `row${row.row_index + 1}_badge_${mode}`,
                  book: (frag) => {
                    fragmentMetas.push({ name: `row${row.row_index + 1}_badge_${mode}`, rect: frag.meta.rect, scale: frag.meta.scale, invert: false });
                    if (fragments && !fragments.has(`row${row.row_index + 1}_badge`)) fragments.set(`row${row.row_index + 1}_badge`, frag.buffer);
                    passStats.fallbacks++;
                  },
                });
                const txt = res.words.map((w) => w.text).join(' ').trim();
                for (const known of knownPositions) {
                  const sc = nameSimilarity(txt, known);
                  if (sc > bestScore) { bestScore = sc; bestPos = known; }
                }
                if (bestScore >= 0.9) break outer;
              }
            }
            if (bestPos) {
              row.position = bestPos;
              row.flags = row.flags.filter((f) => f !== 'position_unverified' && f !== 'position_missing');
            }
          }
        }

        if (hasCardInImage) {
          // Card pass: one recognition over the right panel crop.
          const cardRes = await runFragment('card', template.cardRect, { scale: 2 }, { psm: 6 });
          card = parseCardWords(cardRes.words, { width: W, height: H, cardRect: template.cardRect });
          const cardNameRect = toPixelRect(template.cardName, W, H);
          {
            const res = await ocr(cardNameRect, { scale: 3, binarize: 'otsu' }, { psm: 7 }, {
              name: 'card_name',
              book: (nameFrag) => {
                fragmentMetas.push({ name: 'card_name', rect: nameFrag.meta.rect, scale: nameFrag.meta.scale, invert: false });
                if (fragments) fragments.set('card_name', nameFrag.buffer);
                passStats.fallbacks++;
              },
            });
            const txt = res.words.map((w) => w.text).join(' ').trim();
            if (txt) { card.name = txt; card.missing_fields = card.missing_fields.filter((f) => f !== 'name'); }
          }
          for (const line of cardValueLines(cardRes.words, H)) {
            const cr = template.cardRect;
            const rowH = 0.0583 * cr.h * H;
            const cLeft = clamp(Math.floor((cr.x + 0.483 * cr.w) * W), 0, W - 1);
            const cTop = clamp(Math.round(line.cy - rowH / 2), 0, H - 1);
            const rect = {
              left: cLeft,
              top: cTop,
              width: clamp(Math.round(0.509 * cr.w * W), 1, W - cLeft),
              height: clamp(Math.round(rowH), 1, H - cTop),
            };
            const res = await ocr(rect, { scale: 3, binarize: 'otsu' }, { psm: 7, whitelist: line.type === 'days' ? '0123456789d' : '0123456789' }, {
              name: `card_${line.field}`,
              book: (frag) => {
                fragmentMetas.push({ name: `card_${line.field}`, rect: frag.meta.rect, scale: frag.meta.scale, invert: false });
                if (fragments) fragments.set(`card_${line.field}`, frag.buffer);
                passStats.fallbacks++;
              },
            });
            const digits = res.words.map((w) => w.text).join('').replace(/\s+/g, '');
            const v = parseIntegerToken(digits.replace(/[^0-9]/g, ''));
            if (v === null) continue;
            if (line.type === 'days') { card.days_joined_days = v; card.days_joined_raw = `${v}d`; card.missing_fields = card.missing_fields.filter((f) => f !== 'days_joined'); }
            else card[line.field] = v;
          }
          if (!card.position || !knownPositions.some((p) => normalizeKey(p) === normalizeKey(card.position))) {
            let bestScore = 0.6;
            let bestPos = null;
            for (const mode of ['otsu', 'ink']) {
              const res = await ocr(toPixelRect(template.cardBadge, W, H), { scale: 4, binarize: mode, bgSigma: 12 }, { psm: 7 }, {
                name: `card_badge_${mode}`,
                book: (frag) => {
                  fragmentMetas.push({ name: `card_badge_${mode}`, rect: frag.meta.rect, scale: frag.meta.scale, invert: false });
                  if (fragments && mode === 'otsu') fragments.set('card_badge', frag.buffer);
                  passStats.fallbacks++;
                },
              });
              const txt = res.words.map((w) => w.text).join(' ').trim();
              for (const known of knownPositions) {
                const sc = nameSimilarity(txt, known);
                if (sc > bestScore) { bestScore = sc; bestPos = known; }
              }
              if (bestScore >= 0.9) break;
            }
            card.position = bestPos;
            if (bestPos) card.missing_fields = card.missing_fields.filter((f) => f !== 'position');
          }
        }
        // One browser round for all row/card fallbacks above.
        barrier();
      }
    }

    // Registry matching now; CJK fallbacks lazy-loaded only for unresolved names.
    let needsCjk = [];
    for (const row of rows) {
      if (!row.name_raw) continue;
      const match = matchRegisteredName(row.name_raw, registry);
      row.registry_match = match;
      const garbled = /[^\p{L}\p{N}\s-]/u.test(row.name_raw) && (row.confidence.name ?? 100) < 70;
      if (registry.length && !match.matched) needsCjk.push(row);
      else if (!registry.length && garbled) needsCjk.push(row);
    }

    // A client with the neural reader reads Chinese/Japanese/Latin names in one
    // pass, far better than three Tesseract languages x three image variants. Its
    // read is reused by the open-world pass below (same spec key, read once).
    const ppocrLang = replay ? (options.openWorldLangs || []).find(isPpocr) : null;
    if (ppocrLang && needsCjk.length) {
      for (const row of needsCjk) {
        const nameRect = row._nameRect || rowCellRect(rowBands[row.row_index], template.columns.name, W);
        passStats.fallbacks++;
        const res = await ocr(nameRect, { scale: 3, borderCheck: true }, { psm: 7 }, { worker: null, lang: ppocrLang });
        const text = joinOcrWords(res.words);
        if (!text) continue;
        row.name_reads = [...(row.name_reads || []), text];
        row.name_candidates = [...new Set([...(row.name_candidates || []), text])];
        const m = matchRegisteredName(text, registry);
        if (m.matched) { row.name_raw = text; row.registry_match = m; }
      }
      barrier();
      needsCjk = needsCjk.filter((r) => !r.registry_match?.matched);
    }

    if (needsCjk.length) {
      const cjkFactory = options.cjkWorkerFactory || ((lang) => defaultWorkerFactory(lang));
      let fallbackLangs = registry.length
        ? detectRegistryLanguages(registry)
        : ['chi_tra', 'chi_sim', 'jpn', 'kor'];
      // Scripts the neural reader already covers need no Tesseract fallback.
      if (ppocrLang) fallbackLangs = fallbackLangs.filter((l) => !['chi_tra', 'chi_sim', 'jpn'].includes(l));
      for (const lang of fallbackLangs) {
        if (!needsCjk.length) break;
        let cjkWorker = null;
        try {
          cjkWorker = replay ? null : await cjkFactory(lang);
          const still = [];
          for (const row of needsCjk) {
            const nameRect = row._nameRect || rowCellRect(rowBands[row.row_index], template.columns.name, W);
            if (!replay) {
              const frag = await cropFragment(buffer, nameRect, { imageSize, scale: 3, borderCheck: true });
              fragmentMetas.push({ name: `row${row.row_index + 1}_name_${lang}`, rect: frag.meta.rect, scale: frag.meta.scale, invert: false });
              if (fragments) fragments.set(`row${row.row_index + 1}_name_${lang}`, frag.buffer);
              passStats.fallbacks++;
            }
            const variantReads = await readNameVariants(cjkWorker, buffer, nameRect, imageSize, { timeoutMs: options.passTimeoutMs, ocr, lang, variants: options.nameVariants });
            row.name_reads = [...(row.name_reads || []), ...variantReads.map((x) => x.text)];
            const cjkText = consensusRead(variantReads) || '';
            const candidates = [
              cjkText,
              ...variantReads.map((x) => x.text),
              `${row.name_raw} ${cjkText}`.trim(),
              `${cjkText} ${row.name_raw}`.trim(),
              `${row.name_raw}${cjkText}`.trim(),
            ].filter(Boolean);
            let bestCand = cjkText;
            let bestMatch = null;
            for (const cand of candidates) {
              const m = matchRegisteredName(cand, registry);
              if (!bestMatch || m.suggestionScore > bestMatch.suggestionScore) { bestMatch = m; bestCand = cand; }
            }
            row.name_candidates = [...new Set([...(row.name_candidates || []), ...candidates])];
            if (bestMatch?.matched) {
              row.name_raw = bestCand;
              row.registry_match = bestMatch;
            } else {
              still.push(row);
            }
          }
          barrier();
          needsCjk = still;
        } catch (err) {
          if (err.code === 'OCR_PASS_TIMEOUT' || err instanceof NeedMoreOcr) throw err;
          needsCjk = [];
        } finally {
          try { await cjkWorker?.terminate(); } catch {}
        }
      }
    }

    // Pooled closed-world vote over every variant read of each unresolved row.
    for (const row of needsCjk) {
      const hit = pooledRegistryMatch(row.name_reads || [], registry);
      if (hit) {
        row.name_raw = hit.entry.name;
        row.registry_match = matchRegisteredName(hit.entry.name, registry);
        if (row.registry_match?.matched) {
          row.registry_match.lowConfidence = true;
          row.flags.push('name_low_confidence');
        }
      }
    }
    needsCjk = needsCjk.filter((r) => !r.registry_match?.matched);

    // Stylized CJK fonts rarely OCR exactly: pool every candidate read across
    // languages and accept a clearly-best registered name (flagged low confidence).
    for (const row of needsCjk) {
      let best = null;
      for (const cand of row.name_candidates || []) {
        const m = matchRegisteredName(cand, registry, { relaxed: true });
        if (m.matched && (!best || m.suggestionScore > best.suggestionScore)) { best = m; best.cand = cand; }
      }
      if (best) {
        row.name_raw = best.cand;
        row.registry_match = best;
        if (best.lowConfidence) row.flags.push('name_low_confidence');
      }
    }

    // Open-world pass: names that are not registered (new players, other
    // languages) still get a proper script-aware read so the leader sees the
    // real name instead of Latin noise. Registry matching is retried on it.
    if (options.openWorld !== false) {
      // A CJK name read by the English model alone often collapses to one or
      // two Latin letters ("FE", "1"). Very short unmatched reads are treated
      // as suspicious and re-read in script-aware languages.
      const shortUnmatched = (r) => String(r.name_raw || '').trim().length <= 2;
      let openRows = rows.filter((r) => !r.registry_match?.matched
        && (nameLooksUnreadable(r.name_raw, r.confidence?.name) || shortUnmatched(r)));
      options.debugSink?.push({ openRows: openRows.map((r) => r.row_index), registry: registry.length });
      if (openRows.length) {
        const openFactory = options.cjkWorkerFactory || ((lang) => defaultWorkerFactory(lang));
        const reads = new Map(openRows.map((r) => [r.row_index, []]));
        for (const lang of (options.openWorldLangs || OPEN_WORLD_LANGS)) {
          if (!openRows.length) break;
          if (isPpocr(lang) && !replay) continue; // client-only engine
          let w = null;
          try {
            w = replay ? null : await openFactory(lang);
            for (const row of openRows) {
              const nameRect = row._nameRect || rowCellRect(rowBands[row.row_index], template.columns.name, W);
              passStats.fallbacks++;
              const res = await ocr(nameRect, { scale: 3, borderCheck: true }, { psm: 7 }, { worker: w, lang });
              const text = joinOcrWords(res.words);
              const conf = res.words.length ? res.words.reduce((a, x) => a + x.confidence, 0) / res.words.length : 0;
              const script = LANG_SCRIPT[lang];
              if (text) reads.get(row.row_index).push({ lang, text, conf, valid: !script || script.test(text) });
            }
            barrier();
          } catch (err) {
            if (err.code === 'OCR_PASS_TIMEOUT' || err instanceof NeedMoreOcr) throw err;
          } finally {
            try { await w?.terminate(); } catch {}
          }
          // A confident script-valid read ends the search for that row.
          openRows = openRows.filter((r) => !reads.get(r.row_index).some((x) => x.conf >= 88 && (x.valid || LATIN_PURE.test(x.text))));
        }
        for (const row of rows) {
          const got = reads.get(row.row_index);
          if (!got || !got.length) continue;
          row.name_candidates = [...new Set([...(row.name_candidates || []), ...got.map((x) => x.text)])];
          if (row.registry_match?.matched) { options.debugSink?.push({ row: row.row_index, skipped: 'registry_matched' }); continue; }
          const pick = pickOpenWorldName(got, row.confidence?.name ?? 0, row.name_raw || '');
          options.debugSink?.push({ row: row.row_index, before: row.name_raw, engConf: row.confidence?.name ?? 0, reads: got.map((x) => [x.lang, x.text, Math.round(x.conf)]), pick });
          if (!pick) continue;
          row.name_raw_ocr_latin = row.name_raw;
          row.name_raw = pick.text;
          if (pick.lang) {
            row.name_lang = pick.lang;
            if (!row.flags.includes('name_script_guess')) row.flags.push('name_script_guess');
          }
        }
      }
    }

    // Final registry resolution using the best available name text.
    for (const row of rows) {
      if (registry.length && row.name_raw && !row.registry_match?.matched) {
        row.registry_match = matchRegisteredName(row.name_raw, registry);
        // Strip leading avatar glyph noise or trailing badge words if full string didn't match.
        if (!row.registry_match?.matched) {
          const parts = String(row.name_raw).trim().split(/\s+/);
          if (parts.length >= 2) {
            for (const sub of [parts.slice(1).join(' '), parts[0], parts[parts.length - 1]]) {
              if (!sub || sub.length < 2) continue;
              const m = matchRegisteredName(sub, registry, { threshold: 0.9 });
              if (m?.matched) { row.registry_match = m; break; }
            }
          }
        }
      }
      if (row.registry_match?.matched) {
        if (row.registry_match.matchedName && row.name_raw !== row.registry_match.matchedName) {
          row.name_ocr_raw = row.name_raw;
          row.name_raw = row.registry_match.matchedName;
        }
        row.flags = row.flags.filter((f) => f !== 'name_unmatched');
      } else if (row.name_raw && registry.length) {
        if (!row.flags.includes('name_unmatched')) row.flags.push('name_unmatched');
      }
    }

    // Stitch card into the selected row (darkness first, name/position validated).
    let stitchFlags = [];
    if (!usedFullCropFallback) {
      const stitch = stitchCardIntoRows(rows, card, darkness.selectedIndex, { registry, activityKind });
      rows = stitch.rows;
      stitchFlags = [...stitch.flags];
      if (darkness.selectedIndex === null) stitchFlags.push('selected_row_not_detected');
    }

    // Browser-read reports: re-read ONLY the submitter's own points cell on the
    // server (one tiny crop). A forged transcript cannot inflate your own points
    // without this check noticing.
    let ownCheck = null;
    if (replay && buffer && options.verifyOwnRow && (options.submitterIgn || options.submittedBy)) {
      const ign = normalizeKey(options.submitterIgn || '');
      const own = rows.find((r) => r.registry_match?.matched && options.submittedBy && String(r.registry_match.matchedUserId) === String(options.submittedBy))
        || rows.find((r) => ign && normalizeKey(r.name_raw || '') === ign);
      if (own && own.activity_value != null && rowBands[own.row_index]) {
        let exclusive = null;
        let w = null;
        try {
          const mp = await import('../utils/memoryPressure.js');
          if (mp.canAfford('large', { name: 'guild-activity-verify' }).ok) {
            mp.beginExclusive('guild-activity-verify');
            exclusive = 'guild-activity-verify';
            w = await defaultWorkerFactory('eng');
            const rect = own._activityRect || rowCellRect(rowBands[own.row_index], template.columns.activity, W);
            const frag = await cropFragment(buffer, rect, { imageSize, scale: 3, borderCheck: true, binarize: 'otsu' });
            const res = await recognizeWords(w, frag, { psm: 7, whitelist: '0123456789', timeoutMs: options.passTimeoutMs });
            const v = parseIntegerToken((res.words.map((x) => x.text).join('') || res.text).replace(/[^0-9OoIl|]/g, ''));
            if (v !== null) {
              ownCheck = { client: own.activity_value, server: v, match: v === own.activity_value };
              if (!ownCheck.match) own.flags.push('server_check_mismatch');
            }
          }
        } catch { /* check unavailable: leave unverified */ } finally {
          try { await w?.terminate(); } catch {}
          if (exclusive) { try { (await import('../utils/memoryPressure.js')).endExclusive(exclusive); } catch {} }
        }
      }
    }

    const finalRows = rows.map((row) => ({
      row_index: row.row_index,
      name_raw: row.name_raw,
      matched_user_id: row.registry_match?.matched ? (row.registry_match.matchedUserId || null) : null,
      matched_name: row.registry_match?.matched ? row.registry_match.matchedName : null,
      matched_uid: row.registry_match?.matched ? (row.registry_match.matchedUid || null) : null,
      name_match_confidence: row.registry_match?.matched ? Math.round(row.registry_match.score * 100) : null,
      name_suggestion: row.registry_match?.suggestion || null,
      name_suggestion_score: row.registry_match ? Math.round(row.registry_match.suggestionScore * 100) : null,
      name_candidates: row.name_candidates || undefined,
      position: row.position,
      level: row.level,
      online_status: row.online_status,
      online_raw: row.online_raw,
      activity_kind: activityKind,
      activity_value: row.activity_value,
      last_week_activity: activityKind === 'last_week' ? row.activity_value : null,
      weekly_activity_table: activityKind === 'weekly_current' ? row.activity_value : null,
      hero_realm_clears: row.hero_realm_clears,
      is_selected: row.is_selected,
      confidence: row.confidence,
      flags: row.flags,
      card: row.card,
      debug_tokens: row.debug_tokens,
    }));

    // Submitter identity verification: claimed IGN (mandatory user input)
    // must be found in the extracted rows, and the screenshot-owner UID
    // must match the UID registered/claimed for that IGN.
    const verification = verifySubmitterIdentity({
      claimedIgn: options.submitterIgn || options.claimedIgn || null,
      claimedUid: options.submitterUid || options.claimedUid || null,
      rows: finalRows,
      extractedUid,
      registry,
      submittedBy: options.submittedBy || null,
    });

    const namedRows = finalRows.filter((r) => r.name_raw).length;
    const reasons = [...stitchFlags];
    if (integrity.editor_signatures.length) reasons.push(`integrity_editor_signature:${integrity.editor_signatures.join(',')}`);
    if (verification.status !== 'verified') reasons.push(`verification_${verification.status}`);
    if (ownCheck && !ownCheck.match) reasons.push(`own_points_mismatch:${ownCheck.client}!=${ownCheck.server}`);
    if (!footer.members) reasons.push('footer_counts_missing');
    if (card.missing_fields.length) reasons.push(`card_incomplete:${card.missing_fields.join(',')}`);
    // Registry misses (name_unmatched) and script guesses are not read
    // failures: a perfectly read row can belong to a player who has not
    // registered their IGN yet. Only count fields the reader could not trust.
    const unreadableFlags = new Set(['name_missing', 'name_low_confidence', 'activity_missing', 'level_missing', 'hero_clears_missing']);
    const incomplete = finalRows.filter((r) => (r.flags || []).some((f) => unreadableFlags.has(f))).length;
    if (incomplete) reasons.push(`incomplete_rows:${incomplete}`);

    let status = 'accepted';
    if (namedRows < 1) status = 'rejected';
    else if (reasons.length) status = 'flagged';
    if (namedRows < 1) reasons.push('table_incomplete');

    const report = {
      ...baseMeta,
      page: {
        active_tab: 'Guild Members',
        activity_kind: activityKind,
        header_text: headerRes.text,
        members_footer: footer.members,
        members_current: footer.membersCurrent,
        members_total: footer.membersTotal,
        apprentice_footer: footer.apprentice,
        apprentice_current: footer.apprenticeCurrent,
        apprentice_total: footer.apprenticeTotal,
        footer_raw: footer.raw,
        screenshot_owner_uid: extractedUid,
        integrity,
      },
      verification,
      server_check: ownCheck || undefined,
      image: { width: W, height: H },
      selected_row_darkness_means: darkness.means.map((m) => Math.round(m)),
      card_unstitched: rows.some((r) => r.is_selected) ? undefined : card,
      rows: finalRows,
    };
    return finish(status, report, reasons);
  } catch (err) {
    if (err instanceof NeedMoreOcr) {
      return { ...finish('need_more_ocr', { ...baseMeta, rows: [], page: {} }, ['need_more_ocr']), needs };
    }
    const code = err.code === 'OCR_PASS_TIMEOUT' ? 'ocr_timeout' : 'extraction_error';
    return finish('failed_retry', { ...baseMeta, rows: [], page: {} }, [`${code}:${err.message}`]);
  } finally {
    try { await engWorker?.terminate(); } catch {}
    if (memoryExclusiveName) {
      try {
        const mp = await import('../utils/memoryPressure.js');
        mp.endExclusive(memoryExclusiveName);
      } catch {}
    }
  }
}
