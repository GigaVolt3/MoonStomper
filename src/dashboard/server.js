import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import { LRUCache } from 'lru-cache';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import os from 'os';
import { execFile } from 'child_process';
import pm2 from 'pm2';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { probeMediaMetadata } from '../utils/mediaMetadata.js';
import { createAuthMiddleware } from './middleware/auth.js';

// Provide a safe JSON serialization for BigInts returned by SQLite
// Override only the toJSON method on BigInt prototype if not already overridden
if (!BigInt.prototype._originalToJSON) {
  BigInt.prototype._originalToJSON = BigInt.prototype.toJSON;
  BigInt.prototype.toJSON = function() {
    const val = Number(this);
    return val <= Number.MAX_SAFE_INTEGER && val >= Number.MIN_SAFE_INTEGER ? val : this.toString();
  };
}

import _discordPkg from 'discord.js';
const { ActivityType, ChannelType  } = _discordPkg;
import { botBridge } from '../services/botBridge.js';
import { eventBus, Events } from '../services/eventBus.js';

// Import databases
import { db as memoryDb } from '../database/memoryDb.js';
import { getDbMode, setDbMode, syncDatabases, isStandaloneTursoMode, getMemoryClient, getGameClient, invalidateTursoCache, memoryGet, memoryAll, memoryRun, memoryBatch, gameGet } from '../database/turso.js';
import { logger } from '../utils/logger.js';
import { getClientInstance } from '../utils/clientInstance.js';
import { queueDiscordSync } from '../services/discordSyncQueue.js';

let gameDb = null;
try {
  const gameDbModule = await import('../game/database/db.js');
  gameDb = gameDbModule.db;
} catch (err) {
  logger.log('ℹ️ [Game Plugin] Game database module missing. Game endpoints will be disabled.');
}

// Mode-aware event database loaders: in standalone Turso mode the web process
// uses the async HTTP-backed variants (web never holds a replica); otherwise it
// uses the same synchronous module the bot uses.
function loadEventsDb() {
  return isStandaloneTursoMode() ? import('../database/eventsDbHttp.js') : import('../database/eventsDb.js');
}
function loadEventRolesDb() {
  return isStandaloneTursoMode() ? import('../database/eventRolesDbHttp.js') : import('../database/eventRolesDb.js');
}
import { isBotActive, getBotState } from '../utils/syncManager.js';
import { clearDbCaches } from '../database/db.js';
import { INNER_WAYS_DB } from '../utils/innerWays.js';
import { generateChatResponse, generateChatStreamResponse } from '../utils/groqChat.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Dynamic PORT helper
const getPort = () => parseInt(process.env.PORT || process.env.SERVER_PORT || process.env.DASHBOARD_PORT || '9303', 10);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  logger.error('[Security] JWT_SECRET is not set in environment. Dashboard authentication will be insecure. Set JWT_SECRET in your .env file.');
  process.exit(1);
}
const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';
let clientInstance = null;

let APP_CACHE_VERSION = Date.now();

export function getAppCacheVersion() {
  return APP_CACHE_VERSION;
}

export function bumpAppCacheVersion() {
  APP_CACHE_VERSION = Date.now();
  broadcastWS({ event: 'cache_bump', version: APP_CACHE_VERSION });
  return APP_CACHE_VERSION;
}
const discordAuthCache = new LRUCache({ max: 500, ttl: 1000 * 60 * 5 }); // 5 min cache
const metadataCache = new LRUCache({ max: 2, ttl: 1000 * 60 * 30 }); // 30 min cache
const guildCache = new LRUCache({ max: 100, ttl: 1000 * 30 }); // 30 second cache for fast dashboard loading

// WS broadcast helper
let wss = null;
function broadcastWS(payload) {
  if (!wss) return;
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(raw);
    }
  }
}

// Structured logger broadcasts to WebSocket clients
logger.on('log', (entry) => {
  broadcastWS({ event: 'log', data: entry });
});

// Stream PM2 logs from other processes (e.g. moon-bot) to the Live Console
pm2.connect((err) => {
  if (!err) {
    pm2.launchBus((err, bus) => {
      if (!err) {
        bus.on('log:out', (packet) => {
          if (packet.process.name !== 'moon-web') {
            logger.info(`[${packet.process.name}] ${packet.data.trim()}`);
          }
        });
        bus.on('log:err', (packet) => {
          if (packet.process.name !== 'moon-web') {
            logger.error(`[${packet.process.name}] ${packet.data.trim()}`);
          }
        });
      }
    });
  }
});

// Telemetry history for frontend graphs (last 30 points)
const performanceHistory = {
  cpu: [],
  ram: [],
  timestamps: []
};

let startCpuUsage = process.cpuUsage();
let startCpuTime = process.hrtime();

setInterval(() => {
  const elapUsage = process.cpuUsage(startCpuUsage);
  const elapTime = process.hrtime(startCpuTime);
  startCpuUsage = process.cpuUsage();
  startCpuTime = process.hrtime();

  const elapTimeMs = elapTime[0] * 1000 + elapTime[1] / 1000000;
  const userMs = elapUsage.user / 1000;
  const systemMs = elapUsage.system / 1000;
  const cpuPercent = Math.min(100, Math.max(0, ((userMs + systemMs) / elapTimeMs) * 100));
  const ramPercent = (process.memoryUsage().heapUsed / process.memoryUsage().heapTotal) * 100;

  performanceHistory.cpu.push(cpuPercent);
  performanceHistory.ram.push(ramPercent);
  performanceHistory.timestamps.push(new Date().toLocaleTimeString());

  if (performanceHistory.cpu.length > 30) {
    performanceHistory.cpu.shift();
    performanceHistory.ram.shift();
    performanceHistory.timestamps.shift();
  }
}, 5000);

// ── RBAC Helpers ──────────────────────────────────────────────────────────────

/**
 * Determines a user's dashboard role from their Discord OAuth2 guilds list.
 * Returns: { role: 'owner'|'server_admin'|'user', managedGuilds: string[] }
 */
async function computeUserRole(userId, guildsData) {
  if (userId === OWNER_ID) {
    return { role: 'owner', managedGuilds: [] };
  }

  const approvedRows = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
  const approvedGuilds = (approvedRows || []).map(r => r.guild_id);

  const managedGuilds = [];
  for (const guild of guildsData) {
    if (approvedGuilds.includes(guild.id)) {
      const isAdmin = (BigInt(guild.permissions) & 0x8n) === 0x8n;
      if (guild.owner || isAdmin) {
        managedGuilds.push(guild.id);
      }
    }
  }

  if (managedGuilds.length > 0) {
    return { role: 'server_admin', managedGuilds };
  }

  return { role: 'user', managedGuilds: [] };
}

let isServerStarted = false;

export function startDashboardServer(clientInstanceParam) {
  if (clientInstanceParam) clientInstance = clientInstanceParam;
  if (isServerStarted) return;
  isServerStarted = true;
  const PORT = getPort();

  // Set up middleware from extracted module
  const { requireAuth, optionalAuth, requireServerAdmin, requireOwner, requireGuildAccess, requireWikiRole, WIKI_ROLES } = createAuthMiddleware({
    JWT_SECRET,
    memoryDb,
    discordAuthCache,
    getClientInstance: () => clientInstance,
    tursoHelpers: { memoryGet }
  });
  const app = express();
  
  app.get('/api/dev/status', (req, res) => res.json({ devMode: false }));
  
  // Required when running behind a reverse proxy (like on Wispbyte/Pterodactyl)
  // otherwise express-rate-limit throws ERR_ERL_UNEXPECTED_X_FORWARDED_FOR
  app.set('trust proxy', 1);
  
  app.use(compression());
  
  // Security & Anti-Cache headers
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://cdn.jsdelivr.net https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' https://cdn.discordapp.com data:",
      "font-src 'self' https://fonts.gstatic.com",
      "connect-src 'self' wss: https://unpkg.com https://cdn.jsdelivr.net https://static.cloudflareinsights.com",
      "frame-ancestors 'none'"
    ].join('; '));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 500,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' }
  });
  app.use('/api/', apiLimiter);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' }
  });
  app.use('/auth/', authLimiter);

  const gameLimiter = rateLimit({
    windowMs: 2 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'You are performing actions too fast. Please wait a moment.' }
  });
  
  const server = http.createServer(app);

  // Setup WebSocket Server (owner-only live telemetry)
  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const cookieHeader = request.headers.cookie || '';
    const cookies = Object.fromEntries(cookieHeader.split(';').map(v => { const [key, ...val] = v.trim().split('='); return [key, val.join('=')]; }));

    const token = cookies.jwt_token;
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded.role !== 'owner') {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch (err) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ event: 'logHistory', data: logger.getHistory() }));
    ws.send(JSON.stringify({ event: 'perfHistory', data: performanceHistory }));
  });

  // Periodically send real-time telemetry
  setInterval(async () => {
    if (wss.clients.size === 0) return;

    let memDbLatency = 0;
    let gameDbLatency = 0;
    try {
      let t0 = performance.now();
      await memoryGet('SELECT 1');
      memDbLatency = Math.round((performance.now() - t0) * 100) / 100;

      if (gameDb) {
        let t1 = performance.now();
        await gameGet('SELECT 1');
        gameDbLatency = Math.round((performance.now() - t1) * 100) / 100;
      }
    } catch (e) {}

    const tStart = Date.now();
    setTimeout(() => {
      const latency = Date.now() - tStart;
      broadcastWS({
        event: 'telemetry',
        data: {
          uptime: Math.round(process.uptime()),
          ping: clientInstance.ws.ping,
          dbLatency: { memory: memDbLatency, game: gameDbLatency },
          eventLoopLatency: latency,
          memory: process.memoryUsage(),
          cpu: performanceHistory.cpu[performanceHistory.cpu.length - 1] || 0
        }
      });
    }, 0);
  }, 3000);

  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  // ── Observability: slow-request timing (§26) ────────────────────────────
  // Logs only API requests slower than the threshold so the console isn't
  // flooded by fast calls. One line per slow request: [PERF] <ms> <method> <path>.
  const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS) || 750;
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next();
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - startNs) / 1e6;
      if (ms >= SLOW_REQUEST_MS) {
        try {
          logger.warn(`[PERF] ${ms.toFixed(0)}ms ${req.method} ${req.path} ${res.statusCode}`);
        } catch (_) {}
      }
    });
    next();
  });

  const getOAuth2URI = (hostURI, state) => {
    const redirectURI = `${hostURI}/auth/callback`;
    return `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectURI)}&response_type=code&scope=identify%20guilds&state=${state}`;
  };

  // ── Authentication Endpoints ────────────────────────────────────────────

  app.get('/auth/login', (req, res) => {
    const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const hostURI = `${protocol}://${req.get('host')}`;
    const state = crypto.randomBytes(16).toString('hex');
    res.cookie('oauth_state', state, { maxAge: 1000 * 60 * 10, httpOnly: true, secure: protocol === 'https', sameSite: 'lax' });
    res.redirect(getOAuth2URI(hostURI, state));
  });

  app.get('/auth/callback', async (req, res) => {
    const { code, state } = req.query;
    if (!code) return res.status(400).send('Missing authorization code');

    const storedState = req.cookies?.oauth_state;
    if (!state || state !== storedState) {
      return res.status(403).send('Invalid state parameter (CSRF attempt detected). Please try logging in again.');
    }
    res.clearCookie('oauth_state');

    const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const hostURI = `${protocol}://${req.get('host')}`;
    const redirectURI = `${hostURI}/auth/callback`;

    try {
      const tokenResp = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.DISCORD_CLIENT_ID,
          client_secret: process.env.DISCORD_CLIENT_SECRET,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectURI
        })
      });

      if (!tokenResp.ok) {
        const errDetails = await tokenResp.text();
        console.error('OAuth2 token exchange error:', errDetails);
        return res.status(500).send('OAuth2 token exchange failed');
      }

      const tokenData = await tokenResp.json();

      const userResp = await fetch('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const userData = await userResp.json();

      const guildsResp = await fetch('https://discord.com/api/v10/users/@me/guilds', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const guildsData = await guildsResp.json();

      const { role, managedGuilds } = await computeUserRole(userData.id, guildsData);

      const approvedGuildIds = memoryDb
        .prepare("SELECT guild_id FROM guild_approval WHERE status = 'approved'")
        .all().map(r => r.guild_id);
      const userGuildIds = guildsData.map(g => g.id);
      const sharedGuilds = userGuildIds.filter(id => approvedGuildIds.includes(id));

      if (role !== 'owner' && sharedGuilds.length === 0) {
        return res.status(403).send(`<!DOCTYPE html>
<html><head><title>Access Denied - MoonStomper</title>
<style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:flex;align-items:center;justify-content:center;min-height:100vh}
.box{text-align:center;padding:3rem;border:1px solid #30363d;border-radius:16px;background:#161b22;max-width:480px;width:90%}
.icon{font-size:3.5rem;margin-bottom:1rem}h1{color:#f85149;margin-bottom:.5rem;font-size:1.5rem}
p{color:#8b949e;margin-bottom:1.5rem;line-height:1.6}
.btn-group{display:flex;flex-direction:column;gap:10px;margin-top:20px;}
a{display:inline-block;padding:.75rem 1.5rem;background:#238636;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;transition:background .2s}
a:hover{background:#2ea043}
.btn-disabled{background:#21262d;color:#8b949e;cursor:not-allowed;}
.btn-disabled:hover{background:#21262d;}</style></head>
<body><div class="box"><div class="icon">🚫</div><h1>Access Denied</h1>
<p>You must be a member of an approved MoonStomper server to access this dashboard. Join the official server or add the bot to your own!</p>
<div class="btn-group">
  <a href="#" target="_blank">Join Official Server</a>
  <a href="#" class="btn-disabled" onclick="return false;">Add Bot to Server (Coming Soon)</a>
  <a href="/auth/login" style="background:transparent;border:1px solid #30363d;margin-top:10px;">← Try Another Account</a>
</div>
</div></body></html>`);
      }

      const payload = {
        userId: userData.id,
        username: userData.username,
        avatar: userData.avatar
          ? `https://cdn.discordapp.com/avatars/${userData.id}/${userData.avatar}.png`
          : 'https://cdn.discordapp.com/embed/avatars/0.png',
        role,
        managedGuilds,
        sharedGuilds
      };

      const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });

      res.cookie('jwt_token', token, {
        httpOnly: true,
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000
      });

      res.redirect('/');
    } catch (err) {
      console.error('Authentication callback error:', err);
      res.status(500).send('Authentication processing failed');
    }
  });

  async function getUserFeatures(role, sharedGuilds, managedGuilds) {
    if (role === 'owner') return { game: !!gameDb || isStandaloneTursoMode(), ai: true, nameplate: true };
    let game = false, ai = false, nameplate = false;
    // Combine shared + managed guilds so server_admins also unlock features
    // from the servers they manage (even if they're not a regular member).
    const allGuilds = [...new Set([...(sharedGuilds || []), ...(managedGuilds || [])])];
    for (const gid of allGuilds) {
      const approval = await memoryGet('SELECT modules FROM guild_approval WHERE guild_id = ?', [gid]);
      if (approval) {
        try {
          const mods = JSON.parse(approval.modules || '{}');
          if (mods.game && (!!gameDb || isStandaloneTursoMode())) game = true;
          if (mods.ai) ai = true;
          if (mods.nameplate) nameplate = true;
        } catch (e) {}
      }
    }
    return { game, ai, nameplate };
  }

  app.get('/auth/user', async (req, res) => {
    const token = req.cookies.jwt_token;
    if (!token) return res.json({ loggedIn: false });
    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      const features = decoded.isTestUser ? { game: true, ai: true, nameplate: true } : await getUserFeatures(decoded.role, decoded.sharedGuilds, decoded.managedGuilds);
      
      const { getProfile } = await import('../database/db.js');
      const profile = getProfile(decoded.userId);
      const game_username = profile?.game_username || null;

      return res.json({
        loggedIn: true,
        user: {
          userId: decoded.userId,
          username: decoded.username,
          avatar: decoded.avatar,
          role: decoded.role,
          game_username,
          managedGuilds: decoded.managedGuilds || [],
          sharedGuilds: decoded.sharedGuilds || [],
          features,
          isTestUser: decoded.isTestUser || false,
          testExpiresAt: decoded.isTestUser ? decoded.exp * 1000 : null
        }
      });
    } catch (e) {
      return res.json({ loggedIn: false });
    }
  });

  app.get('/auth/logout', (req, res) => {
    res.clearCookie('jwt_token');
    res.redirect('/');
  });

  // Test/Demo Login — creates a temporary session for exploring the dashboard
  app.post('/auth/test-login', (req, res) => {
    const testId = 'test-' + crypto.randomBytes(4).toString('hex');
    const payload = {
      userId: testId,
      username: testId,
      avatar: 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: 'user',
      isTestUser: true,
      managedGuilds: [],
      sharedGuilds: []
    };
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '10m' });
    res.cookie('jwt_token', token, {
      httpOnly: true,
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000
    });
    res.json({ success: true, testId });
  });

  // Block test/demo users from write operations on all API routes + enforce anti-cache headers
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      const token = req.cookies.jwt_token;
      if (token) {
        try {
          const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
          if (decoded.isTestUser) {
            return res.status(403).json({
              error: 'This action is not available in demo mode.',
              isTestUser: true
            });
          }
        } catch (e) {}
      }
    }
    next();
  });

  // ── Health Check (unauthenticated, for orchestrators) ────────────────────
  app.get('/health', async (req, res) => {
    try {
      let memDbOk = false;
      let gameDbOk = false;
      try { await memoryGet('SELECT 1'); memDbOk = true; } catch (e) {}
      try { if (gameDb) { await gameGet('SELECT 1'); gameDbOk = true; } } catch (e) {}
      const botActive = clientInstance?.ws?.readyStatus === 1;
      res.json({
        status: memDbOk ? 'ok' : 'degraded',
        uptime: Math.round(process.uptime()),
        databases: { memory: memDbOk, game: gameDbOk },
        discord: botActive,
        timestamp: new Date().toISOString()
      });
    } catch (e) {
      res.status(503).json({ status: 'error', error: 'Health check failed' });
    }
  });

  // ── User-Tier API (all authenticated users) ─────────────────────────────
  
  app.get('/api/bot/metadata', requireAuth, async (req, res) => {
    try {
      const isPrivileged = req.user.role === 'owner' || req.user.role === 'server_admin';
      
      let data = metadataCache.get('metadata_privileged_' + isPrivileged);
      if (!data) {
        const { WEAPONS_LIST, INNER_WAYS_DB } = await import('../utils/innerWays.js');
        const { getBasicMetadataList } = await import('../database/db.js');
        
        const registeredUsers = getBasicMetadataList().map(u => ({
          id: u.user_id,
          game_username: u.game_username,
          username: u.username || 'Unknown'
        }));
        
        data = {
          success: true,
          weapons: WEAPONS_LIST,
          inner_ways: Object.keys(INNER_WAYS_DB).sort(),
          inner_ways_full: Object.entries(INNER_WAYS_DB).map(function([name, wData]) {
            return { name: name, type: wData.type, path: wData.path, weapons: wData.weapons, trigger_effect: wData.trigger_effect || wData.desc || '' };
          }).sort(function(a, b) { return a.name.localeCompare(b.name); }),
          users: isPrivileged ? registeredUsers : []
        };
        metadataCache.set('metadata_privileged_' + isPrivileged, data);
      }
      
      res.json(data);
    } catch (e) {
      console.error('Metadata fetch error:', e);
      res.status(500).json({ error: 'Failed to fetch metadata' });
    }
  });

  app.get('/api/user/profile', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      let row;
      if (isStandaloneTursoMode()) {
        const mClient = getMemoryClient();
        if (!mClient) return res.status(500).json({ error: 'Turso client not available.' });
        const resProfile = await mClient.execute({
          sql: 'SELECT profile_data, username, updated_at FROM profiles WHERE user_id = ?',
          args: [userId]
        });
        row = resProfile.rows[0];
      } else {
        row = await memoryGet('SELECT profile_data, username, updated_at FROM profiles WHERE user_id = ?', [userId]);
      }
      if (!row) return res.json({ exists: false, profile: null });
      try {
        return res.json({ exists: true, profile: JSON.parse(row.profile_data), username: row.username, updatedAt: row.updated_at });
      } catch (e) {
        return res.json({ exists: false, profile: null });
      }
    } catch (e) {
      res.status(500).json({ error: 'Failed to load profile' });
    }
  });

  const requireGameFeature = async (req, res, next) => {
    try {
      const features = await getUserFeatures(req.user.role, req.user.sharedGuilds, req.user.managedGuilds);
      if (!features.game) return res.status(403).json({ error: 'Wuxia RPG is not enabled in any of your shared or managed servers.' });
      next();
    } catch (e) { return res.status(500).json({ error: 'Failed to check game feature access' }); }
  };

  const requireAiFeature = async (req, res, next) => {
    try {
      const features = await getUserFeatures(req.user.role, req.user.sharedGuilds, req.user.managedGuilds);
      if (!features.ai) return res.status(403).json({ error: 'AI Chat is not enabled in any of your shared or managed servers.' });
      next();
    } catch (e) { return res.status(500).json({ error: 'Failed to check AI feature access' }); }
  };

  app.use(['/api/user/game', '/api/user/story'], requireAuth, requireGameFeature, gameLimiter, (req, res, next) => {
    if (!gameDb) {
      return res.status(503).json({ success: false, error: 'Wuxia RPG Game module is currently disabled or missing.' });
    }
    next();
  });

  app.get('/api/user/game', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      
      let player;
      let skills = [];
      let equipped = [];
      let inventoryCountVal = 0;
      let combat = null;

      if (isStandaloneTursoMode()) {
        const gClient = getGameClient();
        if (!gClient) return res.status(500).json({ error: 'Turso client not available.' });

        const playerRes = await gClient.execute({
          sql: 'SELECT * FROM players WHERE user_id = ?',
          args: [userId]
        });
        player = playerRes.rows[0];
        if (!player) return res.json({ exists: false, player: null });

        const skillsRes = await gClient.execute({
          sql: 'SELECT * FROM player_skills WHERE user_id = ?',
          args: [userId]
        });
        skills = skillsRes.rows;

        const equippedIds = [
          player.primary_weapon_id, player.secondary_weapon_id, player.ranged_weapon_id,
          player.head_id, player.chest_id, player.arms_id, player.legs_id,
          player.pendant_id, player.disc_id, player.ring_id
        ].filter(Boolean);

        if (equippedIds.length > 0) {
          const placeholders = equippedIds.map(() => '?').join(',');
          const equippedRes = await gClient.execute({
            sql: `SELECT * FROM items WHERE id IN (${placeholders})`,
            args: equippedIds
          });
          equipped = equippedRes.rows;
        }

        const countRes = await gClient.execute({
          sql: 'SELECT COUNT(*) as cnt FROM items WHERE user_id = ?',
          args: [userId]
        });
        inventoryCountVal = countRes.rows[0]?.cnt || 0;

        const combatRes = await gClient.execute({
          sql: 'SELECT * FROM combat_states WHERE user_id = ?',
          args: [userId]
        });
        combat = combatRes.rows[0] || null;
      } else {
        player = gameDb.prepare('SELECT * FROM players WHERE user_id = ?').get(userId);
        if (!player) return res.json({ exists: false, player: null });

        skills = gameDb.prepare('SELECT * FROM player_skills WHERE user_id = ?').all(userId);
        const equippedIds = [
          player.primary_weapon_id, player.secondary_weapon_id, player.ranged_weapon_id,
          player.head_id, player.chest_id, player.arms_id, player.legs_id,
          player.pendant_id, player.disc_id, player.ring_id
        ].filter(Boolean);

        if (equippedIds.length > 0) {
          const placeholders = equippedIds.map(() => '?').join(',');
          equipped = gameDb.prepare(`SELECT * FROM items WHERE id IN (${placeholders})`).all(...equippedIds);
        }

        const inventoryCount = gameDb.prepare('SELECT COUNT(*) as cnt FROM items WHERE user_id = ?').get(userId);
        inventoryCountVal = inventoryCount?.cnt || 0;

        const combatState = gameDb.prepare('SELECT * FROM combat_states WHERE user_id = ?').get(userId);
        combat = combatState || null;
      }

      // Compute max_hp dynamically using combat stats helper with safety fallback
      let max_hp = player.body * 15 + player.defense * 5;
      try {
        const { calculatePlayerStats } = await import('../game/combat/combat.js');
        const stats = calculatePlayerStats(player, equipped);
        max_hp = stats.maxHp;
      } catch (err) {
        console.warn('⚠️ [Game Stats Fallback] Could not import combat.js or compute max HP dynamically, using attributes fallback:', err.message);
      }
      player.max_hp = max_hp;

      let mysticSkillsData = null;
      try {
        const { MYSTIC_SKILLS, getUpgradeCost } = await import('../game/core/skills.js');
        mysticSkillsData = Object.keys(MYSTIC_SKILLS).reduce((acc, key) => {
          const s = MYSTIC_SKILLS[key];
          const pSkill = skills.find(ps => ps.skill_name === key);
          const tier = pSkill ? pSkill.tier : 1;
          const rank = pSkill ? pSkill.rank : 0;
          const cost = getUpgradeCost(rank + 1, tier);
          acc[key] = {
            ...s,
            currentTier: tier,
            currentRank: rank,
            upgradeCost: cost
          };
          return acc;
        }, {});
      } catch (err) {}

      res.json({ exists: true, player, skills, equipped, inventoryCount: inventoryCountVal, combat, mysticSkillsData });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to load game character' });
    }
  });

  // RPG Progression Endpoints (Phase 1)
  app.post('/api/user/game/career', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { career } = req.body;
      if (!['Scholar', 'Healer'].includes(career)) return res.status(400).json({ error: 'Invalid career' });

      if (isStandaloneTursoMode()) {
        const gClient = getGameClient();
        await gClient.execute({
          sql: 'UPDATE players SET career = ?, career_level = 1 WHERE user_id = ?',
          args: [career, userId]
        });
      } else {
        const { updatePlayer } = await import('../game/database/db.js');
        updatePlayer(userId, { career, career_level: 1 });
      }
      res.json({ success: true, message: `Aligned successfully to Career path: ${career}` });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to update career' });
    }
  });

  app.post('/api/user/game/skills/upgrade', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { skillName } = req.body;

      const { MYSTIC_SKILLS, getUpgradeCost } = await import('../game/core/skills.js');
      if (!MYSTIC_SKILLS[skillName]) return res.status(400).json({ error: 'Invalid skill' });

      let player, pSkill;
      if (isStandaloneTursoMode()) {
        const gClient = getGameClient();
        const playerRes = await gClient.execute({ sql: 'SELECT * FROM players WHERE user_id = ?', args: [userId] });
        player = playerRes.rows[0];
        const skillRes = await gClient.execute({ sql: 'SELECT * FROM player_skills WHERE user_id = ? AND skill_name = ?', args: [userId, skillName] });
        pSkill = skillRes.rows[0];
      } else {
        const { getPlayer, getPlayerSkills } = await import('../game/database/db.js');
        player = getPlayer(userId);
        const skills = getPlayerSkills(userId);
        pSkill = skills.find(s => s.skill_name === skillName);
      }

      if (!player) return res.status(404).json({ error: 'Player not found' });

      const tier = pSkill ? pSkill.tier : 1;
      const rank = pSkill ? pSkill.rank : 0;
      const cost = getUpgradeCost(rank + 1, tier);

      if (player.gold < cost.gold) {
        return res.status(400).json({ error: `Insufficient coins! Required: ${cost.gold}, Available: ${player.gold}` });
      }

      if (isStandaloneTursoMode()) {
        const gClient = getGameClient();
        await gClient.execute({ sql: 'UPDATE players SET gold = gold - ? WHERE user_id = ?', args: [cost.gold, userId] });
        if (pSkill) {
          await gClient.execute({ sql: 'UPDATE player_skills SET rank = ? WHERE user_id = ? AND skill_name = ?', args: [rank + 1, userId, skillName] });
        } else {
          await gClient.execute({ sql: 'INSERT INTO player_skills (user_id, skill_name, category, tier, rank) VALUES (?, ?, ?, ?, ?)', args: [userId, skillName, MYSTIC_SKILLS[skillName].category, tier, rank + 1] });
        }
      } else {
        const { updatePlayer, addPlayerSkill } = await import('../game/database/db.js');
        updatePlayer(userId, { gold: player.gold - cost.gold });
        addPlayerSkill(userId, skillName, MYSTIC_SKILLS[skillName].category, tier, rank + 1);
      }

      res.json({ success: true, message: `Upgraded skill ${skillName} to Rank ${rank + 1}!` });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to upgrade skill' });
    }
  });

  app.post('/api/user/game/breakthrough', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      
      const { getLevelCap } = await import('../game/commands/adventure.js');
      const { generateEnemy, calculatePlayerStats, runCombat } = await import('../game/combat/combat.js');
      
      let player, items, cooldowns;
      if (isStandaloneTursoMode()) {
        const gClient = getGameClient();
        player = (await gClient.execute({ sql: 'SELECT * FROM players WHERE user_id = ?', args: [userId] })).rows[0];
        items = (await gClient.execute({ sql: 'SELECT * FROM items WHERE user_id = ?', args: [userId] })).rows;
        cooldowns = (await gClient.execute({ sql: 'SELECT * FROM cooldowns WHERE user_id = ? AND command = ?', args: [userId, 'breakthrough'] })).rows[0];
      } else {
        const dbMod = await import('../game/database/db.js');
        player = dbMod.getPlayer(userId);
        items = dbMod.getPlayerItems(userId);
        cooldowns = { ends_at: dbMod.getCooldown(userId, 'breakthrough') };
      }

      if (!player) return res.status(404).json({ error: 'Player not found' });

      const cap = getLevelCap(player.realm);
      if (player.level < cap) {
        return res.status(400).json({ error: `Underlevelled: You must reach Level ${cap} to challenge the breakthrough boss.` });
      }

      const now = Math.floor(Date.now() / 1000);
      const cdEnds = cooldowns?.ends_at || 0;
      if (cdEnds > now) {
        const diff = cdEnds - now;
        const hours = Math.floor(diff / 3600);
        const mins = Math.floor((diff % 3600) / 60);
        return res.status(400).json({ error: `You must wait ${hours}h ${mins}m before challenging the boss again.` });
      }

      const REALM_UPGRADES = {
        'Beginner': { next: 'Martial Disciple', bossName: 'Xuanyuan Trial Sentinel' },
        'Martial Disciple': { next: 'Martial Expert', bossName: 'Guardian of the Void' },
        'Martial Expert': { next: 'Master', bossName: 'Shadow Phantom Boss' },
        'Master': { next: 'Grandmaster', bossName: 'Palace Gate Keeper' },
        'Grandmaster': { next: 'Legend', bossName: 'Elder Ancestor Spirit' },
        'Legend': { next: 'Immortal', bossName: 'Immortal Ascendant' }
      };

      const realmInfo = REALM_UPGRADES[player.realm];
      if (!realmInfo) return res.status(400).json({ error: 'You have reached the maximum possible cultivation realm!' });

      const bossLevel = cap + 3;
      const boss = generateEnemy(bossLevel, true);
      boss.name = `[Breakthrough Boss] ${realmInfo.bossName} (Lv. ${bossLevel})`;

      const stats = calculatePlayerStats(player, items);
      const primaryWeapon = items.find(i => i.id === player.primary_weapon_id);
      const secondaryWeapon = items.find(i => i.id === player.secondary_weapon_id);

      const battle = runCombat(stats, player, boss, primaryWeapon, secondaryWeapon);
      const formattedLogs = battle.log.map(line => {
        if (line.startsWith('+')) return `+ ${line.substring(2)}`;
        if (line.startsWith('-')) return `- ${line.substring(2)}`;
        if (line.startsWith('!')) return `! ${line.substring(2)}`;
        return `  ${line.substring(2)}`;
      }).join('\n');

      let narration = null;
      try {
        const { narrateCombatWithLLM } = await import('../utils/groqChat.js');
        narration = await narrateCombatWithLLM(username, battle.log, battle.success, boss.name);
      } catch (err) { console.error('Narration err:', err); }

      if (battle.success) {
        const nextRealm = realmInfo.next;
        const newLevel = player.level + 1;
        const restedXpGained = player.stored_xp;
        
        if (isStandaloneTursoMode()) {
          const gClient = getGameClient();
          await gClient.execute({
            sql: 'UPDATE players SET realm = ?, level = ?, stored_xp = 0, rested_xp = rested_xp + ? WHERE user_id = ?',
            args: [nextRealm, newLevel, restedXpGained, userId]
          });
        } else {
          const { updatePlayer } = await import('../game/database/db.js');
          updatePlayer(userId, { realm: nextRealm, level: newLevel, stored_xp: 0, rested_xp: player.rested_xp + restedXpGained });
        }
        
        res.json({ success: true, message: 'Breakthrough Successful!', logs: formattedLogs, narration, nextRealm });
      } else {
        const BREAKTHROUGH_COOLDOWN_SECONDS = 86400; // 24 hours
        if (isStandaloneTursoMode()) {
          const gClient = getGameClient();
          const cdEnds = Math.floor(Date.now() / 1000) + BREAKTHROUGH_COOLDOWN_SECONDS;
          await gClient.execute({
            sql: 'INSERT INTO cooldowns (user_id, command, ends_at) VALUES (?, ?, ?) ON CONFLICT(user_id, command) DO UPDATE SET ends_at = excluded.ends_at',
            args: [userId, 'breakthrough', cdEnds]
          });
        } else {
          const { setCooldown } = await import('../game/database/db.js');
          setCooldown(userId, 'breakthrough', BREAKTHROUGH_COOLDOWN_SECONDS);
        }
        
        res.json({ success: false, message: 'Trial Failed. You must wait 24 hours.', logs: formattedLogs, narration });
      }
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to execute breakthrough' });
    }
  });

  // Update IGN and Bio in Wanderer Profile from Web
  app.post('/api/user/profile/update', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      
      const { updateNameplate } = await import('../services/profileService.js');
      const result = await updateNameplate(userId, username, req.body);

      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }

      res.json({ success: true, message: 'Profile updated successfully!' });
    } catch (e) {
      console.error('❌ Profile Update Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Start RPG Journey from Web
  app.post('/api/user/game/start', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { weapon } = req.body;

      if (!weapon) return res.status(400).json({ error: 'Weapon selection is required' });

      const { getPlayer, createPlayer, createItem, updatePlayer } = await import('../game/database/db.js');

      let player = getPlayer(userId);
      if (player) return res.json({ success: true, message: 'Character already exists' });

      // Create new character
      player = createPlayer(userId, username);

      const weaponId = 'weap_' + Math.random().toString(36).substring(2, 9);
      const startWeapon = {
        id: weaponId,
        item_type: 'weapon',
        name: `[Common] Initiate's ${weapon}`,
        rarity: 'Common',
        slot: 'primary',
        weapon_type: weapon,
        stat_atk_min: 5,
        stat_atk_max: 12,
        stat_def: 0,
        stat_hp: 0,
        tuning_slots: 1,
        quantity: 1,
        description: `A standard initiate's weapon made of plain iron. Fits your chosen path of the ${weapon}.`
      };

      createItem(userId, startWeapon);
      updatePlayer(userId, { primary_weapon_id: weaponId, active_state: 'town' });

      res.json({ success: true, message: 'Your journey has begun!' });
    } catch (e) {
      console.error('❌ RPG Start Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Explore from Web
  app.post('/api/user/game/explore', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { region } = req.body; // 'Qinghe' or 'Kaifeng'

      if (!region) return res.status(400).json({ error: 'Region is required' });

      const { getPlayer, getPlayerSkills, updatePlayer } = await import('../game/database/db.js');
      const { performExploration } = await import('../game/exploration/exploration.js');

      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'You have not started your journey yet.' });

      if (region === 'Kaifeng' && player.level < 25) {
        return res.status(400).json({ error: 'Level 25+ required for Kaifeng Outskirts.' });
      }

      const result = performExploration(userId, region);
      if (!result.success) {
        return res.json({ success: false, message: result.message });
      }

      if (result.type === 'combat') {
        const { initCombatState, getCombatState } = await import('../game/combat/combat.js');
        initCombatState(userId, 'exp', region);
        updatePlayer(userId, { active_state: 'combat' });
        const cState = getCombatState(userId);
        return res.json({ success: true, type: 'combat', description: result.description, cost: result.cost, combat: cState });
      }

      if (result.type === 'puzzle') {
        updatePlayer(userId, { active_state: 'puzzle' });
        const skills = getPlayerSkills(userId);
        const hasSkill = skills.some(s => s.skill_name.toLowerCase() === result.puzzle.skillNeeded.toLowerCase() && s.rank > 0);
        return res.json({ success: true, type: 'puzzle', description: result.description, cost: result.cost, puzzle: result.puzzle, hasSkill });
      }

      // Fortune
      updatePlayer(userId, { active_state: 'town' });
      res.json({ success: true, type: 'fortune', description: result.description, cost: result.cost, gold: result.gold });
    } catch (e) {
      console.error('❌ Explore Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Solve Puzzle from Web
  app.post('/api/user/game/solve-puzzle', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { regionName, skillNeeded, action } = req.body;

      const { getPlayer, updatePlayer, createItem, getPlayerSkills } = await import('../game/database/db.js');

      if (action === 'flee') {
        updatePlayer(userId, { active_state: 'town' });
        return res.json({ success: true, description: '🧩 You abandoned the puzzle and returned to town.' });
      }

      if (!regionName || !skillNeeded) return res.status(400).json({ error: 'Region and skill are required' });

      const { generateLoot } = await import('../game/inventory/loot.js');

      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'Player does not exist' });

      const skills = getPlayerSkills(userId);
      const hasSkill = skills.some(s => s.skill_name.toLowerCase() === skillNeeded.toLowerCase() && s.rank > 0);
      if (!hasSkill) {
        return res.status(400).json({ error: 'You do not have the required skill equipped' });
      }

      const rewardGold = Math.floor(100 + Math.random() * 150);
      const lootDropped = generateLoot(player.level);
      createItem(userId, lootDropped);

      updatePlayer(userId, { gold: player.gold + rewardGold, active_state: 'town' });

      res.json({
        success: true,
        gold: rewardGold,
        loot: lootDropped.name,
        description: `🧩 **Puzzle Resolved!** You successfully solved the puzzle using your skill **${skillNeeded}**! You earned **${rewardGold} Coins** and found a **${lootDropped.name}**.`
      });
    } catch (e) {
      console.error('❌ Solve Puzzle Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Hunt Elite Adversary from Web
  app.post('/api/user/game/hunt', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;

      const { getPlayer, getCooldown, setCooldown, updatePlayer } = await import('../game/database/db.js');
      const { initCombatState, getCombatState } = await import('../game/combat/combat.js');

      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'You have not started your journey yet.' });

      if (player.level < 10) {
        return res.status(400).json({ error: 'You must be at least Level 10 to hunt elite adversaries.' });
      }

      const now = Math.floor(Date.now() / 1000);
      const cdEnds = getCooldown(userId, 'hunt');
      if (cdEnds > now) {
        return res.status(400).json({ error: `Hunt is on cooldown. Please wait ${cdEnds - now} seconds.` });
      }

      // Set Cooldown
      setCooldown(userId, 'hunt', 60);

      const enemyLevel = player.level + Math.floor(Math.random() * 5) + 1;
      initCombatState(userId, 'hnt', enemyLevel.toString());
      updatePlayer(userId, { active_state: 'combat' });

      const cState = getCombatState(userId);
      res.json({ success: true, combat: cState });
    } catch (e) {
      console.error('❌ Hunt Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Combat Turn Actions from Web (strike, special, flee, etc.)
  app.post('/api/user/game/combat', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { action } = req.body; // 'martial', 'special', 'charged', 'block', 'flee', 'taichi', 'meridian', 'celestial', 'golden'

      if (!action) return res.status(400).json({ error: 'Action is required' });

      const { getCombatState, deleteCombatState, updatePlayer, getPlayer, getPlayerItems, getPlayerSkills, updateCombatState } = await import('../game/database/db.js');

      const cState = getCombatState(userId);
      if (!cState) return res.status(400).json({ error: 'No active combat found' });

      if (action === 'flee') {
        deleteCombatState(userId);
        updatePlayer(userId, { active_state: 'town' });
        return res.json({ success: true, ended: true, message: 'You fled back to town.', log: ['🏃 You fled from battle.'] });
      }

      const player = getPlayer(userId);
      const items = getPlayerItems(userId);
      const stats = await import('../game/combat/combat.js').then(m => m.calculatePlayerStats(player, items));
      const playerSkills = getPlayerSkills(userId);

      const pWeap = items.find(i => i.id === player.primary_weapon_id) || { name: 'Fists', weapon_type: 'Sword', stat_atk_min: 5, stat_atk_max: 10 };
      const sWeap = items.find(i => i.id === player.secondary_weapon_id) || { name: 'Fists', weapon_type: 'Sword', stat_atk_min: 5, stat_atk_max: 10 };

      let currentWeapon = pWeap;
      if (cState.phase > 1) {
        const swapCount = Math.floor((cState.phase - 1) / 3);
        if (swapCount % 2 !== 0 && player.secondary_weapon_id) {
          currentWeapon = sWeap;
        }
      }

      let logLines = [];
      let playerHp = cState.player_hp;
      let playerShield = cState.player_shield;
      let enemyHp = cState.enemy_hp;
      let vitality = cState.vitality;

      const buffs = {
        enemyDefDebuff: cState.enemy_def_debuff,
        enemyAtkStolen: cState.enemy_atk_stolen,
        playerDefBoostTimer: cState.player_def_boost_timer,
        playerDefBoostAmount: cState.player_def_boost_amount,
        enemyStunnedThisPhase: false
      };

      if (buffs.playerDefBoostTimer > 0) {
        buffs.playerDefBoostTimer--;
        if (buffs.playerDefBoostTimer === 0) {
          buffs.playerDefBoostAmount = 1.0;
          logLines.push(`~ Golden Body Defense boost expired.`);
        }
      }

      // Execute shared turn calculator
      const { executeCombatTurnCalc } = await import('../game/combat/combat.js');
      const turn = executeCombatTurnCalc(
        stats, currentWeapon,
        { atk: cState.enemy_atk, def: cState.enemy_def },
        action, buffs, playerSkills, vitality
      );

      vitality = Math.max(0, vitality - turn.vitalityCost);
      enemyHp -= turn.playerDmgDealt;

      let playerTurnMsg = `+ Player uses [${turn.attackType}] with ${currentWeapon.name}! Deals ${turn.playerDmgDealt} dmg to ${cState.enemy_name}.`;
      if (turn.selfHeal > 0) {
        playerHp = Math.min(stats.maxHp, playerHp + turn.selfHeal);
        playerTurnMsg += ` (Restored ${Math.floor(turn.selfHeal)} HP)`;
      }
      if (turn.shieldGained > 0) {
        playerShield += turn.shieldGained;
        playerTurnMsg += ` (Gained ${turn.shieldGained} Shield)`;
      }
      logLines.push(playerTurnMsg);

      let battleEnded = false;
      let playerWon = false;

      if (enemyHp <= 0) {
        battleEnded = true;
        playerWon = true;
      }

      if (!battleEnded) {
        if (buffs.enemyStunnedThisPhase) {
          logLines.push(`~ ${cState.enemy_name} is STUNNED and cannot strike back!`);
        } else {
          let netDmg = turn.enemyDmgDealt;
          let defenseMsg = '';
          if (playerShield > 0) {
            const absorbed = Math.min(playerShield, netDmg);
            playerShield -= absorbed;
            netDmg -= absorbed;
            defenseMsg = `(Shield absorbs ${absorbed} dmg)`;
          }
          playerHp -= netDmg;
          logLines.push(`- ${cState.enemy_name} strikes back! Deals ${netDmg} net dmg. ${defenseMsg}`);

          let vitGained = action === 'block' ? 30 : 15;
          vitality = Math.min(100, vitality + vitGained);
          logLines.push(`+ Gained ${vitGained} Vitality from the exchange.`);

          if (turn.counterDmg > 0) {
            enemyHp -= turn.counterDmg;
            logLines.push(`+ Player counter-strikes for ${turn.counterDmg} dmg!`);
            if (enemyHp <= 0) { battleEnded = true; playerWon = true; }
          }

          if (playerHp <= 0) { battleEnded = true; playerWon = false; }
        }
      }

      const nextPhase = cState.phase + 1;
      const newCombatLog = cState.combat_log + '\n' + logLines.join('\n');

      if (battleEnded) {
        deleteCombatState(userId);
        const mockBattle = {
          success: playerWon,
          log: newCombatLog.split('\n'),
          enemyHpRemaining: Math.max(0, enemyHp)
        };
        const endResults = await resolveWebCombatEnd(userId, cState.type, cState.target, mockBattle, cState.enemy_lvl);
        return res.json({ success: true, ended: true, playerWon, endResults });
      }

      if (nextPhase > 10) {
        deleteCombatState(userId);
        const timeoutLog = newCombatLog + `\n- Battle limit of 10 phases exceeded! You failed to defeat ${cState.enemy_name} in time.`;
        const mockBattle = {
          success: false,
          log: timeoutLog.split('\n'),
          enemyHpRemaining: Math.max(0, enemyHp)
        };
        const endResults = await resolveWebCombatEnd(userId, cState.type, cState.target, mockBattle, cState.enemy_lvl);
        return res.json({ success: true, ended: true, playerWon: false, endResults });
      }

      // Update state
      updateCombatState(userId, {
        phase: nextPhase,
        player_hp: playerHp,
        player_shield: playerShield,
        enemy_hp: enemyHp,
        vitality: vitality,
        enemy_def_debuff: buffs.enemyDefDebuff,
        enemy_atk_stolen: buffs.enemyAtkStolen,
        player_def_boost_timer: buffs.playerDefBoostTimer,
        player_def_boost_amount: buffs.playerDefBoostAmount,
        combat_log: newCombatLog
      });

      const updatedCState = getCombatState(userId);
      res.json({ success: true, ended: false, combat: updatedCState });
    } catch (e) {
      console.error('❌ Combat Turn Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Start vacation from Web
  app.post('/api/user/vacation/start', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { duration, reason, isPrivate } = req.body;

      if (!duration) return res.status(400).json({ error: 'Duration selection is required.' });

      const { saveProfile, getProfile, getGuildConfig } = await import('../database/db.js');
      const { parseVacationDuration } = await import('../utils/vacationScheduler.js');
      const { createNameplateEmbed } = await import('../utils/nameplate.js');

      const profile = getProfile(userId);
      if (!profile.game_username || !profile.game_username.trim()) {
        return res.status(400).json({ error: 'In-Game Name (IGN) required before filing leave.' });
      }

      const endDate = parseVacationDuration(duration);
      const isPriv = !!isPrivate;

      const { startVacation } = await import('../services/vacationService.js');
      await startVacation(userId, username, duration, reason, isPriv);
      const updatedProfile = getProfile(userId);

      res.json({ success: true, message: 'Vacation leave filed successfully!', profile: updatedProfile });
    } catch (e) {
      console.error('❌ Vacation Start API Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // End vacation / check back in from Web
  app.post('/api/user/vacation/end', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { clearVacationStatus } = await import('../database/db.js');

      const updatedProfile = clearVacationStatus(userId, username);

      // Mirror to Discord asynchronously — the check-in is already committed.
      if (clientInstance) {
        botBridge.syncMemberProfile(userId);
        eventBus.emit(Events.VACATION_ENDED, { userId });
      }

      res.json({ success: true, message: 'Welcome back! Checked in successfully.', profile: updatedProfile });
    } catch (e) {
      console.error('❌ Vacation End API Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Extend vacation from Web
  app.post('/api/user/vacation/extend', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { duration } = req.body;
      if (!duration) return res.status(400).json({ error: 'Duration is required.' });

      const { extendVacation } = await import('../services/vacationService.js');
      const result = await extendVacation(userId, username, duration);

      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }

      // Mirror to Discord asynchronously — the extension is already committed.
      // Coalesced per-user profile job replaces the old blocking per-guild
      // members.fetch loop.
      if (clientInstance) {
        botBridge.syncMemberProfile(userId);
      }

      res.json({ success: true, message: 'Vacation extended successfully.', newEndDate: result.newEndDate, newDurationRaw: result.newDurationRaw });
    } catch (e) {
      console.error('❌ Vacation Extend API Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // GET player's inventory items
  app.get('/api/user/game/inventory', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { getPlayerItems } = await import('../game/database/db.js');
      const items = getPlayerItems(userId);
      res.json({ success: true, items });
    } catch (e) {
      console.error('❌ Get Inventory Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Leaderboard from Web
  app.get('/api/user/game/leaderboard', requireAuth, async (req, res) => {
    try {
      const { type = 'level' } = req.query;
      const { getLeaderboard } = await import('../game/database/db.js');
      const board = getLeaderboard(type);
      res.json({ success: true, type, leaderboard: board });
    } catch (e) {
      console.error('❌ Leaderboard Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Equip item to character from Web
  app.post('/api/user/game/equip', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { itemId, slot } = req.body;

      if (!itemId) return res.status(400).json({ error: 'Item ID is required.' });

      const { getPlayer, getPlayerItems, updatePlayer } = await import('../game/database/db.js');
      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'No player character found. Start your journey first!' });

      const items = getPlayerItems(userId);
      const item = items.find(i => i.id === itemId);
      if (!item) return res.status(400).json({ error: 'Item not found in your inventory.' });

      const updateFields = {};
      if (item.item_type === 'weapon') {
        const weaponSlot = slot || 'primary';
        if (weaponSlot === 'primary') {
          updateFields.primary_weapon_id = item.id;
        } else {
          updateFields.secondary_weapon_id = item.id;
        }
      } else if (item.item_type === 'armor') {
        if (item.slot === 'head') updateFields.head_id = item.id;
        else if (item.slot === 'chest') updateFields.chest_id = item.id;
        else if (item.slot === 'arms') updateFields.arms_id = item.id;
        else if (item.slot === 'legs') updateFields.legs_id = item.id;
      } else if (item.item_type === 'accessory') {
        if (item.slot === 'pendant') updateFields.pendant_id = item.id;
        else if (item.slot === 'disc') updateFields.disc_id = item.id;
        else if (item.slot === 'ring') updateFields.ring_id = item.id;
      } else {
        return res.status(400).json({ error: 'This item type cannot be equipped.' });
      }

      updatePlayer(userId, updateFields);
      res.json({ success: true, message: `Successfully equipped ${item.name}!`, equipped: updateFields });
    } catch (e) {
      console.error('❌ Equip Gear Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Unequip item slot from Web
  app.post('/api/user/game/unequip', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { slot } = req.body;

      if (!slot) return res.status(400).json({ error: 'Slot selection is required.' });

      const { getPlayer, updatePlayer } = await import('../game/database/db.js');
      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'No player character found.' });

      const updateFields = {};
      if (slot === 'primary') updateFields.primary_weapon_id = null;
      else if (slot === 'secondary') updateFields.secondary_weapon_id = null;
      else if (slot === 'head') updateFields.head_id = null;
      else if (slot === 'chest') updateFields.chest_id = null;
      else if (slot === 'arms') updateFields.arms_id = null;
      else if (slot === 'legs') updateFields.legs_id = null;
      else if (slot === 'pendant') updateFields.pendant_id = null;
      else if (slot === 'disc') updateFields.disc_id = null;
      else if (slot === 'ring') updateFields.ring_id = null;
      else return res.status(400).json({ error: 'Invalid slot name.' });

      updatePlayer(userId, updateFields);
      res.json({ success: true, message: `Successfully unequipped gear from ${slot} slot!` });
    } catch (e) {
      console.error('❌ Unequip Gear Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Purchase items from Town Merchant from Web
  app.post('/api/user/game/shop/buy', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { item } = req.body;

      if (!item) return res.status(400).json({ error: 'Item selection is required.' });

      const { getPlayer, updatePlayer, createItem } = await import('../game/database/db.js');
      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'No character found. Start your journey first!' });

      let cost = 0;
      let itemFields = {};

      if (item === 'potion') {
        cost = 100;
        itemFields = {
          id: 'con_' + Math.random().toString(36).substring(2, 9),
          item_type: 'consumable',
          name: 'Panacea Potion',
          rarity: 'Uncommon',
          quantity: 1,
          description: 'Restores 100 HP in combat.'
        };
      } else if (item === 'stone') {
        cost = 250;
        itemFields = {
          id: 'mat_' + Math.random().toString(36).substring(2, 9),
          item_type: 'material',
          name: 'Attunement Stone',
          rarity: 'Rare',
          quantity: 1,
          description: 'Used to tune stat attributes.'
        };
      } else if (item === 'iron') {
        cost = 400;
        itemFields = {
          id: 'mat_' + Math.random().toString(36).substring(2, 9),
          item_type: 'material',
          name: 'Ebon Iron',
          rarity: 'Rare',
          quantity: 1,
          description: 'Used to upgrade Mystic Skills.'
        };
      } else {
        return res.status(400).json({ error: 'Invalid item selection.' });
      }

      if (player.gold < cost) {
        return res.status(400).json({ error: `Insufficient coins. This item costs ${cost} coins, you only have ${player.gold}.` });
      }

      createItem(userId, itemFields);
      updatePlayer(userId, { gold: player.gold - cost });

      res.json({ success: true, message: `Successfully purchased ${itemFields.name}! Expended ${cost} Coins.`, goldLeft: player.gold - cost });
    } catch (e) {
      console.error('❌ Shop Purchase Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Join/Leave a sect from Web
  app.post('/api/user/game/sect', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { sectName } = req.body;

      if (!sectName) return res.status(400).json({ error: 'Sect name is required.' });

      const { getPlayer, updatePlayer } = await import('../game/database/db.js');
      const { SECTS } = await import('../game/core/sects.js');

      if (!SECTS[sectName]) return res.status(400).json({ error: 'Invalid sect name.' });

      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'No character found. Start your journey first!' });

      updatePlayer(userId, { sect: sectName });
      res.json({ success: true, message: `You have aligned with the **${sectName}** sect!`, sect: sectName });
    } catch (e) {
      console.error('❌ Sect Join Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Crafting items from Web
  app.post('/api/user/game/craft', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { recipe } = req.body;

      if (!recipe) return res.status(400).json({ error: 'Recipe selection is required.' });

      const { getPlayer, updatePlayer, createItem } = await import('../game/database/db.js');
      const player = getPlayer(userId);
      if (!player) return res.status(400).json({ error: 'No character found. Start your journey first!' });

      let cost = 0;
      let itemFields = {};

      if (recipe === 'attunement_stone') {
        cost = 200;
        if (player.gold < cost) return res.status(400).json({ error: `Insufficient coins. Required: ${cost}, Available: ${player.gold}` });

        itemFields = {
          id: 'mat_' + Math.random().toString(36).substring(2, 9),
          item_type: 'material',
          name: 'Attunement Stone',
          rarity: 'Rare',
          quantity: 1,
          description: 'Used to tune stat attributes on Epic and Legendary weapons.'
        };
      } else if (recipe === 'talisman') {
        if (player.career !== 'Scholar') return res.status(400).json({ error: 'Only players on the Scholar career path can craft talismans.' });
        cost = 150;
        if (player.gold < cost) return res.status(400).json({ error: `Insufficient coins. Required: ${cost}, Available: ${player.gold}` });

        itemFields = {
          id: 'con_' + Math.random().toString(36).substring(2, 9),
          item_type: 'consumable',
          name: 'Talisman of Defense',
          rarity: 'Rare',
          quantity: 1,
          description: 'A magical ward that reduces incoming damage by 50% for 2 turns.'
        };
      } else if (recipe === 'potion') {
        if (player.career !== 'Healer') return res.status(400).json({ error: 'Only players on the Healer career path can craft potions.' });
        cost = 100;
        if (player.gold < cost) return res.status(400).json({ error: `Insufficient coins. Required: ${cost}, Available: ${player.gold}` });

        itemFields = {
          id: 'con_' + Math.random().toString(36).substring(2, 9),
          item_type: 'consumable',
          name: 'Panacea Potion',
          rarity: 'Uncommon',
          quantity: 1,
          description: 'Restores 100 HP instantly in combat.'
        };
      } else {
        return res.status(400).json({ error: 'Invalid recipe selection.' });
      }

      createItem(userId, itemFields);
      updatePlayer(userId, { gold: player.gold - cost });

      res.json({ success: true, message: `Crafted a ${itemFields.name}! Expended ${cost} Coins.`, goldLeft: player.gold - cost });
    } catch (e) {
      console.error('❌ Crafting Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });


  // GET Command Logs (Audit history) filtered by Guild for Server Admins
  app.get('/api/guild/:guildId/commands', requireGuildAccess, async (req, res) => {
    try {
      const { guildId } = req.params;
      const limit = parseInt(req.query.limit) || 100;
      const offset = parseInt(req.query.offset) || 0;
      const search = (req.query.search || '').trim();

      let queryStr = `
        SELECT command_name, user_id, username, execution_time, success, error_message, timestamp 
        FROM command_history 
        WHERE guild_id = ?
      `;
      const args = [guildId];

      if (search) {
        queryStr += ` AND (command_name LIKE ? OR username LIKE ? OR user_id LIKE ?)`;
        const wild = `%${search}%`;
        args.push(wild, wild, wild);
      }

      queryStr += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`;
      args.push(limit, offset);

      const history = await memoryAll(queryStr, args);
      res.json({ success: true, history });
    } catch (e) {
      console.error('❌ Get Guild Command Logs Error:', e);
      res.status(500).json({ error: 'Failed to retrieve command logs.' });
    }
  });

  // Admin clear vacation status for a member
  app.post('/api/guild/:guildId/vacation/clear', requireGuildAccess, async (req, res) => {
    try {
      const { guildId } = req.params;
      const { targetUserId } = req.body;

      if (!targetUserId) return res.status(400).json({ error: 'Target user ID is required.' });

      const { clearVacationStatus } = await import('../database/db.js');

      // Clear vacation status in database, marking it as admin cleared
      const updatedProfile = clearVacationStatus(targetUserId, req.user.username, true);

      // Mirror to Discord asynchronously — the clear is already committed.
      if (clientInstance) {
        botBridge.syncMemberProfile(targetUserId);
        eventBus.emit(Events.VACATION_ENDED, { userId: targetUserId, guildId });
      }

      res.json({ success: true, message: `Successfully cleared vacation status for member.`, profile: updatedProfile });
    } catch (e) {
      console.error('❌ Admin Clear Vacation Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });


  app.use('/api/user/chat', requireAuth, requireAiFeature);

  // DM channel ids are stable for the lifetime of a user, so cache the
  // fetch+createDM result. This keeps two Discord round-trips off the critical
  // path of every chat request. The mapping never goes stale, so no TTL.
  const chatChannelCache = new Map();
  async function resolveUserChatChannel(userId) {
    const cached = chatChannelCache.get(userId);
    if (cached) return cached;
    if (clientInstance) {
      try {
        const discordUser = await clientInstance.users.fetch(userId);
        if (!discordUser) return `web-chat-${userId}`;
        const dmChannel = await discordUser.createDM();
        chatChannelCache.set(userId, dmChannel.id);
        return dmChannel.id;
      } catch (e) {
        console.warn(`[Dashboard Chat] Failed to fetch DM channel for ${userId}:`, e.message);
      }
    }
    return `web-chat-${userId}`;
  }

  // Web Chat with MoonStomper Bot (SSE Streaming)
  app.post('/api/user/chat', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { message, model } = req.body;

      if (!message || !message.trim()) {
        return res.status(400).json({ error: 'Message cannot be empty' });
      }

      // Check if user is an active Groq API contributor
      const contributorKeys = await memoryGet("SELECT COUNT(*) as count FROM contributed_keys WHERE owner_id = ? AND status = 'ACTIVE'", [userId]);
      const isContributor = (userId === OWNER_ID) || (contributorKeys && contributorKeys.count > 0);

      // Only allow contributors to select custom models
      const requestedModel = (isContributor && model) ? model : null;

      const channelId = await resolveUserChatChannel(userId);
      const historyRows = await memoryAll(`
        SELECT role, content 
        FROM chat_history 
        WHERE channel_id = ? 
        ORDER BY timestamp DESC 
        LIMIT 10
      `, [channelId]);
      const history = historyRows.reverse().map(msg => ({
        role: msg.role,
        content: msg.content
      }));

      // Set SSE Headers
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      console.log(`[Web Chat Stream] Received message from ${username}. Model: ${requestedModel || 'default'}. Starting streaming generation...`);
      const startTime = Date.now();

      const response = await generateChatStreamResponse(
        userId,
        { username, displayName: username },
        channelId,
        message,
        history,
        'Web Dashboard',
        null,
        (chunk) => {
          res.write(`data: ${JSON.stringify({ type: 'chunk', text: chunk })}\n\n`);
        },
        requestedModel
      );

      const timeTaken = ((Date.now() - startTime) / 1000).toFixed(2);
      console.log(`[Web Chat Stream] Generation completely finished in ${timeTaken} seconds.`);

      // Post-stream database writes
      const now = Date.now();
      await memoryRun(`
        INSERT INTO chat_history (channel_id, user_id, username, role, content, timestamp, model_used, category)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [channelId, userId, username, 'user', message, now - 1000, response.modelUsed || 'groq', response.category || 'general']);
      await memoryRun(`
        INSERT INTO chat_history (channel_id, user_id, username, role, content, timestamp, model_used, category)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [channelId, userId, 'MoonStomper', 'assistant', response.text, now, response.modelUsed || 'groq', response.category || 'general']);

      if (clientInstance) {
        // Profile nameplate mirroring is state, not an event — coalesce per user
        // so a burst of chat messages produces one sync, not one per message.
        botBridge.syncMemberProfile(userId);
      }

      res.write(`data: ${JSON.stringify({ type: 'done', reply: response.text, modelUsed: response.modelUsed })}\n\n`);
      res.end();
    } catch (e) {
      console.error('❌ Web Chat Stream Error:', e);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Operation failed' });
      } else {
        res.write(`data: ${JSON.stringify({ type: 'error', error: 'Operation failed' })}\n\n`);
        res.end();
      }
    }
  });

  // Get Web Chat History
  app.get('/api/user/chat/history', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const channelId = await resolveUserChatChannel(userId);
      const history = await memoryAll(`
        SELECT role, content, timestamp, model_used 
        FROM chat_history 
        WHERE channel_id = ? 
        ORDER BY timestamp ASC
      `, [channelId]);

      // Check if user is an active Groq API contributor
      const contributorKeys = await memoryGet("SELECT COUNT(*) as count FROM contributed_keys WHERE owner_id = ? AND status = 'ACTIVE'", [userId]);
      const isContributor = (userId === OWNER_ID) || (contributorKeys && contributorKeys.count > 0);

      // Get list of supported models from groqChat.js (fail-safe)
      let TEXT_MODEL_CHAIN = [];
      try {
        const groqModule = await import('../utils/groqChat.js');
        TEXT_MODEL_CHAIN = groqModule.TEXT_MODEL_CHAIN || [];
      } catch (importErr) {
        console.warn('[Chat History] Could not import groqChat.js:', importErr.message);
      }

      // Filter out models with extremely low requests per day (e.g., 250 RPD)
      const lowLimitModels = [
        'groq/compound',
        'groq/compound-mini'
      ];
      const dashboardModels = TEXT_MODEL_CHAIN.filter(m => !lowLimitModels.includes(m));

      res.json({ 
        success: true, 
        history,
        isContributor,
        models: dashboardModels
      });
    } catch (e) {
      console.error('Error fetching chat history:', e);
      res.status(500).json({ error: 'Failed to load chat history' });
    }
  });

  // Clear Web Chat History
  app.post('/api/user/chat/clear', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const channelId = await resolveUserChatChannel(userId);
      await memoryRun('DELETE FROM chat_history WHERE channel_id = ?', [channelId]);
      res.json({ success: true, message: 'Chat history cleared' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to clear chat history' });
    }
  });

  app.get('/api/user/memory', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const row = await memoryGet('SELECT facts, updated_at FROM user_memories WHERE user_id = ?', [userId]);
      if (!row) return res.json({ memories: [], updatedAt: null });
      let memories = [];
      try { memories = JSON.parse(row.facts); } catch (e) {}
      res.json({ memories: Array.isArray(memories) ? memories : [], updatedAt: row.updated_at });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load memories' });
    }
  });

  app.get('/api/user/keys', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const keys = await memoryAll('SELECT key_id, provider, status, requests_helped, tokens_contributed, added_at FROM contributed_keys WHERE owner_id = ?', [userId]);

      // If this is the bot owner, also append the default env key if configured
      if (userId === OWNER_ID && process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'YOUR_GROQ_API_KEY_HERE') {
        const envKeyExists = keys.some(k => k.key_id === 'DEFAULT');
        if (!envKeyExists) {
          keys.unshift({
            key_id: 'DEFAULT',
            provider: 'groq (System Env)',
            status: 'ACTIVE',
            requests_helped: 0,
            tokens_contributed: 0,
            added_at: Date.now()
          });
        }
      }
      res.json({ keys });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load keys' });
    }
  });

  app.post('/api/user/keys/submit', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { apiKey, provider } = req.body;

      const { validateAndSaveKey } = await import('../services/keyService.js');
      const result = await validateAndSaveKey(userId, username, apiKey);
      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }

      res.json({ success: true, keyId: result.keyId });
    } catch (e) {
      console.error('❌ Error submitting key:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.post('/api/user/keys/toggle', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { keyId, status } = req.body;

      if (!keyId || !status) {
        return res.status(400).json({ error: 'Missing keyId or status.' });
      }

      if (status !== 'ACTIVE' && status !== 'DISABLED') {
        return res.status(400).json({ error: 'Invalid status value. Must be ACTIVE or DISABLED.' });
      }

      const result = await memoryRun('UPDATE contributed_keys SET status = ? WHERE key_id = ? AND owner_id = ?', [status, keyId, userId]);
      if (result.changes > 0) {
        invalidateTursoCache('contributed_keys');
        res.json({ success: true });
      } else {
        res.status(400).json({ error: 'Failed to update key status. You might not be the owner.' });
      }
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.delete('/api/user/keys/:keyId', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { keyId } = req.params;

      if (!keyId) {
        return res.status(400).json({ error: 'Missing keyId.' });
      }

      const result = await memoryRun('DELETE FROM contributed_keys WHERE key_id = ? AND owner_id = ?', [keyId, userId]);
      if (result.changes > 0) {
        invalidateTursoCache('contributed_keys');
        res.json({ success: true });
      } else {
        res.status(400).json({ error: 'Failed to delete key. You might not be the owner.' });
      }
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.get('/api/user/commands', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const history = await memoryAll('SELECT command_name, execution_time, success, error_message, timestamp FROM command_history WHERE user_id = ? ORDER BY timestamp DESC LIMIT 50', [userId]);
      const totals = await memoryGet('SELECT COUNT(*) as total, SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) as successes FROM command_history WHERE user_id = ?', [userId]);
      const topCommands = await memoryAll('SELECT command_name, COUNT(*) as count FROM command_history WHERE user_id = ? GROUP BY command_name ORDER BY count DESC LIMIT 5', [userId]);
      res.json({ history, totals, topCommands });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load command history' });
    }
  });

  // Lookup user names from DB or Discord cache
  app.get('/api/users/names', requireAuth, async (req, res) => {
    try {
      const ids = (req.query.ids || '').split(',').map(id => id.trim()).filter(Boolean);
      if (ids.length === 0) return res.json({});

      const mapping = {};
      const missingIds = [];

      // 1. Resolve from local database profiles
      const placeholders = ids.map(() => '?').join(',');
      const rows = await memoryAll(`SELECT user_id, username FROM profiles WHERE user_id IN (${placeholders})`, ids);
      for (const row of rows) {
        mapping[row.user_id] = row.username;
      }

      for (const id of ids) {
        if (!mapping[id]) {
          missingIds.push(id);
        }
      }

      // 2. Resolve from Discord client cache or API
      if (clientInstance && missingIds.length > 0) {
        for (const id of missingIds) {
          try {
            const cachedUser = clientInstance.users.cache.get(id);
            if (cachedUser) {
              mapping[id] = cachedUser.tag || cachedUser.username;
            } else {
              const fetchedUser = await clientInstance.users.fetch(id).catch(() => null);
              if (fetchedUser) {
                mapping[id] = fetchedUser.tag || fetchedUser.username;
              }
            }
          } catch (err) {
            // ignore fetch failures
          }
        }
      }

      // 3. Fallback for any remaining unresolved IDs to prevent repeated queries
      for (const id of ids) {
        if (!mapping[id]) {
          mapping[id] = `User-${id.slice(-4)}`;
        }
      }

      res.json(mapping);
    } catch (e) {
      console.error('❌ User Lookup Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // ── Server Admin Tier (scoped to managed guilds) ─────────────────────────

  app.get('/api/my-guilds', requireServerAdmin, async (req, res) => {
    try {
      const { role, managedGuilds } = req.user;
      const guildIds = role === 'owner'
        ? (await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'")).map(r => r.guild_id)
        : managedGuilds;

      const list = await Promise.all(guildIds.map(async guildId => {
        const appRow = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]);
        const guild = clientInstance?.guilds?.cache?.get(guildId);
        return {
          id: guildId,
          name: guild ? guild.name : (appRow?.guild_name || 'Unknown'),
          icon: guild?.iconURL() || null,
          memberCount: guild?.memberCount || 0,
          status: appRow?.status || 'unknown',
          modules: appRow ? JSON.parse(appRow.modules) : {},
          joinedAt: guild?.joinedAt || null,
          ownerId: guild?.ownerId || null
        };
      }));

      res.json(list);
    } catch (e) {
      res.status(500).json({ error: 'Failed to retrieve guilds' });
    }
  });

  app.get('/api/guild/:guildId/overview', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const cacheKey = `overview_${guildId}`;
      const cached = guildCache.get(cacheKey);
      if (cached) return res.json(cached);

      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const appRow = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]) || { status: 'unapproved', modules: '{}', guild_name: guild?.name || 'Unknown' };

      const guildConfig = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let config = {};
      try { config = guildConfig ? JSON.parse(guildConfig.config_data) : {}; } catch (e) {}

      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const cmdStats = await memoryGet('SELECT COUNT(*) as total, SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) as successes FROM command_history WHERE guild_id = ? AND timestamp >= ?', [guildId, sevenDaysAgo]);

      const vacationRows = await memoryAll("SELECT user_id FROM profiles WHERE json_extract(profile_data, '$.vacation.on_vacation') = 1");
      const vacationCount = guild ? vacationRows.filter(r => guild.members.cache.has(r.user_id)).length : vacationRows.length;
      const memberCount = guild?.memberCount || 0;

      const data = {
        guild: {
          id: guildId,
          name: guild?.name || appRow.guild_name,
          icon: guild?.iconURL() || null,
          memberCount: guild?.memberCount || 0,
          ownerId: guild?.ownerId || null,
          joinedAt: guild?.joinedAt || null
        },
        approval: {
          status: appRow.status,
          modules: JSON.parse(appRow.modules),
          approvedBy: appRow.approved_by
        },
        config,
        stats: {
          commandsLast7d: cmdStats?.total || 0,
          commandSuccessRate: cmdStats?.total ? Math.round((cmdStats.successes / cmdStats.total) * 100) : 100,
          vacationingMembers: vacationCount || 0,
          registeredMembers: memberCount || 0
        }
      };
      
      guildCache.set(cacheKey, data);
      res.json(data);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to load guild overview' });
    }
  });

  app.get('/api/guild/:guildId/settings', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const approval = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]) || { status: 'unapproved', modules: '{}', guild_name: guild?.name || 'Unknown' };
      const confRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let config = {};
      try { config = confRow ? JSON.parse(confRow.config_data) : {}; } catch (e) {}
      res.json({
        guildId,
        status: approval.status,
        modules: JSON.parse(approval.modules),
        config: {
          leave_channel_id: config.leave_channel_id || '',
          prefix: config.prefix || '!',
          language: config.language || 'en',
          welcomeChannel: config.welcomeChannel || '',
          logChannel: config.logChannel || '',
          welcomeMessage: config.welcomeMessage || 'Welcome {user} to the server!',
          groq_api_key: config.groq_api_key || '',
          module_requests: config.module_requests || []
        }
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load settings' });
    }
  });

  app.post('/api/guild/:guildId/settings', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const { modules, config, status } = req.body;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);
      
      if (status && req.user.role === 'owner') {
        const current = await memoryGet('SELECT status, modules FROM guild_approval WHERE guild_id = ?', [guildId]);
        if (current) {
          await memoryRun('UPDATE guild_approval SET status = ?, updated_at = ? WHERE guild_id = ?', [status, Date.now(), guildId]);
        } else {
          await memoryRun('INSERT INTO guild_approval (guild_id, guild_name, status, modules, updated_at) VALUES (?, ?, ?, ?, ?)', [guildId, guild?.name || 'Unknown', status, '{}', Date.now()]);
        }
      }

      if (modules) {
        let finalModules = { ...modules };
        if (req.user.role !== 'owner') {
          const existingRow = await memoryGet('SELECT modules FROM guild_approval WHERE guild_id = ?', [guildId]);
          let existingModules = {};
          if (existingRow) {
            try { existingModules = JSON.parse(existingRow.modules); } catch(e) {}
          }
          finalModules = {
            ...modules,
            game: existingModules.game || false,
            ai: existingModules.ai || false
          };
        } else {
          // Bot Owner is saving modules: clear any pending requests for the modules they interacted with
          const currentConfRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
          let currentConf = {};
          try { if (currentConfRow) currentConf = JSON.parse(currentConfRow.config_data); } catch (e) {}
          
          if (currentConf.module_requests && currentConf.module_requests.length > 0) {
            currentConf.module_requests = [];
            await memoryRun(`
              INSERT INTO guild_config (guild_id, config_data, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(guild_id) DO UPDATE SET config_data = excluded.config_data, updated_at = excluded.updated_at
            `, [guildId, JSON.stringify(currentConf), Date.now()]);
            clearDbCaches();
          }
        }

        const current = await memoryGet('SELECT modules FROM guild_approval WHERE guild_id = ?', [guildId]);
        if (current) {
          await memoryRun('UPDATE guild_approval SET modules = ?, updated_at = ? WHERE guild_id = ?', [JSON.stringify(finalModules), Date.now(), guildId]);
        } else {
          await memoryRun('INSERT INTO guild_approval (guild_id, guild_name, status, modules, updated_at) VALUES (?, ?, ?, ?, ?)', [guildId, guild?.name || 'Unknown', 'pending', JSON.stringify(finalModules), Date.now()]);
        }
      }
      if (config) {
        import('../services/guildService.js').then(({ updateGuildSettings }) => {
          updateGuildSettings(guildId, config);
        });
      }
      res.json({ success: true, message: 'Settings saved successfully!' });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  });

  app.post('/api/guild/:guildId/request-module', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const { moduleKey, moduleLabel } = req.body;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);
      
      // Store the request in guild_config
      const currentConfRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let currentConf = {};
      try { if (currentConfRow) currentConf = JSON.parse(currentConfRow.config_data); } catch (e) {}
      
      const moduleRequests = currentConf.module_requests || [];
      if (!moduleRequests.includes(moduleKey)) {
        moduleRequests.push(moduleKey);
      }
      currentConf.module_requests = moduleRequests;
      
      await memoryRun(`
        INSERT INTO guild_config (guild_id, config_data, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET config_data = excluded.config_data, updated_at = excluded.updated_at
      `, [guildId, JSON.stringify(currentConf), Date.now()]);
      clearDbCaches();

      const ownerUser = clientInstance ? await clientInstance.users.fetch(OWNER_ID).catch(() => null) : null;
      
      const requestMessage = 
        `🔔 **MODULE ACCESS REQUEST**\n\n` +
        `**Server Admin:** <@${req.user.id}> (${req.user.username})\n` +
        `**Server:** ${guild?.name || 'Unknown'}\n` +
        `**Server ID:** \`${guildId}\`\n\n` +
        `They are requesting access to the **${moduleLabel}** module for their server.\n` +
        `You can approve this request directly from the Dashboard Modules page!`;

      if (ownerUser) await ownerUser.send({ content: requestMessage }).catch(() => {});
      res.json({ success: true, message: 'Request sent successfully!' });
    } catch (e) {
      console.error("Failed to send module request to owner:", e);
      res.status(500).json({ error: 'Failed to send request' });
    }
  });

  app.post('/api/guild/:guildId/resolve-module-request', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const { moduleKey, approve } = req.body;
    
    if (req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    try {
      // Clear the request
      const currentConfRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let currentConf = {};
      try { if (currentConfRow) currentConf = JSON.parse(currentConfRow.config_data); } catch (e) {}
      
      if (currentConf.module_requests) {
        currentConf.module_requests = currentConf.module_requests.filter(k => k !== moduleKey);
        await memoryRun(`
          INSERT INTO guild_config (guild_id, config_data, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(guild_id) DO UPDATE SET config_data = excluded.config_data, updated_at = excluded.updated_at
        `, [guildId, JSON.stringify(currentConf), Date.now()]);
      }

      // Update approval if approved
      const approval = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]);
      if (approval) {
        const modules = JSON.parse(approval.modules);
        modules[moduleKey] = approve;
        await memoryRun('UPDATE guild_approval SET modules = ?, updated_at = ? WHERE guild_id = ?', [JSON.stringify(modules), Date.now(), guildId]);
      }
      
      clearDbCaches();
      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to resolve request' });
    }
  });

  app.get('/api/guild/:guildId/members', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const vacRows = await memoryAll(`
        SELECT user_id, username, profile_data, updated_at FROM profiles
        WHERE json_extract(profile_data, '$.vacation.on_vacation') = 1
           OR json_extract(profile_data, '$.leave_status.on_leave') = 1
      `);

      const members = vacRows
        .filter(row => !guild || guild.members.cache.has(row.user_id))
        .map(row => {
        let profile = {};
        try { profile = JSON.parse(row.profile_data); } catch (e) {}
        return {
          userId: row.user_id,
          username: row.username,
          avatar: guild?.members?.cache?.get(row.user_id)?.user?.displayAvatarURL() || null,
          vacation: profile.vacation || {},
          leaveStatus: profile.leave_status || {},
          onVacation: profile.vacation?.on_vacation || false,
          onLeave: profile.leave_status?.on_leave || false,
          updatedAt: row.updated_at
        };
      });
      res.json({ members });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to load members' });
    }
  });

  app.get('/api/guild/:guildId/analytics', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const totals = await memoryGet(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) as successCount,
               SUM(CASE WHEN success=0 THEN 1 ELSE 0 END) as failCount
        FROM command_history WHERE guild_id = ?
      `, [guildId]);

      const todayStart = new Date().setHours(0, 0, 0, 0);
      const todayTotal = await memoryGet('SELECT COUNT(*) as cnt FROM command_history WHERE guild_id = ? AND timestamp >= ?', [guildId, todayStart]);

      const mostUsed = await memoryAll(`
        SELECT command_name, COUNT(*) as count, AVG(execution_time) as avgTime,
               SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) * 100.0 / COUNT(*) as successRate
        FROM command_history WHERE guild_id = ?
        GROUP BY command_name ORDER BY count DESC LIMIT 10
      `, [guildId]);

      const last7Days = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        d.setHours(0, 0, 0, 0);
        last7Days.push({
          date: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
          timestampStart: d.getTime(),
          timestampEnd: d.getTime() + 86400000
        });
      }

      const dailyActivity = await Promise.all(last7Days.map(async day => {
        const row = await memoryGet(`
          SELECT COUNT(*) as total, SUM(CASE WHEN success=0 THEN 1 ELSE 0 END) as fails
          FROM command_history WHERE guild_id = ? AND timestamp >= ? AND timestamp < ?
        `, [guildId, day.timestampStart, day.timestampEnd]);
        return { label: day.date, total: row?.total || 0, fails: row?.fails || 0 };
      }));

      const topUsers = await memoryAll(`
        SELECT username, user_id, COUNT(*) as count, MAX(timestamp) as lastUsed
        FROM command_history WHERE guild_id = ?
        GROUP BY user_id ORDER BY count DESC LIMIT 10
      `, [guildId]);

      res.json({
        total: totals?.total || 0,
        successRate: totals?.total ? Math.round((totals.successCount / totals.total) * 100) : 100,
        failures: totals?.failCount || 0,
        today: todayTotal?.cnt || 0,
        mostUsed,
        dailyActivity,
        topUsers
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
  });

  // ── Bot Owner Global APIs ────────────────────────────────────────────────

  // ── Bot Owner: Contributed Keys Management ─────────────────────────────
  app.get('/api/owner/keys', requireOwner, async (req, res) => {
    try {
      const keys = await memoryAll(`
        SELECT key_id as id, owner_id, owner_username, provider, status,
               requests_helped, added_at as created_at,
               CASE WHEN LENGTH(api_key) > 8
                 THEN SUBSTR(api_key, 1, 4) || '****' || SUBSTR(api_key, -4)
                 ELSE '****'
               END as key_hint
        FROM contributed_keys
        ORDER BY added_at DESC
      `);
      res.json({ success: true, keys });
    } catch (e) {
      console.error('Error fetching contributed keys:', e);
      res.status(500).json({ error: 'Failed to fetch keys' });
    }
  });

  app.post('/api/owner/keys/:keyId/revoke', requireOwner, async (req, res) => {
    try {
      const { keyId } = req.params;
      await memoryRun("UPDATE contributed_keys SET status = 'REVOKED' WHERE key_id = ?", [keyId]);
      res.json({ success: true, message: 'Key revoked successfully.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to revoke key' });
    }
  });

  app.post('/api/owner/keys/:keyId/restore', requireOwner, async (req, res) => {
    try {
      const { keyId } = req.params;
      await memoryRun("UPDATE contributed_keys SET status = 'ACTIVE' WHERE key_id = ?", [keyId]);
      res.json({ success: true, message: 'Key restored successfully.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to restore key' });
    }
  });



  app.get('/api/bot/status', requireOwner, async (req, res) => {
    try {
      const totalGuilds = clientInstance?.guilds?.cache?.size || 0;
      const totalMembers = clientInstance?.guilds?.cache ? clientInstance.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0) : 0;
      const totalChannels = clientInstance?.channels?.cache?.size || 0;
      let maintenanceMode = false;
      try {
        const mRow = await memoryGet("SELECT stat_value FROM system_stats WHERE stat_key = 'maintenance_mode'");
        maintenanceMode = mRow ? mRow.stat_value === 'true' : false;
      } catch (e) {}
      res.json({
        status: clientInstance ? 'online' : 'standalone',
        botUser: clientInstance?.user ? {
          username: clientInstance.user.username,
          avatar: clientInstance.user.displayAvatarURL(),
          id: clientInstance.user.id
        } : { username: 'MoonStomper', avatar: null, id: '0' },
        uptime: Math.round(process.uptime()),
        ping: clientInstance?.ws?.ping != null ? Number(clientInstance.ws.ping) : 0,
        version: '1.0.0',
        environment: process.env.NODE_ENV || 'production',
        hosting: process.env.BOT_ROLE === 'PRIMARY' ? 'Wispbyte Primary' : 'Wispbyte Secondary',
        shards: { current: 0, total: 1 },
        counts: { guilds: totalGuilds, members: totalMembers, channels: totalChannels },
        state: getBotState(),
        dbMode: getDbMode(),
        standaloneTursoMode: isStandaloneTursoMode(),
        maintenanceMode
      });
    } catch (err) {
      console.error('[/api/bot/status] ERROR:', err);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.get('/api/bot/analytics', requireOwner, async (req, res) => {
    try {
      const totals = await memoryGet(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) as successCount,
               SUM(CASE WHEN success=0 THEN 1 ELSE 0 END) as failCount
        FROM command_history
      `);

      const todayStart = new Date().setHours(0, 0, 0, 0);
      const todayTotal = await memoryGet('SELECT COUNT(*) as cnt FROM command_history WHERE timestamp >= ?', [todayStart]);

      const mostUsed = await memoryAll(`
        SELECT command_name, COUNT(*) as count, AVG(execution_time) as avgTime,
               SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) * 100.0 / COUNT(*) as successRate
        FROM command_history GROUP BY command_name ORDER BY count DESC LIMIT 10
      `);

      const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      const last7Days = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        d.setHours(0, 0, 0, 0);
        const label = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
        last7Days.push({ date: label, timestampStart: d.getTime(), timestampEnd: d.getTime() + 86400000 });
      }

      const failuresHistory = await Promise.all(last7Days.map(async day => {
        const row = await memoryGet(`
          SELECT SUM(CASE WHEN success=0 THEN 1 ELSE 0 END) as fails, COUNT(*) as total
          FROM command_history WHERE timestamp >= ? AND timestamp < ?
        `, [day.timestampStart, day.timestampEnd]);
        return { label: day.date, fails: row?.fails || 0, total: row?.total || 0 };
      }));

      const topUsers = await memoryAll(`
        SELECT username, user_id, COUNT(*) as count, MAX(timestamp) as lastUsed
        FROM command_history GROUP BY user_id ORDER BY count DESC LIMIT 10
      `);

      res.json({
        total: totals?.total ? Number(totals.total) : 0,
        successRate: totals?.total ? Math.round((Number(totals.successCount) / Number(totals.total)) * 100) : 100,
        failures: totals?.failCount ? Number(totals.failCount) : 0,
        today: todayTotal?.cnt ? Number(todayTotal.cnt) : 0,
        mostUsed: mostUsed.map(c => ({ ...c, count: Number(c.count), avgTime: Number(c.avgTime), successRate: Number(c.successRate) })),
        failuresHistory: failuresHistory.map(h => ({ ...h, fails: Number(h.fails), total: Number(h.total) })),
        topUsers: topUsers.map(u => ({ ...u, count: Number(u.count), lastUsed: Number(u.lastUsed) }))
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
  });


  app.get('/api/servers', requireOwner, async (req, res) => {
    try {
      const approved = await memoryAll('SELECT * FROM guild_approval');
      const list = approved.map(appRow => {
        const guild = clientInstance?.guilds?.cache?.get(appRow.guild_id);
        
        let modulesObj = {};
        try {
          if (appRow.modules) modulesObj = JSON.parse(appRow.modules);
        } catch (parseErr) {
          console.error(`[API /api/servers] Failed to parse modules for guild ${appRow.guild_id}:`, parseErr.message);
        }

        return {
          id: appRow.guild_id,
          name: guild ? guild.name : appRow.guild_name,
          icon: (guild && typeof guild.iconURL === 'function') ? guild.iconURL() : null,
          memberCount: guild ? guild.memberCount : 0,
          status: appRow.status,
          modules: modulesObj,
          joinedAt: guild ? guild.joinedAt : null,
          ownerId: guild ? guild.ownerId : null
        };
      });
      res.json(list);
    } catch (e) {
      console.error('[API /api/servers] Error retrieving servers list:', e);
      res.status(500).json({ error: 'Failed to retrieve servers list' });
    }
  });


  app.get('/api/user/story', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { getPlayerStory, getStoryNode, createPlayerStory, getPlayer } = await import('../game/database/db.js');
      const { initCanonicalStoryline, preGenerateChoicesForNode } = await import('../game/story/storyEngine.js');
      
      await initCanonicalStoryline();
      
      let story;
      let player;
      let node;
      let historyNodes = [];

      if (isStandaloneTursoMode()) {
        const gClient = getGameClient();
        if (!gClient) return res.status(500).json({ error: 'Turso client not available.' });

        // Fetch player
        const playerRes = await gClient.execute({
          sql: 'SELECT * FROM players WHERE user_id = ?',
          args: [userId]
        });
        player = playerRes.rows[0];
        if (!player) {
          return res.json({ hasCharacter: false, exists: false });
        }

        // Fetch story
        const storyRes = await gClient.execute({
          sql: 'SELECT * FROM player_story WHERE user_id = ?',
          args: [userId]
        });
        story = storyRes.rows[0];

        if (!story) {
          // Create story in Turso Mode
          await gClient.execute({
            sql: `INSERT OR REPLACE INTO player_story (user_id, current_node_id, history_nodes, last_platform, updated_at)
                  VALUES (?, 'root', '[]', 'web', ?)`,
            args: [userId, Date.now()]
          });
          const newStoryRes = await gClient.execute({
            sql: 'SELECT * FROM player_story WHERE user_id = ?',
            args: [userId]
          });
          story = newStoryRes.rows[0];
        }

        if (!story) {
          return res.status(500).json({ error: 'Failed to find or create story progress in Turso Cloud' });
        }

        if (story) {
          const nodeRes = await gClient.execute({
            sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
            args: [story.current_node_id]
          });
          node = nodeRes.rows[0];
        }

        if (!node && story) {
          // If the node is not found in Turso, maybe canonical storylines need to be initialized in Turso.
          const nodeResRetry = await gClient.execute({
            sql: 'SELECT * FROM story_nodes WHERE node_id = ?',
            args: [story.current_node_id]
          });
          node = nodeResRetry.rows[0];
        }

        if (!node) return res.status(404).json({ error: 'Story node not found in Turso Cloud' });

        // Get story history node details
        const historyIds = JSON.parse(story.history_nodes || '[]');
        if (historyIds.length > 0) {
          const placeholders = historyIds.map(() => '?').join(',');
          const historyRes = await gClient.execute({
            sql: `SELECT * FROM story_nodes WHERE node_id IN (${placeholders})`,
            args: historyIds
          });
          historyNodes = historyRes.rows;
          historyNodes.sort((a, b) => a.depth - b.depth);
        }
      } else {
        story = getPlayerStory(userId);
        player = getPlayer(userId);
        if (!player) {
          return res.json({ hasCharacter: false, exists: false });
        }
        if (!story) {
          story = createPlayerStory(userId, 'root');
        }
        
        node = getStoryNode(story.current_node_id);
        if (!node) return res.status(404).json({ error: 'Story node not found' });
        
        // Get story history node details
        const historyIds = JSON.parse(story.history_nodes || '[]');
        if (historyIds.length > 0) {
          const placeholders = historyIds.map(() => '?').join(',');
          historyNodes = gameDb.prepare(`SELECT * FROM story_nodes WHERE node_id IN (${placeholders})`).all(...historyIds);
          // Sort historyNodes by depth so they order correctly in timeline
          historyNodes.sort((a, b) => a.depth - b.depth);
        }
      }
      
      // Trigger background pre-generation of choice branches
      await preGenerateChoicesForNode(node);
      
      res.json({
        success: true,
        player,
        current_node: {
          ...node,
          choices: JSON.parse(node.choices || '[]')
        },
        history: historyNodes.map(h => ({
          ...h,
          choices: JSON.parse(h.choices || '[]')
        }))
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to load story progress' });
    }
  });

  app.post('/api/user/story/action', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { action } = req.body;
      
      if (!action) return res.status(400).json({ error: 'Action is required' });
      
      const { progressStory } = await import('../game/story/storyEngine.js');
      const nextNode = await progressStory(userId, action);
      
      // Update last platform to 'web'
      const { updatePlayerStory } = await import('../game/database/db.js');
      updatePlayerStory(userId, { last_platform: 'web', updated_at: Date.now() });
      
      // Broadcast WebSocket update so other clients (or active sessions) can refresh
      broadcastWS({
        event: 'story_update',
        userId,
        nodeId: nextNode.node_id
      });
      
      res.json({
        success: true,
        node: {
          ...nextNode,
          choices: JSON.parse(nextNode.choices || '[]')
        }
      });
    } catch (e) {
      console.error("Story Action Error:", e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // ── Database APIs (owner only) ───────────────────────────────────────────

  app.get('/api/database/stats', requireOwner, async (req, res) => {
    if (isStandaloneTursoMode()) {
      try {
        const mClient = getMemoryClient();
        const gClient = getGameClient();
        if (!mClient || !gClient) {
          return res.status(500).json({ error: 'Turso clients not available.' });
        }
        const memoryTablesResult = await mClient.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        const gameTablesResult = await gClient.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        
        const memoryTables = memoryTablesResult.rows.map(row => row.name);
        const gameTables = gameTablesResult.rows.map(row => row.name);
        
        return res.json({
          dbType: 'Turso Cloud',
          connection: 'connected',
          memory: { size: 0, sizeLabel: 'Turso Cloud', tables: memoryTables },
          game: { size: 0, sizeLabel: 'Turso Cloud', tables: gameTables }
        });
      } catch (err) {
        console.error("Failed to fetch Turso stats:", err.message);
        return res.status(500).json({ error: 'Operation failed' });
      }
    }
    let memorySize = 0, gameSize = 0;
    try {
      const memoryPath = path.resolve(__dirname, '../database/memory.db');
      const gamePath = path.resolve(__dirname, '../game/database/game.db');
      memorySize = fs.existsSync(memoryPath) ? fs.statSync(memoryPath).size : 0;
      gameSize = fs.existsSync(gamePath) ? fs.statSync(gamePath).size : 0;
    } catch (e) {}
    const memoryTables = (await memoryAll("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).map(t => t.name);
    const gameTables = gameDb ? gameDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name) : [];
    res.json({ dbType: 'SQLite / Turso sync replica', connection: 'connected', memory: { size: memorySize, tables: memoryTables }, game: { size: gameSize, tables: gameTables } });
  });

  app.get('/api/database/tables/:dbType/:tableName', requireOwner, async (req, res) => {
    const { dbType, tableName } = req.params;
    if (dbType !== 'memory' && dbType !== 'game') return res.status(400).json({ error: 'Invalid database' });

    if (isStandaloneTursoMode()) {
      try {
        const client = dbType === 'game' ? getGameClient() : getMemoryClient();
        if (!client) return res.status(500).json({ error: 'Turso client not available.' });

        // Validate table name to prevent SQL Injection
        const tablesResult = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        const tables = tablesResult.rows.map(row => row.name);
        if (!tables.includes(tableName)) {
          return res.status(400).json({ error: 'Invalid table name' });
        }

        const colRes = await client.execute(`SELECT * FROM ${tableName} LIMIT 0`);
        const columns = colRes.columns;

        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.max(1, Math.min(100, parseInt(req.query.limit) || 10));
        const offset = (page - 1) * limit;
        const search = req.query.search || '';
        const sortBy = req.query.sortBy || '';
        const sortOrder = req.query.sortOrder === 'desc' ? 'DESC' : 'ASC';

        let query = `SELECT * FROM ${tableName}`;
        let countQuery = `SELECT COUNT(*) as cnt FROM ${tableName}`;
        const params = [];

        if (search && columns.length > 0) {
          const likeClauses = columns.map(col => `${col} LIKE ?`).join(' OR ');
          query += ` WHERE ${likeClauses}`;
          countQuery += ` WHERE ${likeClauses}`;
          for (let i = 0; i < columns.length; i++) params.push(`%${search}%`);
        }

        if (sortBy && columns.includes(sortBy)) {
          query += ` ORDER BY ${sortBy} ${sortOrder}`;
        }

        query += ` LIMIT ${limit} OFFSET ${offset}`;

        const rowsRes = await client.execute({ sql: query, args: params });
        const countRes = await client.execute({ sql: countQuery, args: params });

        const rows = rowsRes.rows;
        const totalRows = countRes.rows[0]?.cnt || 0;

        return res.json({
          columns,
          rows,
          totalRows,
          page,
          totalPages: Math.ceil(totalRows / limit)
        });
      } catch (e) {
        return res.status(500).json({ error: 'Operation failed' });
      }
    }

    if (dbType === 'game' && !gameDb) {
      return res.status(400).json({ error: 'Game database explorer is currently unavailable (Game module is missing).' });
    }

    const activeDb = dbType === 'game' ? gameDb : memoryDb;
    try {
      const tables = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name);
      if (!tables.includes(tableName)) return res.status(400).json({ error: 'Invalid table name' });
      const columns = activeDb.pragma(`table_info(${tableName})`).map(c => c.name);
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.max(1, Math.min(100, parseInt(req.query.limit) || 10));
      const offset = (page - 1) * limit;
      const search = req.query.search || '';
      const sortBy = req.query.sortBy || '';
      const sortOrder = req.query.sortOrder === 'desc' ? 'DESC' : 'ASC';
      let query = `SELECT * FROM ${tableName}`;
      let countQuery = `SELECT COUNT(*) as cnt FROM ${tableName}`;
      const params = [];
      if (search && columns.length > 0) {
        const likeClauses = columns.map(col => `${col} LIKE ?`).join(' OR ');
        query += ` WHERE ${likeClauses}`;
        countQuery += ` WHERE ${likeClauses}`;
        for (let i = 0; i < columns.length; i++) params.push(`%${search}%`);
      }
      if (sortBy && columns.includes(sortBy)) query += ` ORDER BY ${sortBy} ${sortOrder}`;
      query += ` LIMIT ${limit} OFFSET ${offset}`;
      const rows = activeDb.prepare(query).all(...params);
      const countResult = activeDb.prepare(countQuery).get(...params);
      res.json({ columns, rows, totalRows: countResult?.cnt || 0, page, totalPages: Math.ceil((countResult?.cnt || 0) / limit) });
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.get('/api/database/export/:dbType/:tableName', requireOwner, async (req, res) => {
    const { dbType, tableName } = req.params;
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    if (dbType !== 'memory' && dbType !== 'game') return res.status(400).send('Invalid db type');

    if (isStandaloneTursoMode()) {
      try {
        const client = dbType === 'game' ? getGameClient() : getMemoryClient();
        if (!client) return res.status(500).send('Turso client not available.');

        // Validate table name to prevent SQL Injection
        const tablesResult = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        const tables = tablesResult.rows.map(row => row.name);
        if (!tables.includes(tableName)) {
          return res.status(400).send('Invalid table name');
        }

        const rowsRes = await client.execute(`SELECT * FROM ${tableName}`);
        const rows = rowsRes.rows;

        if (format === 'json') {
          res.setHeader('Content-disposition', `attachment; filename=${tableName}_export_${Date.now()}.json`);
          res.setHeader('Content-type', 'application/json');
          return res.send(JSON.stringify(rows, null, 2));
        }

        const columns = rowsRes.columns;
        let csv = columns.join(',') + '\n';
        for (const row of rows) {
          csv += columns.map(col => {
            const val = row[col];
            if (val === null || val === undefined) return '';
            const strVal = typeof val === 'object' ? JSON.stringify(val) : String(val);
            return `"${strVal.replace(/"/g, '""')}"`;
          }).join(',') + '\n';
        }
        res.setHeader('Content-disposition', `attachment; filename=${tableName}_export_${Date.now()}.csv`);
        res.setHeader('Content-type', 'text/csv');
        return res.send(csv);
      } catch (err) {
        return res.status(500).send('Export failed');
      }
    }

    const activeDb = dbType === 'game' ? gameDb : memoryDb;
    try {
      const tables = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name);
      if (!tables.includes(tableName)) return res.status(400).send('Invalid table');
      const rows = activeDb.prepare(`SELECT * FROM ${tableName}`).all();
      if (format === 'json') {
        res.setHeader('Content-disposition', `attachment; filename=${tableName}_export_${Date.now()}.json`);
        res.setHeader('Content-type', 'application/json');
        return res.send(JSON.stringify(rows, null, 2));
      }
      const columns = activeDb.pragma(`table_info(${tableName})`).map(c => c.name);
      let csv = columns.join(',') + '\n';
      for (const row of rows) {
        csv += columns.map(col => {
          const val = row[col];
          if (val === null || val === undefined) return '';
          const strVal = typeof val === 'object' ? JSON.stringify(val) : String(val);
          return `"${strVal.replace(/"/g, '""')}"`;
        }).join(',') + '\n';
      }
      res.setHeader('Content-disposition', `attachment; filename=${tableName}_export_${Date.now()}.csv`);
      res.setHeader('Content-type', 'text/csv');
      return res.send(csv);
    } catch (e) {
      res.status(500).send('Export failed');
    }
  });

  // ── Bot Controls (owner only) ────────────────────────────────────────────

  app.post('/api/bot/control/:action', requireOwner, async (req, res) => {
    const { action } = req.params;
    try {
      if (action === 'restart') {
        res.json({ success: true, message: 'Restarting both bot and web processes...' });
        console.log('[Dashboard] Administrator requested bot + web restart.');
        setTimeout(() => {
          execFile('pm2', ['restart', 'ecosystem.config.cjs'], { windowsHide: true }, () => process.exit(0));
        }, 500);
        return;
      }
      if (action === 'update-bot') {
        console.log('[Dashboard] Administrator requested bot update. Pulling from Git...');
        const cwd = process.cwd();
        const hideWin = { cwd, windowsHide: true };
        execFile('git', ['reset', '--hard'], hideWin, (err1) => {
          if (err1) console.error(`[Dashboard] git reset failed: ${err1.message}`);
          execFile('git', ['pull', '--rebase', 'origin', 'main'], hideWin, (err2) => {
            if (err2) console.error(`[Dashboard] git pull failed: ${err2.message}`);
            execFile('npm', ['install'], hideWin, (err3) => {
              if (err3) console.error(`[Dashboard] npm install failed: ${err3.message}`);
              console.log('[Dashboard] Update complete. Restarting both processes via PM2...');
              execFile('pm2', ['restart', 'ecosystem.config.cjs'], { windowsHide: true }, () => process.exit(0));
            });
          });
        });
        return res.json({ success: true, message: 'Bot updating and installing dependencies. Restarting soon...' });
      }
      if (action === 'npm-audit-fix') {
        console.log('[Dashboard] Administrator requested npm audit fix. Running...');
        execFile('npm', ['audit', 'fix', '--force'], { cwd: process.cwd(), windowsHide: true }, (error, stdout, stderr) => {
          if (error) {
            console.error(`[Dashboard] npm audit fix failed: ${error.message}`);
          }
          console.log('[Dashboard] Audit fix complete. Restarting both processes via PM2...');
          execFile('pm2', ['restart', 'ecosystem.config.cjs'], { windowsHide: true }, () => process.exit(0));
        });
        return res.json({ success: true, message: 'Forcefully fixing vulnerabilities... The bot will restart in a few seconds.' });
      }
      if (action === 'reload-commands') {
        await botBridge.reloadCommands();
        return res.json({ success: true, message: 'All commands reloaded!' });
      }
      if (action === 'reload-config') {
        await botBridge.reloadConfig();
        return res.json({ success: true, message: 'Config reloaded from .env!' });
      }
      if (action === 'clear-cache') {
        botBridge.clearCaches();
        return res.json({ success: true, message: 'Bot memory cache cleared!' });
      }
      if (action === 'sync-stats') {
        const { discordSyncQueue } = await import('../services/discordSyncQueue.js');
        return res.json({ success: true, stats: discordSyncQueue.getStats() });
      }
      if (action === 'maintenance') {
        const { enable } = req.body;
        await memoryRun(`
          INSERT INTO system_stats (stat_key, stat_value) VALUES ('maintenance_mode', ?)
          ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
        `, [enable ? 'true' : 'false']);
        eventBus.emit(Events.MAINTENANCE_TOGGLED, { enabled: enable });
        return res.json({ success: true, message: `Maintenance mode ${enable ? 'ENABLED' : 'DISABLED'}!` });
      }
      if (action === 'status') {
        const { statusType, activityText } = req.body;
        botBridge.updatePresence(statusType, activityText);
        return res.json({ success: true, message: 'Bot presence updated!' });
      }
      if (action === 'announcement') {
        const { messageText } = req.body;
        if (!messageText) return res.status(400).json({ error: 'Message content is empty' });
        const approvedGuilds = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
        const guildIds = approvedGuilds.map(g => g.guild_id);
        const result = await botBridge.sendAnnouncement(messageText, guildIds);
        return res.json({ success: true, message: `Announcement queued for ${result.queued ?? guildIds.length} servers!` });
      }
      if (action === 'backup') {
        if (isStandaloneTursoMode()) return res.status(400).json({ error: 'Sync actions are disabled in Standalone Turso Mode.' });
        await syncDatabases();
        return res.json({ success: true, message: 'Manual Turso database replication triggered!' });
      }
      if (action === 'toggle-db-mode') {
        if (isStandaloneTursoMode()) return res.status(400).json({ error: 'Local database mode toggle is disabled in Standalone Turso Mode.' });
        const currentMode = getDbMode();
        const nextMode = currentMode === 'turso' ? 'local' : 'turso';
        setDbMode(nextMode);
        return res.json({ success: true, message: `Database mode toggled to: ${nextMode.toUpperCase()}` });
      }
      if (action === 'toggle-standalone-turso') {
        const { enable } = req.body;
        await memoryRun(`
          INSERT INTO system_stats (stat_key, stat_value) VALUES ('standalone_turso_mode', ?)
          ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
        `, [enable ? 'true' : 'false']);
        if (enable) {
          setDbMode('turso');
        }
        return res.json({ success: true, message: `Standalone Turso Mode is now ${enable ? 'ENABLED' : 'DISABLED'}! Please restart the bot to apply.` });
      }
      if (action === 'download-backup') {
        if (isStandaloneTursoMode()) return res.status(400).json({ error: 'Database download is disabled in Standalone Turso Mode.' });
        const { createDatabaseZip } = await import('../utils/syncManager.js');
        const buffer = await createDatabaseZip();
        res.setHeader('Content-disposition', `attachment; filename=moonstomper_db_backup_${Date.now()}.zip`);
        res.setHeader('Content-type', 'application/zip');
        return res.send(buffer);
      }
      res.status(400).json({ error: 'Unknown action requested' });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // ── System Stats (owner only, disallowed in production) ───────────────────

  const ALLOWED_COMMANDS = {
    pm2:   { cmd: 'pm2',   args: args => args },
    node:  { cmd: 'node',  args: args => args },
    npm:   { cmd: 'npm',   args: args => args },
    git:   { cmd: 'git',   args: args => args },
    ls:    { cmd: 'ls',    args: _ => [] },
    ps:    { cmd: 'ps',    args: _ => [] },
    cat:   { cmd: 'cat',   args: args => args },
    echo:  { cmd: 'echo',  args: args => args },
    whoami:{ cmd: 'whoami',args: _ => [] }
  };

  app.post('/api/owner/console/exec', requireAuth, requireOwner, (req, res) => {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'Command execution is disabled in production.' });
    }
    const { command } = req.body;
    if (!command || typeof command !== 'string') return res.status(400).json({ error: 'Command required' });
    const parts = command.trim().split(/\s+/);
    const cmdPrefix = parts[0];
    const allowed = ALLOWED_COMMANDS[cmdPrefix];
    if (!allowed) {
      return res.status(403).json({ error: `Command '${cmdPrefix}' is not in the allowed list.` });
    }
    execFile(allowed.cmd, allowed.args(parts.slice(1)), { timeout: 30000, cwd: process.cwd(), windowsHide: true }, (error, stdout, stderr) => {
      res.json({ 
        success: true, 
        stdout: stdout ? stdout.trim() : '', 
        stderr: stderr ? stderr.trim() : (error ? error.message : '') 
      });
    });
  });

  app.get('/api/system/stats', requireOwner, async (req, res) => {
    try {
      const systemStats = await memoryAll('SELECT stat_key, stat_value FROM system_stats');
      const statsMap = {};
      for (const s of systemStats) statsMap[s.stat_key] = s.stat_value;
      const modelPerf = await memoryAll('SELECT * FROM model_performance ORDER BY score DESC LIMIT 20');
      const contributedKeys = await memoryAll('SELECT key_id, owner_username, provider, status, requests_helped, tokens_contributed, added_at FROM contributed_keys');
      res.json({
        systemStats: statsMap,
        modelPerf,
        keys: { total: contributedKeys.length, active: contributedKeys.filter(k => k.status === 'active').length, list: contributedKeys },
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        hostname: os.hostname()
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load system stats' });
    }
  });

  // ── Static Frontend ──────────────────────────────────────────────────────

  // Build version fingerprint — changes every server restart, busts browser cache
  const BUILD_VERSION = Date.now();

  function bustAssetCache(html) {
    if (!html) return html;
    const currentBuildTs = Date.now();
    return html.replace(/(href|src)=["'](?!\/\/|http|data:)([^"']+\.(?:css|js))(?:\?[^"']*)?["']/gi, (match, attr, filePath) => {
      return `${attr}="${filePath}?v=${currentBuildTs}"`;
    });
  }

  function sendIndexHtml(res) {
    const htmlPath = path.join(__dirname, 'public', 'index.html');
    let html = fs.readFileSync(htmlPath, 'utf8');
    html = bustAssetCache(html);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  }

  app.get('/', (req, res) => {
    sendIndexHtml(res);
  });

  // Serve the shared tournament ranking module to the browser. The scoreboard
  // must apply the exact same tie-break chain the engine uses to build the
  // podium, so the file is shipped verbatim rather than reimplemented in the
  // page — two copies of this logic drift and disagree on the standings.
  app.get('/shared/tournamentRanking.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.sendFile(path.join(__dirname, '../services/tournamentRanking.js'));
  });

  // Serve all other static files (js, css, images) normally with strict cache-busting headers
  app.use(express.static(path.join(__dirname, 'public'), {
    etag: false,
    lastModified: false,
    setHeaders: function(res, filePath, stat) {
      const strictNoCache = 'no-cache, no-store, must-revalidate, max-age=0';
      res.setHeader('Cache-Control', strictNoCache);
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      if (filePath.endsWith('.html')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
      else if (filePath.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      else if (filePath.endsWith('.css')) res.setHeader('Content-Type', 'text/css; charset=utf-8');
      else if (filePath.endsWith('.svg')) res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      else if (filePath.endsWith('.json')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
  }));

  // Helper: serve default wuxia image, generating it if the file doesn't exist on disk
  async function serveDefaultWuxia(res) {
    const defaultPath = path.join(__dirname, 'public/generated_art/default_wuxia.png');
    try {
      await fs.promises.access(defaultPath);
      return res.sendFile(defaultPath);
    } catch (_) {
      // File missing — try to generate it with Cloudflare AI
      try {
        const { generateCloudflareImage } = await import('../utils/cloudflareAI.js');
        const base64Uri = await generateCloudflareImage(
          'Ancient Chinese wuxia landscape, misty mountains, bamboo forest, ink wash painting style, peaceful scenic view',
          'default_wuxia'
        );
        if (base64Uri && base64Uri.startsWith('data:image/')) {
          const buffer = Buffer.from(base64Uri.split(',')[1], 'base64');
          // Save for future requests
          try {
            await fs.promises.mkdir(path.dirname(defaultPath), { recursive: true });
            await fs.promises.writeFile(defaultPath, buffer);
            console.log('✅ [Art] Generated and saved default_wuxia.png');
          } catch (_) {}
          res.set('Content-Type', 'image/png');
          return res.send(buffer);
        }
      } catch (genErr) {
        console.warn('[Art] Could not generate default_wuxia.png:', genErr.message);
      }
      // Last resort: serve a minimal inline SVG placeholder
      res.set('Content-Type', 'image/svg+xml');
      return res.send(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450">
        <rect width="800" height="450" fill="#1a1a2e"/>
        <text x="400" y="210" font-family="serif" font-size="28" fill="#c9a96e" text-anchor="middle">⚔ MoonStomper</text>
        <text x="400" y="255" font-family="serif" font-size="16" fill="#8888aa" text-anchor="middle">Jianghu awaits...</text>
      </svg>`);
    }
  }

  app.use('/generated_art/:filename', async (req, res) => {
    try {
      const filename = req.params.filename;
      if (filename === 'default_wuxia.png') {
        return serveDefaultWuxia(res);
      }
      
      const nodeId = filename.replace('.png', '');
      const { isStandaloneTursoMode, getGameClient } = await import('../database/turso.js');
      const isStandalone = isStandaloneTursoMode();
      let node = null;
      
      if (isStandalone) {
        const gClient = getGameClient();
        if (gClient) {
          const dbRes = await gClient.execute({ sql: 'SELECT * FROM story_nodes WHERE node_id = ?', args: [nodeId] });
          node = dbRes.rows[0];
        }
      } else {
        const { getStoryNode } = await import('../game/database/db.js');
        node = getStoryNode(nodeId);
      }
      
      if (node && node.image_url && !node.image_url.startsWith('data:image/')) {
        console.log(`🖼️ [Dynamic Art Proxy] Missing image for node ${nodeId}. Regenerating on the fly...`);
        const { generateCloudflareImage } = await import('../utils/cloudflareAI.js');
        const prompt = `Wuxia scenery illustration: ${node.action_taken} - ${node.story_text.substring(0, 100)}`;
        const base64Uri = await generateCloudflareImage(prompt, nodeId);
        
        if (base64Uri && base64Uri.startsWith('data:image/')) {
          const base64Data = base64Uri.split(',')[1];
          const buffer = Buffer.from(base64Data, 'base64');
          
          if (isStandalone) {
            const gClient = getGameClient();
            await gClient.execute({ sql: 'UPDATE story_nodes SET image_url = ? WHERE node_id = ?', args: [base64Uri, nodeId] });
          } else {
            const { db } = await import('../game/database/db.js');
            db.prepare('UPDATE story_nodes SET image_url = ? WHERE node_id = ?').run(base64Uri, nodeId);
          }
          
          res.set('Content-Type', 'image/png');
          return res.send(buffer);
        }
      }
      
      return serveDefaultWuxia(res);
    } catch (err) {
      console.error('Error generating image on the fly:', err.message);
      return serveDefaultWuxia(res);
    }
  });


  // --- Wiki v2 API Routes ---

  // ── Categories ─────────────────────────────────────────────────────────────
  
  app.get('/api/wiki/categories', async (req, res) => {
    try {
      const rows = await memoryAll('SELECT * FROM wiki_categories ORDER BY sort_order, name');
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/categories', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { name, description, icon } = req.body;
      if (!name || !name.trim()) return res.status(400).json({error: 'Name is required'});
      const id = globalThis.crypto.randomUUID();
      await memoryRun('INSERT INTO wiki_categories (id, name, description, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, name.trim(), description || '', icon || '', req.user.userId, Date.now()]);
      res.json({ success: true, id });
    } catch(e) {
      if (e.message?.includes('UNIQUE')) return res.status(409).json({error: 'Category already exists'});
      res.status(500).json({error: 'Operation failed'});
    }
  });

  app.delete('/api/wiki/categories/:id', requireAuth, requireWikiRole('admin'), async (req, res) => {
    try {
      await memoryRun('DELETE FROM wiki_categories WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/categories/:id', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { name, description, icon, sort_order } = req.body;
      await memoryRun('UPDATE wiki_categories SET name = COALESCE(?, name), description = COALESCE(?, description), icon = COALESCE(?, icon), sort_order = COALESCE(?, sort_order) WHERE id = ?', [name || null, description !== undefined ? description : null, icon !== undefined ? icon : null, sort_order !== undefined ? sort_order : null, req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/categories/bulk/reorder', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { updates } = req.body;
      if (!Array.isArray(updates)) return res.status(400).json({ error: 'updates must be an array' });
      await memoryBatch(updates.map(item => ({ sql: 'UPDATE wiki_categories SET sort_order = ? WHERE id = ?', args: [item.sort_order, item.id] })));
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Pages ──────────────────────────────────────────────────────────────────

  app.get('/api/wiki/pages', async (req, res) => {
    try {
      const { category, tag, status } = req.query;
      let isModOrAdmin = false;
      let currentUserId = null;
      if (req.cookies.jwt_token) {
        try {
          const d = jwt.verify(req.cookies.jwt_token, JWT_SECRET, { algorithms: ['HS256'] });
          currentUserId = d.userId;
          if (d.role === 'owner') isModOrAdmin = true;
          else {
            const cr = await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ?', [d.userId]);
            if (cr && (cr.wiki_role === 'moderator' || cr.wiki_role === 'admin')) isModOrAdmin = true;
          }
        } catch(e) {}
      }

      let sql = 'SELECT id, slug, title, category, page_type, tags, game_version, summary, version, status, is_pinned, locked, needs_update, patch_version, last_verified_at, created_by_name, created_at, updated_at FROM guide_pages WHERE 1=1';
      const params = [];
      if (category) { sql += ' AND category = ?'; params.push(category); }
      if (tag) { sql += ' AND tags LIKE ?'; params.push(`%${tag}%`); }
      
      if (status) {
        if (status === 'draft' && !isModOrAdmin) {
          if (currentUserId) {
            sql += " AND status = 'draft' AND created_by = ?";
            params.push(currentUserId);
          } else {
            return res.json([]);
          }
        } else {
          sql += ' AND status = ?'; params.push(status);
        }
      } else if (!isModOrAdmin) {
        if (currentUserId) {
          sql += " AND (status = 'published' OR (status = 'draft' AND created_by = ?))";
          params.push(currentUserId);
        } else {
          sql += " AND status = 'published'";
        }
      }

      sql += ' ORDER BY category, is_pinned DESC, sort_order, title';
      const rows = await memoryAll(sql, params);
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.get('/api/wiki/pages/:slug', async (req, res) => {
    try {
      let isModOrAdmin = false;
      let currentUserId = null;
      if (req.cookies.jwt_token) {
        try {
          const d = jwt.verify(req.cookies.jwt_token, JWT_SECRET, { algorithms: ['HS256'] });
          currentUserId = d.userId;
          if (d.role === 'owner') isModOrAdmin = true;
          else {
            const cr = await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ?', [d.userId]);
            if (cr && (cr.wiki_role === 'moderator' || cr.wiki_role === 'admin')) isModOrAdmin = true;
          }
        } catch(e) {}
      }

      const page = await memoryGet('SELECT * FROM guide_pages WHERE slug = ?', [req.params.slug]);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (page.status === 'draft' && !isModOrAdmin && page.created_by !== currentUserId) return res.status(403).json({error: 'This page is a draft and pending approval.'});
      
      // Parse content_blocks if stored as JSON
      if (page.content_blocks && typeof page.content_blocks === 'string') {
        try { page.content_blocks = JSON.parse(page.content_blocks); } catch(e) {}
      }
      
      // Get contributor count
      page.contributor_count = (await memoryGet('SELECT COUNT(DISTINCT user_id) as count FROM guide_contributors WHERE page_id = ?', [page.id]))?.count || 0;
      
      // Get revision count
      page.revision_count = (await memoryGet('SELECT COUNT(*) as count FROM guide_versions WHERE guide_id = ?', [page.id]))?.count || 0;
      
      res.json(page);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages', requireAuth, express.json(), async (req, res) => {
    try {
      const { title, category, tags, game_version, summary, page_type, content_blocks, content } = req.body;
      if (!title || !title.trim()) return res.status(400).json({error: 'Title is required'});
      
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'page-' + Date.now();
      const id = globalThis.crypto.randomUUID();
      const now = Date.now();
      
      // Check if slug exists
      const existing = await memoryGet('SELECT id, title FROM guide_pages WHERE slug = ?', [slug]);
      if (existing) return res.status(409).json({error: 'A page with this title already exists', slug, existingTitle: existing.title});
      
      const blocksJson = content_blocks ? JSON.stringify(content_blocks) : null;
      
      const maxSortRow = await memoryGet('SELECT MAX(sort_order) as maxSort FROM guide_pages WHERE category = ?', [category || 'General']);
      const newSortOrder = (maxSortRow?.maxSort || 0) + 10;
      
      const createStatements = [
        { sql: `
          INSERT INTO guide_pages (id, slug, title, category, content, content_blocks, page_type, tags, game_version, summary, version, sort_order, status, created_by, created_by_name, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'draft', ?, ?, ?, ?)
        `, args: [id, slug, title.trim(), category || 'General', content || '', blocksJson, page_type || 'standard', tags || '', game_version || '', summary || '', newSortOrder, req.user.userId, req.user.username, now, now] },
        // Create initial version
        { sql: `
          INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, reason, created_at)
          VALUES (?, ?, 1, ?, ?, ?, ?, 'Page created', ?)
        `, args: [globalThis.crypto.randomUUID(), id, content || '', blocksJson, req.user.username, req.user.userId, now] },
        // Track contributor
        { sql: `
          INSERT INTO guide_contributors (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
          VALUES (?, ?, 1, 0, 0, ?)
          ON CONFLICT(user_id, page_id) DO UPDATE SET approved_changes = approved_changes + 1, last_edit_time = ?
        `, args: [req.user.userId, id, now, now] }
      ];

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryBatch(createStatements);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }

      // Invalidate wiki caches
      invalidateTursoCache('guide_pages');
      invalidateTursoCache('wiki_categories');

      res.json({ success: true, id, slug });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/pages/:id', requireAuth, requireWikiRole('trusted_editor'), async (req, res) => {
    try {
      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [req.params.id]);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (page.locked) return res.status(403).json({error: 'Page is locked'});
      
      const { title, category, tags, game_version, summary, content, content_blocks, patch_version, reason } = req.body;
      const now = Date.now();
      const newVersion = page.version + 1;
      const blocksJson = content_blocks ? JSON.stringify(content_blocks) : null;
      const finalContent = content || page.content;
      const finalBlocks = content_blocks || page.content_blocks;
      
      const updateStatements = [
        { sql: `
          UPDATE guide_pages SET title = COALESCE(?, title), category = COALESCE(?, category), tags = COALESCE(?, tags), game_version = COALESCE(?, game_version), summary = COALESCE(?, summary), content = COALESCE(?, content), content_blocks = COALESCE(?, content_blocks), patch_version = COALESCE(?, patch_version), version = ?, updated_at = ? WHERE id = ?
        `, args: [title || null, category || null, tags !== undefined ? tags : null, game_version !== undefined ? game_version : null,
          summary !== undefined ? summary : null, content !== undefined ? content : null, blocksJson,
          patch_version !== undefined ? patch_version : null, newVersion, now, page.id] },
        { sql: `
          INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, reason, game_version, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, args: [globalThis.crypto.randomUUID(), page.id, newVersion, finalContent, finalBlocks ? JSON.stringify(finalBlocks) : null, req.user.username, req.user.userId, reason || 'Direct edit', game_version || '', now] },
        { sql: `
          INSERT INTO guide_contributors (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
          VALUES (?, ?, 1, 0, 1, ?)
          ON CONFLICT(user_id, page_id) DO UPDATE SET approved_changes = approved_changes + 1, total_edits = total_edits + 1, last_edit_time = ?
        `, args: [req.user.userId, page.id, now, now] }
      ];

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryBatch(updateStatements);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }

      invalidateTursoCache('guide_pages');
      res.json({ success: true, version: newVersion });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Edit Requests ──────────────────────────────────────────────────────────

  app.post('/api/wiki/pages/:id/edit-request', requireAuth, express.json(), async (req, res) => {
    try {
      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [req.params.id]);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (page.locked) return res.status(403).json({error: 'Page is locked'});
      
      // Anti-abuse: edit cooldown
      const lastEdit = await memoryGet('SELECT MAX(created_at) as last FROM guide_changes WHERE user_id = ? AND status = \'PENDING\'', [req.user.userId]);
      if (lastEdit?.last && (Date.now() - lastEdit.last) < 30000) {
        return res.status(429).json({error: 'Please wait 30 seconds between edit requests.'});
      }
      
      const changeId = globalThis.crypto.randomUUID();
      const blocksJson = req.body.new_content_blocks ? JSON.stringify(req.body.new_content_blocks) : null;
      
      await memoryRun(`
        INSERT INTO guide_changes (id, guide_id, user_id, username, old_content, new_content, new_content_blocks, new_title, new_category, new_tags, new_game_version, new_summary, change_reason, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
      `, [changeId, page.id, req.user.userId, req.user.username, page.content, req.body.new_content || '', blocksJson, req.body.new_title || null, req.body.new_category || null, req.body.new_tags !== undefined ? req.body.new_tags : null, req.body.new_game_version !== undefined ? req.body.new_game_version : null, req.body.new_summary !== undefined ? req.body.new_summary : null, req.body.reason || '', Date.now()]);
      
      res.json({ success: true, message: 'Edit request submitted for review', change_id: changeId });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.get('/api/wiki/changes', requireAuth, async (req, res) => {
    try {
      const rows = await memoryAll(`
        SELECT c.*, p.title as guide_title, p.slug as guide_slug, p.content_blocks as old_content_blocks 
        FROM guide_changes c 
        JOIN guide_pages p ON c.guide_id = p.id 
        WHERE c.status = 'PENDING'
        ORDER BY c.created_at DESC
      `);
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/changes/:id/approve', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const change = await memoryGet('SELECT * FROM guide_changes WHERE id = ?', [req.params.id]);
      if (!change) return res.status(404).json({error: 'Not found'});
      
      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [change.guide_id]);
      const newVersion = page.version + 1;
      const now = Date.now();
      
      await memoryRun('UPDATE guide_changes SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?', ['APPROVED', req.user.username, now, change.id]);
      
      const blocksJson = change.new_content_blocks || null;
      
      await memoryRun(`UPDATE guide_pages SET 
        title = COALESCE(?, title), category = COALESCE(?, category), tags = COALESCE(?, tags),
        game_version = COALESCE(?, game_version), summary = COALESCE(?, summary),
        content = ?, content_blocks = COALESCE(?, content_blocks), version = ?, updated_at = ?
        WHERE id = ?`, [change.new_title || null, change.new_category || null,
          change.new_tags || null, change.new_game_version || null,
          change.new_summary || null,
          change.new_content || page.content, blocksJson, newVersion, now, page.id]);
      
      await memoryRun(`
        INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, approved_by, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [globalThis.crypto.randomUUID(), page.id, newVersion, change.new_content || page.content, blocksJson, change.username, change.user_id, req.user.username, change.change_reason, now]);
      
      // Track contributor
      await memoryRun(`
        INSERT INTO guide_contributors (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
        VALUES (?, ?, 1, 0, 1, ?)
        ON CONFLICT(user_id, page_id) DO UPDATE SET approved_changes = approved_changes + 1, total_edits = total_edits + 1, last_edit_time = ?
      `, [change.user_id, page.id, now, now]);
      
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/changes/:id/reject', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const now = Date.now();
      await memoryRun('UPDATE guide_changes SET status = ?, reviewed_by = ?, reviewed_at = ?, moderator_notes = ? WHERE id = ?', ['REJECTED', req.user.username, now, req.body?.notes || '', req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Versions / History ─────────────────────────────────────────────────────

  app.get('/api/wiki/pages/:id/versions', async (req, res) => {
    try {
      const versions = await memoryAll(`
        SELECT id, version, changed_by, approved_by, reason, game_version, created_at
        FROM guide_versions WHERE guide_id = ? ORDER BY version DESC
      `, [req.params.id]);
      res.json(versions);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.get('/api/wiki/versions/:id', async (req, res) => {
    try {
      const version = await memoryGet('SELECT * FROM guide_versions WHERE id = ?', [req.params.id]);
      if (!version) return res.status(404).json({error: 'Not found'});
      if (version.snapshot_blocks && typeof version.snapshot_blocks === 'string') {
        try { version.snapshot_blocks = JSON.parse(version.snapshot_blocks); } catch(e) {}
      }
      res.json(version);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/rollback', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const { target_version } = req.body;
      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [req.params.id]);
      if (!page) return res.status(404).json({error: 'Not found'});
      
      const target = await memoryGet('SELECT * FROM guide_versions WHERE guide_id = ? AND version = ?', [page.id, target_version]);
      if (!target) return res.status(404).json({error: 'Version not found'});
      
      const newVersion = page.version + 1;
      const now = Date.now();
      const blocksJson = target.snapshot_blocks || null;
      
      await memoryRun('UPDATE guide_pages SET content = ?, content_blocks = COALESCE(?, content_blocks), version = ?, updated_at = ? WHERE id = ?', [target.snapshot, blocksJson, newVersion, now, page.id]);
      
      await memoryRun(`
        INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, approved_by, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [globalThis.crypto.randomUUID(), page.id, newVersion, target.snapshot, blocksJson, req.user.username, req.user.userId, req.user.username, `Rollback to v${target_version}`, now]);
      
      res.json({ success: true, version: newVersion });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Comments ───────────────────────────────────────────────────────────────

  app.get('/api/wiki/pages/:id/comments', async (req, res) => {
    try {
      const comments = await memoryAll(`
        SELECT id, user_id, username, content, parent_id, type, created_at
        FROM wiki_comments WHERE page_id = ? ORDER BY created_at ASC
      `, [req.params.id]);
      res.json(comments);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/comments', requireAuth, express.json(), async (req, res) => {
    try {
      const { content, parent_id, type } = req.body;
      if (!content || !content.trim()) return res.status(400).json({error: 'Comment cannot be empty'});
      
      // Anti-spam
      const recent = await memoryGet('SELECT COUNT(*) as count FROM wiki_comments WHERE user_id = ? AND created_at > ?', [req.user.userId, Date.now() - 10000]);
      if (recent?.count >= 5) return res.status(429).json({error: 'Too many comments. Please slow down.'});
      
      const id = globalThis.crypto.randomUUID();
      await memoryRun('INSERT INTO wiki_comments (id, page_id, user_id, username, content, parent_id, type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, req.params.id, req.user.userId, req.user.username, content.trim(), parent_id || null, type || 'comment', Date.now()]);
      res.json({ success: true, id });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.delete('/api/wiki/comments/:id', requireAuth, async (req, res) => {
    try {
      const comment = await memoryGet('SELECT * FROM wiki_comments WHERE id = ?', [req.params.id]);
      if (!comment) return res.status(404).json({error: 'Not found'});
      if (comment.user_id !== req.user.userId && req.user.role !== 'owner') {
        return res.status(403).json({error: 'Not authorized'});
      }
      await memoryRun('DELETE FROM wiki_comments WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Reactions ─────────────────────────────────────────────────────────────

  app.get('/api/wiki/pages/:id/reactions', optionalAuth, async (req, res) => {
    try {
      const counts = await memoryAll(`
        SELECT reaction, COUNT(*) as count FROM wiki_page_reactions
        WHERE page_id = ? GROUP BY reaction
      `, [req.params.id]);
      let userReactions = [];
      if (req.user) {
        userReactions = (await memoryAll('SELECT reaction FROM wiki_page_reactions WHERE page_id = ? AND user_id = ?', [req.params.id, req.user.userId])).map(r => r.reaction);
      }
      res.json({ counts, userReactions });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/reactions', requireAuth, express.json(), async (req, res) => {
    try {
      const { reaction } = req.body;
      const allowed = ['like', 'dislike', 'heart'];
      if (!allowed.includes(reaction)) return res.status(400).json({error: 'Invalid reaction'});
      const existing = await memoryGet('SELECT id FROM wiki_page_reactions WHERE page_id = ? AND user_id = ? AND reaction = ?', [req.params.id, req.user.userId, reaction]);
      if (existing) {
        await memoryRun('DELETE FROM wiki_page_reactions WHERE id = ?', [existing.id]);
        res.json({ success: true, action: 'removed' });
      } else {
        const id = globalThis.crypto.randomUUID();
        await memoryRun('INSERT INTO wiki_page_reactions (id, page_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?, ?)', [id, req.params.id, req.user.userId, reaction, Date.now()]);
        res.json({ success: true, action: 'added' });
      }
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Lock / Verify / Needs Update ──────────────────────────────────────────

  app.post('/api/wiki/pages/:id/lock', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      await memoryRun('UPDATE guide_pages SET locked = ? WHERE id = ?', [req.body.locked ? 1 : 0, req.params.id]);
      if (req.body.locked) {
        await memoryRun('INSERT OR REPLACE INTO wiki_page_locks (page_id, locked_by, locked_at, reason) VALUES (?, ?, ?, ?)', [req.params.id, req.user.userId, Date.now(), req.body.reason || '']);
      } else {
        await memoryRun('DELETE FROM wiki_page_locks WHERE page_id = ?', [req.params.id]);
      }
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Wiki: Request Approval (sends bot DM to owner) ──────────────────
  app.post('/api/wiki/pages/:id/request-approval', requireAuth, express.json(), async (req, res) => {
    try {
      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [req.params.id]);
      if (!page) return res.status(404).json({error: 'Page not found'});
      if (page.status !== 'draft') return res.status(400).json({error: 'Page is not a draft'});
      if (page.author_id !== req.user.userId) return res.status(403).json({error: 'Only the author can request approval'});

      if (clientInstance && !clientInstance.isDummy) {
        const ownerId = process.env.BOT_OWNER_ID || '533451328014385182';
        const ownerUser = await clientInstance.users.fetch(ownerId).catch(() => null);
        if (ownerUser) {
          const baseUrl = (process.env.DASHBOARD_URL || '').replace(/\/+$/, '');
          const wikiUrl = baseUrl ? `${baseUrl}/wiki?page=${encodeURIComponent(page.slug)}` : 'the dashboard wiki';
          await ownerUser.send({
            content: `📝 **Wiki Approval Requested**\n\n` +
              `**Page:** ${page.title}\n` +
              `**Author:** <@${req.user.userId}> (${req.user.username || 'Unknown'})\n` +
              `**Category:** ${page.category || 'General'}\n\n` +
              `➡️ Review: ${wikiUrl}`
          }).catch(() => {});
        }
      }

      res.json({ success: true, message: 'Approval request sent to admin' });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/status', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const { status } = req.body;
      if (status !== 'published' && status !== 'draft') {
        return res.status(400).json({error: 'Invalid status'});
      }
      await memoryRun('UPDATE guide_pages SET status = ? WHERE id = ?', [status, req.params.id]);
      invalidateTursoCache('guide_pages');
      res.json({ success: true, status });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/pin', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      await memoryRun('UPDATE guide_pages SET is_pinned = ? WHERE id = ?', [req.body.pinned ? 1 : 0, req.params.id]);
      invalidateTursoCache('guide_pages');
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/verify', requireAuth, requireWikiRole('trusted_editor'), async (req, res) => {
    try {
      await memoryRun('UPDATE guide_pages SET last_verified_at = ?, last_verified_by = ?, needs_update = 0 WHERE id = ?', [Date.now(), req.user.username, req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/needs-update', requireAuth, express.json(), async (req, res) => {
    try {
      await memoryRun('UPDATE guide_pages SET needs_update = ? WHERE id = ?', [req.body.needs_update ? 1 : 0, req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/pages/bulk/reorder', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { updates } = req.body;
      if (!Array.isArray(updates)) return res.status(400).json({ error: 'updates must be an array' });
      await memoryBatch(updates.map(item => item.category !== undefined
        ? { sql: 'UPDATE guide_pages SET sort_order = ?, category = ? WHERE id = ?', args: [item.sort_order, item.category, item.id] }
        : { sql: 'UPDATE guide_pages SET sort_order = ? WHERE id = ?', args: [item.sort_order, item.id] }
      ));
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.delete('/api/wiki/pages/:id', requireAuth, async (req, res) => {
    try {
      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [req.params.id]);
      if (!page) return res.status(404).json({error: 'Page not found'});

      const isOwner = req.user.role === 'owner';
      const customRole = await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ?', [req.user.userId]);
      const userWikiRole = customRole?.wiki_role || 'contributor';
      const isAdmin = isOwner || userWikiRole === 'admin';
      
      if (!isAdmin && page.author_id !== req.user.userId) {
         return res.status(403).json({error: 'Forbidden. You can only delete your own pages.'});
      }
      
      const deleteStatements = [
        { sql: 'DELETE FROM guide_versions WHERE guide_id = ?', args: [page.id] },
        { sql: 'DELETE FROM guide_contributors WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM guide_changes WHERE guide_id = ?', args: [page.id] },
        { sql: 'DELETE FROM wiki_page_locks WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM wiki_page_relations WHERE from_page_id = ? OR to_page_id = ?', args: [page.id, page.id] },
        { sql: 'DELETE FROM guide_pages WHERE id = ?', args: [page.id] }
      ];

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryBatch(deleteStatements);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }

      invalidateTursoCache('guide_pages');
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Admin / Stats ──────────────────────────────────────────────────────────

  app.get('/api/wiki/admin/stats', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const totalPages = (await memoryGet('SELECT COUNT(*) as count FROM guide_pages'))?.count || 0;
      const pendingEdits = (await memoryGet("SELECT COUNT(*) as count FROM guide_changes WHERE status = 'PENDING'"))?.count || 0;
      const outdatedPages = (await memoryGet('SELECT COUNT(*) as count FROM guide_pages WHERE needs_update = 1'))?.count || 0;
      const activeContributors = (await memoryGet('SELECT COUNT(DISTINCT user_id) as count FROM guide_contributors WHERE last_edit_time > ?', [Date.now() - 30 * 24 * 60 * 60 * 1000]))?.count || 0;
      const totalContributors = (await memoryGet('SELECT COUNT(DISTINCT user_id) as count FROM guide_contributors'))?.count || 0;
      const totalEdits = (await memoryGet('SELECT COUNT(*) as count FROM guide_versions'))?.count || 0;
      const lockedPages = (await memoryGet('SELECT COUNT(*) as count FROM guide_pages WHERE locked = 1'))?.count || 0;
      const categories = (await memoryGet('SELECT COUNT(*) as count FROM wiki_categories'))?.count || 0;
      
      res.json({
        totalPages, pendingEdits, outdatedPages, activeContributors, totalContributors,
        totalEdits, lockedPages, categories,
        recentChanges: await memoryAll(`
          SELECT c.*, p.title as guide_title, p.slug as guide_slug
          FROM guide_changes c JOIN guide_pages p ON c.guide_id = p.id
          ORDER BY c.created_at DESC LIMIT 20
        `),
        pageBreakdown: await memoryAll('SELECT category, COUNT(*) as count FROM guide_pages GROUP BY category ORDER BY count DESC'),
      });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── User Wiki Role Management ──────────────────────────────────────────────

  app.get('/api/wiki/users/role', requireAuth, async (req, res) => {
    try {
      const customRole = await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ?', [req.user.userId]);
      res.json({
        role: req.user.role === 'owner' ? 'admin' : (customRole?.wiki_role || 'contributor'),
        isOwner: req.user.role === 'owner'
      });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/users/:userId/role', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { wiki_role } = req.body;
      if (!WIKI_ROLES.includes(wiki_role)) return res.status(400).json({error: 'Invalid role'});
      
      await memoryRun('INSERT OR REPLACE INTO wiki_user_roles (user_id, wiki_role, granted_by, granted_at) VALUES (?, ?, ?, ?)', [req.params.userId, wiki_role, req.user.userId, Date.now()]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Advanced Search ────────────────────────────────────────────────────────

  app.get('/api/wiki/search', async (req, res) => {
    try {
      const { q, category, tag, page_type, patch, contributor, pve, beginner } = req.query;
      let sql = `SELECT id, slug, title, category, page_type, tags, game_version, summary, version, status, locked, needs_update, patch_version, created_by_name, created_at, updated_at FROM guide_pages WHERE 1=1`;
      const params = [];
      
      if (q) { sql += ' AND (title LIKE ? OR summary LIKE ? OR tags LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      if (category) { sql += ' AND category = ?'; params.push(category); }
      if (tag) { sql += ' AND tags LIKE ?'; params.push(`%${tag}%`); }
      if (page_type) { sql += ' AND page_type = ?'; params.push(page_type); }
      if (patch) { sql += ' AND patch_version = ?'; params.push(patch); }
      if (contributor) { sql += ' AND created_by_name LIKE ?'; params.push(`%${contributor}%`); }
      if (pve === '1') { sql += ' AND (tags LIKE ? OR category = ?)'; params.push('%PvE%', 'PvE'); }
      if (beginner === '1') { sql += ' AND tags LIKE ?'; params.push('%Beginner%'); }
      
      sql += ' ORDER BY updated_at DESC LIMIT 50';
      const rows = await memoryAll(sql, params);
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // ── Media Upload ──────────────────────────────────────────────────────────

  const MEDIA_DIR = path.join(__dirname, 'public', 'uploads');
  if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });

  // ── Embedded media (synced to Turso) ─────────────────────────────────────
  // Files up to MOONSTOMPER_MEDIA_EMBED_MB (default 3 MB) are base64-embedded
  // into the wiki_media row so the bytes live in the cloud DB and are visible
  // from every machine + the host bot. Larger files fall back to the legacy
  // local-disk path (they are too big to live in a DB row).
  const EMBED_ENABLED = process.env.MOONSTOMPER_MEDIA_EMBED !== 'false';
  // Hard ceiling of 10 MB: a larger base64 row would exceed Turso HTTP limits
  // and bloat-replicate to the host bot's embedded replica.
  const _embedMb = parseFloat(process.env.MOONSTOMPER_MEDIA_EMBED_MB || '3') || 0;
  const EMBED_LIMIT_BYTES = Math.min(_embedMb * 1024 * 1024, 10 * 1024 * 1024);
  if (_embedMb > 10) {
    console.warn(`[Media] MOONSTOMPER_MEDIA_EMBED_MB=${_embedMb} exceeds the 10 MB safety ceiling; clamping to 10 MB.`);
  }
  const shouldEmbedMedia = (size) => EMBED_ENABLED && EMBED_LIMIT_BYTES > 0 && size > 0 && size <= EMBED_LIMIT_BYTES;

  // One-time (per process) schema reconciliation for new columns. Runs against
  // Turso in standalone mode, the local replica otherwise, so an upload never
  // dies on a missing column before the bot's migration runs.
  const _schemaCheckedTables = new Set();
  async function ensureTableColumns(table, desired) {
    if (_schemaCheckedTables.has(table)) return;
    try {
      const cols = await memoryAll(`PRAGMA table_info(${table})`, [], { cacheable: false });
      const existing = new Set((cols || []).map(c => c.name));
      for (const [name, type] of Object.entries(desired)) {
        if (!existing.has(name)) {
          try { await memoryRun(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`); } catch (_) { /* already exists */ }
        }
      }
      _schemaCheckedTables.add(table);
    } catch (e) {
      if (!String(e.message || e).includes('no such table')) {
        console.error(`[Media] Schema check failed for ${table}:`, e.message);
      }
    }
  }
  const WIKI_MEDIA_COLUMNS = {
    storage: "TEXT DEFAULT 'disk'",
    data: 'TEXT',
    width: 'INTEGER',
    height: 'INTEGER',
    duration_ms: 'INTEGER'
  };
  const STICKER_COLUMNS = {
    storage: "TEXT DEFAULT 'disk'",
    data: 'TEXT',
    mime_type: "TEXT DEFAULT 'image/png'",
    size_bytes: 'INTEGER DEFAULT 0'
  };
  const ensureWikiMediaSchema = () => ensureTableColumns('wiki_media', WIKI_MEDIA_COLUMNS);

  const uploadStorage = multer.diskStorage({
    destination: function (req, file, cb) {
      cb(null, MEDIA_DIR);
    },
    filename: function (req, file, cb) {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      const id = crypto.randomBytes(8).toString('hex');
      cb(null, id + ext);
    }
  });

  const uploadMiddleware = multer({
    storage: uploadStorage,
    limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
    fileFilter: function (req, file, cb) {
      const ext = path.extname(file.originalname).toLowerCase();
      const allowedExts = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp4', '.webm', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.mp3', '.wav', '.zip', '.rar', '.heic', '.heif', '.bmp', '.tiff', '.tif', '.ico', '.avif'];
      if (!allowedExts.includes(ext)) {
        return cb(new Error('File type not allowed: ' + ext));
      }
      cb(null, true);
    }
  }).single('file');

  app.post('/api/wiki/media/upload', requireAuth, async (req, res) => {
    uploadMiddleware(req, res, async function (err) {
      if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Upload failed' });
      else if (err) return res.status(400).json({ error: 'Upload failed' });

      // Shared persistence: embeds the file bytes into the wiki_media row
      // (base64) when small enough so media is fully synced across every
      // machine and the host bot; otherwise keeps the legacy local-disk file.
      const persistMedia = async ({ id, filename, url, mimeType, buffer, size, diskPath }) => {
        await ensureWikiMediaSchema();
        const embed = shouldEmbedMedia(size) && !!buffer;
        const meta = embed ? await probeMediaMetadata(buffer, mimeType, filename) : {};
        let retries = 3;
        while (retries > 0) {
          try {
            await memoryRun(`
              INSERT INTO wiki_media (id, filename, url, mime_type, size_bytes, uploaded_by, alt_text, storage, data, width, height, duration_ms, created_at)
              VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
            `, [
              id, filename, url, mimeType, size, req.user?.userId || 'unknown',
              embed ? 'embedded' : 'disk',
              embed ? buffer.toString('base64') : null,
              meta.width ?? null, meta.height ?? null, meta.duration_ms ?? null,
              Date.now()
            ]);
            break;
          } catch (dbErr) {
            const isLock = dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied');
            if (isLock && retries > 1) {
              retries--;
              await new Promise(r => setTimeout(r, 1000));
            } else {
              if (diskPath && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
              throw dbErr;
            }
          }
        }
        // Embedded bytes live in Turso — the temp disk file is not needed.
        if (embed && diskPath && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
        return embed ? `/api/wiki/media/${id}/file` : url;
      };

      // Fallback for legacy JSON base64 uploads to not break existing un-refreshed clients during deploy
      if (!req.file && req.body && req.body.data) {
        try {
          const { filename, data, mimeType } = req.body;
          const ext = path.extname(filename).toLowerCase() || '.png';
          const allowedExts = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp4', '.webm', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.mp3', '.wav', '.zip', '.rar', '.heic', '.heif', '.bmp', '.tiff', '.tif', '.ico', '.avif'];
          if (!allowedExts.includes(ext)) return res.status(400).json({ error: 'File type not allowed: ' + ext });
          const id = crypto.randomBytes(8).toString('hex');
          const buffer = Buffer.from(data.replace(/^data:[^;]+;base64,/, ''), 'base64');
          const url = '/uploads/' + id + ext;
          const diskPath = path.join(MEDIA_DIR, id + ext);
          // Only touch the disk for files too large to embed in the DB row.
          if (!shouldEmbedMedia(buffer.length)) fs.writeFileSync(diskPath, buffer);
          const finalUrl = await persistMedia({ id, filename, url, mimeType: mimeType || 'image/png', buffer, size: buffer.length, diskPath });
          return res.json({ success: true, url: finalUrl, id, filename, size: buffer.length });
        } catch(e) { return res.status(500).json({ error: 'Operation failed' }); }
      }

      if (!req.file) return res.status(400).json({ error: 'Missing file' });

      const file = req.file;
      const filename = file.originalname;
      const id = path.basename(file.filename, path.extname(file.filename));
      const url = '/uploads/' + file.filename;
      const mimeType = file.mimetype;

      try {
        // Only read the file into memory when it will be embedded in the DB
        // row; disk-backed files are already on disk and never need the buffer.
        const buffer = shouldEmbedMedia(file.size) ? fs.readFileSync(file.path) : null;
        const finalUrl = await persistMedia({ id, filename, url, mimeType: mimeType || 'application/octet-stream', buffer, size: file.size, diskPath: file.path });
        res.json({ success: true, url: finalUrl, id, filename, size: file.size });
      } catch (e) {
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        res.status(500).json({ error: 'Operation failed' });
      }
    });
  });

  app.get('/api/wiki/media', requireAuth, async (req, res) => {
    try {
      const search = req.query.search || '';
      const page = parseInt(req.query.page) || 0;
      const limit = parseInt(req.query.limit) || 20;
      let sql = 'SELECT * FROM wiki_media';
      const params = [];
      if (search) { sql += ' WHERE filename LIKE ? OR alt_text LIKE ?'; params.push('%' + search + '%', '%' + search + '%'); }
      sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
      params.push(limit, page * limit);
      // Uncached: keeps multi-MB base64 payloads out of the read cache and lets
      // this route work even before the new columns exist on the cloud DB.
      const rows = await memoryAll(sql, params, { cacheable: false });
      const items = rows.map(({ data, ...rest }) => rest); // never ship file bytes in listings
      const total = (await memoryGet('SELECT COUNT(*) as count FROM wiki_media')).count;
      res.json({ items, total, page, limit });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  // Serve embedded (Turso-stored) and legacy disk-backed media files. Public:
  // wiki pages reference these URLs and are viewable by everyone. IDs are
  // random hashes so responses are immutable — safe to cache hard.
  app.get('/api/wiki/media/:id/file', async (req, res) => {
    try {
      const media = await memoryGet('SELECT * FROM wiki_media WHERE id = ?', [req.params.id], { cacheable: false });
      if (!media) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (media.storage === 'embedded' && media.data) {
        const safeName = String(media.filename || 'file').replace(/["\\\r\n]/g, '');
        res.setHeader('Content-Type', media.mime_type || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
        return res.send(Buffer.from(media.data, 'base64'));
      }
      const filePath = path.join(__dirname, 'public', media.url);
      if (fs.existsSync(filePath)) return res.sendFile(filePath);
      res.status(404).json({ error: 'File missing' });
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.delete('/api/wiki/media/:id', requireAuth, async (req, res) => {
    try {
      const media = await memoryGet('SELECT * FROM wiki_media WHERE id = ?', [req.params.id], { cacheable: false });
      if (!media) return res.status(404).json({ error: 'Not found' });
      // Embedded bytes live in the DB row — the row delete removes them.
      if (media.storage !== 'embedded') {
        const filePath = path.join(__dirname, 'public', media.url);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }
      
      let retries = 3;
      while (retries > 0) {
        try {
          await memoryRun('DELETE FROM wiki_media WHERE id = ?', [req.params.id]);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }
      
      res.json({ success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.get('/api/wiki/relations/:pageId', async (req, res) => {
    try {
      const relations = await memoryAll(`
        SELECT r.*, p1.title as from_title, p2.title as to_title
        FROM wiki_page_relations r
        LEFT JOIN guide_pages p1 ON r.from_page_id = p1.id
        LEFT JOIN guide_pages p2 ON r.to_page_id = p2.id
        WHERE r.from_page_id = ? OR r.to_page_id = ?
      `, [req.params.pageId, req.params.pageId]);
      res.json(relations);
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.post('/api/wiki/relations', requireAuth, async (req, res) => {
    try {
      const { from_page_id, to_page_id, relation_type, metadata } = req.body;
      if (!from_page_id || !to_page_id || !relation_type) {
        return res.status(400).json({ error: 'from_page_id, to_page_id, and relation_type required' });
      }
      const id = `rel_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      await memoryRun(`
        INSERT INTO wiki_page_relations (id, from_page_id, to_page_id, relation_type, metadata, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [id, from_page_id, to_page_id, relation_type, metadata || null, Date.now()]);
      res.json({ id, success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.delete('/api/wiki/relations/:id', requireAuth, async (req, res) => {
    try {
      const result = await memoryRun('DELETE FROM wiki_page_relations WHERE id = ?', [req.params.id]);
      if (result.changes === 0) return res.status(404).json({ error: 'Not found' });
      res.json({ success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.get('/api/wiki/templates', async (req, res) => {
    try {
      const templates = await memoryAll('SELECT * FROM wiki_templates ORDER BY name');
      res.json(templates);
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.post('/api/wiki/templates', requireAuth, requireWikiRole('admin'), async (req, res) => {
    try {
      const { name, layout } = req.body;
      if (!name || !layout) return res.status(400).json({ error: 'name and layout required' });
      const id = `tpl_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      await memoryRun(`
        INSERT INTO wiki_templates (id, name, layout, created_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `, [id, name, layout, req.user.id, Date.now()]);
      res.json({ id, success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.get('/api/wiki/templates/:name', async (req, res) => {
    try {
      const template = await memoryGet('SELECT * FROM wiki_templates WHERE name = ?', [req.params.name]);
      if (!template) return res.status(404).json({ error: 'Not found' });
      res.json(template);
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  // ── Version endpoint ───────────────────────────────────────────────────────

  app.get('/api/version', (req, res) => {
    res.json({ version: BUILD_VERSION });
  });

  // ── Legacy compatibility routes ───────────────────────────────────────────

  app.get('/api/wiki/guides', async (req, res) => {
    const rows = await memoryAll(`
      SELECT id, slug, title, category, metadata, version, updated_at
      FROM guide_pages ORDER BY sort_order, title
    `);
    res.json(rows);
  });

  app.get('/api/wiki/guides/:slug', async (req, res) => {
    const guide = await memoryGet('SELECT * FROM guide_pages WHERE slug = ?', [req.params.slug]);
    if (!guide) return res.status(404).json({error: 'Not found'});
    res.json(guide);
  });

  // Inner Ways reference data with trigger_effect
  app.get('/api/wiki/inner-ways', (req, res) => {
    try {
      const rows = Object.entries(INNER_WAYS_DB).map(function([name, data]) {
        return {
          name: name,
          type: data.type || '',
          path: data.path || '',
          weapons: data.weapons || [],
          trigger_effect: data.trigger_effect || data.desc || '',
          category: data.type === 'Universal' ? 'universal' : 'path_specific'
        };
      }).sort(function(a, b) { return a.name.localeCompare(b.name); });
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  // Aggregated dashboard endpoint — single response for initial page load
  app.get('/api/dashboard/initial', requireAuth, async (req, res) => {
    try {
      const { userId, role, managedGuilds, sharedGuilds } = req.user;
      const results = await Promise.all([
        // Profile
        (async () => {
          try {
            if (isStandaloneTursoMode()) {
              const mClient = getMemoryClient();
              const r = await mClient.execute({ sql: 'SELECT profile_data, username, updated_at FROM profiles WHERE user_id = ?', args: [userId] });
              return r.rows[0] ? { exists: true, profile: JSON.parse(r.rows[0].profile_data), username: r.rows[0].username } : { exists: false };
            }
            const row = await memoryGet('SELECT profile_data, username, updated_at FROM profiles WHERE user_id = ?', [userId]);
            return row ? { exists: true, profile: JSON.parse(row.profile_data), username: row.username } : { exists: false };
          } catch(e) { return { exists: false }; }
        })(),
        // Wiki pages count
        (async () => {
          try {
            const count = await memoryGet('SELECT COUNT(*) as cnt FROM guide_pages WHERE status = ?', ['published']);
            return { count: count?.cnt || 0 };
          } catch(e) { return { count: 0 }; }
        })(),
        // Wiki categories
        (async () => {
          try {
            return await memoryAll('SELECT * FROM wiki_categories ORDER BY sort_order, name');
          } catch(e) { return []; }
        })(),
        // Pending wiki edits (for mods)
        (async () => {
          if (role !== 'owner' && role !== 'server_admin') return { count: 0 };
          try {
            const count = await memoryGet('SELECT COUNT(*) as cnt FROM guide_changes WHERE status = ?', ['pending']);
            return { count: count?.cnt || 0 };
          } catch(e) { return { count: 0 }; }
        })(),
        // Guild info (if admin)
        (async () => {
          if (role !== 'owner' && role !== 'server_admin') return null;
          const allGuilds = [...new Set([...(sharedGuilds || []), ...(managedGuilds || [])])];
          if (allGuilds.length === 0) return null;
          try {
            return await memoryAll('SELECT guild_id, guild_name, member_count FROM guild_approval WHERE guild_id IN (' + allGuilds.map(() => '?').join(',') + ')', allGuilds);
          } catch(e) { return null; }
        })()
      ]);

      res.json({
        profile: results[0],
        wiki: { pages: results[1].count, categories: results[2], pendingEdits: results[3].count },
        guilds: results[4],
        features: await getUserFeatures(role, sharedGuilds, managedGuilds)
      });
    } catch(e) {
      console.error('[Dashboard Initial] Error:', e.message);
      res.status(500).json({ error: 'Failed to load dashboard data' });
    }
  });

  app.get('/wiki-mobile', (req, res) => {
    res.sendFile(path.join(__dirname, 'public/wiki/mobile.html'));
  });

  // --- Event System API Routes ---
  app.get('/api/guild/:guildId/channels-and-roles', requireGuildAccess, async (req, res) => {
    try {
      const { getClientInstance } = await import('../utils/clientInstance.js');
      const botClient = getClientInstance() || clientInstance;

      // 1. Try Discord Client instance cache first (instant, <1ms)
      if (botClient && !botClient.isDummy && botClient.guilds) {
        const guild = botClient.guilds.cache.get(req.params.guildId) || await botClient.guilds.fetch(req.params.guildId).catch(() => null);
        if (guild) {
          const channelsList = (guild.channels?.cache?.size > 0)
            ? Array.from(guild.channels.cache.values())
            : Array.from((await guild.channels.fetch().catch(() => null) || new Map()).values());

          const channels = channelsList
            .filter(c => c && (typeof c.isTextBased === 'function' ? c.isTextBased() : c.isTextBased) && !(typeof c.isThread === 'function' ? c.isThread() : c.isThread))
            .map(c => ({ id: c.id, name: c.name }));

          const rolesList = (guild.roles?.cache?.size > 0)
            ? Array.from(guild.roles.cache.values())
            : Array.from((await guild.roles.fetch().catch(() => null) || new Map()).values());

          const roles = rolesList
            .filter(r => r && r.name !== '@everyone')
            .map(r => ({ id: r.id, name: r.name, color: r.hexColor }));

          return res.json({ channels, roles });
        }
      }

      // 2. Fallback to Discord REST API using bot token
      if (process.env.DISCORD_TOKEN) {
        const { REST, Routes } = await import('discord.js');
        const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

        const channelsData = await rest.get(Routes.guildChannels(req.params.guildId)).catch(() => []);
        const rolesData = await rest.get(Routes.guildRoles(req.params.guildId)).catch(() => []);

        const channels = (channelsData || [])
          .filter(c => [0, 5].includes(c.type)) // 0: GUILD_TEXT, 5: GUILD_ANNOUNCEMENT
          .map(c => ({ id: c.id, name: c.name }));

        const roles = (rolesData || [])
          .filter(r => r && r.name !== '@everyone')
          .map(r => ({ id: r.id, name: r.name, color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : '#99AAB5' }));

        return res.json({ channels, roles });
      }

      res.json({ channels: [], roles: [] });
    } catch (e) {
      console.error('❌ Error fetching channels and roles:', e);
      res.status(500).json({ error: 'Failed to fetch channels and roles' });
    }
  });

  // ── Public Event Roster (No auth required — linked from Discord "Check Roster" button) ──
  app.get('/api/events/:eventId/roster', async (req, res) => {
    try {
      const { getEvent, getParticipants } = await loadEventsDb();
      const { getEventRoles } = await loadEventRolesDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });

      const [participants, eventRoles] = await Promise.all([
        getParticipants(req.params.eventId),
        getEventRoles(req.params.eventId)
      ]);

      // Only expose safe public fields — no form responses, no internal IDs
      const safeParticipants = participants.map(p => ({
        username: p.username,
        status: p.status,
        role_selected: p.role_selected || null,
        approval_status: p.approval_status || 'approved',
        check_in_time: p.check_in_time || null
      }));

      const safeEvent = {
        id: event.id,
        title: event.title,
        description: event.description,
        start_time: event.start_time || event.timestamp,
        end_time: event.end_time || null,
        status: event.status,
        max_participants: event.max_participants,
        guild_id: event.guild_id
      };

      res.json({ event: safeEvent, participants: safeParticipants, eventRoles });
    } catch (e) {
      console.error('❌ Error fetching public event roster:', e);
      res.status(500).json({ error: 'Failed to fetch event roster' });
    }
  });

  // ── Member Events & Registration (Accessible to all members) ─────────────
  app.get('/api/user-events', requireAuth, async (req, res) => {
    try {
      const { getParticipants, getCustomFields, getFormResponsesForUser } = await loadEventsDb();
      const { getEventRoles } = await loadEventRolesDb();
      const userId = req.user.userId;

      // Get all active & published/paused events from memory database across all servers
      const rows = await memoryAll("SELECT * FROM events WHERE (status IS NULL OR status NOT IN ('cancelled', 'deleted')) ORDER BY start_time ASC, timestamp ASC");

      const botClient = getClientInstance() || clientInstance;

      // Pre-resolve guild names & icons asynchronously
      const guildInfoCache = {};
      for (const ev of rows) {
        if (ev.guild_id && !guildInfoCache[ev.guild_id]) {
          let g = botClient?.guilds?.cache?.get(ev.guild_id);

          let name = g?.name;
          let icon = g?.iconURL?.({ extension: 'png', size: 64 }) || g?.iconURL?.() || null;

          if (!name) {
            try {
              const approvalRow = await memoryGet('SELECT guild_name FROM guild_approval WHERE guild_id = ?', [ev.guild_id]);
              if (approvalRow && approvalRow.guild_name) {
                name = approvalRow.guild_name;
              }
            } catch (err) {}
          }

          if (!name) {
            try {
              const confRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [ev.guild_id]);
              if (confRow && confRow.config_data) {
                const parsed = JSON.parse(confRow.config_data);
                if (parsed.guild_name) name = parsed.guild_name;
              }
            } catch (err) {}
          }

          guildInfoCache[ev.guild_id] = {
            name: name || null,
            icon: icon
          };
        }
      }

      const events = rows.map(async ev => {
        // These four reads are independent — fetch concurrently so a single
        // event row costs one round-trip instead of four in HTTP (Turso) mode.
        const [participants, customFields, eventRoles, myResponses] = await Promise.all([
          getParticipants(ev.id),
          getCustomFields(ev.id),
          getEventRoles(ev.id),
          getFormResponsesForUser(ev.id, userId)
        ]);
        const myParticipant = participants.find(p => String(p.user_id) === String(userId)) || null;

        const acceptedCount = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
        const waitlistCount = participants.filter(p => p.status === 'waitlist').length;
        
        const enrichedRoles = eventRoles.map(r => {
          const roleSignups = participants.filter(p => p.role_selected === r.name && p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
          return {
            ...r,
            current_slots: roleSignups,
            is_full: r.max_slots > 0 && roleSignups >= r.max_slots
          };
        });

        const info = guildInfoCache[ev.guild_id] || { name: `Server (${ev.guild_id})`, icon: null };

        return {
          ...ev,
          guild_name: info.name,
          guild_icon: info.icon,
          participant_count: acceptedCount,
          waitlist_count: waitlistCount,
          is_full: ev.max_participants > 0 && acceptedCount >= ev.max_participants,
          my_registration: myParticipant ? {
            status: myParticipant.status,
            role_selected: myParticipant.role_selected,
            approval_status: myParticipant.approval_status || 'approved',
            timestamp: myParticipant.timestamp
          } : null,
          my_responses: myResponses.reduce((acc, r) => { acc[r.field_id] = r.response_value; return acc; }, {}),
          event_roles: enrichedRoles,
          custom_fields: customFields
        };
      });

      res.json(await Promise.all(events));
    } catch (e) {
      console.error('❌ Error fetching user events:', e);
      res.status(500).json({ error: 'Failed to fetch user events' });
    }
  });

  app.post('/api/user-events/:eventId/register', requireAuth, async (req, res) => {
    try {
      const { eventId } = req.params;
      const userId = req.user.userId;
      const { getEvent, getParticipants, upsertParticipant, saveFormResponse } = await loadEventsDb();
      const { getEventRoles } = await loadEventRolesDb();
      const { queueEventEmbedSync, handleAutoRoleAssignment } = await import('../services/eventSyncService.js');

      const { getProfile } = await import('../database/db.js');
      const profile = getProfile(userId);
      const ign = profile?.game_username?.trim();
      const { status = 'accepted', role_selected = null, form_responses = {} } = req.body;

      if (!ign && status !== 'absent') {
        return res.status(400).json({
          error: 'In-Game Name (IGN) Required',
          requiresIgn: true,
          message: 'You must set your In-Game Name (IGN) on your Player Card before registering for community events.'
        });
      }

      const username = ign || req.user.username || req.user.tag || 'Member';

      const event = await getEvent(eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });

      let finalStatus = status;
      let approvalStatus = event.require_approval ? 'pending' : 'approved';

      if (status === 'accepted') {
        const participants = await getParticipants(eventId);
        const acceptedCount = participants.filter(p => String(p.user_id) !== String(userId) && p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;

        let isFull = event.max_participants > 0 && acceptedCount >= event.max_participants;

        if (role_selected) {
          const roles = await getEventRoles(eventId);
          const targetRole = roles.find(r => r.name === role_selected);
          if (targetRole && targetRole.max_slots > 0) {
            const roleCount = participants.filter(p => String(p.user_id) !== String(userId) && p.role_selected === role_selected && p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
            if (roleCount >= targetRole.max_slots) {
              isFull = true;
            }
          }
        }

        if (isFull) {
          if (event.allow_waitlist) {
            finalStatus = 'waitlist';
          } else {
            return res.status(400).json({ error: 'Event capacity reached.' });
          }
        }
      }

      await upsertParticipant({
        event_id: eventId,
        user_id: userId,
        username: username,
        status: finalStatus,
        role_selected: role_selected,
        approval_status: approvalStatus
      });

      if (form_responses && typeof form_responses === 'object') {
        for (const [fieldId, val] of Object.entries(form_responses)) {
          await saveFormResponse({
            event_id: eventId,
            user_id: userId,
            field_id: fieldId,
            response_value: String(val)
          });
        }
      }

      if (event.auto_role_id && approvalStatus === 'approved' && finalStatus === 'accepted') {
        handleAutoRoleAssignment(event.guild_id, userId, event.auto_role_id, true);
      }

      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, eventId);

      res.json({ success: true, status: finalStatus, approval_status: approvalStatus });
    } catch (e) {
      console.error('❌ Error registering for event:', e);
      res.status(500).json({ error: 'Failed to register for event' });
    }
  });

  app.post('/api/user-events/:eventId/cancel', requireAuth, async (req, res) => {
    try {
      const { getEvent, removeParticipant, promoteFromWaitlist } = await loadEventsDb();
      const { queueEventEmbedSync, handleAutoRoleAssignment } = await import('../services/eventSyncService.js');
      const { eventId } = req.params;
      const userId = req.user.userId;

      const event = await getEvent(eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });

      await removeParticipant(eventId, userId);

      if (event.auto_role_id) {
        handleAutoRoleAssignment(event.guild_id, userId, event.auto_role_id, false);
      }

      const promoted = await promoteFromWaitlist(eventId);
      if (promoted && event.auto_role_id) {
        handleAutoRoleAssignment(event.guild_id, promoted.user_id, event.auto_role_id, true);
      }

      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, eventId);

      res.json({ success: true, promoted: promoted ? promoted.username : null });
    } catch (e) {
      console.error('❌ Error canceling event registration:', e);
      res.status(500).json({ error: 'Failed to cancel registration' });
    }
  });

  app.get('/api/guild/:guildId/events', requireGuildAccess, async (req, res) => {
    try {
      const { getEventsForGuild, getParticipants, getCustomFields } = await loadEventsDb();
      const events = await getEventsForGuild(req.params.guildId);
      const enriched = events.map(async ev => {
        const [participants, customFields] = await Promise.all([
          getParticipants(ev.id),
          getCustomFields(ev.id)
        ]);
        const accepted = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
        const waitlist = participants.filter(p => p.status === 'waitlist').length;
        const pending = participants.filter(p => (p.approval_status || 'approved') === 'pending').length;
        return {
          ...ev,
          participant_count: accepted,
          waitlist_count: waitlist,
          pending_count: pending,
          custom_fields_count: customFields.length
        };
      });
      res.json(await Promise.all(enriched));
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch events' });
    }
  });

  app.get('/api/guild/:guildId/events/:eventId', requireGuildAccess, async (req, res) => {
    try {
      const { getEvent, getParticipants, getCustomFields, getFormResponses, getTeams } = await loadEventsDb();
      const { getEventRoles } = await loadEventRolesDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });
      const [participants, customFields, formResponses, teams, eventRoles] = await Promise.all([
        getParticipants(req.params.eventId),
        getCustomFields(req.params.eventId),
        getFormResponses(req.params.eventId),
        getTeams(req.params.eventId),
        getEventRoles(req.params.eventId)
      ]);

      res.json({ event, participants, customFields, formResponses, teams, eventRoles });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch event details' });
    }
  });

  app.get('/api/guild/:guildId/events/series/:seriesId/latest', requireGuildAccess, async (req, res) => {
    try {
      const { getEventsForGuild } = await loadEventsDb();
      const events = await getEventsForGuild(req.params.guildId);
      const seriesEvents = events.filter(e => e.series_id === req.params.seriesId || e.id === req.params.seriesId);
      if (seriesEvents.length === 0) return res.status(404).json({ error: 'Series not found' });
      
      seriesEvents.sort((a, b) => (b.start_time || b.timestamp) - (a.start_time || a.timestamp));
      const activeEvent = seriesEvents.find(e => e.status === 'published' || e.status === 'paused') || seriesEvents[0];
      res.json(activeEvent);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch series latest event' });
    }
  });

  // ── Guild Role Library CRUD ────────────────────────────────────────────────
  app.get('/api/guild/:guildId/event-guild-roles', requireGuildAccess, async (req, res) => {
    try {
      const { getGuildRoles } = await loadEventRolesDb();
      res.json(await getGuildRoles(req.params.guildId));
    } catch (e) { res.status(500).json({ error: 'Failed to fetch guild roles' }); }
  });

  app.post('/api/guild/:guildId/event-guild-roles', requireGuildAccess, async (req, res) => {
    try {
      if (!req.body?.name || !req.body.name.trim()) return res.status(400).json({ error: 'Role name is required' });
      const { saveGuildRole } = await loadEventRolesDb();
      const { randomUUID } = await import('crypto');
      const id = randomUUID();
      await saveGuildRole({ id, guild_id: req.params.guildId, name: req.body.name.trim(), emoji: req.body.emoji || null, color: req.body.color || null });
      res.json({ success: true, id });
    } catch (e) { res.status(500).json({ error: 'Failed to save guild role' }); }
  });

  app.delete('/api/guild/:guildId/event-guild-roles/:roleId', requireGuildAccess, async (req, res) => {
    try {
      const { deleteGuildRole } = await loadEventRolesDb();
      await deleteGuildRole(req.params.roleId);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Failed to delete guild role' }); }
  });

  // ── Per-Event Roles CRUD ───────────────────────────────────────────────────
  app.get('/api/guild/:guildId/events/:eventId/roles', requireGuildAccess, async (req, res) => {
    try {
      const { getEventRoles } = await loadEventRolesDb();
      res.json(await getEventRoles(req.params.eventId));
    } catch (e) { res.status(500).json({ error: 'Failed to fetch event roles' }); }
  });

  app.put('/api/guild/:guildId/events/:eventId/roles', requireGuildAccess, async (req, res) => {
    try {
      const { saveEventRolesBatch } = await loadEventRolesDb();
      const { queueEventEmbedSync } = await import('../services/eventSyncService.js');
      await saveEventRolesBatch(req.params.eventId, req.body.roles || []);
      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (e) {
      console.error('❌ Error saving event roles:', e);
      res.status(500).json({ error: 'Failed to save event roles' });
    }
  });

  app.get('/api/guild/:guildId/events/:eventId/judges', requireGuildAccess, async (req, res) => {
    try {
      const { getTournamentJudges } = await loadEventsDb();
      res.json(await getTournamentJudges(req.params.eventId));
    } catch (e) { res.status(500).json({ error: 'Failed to fetch judges' }); }
  });

  app.post('/api/guild/:guildId/events/:eventId/judges', requireGuildAccess, async (req, res) => {
    try {
      const { addTournamentJudge } = await loadEventsDb();
      const { queueEventEmbedSync } = await import('../services/eventSyncService.js');
      const userId = (req.body.userId || '').replace(/[^0-9]/g, '');
      if (!userId) return res.status(400).json({ error: 'Valid User ID required' });
      await addTournamentJudge(req.params.eventId, userId, req.user.userId);
      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Failed to add judge' }); }
  });

  app.delete('/api/guild/:guildId/events/:eventId/judges/:userId', requireGuildAccess, async (req, res) => {
    try {
      const { removeTournamentJudge } = await loadEventsDb();
      const { queueEventEmbedSync } = await import('../services/eventSyncService.js');
      await removeTournamentJudge(req.params.eventId, req.params.userId);
      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Failed to remove judge' }); }
  });


  app.post('/api/guild/:guildId/events', requireGuildAccess, async (req, res) => {
    try {
      const { createEvent, saveCustomFieldsBatch } = await loadEventsDb();
      const { queueEventEmbedSync, handleAutoChannelCreation } = await import('../services/eventSyncService.js');
      const { randomUUID } = await import('crypto');
      const eventId = randomUUID();

      const parseEventTime = (val) => {
        if (!val) return null;
        if (typeof val === 'number') return val;
        const str = String(val).trim();
        const parsed = new Date(str).getTime();
        return isNaN(parsed) ? null : parsed;
      };

      const startTime = parseEventTime(req.body.start_time) || parseEventTime(req.body.timestamp) || (Date.now() + 86400000);
      const endTime = parseEventTime(req.body.end_time);
      const regOpen = parseEventTime(req.body.reg_open_time);
      const regClose = parseEventTime(req.body.reg_close_time);

      const eventData = {
        id: eventId,
        guild_id: req.params.guildId,
        channel_id: req.body.channel_id || '',
        title: req.body.title || 'New Event',
        description: req.body.description || '',
        timestamp: startTime,
        start_time: startTime,
        end_time: endTime,
        reg_open_time: regOpen,
        reg_close_time: regClose,
        max_participants: parseInt(req.body.max_participants || 0, 10),
        allow_waitlist: req.body.allow_waitlist !== false,
        require_approval: Boolean(req.body.require_approval),
        auto_role_id: req.body.auto_role_id || null,
        auto_channel_type: req.body.auto_channel_type || 'none',
        template_id: req.body.template_id || null,
        banner_url: req.body.banner_url || null,
        ping_everyone: req.body.ping_everyone ? 1 : 0,
        channel_config: req.body.channel_config || null,
        recurrence_type: req.body.recurrence_type || 'none',
        recurrence_days: req.body.recurrence_days || [],
        recurrence_weeks: parseInt(req.body.recurrence_weeks || 0, 10),
        event_type: req.body.event_type || 'standard',
        reward: req.body.reward || null,
        winner_count: parseInt(req.body.winner_count || 1, 10),
        tournament_format: req.body.tournament_format || '1v1',
        max_lives: parseInt(req.body.max_lives || 1, 10),
        leader_id: req.user.userId,
        status: 'published'
      };

      await createEvent(eventData);

      if (Array.isArray(req.body.custom_fields) && req.body.custom_fields.length > 0) {
        await saveCustomFieldsBatch(eventId, req.body.custom_fields);
      }

      if (eventData.channel_id) {
        const botClient = getClientInstance() || clientInstance;
        queueEventEmbedSync(botClient, eventId);
        // Channel creation mirrors event state — safe to coalesce per event.
        queueDiscordSync(
          req.params.guildId,
          'event-auto-channel',
          () => handleAutoChannelCreation(botClient, eventData),
          { key: `auto-channel:${eventId}` }
        );

        if (eventData.recurrence_type && eventData.recurrence_type !== 'none') {
          const { sendRecurringEventNotifications } = await import('../services/eventSyncService.js');
          // Notifications are events, not state: every one must be delivered.
          queueDiscordSync(
            req.params.guildId,
            'event-recurring-notify',
            () => sendRecurringEventNotifications(botClient, eventData),
            { coalesce: false }
          );
        }
      }

      res.json({ success: true, id: eventId });
    } catch (e) {
      console.error('❌ Error in POST /api/guild/:guildId/events:', e);
      res.status(500).json({ error: 'Failed to create event' });
    }
  });

  app.put('/api/guild/:guildId/events/:eventId', requireGuildAccess, async (req, res) => {
    try {
      const { updateEvent, saveCustomFieldsBatch, getEvent } = await loadEventsDb();
      const { queueEventEmbedSync, sendRecurringEventNotifications } = await import('../services/eventSyncService.js');

      const parseEventTime = (val) => {
        if (!val) return null;
        if (typeof val === 'number') return val;
        const str = String(val).trim();
        const parsed = new Date(str).getTime();
        return isNaN(parsed) ? null : parsed;
      };

      const updates = {};
      if (req.body.title !== undefined) updates.title = req.body.title;
      if (req.body.description !== undefined) updates.description = req.body.description;
      if (req.body.channel_id !== undefined) updates.channel_id = req.body.channel_id;
      if (req.body.banner_url !== undefined) updates.banner_url = req.body.banner_url;
      if (req.body.embed_color !== undefined) updates.embed_color = req.body.embed_color;
      if (req.body.max_participants !== undefined) updates.max_participants = parseInt(req.body.max_participants, 10);
      if (req.body.allow_waitlist !== undefined) updates.allow_waitlist = req.body.allow_waitlist ? 1 : 0;
      if (req.body.require_approval !== undefined) updates.require_approval = req.body.require_approval ? 1 : 0;
      if (req.body.ping_everyone !== undefined) updates.ping_everyone = req.body.ping_everyone ? 1 : 0;
      if (req.body.channel_config !== undefined) updates.channel_config = req.body.channel_config;
      if (req.body.auto_role_id !== undefined) updates.auto_role_id = req.body.auto_role_id;
      if (req.body.auto_channel_type !== undefined) updates.auto_channel_type = req.body.auto_channel_type;
      if (req.body.template_id !== undefined) updates.template_id = req.body.template_id || null;
      if (req.body.status !== undefined) updates.status = req.body.status;
      if (req.body.recurrence_type !== undefined) updates.recurrence_type = req.body.recurrence_type;
      if (req.body.recurrence_days !== undefined) updates.recurrence_days = req.body.recurrence_days;
      if (req.body.recurrence_weeks !== undefined) updates.recurrence_weeks = parseInt(req.body.recurrence_weeks, 10) || 0;
      if (req.body.event_type !== undefined) updates.event_type = req.body.event_type;
      if (req.body.reward !== undefined) updates.reward = req.body.reward;
      if (req.body.winner_count !== undefined) updates.winner_count = parseInt(req.body.winner_count, 10);
      if (req.body.tournament_format !== undefined) updates.tournament_format = req.body.tournament_format;
      if (req.body.placement_mode !== undefined) updates.placement_mode = req.body.placement_mode;
      if (req.body.max_lives !== undefined) updates.max_lives = parseInt(req.body.max_lives, 10) || 1;

      if (req.body.start_time !== undefined) {
        const st = parseEventTime(req.body.start_time);
        if (st !== null) { updates.start_time = st; updates.timestamp = st; }
      }
      if (req.body.end_time !== undefined) {
        const et = parseEventTime(req.body.end_time);
        if (et !== null) updates.end_time = et;
      }

      await updateEvent(req.params.eventId, updates);

      if (Array.isArray(req.body.custom_fields)) {
        await saveCustomFieldsBatch(req.params.eventId, req.body.custom_fields);
      }

      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);

      res.json({ success: true });
    } catch (e) {
      console.error('❌ Error in PUT /api/guild/:guildId/events/:eventId:', e);
      res.status(500).json({ error: 'Failed to update event' });
    }
  });

  // ── Custom Sticker Management APIs ────────────────────────────────────────
  app.get('/api/stickers', requireAuth, async (req, res) => {
    try {
      // Uncached: keeps base64 payloads out of the read cache; also works before
      // the new columns exist on the cloud DB.
      const stickers = await memoryAll('SELECT * FROM custom_stickers ORDER BY created_at DESC', [], { cacheable: false });
      res.json(stickers.map(({ data, ...rest }) => rest));
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch stickers' });
    }
  });

  app.post('/api/stickers/upload', requireAuth, (req, res) => {
    uploadMiddleware(req, res, async function (err) {
      try {
        const userRole = req.user.role;
        const guildId = req.body.guild_id || 'global';
        const name = req.body.name || 'Sticker';

        const isOwner = userRole === 'owner';
        const isGuildAdmin = req.user.managedGuilds && req.user.managedGuilds.includes(guildId);
        if (!isOwner && !isGuildAdmin) {
          return res.status(403).json({ error: 'Only Server Owners / Admins or Bot Owner can upload stickers.' });
        }

        if (!isOwner) {
          const countRow = await memoryGet('SELECT COUNT(*) as count FROM custom_stickers WHERE guild_id = ?', [guildId]);
          if (countRow && countRow.count >= 10) {
            return res.status(400).json({ error: 'Upload limit reached. Non-owner server admins can upload up to 10 custom stickers per server.' });
          }
        }

        // Resolve the sticker image to a buffer — multer temp file (read only
        // when embedding) or a legacy JSON base64 payload.
        let buffer = null;
        let diskPath = null;
        let mimeType = 'image/png';
        if (req.file) {
          buffer = shouldEmbedMedia(req.file.size) ? fs.readFileSync(req.file.path) : null;
          diskPath = req.file.path;
          mimeType = req.file.mimetype || 'image/png';
        } else if (req.body && req.body.data) {
          buffer = Buffer.from(req.body.data.replace(/^data:image\/\w+;base64,/, ''), 'base64');
          if (!buffer.length) return res.status(400).json({ error: 'No image data provided' });
          const ext = (req.body.filename || 'sticker.png').split('.').pop().toLowerCase();
          const extMime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon' }[ext];
          mimeType = req.body.mimeType || extMime || 'image/png';
        } else {
          return res.status(400).json({ error: 'No image file provided' });
        }

        const embed = shouldEmbedMedia(buffer ? buffer.length : 0) && !!buffer;
        const stickerId = crypto.randomUUID();
        let imageUrl = '';

        // Oversized files from the base64 branch still need a disk home.
        if (!embed && buffer && !req.file) {
          const ext = path.extname(req.body.filename || 'sticker.png').toLowerCase() || '.png';
          diskPath = path.join(MEDIA_DIR, `sticker_${crypto.randomBytes(8).toString('hex')}${ext}`);
          fs.writeFileSync(diskPath, buffer);
        }
        imageUrl = embed
          ? `/api/stickers/${stickerId}/file`
          : `/uploads/${req.file ? req.file.filename : path.basename(diskPath)}`;

        await ensureTableColumns('custom_stickers', STICKER_COLUMNS);
        let retries = 3;
        while (true) {
          try {
            await memoryRun(
              'INSERT INTO custom_stickers (id, guild_id, uploaded_by, name, image_url, storage, data, mime_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              [
                stickerId, guildId, req.user.userId, name, imageUrl,
                embed ? 'embedded' : 'disk',
                embed ? buffer.toString('base64') : null,
                mimeType,
                buffer ? buffer.length : (req.file ? req.file.size : 0),
                Date.now()
              ]
            );
            break;
          } catch (dbErr) {
            const isLock = dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied');
            if (isLock && retries > 1) {
              retries--;
              await new Promise(r => setTimeout(r, 1000));
            } else {
              if (diskPath && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
              throw dbErr;
            }
          }
        }
        // Embedded bytes live in the row — the temp disk file is not needed.
        if (embed && diskPath && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);

        res.json({ success: true, sticker: { id: stickerId, guild_id: guildId, name, image_url: imageUrl } });
      } catch (uploadErr) {
        console.error('❌ Sticker upload error:', uploadErr);
        res.status(500).json({ error: 'Failed to save sticker' });
      }
    });
  });

  // Serve embedded (Turso-stored) and legacy disk-backed sticker files. Public:
  // sticker icons appear on public rosters/signups; the bot reads its replica.
  app.get('/api/stickers/:stickerId/file', async (req, res) => {
    try {
      const sticker = await memoryGet('SELECT * FROM custom_stickers WHERE id = ?', [req.params.stickerId], { cacheable: false });
      if (!sticker) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (sticker.storage === 'embedded' && sticker.data) {
        const safeName = String(sticker.name || 'sticker').replace(/["\\\r\n]/g, '');
        res.setHeader('Content-Type', sticker.mime_type || 'image/png');
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
        return res.send(Buffer.from(sticker.data, 'base64'));
      }
      const filePath = path.join(__dirname, 'public', sticker.image_url);
      if (fs.existsSync(filePath)) return res.sendFile(filePath);
      res.status(404).json({ error: 'File missing' });
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.delete('/api/stickers/:stickerId', requireAuth, async (req, res) => {
    try {
      const sticker = await memoryGet('SELECT * FROM custom_stickers WHERE id = ?', [req.params.stickerId], { cacheable: false });
      if (!sticker) return res.status(404).json({ error: 'Sticker not found' });

      const isOwner = req.user.role === 'owner';
      const isUploader = String(sticker.uploaded_by) === String(req.user.userId);

      if (!isOwner && !isUploader) {
        return res.status(403).json({ error: 'Permission denied: Only the uploader or the Bot Owner can delete this sticker.' });
      }

      // Embedded bytes live in the DB row — the row delete removes them.
      if (sticker.storage !== 'embedded') {
        const filePath = path.join(__dirname, 'public', sticker.image_url);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }

      await memoryRun('DELETE FROM custom_stickers WHERE id = ?', [req.params.stickerId]);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete sticker' });
    }
  });

  app.delete('/api/guild/:guildId/events/:eventId', requireGuildAccess, async (req, res) => {
    try {
      const { deleteEvent, updateEvent, getEvent } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (event && event.channel_id && event.message_id) {
        const botClient = getClientInstance() || clientInstance;
        if (botClient && !botClient.isDummy) {
          // Deleting the announcement is a state mirror of "event is gone" —
          // queued so a slow or rate-limited Discord never delays the response.
          queueDiscordSync(
            req.params.guildId,
            'event-embed-delete',
            async () => {
              const ch = botClient.channels.cache.get(event.channel_id)
                || await botClient.channels.fetch(event.channel_id).catch(() => null);
              if (!ch) return;
              const msg = await ch.messages.fetch(event.message_id).catch(() => null);
              if (msg) await msg.delete().catch(() => null);
            },
            { key: `event-embed:${req.params.eventId}` }
          );
        }
      }

      if (req.query.permanent === 'true') {
        await deleteEvent(req.params.eventId);
      } else {
        // Soft delete / archive to Event History as cancelled
        await updateEvent(req.params.eventId, { status: 'cancelled' });
      }
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete event' });
    }
  });

  app.put('/api/guild/:guildId/events/:eventId/participants/:userId', requireGuildAccess, async (req, res) => {
    try {
      if (!req.body?.approval_status && !req.body?.status) {
        return res.status(400).json({ error: 'approval_status or status required' });
      }
      const { getEvent, updateParticipantApproval, upsertParticipant } = await loadEventsDb();
      const { queueEventEmbedSync, handleAutoRoleAssignment } = await import('../services/eventSyncService.js');
      const { eventId, userId } = req.params;

      const event = await getEvent(eventId);
      if (!event) {
        return res.status(404).json({ error: 'Event not found' });
      }

      if (req.body.approval_status) {
        await updateParticipantApproval(eventId, userId, req.body.approval_status, req.body.check_in_time || null);
      } else if (req.body.status) {
        await upsertParticipant({
          event_id: eventId,
          user_id: userId,
          username: req.body.username || 'User',
          status: req.body.status,
          approval_status: req.body.approval_status || 'approved',
          check_in_time: req.body.check_in_time || null
        });
      }

      if (req.body.auto_role_id) {
        const add = req.body.approval_status === 'approved' || req.body.status === 'accepted';
        handleAutoRoleAssignment(req.params.guildId, userId, req.body.auto_role_id, add);
      }

      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, eventId);

      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update participant' });
    }
  });

  app.get('/api/guild/:guildId/events/:eventId/export', requireGuildAccess, async (req, res) => {
    try {
      const { getEvent, getParticipants, getCustomFields, getFormResponses } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).send('Event not found');

      const [participants, customFields, responses] = await Promise.all([
        getParticipants(req.params.eventId),
        getCustomFields(req.params.eventId),
        getFormResponses(req.params.eventId)
      ]);

      const fieldMap = {};
      for (const r of responses) {
        if (!fieldMap[r.user_id]) fieldMap[r.user_id] = {};
        fieldMap[r.user_id][r.field_id] = r.response_value;
      }

      const format = req.query.format === 'json' ? 'json' : 'csv';

      if (format === 'json') {
        const exportData = participants.map(p => ({
          user_id: p.user_id,
          username: p.username,
          status: p.status,
          role_selected: p.role_selected || '',
          approval_status: p.approval_status || 'approved',
          checked_in: Boolean(p.check_in_time),
          signup_time: new Date(p.timestamp).toISOString(),
          custom_responses: customFields.reduce((acc, f) => {
            acc[f.label] = fieldMap[p.user_id]?.[f.id] || '';
            return acc;
          }, {})
        }));
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="event_${event.id}_roster.json"`);
        return res.send(JSON.stringify(exportData, null, 2));
      }

      // CSV Export
      const headers = ['User ID', 'Username', 'Status', 'Role Selected', 'Approval Status', 'Checked In', 'Signup Time', ...customFields.map(f => f.label)];
      const csvRows = [headers.join(',')];

      for (const p of participants) {
        const row = [
          `"${p.user_id}"`,
          `"${(p.username || '').replace(/"/g, '""')}"`,
          `"${p.status}"`,
          `"${(p.role_selected || '').replace(/"/g, '""')}"`,
          `"${p.approval_status || 'approved'}"`,
          `"${p.check_in_time ? 'Yes' : 'No'}"`,
          `"${new Date(p.timestamp).toLocaleString()}"`,
          ...customFields.map(f => `"${(fieldMap[p.user_id]?.[f.id] || '').replace(/"/g, '""')}"`)
        ];
        csvRows.push(row.join(','));
      }

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="event_${event.id}_roster.csv"`);
      res.send(csvRows.join('\n'));
    } catch (e) {
      res.status(500).send('Failed to generate export');
    }
  });

  app.get('/api/guild/:guildId/event-templates', requireGuildAccess, async (req, res) => {
    try {
      const { getTemplates } = await loadEventsDb();
      const templates = await getTemplates(req.params.guildId);
      res.json(templates);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch templates' });
    }
  });

  app.post('/api/guild/:guildId/event-templates', requireGuildAccess, async (req, res) => {
    try {
      const { saveTemplate } = await loadEventsDb();
      const { randomUUID } = await import('crypto');
      const templateData = {
        id: req.body.id || randomUUID(),
        guild_id: req.params.guildId,
        name: req.body.name || 'New Template',
        roles: req.body.roles || [],
        layout_config: req.body.layout_config || {},
        created_by: req.user.userId
      };
      await saveTemplate(templateData);
      res.json({ success: true, id: templateData.id });
    } catch (e) {
      res.status(500).json({ error: 'Failed to save template' });
    }
  });

  app.put('/api/guild/:guildId/event-templates/:templateId', requireGuildAccess, async (req, res) => {
    try {
      const { getTemplate, saveTemplate } = await loadEventsDb();
      const existing = await getTemplate(req.params.templateId);
      if (!existing) return res.status(404).json({ error: 'Template not found' });
      await saveTemplate({
        id: req.params.templateId,
        guild_id: req.params.guildId,
        name: req.body.name || existing.name,
        roles: req.body.roles !== undefined ? req.body.roles : existing.roles,
        layout_config: req.body.layout_config || existing.layout_config || {},
        created_by: existing.created_by || req.user.userId
      });
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update template' });
    }
  });

  app.delete('/api/guild/:guildId/event-templates/:templateId', requireGuildAccess, async (req, res) => {
    try {
      await memoryRun(`DELETE FROM event_templates WHERE id = ? AND guild_id = ?`, [req.params.templateId, req.params.guildId]);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete template' });
    }
  });

  // ── Public Roster page — served without auth ─────────────────────────────
  app.get('/roster/:eventId', (req, res) => {
    const rosterPath = path.join(__dirname, 'public', 'roster.html');
    let html = fs.readFileSync(rosterPath, 'utf8');
    html = bustAssetCache(html);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  });

  // ── Public Dedicated Tournament Match History & Bracket page — served without auth ──
  app.get('/tournament/:eventId', (req, res) => {
    const tourneyPath = path.join(__dirname, 'public', 'tournament.html');
    let html = fs.readFileSync(tourneyPath, 'utf8');
    html = bustAssetCache(html);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  });

  function checkCanManageEvent(user, event, judges = []) {
    if (!user || !user.userId || !event) return false;

    const userId = String(user.userId);
    const botOwnerId = String(process.env.BOT_OWNER_ID || OWNER_ID || '533451328014385182');

    // 1. Bot Owner (Global Superadmin)
    if (userId === botOwnerId || user.role === 'owner') return true;

    // 2. Event Host / Leader
    if (event.leader_id && userId === String(event.leader_id)) return true;

    // 3. Assigned Judge for this event
    const judgeList = (judges || []).map(String);
    if (judgeList.includes(userId)) return true;

    // 4. Server Owner / Server Admin of THIS SPECIFIC GUILD ONLY
    if (event.guild_id) {
      const eventGuildId = String(event.guild_id);
      const managedGuilds = Array.isArray(user.managedGuilds) ? user.managedGuilds.map(String) : [];
      if (managedGuilds.includes(eventGuildId)) return true;

      if (user.guilds && Array.isArray(user.guilds)) {
        const g = user.guilds.find(item => String(item.id) === eventGuildId);
        if (g && (g.owner || (g.permissions & 0x8) === 0x8 || (g.permissions & 0x20) === 0x20)) {
          return true;
        }
      }
    }

    return false;
  }

  app.get('/api/tournament/:eventId', optionalAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    try {
      const { getEvent, getParticipants, getTournamentJudges, getTournamentMatches, getDiscordUsersMap } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const matches = await getTournamentMatches(req.params.eventId);

      // Compute lightweight ETag based on event & match timestamps
      const maxMatchTs = matches.reduce((max, m) => Math.max(max, m.updated_at || m.created_at || 0), 0);
      const etag = `W/"t-${event.id}-${event.updated_at || event.timestamp}-${matches.length}-${maxMatchTs}"`;
      res.setHeader('ETag', etag);

      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }

      const [participants, judges] = await Promise.all([
        getParticipants(req.params.eventId),
        getTournamentJudges(req.params.eventId)
      ]);

      const userId = req.user ? req.user.userId : null;
      const canManage = checkCanManageEvent(req.user, event, judges);

      // Collect ALL user IDs we'll need labels for (participants + judges + host + match players)
      const allPlayerKeys = matches.flatMap(m => [...(m.player_ids || []), m.winner_id].filter(Boolean));
      const rawUserIds = new Set([
        ...participants.map(p => p.user_id),
        ...judges,
        event.leader_id,
        ...allPlayerKeys.map(k => {
          if (!k || String(k).startsWith('BYE')) return null;
          const parts = String(k).split('§');
          return parts.length === 3 ? parts[0] : (/^\d{17,20}$/.test(k) ? k : null);
        }).filter(Boolean)
      ].filter(Boolean));

      // Single bulk DB query — replaces N getProfile() calls
      const discordUsersMap = await getDiscordUsersMap([...rawUserIds]);

      // Helper: resolve a user ID to label from the cached Map
      function resolveUserId(uid) {
        const cached = discordUsersMap.get(String(uid));
        if (cached) {
          const label = cached.ign && cached.ign !== cached.username
            ? `${cached.ign} (${cached.username})`
            : (cached.username || `User ${uid}`);
          return { discordName: cached.username, ign: cached.ign, label };
        }
        // Fallback: check participants list
        const participant = participants.find(p => String(p.user_id) === String(uid));
        const discordName = participant?.username || `User ${uid}`;
        return { discordName, ign: discordName, label: discordName };
      }

      // Helper: parse compound player key "userId§discordName§IGN" or raw user ID
      function parsePlayerKey(key) {
        if (!key) return { key: '', userId: null, discordName: '', ign: '', isBye: false, label: '' };
        const keyStr = String(key);
        if (keyStr.startsWith('BYE')) return { key: keyStr, userId: null, discordName: 'BYE', ign: 'BYE', isBye: true, label: 'BYE (Auto-Advance)' };

        // Team entity: member keys joined with "|". Resolve each member, then
        // present the team as one competitor whose label lists its members and
        // whose members array stays available to the client.
        if (keyStr.includes('|')) {
          const memberKeys = keyStr.split('|').map(s => s.trim()).filter(Boolean);
          const members = memberKeys.map(mk => parsePlayerKey(mk));
          const real = members.filter(m => !m.isBye);
          return {
            key: keyStr,
            userId: null,
            userIds: real.map(m => m.userId).filter(Boolean),
            discordName: real.map(m => m.discordName).join(' + '),
            ign: real.map(m => m.ign).join(' + '),
            isBye: real.length === 0,
            isTeam: true,
            members: real,
            label: real.map(m => m.ign || m.discordName).join(' + ')
          };
        }

        const parts = keyStr.split('§');
        if (parts.length === 3) {
          const [uid, discord, ign] = parts;
          // Try to get fresher data from discord_users cache
          const cached = discordUsersMap.get(uid);
          const freshIgn = (cached?.ign && cached.ign !== '') ? cached.ign : ign;
          const freshDiscord = (cached?.username && cached.username !== '') ? cached.username : discord;
          const label = freshIgn && freshIgn !== freshDiscord ? `${freshIgn} (${freshDiscord})` : freshDiscord;
          return { key: keyStr, userId: uid, discordName: freshDiscord, ign: freshIgn, isBye: false, label };
        }

        // Raw Discord ID
        if (/^\d{17,20}$/.test(keyStr)) {
          const resolved = resolveUserId(keyStr);
          return { key: keyStr, userId: keyStr, discordName: resolved.discordName, ign: resolved.ign, isBye: false, label: resolved.label };
        }

        return { key: keyStr, userId: null, discordName: keyStr, ign: keyStr, isBye: false, label: keyStr };
      }

      // Enrich participants — use discord_users cache (no profile blob parsing)
      const enrichedParticipants = participants.map(p => {
        const cached = discordUsersMap.get(String(p.user_id));
        const ign = (cached?.ign && cached.ign !== '') ? cached.ign : p.username;
        const display = ign !== p.username ? `${ign} (${p.username})` : p.username;
        return {
          user_id: p.user_id,
          username: p.username,
          ign,
          display,
          status: p.status,
          check_in_time: p.check_in_time,
          final_placement: p.final_placement || 0
        };
      });

      // Enrich matches: parse player_ids into structured objects
      const enrichedMatches = matches.map(m => ({
        ...m,
        players: (m.player_ids || []).map(parsePlayerKey),
        winner: m.winner_id ? parsePlayerKey(m.winner_id) : null
      }));

      // Clean podium labels
      let rawPodium = {};
      try {
        rawPodium = typeof event.podium_json === 'string' ? JSON.parse(event.podium_json || '{}') : (event.podium || {});
      } catch (e) {}

      const cleanPodium = {};
      for (const [rank, val] of Object.entries(rawPodium)) {
        if (val) cleanPodium[rank] = parsePlayerKey(val).label;
      }

      // Clean judge labels
      const enrichedJudges = (judges || []).map(jId => parsePlayerKey(jId).label);

      // Clean leader display
      const leaderDisplay = parsePlayerKey(event.leader_id).label;

      const isOwner = Boolean(userId && (String(userId) === String(OWNER_ID) || String(userId) === String(process.env.BOT_OWNER_ID || '533451328014385182') || (req.user && req.user.role === 'owner')));

      const { getRoleAuditLogs } = await loadEventsDb();
      const auditLogs = await getRoleAuditLogs(req.params.eventId);

      res.json({
        canManage,
        isOwner,
        event: {
          id: event.id,
          title: event.title,
          description: event.description,
          event_type: event.event_type,
          tournament_format: event.tournament_format || '1v1',
          placement_mode: event.placement_mode || 'podium_only',
          max_lives: event.max_lives ? parseInt(event.max_lives, 10) : 1,
          reward: event.reward,
          status: event.status,
          start_time: event.start_time || event.timestamp,
          banner_url: event.banner_url,
          leader_id: event.leader_id,
          leader_display: leaderDisplay,
          podium: cleanPodium,
          winners: event.winners || []
        },
        participants: enrichedParticipants,
        judges: enrichedJudges,
        matches: enrichedMatches,
        audit_logs: auditLogs
      });
    } catch (err) {
      console.error('Error fetching tournament API:', err);
      res.status(500).json({ error: 'Failed to fetch tournament' });
    }
  });

  app.post('/api/tournament/:eventId/3v3/confirm-roles', optionalAuth, async (req, res) => {
    try {
      const { getEvent, getTournamentJudges, getParticipants, upsertParticipant, logRoleChange, getRoleAuditLogs } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized to manage roles.' });
      }

      const updates = req.body?.participants || [];
      const changedBy = req.user ? (req.user.username || req.user.id) : 'Host/Admin';
      const existing = await getParticipants(req.params.eventId);

      for (const p of updates) {
        if (!p.user_id) continue;
        const currentP = existing.find(x => x.user_id === p.user_id);
        const origHealer = currentP ? (currentP.is_healer || 0) : 0;
        const newHealer = p.is_healer ? 1 : 0;

        if (origHealer !== newHealer) {
          await logRoleChange(req.params.eventId, p.user_id, origHealer ? 'Healer' : 'Non-Healer', newHealer ? 'Healer' : 'Non-Healer', changedBy);
        }

        await upsertParticipant({
          event_id: req.params.eventId,
          user_id: p.user_id,
          username: p.username || (currentP ? currentP.username : 'User'),
          status: p.status || (currentP ? currentP.status : 'accepted'),
          is_healer: newHealer,
          role_confirmed: 1,
          checked_in: p.checked_in !== undefined ? (p.checked_in ? 1 : 0) : 1
        });
      }

      res.json({ success: true, audit_logs: await getRoleAuditLogs(req.params.eventId) });
    } catch (err) {
      console.error('Error confirming 3v3 roles:', err);
      res.status(500).json({ error: 'Failed to confirm 3v3 roles' });
    }
  });

  app.post('/api/tournament/:eventId/3v3/generate-teams', optionalAuth, async (req, res) => {
    try {
      const { getEvent, getTournamentJudges, getParticipants, clearTournamentMatches, createTournamentMatch } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized to generate 3v3 teams.' });
      }

      const { generateBalanced3v3Teams, queueEventEmbedSync } = await import('../services/eventSyncService.js');
      const participants = await getParticipants(req.params.eventId);

      // Seed the draw so the preview a host approves is the bracket that gets
      // locked in — regenerating unseeded would silently reshuffle the teams
      // between the preview response and the confirming call.
      const force = Boolean(req.body?.force);
      const teamSeed = String(req.body?.seed || event.bracket_seed || `${req.params.eventId}:3v3`);
      const teamResult = generateBalanced3v3Teams(participants, { seed: teamSeed });

      if (teamResult.hasImbalance && !force) {
        return res.json({
          success: true,
          preview_only: true,
          imbalance_warning: teamResult.imbalanceMessage,
          seed: teamSeed,
          preview: teamResult
        });
      }

      const { updateEvent } = await loadEventsDb();
      if (teamSeed !== event.bracket_seed) {
        await updateEvent(req.params.eventId, { bracket_seed: teamSeed });
      }

      // Lock teams and initialize Round 1 matches
      await clearTournamentMatches(req.params.eventId);
      const { releaseRoundClaims } = await loadEventsDb();
      await releaseRoundClaims(req.params.eventId, 0);
      const BYE = 'BYE§BYE§BYE (Auto-Advance)';
      let matchNum = 1;
      const teamEntities = teamResult.teams.map(t => t.compound_id);

      for (let i = 0; i < teamEntities.length; i += 2) {
        const t1 = teamEntities[i];
        const t2 = teamEntities[i + 1] || null;
        if (!t2) {
          await createTournamentMatch({
            id: `match_${req.params.eventId}_1_${matchNum}`,
            event_id: req.params.eventId,
            match_number: matchNum,
            round: 1,
            player_ids: [t1, BYE],
            winner_id: t1,
            status: 'completed',
            declared_by: 'System (BYE)'
          });
        } else {
          await createTournamentMatch({
            id: `match_${req.params.eventId}_1_${matchNum}`,
            event_id: req.params.eventId,
            match_number: matchNum,
            round: 1,
            player_ids: [t1, t2],
            status: 'pending'
          });
        }
        matchNum++;
      }

      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);

      res.json({
        success: true,
        preview_only: false,
        teams: teamResult.teams,
        unassigned: teamResult.unassigned
      });
    } catch (err) {
      console.error('Error generating 3v3 teams:', err);
      res.status(500).json({ error: 'Failed to generate 3v3 teams' });
    }
  });

  app.post('/api/tournament/:eventId/generate-matches', optionalAuth, async (req, res) => {
    try {
      const { getEvent, getTournamentJudges } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Assigned Judges, Server Owner/Admins of this server, or Bot Owner can manage matches.' });
      }

      const { generateInitialTournamentMatches } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await generateInitialTournamentMatches(botClient, req.params.eventId);
      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error('Error generating matches:', err);
      res.status(500).json({ error: 'Failed to generate matches' });
    }
  });

  app.post('/api/tournament/:eventId/declare-winner', optionalAuth, async (req, res) => {
    const _t0 = Date.now();
    try {
      const { matchId, winnerId, skipCooldown } = req.body || {};
      if (!matchId || !winnerId) return res.status(400).json({ error: 'matchId and winnerId required' });

      const { getEvent, getTournamentJudges, getTournamentMatches } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Assigned Judges, Server Owner/Admins of this server, or Bot Owner can declare match winners.' });
      }

      // Check for active match cooldown timer unless skipCooldown is set
      const matches = await getTournamentMatches(req.params.eventId);
      const matchObj = matches.find(m => m.id === matchId);
      if (matchObj && matchObj.cooldown_until && matchObj.cooldown_until > Date.now() && !skipCooldown) {
        const remMs = matchObj.cooldown_until - Date.now();
        const remMin = Math.floor(remMs / 60000);
        const remSec = Math.floor((remMs % 60000) / 1000);
        return res.status(400).json({
          error: `⏱️ Match is in mandatory preparation cooldown (${remMin}m ${remSec}s remaining). Use 'Skip Cooldown' if both competitors are ready.`,
          cooldown_until: matchObj.cooldown_until
        });
      }

      const { setAndAdvanceMatchWinner } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const declaredBy = req.user ? req.user.username : 'Judge / Host';
      const result = await setAndAdvanceMatchWinner(botClient, req.params.eventId, matchId, winnerId, declaredBy);

      const elapsed = Date.now() - _t0;
      if (elapsed > 500) console.warn(`[Perf] declare-winner slow: ${elapsed}ms (event=${req.params.eventId} match=${matchId})`);
      else console.log(`[Perf] declare-winner: ${elapsed}ms (event=${req.params.eventId})`);

      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error(`[Perf] declare-winner failed after ${Date.now() - _t0}ms:`, err.message);
      res.status(500).json({ error: 'Failed to declare winner' });
    }
  });

  app.post('/api/tournament/:eventId/skip-cooldown', optionalAuth, async (req, res) => {
    try {
      const { matchId } = req.body || {};
      if (!matchId) return res.status(400).json({ error: 'matchId required' });

      const { getEvent, getTournamentJudges, updateMatchCooldown } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Assigned Judges, Server Owner/Admins of this server, or Bot Owner can skip cooldowns.' });
      }

      await updateMatchCooldown(matchId, 0);

      const { queueEventEmbedSync } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);

      res.json({ success: true });
    } catch (err) {
      console.error('Error skipping cooldown:', err);
      res.status(500).json({ error: 'Failed to skip cooldown' });
    }
  });

  app.post('/api/tournament/:eventId/cancel-match', optionalAuth, async (req, res) => {
    try {
      const { matchId } = req.body || {};
      if (!matchId) return res.status(400).json({ error: 'matchId required' });

      const { getEvent, getTournamentJudges } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Judges, Server Owner/Admins of this server, or Bot Owner can cancel matches.' });
      }

      const { cancelTournamentMatchById } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const declaredBy = req.user ? req.user.username : 'Judge / Host';
      const result = await cancelTournamentMatchById(botClient, req.params.eventId, matchId, declaredBy);
      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error('Error cancelling match:', err);
      res.status(500).json({ error: 'Failed to cancel match' });
    }
  });

  app.post('/api/tournament/:eventId/end', optionalAuth, async (req, res) => {
    try {
      const { getEvent, getTournamentJudges } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Judges, Server Owner/Admins of this server, or Bot Owner can end the tournament.' });
      }

      const { endTournament } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await endTournament(botClient, req.params.eventId);
      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true, podium: result.podium });
    } catch (err) {
      console.error('Error ending tournament:', err);
      res.status(500).json({ error: 'Failed to end tournament' });
    }
  });

  app.post('/api/tournament/:eventId/restart', optionalAuth, async (req, res) => {
    try {
      const { targetRound = 'all' } = req.body || {};
      const { getEvent, getTournamentJudges } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Judges, Server Owner/Admins of this server, or Bot Owner can restart tournament rounds.' });
      }

      const { restartTournamentRound } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await restartTournamentRound(botClient, req.params.eventId, targetRound);
      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error('Error restarting tournament round:', err);
      res.status(500).json({ error: 'Failed to restart tournament round' });
    }
  });

  app.post('/api/tournament/:eventId/reopen-match', optionalAuth, async (req, res) => {
    try {
      const { matchId, newWinnerId } = req.body || {};
      if (!matchId) return res.status(400).json({ error: 'matchId required' });

      const { getEvent, getTournamentJudges } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Judges, Server Owner/Admins of this server, or Bot Owner can re-open or change match winners.' });
      }

      const { reopenOrChangeMatchWinner } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const declaredBy = req.user ? req.user.username : 'Judge / Host';
      const result = await reopenOrChangeMatchWinner(botClient, req.params.eventId, matchId, newWinnerId, declaredBy);
      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error('Error re-opening match:', err);
      res.status(500).json({ error: 'Failed to re-open match' });
    }
  });

  app.post('/api/tournament/:eventId/judges', optionalAuth, async (req, res) => {
    try {
      const { targetUserId } = req.body || {};
      const cleanUserId = String(targetUserId || '').replace(/[^0-9]/g, '');
      if (!cleanUserId) return res.status(400).json({ error: 'Valid User ID required' });

      const { getEvent, getTournamentJudges, addTournamentJudge } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Judges, Server Owner/Admins of this server, or Bot Owner can assign judges.' });
      }

      const userId = req.user ? req.user.userId : null;
      await addTournamentJudge(req.params.eventId, cleanUserId, userId || 'Host/Admin');
      const { queueEventEmbedSync } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (err) {
      console.error('Error adding judge:', err);
      res.status(500).json({ error: 'Failed to add judge' });
    }
  });

  app.delete('/api/tournament/:eventId/judges/:judgeUserId', optionalAuth, async (req, res) => {
    try {
      const { judgeUserId } = req.params;
      const { getEvent, getTournamentJudges, removeTournamentJudge } = await loadEventsDb();
      const event = await getEvent(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!checkCanManageEvent(req.user, event, judges)) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Event Creator, Judges, Server Owner/Admins of this server, or Bot Owner can remove judges.' });
      }

      await removeTournamentJudge(req.params.eventId, judgeUserId);
      const { queueEventEmbedSync } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      queueEventEmbedSync(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (err) {
      console.error('Error removing judge:', err);
      res.status(500).json({ error: 'Failed to remove judge' });
    }
  });

  // ── System DB Sync Status (Owner/Admin) ──
  app.get('/api/system/sync-status', optionalAuth, async (req, res) => {
    try {
      const userId = req.user ? String(req.user.userId) : null;
      const isOwner = userId && (userId === String(OWNER_ID) || userId === String(process.env.BOT_OWNER_ID || '533451328014385182') || req.user.role === 'owner' || req.user.isAdmin);
      if (!isOwner) return res.status(403).json({ error: '❌ Unauthorized.' });
      const { getSyncStatus } = await import('../database/turso.js');
      const { getMemorySyncStats } = await import('../database/memoryDb.js');
      res.json({
        process: process.env.IS_WEB === 'true' ? 'moon-web' : 'moon-bot',
        turso: getSyncStatus(),
        memoryDb: getMemorySyncStats(),
        timestamp: Date.now()
      });
    } catch (err) {
      console.error('Error fetching sync status:', err);
      res.status(500).json({ error: 'Failed to get sync status' });
    }
  });

  // ── System Cache Version Control (Owner Only) ──
  app.get('/api/system/version', (req, res) => {
    res.json({ version: APP_CACHE_VERSION, timestamp: Date.now() });
  });

  app.post('/api/system/bump-cache-version', optionalAuth, (req, res) => {
    try {
      const userId = req.user ? String(req.user.userId) : null;
      const isOwner = userId && (userId === String(OWNER_ID) || userId === String(process.env.BOT_OWNER_ID || '533451328014385182') || req.user.role === 'owner' || req.user.isAdmin);

      if (!isOwner) {
        return res.status(403).json({ error: '❌ Unauthorized. Only the Bot Owner can bump the web cache version.' });
      }

      const newVersion = bumpAppCacheVersion();
      res.json({
        success: true,
        version: newVersion,
        message: `🚀 Web cache version bumped to ${newVersion}! All connected client browsers will automatically reload.`
      });
    } catch (err) {
      console.error('Error bumping web cache version:', err);
      res.status(500).json({ error: 'Failed to bump web cache version' });
    }
  });

  app.get('/api/admin/db-health', optionalAuth, async (req, res) => {
    try {
      const userId = req.user ? req.user.userId : null;
      const isOwner = userId && (req.user.role === 'owner' || String(userId) === String(process.env.OWNER_ID));
      if (!isOwner) return res.status(403).json({ error: '❌ Bot Owner access required' });

      const { getDbMode, getMonthlyWriteCount } = await import('../database/turso.js');

      const tables = ['events', 'event_participants', 'tournament_matches', 'tournament_judges', 'discord_users', 'profiles'];
      const counts = {};

      for (const t of tables) {
        try {
          const row = await memoryGet(`SELECT COUNT(*) as cnt FROM ${t}`);
          counts[t] = row ? row.cnt : 0;
        } catch (e) {
          counts[t] = `Error: ${e.message}`;
        }
      }

      res.json({
        dbMode: getDbMode(),
        tursoConfigured: Boolean(process.env.TURSO_MEMORY_DATABASE_URL),
        embeddedReplicaActive: process.env.IS_WEB !== 'true' && Boolean(process.env.TURSO_MEMORY_DATABASE_URL),
        monthlyWriteCount: getMonthlyWriteCount(),
        tableRowCounts: counts,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error fetching DB health:', err);
      res.status(500).json({ error: 'Failed to check DB health' });
    }
  });




  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/auth')) return next();
    sendIndexHtml(res);
  });

  // Catch-all 404 for unhandled API and auth requests — MUST return JSON, never HTML!
  app.use('/api', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}`, status: 404 });
  });

  app.use('/auth', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.status(404).json({ error: `Auth endpoint not found: ${req.method} ${req.originalUrl}`, status: 404 });
  });

  // Global error handler — MUST be registered after all routes so thrown/next(err)
  // errors from any handler above land here instead of Express's default HTML page.
  // Prevents stack-trace leakage and guarantees a JSON error shape.
  app.use((err, req, res, next) => {
    console.error('[Server Error] Unhandled error:', err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: 'Internal server error' });
  });


  const HOST = '0.0.0.0';
  
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`⚠️ [Dashboard] Port ${PORT} is already in use. Running without web dashboard on this failover instance.`);
    } else {
      console.error(`❌ [Dashboard] Server error:`, err);
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`📡 [Dashboard] Production web server listening at http://${HOST}:${PORT}`);
  });
}

async function resolveWebCombatEnd(userId, type, target, battle, enemyLevel) {
  const { getPlayer, updatePlayer, createItem } = await import('../game/database/db.js');
  const { generateLoot } = await import('../game/inventory/loot.js');
  const { getLevelCap } = await import('../game/commands/adventure.js');
  const { narrateCombatWithLLM } = await import('../utils/groqChat.js');

  const player = getPlayer(userId);
  if (!player) return null;

  let xpReward = 0;
  let goldReward = 0;
  let lootDropped = null;

  if (battle.success) {
    if (type === 'exp' || type === 'adv') {
      xpReward = 15 + enemyLevel * 4;
      goldReward = 20 + enemyLevel * 3 + Math.floor(Math.random() * 15);
      if (Math.random() < 0.35) {
        lootDropped = generateLoot(player.level);
        createItem(userId, lootDropped);
      }
    } else if (type === 'hnt') {
      xpReward = 40 + enemyLevel * 8;
      goldReward = 50 + enemyLevel * 6 + Math.floor(Math.random() * 30);
      lootDropped = generateLoot(player.level, null);
      if (lootDropped.rarity === 'Common' || lootDropped.rarity === 'Uncommon') {
        const rarities = ['Rare', 'Epic', 'Legendary'];
        lootDropped.rarity = rarities[Math.floor(Math.random() * rarities.length)];
        lootDropped.name = `[${lootDropped.rarity}] ${lootDropped.name.split('] ')[1]}`;
      }
      createItem(userId, lootDropped);
    } else if (type === 'bss') {
      goldReward = 800;
    }

    let newXp = player.xp + xpReward;
    let newLevel = player.level;
    let storedXp = player.stored_xp;
    const cap = getLevelCap(player.realm);

    if (player.level >= cap) {
      storedXp += xpReward;
      newXp = player.xp;
    } else {
      while (newLevel < cap) {
        const xpRequired = newLevel * 100;
        if (newXp >= xpRequired) {
          newXp -= xpRequired;
          newLevel += 1;
        } else {
          break;
        }
      }
    }

    const updates = {
      xp: newXp,
      level: newLevel,
      stored_xp: storedXp,
      gold: player.gold + goldReward,
      active_state: 'town'
    };

    if (type === 'bss') {
      updates.boss_kills = player.boss_kills + 1;
    }

    updatePlayer(userId, updates);
  } else {
    if (type === 'bss') {
      const damageDealt = 2500 - battle.enemyHpRemaining;
      goldReward = Math.min(200, Math.floor(damageDealt * 0.1));
      updatePlayer(userId, { gold: player.gold + goldReward, active_state: 'town' });
    } else {
      updatePlayer(userId, { active_state: 'town' });
    }
  }

  // Extract enemy name for narration
  let enemyNameForNarration = 'Enemy';
  if (battle.log && battle.log[0]) {
    const parts = battle.log[0].split(' vs ');
    if (parts.length > 1) {
      enemyNameForNarration = parts[1].trim();
    }
  }

  // Generate dynamic LLM narration
  let narration = null;
  try {
    narration = await narrateCombatWithLLM(player.username, battle.log, battle.success, enemyNameForNarration);
  } catch (narrateErr) {
    console.error('❌ Error generating combat narration:', narrateErr);
  }

  return {
    success: battle.success,
    xpReward,
    goldReward,
    lootDropped: lootDropped ? lootDropped.name : null,
    narration,
    log: battle.log
  };
}

