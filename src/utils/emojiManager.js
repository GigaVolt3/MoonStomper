import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));


const MS_EMOJI_PREFIX = 'ms_';


const DISCORD_EMOJI_NAME_MAX = 32;


const HASH_LEN = 8;


const CACHE_TTL_MS = 5 * 60 * 1000;






const REMOTE_IMAGE_HOSTS = new Set([
  'cdn.discordapp.com',
  'media.discordapp.net',
]);
const MAX_REMOTE_IMAGE_BYTES = 8 * 1024 * 1024;
const REMOTE_IMAGE_TIMEOUT_MS = 10000;







const MAX_CACHED_GUILDS = 2000;
const MAX_EMOJIS_PER_GUILD = 300;
const MAX_MISSES = 5000;


const UPLOADS_DIR = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');


const lookupCache = new Map();






const missCache = new Map();


const inFlight = new Map();





function boundedInsert(map, key, value, cap) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > cap) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}






export function isImageEmoji(emoji) {
  if (!emoji) return false;
  return (
    emoji.startsWith('http://') ||
    emoji.startsWith('https://') ||
    emoji.startsWith('/uploads/') ||
    emoji.startsWith('/api/stickers/') ||
    emoji.startsWith('data:image/')
  );
}










export function discordEmojiIdFromUrl(imageValue) {
  if (typeof imageValue !== 'string') return null;
  const m = imageValue.match(/cdn\.discordapp\.com\/emojis\/(\d{5,})(?:\.\w+)?/i);
  return m ? m[1] : null;
}









function imageIdentity(imageValue) {
  const sticker = imageValue.match(/^\/api\/stickers\/([^/]+)\/file/);
  if (sticker) return `sticker:${sticker[1]}`;

  const cdnId = discordEmojiIdFromUrl(imageValue);
  if (cdnId) return `cdn:${cdnId}`;

  const uploads = imageValue.match(/^\/uploads\/([^?#]+)/);
  if (uploads) return `upload:${uploads[1]}`;



  return `raw:${imageValue}`;
}





function identityStem(imageValue) {
  const sticker = imageValue.match(/^\/api\/stickers\/([^/]+)\/file/);
  if (sticker) return `st${sticker[1].replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)}`;

  const cdnId = discordEmojiIdFromUrl(imageValue);
  if (cdnId) return `e${cdnId.slice(-6)}`;

  const uploads = imageValue.match(/^\/uploads\/([^?#]+)/);
  if (uploads) return uploads[1];

  if (imageValue.startsWith('data:image/')) return 'data';

  try {
    const parsed = new URL(imageValue);
    const last = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    return last || 'img';
  } catch {
    return 'img';
  }
}


function stripExtension(name) {
  return String(name).replace(/\.[^.]+$/, '');
}










export function toEmojiName(imageValue) {
  const identity = imageIdentity(imageValue);
  const hash = crypto.createHash('sha1').update(identity).digest('hex').slice(0, HASH_LEN);

  const stem = stripExtension(identityStem(imageValue))
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '');

  const budget = DISCORD_EMOJI_NAME_MAX - MS_EMOJI_PREFIX.length - HASH_LEN - 2;
  const name = `${MS_EMOJI_PREFIX}${stem.slice(0, Math.max(1, budget))}_${hash}`;

  return name.length >= 2 ? name.slice(0, DISCORD_EMOJI_NAME_MAX) : `${MS_EMOJI_PREFIX}_${hash}`;
}








export function emojiSlotLimit(guild) {
  const tier = Number(guild?.premiumTier ?? 0);
  if (tier >= 3) return 250;
  if (tier === 2) return 100;
  return 50;
}












async function resolveImageToBuffer(imageValue) {
  if (imageValue.startsWith('data:image/')) {

    const base64Data = imageValue.split(',')[1];
    if (!base64Data) throw new Error('Invalid data URI');


    const approxBytes = Math.floor((base64Data.length * 3) / 4);
    if (approxBytes > MAX_REMOTE_IMAGE_BYTES) throw new Error('Image too large');
    return Buffer.from(base64Data, 'base64');
  }

  if (imageValue.startsWith('/uploads/')) {





    const filename = imageValue.slice('/uploads/'.length).split('?')[0];
    if (!filename || filename !== path.basename(filename) || filename.includes('\0')) {
      throw new Error('Invalid upload path');
    }
    const filePath = path.resolve(UPLOADS_DIR, filename);
    const uploadsRoot = path.resolve(UPLOADS_DIR);
    if (filePath !== uploadsRoot && !filePath.startsWith(uploadsRoot + path.sep)) {
      throw new Error('Invalid upload path');
    }
    return fs.promises.readFile(filePath);
  }

  if (imageValue.startsWith('/api/stickers/')) {





    const match = imageValue.match(/^\/api\/stickers\/([^/]+)\/file$/);
    const stickerId = match ? match[1] : null;
    if (!stickerId) throw new Error('Invalid embedded sticker URL');
    const { db } = await import('../database/memoryDb.js');
    const row = db.prepare('SELECT storage, data FROM custom_stickers WHERE id = ?').get(stickerId);
    if (!row) throw new Error('Embedded sticker data not found');
    if (row.storage === 'chunked') {
      const chunks = db.prepare('SELECT chunk_data FROM media_chunks WHERE media_id = ? ORDER BY chunk_index').all(stickerId);
      if (!chunks.length) throw new Error('Embedded sticker data not found');
      return Buffer.concat(chunks.map(c => Buffer.from(c.chunk_data, 'base64')));
    }
    if (row.storage !== 'embedded' || !row.data) {
      throw new Error('Embedded sticker data not found');
    }
    return Buffer.from(row.data, 'base64');
  }








  let parsed;
  try {
    parsed = new URL(imageValue);
  } catch {
    throw new Error('Invalid image URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid image URL');
  }
  if (!REMOTE_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Image host not allowed');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_IMAGE_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(parsed.toString(), { signal: controller.signal, redirect: 'error' });
  } catch (err) {
    throw new Error(`Failed to fetch image: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`);

  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_REMOTE_IMAGE_BYTES) throw new Error('Image too large');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_REMOTE_IMAGE_BYTES) throw new Error('Image too large');
  return buffer;
}


function cacheKey(guildId, emojiName) {
  return `${guildId}|${emojiName}`;
}

function readCache(guild, emojiName) {
  const bucket = lookupCache.get(guild.id);
  const hit = bucket?.get(emojiName);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    bucket.delete(emojiName);
    return null;
  }
  return hit;
}

function writeCache(guildId, emojiName, emoji) {
  if (!lookupCache.has(guildId)) boundedInsert(lookupCache, guildId, new Map(), MAX_CACHED_GUILDS);
  boundedInsert(lookupCache.get(guildId), emojiName, { ...emoji, at: Date.now() }, MAX_EMOJIS_PER_GUILD);
}

function dropCache(guildId, emojiName) {
  const bucket = lookupCache.get(guildId);
  if (!bucket) return;
  if (emojiName) bucket.delete(emojiName);
  else bucket.clear();
}


function noteMiss(guildId, emojiName) {
  boundedInsert(missCache, cacheKey(guildId, emojiName), Date.now() + CACHE_TTL_MS, MAX_MISSES);
}


function isKnownMiss(guildId, emojiName) {
  const key = cacheKey(guildId, emojiName);
  const expiry = missCache.get(key);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    missCache.delete(key);
    return false;
  }
  return true;
}


export function invalidateEmojiCache(guildId) {
  dropCache(guildId, null);
  for (const key of [...missCache.keys()]) {
    if (key.startsWith(`${guildId}|`)) missCache.delete(key);
  }
}








async function loadLocalBytesForDiscordEmoji(guildId, discordEmojiId) {
  try {
    const { db } = await import('../database/memoryDb.js');
    const row = db.prepare(
      "SELECT id, storage, data FROM custom_stickers WHERE kind = 'emoji' AND discord_sticker_id = ? AND guild_id = ?"
    ).get(String(discordEmojiId), String(guildId));
    if (!row) return null;
    return await loadStickerBytes(row);
  } catch {
    return null;
  }
}


async function loadStickerBytes(row) {
  const { db } = await import('../database/memoryDb.js');
  if (row.storage === 'chunked') {
    const chunks = db.prepare('SELECT chunk_data FROM media_chunks WHERE media_id = ? ORDER BY chunk_index').all(row.id);
    if (!chunks.length) throw new Error('Embedded sticker data not found');
    return Buffer.concat(chunks.map(c => Buffer.from(c.chunk_data, 'base64')));
  }
  if (row.storage !== 'embedded' || !row.data) {
    throw new Error('Embedded sticker data not found');
  }
  return Buffer.from(row.data, 'base64');
}











// Emoji ids that must never be evicted: role icons in Discord, plus any
// emoji id or ms_ name still referenced by saved event/role config.
export function collectProtectedEmojiIds(guild, savedEmojiStrings = []) {
  const protectedIds = new Set();
  const protectedNames = new Set();
  const addStringRef = (value) => {
    const text = String(value || '');
    if (!text) return;
    const cdnId = discordEmojiIdFromUrl(text);
    if (cdnId) protectedIds.add(String(cdnId));
    if (text.startsWith(MS_EMOJI_PREFIX) && /^[A-Za-z0-9_]+$/.test(text)) protectedNames.add(text);
    if (text.startsWith('<') && text.includes(':')) {
      const m = text.match(/:(\d{5,})>/);
      if (m) protectedIds.add(m[1]);
    }
    try { protectedNames.add(toEmojiName(text)); } catch {}
  };
  for (const value of savedEmojiStrings || []) addStringRef(value);
  try {
    const roles = guild?.roles?.cache;
    const values = roles && typeof roles.values === 'function' ? [...roles.values()] : [];
    for (const role of values) {
      addStringRef(role?.icon?.id || role?.icon || '');
      if (role?.icon && typeof role.icon === 'object') {
        if (role.icon.id) protectedIds.add(String(role.icon.id));
        if (role.icon.name) protectedNames.add(String(role.icon.name));
      }
      addStringRef(role?.unicodeEmoji || '');
    }
  } catch {}
  return { protectedIds, protectedNames, addStringRef };
}

async function loadSavedEmojiStrings() {
  const out = [];
  try {
    const { db } = await import('../database/memoryDb.js');
    const queries = [
      'SELECT emoji FROM event_event_roles WHERE emoji IS NOT NULL AND emoji != \'\'',
      'SELECT emoji FROM event_guild_roles WHERE emoji IS NOT NULL AND emoji != \'\'',
      'SELECT roles_json FROM event_templates WHERE roles_json IS NOT NULL AND roles_json != \'\'',
    ];
    for (const sql of queries) {
      try {
        for (const row of db.prepare(sql).all()) {
          if (row.emoji) out.push(String(row.emoji));
          if (row.roles_json) {
            try {
              const parsed = JSON.parse(row.roles_json);
              for (const r of Array.isArray(parsed) ? parsed : []) if (r?.emoji) out.push(String(r.emoji));
            } catch {}
          }
        }
      } catch {}
    }
  } catch {}
  return out;
}

export function selectEvictableEmojis(emojis, { protectedIds = new Set(), protectedNames = new Set() } = {}) {
  return [...emojis.values()]
    .filter(e => typeof e.name === 'string' && e.name.startsWith(MS_EMOJI_PREFIX))
    .filter(e => !protectedIds.has(String(e.id)) && !protectedNames.has(String(e.name)))
    .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));
}

export async function makeRoom(guild, emojis) {
  const limit = emojiSlotLimit(guild);
  const { protectedIds, protectedNames } = collectProtectedEmojiIds(guild, await loadSavedEmojiStrings());

  const botEmojis = selectEvictableEmojis(emojis, { protectedIds, protectedNames });

  while (emojis.size >= limit) {
    if (botEmojis.length === 0) {
      console.warn(`[EmojiManager] Server ${guild.id} is at its ${limit}-emoji cap with no evictable (unreferenced) bot emojis left.`);
      return false;
    }
    const oldest = botEmojis.shift();
    console.log(`[EmojiManager] Slot limit reached (${emojis.size}/${limit}) — evicting oldest unreferenced bot emoji: "${oldest.name}" (${oldest.id})`);
    try {
      await oldest.delete('EmojiManager: rotating bot-managed emoji slot');
    } catch (err) {
      console.warn(`[EmojiManager] Could not evict "${oldest.name}" (${oldest.id}): ${err.message}`);
      continue;
    }
    // Only drop local state after Discord accepted the delete.
    dropCache(guild.id, oldest.name);
    emojis.delete(oldest.id);
  }
  return true;
}


function isSlotLimitError(err) {
  const code = err?.code;
  if (code === 30008) return true;
  const raw = String(err?.rawError?.errors ?? '') + String(err?.message ?? '');
  return /maximum number of emoji|too many emoji|emoji.*(limit|cap)/i.test(raw);
}












export async function ensureGuildEmoji(guild, imageValue) {
  if (!guild || !imageValue) return null;

  const precomputedName = toEmojiName(imageValue);
  if (isKnownMiss(guild.id, precomputedName)) return null;

  try {

    let localBytes = null;

    let preFetched = null;
    const cdnId = discordEmojiIdFromUrl(imageValue);
    if (cdnId) {
      const cached = guild.emojis.cache.get(cdnId);
      if (cached) {
        console.log(`[EmojiManager] Reusing existing Discord emoji "${cached.name}" (${cached.id})`);
        return { id: cached.id, name: cached.name };
      }
      preFetched = await guild.emojis.fetch();
      const existingCdn = preFetched.get(cdnId);
      if (existingCdn) {
        console.log(`[EmojiManager] Reusing existing Discord emoji "${existingCdn.name}" (${existingCdn.id})`);
        return { id: existingCdn.id, name: existingCdn.name };
      }



      localBytes = await loadLocalBytesForDiscordEmoji(guild.id, cdnId);
      if (localBytes) {
        console.log(`[EmojiManager] CDN emoji ${cdnId} is gone from the guild — re-uploading from our local copy.`);
      }
    }

    const emojiName = precomputedName;
    const key = cacheKey(guild.id, emojiName);


    const hot = readCache(guild, emojiName);
    if (hot) return { id: hot.id, name: hot.name };


    const pending = inFlight.get(key);
    if (pending) return pending;

    const task = (async () => {
      const existingEmojis = preFetched || await guild.emojis.fetch();


      const existing = existingEmojis.find(e => e.name === emojiName);
      if (existing) {
        console.log(`[EmojiManager] Reusing existing emoji "${existing.name}" (${existing.id}) in guild ${guild.id}`);
        writeCache(guild.id, emojiName, { id: existing.id, name: existing.name });
        return { id: existing.id, name: existing.name };
      }


      if (!(await makeRoom(guild, existingEmojis))) return null;


      const imageBuffer = localBytes || await resolveImageToBuffer(imageValue);

      let created;
      try {
        created = await guild.emojis.create({
          attachment: imageBuffer,
          name: emojiName,
          reason: 'EmojiManager: bot-managed emoji for event role',
        });
      } catch (err) {


        if (!isSlotLimitError(err)) throw err;
        console.warn(`[EmojiManager] Slot limit hit during create for "${emojiName}" — evicting and retrying once.`);
        const fresh = await guild.emojis.fetch();
        if (!(await makeRoom(guild, fresh))) throw err;
        created = await guild.emojis.create({
          attachment: imageBuffer,
          name: emojiName,
          reason: 'EmojiManager: bot-managed emoji for event role',
        });
      }

      console.log(`[EmojiManager] Uploaded new emoji "${created.name}" (${created.id}) to guild ${guild.id}`);
      writeCache(guild.id, emojiName, { id: created.id, name: created.name });
      return { id: created.id, name: created.name };
    })();

    inFlight.set(key, task);
    try {
      return await task;
    } finally {
      inFlight.delete(key);
    }
  } catch (err) {



    noteMiss(guild.id, precomputedName);
    console.warn(`[EmojiManager] Failed to ensure emoji for "${imageValue}":`, err.message);
    return null;
  }
}