import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const WAIT_S = opt('--wait-s', 60);
const LIVE = args.includes('--live');
const MODES = LIVE ? ['bare', 'db', 'http', 'discord', 'full'] : ['bare', 'db', 'http'];

function runMode(mode) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/index.js'], {
      env: { ...process.env, MEM_PROFILE: mode, AUTO_RESTART_HOURS: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const series = [];
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 1);
        const m = line.match(/\[MEM_PROFILE:\w+\] t=(\d+)s rss=(\d+)MB heap=(\d+)MB ext=(\d+)MB ab=(\d+)MB handles=(\d+)/);
        if (m) series.push({ t: +m[1], rss: +m[2], heap: +m[3], ext: +m[4], ab: +m[5], handles: +m[6] });
      }
    });
    child.on('error', () => resolve(series));
    setTimeout(() => {
      try { child.kill(); } catch {}
      setTimeout(() => resolve(series), 1000);
    }, WAIT_S * 1000);
  });
}

const results = {};
for (const mode of MODES) {
  process.stdout.write(`[waterfall] mode=${mode} wait=${WAIT_S}s ... `);
  const series = await runMode(mode);
  results[mode] = series;
  const at = (t) => series.find((s) => s.t >= t) || series[series.length - 1];
  console.log(`samples=${series.length} rss@60≈${at(55)?.rss ?? '?'}MB peak=${Math.max(...series.map((s) => s.rss), 0)}MB`);
}


const pick = (m) => {
  const s = results[m] || [];
  return s.find((x) => x.t >= WAIT_S - 10) || s[s.length - 1] || null;
};
const rows = [
  ['bare Node runtime', pick('bare')],
  ['+ SQLite / DB restore', pick('db')],
  ['+ Express dashboard', pick('http')],
  ...(LIVE ? [['+ Discord client', pick('discord')], ['full production', pick('full')]] : []),
];
let prev = 0;
const lines = ['# MEMORY WATERFALL (measured, MEM_PROFILE progressive boot)', ''];
lines.push('| Stage | RSS at ~T+' + WAIT_S + 's | Delta |', '|---|---:|---:|');
for (const [label, s] of rows) {
  if (!s) continue;
  lines.push(`| ${label} | ${s.rss} MB | ${prev ? `+${s.rss - prev} MB` : '—'} |`);
  prev = s.rss;
}
lines.push('', `Generated: ${new Date().toISOString()} — wait per mode ${WAIT_S}s.`, '');
lines.push('## Raw series', '');
for (const mode of MODES) {
  const s = results[mode] || [];
  lines.push(`### ${mode}`, '', s.map((x) => `- t=${x.t}s rss=${x.rss} heap=${x.heap} ext=${x.ext} ab=${x.ab} handles=${x.handles}`).join('\n'), '');
}
fs.mkdirSync('docs', { recursive: true });
const out = path.join('docs', 'MEMORY_WATERFALL.md');
fs.writeFileSync(out, lines.join('\n'));
console.log(`[waterfall] wrote ${out}`);
process.exit(0);
