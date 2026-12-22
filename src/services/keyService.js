import { addContributedKey, deleteKey, updateKeyStatus, db as memoryDb } from '../database/memoryDb.js';
import { GROQ_BASE_URL, fetchWithTimeout } from '../utils/modelRouter.js';
import { decryptApiKey } from '../utils/crypto.js';

export async function validateAndSaveKey(userId, username, apiKey) {
  if (!apiKey || !apiKey.trim().startsWith('gsk_')) {
    return { success: false, error: 'Invalid format. Groq API Keys should start with `gsk_`.' };
  }

  const cleanKey = apiKey.trim();

  if (cleanKey === process.env.GROQ_API_KEY) {
    return { success: false, error: 'This API key is already configured globally by the system.' };
  }


  // Any existing row counts, including paused/disabled ones: re-adding the
  // same key would create a duplicate instead of reactivating the old row.
  // Keys are stored encrypted, each differently, so they have to be decrypted
  // to be compared.
  const known = memoryDb.prepare("SELECT api_key FROM contributed_keys WHERE provider = 'groq'").all().some((row) => {
    try { return decryptApiKey(row.api_key) === cleanKey; } catch { return false; }
  });
  if (known) {
    return { success: false, error: 'This API key has already been contributed.' };
  }


  let response;
  try {
    response = await fetchWithTimeout(`${GROQ_BASE_URL}/models`, {
      headers: { 'Authorization': `Bearer ${cleanKey}` }
    }, 15000);
  } catch (err) {
    return { success: false, error: 'Connection failed when validating API Key against Groq.' };
  }

  if (!response.ok) {
    return { success: false, error: 'Invalid API Key. The Groq API rejected the key. Please check it and try again.' };
  }


  const keyId = addContributedKey(userId, username, cleanKey);
  return { success: true, keyId };
}

export function toggleKey(keyId, userId, isAdmin = false) {
  const keyRow = memoryDb.prepare('SELECT owner_id, status FROM contributed_keys WHERE key_id = ?').get(keyId);
  if (!keyRow) return { success: false, error: 'Key not found.' };
  if (keyRow.owner_id !== userId && !isAdmin) return { success: false, error: 'You do not own this key.' };

  const newStatus = keyRow.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
  updateKeyStatus(keyId, keyRow.owner_id, newStatus);
  return { success: true, newStatus };
}

export function removeKey(keyId, userId, isAdmin = false) {
  const keyRow = memoryDb.prepare('SELECT owner_id FROM contributed_keys WHERE key_id = ?').get(keyId);
  if (!keyRow) return { success: false, error: 'Key not found.' };
  if (keyRow.owner_id !== userId && !isAdmin) return { success: false, error: 'You do not own this key.' };

  deleteKey(keyId, keyRow.owner_id);
  return { success: true };
}
