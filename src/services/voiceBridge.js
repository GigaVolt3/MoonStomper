import { joinVoiceChannel, getVoiceConnection, VoiceConnectionStatus, VoiceConnectionDisconnectReason, createAudioPlayer, createAudioResource, StreamType, EndBehaviorType } from '@discordjs/voice';
import { WebSocketServer } from 'ws';
import { Readable } from 'stream';
import { memCheckpoint } from '../utils/resourceManager.js';
import { PermissionFlagsBits } from '../utils/discordConstants.js';
import { isBotOwner } from '../utils/constants.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';

// Per-process secret for the loopback bridge. server.js (which owns the only
// legitimate client connection) appends ?bridgeToken=<getBridgeToken()> when
// it dials us; unauthenticated local processes are rejected at upgrade time.
const BRIDGE_TOKEN = randomBytes(32).toString('hex');
export function getBridgeToken() {
  return BRIDGE_TOKEN;
}

export function bridgeTokenMatches(candidate) {
  if (!candidate || typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(BRIDGE_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}











const EMPTY_LEAVE_MS = 3 * 60 * 1000;
const BRIDGE_PORT = parseInt(process.env.VOICE_BRIDGE_PORT || '4571', 10);
const UPLINK_QUEUE_MAX = 64 * 1024;
const DOWNLINK_BUF_MAX = 512 * 1024;
const RECV_STALE_MS = 10000;
















const STUCK_MS = 15000;
const DISCONNECT_MS = 5000;
const MAX_RECOVERY_ATTEMPTS = 8;
const RECREATE_AT_ATTEMPT = 3;


const bindings = new Map();




const pendingDisconnects = new Map();
const DISCONNECT_GRACE_MS = 10000;

function cancelPendingDisconnect(guildId) {
  const timer = pendingDisconnects.get(guildId);
  if (!timer) return false;
  clearTimeout(timer);
  pendingDisconnects.delete(guildId);
  return true;
}

export function scheduleVoiceDisconnect(guildId, delayMs = DISCONNECT_GRACE_MS) {
  if (pendingDisconnects.has(guildId)) return !!bindings.get(guildId);
  const hadBinding = !!bindings.get(guildId);
  const timer = setTimeout(() => {
    pendingDisconnects.delete(guildId);
    if (bindings.get(guildId)) {
      console.log(`[VoiceBridge] Deferred disconnect elapsed for guild ${guildId} — leaving VC`);
      unbindVoiceChannel(guildId);
    }
  }, Math.max(0, delayMs));
  timer.unref?.();
  pendingDisconnects.set(guildId, timer);
  return hadBinding;
}

export function getBinding(guildId) {
  return bindings.get(guildId) || null;
}







function isHumanState(guild, state) {
  if (!state) return false;
  const member = state.member;
  if (member?.user) return member.user.bot !== true;
  const user = guild?.client?.users?.cache?.get(state.id);
  if (user) return user.bot !== true;


  return true;
}







export function countHumans(binding) {
  if (!binding) return 0;
  const { channelObj, channelId } = binding;
  const guild = channelObj?.guild;
  let seen = 0;
  if (guild?.voiceStates?.cache) {
    for (const state of guild.voiceStates.cache.values()) {
      if (state.channelId !== channelId) continue;
      if (isHumanState(guild, state)) seen++;
    }
  }
  return Math.max(seen, binding.humans?.size ?? 0);
}

function seedHumans(binding) {
  binding.humans.clear();
  const guild = binding.channelObj?.guild;
  if (!guild?.voiceStates?.cache) return;
  for (const state of guild.voiceStates.cache.values()) {
    if (state.channelId !== binding.channelId) continue;
    if (isHumanState(guild, state)) binding.humans.add(state.id);
  }
}

function armEmptyTimer(guildId, binding) {
  if (binding.leaveTimer) return;
  binding.leaveTimer = setTimeout(() => {
    binding.leaveTimer = null;
    const current = bindings.get(guildId);
    if (!current || current !== binding) return;
    if (countHumans(current) > 0) return;




    if (hasBridgeClients(guildId)) {
      console.log(`[VoiceBridge] Channel ${current.channelId} empty but bridge client connected — staying`);
      armEmptyTimer(guildId, current);
      return;
    }
    console.log(`[VoiceBridge] Channel empty for 3 min in guild ${guildId}, leaving ${current.channelId}`);
    unbindVoiceChannel(guildId);
  }, EMPTY_LEAVE_MS);
}

function clearEmptyTimer(binding) {
  if (binding.leaveTimer) {
    clearTimeout(binding.leaveTimer);
    binding.leaveTimer = null;
  }
}





function clearRecovery(binding) {
  if (binding.stuckTimer) {
    clearTimeout(binding.stuckTimer);
    binding.stuckTimer = null;
  }
  if (binding.droppedTimer) {
    clearTimeout(binding.droppedTimer);
    binding.droppedTimer = null;
  }
}





function armStuckWatchdog(binding, ms, why) {
  if (binding.selfLeaving || !bindings.has(binding.guildId)) return;
  if (binding.stuckTimer) return;
  binding.stuckTimer = setTimeout(() => {
    binding.stuckTimer = null;
    if (binding.selfLeaving || bindings.get(binding.guildId) !== binding) return;
    const conn = binding.connection;
    const status = conn?.state?.status;
    if (status === VoiceConnectionStatus.Ready || status === VoiceConnectionStatus.Destroyed) return;
    console.warn(`[VoiceBridge] Connection not ready after ${ms}ms (${why}, now ${status}) in guild ${binding.guildId} — recovering`);
    recoverConnection(binding, `stuck:${why}`);
  }, ms);
  binding.stuckTimer.unref?.();
}









function recoverConnection(binding, why) {
  if (binding.selfLeaving || bindings.get(binding.guildId) !== binding) return;



  clearRecovery(binding);
  const conn = binding.connection;
  if (!conn || conn.state?.status === VoiceConnectionStatus.Destroyed) {
    if (conn) rebuildConnection(binding, why);
    return;
  }
  const attempt = ++binding.recoveryAttempts;
  if (attempt > MAX_RECOVERY_ATTEMPTS) {
    console.error(`[VoiceBridge] Giving up on voice after ${MAX_RECOVERY_ATTEMPTS} recovery attempts (${why}) in guild ${binding.guildId} — unbinding`);
    clearRecovery(binding);
    unbindVoiceChannel(binding.guildId);
    return;
  }
  if (attempt >= RECREATE_AT_ATTEMPT) {
    rebuildConnection(binding, `${why} attempt ${attempt}`);
    return;
  }


  const delay = Math.min(15000, 2000 * attempt);
  console.log(`[VoiceBridge] Recovery attempt ${attempt} (${why}) in guild ${binding.guildId} — rejoin() in ${delay}ms`);
  binding.stuckTimer = setTimeout(() => {
    binding.stuckTimer = null;
    if (binding.selfLeaving || bindings.get(binding.guildId) !== binding) return;
    const c = binding.connection;
    if (!c || c.state?.status === VoiceConnectionStatus.Destroyed) {
      if (c) rebuildConnection(binding, `${why} (destroyed before rejoin)`);
      return;
    }
    try {
      const ok = c.rejoin({ channelId: binding.channelId, selfDeaf: false, selfMute: false });
      if (!ok) {
        console.warn(`[VoiceBridge] rejoin() rejected (${why}) in guild ${binding.guildId}`);
        recoverConnection(binding, `${why}:rejoin-refused`);
        return;
      }
      armStuckWatchdog(binding, STUCK_MS, `${why}:after-rejoin`);
    } catch (err) {
      console.error('[VoiceBridge] rejoin threw:', err.message);
      recoverConnection(binding, `${why}:rejoin-threw`);
    }
  }, delay);
  binding.stuckTimer.unref?.();
}







function rebuildConnection(binding, why) {
  const guild = binding.channelObj?.guild;
  if (!guild) {
    console.error(`[VoiceBridge] Cannot rebuild connection (no guild) (${why}) in guild ${binding.guildId}`);
    unbindVoiceChannel(binding.guildId);
    return;
  }
  console.warn(`[VoiceBridge] Recreating voice connection (${why}) in guild ${binding.guildId} on channel ${binding.channelId}`);
  clearRecovery(binding);
  teardownMedia(binding);



  binding.rebuilding = true;
  try {
    const old = getVoiceConnection(binding.guildId);
    if (old) old.destroy();
  } catch {  }
  let connection;
  try {
    connection = joinVoiceChannel({
      channelId: binding.channelId,
      guildId: binding.guildId,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false
    });
  } catch (err) {
    console.error('[VoiceBridge] joinVoiceChannel failed during rebuild:', err.message);
    binding.rebuilding = false;
    recoverConnection(binding, 'rebuild-failed');
    return;
  }
  binding.connection = connection;
  attachConnHandlers(binding, connection);
  binding.rebuilding = false;
  if (connection.state?.status === VoiceConnectionStatus.Ready && !binding.media) {
    try { setupMedia(binding, connection); } catch (err) {
      console.error('[VoiceBridge] setupMedia failed after rebuild:', err.message);
    }
  } else {
    armStuckWatchdog(binding, STUCK_MS, 'post-rebuild');
  }
}





let bridgeWss = null;
// One anchor per Discord server: it alone carries the sound between that
// server's web room and Discord. Entries leave with their socket.
const anchors = new Map();
const standbyWs = new Set();
const anchorKey = (guildId) => String(guildId || '');
const liveAnchor = (guildId) => {
  const ws = anchors.get(anchorKey(guildId));
  return ws?.readyState === 1 ? ws : null;
};

function wsSend(obj) {
  try { this.send(JSON.stringify(obj)); } catch {  }
}

function assignRole(ws) {
  if (!ws.canAnchor) {
    standbyWs.add(ws);
    ws.isAnchor = false;
    wsSend.call(ws, { t: 'role', anchor: false });
    return;
  }
  if (liveAnchor(ws.guildId)) {
    standbyWs.add(ws);
    ws.isAnchor = false;
    wsSend.call(ws, { t: 'role', anchor: false });
  } else {
    anchors.set(anchorKey(ws.guildId), ws);
    ws.isAnchor = true;
    wsSend.call(ws, { t: 'role', anchor: true });
  }
}

function promoteStandby(guildId) {
  const key = anchorKey(guildId);
  anchors.delete(key);
  for (const ws of standbyWs) {
    if (ws.readyState === 1) {
      if (!ws.canAnchor || anchorKey(ws.guildId) !== key) continue;
      standbyWs.delete(ws);
      anchors.set(key, ws);
      ws.isAnchor = true;
      wsSend.call(ws, { t: 'role', anchor: true });
      console.log('[VoiceBridge] Promoted standby ws to anchor');
      return;
    }
    standbyWs.delete(ws);
  }
}

function findSessionBinding(guildId) {
  if (guildId && bindings.has(guildId)) {
    const b = bindings.get(guildId);
    if (b?.media) return b;
  }
  if (!guildId) {
    for (const b of bindings.values()) {
      if (b.media) return b;
    }
  }
  return null;
}

// Without a guild id: any client at all.
const ofGuild = (ws, guildId) => !guildId || !ws.guildId || String(ws.guildId) === String(guildId);

function hasBridgeClients(guildId = null) {
  return [...anchors.values(), ...standbyWs].some((ws) => ws.readyState === 1 && ofGuild(ws, guildId));
}

const SPEAK_MEMBER_TTL_MS = 60000;
const SPEAK_MEMBER_CACHE_MAX = 200;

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

function isPrivilegedSpeaker(guild, member, uid, perms) {
  if (isBotOwner(uid)) return true;
  if (String(guild?.ownerId || '') === uid) return true;
  if (!member) return false;
  try {
    if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  } catch {}
  try {
    if (perms?.has?.(PermissionFlagsBits.Administrator)) return true;
  } catch {}
  return hasLeaderRole(member);
}

function lookupSpeakMember(binding, guild, uid) {
  const cached = guild.members?.cache?.get?.(uid) || null;
  if (cached) return { member: cached, known: true };
  const local = binding?._speakMembers?.get?.(uid);
  if (local && Date.now() - local.at < SPEAK_MEMBER_TTL_MS) {
    return { member: local.member, known: true };
  }
  return { member: null, known: false };
}

function scheduleSpeakMemberFetch(binding, guild, uid) {
  if (typeof guild.members?.fetch !== 'function') return;
  const pending = binding._speakMemberFetches || (binding._speakMemberFetches = new Map());
  if (pending.has(uid)) return;
  const p = Promise.resolve()
    .then(() => guild.members.fetch(uid))
    .then((member) => {
      const store = binding._speakMembers || (binding._speakMembers = new Map());
      store.delete(uid);
      store.set(uid, { member: member || null, at: Date.now() });
      while (store.size > SPEAK_MEMBER_CACHE_MAX) store.delete(store.keys().next().value);
    })
    .catch(() => {})
    .finally(() => {
      pending.delete(uid);
      if (!pending.size && binding._speakMemberFetches === pending) delete binding._speakMemberFetches;
    });
  pending.set(uid, p);
  while (pending.size > SPEAK_MEMBER_CACHE_MAX) pending.delete(pending.keys().next().value);
}

// Members outside the small member cache are fetched once in the background.
// Until that answer is there, `atConnect` counts: the server checked the Speak
// permission when this person connected.
function canMemberSpeak(binding, userId, atConnect = false) {
  const guild = binding?.channelObj?.guild;
  if (!guild) return true;
  const uid = String(userId || '');
  if (!uid) return false;
  if (isPrivilegedSpeaker(guild, null, uid, null)) return true;
  const { member, known } = lookupSpeakMember(binding, guild, uid);
  if (!member) {
    if (known) return false;
    scheduleSpeakMemberFetch(binding, guild, uid);
    return Boolean(atConnect);
  }
  let perms = null;
  try {
    perms = binding.channelObj?.permissionsFor?.(member);
  } catch {}
  if (isPrivilegedSpeaker(guild, member, uid, perms)) return true;
  try {
    return Boolean(perms?.has?.(PermissionFlagsBits.Speak));
  } catch {
    return false;
  }
}

// Audio arrives about 50 times a second; permissions are looked up again every
// few seconds, not for every packet.
const SPEAK_RECHECK_MS = 5000;
function socketMaySpeak(ws, binding, now = Date.now()) {
  if (ws.speakCheckedAt === undefined || now - ws.speakCheckedAt >= SPEAK_RECHECK_MS || ws.speakChannelId !== binding.channelId) {
    ws.speakCheckedAt = now;
    ws.speakChannelId = binding.channelId;
    ws.speakAllowed = canMemberSpeak(binding, ws.userId, ws.canSpeak);
  }
  return ws.speakAllowed;
}

function sendDiscordFrame(packet, guildId) {
  // A socket without a server id belongs to the only session (older clients).
  const ws = liveAnchor(guildId) || liveAnchor(null);
  if (!ws || ws.bufferedAmount > DOWNLINK_BUF_MAX) return;
  try { ws.send(packet, { binary: true }); } catch {  }
}

function broadcastSessionGone(guildId) {
  const all = [...anchors.values(), ...standbyWs].filter((ws) => ofGuild(ws, guildId));
  for (const ws of all) {
    standbyWs.delete(ws);
    if (liveAnchor(ws.guildId) === ws) anchors.delete(anchorKey(ws.guildId));
    ws.isAnchor = false;
    wsSend.call(ws, { t: 'bye', reason: 'session-ended' });
  }
}

export function startBridgeServer() {
  if (bridgeWss) return;
  try {
    bridgeWss = new WebSocketServer({
      host: '127.0.0.1',
      port: BRIDGE_PORT,
      verifyClient: (info, cb) => {
        let token = '';
        try { token = new URL(info.req?.url || '', 'http://127.0.0.1').searchParams.get('bridgeToken') || ''; } catch {}
        if (bridgeTokenMatches(token)) cb(true);
        else cb(false, 401, 'Unauthorized');
      },
    });
  } catch (err) {
    console.error('[VoiceBridge] WS server start failed:', err.message);
    bridgeWss = null;
    return;
  }
  bridgeWss.on('connection', (ws, request) => {
    const u = new URL(request?.url || '', 'http://127.0.0.1');
    ws.guildId = u.searchParams.get('guildId') || null;
    ws.userId = u.searchParams.get('userId') || null;
    ws.canSpeak = u.searchParams.get('canSpeak') === '1';
    ws.isAnchor = false;
    ws.helloDone = false;
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (!ws.isAnchor) return;
        const binding = findSessionBinding(ws.guildId);
        if (!binding?.connection) return;
        if (!socketMaySpeak(ws, binding)) return;
        const conn = binding.connection;
        if (conn.state?.status !== VoiceConnectionStatus.Ready) return;
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (typeof conn.playOpusPacket === 'function') {
          try {
            conn.playOpusPacket(buf);
            clearTimeout(binding.media?.speakingTimer);
            if (binding.media) {
              binding.media.speakingTimer = setTimeout(() => {
                try { conn.setSpeaking(false); } catch {}
              }, 250);
            }
          } catch (err) {
            console.warn('[VoiceBridge] playOpusPacket error:', err.message);
          }
        } else if (binding.media?.uplink && binding.media.uplink.readableLength <= UPLINK_QUEUE_MAX) {
          try { binding.media.uplink.push(buf); } catch {}
        }
        return;
      }
      try {
        const m = JSON.parse(data.toString());
        if (m.t === 'hello' && !ws.helloDone) {
          ws.helloDone = true;
          ws.canAnchor = m.canAnchor !== false;
          if (findSessionBinding(ws.guildId)) {
            assignRole(ws);
          } else {
            wsSend.call(ws, { t: 'bye', reason: 'no-session' });
          }
        }
      } catch {  }
    });
    const drop = (code, reason) => {
      const wasAnchor = ws.isAnchor;
      ws.isAnchor = false;
      standbyWs.delete(ws);
      if (anchors.get(anchorKey(ws.guildId)) === ws) anchors.delete(anchorKey(ws.guildId));
      if (code !== undefined) {
        const role = wasAnchor ? 'anchor' : 'standby';
        console.log(`[VoiceBridge] ${role} WS closed (${code}${reason?.length ? ` ${reason}` : ''})`);
      }
      if (wasAnchor) promoteStandby(ws.guildId);
    };
    ws.on('close', (code, reason) => drop(code, reason));
    ws.on('error', (err) => {
      console.warn('[VoiceBridge] bridge WS error:', err?.message || err);
      drop(1006, err?.message || '');
      try { ws.close(); } catch {  }
    });
  });
  bridgeWss.on('listening', () => console.log(`[VoiceBridge] internal WS on 127.0.0.1:${BRIDGE_PORT}`));
  bridgeWss.on('error', (err) => console.error('[VoiceBridge] WS server error:', err.message));
}





function setupMedia(binding, connection) {
  startBridgeServer();
  memCheckpoint(`voice:setupMedia:start guild=${binding.guildId}`);

  let player = null;
  let uplink = null;
  if (typeof connection.playOpusPacket !== 'function') {
    player = createAudioPlayer();
    uplink = new Readable({ objectMode: true, read() {} });
    const resource = createAudioResource(uplink, { inputType: StreamType.Opus });
    player.play(resource);
    connection.subscribe(player);
  }

  const media = { player, uplink, recv: new Map(), staleTimer: null, speakingHandler: null, speakingTimer: null };
  binding.media = media;

  const receiver = connection.receiver;











  const RECV_MAX_STREAMS = Math.max(1, parseInt(process.env.VOICE_RECV_MAX_STREAMS || '6', 10));

  const destroyEntry = (entry) => {
    media.recv.delete(entry.userId);
    try { entry.stream.destroy(); } catch {}
  };

  const evictLeastRecent = () => {
    while (media.recv.size >= RECV_MAX_STREAMS) {
      let victim = null;
      for (const entry of media.recv.values()) {
        if (!victim || entry.last < victim.last) victim = entry;
      }
      if (!victim) break;
      destroyEntry(victim);
    }
  };








  const RECV_SILENCE_MS = 1000;
  // Streams that keep failing are retried more and more slowly.
  const recvFailures = new Map();

  const subscribeUser = (userId) => {
    if (!userId || userId === connection.joinConfig?.userId) return;
    if (media.recv.has(userId)) return;
    evictLeastRecent();
    try {
      const stream = receiver.subscribe(userId, {
        end: { behavior: EndBehaviorType.AfterSilence, duration: RECV_SILENCE_MS }
      });
      const entry = { userId, stream, last: Date.now() };
      media.recv.set(userId, entry);
      stream.on('data', (packet) => {
        entry.last = Date.now();
        recvFailures.delete(userId);
        sendDiscordFrame(packet, binding.guildId);
      });




      const clear = (resub) => {
        media.recv.delete(userId);
        try { stream.destroy(); } catch {}
        if (resub && !binding.selfLeaving && bindings.get(binding.guildId) === binding) {
          const failures = recvFailures.get(userId) || 0;
          recvFailures.set(userId, failures + 1);
          setTimeout(() => {
            if (binding.selfLeaving || bindings.get(binding.guildId) !== binding) return;
            if (!receiver?.speaking?.users?.has?.(userId)) return;
            if (media.recv.has(userId)) return;
            console.log(`[VoiceBridge] Stream died mid-speech for ${userId} — resubscribing`);
            subscribeUser(userId);
          }, Math.min(30000, 300 * 2 ** Math.min(failures, 7)));
        }
      };
      stream.on('end', () => clear(false));
      stream.on('close', () => clear(false));
      stream.on('error', (err) => {
        if (err) console.warn('[VoiceBridge] recv stream error for', userId, err.message || err);
        clear(true);
      });
      console.log(`[VoiceBridge] Subscribed to Discord audio from user ${userId} (${media.recv.size}/${RECV_MAX_STREAMS})`);
    } catch (err) {
      console.warn('[VoiceBridge] receiver subscribe failed for', userId, err.message);
    }
  };

  media.speakingHandler = (userId) => {
    subscribeUser(userId);
  };

  if (receiver?.speaking && typeof receiver.speaking.on === 'function') {
    receiver.speaking.on('start', media.speakingHandler);
  }






  if (binding.channelObj?.members) {
    const candidates = [];
    for (const [memberId, member] of binding.channelObj.members) {
      if (member.user?.bot) continue;


      const vs = member.voice ?? binding.channelObj.guild?.voiceStates?.cache?.get(memberId);
      if (vs?.speaking) candidates.unshift(memberId);
      else candidates.push(memberId);
    }
    for (const memberId of candidates) {
      if (media.recv.size >= RECV_MAX_STREAMS) break;
      subscribeUser(memberId);
    }
  }

  media.staleTimer = setInterval(() => {
    const now = Date.now();
    for (const [uid, entry] of media.recv) {
      if (now - entry.last > RECV_STALE_MS) {
        media.recv.delete(uid);
        try { entry.stream.destroy(); } catch {}
      }
    }
  }, 5000);
  media.staleTimer.unref?.();

  if (player) {
    player.on('error', (err) => console.error('[VoiceBridge] audio player error:', err.message));
  }
  console.log('[VoiceBridge] media ready (opus direct packet relay)');
}

function teardownMedia(binding) {
  const media = binding.media;
  if (!media) return;
  binding.media = null;
  if (media.speakingTimer) clearTimeout(media.speakingTimer);
  try { media.player?.stop(true); } catch {}
  if (media.staleTimer) clearInterval(media.staleTimer);
  try {
    if (binding.connection?.receiver?.speaking?.off) {
      binding.connection.receiver.speaking.off('start', media.speakingHandler);
    }
  } catch {}
  for (const [, entry] of media.recv) {
    try { entry.stream.destroy(); } catch {}
  }
  media.recv.clear();
  try { media.uplink?.destroy(); } catch {}
}
















function attachConnHandlers(binding, connection) {
  const guildId = binding.guildId;
  if (typeof connection.on === 'function') {
    connection.on('error', (err) => {
      console.error(`[VoiceBridge] VoiceConnection error in guild ${guildId}:`, err?.message || err);


    });
  }
  connection.on('stateChange', (_oldS, newS) => {
    if (newS.status === VoiceConnectionStatus.Destroyed) {
      const current = bindings.get(guildId);
      if (current === binding && !binding.selfLeaving && !binding.rebuilding) {

        console.log(`[VoiceBridge] Connection destroyed externally in guild ${guildId}, unbinding`);
        clearRecovery(binding);
        clearEmptyTimer(binding);
        teardownMedia(binding);
        bindings.delete(guildId);
        broadcastSessionGone(guildId);
      }
    } else if (newS.status === VoiceConnectionStatus.Ready) {
      binding.recoveryAttempts = 0;
      clearRecovery(binding);
      if (bindings.get(guildId) === binding && !binding.media) {
        try { setupMedia(binding, connection); } catch (err) {
          console.error('[VoiceBridge] setupMedia failed:', err.message);
        }
      }
    } else if (newS.status === VoiceConnectionStatus.Signalling ||
               newS.status === VoiceConnectionStatus.Connecting) {


      armStuckWatchdog(binding, STUCK_MS, newS.status.toLowerCase());
    } else if (newS.status === VoiceConnectionStatus.Disconnected) {
      handleDisconnected(binding, connection, newS, _oldS);
    }
  });
}








function handleDisconnected(binding, connection, state, oldState) {
  const guildId = binding.guildId;
  if (binding.selfLeaving || bindings.get(guildId) !== binding) return;






  const closeCode = state.closeCode;
  if (closeCode === 4014) {
    console.log(`[VoiceBridge] Close code 4014 (do-not-reconnect) in guild ${guildId} — unbinding`);
    clearRecovery(binding);
    clearEmptyTimer(binding);
    teardownMedia(binding);
    bindings.delete(guildId);
    broadcastSessionGone(guildId);
    return;
  }

  const reasonName = state.reason !== undefined
    ? VoiceConnectionDisconnectReason[state.reason] ?? String(state.reason)
    : (oldState?.status ?? 'unknown');
  console.warn(`[VoiceBridge] Disconnected (${reasonName}${closeCode ? ` code ${closeCode}` : ''}) in guild ${guildId} — waiting ${DISCONNECT_MS}ms for library rejoin`);




  if (binding.droppedTimer) clearTimeout(binding.droppedTimer);
  binding.droppedTimer = setTimeout(() => {
    binding.droppedTimer = null;
    if (binding.selfLeaving || bindings.get(guildId) !== binding) return;
    const conn = binding.connection;
    const status = conn?.state?.status;
    if (status === VoiceConnectionStatus.Ready || status === VoiceConnectionStatus.Destroyed) return;
    if (status === VoiceConnectionStatus.Signalling || status === VoiceConnectionStatus.Connecting) {
      armStuckWatchdog(binding, STUCK_MS, 'disconnected-then-signalling');
      return;
    }
    console.warn(`[VoiceBridge] Still ${status} ${DISCONNECT_MS}ms after disconnect in guild ${guildId} — recovering`);
    recoverConnection(binding, 'disconnected');
  }, DISCONNECT_MS);
  binding.droppedTimer.unref?.();
}

export async function bindVoiceChannel(guild, channelId) {
  const guildId = guild.id;

  cancelPendingDisconnect(guildId);
  const existing = bindings.get(guildId);
  if (existing) {
    clearEmptyTimer(existing);
    teardownMedia(existing);
  }


  const stale = getVoiceConnection(guildId);
  if (stale) {
    if (existing) existing.selfLeaving = true;
    try { stale.destroy(); } catch {  }
  }

  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel) throw new Error('Voice channel not found');

  const connection = joinVoiceChannel({
    channelId,
    guildId,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false
  });

  const binding = {
    guildId,
    channelId,
    channelObj: channel,
    connection,
    leaveTimer: null,
    selfLeaving: false,
    media: null,
    humans: new Set(),

    stuckTimer: null,
    droppedTimer: null,
    recoveryAttempts: 0,
    rebuilding: false
  };
  bindings.set(guildId, binding);
  seedHumans(binding);

  attachConnHandlers(binding, connection);


  if (connection.state?.status === VoiceConnectionStatus.Ready) {
    try { setupMedia(binding, connection); } catch (err) {
      console.error('[VoiceBridge] setupMedia failed:', err.message);
    }
  }

  if (countHumans(binding) === 0) armEmptyTimer(guildId, binding);

  console.log(`[VoiceBridge] Bound guild ${guildId} to voice channel #${channel.name} (${channelId})`);
  return binding;
}

export function unbindVoiceChannel(guildId) {
  cancelPendingDisconnect(guildId);
  const binding = bindings.get(guildId);
  if (!binding) return false;
  binding.selfLeaving = true;
  binding.humans.clear();
  clearRecovery(binding);
  clearEmptyTimer(binding);
  bindings.delete(guildId);
  teardownMedia(binding);
  binding.connection = null;
  memCheckpoint(`voice:unbind guild=${guildId}`);
  broadcastSessionGone(guildId);
  try {
    const connection = getVoiceConnection(guildId);
    if (connection) connection.destroy();
  } catch {  }
  return true;
}

export function shutdownVoiceBridge() {
  for (const guildId of [...pendingDisconnects.keys()]) cancelPendingDisconnect(guildId);
  for (const guildId of [...bindings.keys()]) unbindVoiceChannel(guildId);
  anchors.clear();
  for (const ws of [...standbyWs]) {
    try { ws.terminate?.(); } catch {}
  }
  standbyWs.clear();
  if (bridgeWss) {
    for (const ws of [...(bridgeWss.clients || [])]) {
      try { ws.terminate(); } catch {}
    }
    try { bridgeWss.close(); } catch {}
    bridgeWss = null;
  }
}

export function handleVoiceStateUpdate(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;
  const binding = bindings.get(guild.id);
  if (!binding) return;

  const botId = guild.client.user?.id;
  const boundId = binding.channelId;


  if (botId && newState.id === botId && !binding.selfLeaving) {
    if (newState.channelId !== boundId) {
      console.log(`[VoiceBridge] Bot moved/kicked in guild ${guild.id}, unbinding`);
      clearEmptyTimer(binding);
      binding.humans.clear();
      teardownMedia(binding);
      bindings.delete(guild.id);
      broadcastSessionGone(guild.id);
      return;
    }
  }




  if (newState.id !== botId) {
    if (newState.channelId === boundId) {
      if (isHumanState(guild, newState)) binding.humans.add(newState.id);
    } else if (oldState.channelId === boundId) {
      binding.humans.delete(oldState.id);
    }
  }



  const touchedBound =
    newState.channelId === boundId || oldState.channelId === boundId;
  if (!touchedBound) return;

  if (countHumans(binding) > 0) {
    clearEmptyTimer(binding);
  } else {
    console.log(`[VoiceBridge] Channel ${boundId} empty, arming 3-min leave timer`);
    armEmptyTimer(guild.id, binding);
  }
}










export const _test = {
  bindings,
  attachConnHandlers,
  clearRecovery,
  teardownMedia,
  cancelPendingDisconnect,
  armEmptyTimer,
  hasBridgeClients,
  canMemberSpeak,
  socketMaySpeak,
  assignRole,
  promoteStandby,
  broadcastSessionGone,
  sendDiscordFrame,
  setBridgeClients({ anchor = null, standby = [] } = {}) {
    anchors.clear();
    if (anchor) anchors.set(anchorKey(anchor.guildId), anchor);
    standbyWs.clear();
    for (const ws of standby) standbyWs.add(ws);
  }
};
