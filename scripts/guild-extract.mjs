#!/usr/bin/env node
// CLI benchmark/runner for the guild screenshot extractor.
// Usage:
//   node scripts/guild-extract.mjs <image.png> [--registry registry.json]
//          [--ign "Volt-Z"] [--uid 0019608928]
//          [--out result.json] [--fragments outdir] [--ignore-memory-gate]
// Registry JSON: array of "IGN" strings or {userId|id, name|ign|game_username}.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { extractGuildScreenshot } from '../src/services/guildActivityExtractor.js';

const args = process.argv.slice(2);
const imagePath = args.find((a) => !a.startsWith('--'));
if (!imagePath) {
  console.error('Usage: node scripts/guild-extract.mjs <image.png> [--registry registry.json] [--ign "IGN"] [--uid UID] [--out result.json] [--fragments outdir] [--ignore-memory-gate]');
  process.exit(64);
}
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const has = (name) => args.includes(name);

let registry = [];
const registryPath = opt('--registry');
if (registryPath) {
  registry = JSON.parse(await readFile(registryPath, 'utf8'));
}

const buffer = await readFile(imagePath);
const result = await extractGuildScreenshot(buffer, {
  source: 'website',
  submitterIgn: opt('--ign'),
  submitterUid: opt('--uid'),
  registry,
  collectFragments: Boolean(opt('--fragments')),
  memoryGate: has('--ignore-memory-gate') ? false : undefined,
});

const fragmentsDir = opt('--fragments');
if (fragmentsDir && result.fragments) {
  await mkdir(fragmentsDir, { recursive: true });
  for (const [name, buf] of result.fragments) {
    await writeFile(path.join(fragmentsDir, `${name}.png`), buf);
  }
}

const outPath = opt('--out');
const payload = JSON.stringify(result, null, 2);
if (outPath) await writeFile(outPath, payload);
else console.log(payload);

console.error(`[guild-extract] status=${result.status} passes=${result.stats.passes} fallbacks=${result.stats.fallbacks} durationMs=${result.stats.durationMs} rssDeltaMb=${result.stats.rssDeltaMb}`);
if (result.reasons?.length) console.error(`[guild-extract] reasons: ${result.reasons.join('; ')}`);
process.exit(result.status === 'rejected' || result.status === 'failed_retry' ? 2 : 0);
