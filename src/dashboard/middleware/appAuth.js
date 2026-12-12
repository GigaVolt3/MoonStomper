import { verifyAuthToken } from '../authTokens.js';
import { ensureAccountForSession } from '../../services/appAccounts.js';

export function tokenFromRequest(req) {
  const header = req.headers?.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  return req.cookies?.jwt_token || null;
}

export function createAppAuthMiddleware({ JWT_SECRET, OWNER_ID } = {}) {
  async function requireAppAccount(req, res, next) {
    const token = tokenFromRequest(req);
    if (!token) return res.status(401).json({ error: 'Sign in required.', code: 'NO_SESSION' });

    let decoded;
    try {
      decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Sign in again.', code: 'INVALID_SESSION' });
    }
    if (decoded?.isTestUser) {
      return res.status(403).json({
        error: 'Sign in with Discord or your account to use Messages.',
        code: 'NO_APP_ACCOUNT'
      });
    }

    const user = await ensureAccountForSession(decoded);
    if (!user) {
      return res.status(401).json({ error: 'Account not found.', code: 'NO_APP_ACCOUNT' });
    }
    req.appUser = user;
    req.user = decoded;
    next();
  }

  return { requireAppAccount };
}