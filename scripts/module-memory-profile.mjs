import { execFileSync } from 'child_process';

const CANDIDATES = [
  'discord.js',
  './src/utils/ocrService.js',
  'sharp',
  'tesseract.js',
  './src/utils/mediaHandlers.js',
  './src/utils/groqChat.js',
  './src/services/knowledgeEngine.js',
  './src/services/wikiRecommender.js',
  './src/database/githubDbSync.js',
  '@discordjs/voice',
  'simple-git',
  './src/database/memoryDb.js',
];

const measure = (spec) => {
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e',
      `const a = Math.round(process.memoryUsage().rss/1048576); await import(${JSON.stringify(spec)}).catch(e=>{console.error('IMPORT_FAIL:'+e.message);process.exit(2)}); await new Promise(r=>setTimeout(r,100)); console.log(a + ' ' + Math.round(process.memoryUsage().rss/1048576)); process.exit(0);`,
    ], { cwd: process.cwd(), timeout: 90000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = out.trim().split(/\r?\n/).filter(Boolean);
    const lastLine = lines[lines.length - 1];
    const [before, after] = lastLine.trim().split(/\s+/).map(Number);
    return { spec, before, after, delta: after - before };
  } catch (e) {
    return { spec, error: String(e.message || e).slice(0, 160) };
  }
};

console.log('module import RSS (fresh process each):');
const rows = CANDIDATES.map(measure);
for (const r of rows) {
  if (r.error) console.log(`  ${r.spec}: ERROR ${r.error}`);
  else console.log(`  ${r.spec}: ${r.before} -> ${r.after} MB (delta +${r.delta})`);
}
rows.filter((r) => !r.error).sort((a, b) => b.delta - a.delta);
console.log('\nlargest deltas first:');
for (const r of rows.filter((r) => !r.error).sort((a, b) => b.delta - a.delta)) {
  console.log(`  +${r.delta}MB ${r.spec}`);
}
