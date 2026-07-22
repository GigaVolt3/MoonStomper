import { describe, it, expect, beforeEach } from 'vitest';
import { FatalDbError, RetryableError } from './errors.js';

describe('FatalDbError', () => {
  it('should create error with default values', () => {
    const err = new FatalDbError('test error');
    expect(err.message).toBe('test error');
    expect(err.name).toBe('FatalDbError');
    expect(err.code).toBe('FATAL_DB');
    expect(err.detail).toBe('');
  });

  it('should accept custom code and detail', () => {
    const err = new FatalDbError('corruption', { code: 'FATAL_MEMORY_DB', detail: 'exitCode=1' });
    expect(err.code).toBe('FATAL_MEMORY_DB');
    expect(err.detail).toBe('exitCode=1');
  });
});

describe('RetryableError', () => {
  it('should create error with default retry time', () => {
    const err = new RetryableError('transient');
    expect(err.name).toBe('RetryableError');
    expect(err.retryAfterMs).toBe(5000);
  });

  it('should accept custom retry time', () => {
    const err = new RetryableError('timeout', { retryAfterMs: 1000, detail: 'connection reset' });
    expect(err.retryAfterMs).toBe(1000);
    expect(err.detail).toBe('connection reset');
  });
});
