// The single place dashboard session tokens are signed and verified.
//
// HS256 is pinned at both ends: jsonwebtoken defaults to HS256 for string
// secrets, but an explicit pin blocks algorithm-confusion and "none" token
// attacks if the secret's shape ever changes. Owner-claim binding: a token
// claiming the owner role must belong to the configured bot owner, so a
// forged or stale owner claim fails verification at every call site, not
// only where an individual route remembers to double-check.
//
// Call sites that hold a captured secret/owner id (server.js's boot-gated
// consts, the auth middleware's injected deps) pass them as options so
// behavior never depends on environment drift mid-process; standalone
// callers may omit them and the module reads JWT_SECRET/BOT_OWNER_ID from
// the environment. The binding is lazy: tokens without an owner claim never
// touch BOT_OWNER_ID.
//
// authTokens.static.test.js fails CI if a raw jwt.verify/jwt.sign shows up
// anywhere else in src, or if the HS256 pin is dropped from this file.

import jwt from 'jsonwebtoken';
import { getBotOwnerId } from '../utils/constants.js';

function requireJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }
  return secret;
}

export function signAuthToken(payload, { expiresIn, secret } = {}) {
  return jwt.sign(payload, secret ?? requireJwtSecret(), { expiresIn, algorithm: 'HS256' });
}

export function verifyAuthToken(token, { secret, ownerId } = {}) {
  const decoded = jwt.verify(token, secret ?? requireJwtSecret(), { algorithms: ['HS256'] });
  if (decoded?.role === 'owner' && String(decoded.userId) !== String(ownerId ?? getBotOwnerId())) {
    const err = new Error('Owner role is not valid for this user');
    err.code = 'INVALID_OWNER_CLAIM';
    throw err;
  }
  return decoded;
}
