import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveGuildActivityImage, readGuildActivityImage } from './guildActivityImageStore.js';

describe('guild activity image store', () => {
  let tmp;
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-images-'));
    process.env.GUILD_ACTIVITY_IMAGE_DIR = tmp;
  });
  afterAll(() => {
    delete process.env.GUILD_ACTIVITY_IMAGE_DIR;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('saves, dedupes by hash, reads back, rejects traversal', async () => {
    const buf = Buffer.from('fake-png-bytes');
    const hash = 'abc123';
    const ref1 = await saveGuildActivityImage(buf, 'guild-1', hash);
    const ref2 = await saveGuildActivityImage(buf, 'guild-1', hash);
    expect(ref1).toBe('local:guilds/guild-1/abc123.png');
    expect(ref2).toBe(ref1);
    const back = await readGuildActivityImage(ref1);
    expect(back.equals(buf)).toBe(true);
    expect(await readGuildActivityImage('local:../outside.png')).toBeNull();
    expect(await readGuildActivityImage('local:guilds/guild-1/missing.png')).toBeNull();
    expect(await saveGuildActivityImage(buf, '../evil', hash)).toBeNull();
  });

  it('names stored files by detected format (avif/webp) and never mirrors to GitHub under test', async () => {
    const avif = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif'), Buffer.alloc(16)]);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);
    expect(await saveGuildActivityImage(avif, 'guild-1', 'h1')).toBe('local:guilds/guild-1/h1.avif');
    expect(await saveGuildActivityImage(webp, 'guild-1', 'h2')).toBe('local:guilds/guild-1/h2.webp');
    expect(await readGuildActivityImage('local:guilds/guild-1/missing.avif')).toBeNull();
  });
});
