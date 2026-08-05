/**
 * emojiManager.js
 *
 * Manages bot-uploaded Discord server emojis for use in select menu components.
 * Discord select menu options only accept Unicode emoji strings or custom Discord
 * emoji { id, name } objects — not image URLs. This utility converts image-based
 * role emojis (uploaded stickers, external URLs, data URIs) into real server emojis.
 *
 * Strategy:
 *  - All bot-managed emojis are prefixed with MS_EMOJI_PREFIX (e.g. "ms_")
 *  - Before uploading, checks if an emoji with that slug already exists (reuse it)
 *  - If the server is at the 50-emoji cap, the oldest ms_-prefixed emoji is deleted
 *  - Returns a Discord emoji { id, name } object for use in components
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Prefix used for all bot-managed emojis so we only evict our own. */
const MS_EMOJI_PREFIX = 'ms_';

/** Discord's free-tier emoji slot limit per server. */
const EMOJI_SLOT_LIMIT = 50;

/** Absolute path to the dashboard's uploads directory. */
const UPLOADS_DIR = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');

/**
 * Determines whether a role.emoji value is an image URL/path (not a Unicode emoji).
 * @param {string} emoji
 * @returns {boolean}
 */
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

/**
 * Derives a safe Discord emoji name (2–32 chars, alphanumeric + underscores) from
 * a slug string, prefixed with MS_EMOJI_PREFIX.
 * @param {string} slug  e.g. a filename or short identifier
 * @returns {string}
 */
function toEmojiName(slug) {
  // Strip extension, keep alphanumeric + underscores, clamp to 28 chars to leave room for prefix
  const safe = slug
    .replace(/\.[^.]+$/, '')          // remove file extension
    .replace(/[^a-zA-Z0-9_]/g, '_')   // replace non-alphanumeric with underscore
    .replace(/^_+|_+$/g, '')          // trim leading/trailing underscores
    .slice(0, 28);
  const name = `${MS_EMOJI_PREFIX}${safe || 'emoji'}`;
  // Discord emoji names must be at least 2 chars
  return name.length >= 2 ? name : `${name}_x`;
}

/**
 * Resolves an image emoji value to a Buffer ready for upload.
 * Handles:
 *   - /uploads/<filename>  → reads from local disk
 *   - http(s)://...        → fetches via HTTP
 *   - data:image/...;base64,...  → decodes base64
 *
 * @param {string} imageValue
 * @returns {Promise<Buffer>}
 */
async function resolveImageToBuffer(imageValue) {
  if (imageValue.startsWith('data:image/')) {
    // data URI — decode base64 payload
    const base64Data = imageValue.split(',')[1];
    if (!base64Data) throw new Error('Invalid data URI');
    return Buffer.from(base64Data, 'base64');
  }

  if (imageValue.startsWith('/uploads/')) {
    // Local file on disk
    const filename = imageValue.slice('/uploads/'.length);
    const filePath = path.join(UPLOADS_DIR, filename);
    return fs.promises.readFile(filePath);
  }

  if (imageValue.startsWith('/api/stickers/')) {
    // Embedded sticker — the bytes live in the custom_stickers row, which the
    // bot reads from its own local replica (never a network call). If the row
    // isn't embedded or is missing, throw so the caller gracefully omits the
    // emoji rather than failing the whole message.
    const match = imageValue.match(/^\/api\/stickers\/([^/]+)\/file$/);
    const stickerId = match ? match[1] : null;
    if (!stickerId) throw new Error('Invalid embedded sticker URL');
    const { db } = await import('../database/memoryDb.js');
    const row = db.prepare('SELECT storage, data FROM custom_stickers WHERE id = ?').get(stickerId);
    if (!row || row.storage !== 'embedded' || !row.data) {
      throw new Error('Embedded sticker data not found');
    }
    return Buffer.from(row.data, 'base64');
  }

  // Remote URL — use native fetch (Node 18+)
  const response = await fetch(imageValue);
  if (!response.ok) throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Ensures that a given image URL/path exists as a bot-managed Discord server emoji.
 * Returns a Discord emoji-compatible object { id, name } for use in component options.
 *
 * If the emoji already exists on the server (by name), it is reused.
 * If the server is at the EMOJI_SLOT_LIMIT, the oldest ms_-prefixed emoji is evicted.
 * If anything fails (permission denied, image too large, etc.), returns null so the
 * caller can gracefully omit the emoji.
 *
 * @param {import('discord.js').Guild} guild   The Discord guild to manage emojis on
 * @param {string} imageValue                  The image URL, /uploads/ path, or data URI
 * @param {string} [slugHint]                  Optional hint for the emoji name slug (e.g. filename)
 * @returns {Promise<{id: string, name: string}|null>}
 */
export async function ensureGuildEmoji(guild, imageValue, slugHint) {
  if (!guild || !imageValue) return null;

  try {
    // Derive a deterministic emoji name from the slug hint or the imageValue itself
    const slug = slugHint || path.basename(imageValue.split('?')[0]);
    const emojiName = toEmojiName(slug);

    // Fetch the guild's current emojis
    const existingEmojis = await guild.emojis.fetch();

    // Check if we already uploaded this emoji
    const existing = existingEmojis.find(e => e.name === emojiName);
    if (existing) {
      return { id: existing.id, name: existing.name };
    }

    // Check slot capacity — count only bot-managed emojis so we know what to evict
    const botEmojis = existingEmojis.filter(e => e.name.startsWith(MS_EMOJI_PREFIX));
    const totalEmojis = existingEmojis.size;

    if (totalEmojis >= EMOJI_SLOT_LIMIT) {
      if (botEmojis.size === 0) {
        // No bot emojis to evict — can't make room, give up gracefully
        console.warn(`[EmojiManager] Server ${guild.id} emoji slots are full and no bot-managed emojis to evict.`);
        return null;
      }
      // Evict the oldest bot-managed emoji (sorted by createdTimestamp ascending)
      const oldest = botEmojis.sort((a, b) => a.createdTimestamp - b.createdTimestamp).first();
      console.log(`[EmojiManager] Slot limit reached — evicting oldest bot emoji: "${oldest.name}" (${oldest.id})`);
      await oldest.delete('EmojiManager: rotating bot-managed emoji slot');
    }

    // Resolve the image to a buffer
    const imageBuffer = await resolveImageToBuffer(imageValue);

    // Upload to Discord
    const created = await guild.emojis.create({
      attachment: imageBuffer,
      name: emojiName,
      reason: 'EmojiManager: bot-managed emoji for event role',
    });

    console.log(`[EmojiManager] Uploaded new emoji "${created.name}" (${created.id}) to guild ${guild.id}`);
    return { id: created.id, name: created.name };

  } catch (err) {
    console.warn(`[EmojiManager] Failed to ensure emoji for "${imageValue}":`, err.message);
    return null;
  }
}
