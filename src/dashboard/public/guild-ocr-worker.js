// Hidden page used by the MoonStomper app (Flutter WebView). It runs the exact
// same browser OCR + upload flow as the website, so the app and the site share
// one backend path: read here (Tesseract), masked WebP copy, POST /reports/ocr.
// The app passes its bearer token to window.__ocrRun; nothing is stored here.
import { readAndSubmitScreenshot, setOcrApi, makeOcrApi, OcrReadError } from './modules/guildOcrClient.js?v=18';

function bridge(name, payload) {
  try { window.flutter_inappwebview?.callHandler(name, payload); } catch { /* not hosted by the app */ }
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
    const api = makeOcrApi(token);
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
