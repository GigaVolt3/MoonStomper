import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

describe('commands in the stand-alone bot start file', () => {
  it('loads every command that is registered with Discord', () => {
    const bot = read('../bot.js');
    const missing = JSON.parse(read('./manifest.json'))
      .map((entry) => (typeof entry === 'string' ? entry : entry.file || entry.path || entry.module))
      .map((file) => String(file).split('/').pop())
      .filter((file) => !bot.includes(`/commands/${file}`));
    expect(missing).toEqual([]);
  });
});
