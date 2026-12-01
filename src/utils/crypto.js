import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function getKey() {
  let secret = process.env.ENCRYPTION_SECRET;
  if (!secret) {
    return null;
  }

  secret = secret.trim().replace(/^["']|["']$/, '');
  if (secret.length < 64) {
    return null;
  }
  return Buffer.from(secret.slice(0, 64), 'hex');
}




export function isEncryptionConfigured() {
  return getKey() !== null;
}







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






export function decryptApiKey(encrypted) {
  if (!encrypted) return null;


  if (encrypted.startsWith('PLAIN:')) {
    return encrypted.slice(6);
  }


  const parts = encrypted.split(':');
  if (parts.length !== 3) {
    return encrypted;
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
