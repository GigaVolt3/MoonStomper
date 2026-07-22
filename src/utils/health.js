/**
 * Shared health endpoint HTTP server for orchestrators (PM2, k8s, Docker).
 * Inline http server — no Express dependency needed.
 */

import http from 'http';

let _server = null;

export function startHealthServer(port) {
  if (_server) return _server;
  const HEALTH_PORT = port !== undefined ? port : (parseInt(process.env.HEALTH_PORT || '9200', 10));
  _server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/ready') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', uptime: process.uptime(), timestamp: Date.now() }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  _server.listen(HEALTH_PORT, () => {
    const addr = _server.address();
    const actualPort = typeof addr === 'object' ? addr.port : HEALTH_PORT;
    console.log(`💓 Health endpoint listening on port ${actualPort}`);
  });
  _server.on('error', (err) => {
    console.error(`❌ Health server error:`, err.message);
  });
  return _server;
}

export function stopHealthServer() {
  if (_server) {
    try { _server.close(); } catch (_) {}
    _server = null;
  }
}
