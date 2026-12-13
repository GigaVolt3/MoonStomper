import fs from 'fs';
import path from 'path';

const COMMAND_FILES = [
  'profile', 'vacation', 'admin', 'lookup', 'stats', 'help', 'invite',
  'key', 'status', 'register', 'server', 'playercard', 'wiki', 'mystats',
  'memories', 'event', 'giveaway', 'tournament', 'cluster', 'set', 'reward',
  'exchangecode',
];

const manifest = [];
for (const name of COMMAND_FILES) {
  const mod = await import(`../src/commands/${name}.js`);
  if (!mod.data || typeof mod.data.toJSON !== 'function') {
    console.error(`Command module ${name}.js has no SlashCommandBuilder 'data' export`);
    process.exit(1);
  }
  manifest.push({ name: mod.data.name, file: `src/commands/${name}.js`, json: mod.data.toJSON() });
}

const out = path.resolve('src/commands/manifest.json');
fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote ${out} (${manifest.length} commands)`);
process.exit(0);
