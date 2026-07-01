/**
 * crypto.js — AES-256-GCM symmetric encryption helpers for sensitive data at rest.
 *
 * Reads the encryption key from process.env.ENCRYPTION_SECRET (64-char hex = 32 bytes).
 * If the secret is missing, functions log a warning and fall back to plaintext so the
 * bot remains operational, but a warning is emitted on every encrypt/decrypt call.
 *
 * Storage format (colon-delimited, all hex):
 *   <iv_hex>:<authTag_hex>:<ciphertext_hex>
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;   // 96-bit IV recommended for GCM
const TAG_LENGTH = 16;  // 128-bit auth tag

function getKey() {
  let secret = process.env.ENCRYPTION_SECRET;
  if (!secret) {
    return null;
  }
  // Remove whitespace and quotes
  secret = secret.trim().replace(/^["']|["']$/, '');
  if (secret.length < 64) {
    return null;
  }
  return Buffer.from(secret.slice(0, 64), 'hex');
}

/**
 * Checks if the encryption secret is fully and correctly configured.
 */
export function isEncryptionConfigured() {
  return getKey() !== null;
}


/**
 * Encrypts a plaintext string using AES-256-GCM.
 * Returns a "<iv>:<authTag>:<ciphertext>" string (all hex).
 * Falls back to plaintext prefixed with "PLAIN:" if no key is configured.
 */
export function encryptApiKey(plaintext) {
  const key = getKey();
  if (!key) {
    throw new Error('[Crypto] ENCRYPTION_SECRET is not configured or invalid (must be a 64-character hex string in .env). Plaintext fallback is disabled.');
  }

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted string produced by encryptApiKey().
 * Transparently handles legacy plaintext values (prefixed with "PLAIN:" or without colons).
 * Returns the original plaintext on success, or null on failure.
 */
export function decryptApiKey(encrypted) {
  if (!encrypted) return null;

  // Legacy plaintext fallback
  if (encrypted.startsWith('PLAIN:')) {
    return encrypted.slice(6);
  }

  // If the value doesn't contain 2 colons it was stored in plaintext before encryption was added
  const parts = encrypted.split(':');
  if (parts.length !== 3) {
    return encrypted; // assume raw plaintext from pre-encryption era
  }

  const key = getKey();
  if (!key) {
    throw new Error('[Crypto] ENCRYPTION_SECRET is not configured or invalid. Decryption failed.');
  }

  try {
    const [ivHex, authTagHex, ciphertextHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const ciphertext = Buffer.from(ciphertextHex, 'hex');

    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (err) {
    console.error('[Crypto] Failed to decrypt API key:', err.message);
    return null;
  }
}

/**
 * Encrypts a binary buffer using AES-256-GCM.
 * Prepends the 12-byte IV and 16-byte Auth Tag to the ciphertext.
 */
export function encryptBuffer(buffer) {
  let secret = process.env.SYNC_ENCRYPTION_KEY;
  if (!secret) {
    throw new Error('[Crypto] SYNC_ENCRYPTION_KEY must be configured as a 64-character hex string in .env.');
  }
  secret = secret.trim().replace(/^["']|["']$/, '');
  if (secret.length < 64) {
    throw new Error('[Crypto] SYNC_ENCRYPTION_KEY must be configured as a 64-character hex string in .env.');
  }
  const key = Buffer.from(secret.slice(0, 64), 'hex');
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]);
}

/**
 * Decrypts a binary buffer encrypted by encryptBuffer().
 * Extracts the IV and Auth Tag from the prefix and decrypts the ciphertext.
 */
export function decryptBuffer(buffer) {
  let secret = process.env.SYNC_ENCRYPTION_KEY;
  if (!secret) {
    throw new Error('[Crypto] SYNC_ENCRYPTION_KEY must be configured as a 64-character hex string in .env.');
  }
  secret = secret.trim().replace(/^["']|["']$/, '');
  if (secret.length < 64) {
    throw new Error('[Crypto] SYNC_ENCRYPTION_KEY must be configured as a 64-character hex string in .env.');
  }
  const key = Buffer.from(secret.slice(0, 64), 'hex');
  if (buffer.length < IV_LENGTH + TAG_LENGTH) {
    throw new Error('[Crypto] Invalid encrypted buffer payload (too short).');
  }
  const iv = buffer.subarray(0, IV_LENGTH);
  const authTag = buffer.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ciphertext = buffer.subarray(IV_LENGTH + TAG_LENGTH);
  
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
