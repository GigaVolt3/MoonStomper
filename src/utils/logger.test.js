import { describe, it, expect, beforeEach } from 'vitest';
import { logger } from './logger.js';

describe('logger', () => {
  it('should have log, info, warn, error methods', () => {
    expect(typeof logger.log).toBe('function');
    expect(typeof logger.info).toBe('function');
    expect(typeof logger.warn).toBe('function');
    expect(typeof logger.error).toBe('function');
  });

  it('should not throw when called', () => {
    expect(() => logger.log('test')).not.toThrow();
    expect(() => logger.info('test')).not.toThrow();
    expect(() => logger.warn('test')).not.toThrow();
    expect(() => logger.error('test')).not.toThrow();
  });

  it('should accept meta object', () => {
    expect(() => logger.info('test', { key: 'value' })).not.toThrow();
  });
});
