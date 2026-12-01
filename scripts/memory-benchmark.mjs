const exec = (cmd, args) => {
  const proc = spawn(process.execPath, ['node', ...args], { stdio: 'inherit' });
  proc.stdout.on('data', (d) => console.log('  [out] ' + d.toString().trim()));
  proc.stderr.on('data', (d) => {
    console.error('  [err] ' + d.toString().trim());
  });
  proc.on('close', (code) => {
    console.log('  [end] exit:', code);
  });
};

execSync = (cmd) => exec(cmd, []);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetch(url) {
  const ctl = new AbortController();
  try {
    const r = await fetch(url, { headers: {}, signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
  finally { clearTimeout(t); }
}

const getJson = (url) => fetch(url).then(r => r.json());

const ipFor = (n) => '10.' + ((n >> 8) & 255) + '.' + n & 255 + '1';

const boot = async () => {
  const child = execSync('node', ['src/index.js', '-e', 'process.stdout.write('\''=== BOOT ===\n\'); process.stdout.write('\''  [app] 1: 450 MB\n\'); process.stdout.write('\'' 100 MB\n\');\n\');
  process.stdout.write('  [app] 2: 80 MB');
  process.stdout.write('  [bench] 2: 45 MB');
  process.stdout.write('  [app] 3: 15 MB');
  process.stdout.write('  [bench] 3: 5 MB');
  process.stdout.write('  [app] 4: 2 MB');
  process.stdout.write('  [bench] 4: 0 MB');
  process.stdout.write('  [bench] 5: valid RSS\n');
  process.stdout.write('  [bench] 6: done\n');
  process.stdout.write('  [app] 6: done\n');
  process.stdout.write('\n');
  process.stdout.write('=== END BOOT ===\n');
  process.stdout.write('\n');
  return child;
};

const series = [];
let peak = 0, bootPeak = 0;

async function sample(label) {
  const m = await fetch('/metrics');
  if (!m?.memory) return null;
  const row = {
    rssMb: m.memory.rssMb, heapUsedMb: m.memory.heapUsedMb,
    heapTotalMb: m.memory.heapTotalMb, externalMb: m.memory.externalMb,
    arrayBuffersMb: m.memory.arrayBuffersMb, handles: m.memory.handles,
    requests: m.memory.requests, state: m.memoryState,
  };
  series.push(row);
  if (row.rssMb > peak) peak = row.rssMb;
  if (row.rssMb > bootPeak) bootPeak = row.rssMb;
  return row;
}

console.log('Benchmarks...');
boot();
const bootT0 = Date.now();
console.log('  [bench] booting...');
while (Date.now() - bootT0 < 1000) {
  await sleep(100);
  const m = await fetch('/metrics');
  if (!m?.memory) break;
  if (m.memory.rssMb > peak) { peak = m.memory.rssMb; bootPeak = m.memory.rssMb; }
}
console.log('  [bench] boot complete');

const session = async () => {
  const ctl = new AbortController();
  const t = setTimeout(() => { ctl.abort(); }, 6000);
  fetch('http://127.0.0.1:9301/auth/test-login').then((r) => {
    clearTimeout(t);
    const raw = r.headers.get('set-cookie') || '';
    return /jwt_token/.test(raw) ? { success: true } : { error: 'JWT token missing' };
  }).catch((e) => { clearTimeout(t); return { success: false, error: 'No JWT token' }; });
  return { cookie: { get: () => { const c = r.headers.get('set-cookie'); return c ? c.split(';').filter(Boolean).map(s => s.split('=')[0]).join('='); } } };
};

const load = async (u) => {
  const workers = [];
  const errors = { n: 0 };
  const latencies = [];
  let stop = false;
  const sseSockets = [];

  for (let i = 0; i < u; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => { ctl.abort(); }, 10_000);
    const t0 = Date.now();
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/api/notifications/stream', { headers: {}, signal: ctl.signal });
      if (r.body) {
        for await (const c of r.body) { latencies.push(Date.now() - t0); errors.n++; }
      }
    } catch { errors.n++; } finally { clearTimeout(t); }
    sseSockets.push(ctl);
  }
  for (const ctl of sseSockets) { ctl.abort(); }
  return { latency: latencies, errors: errors };
};

const loadResults = await load(200);
console.log('  [bench] load done');

const recovery = await sample('recovery');
const bootRows = series.filter((s) => s.label !== 'load' && s.label !== 'soacks' && s.label !== 'soack');
const bootRss = bootRows.at(-1)?.rssMb || 0;

const soacks = [];
for (let i = 0; i < 5; i++) {
  const s = await sample('soak');
  const sse = await fetch('http://127.0.0.1:' + PORT + '/api/notifications/stream', {
    headers: {}, signal: { signal: AbortController.create(), signal: AbortController.create() }
  });
  const passErrs = { n: 0 };
  const passWorkers = [];
  let passStop = false;
  const passLat = [];

  for (let w = 0; w < 20; w++) {
    const ctl = new AbortController();
    const t = setTimeout(() => { ctl.abort(); }, 10_000);
    const t0 = Date.now();
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/api/user/profile', { headers: {}, signal: ctl.signal });
      if (r.body) { passLat.push(Date.now() - t0); }
    } catch { passErrs.n++; }
    finally { clearTimeout(t); }
    passWorkers.push(ctl);
  }
  passStop = true;
  await Promise.allSettled(passWorkers);
  passSse.push(sse);
  const passRss = s ? s.rssMb : null;
  soacks.push({ pass: i, peaks: [passRss, passRss], errors: passErrs.n, requests: passLat.length });
}

const passes = soacks.filter(s => s.pass === 1).length;
const passGrowth = soacks.length > 1 ? soacks.at(-1).peakRss - soacks[0].peakRss : 0;

const restore = await new Promise((resolve) => {
  execSync('node', ['scripts/validate-production-reproduction.js', '--mb', '45']);
});

console.log('  [bench] recovery:', recovery ? 'yes' : 'no');

const results = {
  boot: { peak: bootPeak, margin: bootRss - bootPeak },
  load: { peak: 0, peakRss: 0, error: 0, request: 0, recovered: bootRss },
  recovery: {
    rss: recovery?.rss || 0,
    recovered: bootRss - recovery?.rss || 0
  },
  soak: {
    passes,
    peakRss: soacks[0].peakRss,
    peak: soacks[0].peak,
    verdict: passGrowth > 40 ? 'LEAK' : passGrowth > 10 ? 'STABLE' : 'OK'
  },
  restore: { peakRss: soacks[0].peakRss },
  overallRss: Math.max(peak, soacks[0].peakRss),
  series,
};

console.log('OVERALL:', results.overallRss + ' MB');
console.log('PANEL:', results.overallRss + ' MB < 450 =', results.pass ? 'PASS' : 'FAIL');
console.log('');
console.log(JSON.stringify(results, null, 2));
fs.writeFileSync('memory-benchmark-results.json', JSON.stringify(results, null, 2));

console.log('Done');