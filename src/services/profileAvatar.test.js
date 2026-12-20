import { describe, it, expect } from 'vitest';
import {
  normalizeAvatarSource,
  isDefaultDiscordAvatar,
  resolveProfileAvatar,
} from './profileAvatar.js';

describe('profile avatar source resolution', () => {
  const customDc = 'https://cdn.discordapp.com/avatars/1/hash.png?size=128';
  const defaultDc = 'https://cdn.discordapp.com/embed/avatars/0.png';
  const wwm = 'https://game.example/head.png';

  it('normalizes unknown sources to auto', () => {
    expect(normalizeAvatarSource('DISCORD')).toBe('discord');
    expect(normalizeAvatarSource('wwm')).toBe('wwm');
    expect(normalizeAvatarSource('auto')).toBe('auto');
    expect(normalizeAvatarSource('bogus')).toBe('auto');
    expect(normalizeAvatarSource(undefined)).toBe('auto');
  });

  it('auto uses custom Discord picture first, then game picture', () => {
    expect(resolveProfileAvatar({ preference: 'auto', discordAvatar: customDc, wwmAvatar: wwm }))
      .toMatchObject({ url: customDc, source: 'discord' });
    expect(resolveProfileAvatar({ preference: 'auto', discordAvatar: defaultDc, wwmAvatar: wwm }))
      .toMatchObject({ url: wwm, source: 'wwm' });
    expect(resolveProfileAvatar({ preference: 'auto', discordAvatar: defaultDc, wwmAvatar: '' }))
      .toMatchObject({ url: defaultDc, source: 'discord' });
  });

  it('explicit selection falls back to the other picture when missing', () => {
    expect(resolveProfileAvatar({ preference: 'wwm', discordAvatar: customDc, wwmAvatar: wwm }))
      .toMatchObject({ url: wwm, source: 'wwm' });
    expect(resolveProfileAvatar({ preference: 'wwm', discordAvatar: customDc, wwmAvatar: '' }))
      .toMatchObject({ url: customDc, source: 'discord' });
    expect(resolveProfileAvatar({ preference: 'discord', discordAvatar: '', wwmAvatar: wwm }))
      .toMatchObject({ url: wwm, source: 'wwm' });
    expect(resolveProfileAvatar({ preference: 'discord', discordAvatar: defaultDc, wwmAvatar: wwm }))
      .toMatchObject({ url: defaultDc, source: 'discord' });
  });

  it('detects Discord placeholder avatars', () => {
    expect(isDefaultDiscordAvatar(defaultDc)).toBe(true);
    expect(isDefaultDiscordAvatar(customDc)).toBe(false);
    expect(isDefaultDiscordAvatar('')).toBe(true);
  });
});
