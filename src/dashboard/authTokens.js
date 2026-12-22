import { randomUUID } from 'node:crypto';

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
  // The id lets one session be signed out without touching the others.
  return jwt.sign(payload.jti ? payload : { ...payload, jti: randomUUID() }, secret ?? requireJwtSecret(), { expiresIn, algorithm: 'HS256' });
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
