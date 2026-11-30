import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

    const r2 = getRenderAccount('moonstomper2');
    expect(r2).toBeDefined();
    expect(r2.priority).toBe(2);
    expect(r2.serviceId).toBe('srv-da0m24u1egvs7392bnrg');
  });

  it('wakeNextStagingNode unsuspends the next Render node when current reaches 95%', async () => {
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });


    const result = await wakeNextStagingNode(1);
    expect(result.awakened).toBe(true);
    expect(result.node.id).toBe('moonstomper2');
    expect(resumeSpy).toHaveBeenCalledWith('srv-da0m24u1egvs7392bnrg', expect.any(String));
  });

  it('handleMonthRolloverClusterReset resumes Render 1 and suspends Render 2-6', async () => {
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });
    const suspendSpy = vi.spyOn(renderApi, 'suspendRenderService').mockResolvedValue({ success: true });

    const res = await handleMonthRolloverClusterReset();
    expect(res.success).toBe(true);


    expect(resumeSpy).toHaveBeenCalledWith(
      expect.stringMatching(/srv-d9vfhfu7bikc73dbt4kg/),
      expect.any(String)
    );


    expect(suspendSpy).toHaveBeenCalledTimes(5);
  });

  it('reconcileClusterSuspensions ensures active node is resumed and other standby nodes are suspended', async () => {
    const resumeSpy = vi.spyOn(renderApi, 'resumeRenderService').mockResolvedValue({ success: true });
    const suspendSpy = vi.spyOn(renderApi, 'suspendRenderService').mockResolvedValue({ success: true });


    const actions = await reconcileClusterSuspensions(2, 3);
    expect(actions.length).toBe(6);


    expect(resumeSpy).toHaveBeenCalledWith('srv-da0m24u1egvs7392bnrg', expect.any(String));
    expect(resumeSpy).toHaveBeenCalledWith('srv-da0m4jbl550s73dq7aag', expect.any(String));


    expect(suspendSpy).toHaveBeenCalledTimes(4);
  });
});
