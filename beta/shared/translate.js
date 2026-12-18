let SITE = '';
export function setSite(url) { SITE = url; }

export const KEY_IN = 'ms_beta_tr_in';
export const KEY_FROM = 'ms_beta_tr_from';
export const KEY_OUT = 'ms_beta_tr_out';
export const KEY_AUTO = 'ms_beta_tr_auto';

export function getPrefs() {
  return {
    inTo: localStorage.getItem(KEY_IN) || '',
    inFrom: localStorage.getItem(KEY_FROM) || 'auto',
    outTo: localStorage.getItem(KEY_OUT) || '',
    auto: localStorage.getItem(KEY_AUTO) === '1',
  };
}

export function setPref(key, value) {
  if (value) localStorage.setItem(key, value);
  else localStorage.removeItem(key);

  try { window.dispatchEvent(new CustomEvent('ms-tr-prefs')); } catch {}
}

export function hasIncoming() { return !!getPrefs().inTo; }

export function setAuto(on) { setPref(KEY_AUTO, on ? '1' : ''); }


let langMap = null;
let langPromise = null;

export function ensureLangs() {
  if (langPromise) return langPromise;
  langPromise = fetch(SITE + '/api/beta/translate/langs', { credentials: 'include' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('langs ' + r.status))))
    .then((j) => {
      langMap = j.langs || {};
      delete langMap.iw;
      return langMap;
    })
    .catch((e) => { langPromise = null; throw e; });
  return langPromise;
}

export function langName(code) {
  ensureLangs().catch(() => {});
  return (langMap && langMap[code]) || code;
}


const results = new Map();
const waiters = [];
let active = 0;
const MAX_ACTIVE = 3;

function pump() {
  while (active < MAX_ACTIVE && waiters.length) {
    const job = waiters.shift();
    active++;
    job();
  }
}






export function requestTranslation(text, { to, from = 'auto' } = {}) {
  const q = String(text || '').trim();
  if (!q || !to || !SITE) return Promise.resolve(null);
  const key = `${from}|${to}|${q}`;
  if (results.has(key)) return results.get(key);

  const p = new Promise((resolve) => {
    waiters.push(async () => {
      try {
        const res = await fetch(SITE + '/api/beta/translate', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q, to, from }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          resolve({ error: j.error || ('Translation failed (' + res.status + ')') });
          return;
        }
        resolve(await res.json());
      } catch {
        resolve({ error: 'Cannot reach translation service.' });
      } finally {
        active--;
        pump();
      }
    });
    pump();
  });

  results.set(key, p);
  p.then((r) => { if (r && r.error) results.delete(key); });
  return p;
}





export async function translateOutgoing(text) {
  const { outTo } = getPrefs();
  if (!outTo) return null;
  const r = await requestTranslation(text, { to: outTo, from: 'auto' });
  if (!r || r.error || r.same || !r.text) return null;
  return r.text;
}


function optionsHtml(langs, firstValue, firstLabel) {
  const rows = Object.entries(langs).sort((a, b) => a[1].localeCompare(b[1]));
  const first = firstValue !== undefined
    ? `<option value="${firstValue}">${firstLabel}</option>`
    : '';
  return first + rows.map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
}

export function renderTranslationSettingsTab(container) {
  if (!container) return;
  const p = getPrefs();
  const selStyle = 'background:#0b0e13;border:1px solid var(--border);color:var(--text);padding:6px 10px;border-radius:8px;max-width:210px;font-size:13px;';
  container.innerHTML = `
    <div class="set-row" style="display:block;">
      <b>Translation</b>
      <div style="font-size:12px;color:var(--dim)">Read chat in your language, send yours in theirs.</div>
    </div>
    <label class="set-row"><span>Translate incoming to</span>
      <select id="tr-in-to" style="${selStyle}"><option value="">Off</option></select>
    </label>
    <label class="set-row"><span>Message source</span>
      <select id="tr-in-from" style="${selStyle}"><option value="auto">Auto-detect</option></select>
    </label>
    <label class="set-row"><span>Auto-translate incoming</span>
      <input type="checkbox" id="tr-auto" />
    </label>
    <label class="set-row"><span>Send my messages as</span>
      <select id="tr-out" style="${selStyle}"><option value="">Off</option></select>
    </label>
    <p id="tr-note" class="vc-note"></p>
    <p class="vc-note">Powered by Google Translate — message text you translate is sent to Google. Quality is automatic, not certified.</p>
  `;

  const $id = (id) => document.getElementById(id);
  const inTo = $id('tr-in-to');
  const inFrom = $id('tr-in-from');
  const auto = $id('tr-auto');
  const out = $id('tr-out');
  const note = $id('tr-note');

  function refresh() {
    const off = !inTo.value;
    inFrom.disabled = off;
    auto.disabled = off;
    note.textContent = off
      ? 'Pick a target language to turn translation on.'
      : auto.checked
        ? 'Incoming messages translate automatically — no 🌐 taps needed.'
        : 'Tap 🌐 on any message to translate it, or tick Auto above to translate every incoming message.';
  }

  inTo.value = p.inTo;
  inFrom.value = p.inFrom;
  auto.checked = p.auto;
  out.value = p.outTo;

  inTo.addEventListener('change', () => { setPref(KEY_IN, inTo.value); refresh(); });
  inFrom.addEventListener('change', () => { setPref(KEY_FROM, inFrom.value || 'auto'); });
  auto.addEventListener('change', () => { setPref(KEY_AUTO, auto.checked ? '1' : ''); refresh(); });
  out.addEventListener('change', () => { setPref(KEY_OUT, out.value); });
  refresh();

  ensureLangs().then((langs) => {
    if (!container.isConnected) return;
    inTo.innerHTML = optionsHtml(langs, '', 'Off');
    inFrom.innerHTML = optionsHtml(langs, 'auto', 'Auto-detect');
    out.innerHTML = optionsHtml(langs, '', 'Off');

    const cur = getPrefs();
    inTo.value = cur.inTo;
    inFrom.value = cur.inFrom;
    auto.checked = cur.auto;
    out.value = cur.outTo;
    refresh();
  }).catch(() => {
    if (note) note.textContent = 'Language list unavailable — check connection and reopen Settings.';
  });
}
