import { WebSocketServer, WebSocket } from 'ws';
import { verifyAuthToken } from '../dashboard/authTokens.js';
import { appAll, isSessionRevoked, sessionTokenHash } from '../database/appChatDb.js';
import { ensureAccountForSession, touchAppUserPresence } from './appAccounts.js';
import { markConversationRead, markDelivered, getMembership } from './messaging.js';

const MAX_CONNECTIONS_PER_USER = 10;
const IDLE_AFTER_MS = 5 * 60 * 1000;
const TYPING_THROTTLE_MS = 1500;
const MAX_TYPING_CHATS = 5;

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key) out[key] = rest.join('=');
  }
  return out;
}

function rejectUpgrade(socket, status, message) {
  try {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  } catch {}
  try { socket.destroy(); } catch {}
}

export function createMessagingHub({ JWT_SECRET, OWNER_ID } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const connections = new Map();
  const presence = new Map();

  function send(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 512 * 1024) return;
    try { ws.send(JSON.stringify(payload)); } catch {}
  }

  function emitToUser(userId, payload) {
    const sockets = connections.get(String(userId));
    if (!sockets) return 0;
    let sent = 0;
    for (const ws of sockets) {
      send(ws, payload);
      sent++;
    }
    return sent;
  }

  async function contactIds(userId) {
    const rows = await appAll(
      `SELECT DISTINCT other.user_id
       FROM conversation_members mine
       JOIN conversation_members other ON other.conversation_id = mine.conversation_id
       WHERE mine.user_id = ? AND other.user_id <> ?`,
      [String(userId), String(userId)]
    );
    return rows.map(r => r.user_id);
  }

  function presenceOf(userId) {
    const sockets = connections.get(String(userId));
    if (!sockets || sockets.size === 0) {
      return { status: 'offline', lastSeenAt: null };
    }
    const entry = presence.get(String(userId));
    const lastActivity = entry?.lastActivity || Date.now();
    return {
      status: Date.now() - lastActivity > IDLE_AFTER_MS ? 'idle' : 'online',
      lastSeenAt: lastActivity
    };
  }

  async function broadcastPresence(userId, status, lastSeenAt) {
    const payload = { type: 'presence', userId: String(userId), status, lastSeenAt: lastSeenAt || Date.now() };
    const contacts = await contactIds(userId).catch(() => []);
    for (const contact of contacts) emitToUser(contact, payload);
  }

  /** payload may be a function (userId) => event, for events that differ per person. */
  async function emitToConversation(conversationId, payload) {
    const rows = await appAll(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
      [String(conversationId)]
    );
    for (const row of rows) {
      if (typeof payload !== 'function') emitToUser(row.user_id, payload);
      else if (connections.has(String(row.user_id))) emitToUser(row.user_id, await payload(String(row.user_id)));
    }
  }

  function touch(userId) {
    presence.set(String(userId), { lastActivity: Date.now() });
  }

  async function handleMessage(ws, raw) {
    let data;
    try { data = JSON.parse(raw.toString()); } catch { return; }
    if (!data || typeof data.type !== 'string') return;

    // Sent by a timer on every open page, so it says nothing about the person.
    if (data.type === 'ping') {
      send(ws, { type: 'pong', ts: Date.now() });
      return;
    }
    touch(ws.userId);

    if (data.type === 'typing') {
      const conversationId = String(data.conversationId || '');
      if (!conversationId) return;
      const now = Date.now();
      const key = `${ws.userId}:${conversationId}`;
      if (ws.typingKeys.get(key) && now - ws.typingKeys.get(key) < TYPING_THROTTLE_MS) return;
      // The IDs come from the client. Someone types in a few chats at most.
      for (const [known, at] of ws.typingKeys) if (now - at >= TYPING_THROTTLE_MS) ws.typingKeys.delete(known);
      if (ws.typingKeys.size >= MAX_TYPING_CHATS) return;
      ws.typingKeys.set(key, now);

      const member = await getMembership(conversationId, ws.userId).catch(() => null);
      if (!member) return;
      const payload = {
        type: 'typing',
        conversationId,
        user: {
          id: String(ws.userId),
          username: ws.claims.username,
          displayName: ws.claims.displayName || ws.claims.username
        },
        isTyping: Boolean(data.isTyping)
      };
      emitToConversation(conversationId, payload).catch(() => null);
      return;
    }

    if (data.type === 'read') {
      const conversationId = String(data.conversationId || '');
      const messageId = Number(data.messageId) || 0;
      if (!conversationId) return;
      try {
        const result = await markConversationRead(conversationId, ws.userId, messageId);
        emitToConversation(conversationId, { type: 'read.updated', ...result, readerId: String(ws.userId) });
      } catch {}
      return;
    }

    if (data.type === 'delivered') {
      await announceDelivered(ws.userId);
      send(ws, { type: 'delivered.updated', ts: Date.now() });
    }
  }

  // Tells the senders, whose apps show the delivered mark.
  async function announceDelivered(userId) {
    const delivered = await markDelivered(userId).catch(() => []);
    const bySender = new Map();
    for (const { senderId, conversationId, messageId } of delivered) {
      const key = `${senderId}:${conversationId}`;
      if (!bySender.has(key)) bySender.set(key, { senderId, conversationId, messageIds: [] });
      bySender.get(key).messageIds.push(messageId);
    }
    for (const { senderId, conversationId, messageIds } of bySender.values()) {
      emitToUser(senderId, { type: 'delivered.updated', conversationId, messageIds, readerId: String(userId), ts: Date.now() });
    }
  }

  async function sendHello(ws) {
    const contacts = new Set((await contactIds(ws.userId).catch(() => [])).map(String));
    const snapshot = {};
    for (const [otherId, sockets] of connections) {
      if (sockets.size > 0 && contacts.has(otherId)) snapshot[otherId] = presenceOf(otherId).status;
    }
    send(ws, {
      type: 'hello',
      user: { id: ws.userId, username: ws.claims.username, displayName: ws.claims.displayName || ws.claims.username },
      presence: snapshot
    });
  }

  function attach(ws, userId, claims, tokenHash) {
    ws.userId = String(userId);
    ws.claims = claims;
    ws.sessionJti = claims?.jti ? String(claims.jti) : null;
    ws.tokenHash = tokenHash;
    ws.isAlive = true;
    ws.typingKeys = new Map();

    if (!connections.has(ws.userId)) connections.set(ws.userId, new Set());
    const set = connections.get(ws.userId);
    if (set.size >= MAX_CONNECTIONS_PER_USER) {
      const oldest = set.values().next().value;
      set.delete(oldest);
      try { oldest.close(4001, 'Too many connections'); } catch {}
    }
    set.add(ws);
    touch(userId);
    touchAppUserPresence(userId).catch(() => null);

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (raw) => { handleMessage(ws, raw).catch(() => null); });
    ws.on('error', () => { try { ws.terminate(); } catch {} });
    ws.on('close', async () => {
      const sockets = connections.get(ws.userId);
      if (sockets) {
        sockets.delete(ws);
        if (sockets.size === 0 && connections.get(ws.userId) === sockets) {
          connections.delete(ws.userId);
          presence.delete(ws.userId);
          touchAppUserPresence(ws.userId).catch(() => null);
          await broadcastPresence(ws.userId, 'offline', Date.now());
        }
      }
    });

    sendHello(ws).catch(() => null);
    broadcastPresence(ws.userId, 'online', Date.now()).catch(() => null);
    announceDelivered(ws.userId).catch(() => null);
  }

  async function handleUpgrade(request, socket, head) {
    const cookies = parseCookies(request.headers.cookie);
    const authHeader = String(request.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearer || cookies.jwt_token;
    if (!token) return rejectUpgrade(socket, 401, 'Unauthorized');

    let claims;
    try {
      claims = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
    } catch {
      return rejectUpgrade(socket, 401, 'Unauthorized');
    }
    if (isSessionRevoked(claims, token)) return rejectUpgrade(socket, 401, 'Unauthorized');
    if (claims?.isTestUser) return rejectUpgrade(socket, 403, 'Forbidden');

    const user = await ensureAccountForSession(claims).catch(() => null);
    if (!user) return rejectUpgrade(socket, 401, 'Unauthorized');

    const tokenHash = sessionTokenHash(token);
    wss.handleUpgrade(request, socket, head, (ws) => {
      attach(ws, user.discord_user_id, claims, tokenHash);
    });
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        try { ws.terminate(); } catch {}
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, 30000);
  heartbeat.unref?.();

  const idleSweep = setInterval(() => {
    const now = Date.now();
    for (const [userId, sockets] of connections) {
      if (!sockets.size) continue;
      const entry = presence.get(userId);
      const wasIdle = entry?.status === 'idle';
      const isIdle = now - (entry?.lastActivity || now) > IDLE_AFTER_MS;
      if (entry) entry.status = isIdle ? 'idle' : 'online';
      if (isIdle && !wasIdle) {
        broadcastPresence(userId, 'idle', entry?.lastActivity || now).catch(() => null);
      }
    }
  }, 60000);
  idleSweep.unref?.();

  return {
    handleUpgrade,
    emitToUser,
    emitToConversation,
    getPresence: presenceOf,
    connectionCount: () => wss.clients.size,
    closeUser(userId) {
      for (const ws of [...(connections.get(String(userId)) || [])]) {
        try { ws.close(4003, 'Signed out'); } catch {}
      }
    },
    closeSession(claims, token) {
      const jti = claims?.jti ? String(claims.jti) : null;
      const hash = token ? sessionTokenHash(token) : null;
      let closed = 0;
      for (const sockets of connections.values()) {
        for (const ws of [...sockets]) {
          if ((jti && ws.sessionJti === jti) || (hash && ws.tokenHash === hash)) {
            try { ws.close(4003, 'Signed out'); } catch {}
            closed++;
          }
        }
      }
      return closed;
    },
    close() {
      clearInterval(heartbeat);
      clearInterval(idleSweep);
      for (const ws of wss.clients) {
        try { ws.close(1001, 'Server shutting down'); } catch {}
      }
      try { wss.close(); } catch {}
      connections.clear();
      presence.clear();
    }
  };
}

let hub = null;

export function initMessagingHub(deps) {
  if (hub) hub.close();
  hub = createMessagingHub(deps);
  return hub;
}

export function getMessagingHub() {
  return hub;
}

export function closeMessagingHub() {
  if (hub) {
    hub.close();
    hub = null;
  }
}

/** Closes every open chat connection of a user, used after a password change. */
export function closeUserConnections(userId) {
  hub?.closeUser(userId);
}

/** Closes only the sockets opened with this login token, used on logout. */
export function closeSessionConnections(claims, token) {
  return hub?.closeSession(claims, token) || 0;
}
