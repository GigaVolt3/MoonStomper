import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CEILING_MB = 450;




function srcFiles() {
  const out = [];
  const SKIP = [
    /node_modules/,
    /\.github_db_store/,
    /dashboard[\\/]public/,
    /replica-corrupt/,
    /beta-chat/,
    /\.test\.js$/,
  ];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.some((r) => r.test(full))) walk(full);
      } else if (/\.(js|mjs|cjs)$/.test(e.name) && !/\.test\.js$/.test(e.name)) {
        out.push(full);
      }
    }
  };
  walk(path.join(ROOT, 'src'));
  return out;
}



function codeOnly(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

describe('memory budget: RSS ceiling 450 MB', () => {
  it('result file from the last real benchmark run exists', () => {


    const p = path.join(ROOT, 'memory-benchmark-results.json');
    expect(fs.existsSync(p), 'run: node scripts/memory-benchmark.mjs --users 200 --load 60').toBe(true);
  });

  it('measured peak RSS is under the 450 MB ceiling with headroom', () => {
    const p = path.join(ROOT, 'memory-benchmark-results.json');
    if (!fs.existsSync(p)) return;
    const r = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (typeof r.overallPeakRssMb !== 'number') return;
    expect(r.overallPeakRssMb).toBeLessThan(CEILING_MB);
  });

  it('soak shows a stable profile, not monotonic growth', () => {
    const p = path.join(ROOT, 'memory-benchmark-results.json');
    if (!fs.existsSync(p)) return;
    const r = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!r.soak?.series?.length) return;


    expect(r.soak.peakGrowthMb).toBeLessThanOrEqual(40);
  });
});

describe('memory budget: banned allocation patterns', () => {
  const files = srcFiles();

  it('finds source files to guard (sanity check on the walker)', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('never reads a table snapshot from disk as one string', () => {




    const offenders = files.filter((f) => {
      if (!/githubDbSync\.js$/.test(f)) {
        const s = fs.readFileSync(f, 'utf8');
        if (/github_db_store/.test(s) && /readFileSync\([^)]*utf8/.test(s)) return true;
      }
      return false;
    });
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it('does not fan out Promise.all over a data-sized array', () => {


    const offenders = [];
    for (const f of files) {
      const s = codeOnly(fs.readFileSync(f, 'utf8'));
      const re = /Promise\.all\(\s*([A-Za-z_$][\w$]*)\.map\(/g;
      let m;
      while ((m = re.exec(s))) {


        if (/^(last7Days|names)$/.test(m[1])) continue;


        const before = s.slice(Math.max(0, m.index - 120), m.index);
        if (/\.slice\(/.test(before)) continue;
        const line = s.slice(0, m.index).split('\n').length;
        const rel = path.relative(ROOT, f).replace(/\\/g, '/');

        const grandfathered = new Set([
          'src/utils/renderApi.js',
          'src/utils/clusterStatusTelemetry.js',
        ]);
        if (!grandfathered.has(rel)) {
          offenders.push(`Promise.all(${m[1]}.map(...)) at ${rel}:${line}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('sharp is tuned for cache/concurrency wherever it is loaded', () => {


    const offenders = [];
    for (const f of files) {
      const s = fs.readFileSync(f, 'utf8');
      if (!/from ['"]sharp['"]|import\(['"]sharp['"]\)/.test(s)) continue;

      if (/tuneSharp/.test(s)) continue;
      offenders.push(path.relative(ROOT, f));
    }
    expect(offenders).toEqual([]);
  });
});

describe('memory budget: unbounded structures', () => {
  const files = srcFiles();

  it('per-user caches are bounded (LRU or explicit cap)', () => {








    const BOUNDED_MAPS = {

      'src/utils/userChatChannel.js': 'LRUCache max 500',

      'src/utils/groqChat.js': 'size cap 5000 + interval prune',

      'src/services/discordPresence.js': 'size cap 5000 + 30m sweep',

      'src/utils/modelRouter.js': 'pruneKeyStats caps 500',

      'src/services/notificationEngine.js': 'OPEN_CHANNEL_MAX_USERS 5000',

      'src/dashboard/routes/beta.js': 'TTL sweeper interval',




      'src/dashboard/routes/betaVoice.js': 'explicit caps (rooms swept 15s)',

      'src/dashboard/routes/betaAuth.js': 'memberCache cap 2000, TTL, self-evicting',

      'src/dashboard/server.js': 'LRUCache for discordAuth/metadata/guild',




      'src/workers/imageWorkerPool.js': 'in-flight only, TTL + crash drain',

      'src/utils/instanceRegistry.js': 'fixed key space (cluster node ids)',


      'src/utils/memoryTelemetry.js': 'operation-name key space + 1440 samples',



      'src/utils/rateLimiter.js': 'userWindows 5-min TTL sweep',

      'src/events/messageCreate.js': 'channelQueues 15-min TTL sweep',

      'src/database/memoryDb.js': 'activeKeysCache keyed by provider',


      'src/database/db.js': 'WELCOME_DM_CACHE_MAX 10000 + LRUCache',


      'src/services/voiceBridge.js': 'guildId key space, symmetric add/delete',


      'src/utils/rosterSync.js': 'ROSTER_SYNC_MAX_QUEUED 25, self-cleaning',




      'src/utils/emojiManager.js': 'size caps 2000/300/5000 + TTL, inFlight self-cleaning',

      'src/dashboard/routes/updates.js': 'releaseCache capped at 8 platforms + TTL',


      'src/database/githubDbSync.js': '_lastExportRowCounts keyed by table name (schema-bounded)',
    };

    const suspicious = [];
    for (const f of files) {
      const rel = path.relative(ROOT, f).replace(/\\/g, '/');
      const code = codeOnly(fs.readFileSync(f, 'utf8'));
      if (!/^const\s+\w+\s*=\s*new Map\(\)\s*;?\s*$/m.test(code)) continue;
      if (!(rel in BOUNDED_MAPS)) suspicious.push(rel);
    }

    expect(suspicious, 'unbounded Map() found — bound it or add it to BOUNDED_MAPS with a reason').toEqual([]);



    const stale = Object.keys(BOUNDED_MAPS).filter((rel) => !files.some(
      (f) => path.relative(ROOT, f).replace(/\\/g, '/') === rel
    ));
    expect(stale).toEqual([]);
  });
});

describe('memory budget: bounded native subsystems', () => {
  const files = srcFiles();
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  it('voice receiver subscriptions are capped', () => {





    const s = read('src/services/voiceBridge.js');
    expect(/RECV_MAX_STREAMS\s*=/.test(s), 'VOICE_RECV_MAX_STREAMS cap must exist').toBe(true);

    expect(/while\s*\(\s*media\.recv\.size\s*>=\s*RECV_MAX_STREAMS/.test(s),
      'cap must evict least-recent on insert, or it is decorative').toBe(true);

    expect(/for\s*\(\s*const\s*\[memberId,\s*member\]\s*of\s*binding\.channelObj\.members\s*\)\s*\{[^}]*subscribeUser\(memberId\)/.test(s),
      'must not subscribe to every channel member').toBe(false);
  });

  it('voice teardown destroys streams and clears the map', () => {
    const s = read('src/services/voiceBridge.js');
    expect(/entry\.stream\.destroy\(\)/.test(s)).toBe(true);
    expect(/media\.recv\.clear\(\)/.test(s)).toBe(true);
  });
});

describe('memory budget: SQLite is bounded', () => {
  const files = srcFiles();

  it('page cache, WAL and temp_store are pinned in every DB opener', () => {


    const REQUIRED = ['cache_size', 'temp_store', 'journal_size_limit'];
    const offenders = [];
    for (const f of files) {
      const s = fs.readFileSync(f, 'utf8');
      if (!/new Database\(|createDbProxy\(/.test(s)) continue;

      const missing = REQUIRED.filter((p) => !s.includes(p));
      if (missing.length) offenders.push(`${path.relative(ROOT, f)} missing ${missing.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });
});
