import fs from 'node:fs';
import path from 'node:path';













const ENABLED = process.env.TRACE_ENABLED === '1';
const SLOW_MS = Math.max(0, parseInt(process.env.TRACE_SLOW_MS || '250', 10) || 250);

let fd = null;

function openSink() {
  if (fd) return fd;
  try {
    const dir = path.join(process.cwd(), 'logs');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fd = fs.createWriteStream(path.join(dir, 'traces.ndjson'), { flags: 'a' });
    fd.on('error', () => { fd = null; });
  } catch {
    fd = null;
  }
  return fd;
}

export function tracingRecord(obj) {
  if (!ENABLED) return;
  const sink = openSink();
  if (!sink) return;
  try {
    sink.write(JSON.stringify({ timestamp: new Date().toISOString(), ...obj }) + '\n');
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
