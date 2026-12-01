import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  RENDER_ACCOUNTS,
  OTHER_NODES,
  fetchClusterTelemetry,
  renderClusterTelemetryPayload
} from './clusterStatusTelemetry.js';

describe('clusterStatusTelemetry — Live Render & Node Status', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    process.env.INSTANCE_PRIORITY = '1';
    process.env.INSTANCE_ID = 'moonstomper';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.INSTANCE_PRIORITY;
    delete process.env.INSTANCE_ID;
  });

  it('defines 6 Render accounts and the local fallback node', () => {
    expect(RENDER_ACCOUNTS).toHaveLength(6);
    expect(OTHER_NODES).toHaveLength(1);
    expect(OTHER_NODES[0].id).toBe('local');
    expect(RENDER_ACCOUNTS[0].priority).toBe(1);
    expect(RENDER_ACCOUNTS[1].priority).toBe(2);
    expect(RENDER_ACCOUNTS[5].priority).toBe(6);
  });

  it('gathers telemetry across all nodes without error', async () => {
    global.fetch = vi.fn().mockImplementation(async (url) => {
      if (url.includes('/health')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'ok',
            uptime: 3600,
            databases: { memory: true },
            discord: true,
            bandwidth: {
              egressMb: 120,
              remainingMb: 5000,
              percentageUsed: 2.3,
              isDepleting: false
            }
          })
        };
      }
      if (url.includes('/services/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'srv-test',
            name: 'MoonStomperTest',
            suspended: 'not_suspended'
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });

    const data = await fetchClusterTelemetry();
    expect(data).toBeDefined();
    expect(data.nodes).toHaveLength(7);
    expect(data.primaryUrl).toBeDefined();

    const payload = await renderClusterTelemetryPayload();
    expect(payload.embeds).toHaveLength(1);
    expect(payload.components).toHaveLength(2);
    expect(payload.embeds[0].data.title).toContain('MoonStomper Live Cluster & Render Telemetry');
  });
});
