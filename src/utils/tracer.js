import fs from 'node:fs';
import path from 'node:path';













const ENABLED = process.env.TRACE_ENABLED === '1';
const SLOW_MS = Math.max(0, parseInt(process.env.TRACE_SLOW_MS || '250', 10) || 250);

let fd = null;
let sinkBytes = 0;
let sinkPath = null;

const parsedMax = parseInt(process.env.TRACE_MAX_BYTES || '', 10);
export const TRACE_MAX_BYTES = Number.isFinite(parsedMax) && parsedMax >= 65536 ? parsedMax : 10 * 1024 * 1024;

export function traceFilePath() {
  return process.env.TRACE_FILE || path.join(process.cwd(), 'logs', 'traces.ndjson');
}

export function shouldRotate(currentBytes, nextBytes, maxBytes = TRACE_MAX_BYTES) {
  return currentBytes > 0 && currentBytes + nextBytes > maxBytes;
}

export function closeTracing() {
  if (fd === null) return;
  try { fs.closeSync(fd); } catch {}
  fd = null;
  sinkBytes = 0;
}

function openSink() {
  if (fd !== null) return fd;
  try {
    sinkPath = traceFilePath();
    const dir = path.dirname(sinkPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    try { sinkBytes = fs.statSync(sinkPath).size; } catch { sinkBytes = 0; }
    fd = fs.openSync(sinkPath, 'a');
  } catch {
    fd = null;
  }
  return fd;
}

function rotateSink() {
  // Keep only the previous file (traces.ndjson.1) so disk use stays bounded.
  closeTracing();
  try {
    const old = `${sinkPath}.1`;
    fs.rmSync(old, { force: true });
    fs.renameSync(sinkPath, old);
  } catch {}
  sinkBytes = 0;
}

export function tracingRecord(obj) {
  if (!ENABLED) return;
  const sink = openSink();
  if (!sink) return;
  try {
    const line = JSON.stringify({ timestamp: new Date().toISOString(), ...obj }) + '\n';
    const bytes = Buffer.byteLength(line);
    if (shouldRotate(sinkBytes, bytes)) {
      rotateSink();
      if (!openSink()) return;
    }
    sinkBytes += bytes;
    fs.writeSync(sink, line);
  } catch {}
}

export function startSpan(name, attributes = {}) {
  const started = performance.now();
  let finished = false;
  return {
    end(extraAttrs = {}, opts = {}) {
      if (finished) return;
      finished = true;
      const durationMs = performance.now() - started;
      if (durationMs < (opts.always ? 0 : SLOW_MS)) return;
      tracingRecord({
        name,
        kind: 'internal',
        duration_ms: Math.round(durationMs * 10) / 10,
        ...attributes,
        ...extraAttrs
      });
    }
  };
}

export function createTracingMiddleware() {
  return function tracingMw(req, res, next) {
    if (!ENABLED) return next();
    const reqStart = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - reqStart;
      if (durationMs < SLOW_MS) return;
      tracingRecord({
        name: 'http.request',
        kind: 'server',
        duration_ms: durationMs,
        method: req.method,
        route: (req.route && req.route.path) || req.path,
        status: res.statusCode,
        ip: req.ip,
        ua: req.headers['user-agent'] || ''
      });
    });
    next();
  };
}
