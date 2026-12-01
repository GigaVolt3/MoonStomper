import net from 'node:net';
import { vi } from 'vitest';

// One shared lifecycle for the dashboard suites. Each suite keeps its own
// vi.mock() block (the mocks differ), but the port choice, env setup, server
// import, readiness wait and baseUrl belong here so a fix lands in one place.
export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

export async function startTestDashboard({ jwtSecret, env = {}, deleteEnv = [], client } = {}) {
  const port = await getFreePort();
  process.env.JWT_SECRET = jwtSecret;
  process.env.DASHBOARD_PORT = String(port);
  process.env.DISCORD_TOKEN = 'test-discord-token';
  process.env.BOT_OWNER_ID = 'owner-1';
  Object.assign(process.env, env);
  for (const key of ['PORT', 'SERVER_PORT', 'DEV_MODE', ...deleteEnv]) {
    delete process.env[key];
  }

  const serverModule = await import('../../dashboard/server.js');
  serverModule.startDashboardServer();
  if (client) serverModule.setDashboardClient(client);
  const baseUrl = `http://127.0.0.1:${port}`;

  await vi.waitFor(async () => {
    const res = await fetch(`${baseUrl}/api/dev/status`);
    if (!res.ok) throw new Error(`dashboard not ready: HTTP ${res.status}`);
  }, { timeout: 5000 });

  return { baseUrl, port };
}
