import { describe, it, expect } from 'vitest';
import { splitDiscordMessage } from './discordChunk.js';

describe('splitDiscordMessage', () => {
  it('returns short messages untouched', () => {
    expect(splitDiscordMessage('hello')).toEqual(['hello']);
    expect(splitDiscordMessage('')).toEqual([]);
  });

  it('splits long messages into <=2000-char chunks', () => {
    const text = 'ab\n'.repeat(1500).trimEnd();
    const chunks = splitDiscordMessage(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(2000);
    expect(chunks.join('\n')).toBe(text);
  });

  it('hard-splits a single overlong line', () => {
    const text = 'x'.repeat(4500);
    const chunks = splitDiscordMessage(text);
    expect(chunks).toHaveLength(3);
    expect(chunks.join('')).toBe(text);
  });
});
