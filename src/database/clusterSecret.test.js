import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

describe('SYNC-08 cluster secret warning and render declaration', () => {
  it('derives a key from JWT_SECRET and warns once when CLUSTER_SYNC_SECRET is unset', async () => {
    const prevCluster = process.env.CLUSTER_SYNC_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'jwt-secret-for-cluster-secret-test-0123456789';
    delete process.env.CLUSTER_SYNC_SECRET;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      vi.resetModules();
      const mod = await import('./p2pSync.js');
      const first = mod.getClusterSecret();
      const second = mod.getClusterSecret();
      const expected = crypto.createHmac('sha256', process.env.JWT_SECRET)
        .update('moonstomper-cluster-sync-v1').digest('hex');
      expect(first).toBe(expected);
      expect(second).toBe(expected);
      const warnings = warn.mock.calls.filter(c => String(c[0]).includes('CLUSTER_SYNC_SECRET'));
      expect(warnings).toHaveLength(1);
    } finally {
      warn.mockRestore();
      if (prevCluster === undefined) delete process.env.CLUSTER_SYNC_SECRET;
      else process.env.CLUSTER_SYNC_SECRET = prevCluster;
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      vi.resetModules();
    }
  });

  it('declares CLUSTER_SYNC_SECRET with sync:false in render.yaml', () => {
    const yaml = fs.readFileSync(path.resolve(__dirname, '../../render.yaml'), 'utf8');
    expect(yaml).toMatch(/- key: CLUSTER_SYNC_SECRET\s*\n\s+sync: false/);
  });
});
