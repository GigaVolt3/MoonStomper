// Browser-side screenshot reading for the guild rewards page.
//
// The browser only READS text (Tesseract, WebAssembly). The server owns every
// rule: which regions to read, parsing, name matching, verification and storage.
// Protocol: POST /ocr/step with the transcript so far -> the server answers with
// the passes it still needs (or "ready"); once ready the screenshot plus the
// transcript is sent to /reports/ocr. No names or secrets are ever sent to the
// browser, and nothing here can write to the database directly.
// The website signs in with its cookie; the Flutter app's hidden WebView page passes
// a bearer token. Both use makeOcrApi below, so this module has no dependency on the SPA.
export class OcrReadError extends Error {
  constructor(message, code) { super(message); this.code = code || 'READ_FAILED'; }
}

// Every call the reader makes is safe to repeat (the step call only computes, and
// re-uploading the same screenshot replaces the same report), so a slow or briefly
// unavailable server (502/503/504, often an HTML error page) is retried with a
// longer wait each time instead of failing the whole read.
const TRY_WAITS = [1, 1.5, 2.5];
const RETRY_STATUS = new Set([502, 503, 504]);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let lastDiagnostics = { stage: 'idle' };
export function getOcrDiagnostics() { return { ...lastDiagnostics }; }

export function makeOcrApi(token = null) {
  const once = async (url, options, timeoutMs) => {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
    if (options.body && !isForm) headers['Content-Type'] = 'application/json';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(url, {
        method: options.method || 'GET', headers, body: options.body, signal: ctl.signal,
        cache: 'no-store', credentials: token ? 'omit' : 'same-origin',
      });
    } catch (e) {
      const err = new OcrReadError(e.name === 'AbortError' ? 'The server took too long. Try again.' : 'Network error. Check your connection and try again.', 'NETWORK');
      err.retry = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { /* empty or HTML body */ }
    if (res.status === 401) throw new OcrReadError('Your sign-in expired. Sign in again, then retry.', 'NO_AUTH');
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
        console.warn('[guild-ocr] retrying', String(url).replace(/^.*\/activity\//, ''), e.message);
        await pause(1500 * (i + 1));
      }
    }
    throw last;
  };
}

let apiImpl = null;
export function setOcrApi(fn) { apiImpl = fn; }
async function api(url, options) {
  if (!apiImpl) apiImpl = makeOcrApi();
  return apiImpl(url, options);
}

const REASON_TEXT = {
  wrong_week_tab: "This is the 'Last Week's Activity' tab. Open the 'Weekly Activity' tab (this week) and take a new screenshot. Last Week's Activity is accepted only on Monday before 15:00 UTC.",
  wrong_week_tab_monday: "On Monday before 15:00 UTC, the in-game 'Weekly Activity' tab has already reset for the new week. Open Guild > Activity > 'Last Week's Activity' and upload that screenshot instead.",
  full_image_validation_failed: 'Could not find readable Guild Members rows or headers in this image. Make sure your name, level, activity points, and clears are clearly visible.',
  image_too_small: 'The image is too small to contain readable text.',
  invalid_image: 'This file is not a readable image.',
};

export function isClientOcrSupported() {
  try {
    return typeof WebAssembly === 'object'
      && typeof Worker === 'function'
      && (typeof createImageBitmap === 'function' || typeof Image === 'function')
      && !!document.createElement('canvas').getContext('2d');
  } catch { return false; }
}

function resolveAssetUrl(url) {
  if (!url) return url;
  try {
    return globalThis.location?.origin ? new URL(url, globalThis.location.origin).href : url;
  } catch {
    return url;
  }
}

function isSameOriginUrl(url) {
  try {
    if (!globalThis.location?.origin) return String(url || '').startsWith('/');
    return new URL(url, globalThis.location.origin).origin === globalThis.location.origin;
  } catch {
    return false;
  }
}

// Decode an uploaded image file to a same-size canvas. Uses createImageBitmap
// first and falls back to HTMLImageElement for browsers/formats where createImageBitmap fails.
async function decodeImageToCanvas(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const imageSize = { width: bitmap.width, height: bitmap.height };
      const src = document.createElement('canvas');
      src.width = imageSize.width;
      src.height = imageSize.height;
      src.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0);
      bitmap.close?.();
      return { src, imageSize };
    } catch {
      // Fall through to HTMLImageElement decoding.
    }
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }
    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;
    if (!width || !height) throw new Error('Empty image');
    const src = document.createElement('canvas');
    src.width = width;
    src.height = height;
    src.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
    return { src, imageSize: { width, height } };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// ---------------------------------------------------------------------------
// Image preprocessing: a canvas port of the server's cropFragment so the same
// regions are read the same way (crop, upscale, grayscale, normalise, sharpen,
// background-subtracted binarisation). Pure pixel maths, no network.
// ---------------------------------------------------------------------------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Unsharp-mask strength. Tuned on real screenshots: 0.4-0.7 reads the small two-line
// column headers; 1.0 over-thickens the strokes. Header reads retry other strengths.
const DEFAULT_SHARP = 0.55;
const HEADER_SHARP_TRIES = [0.55, 0.45, 0.7];

function otsu(data) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < data.length; i++) hist[data[i]]++;
  const total = data.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0; let wB = 0; let best = 0; let level = 128;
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

// Gaussian blur approximated by three box blurs (O(n) per pass).
function boxBlurH(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  for (let i = 0; i < h; i++) {
    let ti = i * w; let li = ti; let ri = ti + r;
    const fv = src[ti]; const lv = src[ti + w - 1];
    let val = (r + 1) * fv;
    for (let j = 0; j < r; j++) val += src[ti + j];
    for (let j = 0; j <= r; j++) { val += src[ri++] - fv; dst[ti++] = val * iarr; }
    for (let j = r + 1; j < w - r; j++) { val += src[ri++] - src[li++]; dst[ti++] = val * iarr; }
    for (let j = w - r; j < w; j++) { val += lv - src[li++]; dst[ti++] = val * iarr; }
  }
}
function boxBlurV(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  for (let i = 0; i < w; i++) {
    let ti = i; let li = ti; let ri = ti + r * w;
    const fv = src[ti]; const lv = src[ti + w * (h - 1)];
    let val = (r + 1) * fv;
    for (let j = 0; j < r; j++) val += src[ti + j * w];
    for (let j = 0; j <= r; j++) { val += src[ri] - fv; dst[ti] = val * iarr; ri += w; ti += w; }
    for (let j = r + 1; j < h - r; j++) { val += src[ri] - src[li]; dst[ti] = val * iarr; li += w; ri += w; ti += w; }
    for (let j = h - r; j < h; j++) { val += lv - src[li]; dst[ti] = val * iarr; li += w; ti += w; }
  }
}
function gaussianBlur(src, w, h, sigma) {
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const sizes = [0, 1, 2].map((i) => (i < m ? wl : wu));
  const a = Float32Array.from(src);
  const b = new Float32Array(src.length);
  for (const size of sizes) {
    const r = Math.floor((size - 1) / 2);
    const rh = Math.min(r, Math.floor((w - 1) / 2));
    const rv = Math.min(r, Math.floor((h - 1) / 2));
    if (rh > 0) boxBlurH(a, b, w, h, rh); else b.set(a);
    if (rv > 0) boxBlurV(b, a, w, h, rv); else a.set(b);
  }
  return a;
}

function grayOf(ctx, rect) {
  const { data } = ctx.getImageData(rect.left, rect.top, rect.width, rect.height);
  const out = new Float32Array(rect.width * rect.height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
  return out;
}

function borderDarkRatio(gray, w, h) {
  let dark = 0; let total = 0;
  const isDark = (x, y) => gray[y * w + x] < 140;
  for (let x = 0; x < w; x++) { total += 2; if (isDark(x, 0)) dark++; if (isDark(x, h - 1)) dark++; }
  for (let y = 0; y < h; y++) { total += 2; if (isDark(0, y)) dark++; if (isDark(w - 1, y)) dark++; }
  return total ? dark / total : 0;
}

function normalise(g) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < g.length; i++) hist[clamp(Math.round(g[i]), 0, 255)]++;
  const lowCut = g.length * 0.01; const highCut = g.length * 0.99;
  let acc = 0; let lo = 0; let hi = 255;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= lowCut) { lo = t; break; } }
  acc = 0;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= highCut) { hi = t; break; } }
  if (hi <= lo) return g;
  const k = 255 / (hi - lo);
  for (let i = 0; i < g.length; i++) g[i] = clamp((g[i] - lo) * k, 0, 255);
  return g;
}

// Returns { canvas, meta: { rect, scale, pad } } ready for Tesseract.
export function prepareFragment(srcCanvas, spec, imageSize, opts = {}) {
  const { crop } = spec;
  const pad = crop.pad ?? 20;
  const initLeft = clamp(Math.floor(spec.rect.left || 0), 0, imageSize.width - 1);
  const initTop = clamp(Math.floor(spec.rect.top || 0), 0, imageSize.height - 1);
  let cur = {
    left: initLeft,
    top: initTop,
    width: clamp(Math.round(spec.rect.width || 1), 1, imageSize.width - initLeft),
    height: clamp(Math.round(spec.rect.height || 1), 1, imageSize.height - initTop),
  };
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (crop.borderCheck) {
    for (let iter = 0; iter < 3; iter++) {
      const ratio = borderDarkRatio(grayOf(srcCtx, cur), cur.width, cur.height);
      if (ratio <= 0.03 || ratio >= 0.6) break;
      const dx = Math.max(6, Math.round(imageSize.width * 0.008));
      const dy = Math.max(4, Math.round(imageSize.height * 0.008));
      const left = clamp(cur.left - dx, 0, imageSize.width - 1);
      const top = clamp(cur.top - dy, 0, imageSize.height - 1);
      const right = clamp(cur.left + cur.width + dx, left + 1, imageSize.width);
      const bottom = clamp(cur.top + cur.height + dy, top + 1, imageSize.height);
      if (left === cur.left && top === cur.top && right === cur.left + cur.width && bottom === cur.top + cur.height) break;
      cur = { left, top, width: right - left, height: bottom - top };
    }
  }
  const scale = Math.min(crop.scale, Math.max(1, (crop.maxWidth ?? 1800) / cur.width));
  const w2 = Math.max(1, Math.round(cur.width * scale));
  const h2 = Math.max(1, Math.round(cur.height * (w2 / cur.width)));
  const tmp = document.createElement('canvas');
  tmp.width = w2; tmp.height = h2;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(srcCanvas, cur.left, cur.top, cur.width, cur.height, 0, 0, w2, h2);
  let g = grayOf(tctx, { left: 0, top: 0, width: w2, height: h2 });
  if (crop.invert) for (let i = 0; i < g.length; i++) g[i] = 255 - g[i];
  g = normalise(g);
  // Mild sharpen (unsharp mask) like the server's default sharpen().
  const soft = gaussianBlur(g, w2, h2, 1);
  const sharpAmount = opts.sharp ?? DEFAULT_SHARP;
  for (let i = 0; i < g.length; i++) g[i] = clamp(g[i] + (g[i] - soft[i]) * sharpAmount, 0, 255);

  let out = Uint8Array.from(g, (v) => Math.round(v));
  if (crop.binarize === 'otsu') {
    const level = otsu(out);
    let dark = 0; let total = 0;
    for (let y = Math.floor(h2 * 0.25); y < Math.ceil(h2 * 0.75); y++) {
      for (let x = Math.floor(w2 * 0.25); x < Math.ceil(w2 * 0.75); x++) { total++; if (out[y * w2 + x] <= level) dark++; }
    }
    const flip = dark > total / 2;
    const bin = new Uint8Array(out.length);
    for (let i = 0; i < bin.length; i++) bin[i] = (out[i] > level) !== flip ? 255 : 0;
    const stack = [];
    const push = (x, y) => { const i = y * w2 + x; if (bin[i] === 0) { bin[i] = 255; stack.push(i); } };
    for (let x = 0; x < w2; x++) { push(x, 0); push(x, h2 - 1); }
    for (let y = 0; y < h2; y++) { push(0, y); push(w2 - 1, y); }
    while (stack.length) {
      const i = stack.pop(); const x = i % w2; const y = (i - x) / w2;
      if (x > 0) push(x - 1, y);
      if (x < w2 - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < h2 - 1) push(x, y + 1);
    }
    out = bin;
  } else if (crop.binarize !== 'none') {
    // 'ink': |pixel - local background| so light-on-dark and dark-on-light both
    // become black text on white, then Otsu picks the cut.
    const sigma = Math.max(2, crop.bgSigma ?? Math.min(40, Math.max(6, Math.round(h2 * 0.25))));
    const bg = gaussianBlur(Uint8Array.from(out), w2, h2, sigma);
    const diff = new Uint8Array(out.length);
    for (let i = 0; i < diff.length; i++) diff[i] = Math.min(255, Math.abs(out[i] - bg[i]) * 3);
    const cut = Math.max(12, otsu(diff));
    const bin = new Uint8Array(out.length);
    for (let i = 0; i < bin.length; i++) bin[i] = diff[i] > cut ? 0 : 255;
    out = bin;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w2 + pad * 2; canvas.height = h2 + pad * 2;
  const cctx = canvas.getContext('2d');
  const blank = cctx.createImageData(canvas.width, canvas.height);
  blank.data.fill(255);
  cctx.putImageData(blank, 0, 0);
  const img = cctx.createImageData(w2, h2);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) { img.data[p] = img.data[p + 1] = img.data[p + 2] = out[i]; img.data[p + 3] = 255; }
  cctx.putImageData(img, pad, pad);
  return { canvas, meta: { rect: cur, scale, pad } };
}

// ---------------------------------------------------------------------------
// Tesseract workers (one per language, created lazily, always terminated).
// ---------------------------------------------------------------------------
function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(label)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

// Fetch a large static file once and keep it in the Cache Storage (falls back to a plain fetch).
async function cachedFetch(cacheName, url) {
  try {
    const cache = await caches.open(cacheName);
    let res = await cache.match(url);
    if (!res) {
      res = await fetch(url);
      if (!res.ok) throw new Error(`Model download failed (${res.status})`);
      await cache.put(url, res.clone());
    }
    return await res.arrayBuffer();
  } catch (e) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Model download failed (${res.status})`);
    return res.arrayBuffer();
  }
}

export class Reader {
  constructor(cfg) {
    this.cfg = cfg;
    this.workers = new Map();
    this.tesseract = null;
  }

  async worker(lang) {
    if (this.workers.has(lang)) return this.workers.get(lang);
    const e = this.cfg.engine || {};
    const tesseractUrl = resolveAssetUrl(e.tesseractUrl || '/vendor/ocr/tesseract/tesseract.esm.min.js');
    const workerPath = resolveAssetUrl(e.workerPath || '/vendor/ocr/tesseract/worker.min.js');
    const corePath = resolveAssetUrl(e.corePath || '/vendor/ocr/tesseract-core/');
    const langPath = resolveAssetUrl((e.langPathFor || '/vendor/ocr/tessdata').replace('{lang}', lang));
    const p = (async () => {
      try {
        if (!this.tesseract) {
          this.tesseract = await withTimeout(
            import(/* @vite-ignore */ tesseractUrl),
            30000,
            'Timed out loading the screenshot reader library.',
          );
        }
        const { createWorker } = this.tesseract.default?.createWorker ? this.tesseract.default : this.tesseract;
        return await withTimeout(
          createWorker(lang, 1, {
            workerPath,
            corePath,
            langPath,
            gzip: true,
            workerBlobURL: !isSameOriginUrl(workerPath),
          }),
          45000,
          'Timed out starting the screenshot reader.',
        );
      } catch (err) {
        this.workers.delete(lang);
        if (err instanceof OcrReadError) throw err;
        throw new OcrReadError(
          'Could not load the screenshot reader in your browser. Please refresh the page and try again.',
          'ENGINE_LOAD_FAILED',
        );
      }
    })();
    this.workers.set(lang, p);
    return p;
  }

  // Neural name reader (PP-OCR recognition model via onnxruntime-web). Self-hosted
  // and cached by the browser; nothing is sent anywhere.
  async ppocr(lang) {
    if (this.ppocrReady?.has(lang)) return this.ppocrReady.get(lang);
    this.ppocrReady = this.ppocrReady || new Map();
    const cfg = this.cfg.engine?.ppocr;
    const m = cfg?.models?.[lang];
    if (!m) throw new Error(`No neural model for ${lang}`);
    const p = (async () => {
      try {
        if (!this.ort) {
          this.ort = await import(/* @vite-ignore */ resolveAssetUrl(cfg.ortUrl));
          const ort = this.ort.default?.env ? this.ort.default : this.ort;
          ort.env.wasm.wasmPaths = resolveAssetUrl(cfg.wasmBase);
          ort.env.wasm.numThreads = 1;
          ort.env.logLevel = 'error';
          this.ortApi = ort;
        }
        const bytes = await cachedFetch('ppocr-v1', resolveAssetUrl(m.model));
        const dict = await (await fetch(resolveAssetUrl(m.dict), { cache: 'force-cache' })).json();
        const session = await this.ortApi.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 });
        return { session, chars: ['', ...dict, ' '] };
      } catch (err) {
        this.ppocrReady.delete(lang);
        throw err;
      }
    })();
    this.ppocrReady.set(lang, p);
    return p;
  }

  async readPpocr(srcCanvas, spec, imageSize, opts) {
    const { session, chars } = await this.ppocr(spec.lang);
    // The model reads the plain grey crop far better than a black-and-white one
    // (thin CJK strokes break when thresholded), so it skips the ink pass.
    const r0 = spec.rect;
    const left = clamp(Math.round(r0.left), 0, imageSize.width - 1);
    const top = clamp(Math.round(r0.top), 0, imageSize.height - 1);
    const cw = clamp(Math.round(r0.width), 1, imageSize.width - left);
    const ch = clamp(Math.round(r0.height), 1, imageSize.height - top);
    const crop = document.createElement('canvas');
    crop.width = cw; crop.height = ch;
    const cctx = crop.getContext('2d', { willReadFrequently: true });
    cctx.drawImage(srcCanvas, left, top, cw, ch, 0, 0, cw, ch);
    const g = normalise(grayOf(cctx, { left: 0, top: 0, width: cw, height: ch }));
    // The model wants dark text on a light background.
    let mean = 0; for (let i = 0; i < g.length; i++) mean += g[i];
    if (mean / g.length < 128) for (let i = 0; i < g.length; i++) g[i] = 255 - g[i];
    // Trim to the text with a margin of 0.6x its height: wide empty margins make the
    // model drop letters (NoooFace came out as NFE).
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        if (g[y * cw + x] < 140) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    if (x1 < 0) return { words: [], text: '' };
    const img = cctx.createImageData(cw, ch);
    for (let i = 0, p4 = 0; i < g.length; i++, p4 += 4) { const v = Math.round(g[i]); img.data[p4] = v; img.data[p4 + 1] = v; img.data[p4 + 2] = v; img.data[p4 + 3] = 255; }
    cctx.putImageData(img, 0, 0);
    const pad = Math.round((y1 - y0 + 1) * 0.6);
    const tl = Math.max(0, x0 - pad); const tt = Math.max(0, y0 - pad);
    const tw = Math.min(cw, x1 + 1 + pad) - tl; const th = Math.min(ch, y1 + 1 + pad) - tt;
    const H = 48;
    const W = Math.max(16, Math.min(1280, Math.ceil(H * tw / th)));
    const strip = document.createElement('canvas');
    strip.width = W; strip.height = H;
    const sctx = strip.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(crop, tl, tt, tw, th, 0, 0, W, H);
    const px = sctx.getImageData(0, 0, W, H).data;
    const arr = new Float32Array(3 * H * W);
    for (let i = 0, p4 = 0; i < H * W; i++, p4 += 4) {
      const v = (px[p4] / 255 - 0.5) / 0.5;
      arr[i] = v; arr[H * W + i] = v; arr[2 * H * W + i] = v;
    }
    const meta = { rect: { left, top, width: cw, height: ch } };
    const input = new this.ortApi.Tensor('float32', arr, [1, 3, H, W]);
    const out = await session.run({ [session.inputNames[0]]: input });
    const o = out[session.outputNames[0]];
    const [, T, C] = o.dims;
    let last = 0; let text = ''; let sum = 0; let n = 0;
    for (let t = 0; t < T; t++) {
      let bi = 0; let bv = -Infinity;
      for (let c = 0; c < C; c++) { const v = o.data[t * C + c]; if (v > bv) { bv = v; bi = c; } }
      if (bi !== 0 && bi !== last) { text += chars[bi] ?? ''; sum += bv; n++; }
      last = bi;
    }
    text = text.trim();
    if (!text) return { words: [], text: '' };
    const r = meta.rect;
    return {
      words: [{
        text, confidence: Math.round((sum / Math.max(1, n)) * 100),
        x0: r.left, y0: r.top, x1: r.left + r.width, y1: r.top + r.height,
      }],
      text,
    };
  }

  async read(srcCanvas, spec, imageSize, opts = {}) {
    if (String(spec.lang || '').startsWith('ppocr')) {
      // The neural reader only improves hard names; if it cannot load, finish the
      // read without it instead of failing the whole screenshot.
      try {
        return await withTimeout(this.readPpocr(srcCanvas, spec, imageSize, opts), 90000, 'name reader timed out');
      } catch (e) {
        console.warn('[guild-ocr] neural name reader unavailable:', e?.message || e);
        return { words: [], text: '' };
      }
    }
    const worker = await this.worker(spec.lang);
    const { canvas, meta } = prepareFragment(srcCanvas, spec, imageSize, opts);
    await worker.setParameters({
      tessedit_pageseg_mode: String(spec.ocr.psm),
      tessedit_char_whitelist: spec.ocr.whitelist || '',
    });
    const ret = await worker.recognize(canvas, {}, { blocks: true });
    const rawWords = Array.isArray(ret.data?.words) && ret.data.words.length
      ? ret.data.words
      : (ret.data?.blocks || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => (p.lines || []).flatMap((l) => l.words || [])));
    const round = (n) => Math.round(n * 10) / 10;
    const words = rawWords.map((w) => ({
      text: String(w.text || '').trim(),
      confidence: Math.round(Number(w.confidence ?? 0)),
      x0: round(meta.rect.left + (w.bbox.x0 - meta.pad) / meta.scale),
      y0: round(meta.rect.top + (w.bbox.y0 - meta.pad) / meta.scale),
      x1: round(meta.rect.left + (w.bbox.x1 - meta.pad) / meta.scale),
      y1: round(meta.rect.top + (w.bbox.y1 - meta.pad) / meta.scale),
    })).filter((w) => w.text.length > 0);
    return { words, text: String(ret.data?.text || '').trim() };
  }

  async close() {
    for (const p of this.workers.values()) {
      try { (await p).terminate(); } catch { /* ignore */ }
    }
    this.workers.clear();
    for (const p of this.ppocrReady?.values() || []) {
      try { (await p).session.release?.(); } catch { /* ignore */ }
    }
    this.ppocrReady?.clear();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// Public entry: read the screenshot in the browser and submit it.
// onProgress({ phase, round, done, total }) drives the progress text.
export async function readAndSubmitScreenshot({ file, base, cfg, onProgress = () => {} }) {
  if (!isClientOcrSupported()) throw new OcrReadError('This browser cannot read screenshots on your device.', 'UNSUPPORTED');
  lastDiagnostics = {
    at: new Date().toISOString(),
    stage: 'loading',
    file: file ? { name: file.name || '', size: file.size || 0, type: file.type || '' } : null,
  };
  const progress = (p) => {
    lastDiagnostics = { ...lastDiagnostics, phase: p.phase, round: p.round, done: p.done, total: p.total };
    onProgress(p);
  };
  progress({ phase: 'loading' });
  let src;
  let imageSize;
  try {
    ({ src, imageSize } = await decodeImageToCanvas(file));
  } catch {
    lastDiagnostics = { ...lastDiagnostics, stage: 'error', code: 'BAD_IMAGE', message: 'decode failed' };
    throw new OcrReadError('This file is not a readable image. Try saving or taking the screenshot as PNG or JPEG.', 'BAD_IMAGE');
  }
  lastDiagnostics = { ...lastDiagnostics, stage: 'reading', width: imageSize.width, height: imageSize.height };
  if (imageSize.width < 80 || imageSize.height < 30) {
    lastDiagnostics = { ...lastDiagnostics, stage: 'error', code: 'REJECTED', message: 'image too small' };
    throw new OcrReadError(REASON_TEXT.image_too_small, 'REJECTED');
  }
  if (imageSize.width > 8000 || imageSize.height > 8000) {
    lastDiagnostics = { ...lastDiagnostics, stage: 'error', code: 'REJECTED', message: 'image too large' };
    throw new OcrReadError('This screenshot is too large (max 8000px). Upload a standard full-screen screenshot.', 'REJECTED');
  }

  const reader = new Reader(cfg);
  const transcript = {};
  const wanted = new Set();
  const usedRects = [];
  try {
    let ready = false;
    let headerTry = 0;
    for (let round = 1; round <= (cfg.maxRounds || 18); round++) {
      lastDiagnostics = { ...lastDiagnostics, round };
      const step = await api(`${base}/activity/ocr/step`, {
        method: 'POST',
        body: JSON.stringify({ width: imageSize.width, height: imageSize.height, transcript: pick(transcript, wanted) }),
        timeout: 20000,
      });
      if (!step) throw new OcrReadError('', 'HANDLED'); // api() already showed the error
      if (step.status === 'rejected' && (step.reasons || []).includes('full_image_validation_failed') && headerTry < HEADER_SHARP_TRIES.length - 1) {
        // The header is small text; re-read it with a different sharpening before giving up.
        headerTry++;
        for (const k of [...wanted]) { delete transcript[k]; wanted.delete(k); }
        continue;
      }
      if (step.status === 'rejected') {
        const reason = (step.reasons || []).find((r) => REASON_TEXT[r]);
        throw new OcrReadError(REASON_TEXT[reason] || 'Could not read your Guild Members details from this image. Make sure your name, level, activity points, and clears are visible.', 'REJECTED');
      }
      if (step.status === 'ready') { ready = true; break; }
      const needs = step.needs || [];
      if (!needs.length) throw new OcrReadError('The server did not request a reading.', 'PROTOCOL');
      for (let i = 0; i < needs.length; i++) {
        const spec = needs[i];
        progress({ phase: 'reading', round, done: i, total: needs.length });
        transcript[spec.key] = await reader.read(src, spec, imageSize, spec.name === 'header' ? { sharp: HEADER_SHARP_TRIES[headerTry] } : {});
        wanted.add(spec.key);
        if (spec.rect && !String(spec.name || '').startsWith('calib')) usedRects.push(spec.rect);
        if (i % 4 === 3) await tick();
      }
    }
    if (!ready) throw new OcrReadError('Reading took too many steps. Try again with the original screenshot.', 'TOO_MANY_ROUNDS');

    progress({ phase: 'uploading' });
    const upload = await webpCopy(src, file, usedRects);
    const fd = new FormData();
    fd.append('screenshot', upload);
    fd.append('transcript_json', JSON.stringify(pick(transcript, wanted)));
    const dbg = String(globalThis.location?.hash || '').includes('ocrdebug') ? '?debug=1' : '';
    const res = await api(`${base}/activity/reports/ocr${dbg}`, { method: 'POST', body: fd, timeout: 30000 });
    if (dbg) {
      console.info('[ocrdebug] response keys', JSON.stringify(Object.keys(res || {})));
      if (res?.debug) console.info('[ocrdebug] server', JSON.stringify(res.debug));
      const tj = JSON.stringify({ w: imageSize.width, h: imageSize.height, t: pick(transcript, wanted) });
      for (let i = 0; i < tj.length; i += 6000) console.info(`[ocrdump] ${i / 6000}|${tj.slice(i, i + 6000)}`);
      console.info('[ocrdump] end');
    }
    if (!res?.reportId) throw new OcrReadError('', 'HANDLED');
    if (String(globalThis.location?.hash || '').includes('ocrdebug')) {
      try {
        const sum = {};
        for (const k of wanted) { const lg = k.split(':')[0]; sum[lg] = sum[lg] || { n: 0, nonEmpty: 0, sample: [] }; sum[lg].n++; const t = transcript[k]?.text; if (t) { sum[lg].nonEmpty++; if (sum[lg].sample.length < 4) sum[lg].sample.push(String(t).slice(0, 24)); } }
        console.info('[ocrdebug] reads by lang', JSON.stringify(sum));
        const rep = await api(`${base}/activity/reports/${res.reportId}`);
        console.info('[ocrdebug] rows', JSON.stringify((rep?.rows || []).map((r) => [r.row_index, r.name_raw, r.name_ocr_raw || '', (r.flags || []).join('|')])));
      } catch (e) { console.info('[ocrdebug] failed', e?.message); }
    }
    lastDiagnostics = { ...lastDiagnostics, stage: 'done', reportId: res.reportId || null };
    return res;
  } catch (err) {
    lastDiagnostics = { ...lastDiagnostics, stage: 'error', code: err?.code || 'READ_FAILED', message: err?.message || '' };
    throw err;
  } finally {
    await reader.close();
  }
}

function pick(transcript, keys) {
  const out = {};
  for (const k of keys) if (transcript[k]) out[k] = transcript[k];
  return out;
}

// Stored evidence copy. Only the areas that were actually read (member table,
// player card, UID line) keep their pixels; everything else is flattened to
// black, which compresses to almost nothing. Same dimensions, so every
// coordinate the server uses still lines up. Falls back to the original file.
async function webpCopy(canvas, original, rects = []) {
  try {
    let source = canvas;
    if (rects.length) {
      const masked = document.createElement('canvas');
      masked.width = canvas.width;
      masked.height = canvas.height;
      const mctx = masked.getContext('2d');
      const blank = mctx.createImageData(masked.width, masked.height);
      for (let i = 3; i < blank.data.length; i += 4) blank.data[i] = 255; // opaque black
      mctx.putImageData(blank, 0, 0);
      const m = 4;
      for (const r of rects) {
        const x = Math.max(0, Math.floor(r.left - m));
        const y = Math.max(0, Math.floor(r.top - m));
        const w = Math.min(masked.width - x, Math.ceil(r.width + 2 * m));
        const h = Math.min(masked.height - y, Math.ceil(r.height + 2 * m));
        if (w > 0 && h > 0) mctx.drawImage(canvas, x, y, w, h, x, y, w, h);
      }
      source = masked;
    }
    const blob = await new Promise((resolve) => source.toBlob(resolve, 'image/webp', 0.9));
    if (blob && blob.type === 'image/webp') {
      if (!rects.length && blob.size >= original.size * 0.9) return original;
      return new File([blob], String(original.name || 'screenshot').replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' });
    }
    if (rects.length || original.size > 8 * 1024 * 1024) {
      const jpg = await new Promise((resolve) => source.toBlob(resolve, 'image/jpeg', 0.92));
      if (jpg && jpg.type === 'image/jpeg' && (rects.length || jpg.size < original.size * 0.9)) {
        return new File([jpg], String(original.name || 'screenshot').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
      }
    }
    return original;
  } catch { return original; }
}
