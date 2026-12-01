import { describe, it, expect } from 'vitest';
import { estimateTokens } from './modelRouter.js';



function within(actual, expected, tolerance) {
  const low = expected * (1 - tolerance);
  const high = expected * (1 + tolerance);
  return actual >= low && actual <= high;
}

describe('estimateTokens per-script weighting (PRJ-42 #2)', () => {
  it('keeps ASCII prose close to 4 characters per token', () => {
    const prose = 'The quick brown fox jumps over the lazy dog.';
    const estimate = estimateTokens(prose);
    expect(within(estimate, 11, 0.25)).toBe(true);
  });

  it('counts CJK near one token per code point instead of one per four', () => {
    const cjk = '你好世界，今天天气很好。';
    const estimate = estimateTokens(cjk);
    const oldEstimate = Math.ceil(cjk.length / 4);
    expect(within(estimate, 12, 0.2)).toBe(true);
    expect(estimate).toBeGreaterThanOrEqual(oldEstimate * 3);
  });

  it('counts emoji per code point, ignoring variation selectors and ZWJ', () => {
    const emoji = '😀🚀🔥';
    expect(within(estimateTokens(emoji), 3, 0.5)).toBe(true);

    expect(estimateTokens('❤️')).toBe(estimateTokens('❤'));
  });

  it('lands within tolerance for mixed code-dense text', () => {
    const code = 'function add(a,b){return a+b;}';
    const estimate = estimateTokens(code);
    expect(estimate).toBeGreaterThan(Math.ceil(code.length / 4));
    expect(within(estimate, 12, 0.4)).toBe(true);
  });

  it('is pure and monotonic: appending text never lowers the estimate', () => {
    const base = 'hello 世界 😀 function(){}';
    const first = estimateTokens(base);
    expect(estimateTokens(base)).toBe(first);
    expect(estimateTokens(base + '更多')).toBeGreaterThanOrEqual(first);
    expect(estimateTokens(base + 'x')).toBeGreaterThanOrEqual(first);
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens(null)).toBe(0);
  });

  it('keeps the ASCII budget arithmetic unchanged for existing callers', () => {

    expect(estimateTokens('a'.repeat(400))).toBe(100);
  });
});
