import { describe, it, expect } from 'vitest';
import { performWebSearch, formatWebSearchResults } from './webSearchService.js';

describe('webSearchService', () => {
  it('formats web search results into clean markdown blocks', () => {
    const mockResults = [
      {
        title: 'Where Winds Meet Official Combat Guide',
        link: 'https://wherewindsmeet.game/guide',
        snippet: 'Affinity caps at 40% for standard martial arts.'
      }
    ];

    const formatted = formatWebSearchResults(mockResults);
    expect(formatted).toContain('<live_web_knowledge>');
    expect(formatted).toContain('Where Winds Meet Official Combat Guide');
    expect(formatted).toContain('https://wherewindsmeet.game/guide');
    expect(formatted).toContain('Affinity caps at 40%');
  });

  it('handles empty results safely', () => {
    expect(formatWebSearchResults([])).toBe('');
    expect(formatWebSearchResults(null)).toBe('');
  });
});
