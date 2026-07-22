import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startHealthServer, stopHealthServer } from './health.js';

describe('health server', () => {
  afterEach(() => {
    stopHealthServer();
  });

  it('should start and return server instance', () => {
    const server = startHealthServer(0); // port 0 = random
    expect(server).toBeDefined();
    expect(server.listening).toBe(true);
  });

  it('should be idempotent on repeated start', () => {
    const server1 = startHealthServer(0);
    const server2 = startHealthServer(0);
    expect(server1).toBe(server2); // same instance
  });

  it('should stop cleanly', () => {
    startHealthServer(0);
    expect(() => stopHealthServer()).not.toThrow();
  });
});
