import { describe, it, expect, beforeEach } from 'vitest';
import { checkRateLimit, resetRateLimiter } from './rateLimiter.js';

describe('rateLimiter', () => {
  const userId = '123456789012345678';

  beforeEach(() => {
    resetRateLimiter();
  });

  it('should allow first request (returns null)', () => {
    expect(checkRateLimit(userId)).toBeNull();
  });

  it('should allow up to 5 requests per second', () => {
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(userId)).toBeNull();
    }
  });

  it('should block the 6th request within the window (returns string)', () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit(userId);
    }
    const result = checkRateLimit(userId);
    expect(result).toBeTypeOf('string');
    expect(result).toContain('⏳');
  });

  it('should reset after window expires', async () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit(userId);
    }
    await new Promise(r => setTimeout(r, 1100));
    expect(checkRateLimit(userId)).toBeNull();
  });

  it('should handle multiple users independently', () => {
    const userA = 'user_a';
    const userB = 'user_b';
    
    for (let i = 0; i < 5; i++) {
      checkRateLimit(userA);
    }
    // userB should still have full quota
    expect(checkRateLimit(userB)).toBeNull();
    // userA should be blocked
    expect(checkRateLimit(userA)).toBeTypeOf('string');
  });
});
