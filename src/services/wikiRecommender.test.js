import { describe, it, expect } from 'vitest';
import { wikiSlug, cleanExcerpt, extractPageSections, findWikiRecommendations, formatRecommendationCards } from './wikiRecommender.js';

describe('wikiRecommender', () => {
  it('correctly generates URL/anchor slugs', () => {
    expect(wikiSlug('What Is Heirloom Gear?')).toBe('what-is-heirloom-gear');
    expect(wikiSlug('Best Affixes by Gear Slot (Categorized by Martial Art)')).toBe('best-affixes-by-gear-slot-categorized-by-martial-art');
    expect(wikiSlug('1. Bamboocut, Stonesplit & Silkbind')).toBe('1-bamboocut-stonesplit-silkbind');
  });

  it('cleans and truncates excerpts cleanly', () => {
    const raw = 'This is a **markdown** text with [links](http://example.com) and <span>HTML tags</span>!';
    const cleaned = cleanExcerpt(raw, 50);
    expect(cleaned).not.toContain('**');
    expect(cleaned).not.toContain('<span>');
    expect(cleaned).toContain('This is a markdown text');
  });

  it('extracts structured sections from a guide page with blocks', () => {
    const samplePage = {
      id: 'guide_heirloom_test',
      slug: 'heirloom-gear-guide',
      title: 'Heirloom Gear Guide',
      category: 'Where Winds Meet Guide',
      summary: 'Complete guide to heirloom gear in Where Winds Meet',
      content_blocks: JSON.stringify([
        {
          id: 'blk_intro',
          type: 'text',
          data: { content: 'Intro text about gearing...' }
        },
        {
          id: 'blk_what_is',
          type: 'heading',
          data: { text: 'What Is Heirloom Gear?', level: 2 }
        },
        {
          id: 'blk_what_is_text',
          type: 'text',
          data: { content: 'Heirloom is the term established by the endgame community for equipment whose initial base roll represents the mathematical ceiling...' }
        },
        {
          id: 'blk_build_tabs',
          type: 'tabs',
          data: {
            tabs: [
              {
                label: 'Bamboocut & Silkbind',
                blocks: [
                  { id: 'blk_bc_1', type: 'text', data: { content: 'Bamboocut focuses on Physical Penetration and Crit.' } }
                ]
              }
            ]
          }
        }
      ])
    };

    const sections = extractPageSections(samplePage);
    expect(sections.length).toBeGreaterThanOrEqual(3);

    const headingSec = sections.find(s => s.sectionTitle === 'What Is Heirloom Gear?');
    expect(headingSec).toBeDefined();
    expect(headingSec.sectionId).toBe('what-is-heirloom-gear');
    expect(headingSec.blockId).toBe('blk_what_is_text');

    const tabSec = sections.find(s => s.tabLabel === 'Bamboocut & Silkbind');
    expect(tabSec).toBeDefined();
    expect(tabSec.sectionTitle).toContain('Bamboocut & Silkbind');
  });

  it('formats recommendation cards into interactive HTML buttons', () => {
    const rcmds = [
      {
        pageSlug: 'heirloom-gear-guide',
        pageTitle: 'Heirloom Gear Guide',
        category: 'Where Winds Meet',
        sectionTitle: 'What Is Heirloom Gear?',
        sectionId: 'what-is-heirloom-gear',
        blockId: 'blk_what_is',
        snippet: 'Heirloom represents the mathematical ceiling for your build.'
      }
    ];

    const html = formatRecommendationCards(rcmds);
    expect(html).toContain('ms-chat-rcmd-card');
    expect(html).toContain('data-page-slug="heirloom-gear-guide"');
    expect(html).toContain('data-section="what-is-heirloom-gear"');
    expect(html).toContain('What Is Heirloom Gear?');
    expect(html).toContain('Read & Highlight Section');
  });

  it('returns core fallback recommendations for game queries when DB is empty', async () => {
    const rcmds = await findWikiRecommendations('how does 20% affinity work in Where Winds Meet', { limit: 2, verifyWithAI: false });
    expect(rcmds.length).toBeGreaterThan(0);
    expect(rcmds[0].sectionTitle).toBeDefined();
    expect(rcmds[0].snippet).toBeDefined();
  });

  it('caps recommendations at most 5 even if higher limit is requested', async () => {
    const rcmds = await findWikiRecommendations('sword martial art weapons and stats', { limit: 10, verifyWithAI: false });
    expect(rcmds.length).toBeLessThanOrEqual(5);
  });

  it('handles verifyRecommendationsWithAI graceful fallback for empty candidates', async () => {
    const { verifyRecommendationsWithAI } = await import('./wikiRecommender.js');
    const result = await verifyRecommendationsWithAI('any query', []);
    expect(result).toEqual([]);
  });

  it('formats various content block types into clean markdown via formatBlockToMarkdown', async () => {
    const { formatBlockToMarkdown } = await import('./wikiRecommender.js');


    const tableBlock = {
      type: 'table',
      data: {
        title: 'Stat Priorities',
        headers: ['Stat', 'Cap', 'Role'],
        rows: [
          ['Precision', '100%', 'Hit Accuracy'],
          ['Affinity', '40%', 'Crit Procs']
        ]
      }
    };
    const tableMd = formatBlockToMarkdown(tableBlock);
    expect(tableMd).toContain('| Precision | 100% | Hit Accuracy |');
    expect(tableMd).toContain('| :--- | :--- | :--- |');


    const prosConsBlock = {
      type: 'pros-cons',
      data: {
        pros: ['High burst damage', 'Fluid mobility'],
        cons: ['High affinity requirement']
      }
    };
    const prosConsMd = formatBlockToMarkdown(prosConsBlock);
    expect(prosConsMd).toContain('| Key Strengths (Pros) | Performance Risks (Cons) |');
    expect(prosConsMd).toContain('High burst damage');


    const calloutBlock = {
      type: 'callout',
      data: { title: 'Heirloom Rule', content: 'Always lock god rolls.' }
    };
    const calloutMd = formatBlockToMarkdown(calloutBlock);
    expect(calloutMd).toContain('> [!NOTE]');
    expect(calloutMd).toContain('Always lock god rolls.');
  });

  it('dynamically assembles a Wiki guide from newly introduced page blocks without hardcoded text', async () => {
    const { buildWikiGuideSynthesis } = await import('./wikiRecommender.js');
    const dynamicRcmds = [
      {
        pageId: 'guide_new_dragon_dungeon',
        pageSlug: 'dragon-dungeon-guide',
        pageTitle: 'Dragon Dungeon Guide (Patch 1.4)',
        category: 'Raid Guides',
        sectionTitle: 'Boss Phase 2 Mechanics & Loot',
        sectionId: 'boss-phase-2',
        blockId: 'blk_boss_table',
        rawBlock: {
          type: 'table',
          data: {
            title: 'Phase 2 Attack Patterns',
            headers: ['Attack', 'Damage Type', 'Counter'],
            rows: [
              ['Tail Sweep', 'Physical', 'Jump / Parry'],
              ['Flame Breath', 'Elemental Fire', 'Dodge Behind']
            ]
          }
        },
        score: 95
      }
    ];

    const guide = buildWikiGuideSynthesis('how to beat dragon dungeon in patch 1.4', dynamicRcmds);

    expect(guide).toContain('Dragon Dungeon Guide (Patch 1.4)');
    expect(guide).toContain('Boss Phase 2 Mechanics & Loot');
    expect(guide).toContain('| Tail Sweep | Physical | Jump / Parry |');
    expect(guide).toContain('ms-chat-rcmd-card');
  });

  it('assembles a structured breakdown from database records for gameplay queries', async () => {
    const { buildWikiGuideSynthesis, findWikiRecommendations } = await import('./wikiRecommender.js');
    const rcmds = await findWikiRecommendations('nameless sword', { limit: 3, verifyWithAI: false });
    const guide = buildWikiGuideSynthesis('nameless sword', rcmds);

    expect(guide).toContain('Nameless Sword');
    expect(guide).toContain('ms-chat-rcmd-card');
  });
});

describe('extractQueryTokens CJK', () => {
  it('keeps Chinese text and adds bigrams so names inside questions match', async () => {
    const { extractQueryTokens } = await import('./wikiRecommender.js');
    const tokens = extractQueryTokens('无名剑法怎么玩');
    expect(tokens).toContain('无名剑法怎么玩');
    expect(tokens).toContain('无名');
    expect(tokens).toContain('剑法');
    expect(extractQueryTokens('剑')).toEqual(['剑']);
  });
});

describe('wikiRecommender audit fixes (SB-L5/SB-L6)', () => {
  it('pickLastJsonArray ignores bracketed numbers in earlier reasoning', async () => {
    const { pickLastJsonArray } = await import('./wikiRecommender.js');
    expect(pickLastJsonArray('candidate [0] looks partial. Final: [1, 0]')).toEqual([1, 0]);
    expect(pickLastJsonArray('no array here')).toBeNull();
  });

  it('stripReasoningTail keeps legitimate answer text starting with Check constraints', async () => {
    const { stripReasoningTail } = await import('./wikiRecommender.js');
    expect(stripReasoningTail('Check constraints before tuning your gear. Crit cap is 80%.'))
      .toContain('Check constraints');
    expect(stripReasoningTail('Real answer first.\n\nCheck constraints: no invented numbers.'))
      .toBe('Real answer first.');
  });

  it('escapeHtmlAttr escapes < and > in card attributes', async () => {
    const { formatRecommendationCards } = await import('./wikiRecommender.js');
    const html = formatRecommendationCards([{
      pageSlug: 'a"><script>alert(1)</script>', pageTitle: 'T', category: 'C',
      sectionTitle: '<b>S</b>', sectionId: 'x<y>', blockId: 'b', snippet: 'snip'
    }]);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('data-section-id="x<y>"');
    expect(html).toContain('&lt;script&gt;');
  });

  it('buildWikiGuideSynthesis escapes the echoed query', async () => {
    const { buildWikiGuideSynthesis } = await import('./wikiRecommender.js');
    const guide = buildWikiGuideSynthesis('<img src=x onerror=alert(1)>', [{
      pageId: 'p', pageSlug: 's', pageTitle: 'T', category: 'C', sectionTitle: 'Sec',
      sectionId: 'sec', blockId: 'b', snippet: 'hello world snippet', score: 90
    }]);
    expect(guide).not.toContain('<img');
    expect(guide).toContain('&lt;img');
  });
});
