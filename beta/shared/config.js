export const BAKED_CANDIDATES = [
  'https://moonstomper.onrender.com',
  'https://moonstomper2.onrender.com',
  'https://moonstomper3.onrender.com',
  'https://moonstomper4.onrender.com',
  'https://moonstomper5.onrender.com',
  'https://moonstomper6.onrender.com',
];

export const PROBE_TIMEOUT_MS = 4000;
export const REPROBE_INTERVAL_MS = 60000;
export const LAST_GOOD_KEY = 'moonstomper_beta_site';



export function getOverride() {
  try {
    const q = new URLSearchParams(location.search).get('site');
    if (q && /^https?:\/\/[^/]+$/.test(q)) return q.replace(/\/+$/, '');
  } catch {}
  try {
    if (window.__MOONSTOMPER_SITE_OVERRIDE) return String(window.__MOONSTOMPER_SITE_OVERRIDE).replace(/\/+$/, '');
  } catch {}
  try {
    const saved = localStorage.getItem('moonstomper_beta_site_override');
    if (saved && /^https?:\/\/[^/]+$/.test(saved)) return saved.replace(/\/+$/, '');
  } catch {}
  return null;
}
