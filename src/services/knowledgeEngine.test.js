import { describe, it, expect } from 'vitest';
import { WUXIA_BUILTIN_ALIASES, searchKnowledge } from './knowledgeEngine.js';

describe('WUXIA_BUILTIN_ALIASES', () => {
  it('contains core Where Winds Meet martial art paths and slang', () => {
    expect(WUXIA_BUILTIN_ALIASES['Bamboocut']).toContain('bc');
    expect(WUXIA_BUILTIN_ALIASES['Stonesplit']).toContain('ss');
    expect(WUXIA_BUILTIN_ALIASES['Silkbind']).toContain('sb');
    expect(WUXIA_BUILTIN_ALIASES['Bellstrike']).toContain('bs');
    expect(WUXIA_BUILTIN_ALIASES['Heirloom Gear & Affixes']).toContain('god roll');
    expect(WUXIA_BUILTIN_ALIASES['Breakthrough Relaying']).toContain('relay');
    expect(WUXIA_BUILTIN_ALIASES['Nameless Sword & Spear']).toContain('nameless sword');
  });

  it('maps multi-word phrases properly', () => {
    expect(WUXIA_BUILTIN_ALIASES['Vernal Umbrella']).toContain('fire umbrella');
    expect(WUXIA_BUILTIN_ALIASES['Affinity Stat & Scaling']).toContain('20% affinity');
  });

  it('retrieves preprocessed Wuxia knowledge for Nameless Sword and 20% affinity', async () => {
    const results = await searchKnowledge('for nameless sword i only have 20% affinity', 2);
    expect(results.length).toBeGreaterThan(0);
    const top = results[0];
    expect(top.canonical_name).toContain('Nameless');
    expect(top.advantages).toBeDefined();
    expect(top.disadvantages).toBeDefined();
    expect(top.recommendations).toBeDefined();
  });
});
