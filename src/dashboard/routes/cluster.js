import crypto from 'crypto';
import fs from 'fs';



// the inline block used to run, after the global /api rate limiter and


export function registerClusterRoutes(app, ctx) {
  const { requireOwner, fetchClusterTelemetry, dbPath } = ctx;

  app.get('/api/cluster/telemetry', requireOwner, async (req, res) => {
    try {
      const data = await fetchClusterTelemetry();
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cluster/wake/:nodeId', requireOwner, async (req, res) => {
    try {
      const { RENDER_ACCOUNTS } = await import('../../utils/renderLifecycleManager.js');
      const target = RENDER_ACCOUNTS.find(a => a.id === req.params.nodeId);
      if (!target || !target.url) return res.status(404).json({ error: 'Node not found' });

      await fetch(`${target.url}/health`, {
        signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': 'MoonStomper-Web-Wake/1.0' }
      }).catch(() => null);

      res.json({ success: true, message: `Wake ping sent to ${target.name}` });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cluster/suspend/:nodeId', requireOwner, async (req, res) => {
    try {
      const { manualSuspendNode } = await import('../../utils/renderLifecycleManager.js');
      const result = await manualSuspendNode(req.params.nodeId);
      res.json({ success: true, result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cluster/resume/:nodeId', requireOwner, async (req, res) => {
    try {
      const { manualResumeNode } = await import('../../utils/renderLifecycleManager.js');
      const result = await manualResumeNode(req.params.nodeId);
      res.json({ success: true, result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cluster/rollover-reset', requireOwner, async (req, res) => {
    try {
      const { handleMonthRolloverClusterReset } = await import('../../utils/renderLifecycleManager.js');
      const result = await handleMonthRolloverClusterReset();
      res.json({ success: true, result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });





  const resolveRenderNode = async (nodeId) => {
    const { getRenderAccount } = await import('../../utils/renderLifecycleManager.js');
    const account = getRenderAccount(nodeId);
    if (!account || !account.serviceId) return { error: 'Node not found or not a Render-managed node' };
    return { account };
  };

  app.get('/api/cluster/nodes/:nodeId/details', requireOwner, async (req, res) => {
    try {
      const { account, error } = await resolveRenderNode(req.params.nodeId);
      if (error) return res.status(404).json({ error });
      const { getRenderServiceDetails, getRenderLastDeploy } = await import('../../utils/renderApi.js');
      const [details, lastDeploy] = await Promise.all([
        getRenderServiceDetails(account.serviceId, account.apiKey),
        getRenderLastDeploy(account.serviceId, account.apiKey).catch(() => null)
      ]);
      res.json({ success: true, node: { id: account.id, name: account.name, priority: account.priority, url: account.url }, details, lastDeploy });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/cluster/nodes/:nodeId/logs', requireOwner, async (req, res) => {
    try {
      const { account, error } = await resolveRenderNode(req.params.nodeId);
      if (error) return res.status(404).json({ error });
      const { getRenderServiceLogs } = await import('../../utils/renderApi.js');
      const logs = await getRenderServiceLogs(account.serviceId, account.apiKey, {
        minutes: req.query.minutes,
        limit: req.query.limit
      });
      res.json({ success: true, nodeId: account.id, count: logs.length, logs });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cluster/restart/:nodeId', requireOwner, async (req, res) => {
    try {
      const { account, error } = await resolveRenderNode(req.params.nodeId);
      if (error) return res.status(404).json({ error });
      const { restartRenderService } = await import('../../utils/renderApi.js');
      const result = await restartRenderService(account.serviceId, account.apiKey);
      console.log(`[Dashboard] Administrator restarted Render node ${account.name}.`);
      res.json({ success: true, message: `${account.name} restart requested.`, result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });


  app.get('/api/cluster/db-snapshot', async (req, res) => {
    try {
      const { getClusterSecret, createLocalDbGzipBuffer } = await import('../../database/p2pSync.js');
      const authHeader = req.headers['x-cluster-secret'] || req.headers.authorization?.replace(/^Bearer\s+/i, '');
      const expectedSecret = getClusterSecret();



      if (!expectedSecret) {
        return res.status(503).json({ error: 'Cluster sync is not configured (CLUSTER_SYNC_SECRET/JWT_SECRET missing)' });
      }




      const provided = Buffer.from(String(authHeader || ''));
      const expected = Buffer.from(String(expectedSecret));
      const authorized = provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
      if (!authorized) {
        return res.status(403).json({ error: 'Unauthorized cluster request' });
      }

      if (!fs.existsSync(dbPath)) {
        return res.status(404).json({ error: 'Local database not initialized' });
      }

      const gzipBuffer = await createLocalDbGzipBuffer(dbPath);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', 'attachment; filename="memory.db.gz"');
      res.setHeader('X-Cluster-Snapshot-Size', String(gzipBuffer.length));
      res.send(gzipBuffer);
    } catch (err) {
      console.error('[Cluster] Failed to create DB snapshot:', err.message);
      res.status(500).json({ error: err.message });
    }
  });
}
