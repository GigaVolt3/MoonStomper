import { addContributedKey, deleteKey, updateKeyStatus, db as memoryDb, getActiveKeys } from '../database/memoryDb.js';

export async function validateAndSaveKey(userId, username, apiKey) {
  if (!apiKey || !apiKey.trim().startsWith('gsk_')) {
    return { success: false, error: 'Invalid format. Groq API Keys should start with `gsk_`.' };
  }

  const cleanKey = apiKey.trim();

  if (cleanKey === process.env.GROQ_API_KEY) {
    return { success: false, error: 'This API key is already configured globally by the system.' };
  }

  const existingUserKey = memoryDb.prepare('SELECT key_id FROM contributed_keys WHERE owner_id = ?').get(userId);
  if (existingUserKey) {
    return { success: false, error: 'You have already contributed a Groq API Key. Only one key per account is allowed.' };
  }

  const activeKeys = getActiveKeys('groq');
  if (activeKeys.some(k => k.api_key === cleanKey)) {
    return { success: false, error: 'This API key has already been contributed.' };
  }

  // Validate key against Groq API
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${cleanKey}` },
      signal: controller.signal
    });
  } catch (err) {
    return { success: false, error: 'Connection failed when validating API Key against Groq.' };
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    return { success: false, error: 'Invalid API Key. The Groq API rejected the key. Please check it and try again.' };
  }

  // Add to database
  const keyId = addContributedKey(userId, username, cleanKey);
  return { success: true, keyId };
}

export function toggleKey(keyId, userId, isAdmin = false) {
  const keyRow = memoryDb.prepare('SELECT owner_id, status FROM contributed_keys WHERE key_id = ?').get(keyId);
  if (!keyRow) return { success: false, error: 'Key not found.' };
  if (keyRow.owner_id !== userId && !isAdmin) return { success: false, error: 'You do not own this key.' };

  const newStatus = keyRow.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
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
