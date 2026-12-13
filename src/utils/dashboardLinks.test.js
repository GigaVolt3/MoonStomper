import { describe, it, expect, vi } from 'vitest';
import { dashboardUrl, isSafeRedirectTarget } from './dashboardLinks.js';

vi.mock('./instanceRegistry.js', () => ({
  getCachedPrimaryUrl: () => 'https://dash.example.com/'
}));

describe('dashboardLinks', () => {
  it('builds canonical page URLs without trailing-slash issues', () => {
    expect(dashboardUrl('user-keys')).toBe('https://dash.example.com/user-keys');
    expect(dashboardUrl('wiki')).toBe('https://dash.example.com/wiki');
  });

  it('appends guild context as an encoded query param', () => {
    expect(dashboardUrl('guild-events', { guild: '123456' }))
      .toBe('https://dash.example.com/guild-events?guild=123456');
    expect(dashboardUrl('guild-rewards', { guild: '123456' }))
      .toBe('https://dash.example.com/guild-rewards?guild=123456');
  });

  it('throws on unknown pages instead of misdirecting users', () => {
    expect(() => dashboardUrl('events')).toThrow(/Unknown dashboard page/);
    expect(() => dashboardUrl('')).toThrow(/Unknown dashboard page/);
  });

  it('accepts only safe same-origin redirect targets', () => {
    expect(isSafeRedirectTarget('/guild-events?guild=123')).toBe(true);
    expect(isSafeRedirectTarget('/')).toBe(true);
    expect(isSafeRedirectTarget('https://evil.example/phish')).toBe(false);
    expect(isSafeRedirectTarget('//evil.example')).toBe(false);
    expect(isSafeRedirectTarget('')).toBe(false);
    expect(isSafeRedirectTarget(null)).toBe(false);
    expect(isSafeRedirectTarget('/\\evil')).toBe(false);
    expect(isSafeRedirectTarget('javascript:alert(1)')).toBe(false);
  });
});
