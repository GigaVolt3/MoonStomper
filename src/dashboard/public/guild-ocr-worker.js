// Hidden page used by the MoonStomper app (Flutter WebView). It runs the exact
// same browser OCR + upload flow as the website, so the app and the site share
// one backend path: read here (Tesseract), masked WebP copy, POST /reports/ocr.
// The app passes its bearer token to window.__ocrRun; nothing is stored here.
import { readAndSubmitScreenshot, setOcrApi, OcrReadError } from './modules/guildOcrClient.js?v=13';

function bridge(name, payload) {
  try { window.flutter_inappwebview?.callHandler(name, payload); } catch { /* not hosted by the app */ }
}

// Every call the reader makes is safe to repeat (the step call only computes, and
// re-uploading the same screenshot replaces the same report), so a slow or
// briefly unavailable server is retried here with a longer wait each time.
const TRY_WAITS = [1, 1.5, 2.5];
const RETRY_STATUS = new Set([502, 503, 504]);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function makeApi(token) {
  const once = async (url, options, timeoutMs) => {
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
    if (options.body && !isForm) headers['Content-Type'] = 'application/json';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(url, { method: options.method || 'GET', headers, body: options.body, signal: ctl.signal, cache: 'no-store' });
    } catch (e) {
      const err = new OcrReadError(e.name === 'AbortError' ? 'The server took too long. Try again.' : 'Network error. Check your connection and try again.', 'NETWORK');
      err.retry = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      const err = new OcrReadError(data?.error || `Server error (${res.status}).`, data?.code || 'HTTP');
      err.retry = RETRY_STATUS.has(res.status);
      throw err;
    }
    return data;
  };
  return async (url, options = {}) => {
    const base = options.timeout || 20000;
    let last;
    for (let i = 0; i < TRY_WAITS.length; i++) {
      try {
        return await once(url, options, Math.round(base * TRY_WAITS[i]));
      } catch (e) {
        last = e;
        if (!e.retry || i === TRY_WAITS.length - 1) break;
        console.warn('[guild-ocr] retrying', url.replace(/^.*\/activity\//, ''), e.message);
        await pause(1500 * (i + 1));
      }
    }
    throw last;
  };
}

function bytesFromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

window.__ocrRun = async ({ token, guildId, imageBase64, filename, mime }) => {
  try {
    if (!token || !guildId || !imageBase64) throw new OcrReadError('Missing screenshot or sign-in.', 'BAD_ARGS');
    const api = makeApi(token);
    setOcrApi(api);
    const base = `/api/guilds/${encodeURIComponent(guildId)}`;
    const cfg = await api(`${base}/activity/ocr/config`);
    if (!cfg?.clientEnabled) throw new OcrReadError('Reading screenshots on your device is turned off by the server.', 'CLIENT_OCR_DISABLED');
    const file = new File([bytesFromBase64(imageBase64)], filename || 'screenshot.png', { type: mime || 'image/png' });
    const res = await readAndSubmitScreenshot({ file, base, cfg, onProgress: (p) => bridge('ocrProgress', p) });
    return { ok: true, reportId: res.reportId, status: res.status, duplicate: Boolean(res.duplicate) };
  } catch (e) {
    console.warn('[guild-ocr] read failed', e?.code || '', e?.message || String(e), String(e?.stack || '').slice(0, 600));
    return { ok: false, code: e.code || 'READ_FAILED', message: e.message || 'Reading failed. Try again with the full screenshot.' };
  }
};
window.__ocrReady = true;
bridge('ocrReady', true);
