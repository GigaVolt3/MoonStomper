import { describe, it, expect } from 'vitest';
import { stripProfileLookupTags } from './messageCreate.js';

describe('stripProfileLookupTags (AI-31)', () => {
  it('strips both READ_FILE and READ_PROFILE tags anywhere in the text', () => {
    expect(stripProfileLookupTags('show me [READ_PROFILE: 123] please')).toBe('show me  please');
    expect(stripProfileLookupTags('[READ_FILE: src/x.json] hi')).toBe(' hi');
    expect(stripProfileLookupTags('a [read_profile: 999] b')).toBe('a  b');
    expect(stripProfileLookupTags('nothing to strip')).toBe('nothing to strip');
    expect(stripProfileLookupTags('')).toBe('');
  });
});
