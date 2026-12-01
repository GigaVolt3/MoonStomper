import { BAKED_CANDIDATES, PROBE_TIMEOUT_MS, REPROBE_INTERVAL_MS, LAST_GOOD_KEY, getOverride } from './config.js';

async function probeHealth(base) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  const start = Date.now();
  try {
    const res = await fetch(base + '/health', { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { base, ok: false };
    let h = null;
    try { h = await res.json(); } catch {}




    if (!h || typeof h !== 'object') return { base, ok: false };
    const depleting = Boolean(h.isDepleting || h.depleting || h.bandwidth?.isDepleting);
    const ok = h.status !== 'error';
    return { base, ok, depleting, latencyMs: Date.now() - start, health: h };
  } catch {
    return { base, ok: false };
  } finally {
    clearTimeout(t);
  }
}

async function readInstanceApi(base) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
    const res = await fetch(base + '/api/instance', { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function resolveSite() {
  const override = getOverride();
  if (override) {
    const p = await probeHealth(override);
    if (p.ok) return remember(override);
  }











  try {
    const sameOrigin = location.origin.startsWith('http') ? location.origin : null;
    if (sameOrigin) {
      const inst = await readInstanceApi(sameOrigin);
      const self = await probeHealth(sameOrigin);
      if (self.ok && (inst?.selfIsPrimary || !self.depleting)) return remember(sameOrigin);
      if (inst?.primaryUrl) {
        const p = await probeHealth(inst.primaryUrl);
        if (p.ok) return remember(inst.primaryUrl);
      }
    }
  } catch {}


  const results = await Promise.all(BAKED_CANDIDATES.map(probeHealth));
  const alive = results.filter(r => r.ok);
  const fresh = alive.filter(r => !r.depleting);
  const pick = (fresh[0] || alive[0]);
  if (pick) return remember(pick.base);

  try {
    const last = localStorage.getItem(LAST_GOOD_KEY);
    if (last) return last;
  } catch {}
  return BAKED_CANDIDATES[0];
}

function remember(base) {
  try { localStorage.setItem(LAST_GOOD_KEY, base); } catch {}
  return base;
}






export function startReprobe(onChange) {
  let current = null;
  try { current = localStorage.getItem(LAST_GOOD_KEY); } catch {}
  const tick = async () => {
    try {
      const next = await resolveSite();
      if (next !== current) {
        current = next;
        onChange?.(next);
      }
    } catch {}
  };
  const id = setInterval(tick, REPROBE_INTERVAL_MS);
  if (id.unref) id.unref();

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) tick();
    });
  }

  return () => clearInterval(id);
}
