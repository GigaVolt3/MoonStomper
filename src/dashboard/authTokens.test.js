import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { signAuthToken, verifyAuthToken } from './authTokens.js';

const ENV_SECRET = 'authtokens-suite-secret-0123456789abcdef';
const OWNER_ID = 'owner-1';

const saved = {};

beforeEach(() => {
  saved.JWT_SECRET = process.env.JWT_SECRET;
  saved.BOT_OWNER_ID = process.env.BOT_OWNER_ID;
  process.env.JWT_SECRET = ENV_SECRET;
  process.env.BOT_OWNER_ID = OWNER_ID;
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('signAuthToken / verifyAuthToken', () => {
  it('round-trips every claim and preserves the requested lifetime', () => {
    const payload = {
      userId: OWNER_ID,
      username: 'Owner',
      avatar: 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: 'owner',
      managedGuilds: ['g1'],
      sharedGuilds: ['g2']
    };
    const decoded = verifyAuthToken(signAuthToken(payload, { expiresIn: '7d' }));
    expect(decoded).toMatchObject(payload);
    expect(decoded.exp - decoded.iat).toBe(7 * 24 * 60 * 60);
  });

  it('passes each sign site lifetime through (4h demo, 10m test user)', () => {
    for (const [lifetime, seconds] of [['4h', 4 * 60 * 60], ['10m', 600]]) {
      const token = signAuthToken({ userId: 'u1', role: 'user' }, { expiresIn: lifetime });
      const decoded = verifyAuthToken(token);
      expect(decoded.exp - decoded.iat).toBe(seconds);
    }
  });

  it('binds the owner claim to BOT_OWNER_ID and rejects anyone else claiming it', () => {
    const forged = jwt.sign(
      { userId: 'not-the-owner', username: 'Impostor', role: 'owner', managedGuilds: [], sharedGuilds: [] },
      ENV_SECRET,
      { algorithm: 'HS256' }
    );
    let thrown = null;
    try { verifyAuthToken(forged); } catch (err) { thrown = err; }
    expect(thrown).not.toBeNull();
    expect(thrown.message).toBe('Owner role is not valid for this user');
    expect(thrown.code).toBe('INVALID_OWNER_CLAIM');
  });

  it('still accepts the real bot owner and honors an ownerId override', () => {
    const token = jwt.sign({ userId: 'owner-9', role: 'owner' }, ENV_SECRET, { algorithm: 'HS256' });
    expect(verifyAuthToken(token, { ownerId: 'owner-9' }).userId).toBe('owner-9');
    expect(() => verifyAuthToken(token)).toThrow('Owner role is not valid for this user');
  });

  it('verifies with an injected secret even when the env secret differs', () => {
    const injected = 'injected-middleware-secret-0123456789abcdef';
    const token = jwt.sign({ userId: 'u2', role: 'server_admin' }, injected, { algorithm: 'HS256' });
    expect(verifyAuthToken(token, { secret: injected }).role).toBe('server_admin');
    expect(() => verifyAuthToken(token)).toThrow();
  });

  it('rejects a token signed with a different algorithm despite the right secret', () => {
    const hs384 = jwt.sign({ userId: 'u1', role: 'user' }, ENV_SECRET, { algorithm: 'HS384' });
    expect(() => verifyAuthToken(hs384)).toThrow();
  });

  it('rejects a token signed with a different secret', () => {
    const token = jwt.sign({ userId: 'u1', role: 'user' }, 'a-totally-different-secret-0123456789', { algorithm: 'HS256' });
    expect(() => verifyAuthToken(token)).toThrow();
  });

  it('fails closed when no secret is configured anywhere', () => {
    delete process.env.JWT_SECRET;
    expect(() => signAuthToken({ userId: 'u1' }, { expiresIn: '1h' })).toThrow('JWT_SECRET must be set');
    expect(() => verifyAuthToken('any-token')).toThrow('JWT_SECRET must be set');
  });

  it('leaves non-owner tokens untouched even with no BOT_OWNER_ID configured', () => {
    delete process.env.BOT_OWNER_ID;
    const token = jwt.sign({ userId: 'u3', role: 'user' }, ENV_SECRET, { algorithm: 'HS256' });
    expect(verifyAuthToken(token).userId).toBe('u3');
  });
});
