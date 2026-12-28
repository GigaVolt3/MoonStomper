import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { doneCodesLast, isDoneCode } from './js/code-order.js';
import { latestCodes } from './js/home-state.js';

const code = (name, day, over = {}) => ({ code: name, status: 'active', addedAt: `2026-12-${day}T00:00:00Z`, ...over });
const names = (list) => list.map((c) => c.code);

describe('used codes come last', () => {
  it('keeps the order within open and within used codes', () => {
    const list = [
      code('U1', 20, { usageState: 'used' }), code('A', 19), code('R', 18, { reportReason: 'expired' }), code('B', 17), code('U2', 16, { usageState: 'used' }),
    ];
    expect(names(doneCodesLast(list, isDoneCode))).toEqual(['A', 'B', 'U1', 'R', 'U2']);
    expect(names(list)[0]).toBe('U1');
  });

  it('fills the three places on the home page with open codes first', () => {
    const list = [
      code('U1', 28, { usageState: 'used' }), code('U2', 27, { usageState: 'used' }), code('OLD', 10), code('NEW', 12), code('GONE', 29, { status: 'expired' }),
    ];
    expect(names(latestCodes(list, 3))).toEqual(['NEW', 'OLD', 'U1']);
  });

  it('is what the codes page uses', () => {
    expect(readFileSync(new URL('./modules/codes.js', import.meta.url), 'utf8')).toContain('const filteredActive = doneCodesLast(');
  });
});
