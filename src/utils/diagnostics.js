import fs from 'fs';
import path from 'path';
import os from 'os';

const DIR = process.env.DIAG_DIR || path.join(os.tmpdir(), 'moonstomper-diag');
const MAX_FILES = parseInt(process.env.DIAG_MAX_FILES || '5', 10);
let _enabled = false;

export function diagDir() { return DIR; }

function ensureDir() {
  try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
}

function rotate(prefix = 'report') {
  try {
    const files = fs.readdirSync(DIR).filter((f) => f.startsWith(prefix)).sort();
    while (files.length > MAX_FILES) {
      const victim = files.shift();
      try { fs.unlinkSync(path.join(DIR, victim)); } catch {}
    }
  } catch {}
}


export function enableDiagnostics() {
  if (_enabled) return true;
  try {
    ensureDir();
    if (process.report) {
      process.report.reportOnFatalError = true;
      process.report.reportOnUncaughtException = true;
      try { process.report.excludeNetwork = true; } catch {}

      try { process.report.excludeEnv = true; } catch {}
      try { process.report.directory = DIR; } catch {}
      try {
        if (typeof process.report.configureReport === 'function') {

          process.report.configureReport?.('reportOnSignal', true);
        }
      } catch {}
    }
    _enabled = true;
    console.log(`[Diagnostics] reports on fatalerror+uncaught, dir=${DIR}, maxFiles=${MAX_FILES} (env+network excluded)`);
    rotate();
    return true;
  } catch (e) {
    console.warn('[Diagnostics] enable failed:', e.message);
    return false;
  }
}





export function writeDiagnosticReport(reason = 'manual', force = false) {
  try {
    const rssMb = Math.round(process.memoryUsage().rss / 1048576);
    const limMb = parseInt(process.env.RENDER_MEMORY_MB || '512', 10);
    if (!force && rssMb > Math.round(limMb * 0.9)) {
      console.warn(`[Diagnostics] refusing report at RSS ${rssMb}MB (ceiling ${limMb}MB) — would risk OOM`);
      return { success: false, reason: 'oom_risk', rssMb };
    }
    ensureDir();
    rotate();
    const safeReason = String(reason || 'manual').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'manual';
    const file = path.join(DIR, `report-${Date.now()}-${safeReason}.json`);
    try { process.report?.writeReport?.(file); } catch (e) {
      return { success: false, reason: e.message };
    }
    return { success: true, file };
  } catch (e) {
    return { success: false, reason: e.message };
  }
}
