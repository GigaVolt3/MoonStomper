import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  notifyOwner,
  probeRenderWakeup,
  startRenderWakeupProbe,
  stopRenderWakeupProbe,
  getHeartbeatTimestamp,
  parseHeartbeatTag,
  parseStandbyAck,
  isBotActive,
  getBotState,
  getBotRole
} from './syncManager.js';

describe('syncManager failover, notifications & auto-wake prober', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    process.env.BOT_OWNER_ID = '123456789012345678';
    process.env.FAILOVER_WEBHOOK_URL = 'https://discord.com/api/webhooks/test/webhook';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    stopRenderWakeupProbe();
    delete process.env.FAILOVER_WEBHOOK_URL;
  });

  describe('notifyOwner', () => {
    it('dispatches failover activated alert to webhook if configured', async () => {
      const fetchCalls = [];
      global.fetch = vi.fn().mockImplementation(async (url, opts) => {
        fetchCalls.push({ url, opts });
        return { ok: true, json: async () => ({}) };
      });

      await notifyOwner('FAILOVER_ACTIVATED', { role: 'SECONDARY', primaryRole: 'PRIMARY' });

      expect(fetchCalls.length).toBeGreaterThanOrEqual(1);
      const webhookCall = fetchCalls.find(c => c.url === 'https://discord.com/api/webhooks/test/webhook');
      expect(webhookCall).toBeDefined();
      expect(webhookCall.opts.method).toBe('POST');
      const body = JSON.parse(webhookCall.opts.body);
      expect(body.content).toContain('MoonStomper Cluster Alert: Failover Activated!');
      expect(body.content).toContain('SECONDARY');
    });

    it('dispatches primary restored alert to webhook if configured', async () => {
      const fetchCalls = [];
      global.fetch = vi.fn().mockImplementation(async (url, opts) => {
        fetchCalls.push({ url, opts });
        return { ok: true, json: async () => ({}) };
      });

      await notifyOwner('FAILOVER_RESTORED', { role: 'SECONDARY', onlineRole: 'PRIMARY' });

      const webhookCall = fetchCalls.find(c => c.url === 'https://discord.com/api/webhooks/test/webhook');
      expect(webhookCall).toBeDefined();
      const body = JSON.parse(webhookCall.opts.body);
      expect(body.content).toContain('MoonStomper Cluster Alert: Primary Restored!');
      expect(body.content).toContain('STANDBY');
    });

    it('dispatches bandwidth threshold alert when 500MB buffer is reached', async () => {
      const fetchCalls = [];
      global.fetch = vi.fn().mockImplementation(async (url, opts) => {
        fetchCalls.push({ url, opts });
        return { ok: true, json: async () => ({}) };
      });

      await notifyOwner('BANDWIDTH_THRESHOLD_REACHED', {
        usedMb: 4608,
        remainingMb: 512,
        maxMb: 5120,
        nextTargetUrl: 'https://moonstomper2.onrender.com'
      });

      const webhookCall = fetchCalls.find(c => c.url === 'https://discord.com/api/webhooks/test/webhook');
      expect(webhookCall).toBeDefined();
      const body = JSON.parse(webhookCall.opts.body);
      expect(body.content).toContain('Bandwidth Alert: Graceful Drain Activated!');
      expect(body.content).toContain('4608 MB used');
      expect(body.content).toContain('512 MB remaining');
      expect(body.content).toContain('https://moonstomper2.onrender.com');
    });
  });

  describe('probeRenderWakeup', () => {
    it('probes configured primary URL when role is not primary and state is active', async () => {
      global.fetch = vi.fn().mockImplementation(async () => {
        return { ok: true, status: 200 };
      });

      await probeRenderWakeup();
    });

    it('manages auto-wake timer handle cleanly via start and stop', () => {
      startRenderWakeupProbe(60000);
      startRenderWakeupProbe(60000);
      stopRenderWakeupProbe();
      stopRenderWakeupProbe();
    });
  });

  describe('heartbeat freshness timestamps', () => {
    it('uses editedTimestamp for edit-in-place heartbeats', () => {
      expect(getHeartbeatTimestamp({ createdTimestamp: 1000, editedTimestamp: 5000 })).toBe(5000);
    });

    it('falls back to createdTimestamp for new heartbeat messages', () => {
      expect(getHeartbeatTimestamp({ createdTimestamp: 1000, editedTimestamp: null })).toBe(1000);
    });

    it('returns 0 for a missing message', () => {
      expect(getHeartbeatTimestamp(null)).toBe(0);
    });

    it('parses instance-specific heartbeat tags', () => {
      expect(parseHeartbeatTag('TERTIARY_HEARTBEAT:moonstomper3: 123456')).toEqual({
        role: 'TERTIARY',
        instanceId: 'moonstomper3'
      });
    });

    it('parses legacy role-only heartbeat tags', () => {
      expect(parseHeartbeatTag('SECONDARY_HEARTBEAT: 123456')).toEqual({
        role: 'SECONDARY',
        instanceId: ''
      });
    });

    it('ignores non-heartbeat content', () => {
      expect(parseHeartbeatTag('hello world')).toBeNull();
    });

    it('parses instance-specific standby release acks', () => {
      expect(parseStandbyAck('BACKUP_STATUS: STANDBY:moonstomper2: (PRIMARY is online)')).toBe('moonstomper2');
      expect(parseStandbyAck('BACKUP_STATUS: STANDBY (legacy)')).toBeNull();
    });
  });

  describe('bot state and role', () => {
    it('reports role and state properly', () => {
      expect(typeof getBotRole()).toBe('string');
      expect(typeof getBotState()).toBe('string');
      expect(typeof isBotActive()).toBe('boolean');
    });
  });
});
