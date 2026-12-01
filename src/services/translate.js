import { LRUCache } from 'lru-cache';

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const MAX_CHARS = 4800;
const TIMEOUT_MS = 10000;


export const CODES = new Set(`af sq am ar hy az eu be bn bs bg ca ceb zh-CN zh-TW co hr cs da nl en eo
  et fi fr fy gl ka de el gu ht ha haw iw he hi hmn hu is ig id ga it ja jv kn kk km rw ko ku ky
  lo la lv lt lb mk mg ms ml mt mi mr mn my ne no ny or ps fa pl pt pa ro ru sm gd sr st sn sd
  si sk sl so es su sw sv tl tg ta tt te th tr tk uk ur ug uz vi cy xh yi yo zu`.split(/\s+/).filter(Boolean));


export const LANGS = {
  af: 'Afrikaans', sq: 'Albanian', am: 'Amharic', ar: 'Arabic', hy: 'Armenian',
  az: 'Azerbaijani', eu: 'Basque', be: 'Belarusian', bn: 'Bengali', bs: 'Bosnian',
  bg: 'Bulgarian', ca: 'Catalan', ceb: 'Cebuano', 'zh-CN': 'Chinese (Simplified)',
  'zh-TW': 'Chinese (Traditional)', co: 'Corsican', hr: 'Croatian', cs: 'Czech',
  da: 'Danish', nl: 'Dutch', en: 'English', eo: 'Esperanto', et: 'Estonian',
  fi: 'Finnish', fr: 'French', fy: 'Frisian', gl: 'Galician', ka: 'Georgian', de: 'German',
  el: 'Greek', gu: 'Gujarati', ht: 'Haitian Creole', ha: 'Hausa', haw: 'Hawaiian',
  iw: 'Hebrew', he: 'Hebrew', hi: 'Hindi', hmn: 'Hmong', hu: 'Hungarian',
  is: 'Icelandic', ig: 'Igbo', id: 'Indonesian', ga: 'Irish', it: 'Italian',
  ja: 'Japanese', jv: 'Javanese', kn: 'Kannada', kk: 'Kazakh', km: 'Khmer',
  rw: 'Kinyarwanda', ko: 'Korean', ku: 'Kurdish (Kurmanji)', ky: 'Kyrgyz',
  lo: 'Lao', la: 'Latin', lv: 'Latvian', lt: 'Lithuanian', lb: 'Luxembourgish',
  mk: 'Macedonian', mg: 'Malagasy', ms: 'Malay', ml: 'Malayalam', mt: 'Maltese',
  mi: 'Maori', mr: 'Marathi', mn: 'Mongolian', my: 'Myanmar (Burmese)',
  ne: 'Nepali', no: 'Norwegian', ny: 'Chichewa', or: 'Odia (Oriya)', ps: 'Pashto', fa: 'Persian',
  pl: 'Polish', pt: 'Portuguese', pa: 'Punjabi', ro: 'Romanian', ru: 'Russian',
  sm: 'Samoan', gd: 'Scots Gaelic', sr: 'Serbian', st: 'Sesotho', sn: 'Shona',
  sd: 'Sindhi', si: 'Sinhala', sk: 'Slovak', sl: 'Slovenian', so: 'Somali',
  es: 'Spanish', su: 'Sundanese', sw: 'Swahili', sv: 'Swedish',
  tl: 'Tagalog (Filipino)', tg: 'Tajik', ta: 'Tamil', tt: 'Tatar', te: 'Telugu',
  th: 'Thai', tr: 'Turkish', tk: 'Turkmen', uk: 'Ukrainian', ur: 'Urdu',
  ug: 'Uyghur', uz: 'Uzbek', vi: 'Vietnamese', cy: 'Welsh', xh: 'Xhosa',
  yi: 'Yiddish', yo: 'Yoruba', zu: 'Zulu',
};


const cache = new LRUCache({ max: 4000, ttl: 1000 * 60 * 60 * 24 });

// Global upstream budget: every user shares the server's one IP with Google,



const UPSTREAM_PER_SEC = 20;
let budgetWindowStart = 0;
let budgetCount = 0;

function upstreamAllowed() {
  const now = Date.now();
  if (now - budgetWindowStart >= 1000) { budgetWindowStart = now; budgetCount = 0; }
  budgetCount++;
  return budgetCount <= UPSTREAM_PER_SEC;
}


export function resetUpstreamBudget() {
  budgetWindowStart = 0;
  budgetCount = 0;
}



async function callGoogle(q, from, to) {
  const body = new URLSearchParams({ client: 'gtx', dt: 't', sl: from, tl: to, q });
  let status = 502;
  let error = 'Translation service unavailable';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 400));
    let r;
    try {
      r = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
        status = 504;
        error = 'Translation timed out';
      }
      continue;
    }
    if (r.status === 429) { status = 503; error = 'Translation service busy — try again'; continue; }
    if (r.status >= 500) { status = 502; error = 'Translation service unavailable'; continue; }
    if (!r.ok) return { error: 'Translation service rejected the request', status: 502 };
    try {
      const j = await r.json();
      const segs = Array.isArray(j?.[0]) ? j[0] : [];
      const out = segs.map((s) => (Array.isArray(s) ? (s[0] || '') : '')).join('');
      if (!out) return { error: 'Translation service returned an empty response', status: 502 };
      return { out, detected: typeof j[2] === 'string' ? j[2] : null };
    } catch {
      status = 502;
      error = 'Translation service returned a bad response';
    }
  }
  return { error, status };
}








export async function translate(text, { to, from = 'auto' } = {}) {
  const q = String(text ?? '').trim();
  if (!q) return { ok: true, text: '', detected: null, same: true };
  if (!CODES.has(to)) return { ok: false, error: `Unknown target language: ${to}`, status: 400 };
  if (from !== 'auto' && !CODES.has(from)) return { ok: false, error: `Unknown source language: ${from}`, status: 400 };
  if (q.length > MAX_CHARS) return { ok: false, error: `Text too long (max ${MAX_CHARS} characters)`, status: 413 };
  if (from !== 'auto' && from === to) return { ok: true, text: q, detected: from, same: true };

  const key = `${from}|${to}|${q}`;
  const hit = cache.get(key);
  if (hit) return { ok: true, ...hit };

  if (!upstreamAllowed()) {
    return { ok: false, error: 'Translation is busy right now — try again in a second.', status: 503 };
  }

  const res = await callGoogle(q, from, to);
  if (res.error) return { ok: false, error: res.error, status: res.status };



  const value = { text: res.out, detected: res.detected, same: res.out === q };
  cache.set(key, value);
  return { ok: true, ...value };
}

export function isSupported(code) {
  return CODES.has(code);
}
