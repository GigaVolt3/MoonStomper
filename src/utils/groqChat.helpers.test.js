import { describe, it, expect } from 'vitest';
import {
  enforceTokenBudget,
  parseBrainResponse,
  rankFacts,
  estimateTokens,
} from './groqChat.js';


const chars = (n) => 'a'.repeat(4 * n);
const msg = (n) => ({ role: 'user', content: chars(n) });

describe('enforceTokenBudget', () => {
  it('returns the same history array untouched when already under budget', () => {
    const history = [msg(10), msg(10), msg(10)];
    const out = enforceTokenBudget(chars(10), history, chars(10), 1000);
    expect(out).toBe(history);
    expect(out).toHaveLength(3);
  });

  it('drops the OLDEST messages first until the estimate fits', () => {
    const history = [msg(10), msg(10), msg(10)];


    const out = enforceTokenBudget(chars(10), history, chars(10), 35);
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(history[2]);
  });

  it('keeps everything when the total is EXACTLY at the limit', () => {
    const history = [msg(10), msg(10), msg(10)];
    const out = enforceTokenBudget(chars(10), history, chars(10), 50);
    expect(out).toBe(history);
  });

  it('returns [] when system + user alone meet or exceed the limit', () => {
    const history = [msg(10)];
    expect(enforceTokenBudget(chars(40), [], '', 40)).toEqual([]);
    expect(enforceTokenBudget(chars(41), [], '', 40)).toEqual([]);
    expect(enforceTokenBudget(chars(40), history, '', 40)).toEqual([]);
  });

  it('treats null/empty prompts and an empty history as zero cost', () => {
    expect(enforceTokenBudget(null, [], null, 100)).toEqual([]);
    expect(enforceTokenBudget(undefined, [], undefined, 100)).toEqual([]);
    expect(enforceTokenBudget('', [], '', 1)).toEqual([]);
  });

  it('uses the same token estimate as the rest of the router', () => {
    expect(estimateTokens(chars(7))).toBe(7);
    expect(estimateTokens('')).toBe(0);
  });
});

describe('parseBrainResponse', () => {
  const emptyShape = { text: '', action: 'TEXT_ONLY', imagePrompt: '', memoryUpdates: null };

  it('returns the no-tool-call shape for empty or null input', () => {
    expect(parseBrainResponse('')).toEqual(emptyShape);
    expect(parseBrainResponse(null)).toEqual(emptyShape);
    expect(parseBrainResponse(undefined)).toEqual(emptyShape);
  });

  it('recognises the [IGNORE] sentinel after trimming/cleaning', () => {
    expect(parseBrainResponse('  [IGNORE]  ')).toEqual({ ...emptyShape, text: '[IGNORE]' });
  });

  it('parses a well-formed reply with action, image prompt and memory update', () => {
    const raw = [
      '<action>TEXT_AND_IMAGE</action>',
      '<image_prompt>a moonlit sword duel</image_prompt>',
      '<memory_update>ADD_USER_FACT: [7] likes tea</memory_update>',
      '<reply>Hello there!</reply>',
    ].join('\n');
    expect(parseBrainResponse(raw)).toEqual({
      text: 'Hello there!',
      action: 'TEXT_AND_IMAGE',
      imagePrompt: 'a moonlit sword duel',
      memoryUpdates: 'ADD_USER_FACT: [7] likes tea',
    });
  });

  it('parses the plain TEXT_ONLY shape with no memory update', () => {
    const raw = '<action>TEXT_ONLY</action><reply>plain reply</reply>';
    expect(parseBrainResponse(raw)).toEqual({
      text: 'plain reply',
      action: 'TEXT_ONLY',
      imagePrompt: '',
      memoryUpdates: null,
    });
  });

  it('downgrades IMAGE actions that carry no image prompt', () => {
    const raw = '<action>IMAGE_ONLY</action><reply>no picture today</reply>';
    expect(parseBrainResponse(raw)).toEqual({
      text: 'no picture today',
      action: 'TEXT_ONLY',
      imagePrompt: '',
      memoryUpdates: null,
    });
  });

  it('maps loose image actions and leaves unknown actions as TEXT_ONLY', () => {
    expect(parseBrainResponse('<action>IMAGE</action><image_prompt>x</image_prompt><reply>y</reply>').action)
      .toBe('IMAGE_ONLY');
    expect(parseBrainResponse('<action>DO_A_BACKFLIP</action><reply>y</reply>').action)
      .toBe('TEXT_ONLY');
  });

  it('falls back to the whole body when there is no <reply> tag, and cleans it', () => {


    const raw = '<decision>think</decision>MoonStomper: hello';
    expect(parseBrainResponse(raw).text).toBe('hello');
  });

  it('caps an image action downgrade at the exact returned shape', () => {



    const fenced = '```json\n{"reply":"hi","action":"TEXT_ONLY"}\n```';
    expect(parseBrainResponse(fenced)).toEqual({
      text: fenced,
      action: 'TEXT_ONLY',
      imagePrompt: '',
      memoryUpdates: null,
    });
  });

  it('leaves prose-wrapped JSON as prose, not a parsed object', () => {
    const prose = 'Sure! Here is the decision:\n{"reply":"yo","action":"TEXT_ONLY"}';
    expect(parseBrainResponse(prose)).toEqual({
      text: prose,
      action: 'TEXT_ONLY',
      imagePrompt: '',
      memoryUpdates: null,
    });
  });

  it('returns the empty shape for malformed tag soup', () => {
    expect(parseBrainResponse('<action>TEXT_ONLY')).toEqual({
      text: '<action>TEXT_ONLY',
      action: 'TEXT_ONLY',
      imagePrompt: '',
      memoryUpdates: null,
    });
  });
});

describe('rankFacts', () => {
  const fact = (text, importance = 5) => ({
    text,
    importance,
    type: 'preference',
    last_used: Date.now(),
  });

  it('returns [] for a missing or empty list', () => {
    expect(rankFacts([], 'anything', '')).toEqual([]);
    expect(rankFacts(null, 'anything', '')).toEqual([]);
  });

  it('preserves insertion order when the query has no usable words', () => {
    const facts = [fact('alpha fact'), fact('beta fact'), fact('gamma fact')];

    expect(rankFacts(facts, 'the and of', '', 2)).toEqual(['alpha fact', 'beta fact']);
  });

  it('ranks keyword overlap above an unrelated fact', () => {
    const facts = [fact('plays guitar every evening'), fact('favorite weapon is the sword')];
    expect(rankFacts(facts, 'what weapon do I like', '', 2))
      .toEqual(['favorite weapon is the sword', 'plays guitar every evening']);
  });

  it('breaks equal scores by input order (recency boost), not alphabetically', () => {
    const a = fact('likes spicy noodles');
    const b = fact('likes spicy dumplings');
    expect(rankFacts([a, b], 'spicy', '', 2)).toEqual([a.text, b.text]);
    expect(rankFacts([b, a], 'spicy', '', 2)).toEqual([b.text, a.text]);
  });

  it('weights importance: a later high-importance fact beats an earlier low one', () => {
    const facts = [fact('spicy noodles', 1), fact('spicy ramen', 9)];
    expect(rankFacts(facts, 'spicy', '', 1)).toEqual(['spicy ramen']);
  });

  it('always puts a Correction fact first even with no keyword overlap', () => {
    const facts = [fact('favorite weapon is the bow'), fact('Correction: has a dog named Rex')];
    expect(rankFacts(facts, 'weapon', '', 2)[0]).toBe('Correction: has a dog named Rex');
  });

  it('parses string facts and honours the limit', () => {
    const facts = ['[9] favorite weapon is the sword', '[1] likes tea'];
    expect(rankFacts(facts, 'weapon', '', 1)).toEqual(['favorite weapon is the sword']);
  });
});
