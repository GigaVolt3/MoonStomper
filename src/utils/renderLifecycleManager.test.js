import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.hoisted(() => {
  const fixture = {
    RENDER_SERVICE_ID: 'srv-test-render-1',
    RENDER_API_KEY: 'rk-test-render-1',
    RENDER_SERVICE_ID_2: 'srv-test-render-2',
    RENDER_API_KEY_2: 'rk-test-render-2',
    RENDER_SERVICE_ID_3: 'srv-test-render-3',
    RENDER_API_KEY_3: 'rk-test-render-3',
    RENDER_SERVICE_ID_4: 'srv-test-render-4',
    RENDER_API_KEY_4: 'rk-test-render-4',
    RENDER_SERVICE_ID_5: 'srv-test-render-5',
    RENDER_API_KEY_5: 'rk-test-render-5',
    RENDER_SERVICE_ID_6: 'srv-test-render-6',
    RENDER_API_KEY_6: 'rk-test-render-6'
  };
  for (const [key, value] of Object.entries(fixture)) process.env[key] = value;
});

import {
  wakeNextStagingNode,
  handleMonthRolloverClusterReset,
  reconcileClusterSuspensions,
  getRenderAccount
} from './renderLifecycleManager.js';
import * as renderApi from './renderApi.js';

describe('renderLifecycleManager — Staging wake & Month rollover reset', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('correctly maps Render accounts by ID and Priority', () => {
    const r1 = getRenderAccount(1);
    expect(r1).toBeDefined();
    expect(r1.id).toBe('moonstomper');
    expect(r1.priority).toBe(1);
    expect(r1.serviceId).toBe('srv-test-render-1');

    const r2 = getRenderAccount('moonstomper2');
    expect(r2).toBeDefined();
    expect(r2.priority).toBe(2);
    expect(r2.serviceId).toBe('srv-test-render-2');
  });

  it('wakeNextStagingNode unsuspends the next Render node when current reaches 95%', async () => {
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });


    const result = await wakeNextStagingNode(1);
    expect(result.awakened).toBe(true);
    expect(result.node.id).toBe('moonstomper2');
    expect(resumeSpy).toHaveBeenCalledWith('srv-test-render-2', 'rk-test-render-2');
  });

  it('handleMonthRolloverClusterReset resumes Render 1 and suspends Render 2-6', async () => {
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });
    const suspendSpy = vi.spyOn(renderApi, 'suspendRenderService').mockResolvedValue({ success: true });

    const res = await handleMonthRolloverClusterReset();
    expect(res.success).toBe(true);


    expect(resumeSpy).toHaveBeenCalledWith(
      expect.stringMatching(/srv-test-render-1/),
      expect.any(String)
    );


    expect(suspendSpy).toHaveBeenCalledTimes(5);
  });

  it('reconcileClusterSuspensions ensures active node is resumed and other standby nodes are suspended', async () => {
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });
    const suspendSpy = vi.spyOn(renderApi, 'suspendRenderService').mockResolvedValue({ success: true });


    const actions = await reconcileClusterSuspensions(2, 3);
    expect(actions.length).toBe(6);


    expect(resumeSpy).toHaveBeenCalledWith('srv-test-render-2', 'rk-test-render-2');
    expect(resumeSpy).toHaveBeenCalledWith('srv-test-render-3', 'rk-test-render-3');


    expect(suspendSpy).toHaveBeenCalledTimes(4);
  });
});

describe('renderLifecycleManager — fail closed without committed credentials', () => {
  const savedEnv = {};

  beforeEach(() => {
    vi.restoreAllMocks();
    for (const key of [
      'RENDER_SERVICE_ID', 'RENDER_MOONSTOMPER_SERVICE_ID', 'RENDER_SERVICE_ID_1',
      'RENDER_API_KEY', 'RENDER_API_KEY_1',
      ...[2, 3, 4, 5, 6].flatMap(n => [`RENDER_SERVICE_ID_${n}`, `RENDER_API_KEY_${n}`])
    ]) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    vi.resetModules();
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('buildRenderAccounts leaves credentials null when the environment is empty', async () => {
    const mod = await import('./renderLifecycleManager.js');
    const accounts = mod.buildRenderAccounts({});
    expect(accounts).toHaveLength(6);
    for (const account of accounts) {
      expect(account.serviceId).toBeNull();
      expect(account.apiKey).toBeNull();
    }
  });

  it('missingRenderCredentialsError names the exact env vars to set', async () => {
    const mod = await import('./renderLifecycleManager.js');
    const accounts = mod.buildRenderAccounts({});
    const err = mod.missingRenderCredentialsError(accounts[1]);
    expect(err.message).toContain('RENDER_API_KEY_2');
    expect(err.message).toContain('RENDER_SERVICE_ID_2');
    expect(err.message).toContain('MoonStomper2');
  });

  it('wakeNextStagingNode refuses to wake a node whose credentials are unset', async () => {
    const mod = await import('./renderLifecycleManager.js');
    const resumeSpy = vi.spyOn((await import('./renderApi.js')), 'resumeRenderService').mockResolvedValue({ success: true });

    const result = await mod.wakeNextStagingNode(1);
    expect(result.awakened).toBe(false);
    expect(result.reason).toBe('missing_render_credentials');
    expect(result.error).toContain('RENDER_API_KEY_2');
    expect(resumeSpy).not.toHaveBeenCalled();
  });

  it('handleMonthRolloverClusterReset reports missing credentials instead of calling the API', async () => {
    const mod = await import('./renderLifecycleManager.js');
    const renderApiMod = await import('./renderApi.js');
    const resumeSpy = vi.spyOn(renderApiMod, 'resumeRenderService').mockResolvedValue({ success: true });
    const suspendSpy = vi.spyOn(renderApiMod, 'suspendRenderService').mockResolvedValue({ success: true });

    const res = await mod.handleMonthRolloverClusterReset();
    expect(res.results.length).toBe(6);
    for (const entry of res.results) {
      expect(entry.success).toBe(false);
      expect(entry.error).toContain('RENDER_API_KEY');
    }
    expect(resumeSpy).not.toHaveBeenCalled();
    expect(suspendSpy).not.toHaveBeenCalled();
  });

  it('manualSuspendNode throws a clear error instead of calling Render with null credentials', async () => {
    const mod = await import('./renderLifecycleManager.js');
    const renderApiMod = await import('./renderApi.js');
    const suspendSpy = vi.spyOn(renderApiMod, 'suspendRenderService').mockResolvedValue({ success: true });

    await expect(mod.manualSuspendNode('moonstomper3')).rejects.toThrow(/RENDER_API_KEY_3/);
    expect(suspendSpy).not.toHaveBeenCalled();
  });
});
