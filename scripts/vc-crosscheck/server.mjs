import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { registerBetaVoiceRoutes } from '../../src/dashboard/routes/betaVoice.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());

function cookieUser(req) {
  const raw = String(req.headers.cookie || '');
  const match = raw.match(/(?:^|;\s*)vc_user=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function fakeAuth(req, _res, next) {
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const userId = String(
    req.headers['x-test-user'] || bearer || req.query.user || cookieUser(req) || 'guest',
  );
  req.user = { userId, username: `User-${userId}`, role: 'user' };
  next();
}


app.get('/health', (_req, res) => res.json({ status: 'ok', isDepleting: false }));
app.get('/api/instance', (_req, res) => res.json({ selfIsPrimary: true }));
app.get('/auth/user', (req, res) => {
  const userId = String(cookieUser(req) || req.query.user || 'u-shell');
  res.json({
    loggedIn: true,
    userId,
    username: `Shell-${userId}`,
    displayName: `Shell-${userId}`,
    role: 'user',
  });
});



const STUB_GUILDS = [{
  id: 'g-harness',
  name: 'Harness Server',
  memberCount: 3,
  hasBot: true,
  channels: [
    { id: 'c-general', name: 'general', type: 'text' },
    { id: 'c-voice', name: 'Voice Lounge', type: 'voice' },
  ],
}];
app.get(['/api/beta/servers', '/api/my-guilds'], (req, res) => {
  console.log(`[stub] guild-list ${req.path}`);
  res.json(STUB_GUILDS);
});
app.get('/api/beta/servers/:guild/channels', (_req, res) =>
  res.json(STUB_GUILDS[0].channels.filter((c) => c.type === 'text')));
app.get('/api/beta/servers/:guild/:channel/messages', (_req, res) => res.json([]));



app.get('/api/beta/voice/discord/channels', (_req, res) => res.json({
  channels: [{ id: 'vc-lounge', name: 'Voice Lounge', type: 'voice', userCount: 0 }],
  connectedChannelId: null,
  connectedChannelName: null,
}));




const HARNESS_VOICE_CHANNELS = new Set(['vc', 'vc-lounge', 'c-voice', 'ch-a', 'ch-b']);
function resolveVoiceChannel({ guildId, channelId }) {
  if (!guildId || !channelId) return false;
  if (!HARNESS_VOICE_CHANNELS.has(channelId)) return false;
  const ch = STUB_GUILDS.flatMap((g) => g.channels).find((c) => c.id === channelId);
  return { channelName: ch?.name || channelId };
}

registerBetaVoiceRoutes(app, {
  requireAuth: fakeAuth,
  getClientInstance: () => null,
  resolveVoiceChannel,
  _exposeTestReset: () => {},
});



app.use('/beta', express.static(path.join(__dirname, '../../beta/shared')));
app.use(express.static(path.join(__dirname, 'public')));

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to start vc-crosscheck with NODE_ENV=production: it uses a fake auth that trusts x-test-user/Bearer/?user= headers.');
  process.exit(1);
}

const port = Number(process.env.VC_PORT || 8787);

// Local test harness only: loopback by default (override with VC_HOST).
// Never expose it on a shared host - fakeAuth above impersonates any user id.
const host = process.env.VC_HOST || '127.0.0.1';
const httpServer = app.listen(port, host, () => {
  console.log(`vc-crosscheck listening on http://${host}:${port}`);
  console.log('WARNING: local test harness with fake auth (any x-test-user value is trusted). Loopback only - do not expose.');
});



const bridgeWss = new WebSocketServer({ noServer: true });
httpServer.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch {}
  if (pathname !== '/beta/voice/bridge') {
    socket.destroy();
    return;
  }
  bridgeWss.handleUpgrade(req, socket, head, (ws) => {
    bridgeWss.emit('connection', ws, req);
  });
});
bridgeWss.on('connection', (ws) => {
  console.log('[stub] bridge connected');

  const timer = setInterval(() => {
    if (ws.readyState !== 1) return;

    if (process.env.VC_BRIDGE_SEND_AUDIO === '1') {
      ws.send(Buffer.from([0xfc, 0xff, 0xfe]));
    }
  }, 20);
  ws.on('close', () => clearInterval(timer));
});
