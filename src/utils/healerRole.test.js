import { describe, expect, it } from 'vitest';
import { isHealerRoleName, effectiveHealerFlag } from './healerRole.js';

describe('isHealerRoleName', () => {
  it('matches healer role names regardless of case or extra words', () => {
    expect(isHealerRoleName('Healer')).toBe(true);
    expect(isHealerRoleName('healers')).toBe(true);
    expect(isHealerRoleName('Support Healer')).toBe(true);
    expect(isHealerRoleName('Healing')).toBe(true);
  });

  it('does not match non-healer roles or empty values', () => {
    expect(isHealerRoleName('DPS')).toBe(false);
    expect(isHealerRoleName('Tank')).toBe(false);
    expect(isHealerRoleName('Ranged DPS')).toBe(false);
    expect(isHealerRoleName('')).toBe(false);
    expect(isHealerRoleName(null)).toBe(false);
    expect(isHealerRoleName(undefined)).toBe(false);
  });
});

describe('effectiveHealerFlag', () => {
  it('derives healer from an unconfirmed healer role', () => {
    expect(effectiveHealerFlag({ is_healer: 0, role_confirmed: 0, role_selected: 'Healer' })).toBe(1);
  });

  it('keeps explicit non-healer for non-healer roles', () => {
    expect(effectiveHealerFlag({ is_healer: 0, role_confirmed: 0, role_selected: 'DPS' })).toBe(0);
    expect(effectiveHealerFlag({ is_healer: 0, role_confirmed: 0, role_selected: 'Tank' })).toBe(0);
  });

  it('respects host-confirmed role overrides', () => {
    expect(effectiveHealerFlag({ is_healer: 0, role_confirmed: 1, role_selected: 'Healer' })).toBe(0);
    expect(effectiveHealerFlag({ is_healer: 1, role_confirmed: 1, role_selected: 'DPS' })).toBe(1);
  });
});
