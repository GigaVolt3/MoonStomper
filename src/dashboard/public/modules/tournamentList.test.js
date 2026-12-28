import { describe, it, expect, vi } from 'vitest';

vi.mock('../core.js', () => ({ $: () => null, api: vi.fn(), State: {}, toast: vi.fn(), initIcons: vi.fn(), formatBrowserLocalTime: String }));
vi.mock('../app.js', () => ({ escHtml: String, navigate: vi.fn() }));

describe('champion names in the tournament list', () => {
  it('names all three players of a 3v3 team and never shows an id', async () => {
    const { cleanChampionName } = await import('./tournaments.js');
    expect(cleanChampionName('691648784811294812§w1§Wangjiahu|520442219774083093§n1§namath|1230717920162615400§r1§Raqa')).toBe('Wangjiahu, namath, Raqa');
    expect(cleanChampionName('691648784811294812§w1§Wangjiahu')).toBe('Wangjiahu');
    expect(cleanChampionName('691648784811294812')).toBe('');
  });
});
