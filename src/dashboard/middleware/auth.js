import jwt from 'jsonwebtoken';

export function createAuthMiddleware(deps) {
  const { JWT_SECRET, memoryDb, discordAuthCache, getClientInstance } = deps;

  // In standalone Turso mode the web process holds no local replica, so wiki
  // role checks must read from the cloud over HTTP via the mode-aware helper.
  const { memoryGet } = deps.tursoHelpers || {};

  /** Helper to extract JWT token from cookies or Authorization header */
  function getToken(req) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      // A bogus/stale client header (e.g. 'Bearer null' from an older frontend)
      // must never shadow a valid cookie session.
      if (bearer && bearer !== 'null' && bearer !== 'undefined') {
        return bearer;
      }
    }
    return req.cookies ? req.cookies.jwt_token : null;
  }

  /** Requires any logged-in user. */
  function requireAuth(req, res, next) {
    const token = getToken(req);
    if (!token) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      req.user = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }
  }

  /** Optionally parses auth if token is present, but doesn't block if absent. */
  function optionalAuth(req, res, next) {
    const token = getToken(req);
    if (token) {
      try {
        req.user = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      } catch (e) {}
    }
    next();
  }

  /** Requires server_admin OR owner role. */
  async function requireServerAdmin(req, res, next) {
    const token = req.cookies.jwt_token;
    if (!token) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded.role !== 'server_admin' && decoded.role !== 'owner') {
        return res.status(403).json({ error: 'Forbidden. Server Admin or Owner access required.' });
      }
      req.user = decoded;

      const clientInstance = getClientInstance();
      if (process.env.DEV_MODE !== 'true' && decoded.role === 'server_admin' && clientInstance && !clientInstance.isDummy) {
        const managedGuilds = decoded.managedGuilds || [];
        let hasAccess = false;
        for (const guildId of managedGuilds) {
          const cacheKey = `${decoded.userId}_${guildId}`;
          if (discordAuthCache.get(cacheKey)) {
            hasAccess = true;
            break;
          }
          const guild = clientInstance?.guilds?.cache?.get(guildId);
          if (guild) {
            const member = await guild.members.fetch(decoded.userId).catch(() => null);
            if (member && member.permissions.has('Administrator')) {
              hasAccess = true;
              discordAuthCache.set(cacheKey, true);
              break;
            }
          }
        }
        if (!hasAccess) {
          return res.status(403).json({ error: 'Forbidden. You are no longer an administrator on any server.' });
        }
      }

      next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }
  }

  /** Requires owner role only. */
  function requireOwner(req, res, next) {
    const token = req.cookies.jwt_token;
    if (!token) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded.role !== 'owner') {
        return res.status(403).json({ error: 'Forbidden. Bot Owner access required.' });
      }
      req.user = decoded;
      next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }
  }

  /** Requires guild access — server_admin can only access their managed guilds. */
  async function requireGuildAccess(req, res, next) {
    const token = req.cookies.jwt_token;
    if (!token) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      req.user = decoded;

      if (decoded.role === 'owner') return next();

      const { guildId } = req.params;
      if (decoded.role === 'server_admin') {
        const managedGuilds = decoded.managedGuilds || [];
        if (!managedGuilds.includes(guildId)) {
          return res.status(403).json({ error: 'Forbidden. You do not manage this server.' });
        }

        const clientInstance = getClientInstance();
        if (process.env.DEV_MODE !== 'true' && clientInstance && !clientInstance.isDummy) {
          const cacheKey = `${decoded.userId}_${guildId}`;
          if (!discordAuthCache.get(cacheKey)) {
            const guild = clientInstance?.guilds?.cache?.get(guildId);
            if (!guild) {
              return res.status(403).json({ error: 'Forbidden. Bot is not in this server.' });
            }
            try {
              const member = await guild.members.fetch(decoded.userId).catch(() => null);
              if (!member || !member.permissions.has('Administrator')) {
                return res.status(403).json({ error: 'Forbidden. You are no longer an administrator on this server.' });
              }
              discordAuthCache.set(cacheKey, true);
            } catch (e) {
              console.warn('[Auth Check] Failed to fetch member from Discord. Falling back to JWT.', e.message);
            }
          }
        }

        return next();
      }

      return res.status(403).json({ error: 'Forbidden. Server Admin or Owner access required.' });
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }
  }

  const WIKI_ROLES = ['viewer', 'contributor', 'trusted_editor', 'moderator', 'admin'];

  function requireWikiRole(minRole) {
    return async (req, res, next) => {
      const token = req.cookies.jwt_token;
      if (!token) return res.status(401).json({ error: 'Unauthorized.' });
      try {
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
        req.user = decoded;

        if (decoded.role === 'owner') return next();

        const customRole = memoryGet
          ? await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ? ORDER BY CASE wiki_role WHEN ? THEN 0 ELSE 1 END', [decoded.userId])
          : memoryDb.prepare(
            'SELECT wiki_role FROM wiki_user_roles WHERE user_id = ? ORDER BY CASE wiki_role WHEN ? THEN 0 ELSE 1 END'
          ).get(decoded.userId);

        const ROLE_HIERARCHY = { viewer: 0, contributor: 1, trusted_editor: 2, moderator: 3, admin: 4 };
        const userWikiRole = customRole?.wiki_role || 'contributor';
        const userLevel = ROLE_HIERARCHY[userWikiRole] ?? 0;
        const requiredLevel = ROLE_HIERARCHY[minRole] ?? 0;

        if (userLevel >= requiredLevel) return next();
        return res.status(403).json({ error: `Forbidden. Requires wiki role: ${minRole}` });
      } catch (e) {
        res.clearCookie('jwt_token');
        return res.status(401).json({ error: 'Invalid or expired session.' });
      }
    };
  }

  return { requireAuth, optionalAuth, requireServerAdmin, requireOwner, requireGuildAccess, requireWikiRole, WIKI_ROLES };
}
