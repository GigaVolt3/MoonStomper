import { describe, it, expect } from 'vitest';
import { selectPrunePlan } from '../../scripts/prune-release-assets.mjs';

function rel(tag, day, assets = [`MoonStomper-${tag}.apk`]) {
  return {
    tag_name: tag,
    draft: false,
    published_at: new Date(Date.UTC(2026, 0, day, 12)).toISOString(),
    assets: assets.map((name, i) => ({ id: `${tag}-${i}`, name, size: 10 * 1024 * 1024 })),
  };
}

describe('release asset retention', () => {
  it('keeps the newest N releases and prunes older assets', () => {
    const releases = Array.from({ length: 12 }, (_, i) => rel(`v1.0.${i + 1}`, i + 1));
    const plan = selectPrunePlan(releases, { keep: 10 });
    expect([...plan.keepTags].sort()).toEqual(
      ['v1.0.10', 'v1.0.11', 'v1.0.12', 'v1.0.3', 'v1.0.4', 'v1.0.5', 'v1.0.6', 'v1.0.7', 'v1.0.8', 'v1.0.9'].sort(),
    );
    expect(plan.prune.map((p) => p.tag).sort()).toEqual(['v1.0.1', 'v1.0.2']);
  });

  it('always keeps the newest release with both legacy shell assets', () => {
    const shell = rel('v1.0.1', 1, ['MoonStomperChat-Setup.webpage.based.exe', 'MoonStomperChat-v0.1.34.webpage.based.apk']);
    const releases = [shell];
    for (let i = 2; i <= 12; i++) releases.push(rel(`v1.0.${i}`, i));
    const plan = selectPrunePlan(releases, { keep: 10 });
    expect(plan.newestShellTag).toBe('v1.0.1');
    expect(plan.keepTags.has('v1.0.1')).toBe(true);
    expect(plan.prune.map((p) => p.tag)).toEqual(['v1.0.2']);
  });

  it('honours explicit pins and skips drafts', () => {
    const releases = Array.from({ length: 12 }, (_, i) => rel(`v1.0.${i + 1}`, i + 1));
    releases[0].draft = true;
    const plan = selectPrunePlan(releases, { keep: 2, pins: ['v1.0.2'] });
    expect(plan.keepTags.has('v1.0.2')).toBe(true);
    expect(plan.keepTags.has('v1.0.1')).toBe(false); // draft
  });
});
