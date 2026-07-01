/**
 * Personality Engine — per-user communication style, relationship tier, and tone.
 * Structured profile built passively from conversation and injected into the system prompt.
 */

const DEFAULT_PERSONALITY = {
  communication: {
    tone: null,
    depth: null,
    topics: []
  },
  relationship: {
    tier: 'new',
    nickname: null,
    message_count: 0,
    last_seen_ms: 0,
    familiarity: 0.0,
    communication_confidence: 0.5,
    humor_match: 0.5,
    correction_style: 'polite'
  },
  knowledge: [],
  avoidances: []
};

export function initializePersonalitySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_personality (
      user_id TEXT PRIMARY KEY,
      personality_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

export function getUserPersonality(db, userId) {
  const stmt = db.prepare('SELECT personality_data FROM user_personality WHERE user_id = ?');
  const row = stmt.get(userId);
  if (!row) return JSON.parse(JSON.stringify(DEFAULT_PERSONALITY));
  try {
    const p = JSON.parse(row.personality_data);
    return {
      communication: {
        tone: ['casual','formal','playful','blunt'].includes(p.communication?.tone) ? p.communication.tone : null,
        depth: ['short','medium','detailed'].includes(p.communication?.depth) ? p.communication.depth : null,
        topics: Array.isArray(p.communication?.topics) ? p.communication.topics : []
      },
      relationship: {
        tier: ['new','acquaintance','regular','friend','close'].includes(p.relationship?.tier) ? p.relationship.tier : 'new',
        nickname: typeof p.relationship?.nickname === 'string' ? p.relationship.nickname : null,
        message_count: typeof p.relationship?.message_count === 'number' ? p.relationship.message_count : 0,
        last_seen_ms: typeof p.relationship?.last_seen_ms === 'number' ? p.relationship.last_seen_ms : 0,
        familiarity: typeof p.relationship?.familiarity === 'number' ? Math.max(0, Math.min(1, p.relationship.familiarity)) : 0.0,
        communication_confidence: typeof p.relationship?.communication_confidence === 'number' ? Math.max(0, Math.min(1, p.relationship.communication_confidence)) : 0.5,
        humor_match: typeof p.relationship?.humor_match === 'number' ? Math.max(0, Math.min(1, p.relationship.humor_match)) : 0.5,
        correction_style: ['polite','direct','sarcastic'].includes(p.relationship?.correction_style) ? p.relationship.correction_style : 'polite'
      },
      knowledge: Array.isArray(p.knowledge) ? p.knowledge.slice(0, 5) : [],
      avoidances: Array.isArray(p.avoidances) ? p.avoidances.slice(0, 2) : []
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_PERSONALITY));
  }
}

export function saveUserPersonality(db, userId, data) {
  db.transaction(() => {
    const stmt = db.prepare('SELECT COUNT(*) as count FROM user_personality WHERE user_id = ?');
    const row = stmt.get(userId);
    const exists = row && row.count > 0;
    const now = Date.now();
    if (exists) {
      db.prepare('UPDATE user_personality SET personality_data = ?, updated_at = ? WHERE user_id = ?')
        .run(JSON.stringify(data), now, userId);
    } else {
      db.prepare('INSERT INTO user_personality (user_id, personality_data, updated_at) VALUES (?, ?, ?)')
        .run(userId, JSON.stringify(data), now);
    }
  })();
}

export function getPersonalityTier(messageCount) {
  const n = messageCount || 0;
  if (n >= 150) return 'close';
  if (n >= 50) return 'friend';
  if (n >= 20) return 'regular';
  if (n >= 5) return 'acquaintance';
  return 'new';
}

export function incrementPersonalityMessageCount(db, userId) {
  const p = getUserPersonality(db, userId);
  p.relationship.message_count = (p.relationship.message_count || 0) + 1;
  p.relationship.last_seen_ms = Date.now();
  p.relationship.tier = getPersonalityTier(p.relationship.message_count);
  saveUserPersonality(db, userId, p);
}

export function applyPersonalityPatch(db, userId, patch) {
  if (!patch || typeof patch !== 'object') return;
  const p = getUserPersonality(db, userId);
  let changed = false;

  if (patch.tone && ['casual','formal','playful','blunt'].includes(patch.tone)) {
    p.communication.tone = patch.tone; changed = true;
  }
  if (patch.depth && ['short','medium','detailed'].includes(patch.depth)) {
    p.communication.depth = patch.depth; changed = true;
  }
  if (patch.nickname && typeof patch.nickname === 'string' && patch.nickname.trim()) {
    p.relationship.nickname = patch.nickname.trim().slice(0, 32); changed = true;
  }
  if (patch.relationship && typeof patch.relationship === 'object') {
    const rel = patch.relationship;
    if (typeof rel.familiarity === 'number') {
      p.relationship.familiarity = Math.max(0, Math.min(1, rel.familiarity)); changed = true;
    }
    if (typeof rel.communication_confidence === 'number') {
      p.relationship.communication_confidence = Math.max(0, Math.min(1, rel.communication_confidence)); changed = true;
    }
    if (typeof rel.humor_match === 'number') {
      p.relationship.humor_match = Math.max(0, Math.min(1, rel.humor_match)); changed = true;
    }
    if (rel.correction_style && ['polite','direct','sarcastic'].includes(rel.correction_style)) {
      p.relationship.correction_style = rel.correction_style; changed = true;
    }
  }
  if (Array.isArray(patch.topics_add)) {
    for (const t of patch.topics_add) {
      const clean = t.trim().toLowerCase().slice(0, 30);
      if (clean && !p.communication.topics.includes(clean) && p.communication.topics.length < 5) {
        p.communication.topics.push(clean); changed = true;
      }
    }
  }
  if (Array.isArray(patch.knowledge_add)) {
    for (const k of patch.knowledge_add) {
      const clean = k.trim().slice(0, 60);
      if (clean && !p.knowledge.some(x => x.toLowerCase() === clean.toLowerCase()) && p.knowledge.length < 5) {
        p.knowledge.push(clean); changed = true;
      }
    }
  }
  if (Array.isArray(patch.avoidances_add)) {
    for (const a of patch.avoidances_add) {
      const clean = a.trim().slice(0, 60);
      if (clean && !p.avoidances.some(x => x.toLowerCase() === clean.toLowerCase()) && p.avoidances.length < 2) {
        p.avoidances.push(clean); changed = true;
      }
    }
  }
  if (changed) saveUserPersonality(db, userId, p);
}

export function formatPersonalityForPrompt(db, userId, ignSeed = null) {
  const p = getUserPersonality(db, userId);
  const tier = p.relationship.tier;
  if (tier === 'new') return '';

  const lines = [];
  const toneDesc = [];
  if (p.communication.tone) toneDesc.push(`tone=${p.communication.tone}`);
  if (p.communication.depth) toneDesc.push(`depth=${p.communication.depth}`);

  const effectiveNickname = p.relationship.nickname || ignSeed || null;
  if (effectiveNickname) toneDesc.push(`nickname="${effectiveNickname}"`);
  if (p.communication.topics.length > 0) {
    toneDesc.push(`interests=${p.communication.topics.slice(0, 3).join(',')}`);
  }
  if (toneDesc.length > 0) lines.push(`Personality: ${toneDesc.join(' | ')}`);

  if (tier === 'regular' || tier === 'friend' || tier === 'close') {
    const labels = { regular: 'regular', friend: 'friend', close: 'close friend' };
    const relInfo = [];
    relInfo.push(`familiarity=${(p.relationship.familiarity || 0).toFixed(1)}`);
    relInfo.push(`humor_match=${(p.relationship.humor_match || 0.5).toFixed(1)}`);
    relInfo.push(`correction_style="${p.relationship.correction_style || 'polite'}"`);
    lines.push(`Relationship: ${labels[tier]} (${p.relationship.message_count} conversations | ${relInfo.join(' | ')}) — adjust your directness, familiarity, and humor matching accordingly.`);
  }

  if (tier !== 'acquaintance' && p.knowledge.length > 0) {
    lines.push(`Know about them: ${p.knowledge.slice(0, 2).join(', ')}`);
  }
  if ((tier === 'friend' || tier === 'close') && p.avoidances.length > 0) {
    lines.push(`Avoid with this user: ${p.avoidances.join(', ')}`);
  }
  if (tier === 'close') {
    lines.push(`You know this person well — be genuine and familiar.`);
  }

  return lines.join('\n');
}
