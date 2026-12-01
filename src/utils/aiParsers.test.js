import { describe, it, expect, vi } from 'vitest';

// The parsers are pure; the mocks keep this file from pulling in the sqlite
// layer through modelRouter's static imports.
vi.mock('../database/memoryDb.js', () => ({
  getActiveKeys: () => [],
  getModelPerformanceScores: () => [],
  incrementKeyUsage: () => {},
  incrementKeyTokens: () => {},
  incrementRequestsServed: () => {},
  disableKeyAutomatically: () => {},
  incrementDailyModelUsage: () => {},
  getDailyModelUsage: () => ({}),
}));
vi.mock('../database/db.js', () => ({ getGuildConfig: () => null }));

const { parseJudgeVerdict } = await import('./messageClassifier.js');
const { parseJudgePick, isCleanCritique, extractCritique } = await import('./criticPasses.js');

// These mirror the offline fixtures in eval/ai, which were the only coverage
// the four PRJ-27 parsers had. vitest runs them as part of `npm test`, so a
// regression can no longer pass CI while only eval/ai catches it.
describe('parseJudgeVerdict (PRJ-27)', () => {
  it('accepts a plain or decorated yes', () => {
    for (const yes of ['REPLY', 'REPLY.', 'reply', 'Yes - REPLY', 'Reply: yes']) {
      expect(parseJudgeVerdict(yes)).toBe('REPLY');
    }
  });

  it('fails closed on denials containing the word reply', () => {
    for (const no of ['Not reply', 'I should not reply to this.', 'This is not addressed to the bot, do not reply.']) {
      expect(parseJudgeVerdict(no)).toBe('IGNORE');
    }
  });

  it('fails closed on everything else, including an empty completion', () => {
    for (const no of ['No.', 'IGNORE.', '', '   ']) {
      expect(parseJudgeVerdict(no)).toBe('IGNORE');
    }
  });
});

describe('parseJudgePick (PRJ-27)', () => {
  it('trusts the tag first, whatever the prose says', () => {
    expect(parseJudgePick('<pick>B</pick>\n<critique>\n- price is wrong\n</critique>')).toBe('B');
    expect(parseJudgePick('<pick> A </pick>')).toBe('A');
    expect(parseJudgePick('<pick>b</pick>')).toBe('B');
  });

  it('reads the SUBJECT of a symmetric comparison in both directions', () => {
    expect(parseJudgePick('B is better than A')).toBe('B');
    expect(parseJudgePick('A is better than B')).toBe('A');
    expect(parseJudgePick('B is preferred over A')).toBe('B');
    expect(parseJudgePick('I think A is better than B here.')).toBe('A');
    expect(parseJudgePick('Candidate B is better than A.')).toBe('B');
  });

  it('falls back to a cue phrase, then a lone letter, then A', () => {
    expect(parseJudgePick('I choose B because A was verbose.')).toBe('B');
    expect(parseJudgePick('B')).toBe('B');
    expect(parseJudgePick('')).toBe('A');
    expect(parseJudgePick('no clear winner here')).toBe('A');
  });
});

describe('isCleanCritique (PRJ-27)', () => {
  it('accepts the ways a model says a draft is fine', () => {
    for (const clean of ['OK', '  ok  ', 'ok.', 'Okay', 'No issues found.', '<critique>OK</critique>', '', 'OK\n\n', 'Looks good.']) {
      expect(isCleanCritique(clean)).toBe(true);
    }
  });

  it('rejects anything carrying a real issue', () => {
    for (const dirty of ['OK\n- the price is wrong', '- factual error: the boss spawns at 21:00', 'Not good']) {
      expect(isCleanCritique(dirty)).toBe(false);
    }
  });
});

describe('extractCritique (PRJ-27)', () => {
  it('keeps the text of a tagged critique', () => {
    expect(extractCritique('<pick>B</pick>\n<critique>\n- price is wrong\n</critique>'))
      .toEqual({ text: '- price is wrong', missing: false });
    expect(extractCritique('<critique>OK</critique>')).toEqual({ text: 'OK', missing: false });
  });

  it('salvages a labelled critique', () => {
    expect(extractCritique('critique: fix the tone')).toEqual({ text: 'fix the tone', missing: false });
  });

  it('reports a missing block instead of silently approving', () => {
    expect(extractCritique('<pick>B</pick>')).toEqual({ text: 'OK', missing: true });
    expect(extractCritique('Candidate B is better than A.')).toEqual({ text: 'OK', missing: true });
    expect(extractCritique('')).toEqual({ text: 'OK', missing: true });
  });
});
