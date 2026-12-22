import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ENV = {
  RENDER_SERVICE_ID: 'srv-1',
  RENDER_API_KEY: 'key-secret-1',
  RENDER_SERVICE_ID_2: 'srv-2',
  RENDER_API_KEY_2: 'key-secret-2',
  RENDER_SERVICE_ID_3: 'srv-3',
  RENDER_API_KEY_3: 'key-secret-3',
  RENDER_SERVICE_ID_4: 'srv-4',
  RENDER_API_KEY_4: 'key-secret-4',
  RENDER_SERVICE_ID_5: 'srv-5',
  RENDER_API_KEY_5: 'key-secret-5',
  RENDER_SERVICE_ID_6: 'srv-6',
  RENDER_API_KEY_6: 'key-secret-6',
};

describe('R-05 telemetry redaction and lifecycle node sanitisation', () => {
  const saved = {};
  let originalFetch;

  beforeEach(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    process.env.INSTANCE_PRIORITY = '1';
    process.env.INSTANCE_ID = 'moonstomper';
    process.env.CLUSTER_SYNC_SECRET = 'peer-secret';
    delete process.env.JWT_SECRET;
    originalFetch = global.fetch;
    vi.resetModules();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    delete process.env.INSTANCE_PRIORITY;
    delete process.env.INSTANCE_ID;
    delete process.env.CLUSTER_SYNC_SECRET;
    vi.resetModules();
  });

  it('never serialises apiKey or serviceId from cluster telemetry nodes', async () => {
    const calls = [];
    global.fetch = vi.fn(async (url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, headers: init.headers || {} });
      if (u.includes('/health')) {
        return { ok: true, status: 200, json: async () => ({ status: 'ok', uptime: 10, bandwidth: { isDepleting: false } }) };
      }
      return { ok: true, status: 200, json: async () => ({ suspended: 'not_suspended' }) };
    });
    const telemetry = await import('./clusterStatusTelemetry.js');
    const data = await telemetry.fetchClusterTelemetry();
    for (const node of data.nodes) {
      expect(node.apiKey).toBeUndefined();
      expect(node.serviceId).toBeUndefined();
    }
    const healthCalls = calls.filter(c => c.url.includes('/health'));
    expect(healthCalls.length).toBeGreaterThan(0);
    for (const c of healthCalls) expect(c.headers['x-cluster-secret']).toBe('peer-secret');
    const json = JSON.stringify(data);
    expect(json).not.toContain('key-secret-2');
    expect(json).not.toContain('srv-2');
    expect(data.nodes.length).toBe(7);
  });

  it('wakeNextStagingNode returns only public node fields', async () => {
    const lifecycle = await import('./renderLifecycleManager.js');
    const renderApi = await import('./renderApi.js');
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });
    const res = await lifecycle.wakeNextStagingNode(1);
    expect(res.awakened).toBe(true);
    expect(res.node).toEqual(expect.objectContaining({ id: 'moonstomper2', priority: 2 }));
    expect(res.node.apiKey).toBeUndefined();
    expect(res.node.serviceId).toBeUndefined();
    resumeSpy.mockRestore();
  });
});

describe('SYNC-14/SYNC-31 peer probes authenticate with the cluster secret', () => {
  const saved = {};
  let originalFetch;

  beforeEach(() => {
    for (const k of ['INSTANCES', 'INSTANCE_PRIORITY', 'CLUSTER_SYNC_SECRET', 'JWT_SECRET']) {
      saved[k] = process.env[k];
    }
    process.env.INSTANCES = 'n1:1:https://n1.example.com|n2:2:https://n2.example.com';
    process.env.INSTANCE_PRIORITY = '1';
    process.env.INSTANCE_ID = 'n1';
    process.env.CLUSTER_SYNC_SECRET = 'peer-secret';
    originalFetch = global.fetch;
    vi.resetModules();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.resetModules();
  });

  it('sends x-cluster-secret and records peer depleting=true', async () => {
    const calls = [];
    global.fetch = vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), headers: init.headers || {} });
      return { ok: true, status: 200, json: async () => ({ status: 'ok', bandwidth: { isDepleting: true }, isDepleting: true }) };
    });
    const reg = await import('./instanceRegistry.js');
    reg.resetClusterCache();
    reg.resetProbeCache();
    const status = await reg.getClusterStatus(true);
    const peerCall = calls.find(c => c.url.includes('n2.example.com'));
    expect(peerCall).toBeDefined();
    expect(peerCall.headers['x-cluster-secret']).toBe('peer-secret');
    expect(status.targets.find(t => t.id === 'n2').depleting).toBe(true);
  });
});
