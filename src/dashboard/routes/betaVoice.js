import { ChannelType, PermissionFlagsBits } from '../../utils/discordConstants.js';
import { WebSocketServer, WebSocket } from 'ws';
import { rejectUpgrade } from './voiceUpgrade.js';
import { applyBetaCors } from './betaCors.js';
import { deny, denyInternal } from './routeHelpers.js';
import { isSessionRevoked } from '../../database/appChatDb.js';
import { createHmac } from 'node:crypto';
let _vb = null; async function vb() { return _vb ??= await import('../../services/voiceBridge.js'); }

const ROOM_RE = /^[a-z0-9-]{1,32}$/;



const LOBBY_ROOM = 'vc-beta';
const CHANNEL_ROOM_PREFIX = 'vc-';
const MAX_PEERS = 32;
const MAX_PEERS_PER_USER = 3;
const MAX_STREAMS_PER_PEER = 4;
const ACCESS_RECHECK_MS = 60000;
const MAX_CHILDREN = 3;
const MAX_HOPS = 4;
const PEER_TTL_MS = 30000;
const SIGNAL_TTL_MS = 30000;
const SIGNAL_TYPES = new Set(['offer', 'answer', 'candidate', 'bye', 'ping']);





function turnUrlsFromEnv() {
  return String(process.env.VOICE_TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
}

// Coturn REST ephemeral credentials: username "<expiry>:<userId>", credential
// is base64 HMAC-SHA1 of the username with VOICE_TURN_SECRET. Valid 1 hour.
export function ephemeralTurnCredential(userId, secret, nowSec = Math.floor(Date.now() / 1000), ttlSec = 3600) {
  const username = `${nowSec + ttlSec}:${userId}`;
  const credential = createHmac('sha1', String(secret)).update(username).digest('base64');
  return { username, credential };
}

export function turnEntriesForUser(userId) {
  const urls = turnUrlsFromEnv();
  if (!urls.length) return [];
  const secret = String(process.env.VOICE_TURN_SECRET || '');
  if (secret) {
    const { username, credential } = ephemeralTurnCredential(userId, secret);
    return [{ urls, username, credential }];
  }
  return [{
    urls,
    username: String(process.env.VOICE_TURN_USERNAME || ''),
    credential: String(process.env.VOICE_TURN_CREDENTIAL || ''),
  }];
}


















function isTransientDiscordError(err) {
  if (!err) return false;
  const status = Number(err.status);
  if (status === 429 || status >= 500) return true;
  const code = Number(err.code ?? err.status);
  if (code === 429) return true;
  if ([10003, 10004, 10007, 50001, 50013].includes(code)) return false;
  if (err.code === 'ENOTFOUND' || err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT') return true;
  return !err.status || status >= 500;
}

function accessIsTemporary(access) {
  const status = Number(access?.status);
  return Boolean(access?.temporary) || status === 429 || status >= 500;
}

function hasLeaderRole(member) {
  try {
    const roles = member?.roles?.cache;
    if (!roles) return false;
    const list = typeof roles.values === 'function' ? [...roles.values()] : [];
    return list.some((r) => String(r?.name || '').toLowerCase() === 'leader');
  } catch {
    return false;
  }
}

function isGuildManager(guild, member, user) {
  if (user?.role === 'owner') return true;
  if (!member) return false;
  try {
    if (String(guild?.ownerId || '') === String(member.id || user?.userId)) return true;
  } catch {}
  try {
    if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  } catch {}
  return hasLeaderRole(member);
}

function memberInBridge(guild, binding, userId) {
  if (!binding) return false;
  const uid = String(userId || '');
  if (!uid) return false;
  try {
    if (String(binding.channelObj?.guild?.id || guild?.id || '') !== String(guild?.id || binding.channelObj?.guild?.id || '')) {
      return false;
    }
    if (binding.channelObj?.members?.has?.(uid)) return true;
  } catch {}
  try {
    if (guild?.voiceStates?.cache?.get?.(uid)?.channelId === binding.channelId) return true;
  } catch {}
  try {
    if (guild?.members?.cache?.get?.(uid)?.voice?.channelId === binding.channelId) return true;
  } catch {}
  return false;
}

export async function authorizeVoiceBridge(client, guildId, user, { ownerId = '' } = {}) {
  if (isSessionRevoked(user)) {
    return { ok: false, status: 401, error: 'Your session has been revoked. Sign in again.' };
  }
  if (!client || client.isDummy || !client.guilds?.cache) {
    return { ok: false, status: 503, error: 'Bot offline — try again shortly.' };
  }

  let guild = client.guilds.cache.get(guildId);
  if (!guild && typeof client.guilds.fetch === 'function') {
    guild = await client.guilds.fetch(guildId).catch(() => null);
  }
  if (!guild) return { ok: false, status: 404, error: 'Guild not found' };

  const userId = user?.userId ? String(user.userId) : '';
  const isOwner = user?.role === 'owner' || (ownerId && userId === String(ownerId));

  let member = null;
  if (userId) {
    member = guild.members?.cache?.get(userId) || null;
    if (!member && typeof guild.members?.fetch === 'function') {
      member = await guild.members.fetch(userId).catch(() => null);
    }
  }
  if (!member && !isOwner) {
    return { ok: false, status: 403, error: 'Not a member of this guild' };
  }

  const bot = guild.members?.me || guild.members?.cache?.get(client.user?.id);
  let channelId = bot?.voice?.channelId || null;
  if (!channelId) {
    try {
      const binding = (await vb()).getBinding?.(guildId);
      channelId = binding?.channelId || null;
    } catch {}
  }
  if (!channelId) {
    return { ok: false, status: 503, error: 'Bot is not connected to a voice channel' };
  }

  let channel = guild.channels?.cache?.get(channelId) || null;
  if (!channel && typeof guild.channels?.fetch === 'function') {
    channel = await guild.channels.fetch(channelId).catch(() => null);
  }
  if (!channel) return { ok: false, status: 503, error: 'Voice channel not ready' };

  let canSpeak = isOwner;
  if (!isOwner) {
    let canConnect = false;
    try {
      const perms = channel.permissionsFor?.(member);
      canConnect = Boolean(perms?.has?.([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
      ]));
      canSpeak = Boolean(perms?.has?.(PermissionFlagsBits.Speak));
    } catch {}
    if (!canConnect) {
      return { ok: false, status: 403, error: 'No access to this voice channel' };
    }
  }

  return { ok: true, guild, member, isOwner, channelId, canSpeak };
}





const parentOverrides = new Map();
function roomOverrides(roomName) {
  let o = parentOverrides.get(roomName);
  if (!o) {
    o = new Map();
    parentOverrides.set(roomName, o);
  }
  return o;
}
function computeTree(room, overrides = null) {
  const ordered = [...room.peers.values()].sort((a, b) => a.joinedAt - b.joinedAt);
  const ids = new Set(ordered.map((p) => p.peerId));


  const parent = Object.create(null);
  const children = Object.create(null);
  const depth = Object.create(null);
  let root = null;
  const placed = new Set();
  const kidCount = (id) => (children[id] || []).length;
  const hang = (id, par) => {
    parent[id] = par;
    depth[id] = par ? depth[par] + 1 : 0;
    children[id] = children[id] || [];
    if (par) children[par].push(id);
    placed.add(id);
  };

  const overrideChainHits = (start, target) => {
    const seen = new Set();
    let cur = start;
    while (cur && !seen.has(cur)) {
      if (cur === target) return true;
      seen.add(cur);
      cur = overrides?.get(cur);
    }
    return false;
  };

  const isUnder = (want, id) => {
    let cur = want;
    while (cur) {
      if (cur === id) return true;
      cur = parent[cur];
    }
    return false;
  };





  const place = (id, stack) => {
    if (placed.has(id) || stack.has(id)) return;
    stack.add(id);
    const want = overrides?.get(id);
    if (want && want !== id && ids.has(want) && !overrideChainHits(want, id) && !isUnder(want, id)) {
      place(want, stack);
      if (placed.has(want) && kidCount(want) < MAX_CHILDREN) {
        hang(id, want);
        stack.delete(id);
        return;
      }
    }
    if (!placed.size) {
      root = id;
      hang(id, null);
      stack.delete(id);
      return;
    }
    const candidates = ordered.filter((q) => placed.has(q.peerId) && kidCount(q.peerId) < MAX_CHILDREN);
    let slot = null;
    if (candidates.length > 0) {
      const roomKey = room.name || '';
      const scored = candidates.map((q) => {
        const qId = q.peerId;
        const d = depth[qId] ?? 0;
        const kids = kidCount(qId);
        const m = roomKey ? peerMetrics.get(`${roomKey}:${qId}`) : null;
        let qualityPenalty = 2.0;
        if (m) {
          if (m.loss > 5 || m.rttMs > 400 || m.rejoins > 2) qualityPenalty = 25;
          else qualityPenalty = (m.loss || 0) * 1.5 + (m.rttMs || 0) / 200 + (m.isMobile ? 1.0 : 0);
        }
        const cost = d * 10 + qualityPenalty + kids * 0.5;
        return { peerId: qId, cost, joinedAt: q.joinedAt };
      });
      scored.sort((a, b) => a.cost - b.cost || a.joinedAt - b.joinedAt);
      slot = scored[0]?.peerId || null;
    }
    hang(id, slot || root);
    stack.delete(id);
  };
  for (const p of ordered) place(p.peerId, new Set());
  return {
    root,
    parent,
    children,
    depth,
    maxDepth: ordered.length ? Math.max(...Object.values(depth)) : 0,
    maxChildren: MAX_CHILDREN,
    maxHops: MAX_HOPS,
  };
}



const buckets = new Map();
function rateLimited(key, max = 300) {
  const now = Date.now();
  const b = buckets.get(key) || [];
  const fresh = b.filter((t) => now - t < 60000);
  fresh.push(now);
  buckets.set(key, fresh);
  while (buckets.size > 2000) buckets.delete(buckets.keys().next().value);
  return fresh.length > max;
}
const bucketCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) {
    const fresh = v.filter((t) => now - t < 60000);
    if (!fresh.length) buckets.delete(k);
    else buckets.set(k, fresh);
  }
}, 60000);
bucketCleanupTimer.unref?.();


const rooms = new Map();



const voiceMembers = new Map();
let signalSeq = 0;


function membersOf(roomId) {
  let set = voiceMembers.get(roomId);
  if (!set) { set = new Set(); voiceMembers.set(roomId, set); }
  return set;
}




const wsRooms = new Map();

const wsSessions = new Map();
let voiceSignalWss = null;
let routeContext = null;

function signalWss() {
  return voiceSignalWss ??= new WebSocketServer({ noServer: true, maxPayload: 16384 });
}


function wsSend(ws, payload) {
  try {
    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 1_000_000) {
      ws.send(JSON.stringify(payload));
    }
  } catch {  }
}


function wsSubscribe(roomId, peerId, ws) {
  let byPeer = wsRooms.get(roomId);
  if (!byPeer) { byPeer = new Map(); wsRooms.set(roomId, byPeer); }
  let sockets = byPeer.get(peerId);
  if (!sockets) { sockets = new Set(); byPeer.set(peerId, sockets); }
  sockets.add(ws);
  membersOf(roomId).add(peerId);
}


function wsUnsubscribe(roomId, peerId, except = null) {
  const byPeer = wsRooms.get(roomId);
  const sockets = byPeer?.get(peerId);
  if (sockets) {
    for (const ws of [...sockets]) {
      if (except && ws === except) continue;
      try { sockets.delete(ws); } catch {  }
    }
    if (!sockets.size) byPeer.delete(peerId);
  }
  if (byPeer && !byPeer.size) wsRooms.delete(roomId);
  membersOf(roomId).delete(peerId);
  if (!voiceMembers.get(roomId)?.size) voiceMembers.delete(roomId);
}


function wsBroadcast(roomId, event, data, exceptPeerId = '') {
  const byPeer = wsRooms.get(roomId);
  if (!byPeer) return;
  for (const [peerId, sockets] of byPeer) {
    if (peerId === exceptPeerId) continue;
    for (const ws of [...sockets]) wsSend(ws, { event, data });
  }
}











export function handleVoiceSignalUpgrade(request, socket, head) {
  const route = routeContext;
  const verifyToken = route?.ctx?.verifyToken;
  if (!verifyToken) {
    rejectUpgrade(socket, '503 Service Unavailable');
    return;
  }
  const cookies = Object.fromEntries(
    String(request.headers.cookie || '').split(';').map((v) => {
      const [k, ...val] = v.trim().split('='); return [k, val.join('=')];
    }),
  );
  let user = null;
  try { user = verifyToken(cookies.jwt_token || ''); } catch {  }
  if (!user?.userId || isSessionRevoked(user)) {
    rejectUpgrade(socket, '401 Unauthorized');
    return;
  }
  signalWss().handleUpgrade(request, socket, head, (ws) => {
    attachVoiceSocket(ws, user);
  });
}


function attachVoiceSocket(ws, user) {
  const session = {
    userId: String(user.userId),
    username: String(user.username || 'Member'),
    // Needed later: the owner is not always a server member, and a sign-out
    // must also end calls that are already open.
    role: user.role,
    jti: user.jti,
    iat: user.iat,
    memberships: new Map(),
    alive: true,
    misses: 0,
    heartbeat: null,
    lastAccessCheck: Date.now(),
    checkingAccess: false,
  };
  wsSessions.set(ws, session);
  ws.on('pong', () => { session.alive = true; session.misses = 0; });
  ws.on('error', () => { try { ws.terminate(); } catch {  } });

  const recheckSessionAccess = () => {
    if (isSessionRevoked(session)) {
      try { ws.close(4401, 'Signed out'); } catch {  }
      return;
    }
    if (session.checkingAccess || !routeContext) return;
    session.checkingAccess = true;
    (async () => {
      try {
        for (const [roomId, peerId] of [...session.memberships]) {
          const room = rooms.get(roomId);
          const peer = room?.peers.get(peerId);
          if (!room || !peer || !peerOwnedBy(peer, session.userId)) continue;
          const meta = room.meta || {};
          const access = await routeContext.authorizeVoiceRoom(
            { user: session, headers: {} },
            roomId,
            { guildId: meta.guildId, channelId: meta.channelId },
          );
          if (access?.error && !accessIsTemporary(access)) {
            session.memberships.delete(roomId);
            purgePeer(roomId, peerId);
          }
        }
      } catch {
        // Keep peers when access cannot be checked because Discord is unavailable.
      } finally {
        session.checkingAccess = false;
      }
    })();
  };

  const heartbeatMs = Math.max(5000, Number(process.env.VOICE_SIGNAL_HEARTBEAT_MS) || 25000);
  const beat = () => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!session.alive) {
      session.misses += 1;
      if (session.misses >= 2) {
        try { ws.terminate(); } catch {  }
        return;
      }
    } else {
      session.alive = false;
      try { ws.ping(); } catch {  }
    }
    if (session.memberships.size) {
      const now = Date.now();
      for (const [roomId, peerId] of [...session.memberships]) {
        const room = rooms.get(roomId);
        const peer = room?.peers.get(peerId);
        if (!peer || !peerOwnedBy(peer, session.userId)) {
          session.memberships.delete(roomId);
          continue;
        }
        peer.lastSeen = now;
      }
      if (now - session.lastAccessCheck >= ACCESS_RECHECK_MS) {
        session.lastAccessCheck = now;
        recheckSessionAccess();
      }
    }
  };
  session.tick = beat;
  session.heartbeat = setInterval(beat, heartbeatMs);
  session.heartbeat.unref?.();
  ws.on('close', () => {
    clearInterval(session.heartbeat);
    for (const [roomId, peerId] of [...session.memberships]) {
      const room = rooms.get(roomId);
      const peer = room?.peers.get(peerId);
      if (peer && peerOwnedBy(peer, session.userId)) purgePeer(roomId, peerId);
      else wsUnsubscribe(roomId, peerId, ws);
      session.memberships.delete(roomId);
    }
    wsSessions.delete(ws);
  });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (rateLimited(`ws:${session.userId}`, 600)) {
      wsSend(ws, { event: 'error', data: { error: 'Slow down — rate limited.' } });
      return;
    }
    session.queue = (session.queue || Promise.resolve()).then(async () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        await handleVoiceMessage(ws, session, msg);
      } catch (e) {
        wsSend(ws, { event: 'error', data: { error: e?.message || 'signaling failed' } });
      }
    });
  });
}


export function closeVoiceSignaling() {
  for (const [ws, session] of [...wsSessions]) {
    try { clearInterval(session.heartbeat); } catch {  }
    try { ws.terminate(); } catch {  }
  }
  closeAllSseStreams();
  wsSessions.clear();
  wsRooms.clear();
  voiceMembers.clear();
  rooms.clear();
  sseRooms.clear();
  parentOverrides.clear();
  peerMetrics.clear();
  buckets.clear();
  try { clearInterval(sweepTimer); } catch {  }
  try { clearInterval(bucketCleanupTimer); } catch {  }
  try { voiceSignalWss?.close(); } catch {  }
  voiceSignalWss = null;
}

export async function shutdownVoice() {
  closeVoiceSignaling();
  try {
    const mod = await vb();
    mod.shutdownVoiceBridge?.();
  } catch {}
}





async function handleVoiceMessage(ws, session, msg) {
  const event = String(msg?.event || msg?.type || '');
  const data = msg?.data && typeof msg.data === 'object' ? msg.data : (msg || {});
  let roomId = String(data.roomId || '').toLowerCase();



  if (!roomId) {
    const to = String(data.to || '');
    for (const [joinedRoom] of session.memberships) {
      if (to && rooms.get(joinedRoom)?.peers.has(to)) { roomId = joinedRoom; break; }
    }
    if (!roomId) roomId = [...session.memberships.keys()][0] || '';
  }
  if (!ROOM_RE.test(roomId)) {
    wsSend(ws, { event: 'error', data: { error: 'Bad room name.' } });
    return;
  }

  if (event === 'voice:join') {
    if (!routeContext) return;
    if (rateLimited(`wsjoin:${session.userId}:${roomId}`, 60)) {
      wsSend(ws, { event: 'error', data: { error: 'Slow down — rate limited.' } });
      return;
    }
    const access = await routeContext.authorizeVoiceRoom({ user: session, headers: {} }, roomId, data);
    if (access.error) {
      wsSend(ws, { event: 'error', data: { error: access.error } });
      return;
    }


    const room = rooms.get(roomId);
    const claimed = String(data.peerId || '');
    const claimedPeer = room?.peers.get(claimed);
    let peerId = claimedPeer && peerOwnedBy(claimedPeer, session.userId) ? claimed : '';
    if (!peerId) {
      const added = addPeerToRoom(roomId, session, {
        username: data.username || session.username,
        deviceId: data.deviceId,
        guildId: access.guildId,
        channelId: access.channelId,
      }, { keepExistingUser: false });
      if (added.error) {
        wsSend(ws, { event: 'error', data: { error: added.error } });
        return;
      }
      peerId = added.peerId;
    }
    session.memberships.set(roomId, peerId);
    wsSubscribe(roomId, peerId, ws);
    const current = rooms.get(roomId);
    const peers = peerList(current);
    wsSend(ws, { event: 'voice:peers', data: { roomId, selfId: peerId, peers } });
    const self = current.peers.get(peerId);
    wsBroadcast(roomId, 'voice:peer-joined', {
      roomId,
      peer: { peerId, username: self?.username || session.username },
    }, peerId);
    return;
  }

  const peerId = session.memberships.get(roomId);
  if (!peerId) {
    wsSend(ws, { event: 'error', data: { error: 'Join the room first.' } });
    return;
  }

  if (event === 'voice:leave') {
    if (String(data.peerId || peerId) !== peerId) {
      wsSend(ws, { event: 'error', data: { error: 'Peer does not belong to you.' } });
      return;
    }
    session.memberships.delete(roomId);
    if (rooms.get(roomId)?.peers.has(peerId)) purgePeer(roomId, peerId);
    else wsUnsubscribe(roomId, peerId, ws);
    return;
  }

  if (event === 'voice:signal') {
    if (rateLimited(`wssig:${session.userId}:${roomId}`, 300)) {
      wsSend(ws, { event: 'error', data: { error: 'Slow down — rate limited.' } });
      return;
    }
    const to = String(data.to || '');
    const room = rooms.get(roomId);
    if (!room?.peers.has(to)) return;
    if (String(data.from || peerId) !== peerId) {
      wsSend(ws, { event: 'error', data: { error: 'Peer does not belong to you.' } });
      return;
    }
    const description = data.description && typeof data.description === 'object' ? data.description : undefined;
    const candidate = data.candidate && typeof data.candidate === 'object' ? data.candidate : undefined;
    if (!description && !candidate) return;
    if (JSON.stringify({ description, candidate }).length > 12000) return;
    const msgOut = { from: peerId, to, description, candidate };
    const delivered = [...(wsRooms.get(roomId)?.get(to) || [])];
    for (const target of delivered) wsSend(target, { event: 'voice:signal', data: msgOut });




    if (!delivered.length) {
      const type = description?.type === 'offer' || description?.type === 'answer'
        ? description.type : 'candidate';
      const sig = {
        id: ++signalSeq,
        from: peerId,
        to,
        type,
        payload: description || candidate,
        ts: Date.now(),
      };
      room.signals.push(sig);
      if (room.signals.length > 500) room.signals = room.signals.slice(-300);
      sseSignal(roomId, sig);
    }
  }
}








const sseRooms = new Map();

function sseWrite(roomName, peerId, payload) {
  const subs = sseRooms.get(roomName)?.get(peerId);
  if (!subs || !subs.size) return;
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const write of [...subs]) {
    try {


      if (write(frame) === false) { subs.delete(write); write.close?.(); }
    } catch { subs.delete(write); write.close?.(); }
  }
}

function closeAllSseStreams() {
  for (const byPeer of [...sseRooms.values()]) {
    for (const subs of [...byPeer.values()]) {
      for (const write of [...subs]) {
        try { write.close?.(); } catch {}
      }
      subs.clear();
    }
    byPeer.clear();
  }
  sseRooms.clear();
}


function sseSignal(roomName, sig) {
  if (sig.to && sig.to !== '*') {
    sseWrite(roomName, sig.to, { type: 'signal', signal: sig });
    return;
  }
  const room = rooms.get(roomName);
  const peers = sseRooms.get(roomName);
  if (!room || !peers) return;
  for (const peerId of [...peers.keys()]) {
    if (peerId === sig.from || !room.peers.has(peerId)) continue;
    sseWrite(roomName, peerId, { type: 'signal', signal: sig });
  }
}


function sseRoster(roomName) {
  const room = rooms.get(roomName);
  const peers = sseRooms.get(roomName);
  if (!room || !peers || !peers.size) return;
  const list = peerList(room);
  const tree = computeTree(room, roomOverrides(roomName));
  for (const peerId of [...peers.keys()]) {
    if (!room.peers.has(peerId)) continue;
    sseWrite(roomName, peerId, { type: 'roster', peers: list, tree, now: Date.now() });
  }
}

function getRoom(name) {
  let r = rooms.get(name);
  if (!r) {
    r = { name, peers: new Map(), signals: [] };
    rooms.set(name, r);
  }
  return r;
}






function peerOwnedBy(peer, userId) {
  return !!peer && String(peer.userId) === String(userId);
}

function peerList(room) {
  return [...room.peers.values()].map((p) => ({
    peerId: p.peerId,
    userId: p.userId,
    username: p.username,
  }));
}




function dropPeerSubscriptions(roomName, peerId) {
  const byPeer = sseRooms.get(roomName);
  if (!byPeer) return;
  const subs = byPeer.get(peerId);
  if (subs) {
    for (const write of [...subs]) {
      try { write.close?.(); } catch {}
    }
    subs.clear();
  }
  byPeer.delete(peerId);
  if (!byPeer.size) sseRooms.delete(roomName);
}





function purgePeer(roomName, peerId, now = Date.now()) {
  const room = rooms.get(roomName);
  const peer = room?.peers.get(peerId);
  if (!room || !peer) return false;
  room.peers.delete(peerId);
  membersOf(roomName).delete(peerId);
  if (!voiceMembers.get(roomName)?.size) voiceMembers.delete(roomName);
  peerMetrics.delete(`${roomName}:${peerId}`);
  parentOverrides.get(roomName)?.delete(peerId);
  for (const [k, v] of [...(parentOverrides.get(roomName) || [])]) {
    if (v === peerId) parentOverrides.get(roomName).delete(k);
  }
  if (parentOverrides.get(roomName) && !parentOverrides.get(roomName).size) {
    parentOverrides.delete(roomName);
  }
  const bye = {
    id: ++signalSeq,
    from: peerId,
    to: '*',
    type: 'bye',
    payload: null,
    ts: now,
  };
  room.signals.push(bye);
  sseSignal(roomName, bye);

  wsBroadcast(roomName, 'voice:peer-left', { roomId: roomName, peerId }, peerId);
  wsUnsubscribe(roomName, peerId);
  dropPeerSubscriptions(roomName, peerId);
  return true;
}








function addPeerToRoom(roomName, user, body, opts = {}) {
  sweep(roomName);
  const room = getRoom(roomName);
  if (room.meta && body.guildId && String(room.meta.guildId || '') !== String(body.guildId)) {
    return { status: 409, error: 'Voice room belongs to another server.' };
  }


  room.meta = { guildId: body.guildId || null, channelId: body.channelId || null };
  const now = Date.now();

  if (body.guildId) evictUserFromOtherRooms(body.guildId, roomName, user.userId, now);
  for (const [existingId, p] of [...room.peers]) {
    const sameDevice = body.deviceId && p.deviceId === body.deviceId && peerOwnedBy(p, user.userId);
    const resume = body.prevPeerId === existingId && peerOwnedBy(p, user.userId);
    const stale = peerOwnedBy(p, user.userId) && now - p.lastSeen > PEER_TTL_MS;
    const multiDeviceGhost = opts.keepExistingUser === false && peerOwnedBy(p, user.userId) && sameDevice;
    if (resume || multiDeviceGhost || (sameDevice && peerOwnedBy(p, user.userId)) || stale) {
      purgePeer(roomName, existingId, now);
    }
  }
  const owned = [...room.peers.entries()]
    .filter(([, p]) => peerOwnedBy(p, user.userId))
    .sort((a, b) => a[1].joinedAt - b[1].joinedAt);
  while (owned.length >= MAX_PEERS_PER_USER) {
    const [oldestId] = owned.shift();
    purgePeer(roomName, oldestId, now);
  }
  if (room.peers.size >= MAX_PEERS) return { status: 429, error: 'Voice room is full.' };
  const peerId = newPeerId();
  const username = String(body.username || user.username || 'Member').slice(0, 32);
  room.peers.set(peerId, {
    peerId,
    userId: user.userId,
    username,
    joinedAt: now,
    lastSeen: now,
    deviceId: String(body.deviceId || '').slice(0, 64),
    streams: 0,
  });
  membersOf(roomName).add(peerId);
  sseRoster(roomName);
  return { peerId, peers: peerList(room), tree: computeTree(room, roomOverrides(roomName)) };
}





function evictUserFromOtherRooms(guildId, keepRoom, userId, now = Date.now()) {
  if (!guildId) return;
  const touched = [];
  for (const [name, room] of rooms) {
    if (name === keepRoom) continue;
    if (String(room.meta?.guildId || '') !== String(guildId)) continue;
    for (const [id, p] of [...room.peers]) {
      if (String(p.userId) === String(userId) && purgePeer(name, id, now)) {
        touched.push(name);
      }
    }
  }
  for (const name of touched) sseRoster(name);
}

function sweep(roomName) {
  const room = rooms.get(roomName);
  if (!room) return;
  const now = Date.now();
  let dropped = false;
  for (const [id, p] of [...room.peers]) {
    if (now - p.lastSeen > PEER_TTL_MS) {
      if (purgePeer(roomName, id, now)) dropped = true;
    }
  }
  if (dropped) sseRoster(roomName);
  room.signals = room.signals.filter((s) => now - s.ts < SIGNAL_TTL_MS);
  if (!room.peers.size && !room.signals.length) {
    rooms.delete(roomName);






    parentOverrides.delete(roomName);
    sseRooms.delete(roomName);
  }
}
const sweepTimer = setInterval(() => {
  for (const name of [...rooms.keys()]) sweep(name);
}, 15000);
sweepTimer.unref?.();

function newPeerId() {
  return (
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 10)
  );
}

export function registerBetaVoiceRoutes(app, ctx) {
  const { requireAuth, getClientInstance } = ctx;

  routeContext = { ctx, authorizeVoiceRoom };

  function botClient() {
    try {
      const c = getClientInstance ? getClientInstance() : null;
      if (c && !c.isDummy) return c;
    } catch {}
    return null;
  }




  async function guildContext(req, guildId) {
    const client = botClient();
    if (!client) return { status: 503, error: 'Bot offline — try again shortly.', temporary: true };
    let guild = client.guilds.cache.get(guildId) || null;
    if (!guild) {
      try {
        guild = await client.guilds.fetch(guildId);
      } catch (e) {
        if (isTransientDiscordError(e)) {
          return { status: 503, error: 'Discord is temporarily unavailable.', temporary: true };
        }
        guild = null;
      }
    }
    if (!guild) return { status: 404, error: 'Server not found' };
    let member = guild.members.cache.get(req.user.userId) || null;
    if (!member) {
      try {
        member = await guild.members.fetch(req.user.userId);
      } catch (e) {
        if (isTransientDiscordError(e)) {
          return { status: 503, error: 'Discord is temporarily unavailable.', temporary: true };
        }
        member = null;
      }
    }
    if (!member && req.user.role !== 'owner') return { status: 403, error: 'No access to this server' };
    return { client, guild, member };
  }






  async function authorizeVoiceRoom(req, roomName, body = {}) {
    if (roomName === LOBBY_ROOM) {
      return { guildId: null, channelId: null, channelName: 'vc(beta)' };
    }
    if (!roomName.startsWith(CHANNEL_ROOM_PREFIX)) {
      return { status: 400, error: 'Unknown voice room.' };
    }
    const channelId = roomName.slice(CHANNEL_ROOM_PREFIX.length);
    if (!channelId) return { status: 400, error: 'Unknown voice room.' };
    const guildId = String(body.guildId || '');
    if (!guildId) {
      return { status: 400, error: 'guildId required for channel voice rooms.' };
    }
    const bodyChannel = String(body.channelId || '');
    if (guildId.startsWith('dm:')) {
      const convId = guildId.slice(3).trim();
      const expectedRoom = CHANNEL_ROOM_PREFIX +
        convId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 29);
      if (!convId || roomName !== expectedRoom || (bodyChannel && bodyChannel !== convId)) {
        return { status: 400, error: 'Room does not match private conversation.' };
      }
      try {
        const { getConversationDetails, isBlockedBetween } = await import('../../services/messaging.js');
        const details = await getConversationDetails(convId, req.user.userId);
        if (details?.conversation?.type === 'dm') {
          const other = (details.members || []).find((m) => String(m.id) !== String(req.user.userId));
          if (other && await isBlockedBetween?.(req.user.userId, other.id)) {
            return { status: 403, error: "You can't call this person." };
          }
        }
        return {
          guildId,
          channelId: convId,
          channelName: details?.conversation?.title || 'Private Voice',
        };
      } catch (e) {
        const status = e?.status || 403;
        return {
          status,
          error: e?.message || 'No access to this conversation.',
          temporary: !e?.status || Number(e.status) >= 500 || Number(e.status) === 429,
        };
      }
    }
    if (bodyChannel && bodyChannel !== channelId) {
      return { status: 400, error: 'Room does not match channelId.' };
    }
    if (typeof ctx.resolveVoiceChannel === 'function') {
      const result = await ctx.resolveVoiceChannel({
        req,
        guildId,
        channelId,
      });
      if (result?.error) return result;
      if (result === false) {
        return { status: 403, error: 'No access to this voice channel.' };
      }
      return {
        guildId,
        channelId,
        channelName: result?.channelName || result?.name || channelId,
      };
    }
    const auth = await guildContext(req, guildId);
    if (auth.error) return auth;
    let channel = auth.guild.channels.cache.get(channelId) || null;
    if (!channel && typeof auth.guild.channels.fetch === 'function') {
      try {
        channel = await auth.guild.channels.fetch(channelId);
      } catch (e) {
        if (isTransientDiscordError(e)) {
          return { status: 503, error: 'Discord is temporarily unavailable.', temporary: true };
        }
        channel = null;
      }
    }
    if (!channel) return { status: 404, error: 'Voice channel not found' };
    const voiceTypes = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
    const voiceBased =
      voiceTypes.has(channel.type) ||
      (typeof channel.isVoiceBased === 'function' && channel.isVoiceBased());
    if (!voiceBased) return { status: 400, error: 'Not a voice channel.' };
    if (auth.member) {
      const perms = channel.permissionsFor(auth.member);
      const ok = perms?.has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
      ]);
      if (!ok) return { status: 403, error: 'No access to this voice channel.' };
      if (!isGuildManager(auth.guild, auth.member, req.user) && !perms?.has?.(PermissionFlagsBits.Speak)) {
        return { status: 403, error: 'You need the Speak permission to join this voice channel.' };
      }
    }
    return { guildId, channelId, channelName: channel.name || channelId };
  }

  app.use('/api/beta/voice', (req, res, next) => {


    if (applyBetaCors(req, res)) return;
    next();
  });


  app.get('/api/beta/voice/discord/channels', requireAuth, async (req, res) => {
    const guildId = String(req.query.guildId || '');
    if (!guildId) return res.status(400).json({ error: 'guildId required' });
    const client = botClient();
    if (!client) return res.status(503).json({ error: 'Bot offline — try again shortly.' });
    try {
      const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      if (!guild) return res.status(404).json({ error: 'Server not found' });
      const member = guild.members.cache.get(req.user.userId) || await guild.members.fetch(req.user.userId).catch(() => null);
      if (!member && req.user.role !== 'owner') return deny(res, 403, 'No access to this server');
      const bot = guild.members.me || guild.members.cache.get(client.user?.id);
      if (!bot) return res.status(503).json({ error: 'Bot not ready in server' });

      let chList = [];
      try {
        const fetched = await guild.channels.fetch();
        chList = [...fetched.values()];
      } catch {
        chList = [...guild.channels.cache.values()];
      }

      const VOICE_TYPES = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
      const channels = chList
        .filter(c => c && (VOICE_TYPES.has(c.type) || (typeof c.isVoiceBased === 'function' && c.isVoiceBased())))
        .filter(c => {
          try {
            const bp = c.permissionsFor(bot);
            const mp = member ? c.permissionsFor(member) : null;
            const botOk = bp?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]);
            const memOk = req.user.role === 'owner' || mp?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]);
            return botOk && memOk;
          } catch { return false; }
        })
        .map(c => ({
          id: c.id,
          name: c.name,
          type: c.type === ChannelType.GuildStageVoice ? 'stage' : 'voice',
          userCount: c.members ? c.members.size : 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const binding = (await vb()).getBinding(guildId);
      res.json({
        channels,
        connectedChannelId: binding?.channelId || null,
        connectedChannelName: binding?.channelObj?.name || null,
      });
    } catch {
      res.status(500).json({ error: 'Failed to list voice channels' });
    }
  });

  app.post('/api/beta/voice/discord/connect', requireAuth, async (req, res) => {
    const { guildId, channelId } = req.body || {};
    if (!guildId || !channelId) return res.status(400).json({ error: 'guildId and channelId required' });
    const client = botClient();
    if (!client) return res.status(503).json({ error: 'Bot offline' });
    try {
      const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      if (!guild) return res.status(404).json({ error: 'Server not found' });
      const member = guild.members.cache.get(req.user.userId) || await guild.members.fetch(req.user.userId).catch(() => null);
      if (!member && req.user.role !== 'owner') return deny(res, 403, 'No access to this server');
      const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
      if (!channel) return res.status(404).json({ error: 'Voice channel not found' });
      const voiceTypes = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
      const voiceBased =
        voiceTypes.has(channel.type) ||
        (typeof channel.isVoiceBased === 'function' && channel.isVoiceBased());
      if (!voiceBased) return res.status(400).json({ error: 'Not a voice channel.' });
      if (!isGuildManager(guild, member, req.user)) {
        const perms = channel.permissionsFor?.(member);
        if (!perms?.has?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
          return deny(res, 403, 'You do not have permission to move the bot to this voice channel.');
        }
      }
      const bot = guild.members.me || guild.members.cache.get(client.user?.id);
      if (bot && !channel.permissionsFor(bot)?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
        return deny(res, 403, `Bot lacks Connect or Speak permissions in #${channel.name}`);
      }
      // Moving the bot ends the call it is in, so only managers and people in
      // that call may do it while someone is still there.
      const current = (await vb()).getBinding?.(guildId);
      if (current && String(current.channelId) !== String(channelId) && current.humans?.size > 0
        && !isGuildManager(guild, member, req.user) && !memberInBridge(guild, current, req.user.userId)) {
        return res.status(409).json({ error: `The bot is in use in #${current.channelObj?.name || 'another voice channel'}. Ask someone there, or a server manager, to move it.` });
      }
      const binding = await (await vb()).bindVoiceChannel(guild, channelId);
      res.json({
        success: true,
        connected: true,
        channelId: binding.channelId,
        channelName: channel.name,
      });
    } catch (err) {
      denyInternal(res, 500, 'Failed to connect to voice channel', err);
    }
  });

  app.post('/api/beta/voice/discord/disconnect', requireAuth, async (req, res) => {
    const { guildId } = req.body || {};
    if (!guildId) return res.status(400).json({ error: 'guildId required' });
    try {


      const auth = await guildContext(req, guildId);
      if (auth.error) return res.status(auth.status).json({ error: auth.error });
      const binding = (await vb()).getBinding(guildId);
      const inBridge = memberInBridge(auth.guild, binding, req.user.userId);
      if (!inBridge && !isGuildManager(auth.guild, auth.member, req.user)) {
        return deny(res, 403, 'You do not have permission to disconnect the bot.');
      }
      console.log(`[VoiceBridge] Disconnect requested by user ${req.user.userId} for guild ${guildId} (10s grace)`);
      const ok = (await vb()).scheduleVoiceDisconnect(guildId);
      res.json({ success: true, disconnected: ok, graceMs: 10000 });
    } catch (err) {
      denyInternal(res, 500, 'Failed to disconnect from voice channel', err);
    }
  });

  app.get('/api/beta/voice/discord/status', requireAuth, async (req, res) => {
    const guildId = String(req.query.guildId || '');
    if (!guildId) return res.status(400).json({ error: 'guildId required' });
    try {
      const auth = await guildContext(req, guildId);
      if (auth.error) return res.status(auth.status).json({ error: auth.error });
      const binding = (await vb()).getBinding(guildId);
      res.json({
        connected: !!binding,
        channelId: binding?.channelId || null,
        channelName: binding?.channelObj?.name || null,
      });
    } catch {
      res.status(500).json({ error: 'Failed to read voice status' });
    }
  });



  app.get('/api/beta/voice/ice', requireAuth, (req, res) => {
    const userId = String(req.user?.userId || '');
    let turnEntry = turnEntriesForUser(userId);
    // Without VOICE_TURN_SECRET the static credential is long-lived, so only
    // hand it to users who share a voice room or a server with the bot.
    if (turnEntry.length && !process.env.VOICE_TURN_SECRET) {
      const inRoom = [...rooms.values()].some((room) =>
        [...room.peers.values()].some((p) => peerOwnedBy(p, userId)));
      // The member cache holds only part of a big server; the session lists the
      // servers this person shared with the bot when signing in.
      let sharesGuild = req.user?.role === 'owner' || Boolean(req.user?.sharedGuilds?.length);
      if (!inRoom && !sharesGuild) {
        const client = botClient();
        try {
          const guilds = client?.guilds?.cache;
          const values = guilds && typeof guilds.values === 'function' ? [...guilds.values()] : [];
          sharesGuild = values.some((g) => g?.members?.cache?.get?.(userId));
        } catch {}
      }
      if (!inRoom && !sharesGuild) turnEntry = [];
    }
    res.json({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
        ...turnEntry,
      ],
      p2pOnly: turnEntry.length === 0,
      maxPeers: MAX_PEERS,
    });
  });


  app.post('/api/beta/voice/:room/join', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    if (!ROOM_RE.test(roomName))
      return res.status(400).json({ error: 'Bad room name.' });
    if (rateLimited(`${req.user.userId}:join`, 120))
      return res.status(429).json({ error: 'Slow down — rate limited.' });
    const access = await authorizeVoiceRoom(req, roomName, req.body || {});
    if (access.error) return res.status(access.status || 403).json({ error: access.error });
    const added = addPeerToRoom(roomName, req.user, {
      ...(req.body || {}),
      guildId: access.guildId,
      channelId: access.channelId,
    });
    if (added.error) return res.status(added.status || 403).json({ error: added.error });
    res.json({
      peerId: added.peerId,
      room: roomName,
      peers: added.peers,
      tree: added.tree,
    });
  });

  app.post('/api/beta/voice/:room/leave', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    const { peerId } = req.body || {};
    const room = rooms.get(roomName);
    if (room && peerId && room.peers.has(peerId)) {


      if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
        return deny(res, 403, 'Peer does not belong to you.');
      purgePeer(roomName, peerId);
      sseRoster(roomName);
    }
    res.json({ ok: true });
  });


  app.post('/api/beta/voice/:room/signal', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    if (!ROOM_RE.test(roomName))
      return res.status(400).json({ error: 'Bad room name.' });
    const { peerId, to, type, payload } = req.body || {};
    const room = rooms.get(roomName);
    if (!room || !peerId || !room.peers.has(peerId))
      return res.status(404).json({ error: 'Not in room. Re-join.' });
    if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
      return deny(res, 403, 'Peer does not belong to you.');
    if (rateLimited(`${req.user.userId}:signal:${roomName}`, 300))
      return res.status(429).json({ error: 'Slow down — rate limited.' });
    if (!to || !SIGNAL_TYPES.has(type))
      return res.status(400).json({ error: 'to + valid type required.' });
    if (to !== '*' && !room.peers.has(to)) {


      return res.json({ ok: false, reason: 'target-gone' });
    }
    const sender = room.peers.get(peerId);
    sender.lastSeen = Date.now();
    const body = JSON.stringify(payload ?? null);
    if (body.length > 12000)
      return res.status(413).json({ error: 'Signal too large.' });
    const sig = {
      id: ++signalSeq,
      from: peerId,
      to,
      type,
      payload: payload ?? null,
      ts: Date.now(),
    };
    room.signals.push(sig);
    if (room.signals.length > 500)
      room.signals = room.signals.slice(-300);


    sseSignal(roomName, sig);
    res.json({ ok: true, id: sig.id });
  });


  app.get('/api/beta/voice/:room/inbox', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    const peerId = String(req.query.peerId || '');
    const since = parseInt(req.query.since, 10) || 0;
    const room = rooms.get(roomName);
    if (!room || !peerId || !room.peers.has(peerId))
      return res.status(404).json({ error: 'Not in room. Re-join.' });
    if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
      return deny(res, 403, 'Peer does not belong to you.');
    const me = room.peers.get(peerId);
    me.lastSeen = Date.now();
    const signals = room.signals.filter(
      (s) => s.id > since && (s.to === peerId || s.to === '*')
    );
    res.json({ signals, peers: peerList(room), tree: computeTree(room, roomOverrides(roomName)), now: Date.now() });
  });







  app.get('/api/beta/voice/:room/events', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    if (!ROOM_RE.test(roomName))
      return res.status(400).json({ error: 'Bad room name.' });
    const peerId = String(req.query.peerId || '');
    const room = rooms.get(roomName);
    if (!room || !peerId || !room.peers.has(peerId))
      return res.status(404).json({ error: 'Not in room. Re-join.' });
    if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
      return deny(res, 403, 'Peer does not belong to you.');
    if (rateLimited(`${req.user.userId}:events`, 60))
      return res.status(429).json({ error: 'Slow down — rate limited.' });
    const me = room.peers.get(peerId);
    if ((me.streams || 0) >= MAX_STREAMS_PER_PEER)
      return res.status(429).json({ error: 'Too many voice streams.' });
    me.lastSeen = Date.now();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let backpressured = false;
    let hb = null;
    const destroyConsumer = () => {
      backpressured = true;
      try { res.destroy(); } catch {  }
    };
    res.on('error', () => {});
    const write = (frame) => {
      if (closed || res.writableEnded || backpressured) return false;
      try {
        const ok = res.write(frame);
        res.flush?.();


        if (ok === false) { destroyConsumer(); return false; }
        return true;
      } catch {
        destroyConsumer();
        return false;
      }
    };

    let byPeer = sseRooms.get(roomName);
    if (!byPeer) { byPeer = new Map(); sseRooms.set(roomName, byPeer); }
    let subs = byPeer.get(peerId);
    if (!subs) { subs = new Set(); byPeer.set(peerId, subs); }
    subs.add(write);
    me.streams = (me.streams || 0) + 1;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (hb) clearInterval(hb);
      try { subs.delete(write); } catch {}
      me.streams = Math.max(0, (me.streams || 1) - 1);
      if (me.streams === 0) {




        me.lastSeen = Math.min(me.lastSeen, Date.now() - (PEER_TTL_MS - 8000));
      }
      if (!subs.size) byPeer.delete(peerId);
      if (!byPeer.size) sseRooms.delete(roomName);
    };
    write.close = () => {
      if (closed) return;
      try { res.end?.(); } catch {}
      cleanup();
    };

    write(`data: ${JSON.stringify({
      type: 'snapshot',
      peers: peerList(room),
      tree: computeTree(room, roomOverrides(roomName)),
      now: Date.now(),
    })}\n\n`);

    let lastAccessCheck = Date.now();
    let checkingAccess = false;
    const recheckAccess = async () => {
      if (checkingAccess || closed) return;
      // Signed out here or on another device: the open call ends too.
      if (isSessionRevoked(req.user)) {
        if (!purgePeer(roomName, peerId)) write.close?.();
        return;
      }
      checkingAccess = true;
      try {
        const meta = rooms.get(roomName)?.meta || {};
        const access = await authorizeVoiceRoom(
          {
            user: { userId: req.user.userId, username: req.user.username, role: req.user.role },
            headers: {},
          },
          roomName,
          { guildId: meta.guildId, channelId: meta.channelId },
        );
        if (closed) return;
        if (access?.error) {
          if (!accessIsTemporary(access)) {
            if (!purgePeer(roomName, peerId)) write.close?.();
            return;
          }
        }
        me.lastSeen = Date.now();
      } catch {
        // Keep the peer when access cannot be checked because Discord is unavailable.
      } finally {
        checkingAccess = false;
      }
    };

    hb = setInterval(() => {
      if (closed || res.writableEnded) return;
      if (Date.now() - lastAccessCheck >= ACCESS_RECHECK_MS) {
        lastAccessCheck = Date.now();
        void recheckAccess();
      }
      me.lastSeen = Date.now();
      write(': ping\n\n');
    }, 15000);
    hb.unref?.();

    req.on('close', cleanup);
    res.on('close', cleanup);

    req.on('error', cleanup);
    res.on('error', cleanup);
  });





  app.post('/api/beta/voice/:room/parent', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    if (!ROOM_RE.test(roomName))
      return res.status(400).json({ error: 'Bad room name.' });
    const { peerId, requestedParent } = req.body || {};
    const room = rooms.get(roomName);
    if (!room || !peerId || !room.peers.has(peerId))
      return res.status(404).json({ error: 'Not in room. Re-join.' });
    if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
      return deny(res, 403, 'Peer does not belong to you.');
    const o = roomOverrides(roomName);
    if (requestedParent == null) {
      o.delete(peerId);
      sseRoster(roomName);
      return res.json({ ok: true, cleared: true, tree: computeTree(room, o) });
    }
    const target = String(requestedParent);
    if (target === peerId)
      return res.status(400).json({ error: 'Cannot parent to self.' });
    if (!room.peers.has(target))
      return res.status(404).json({ error: 'Target parent gone.' });
    const cur = computeTree(room, o);
    if (isDescendant(cur, peerId, target))
      return res.status(400).json({ error: 'Target is a descendant (loop).' });
    if ((cur.children[target]?.length ?? 0) >= MAX_CHILDREN && cur.parent[peerId] !== target)
      return res.status(429).json({ error: 'Target parent full.' });
    o.set(peerId, target);
    sseRoster(roomName);
    res.json({ ok: true, tree: computeTree(room, o) });
  });


  app.post('/api/beta/voice/:room/metrics', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    if (!ROOM_RE.test(roomName))
      return res.status(400).json({ error: 'Bad room name.' });
    const { peerId, stats } = req.body || {};
    const room = rooms.get(roomName);
    if (!room || !peerId || !room.peers.has(peerId))
      return res.status(404).json({ error: 'Not in room. Re-join.' });
    if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
      return deny(res, 403, 'Peer does not belong to you.');
    const s = stats || {};
    peerMetrics.set(`${roomName}:${peerId}`, {
      ts: Date.now(),
      rttMs: num(s.rttMs),
      loss: num(s.loss),
      jitterMs: num(s.jitterMs),
      upKbps: num(s.upKbps),
      downKbps: num(s.downKbps),
      children: Math.min(num(s.children), MAX_CHILDREN),
      fwdStreams: Math.min(num(s.fwdStreams), 50),
      rejoins: Math.min(num(s.rejoins), 10),
      isMobile: !!s.isMobile,
    });
    if (peerMetrics.size > 500) {
      const now = Date.now();
      for (const [k, v] of peerMetrics) {
        if (now - v.ts > METRICS_STALE_MS * 3) peerMetrics.delete(k);
      }
    }
    res.json({ ok: true });
  });


  app.get('/api/beta/voice/:room/tree', requireAuth, async (req, res) => {
    const roomName = String(req.params.room || '').toLowerCase();
    const peerId = String(req.query.peerId || '');
    const room = rooms.get(roomName);


    if (!room || !peerId || !room.peers.has(peerId))
      return res.status(404).json({ error: 'Not in room. Re-join.' });
    if (!peerOwnedBy(room.peers.get(peerId), req.user.userId))
      return deny(res, 403, 'Peer does not belong to you.');
    const tree = computeTree(room, roomOverrides(roomName));
    const { proposals, health } = computeProposals(roomName, room, tree);
    res.json({ peers: peerList(room), tree, proposals, health });
  });


  if (ctx._exposeTestReset) ctx._exposeTestReset(() => {
    rooms.clear();
    buckets.clear();
    signalSeq = 0;
  });
}




const peerMetrics = new Map();
const METRICS_STALE_MS = 20000;

function num(v, dflt = 0) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}




function scoreRelay(m, depth) {
  const rtt = Math.min(num(m.rttMs) / 200, 3);
  const loss = Math.min(num(m.loss) / 5, 3);
  const jit = Math.min(num(m.jitterMs) / 50, 2);
  const load = num(m.children) / MAX_CHILDREN + Math.min(num(m.fwdStreams) / 6, 1.5);
  const deep = num(depth) * 0.3;
  const flaky = Math.min(num(m.rejoins), 3) * 0.5;
  const mob = m.isMobile ? 1.0 : 0;
  return rtt + loss * 2 + jit + load * 1.5 + deep + flaky + mob;
}

function isDescendant(tree, ancestor, peer) {
  let p = tree.parent[peer];
  while (p) {
    if (p === ancestor) return true;
    p = tree.parent[p];
  }
  return false;
}





function computeProposals(roomName, room, tree) {
  const now = Date.now();
  const fresh = new Map();
  for (const p of room.peers.values()) {
    const m = peerMetrics.get(`${roomName}:${p.peerId}`);
    if (m && now - m.ts < METRICS_STALE_MS) {
      fresh.set(p.peerId, { m, score: scoreRelay(m, tree.depth[p.peerId] ?? 0) });
    }
  }
  const proposals = {};
  const health = {};
  for (const p of room.peers.values()) {
    const f = fresh.get(p.peerId);
    const kids = tree.children[p.peerId]?.length ?? 0;
    health[p.peerId] = {
      overloaded: kids >= MAX_CHILDREN || (f ? num(f.m.fwdStreams) > 6 : false),
      unstable: f ? num(f.m.loss) > 5 || num(f.m.rttMs) > 400 || num(f.m.rejoins) > 2 : false,
      scored: !!f,
      score: f ? Math.round(f.score * 100) / 100 : null,
    };
  }
  for (const p of room.peers.values()) {
    const cur = tree.parent[p.peerId];
    if (!cur) continue;
    const curScore = fresh.has(cur)
      ? scoreRelay(fresh.get(cur).m, tree.depth[cur] ?? 0) + 0.5
      : 5;
    let best = null;
    let bestScore = curScore * 0.75;
    for (const [id, f] of fresh) {
      if (id === p.peerId || id === cur) continue;
      if (isDescendant(tree, p.peerId, id)) continue;
      if ((tree.children[id]?.length ?? 0) >= MAX_CHILDREN) continue;
      if (health[id].unstable) continue;
      const s = f.score;
      if (s < bestScore) { bestScore = s; best = id; }
    }
    if (best) proposals[p.peerId] = { suggestedParent: best, reason: 'better-score' };
    else if (health[cur]?.unstable || health[cur]?.overloaded) {
      proposals[p.peerId] = { suggestedParent: null, reason: health[cur]?.unstable ? 'parent-unstable' : 'parent-overloaded' };
    }
  }
  return { proposals, health };
}

export const __testOnly = {
  rooms, sweep, computeTree, computeProposals, scoreRelay, peerMetrics,
  buckets, sseRooms, sseSignal, wsRooms, voiceMembers, wsSessions,
  parentOverrides,
  heartbeatVoiceSockets: () => { for (const s of wsSessions.values()) s.tick?.(); },
  MAX_PEERS, MAX_PEERS_PER_USER, MAX_CHILDREN, MAX_HOPS, MAX_STREAMS_PER_PEER,
};
