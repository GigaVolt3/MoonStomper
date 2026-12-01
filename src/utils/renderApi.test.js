import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  isRenderApiConfigured,
  getRenderServiceId,
  suspendRenderService,
  resumeRenderService,
  getRenderServiceDetails,
  getRenderServiceHealth
} from './renderApi.js';

describe('renderApi — Suspend / Resume & Health helper', () => {
  const originalEnv = process.env;
  let originalFetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.RENDER_API_KEY = 'rnd_test_key_123';
    process.env.RENDER_MOONSTOMPER_SERVICE_ID = 'srv-test12345';
    originalFetch = global.fetch;
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('detects when RENDER_API_KEY is configured', () => {
    expect(isRenderApiConfigured()).toBe(true);
    delete process.env.RENDER_API_KEY;
    expect(isRenderApiConfigured()).toBe(false);
  });

  it('successfully suspends a Render service via POST /suspend', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      text: async () => ''
    });
    global.fetch = fetchMock;

    const res = await suspendRenderService('srv-test12345', 'rnd_test_key_123');
    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.render.com/v1/services/srv-test12345/suspend',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer rnd_test_key_123'
        })
      })
    );
  });

  it('successfully resumes a Render service via POST /resume', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      text: async () => ''
    });
    global.fetch = fetchMock;

    const res = await resumeRenderService('srv-test12345', 'rnd_test_key_123');
    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.render.com/v1/services/srv-test12345/resume',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer rnd_test_key_123'
        })
      })
    );
  });

  it('throws error when suspend/resume fails with HTTP error', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => 'Unauthorized'
    });
    global.fetch = fetchMock;

    await expect(suspendRenderService('srv-test12345', 'rnd_bad_key'))
      .rejects.toThrow(/Failed to suspend Render service srv-test12345: HTTP 403/);
  });

  it('fetches service details and correctly parses suspended state', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'srv-test12345',
        name: 'MoonStomper2',
        suspended: 'suspended',
        serviceDetails: {
          url: 'https://moonstomper2.onrender.com',
          status: 'suspended'
        }
      })
    });
    global.fetch = fetchMock;

    const details = await getRenderServiceDetails('srv-test12345', 'rnd_key');
    expect(details.id).toBe('srv-test12345');
    expect(details.suspended).toBe(true);
    expect(details.url).toBe('https://moonstomper2.onrender.com');
  });
});
