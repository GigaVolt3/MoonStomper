import { describe, it, expect, afterEach } from 'vitest';
import express from 'express';
import { registerClusterRoutes } from './cluster.js';

function startApp(fetchClusterTelemetry) {
  const app = express();
  registerClusterRoutes(app, {
    requireOwner: (req, res, next) => next(),
    fetchClusterTelemetry,
    dbPath: ':memory:'
  });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

describe('cluster routes never leak raw err.message', () => {
  const internal = new Error('ECONNREFUSED at C:\\prod\\secrets\\db.lock');
  let server;

  afterEach(async () => {
    if (server) await new Promise((r) => server.close(r));
    delete process.env.DEBUG_ROUTE_ERRORS;
  });

  it('returns a generic message and hides internals by default', async () => {
    server = await startApp(async () => { throw internal; });
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/cluster/telemetry`);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('Failed to fetch cluster telemetry');
    expect(body.detail).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
    expect(JSON.stringify(body)).not.toContain('secrets');
  });

  it('appends exception detail only when DEBUG_ROUTE_ERRORS is explicitly set', async () => {
    process.env.DEBUG_ROUTE_ERRORS = 'true';
    server = await startApp(async () => { throw internal; });
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/cluster/telemetry`);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('Failed to fetch cluster telemetry');
    expect(body.detail).toContain('ECONNREFUSED');
  });
});
