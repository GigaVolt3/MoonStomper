import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DEFAULT_INSTANCES,
  isClusterConfigured,
  getClusterMode,
  getClusterConfig,
  getSelf,
  getWebTargets,
  isSelfIdentified,
  resetClusterCache,
  resetProbeCache
} from './instanceRegistry.js';

const ENV_KEYS = ['INSTANCES', 'INSTANCE_PRIORITY', 'INSTANCE_ID', 'DASHBOARD_URL'];

describe('instanceRegistry baked-in cluster chain', () => {
  let warnSpy;
  const savedEnv = {};

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    ENV_KEYS.forEach(k => {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    });
    resetClusterCache();
    resetProbeCache();
  });

  afterEach(() => {
    warnSpy.mockRestore();
    ENV_KEYS.forEach(k => {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    });
    resetClusterCache();
    resetProbeCache();
  });

  it('uses the baked-in Render 1..6 -> local chain with no env vars at all', () => {
    expect(isClusterConfigured()).toBe(true);
    expect(getClusterMode()).toBe('cluster');
    expect(DEFAULT_INSTANCES).toContain('moonstomper:1:https://moonstomper.onrender.com');
    expect(DEFAULT_INSTANCES).toContain('local:100:');
    expect(getWebTargets()).toHaveLength(6);
  });

  it('INSTANCE_PRIORITY alone identifies the host (2 = moonstomper2)', () => {
    process.env.INSTANCE_PRIORITY = '2';
    expect(isSelfIdentified()).toBe(true);
    expect(getSelf()).toEqual({ id: 'moonstomper2', priority: 2, url: 'https://moonstomper2.onrender.com' });
    const cfg = getClusterConfig();
    expect(cfg.mode).toBe('cluster');
    expect(cfg.configured).toBe(true);
    expect(cfg.selfIdentified).toBe(true);
    expect(cfg.hint).toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('priorities 1 and 100 map to moonstomper and local respectively', () => {
    process.env.INSTANCE_PRIORITY = '1';
    expect(getSelf().id).toBe('moonstomper');
    expect(getSelf().url).toBe('https://moonstomper.onrender.com');

    resetClusterCache();
    process.env.INSTANCE_PRIORITY = '100';
    expect(getSelf()).toEqual({ id: 'local', priority: 100, url: '' });
  });

  it('warns loudly when INSTANCE_PRIORITY is missing', () => {
    const cfg = getClusterConfig();
    expect(cfg.mode).toBe('cluster');
    expect(cfg.configured).toBe(true);
    expect(cfg.selfIdentified).toBe(false);
    expect(cfg.hint).toContain('INSTANCE_PRIORITY');
    expect(warnSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.flat().join(' ')).toContain('CANNOT IDENTIFY THIS HOST');
  });

  it('INSTANCES env overrides the baked-in default', () => {
    process.env.INSTANCES = 'a:1:https://a.example.com|b:2:https://b.example.com';
    process.env.INSTANCE_PRIORITY = '2';
    expect(getWebTargets().map(t => t.id)).toEqual(['a', 'b']);
    expect(getSelf().id).toBe('b');
    expect(getClusterConfig().configured).toBe(true);
  });

  it('explicitly empty INSTANCES opts out to legacy mode with a warning', () => {
    process.env.INSTANCES = '';
    expect(isClusterConfigured()).toBe(false);
    expect(getClusterMode()).toBe('legacy');
    expect(getSelf()).toEqual({ id: 'self', priority: 1, url: 'https://moonstomper.onrender.com' });
    expect(getClusterConfig().configured).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.flat().join(' ')).toContain('CLUSTER OPTED OUT');
  });

  it('legacy mode honors DASHBOARD_URL', () => {
    process.env.INSTANCES = '';
    process.env.DASHBOARD_URL = 'https://legacy.example.com/';
    expect(getSelf()).toEqual({ id: 'self', priority: 1, url: 'https://legacy.example.com' });
  });

  it('re-reads env after resetClusterCache', () => {
    process.env.INSTANCE_PRIORITY = '2';
    expect(getSelf().id).toBe('moonstomper2');
    resetClusterCache();
    process.env.INSTANCE_PRIORITY = '1';
    expect(getSelf().id).toBe('moonstomper');
  });
});
