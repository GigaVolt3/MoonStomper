import { verifyAuthToken } from '../authTokens.js';
import { isSessionRevoked } from '../../database/appChatDb.js';

export function createAuthMiddleware(deps) {
  const { JWT_SECRET, memoryDb, discordAuthCache, getClientInstance } = deps;



  const OWNER_ID = deps.OWNER_ID || '';


  const { memoryGet } = deps.tursoHelpers || {};






  const DISCORD_AUTH_CACHE_TTL_MS = 60 * 1000;









  const ALLOW_UNVERIFIED_ADMIN = String(process.env.DISCORD_ADMIN_AUTH || '')
    .trim()
    .toLowerCase() === 'allow-unverified';

  if (ALLOW_UNVERIFIED_ADMIN) {
    console.warn(
      '[Auth] SECURITY WARNING: DISCORD_ADMIN_AUTH=allow-unverified is set. ' +
      'Privileged server_admin routes will be granted WITHOUT a live Discord ' +
      'membership/permission check. Users removed from a guild keep access ' +
      'until their JWT expires. Unset this unless this is a deliberate ' +
      'standalone-web deployment with no Discord client.'
    );
  }


  function isFreshVerification(entry) {
    return Boolean(entry) && typeof entry === 'object'
      && Number.isFinite(entry.verifiedAt)
      && (Date.now() - entry.verifiedAt) < DISCORD_AUTH_CACHE_TTL_MS;
  }


  function rememberVerification(cacheKey) {
    discordAuthCache.set(cacheKey, { verifiedAt: Date.now() });
  }





  function allowUnverified(context) {
    if (!ALLOW_UNVERIFIED_ADMIN) return false;
    console.warn(
      `[Auth] SECURITY WARNING: granting ${context} without a live Discord ` +
      'verification because DISCORD_ADMIN_AUTH=allow-unverified is set.'
    );
    return true;
  }


  function replyUnverifiable(res) {
    return res.status(503).json({ error: 'Could not verify Discord permissions. Please try again.' });
  }







  async function fetchMember(guild, userId) {
    try {
      return { member: await guild.members.fetch(userId), definitive: true };
    } catch (e) {
      const code = e && e.code;
      if (code === 10007 || code === 10013) return { member: null, definitive: true };
      return { member: null, definitive: false, error: e };
    }
  }













  async function verifyServerAdminLive(decoded, context) {
    const managedGuilds = decoded.managedGuilds || [];



    for (const guildId of managedGuilds) {
      if (isFreshVerification(discordAuthCache.get(`${decoded.userId}_${guildId}`))) return 'ok';
    }




    const clientInstance = getClientInstance();
    if (!clientInstance || clientInstance.isDummy) {
      if (allowUnverified(context)) return 'ok';
      return 'unverifiable';
    }

    for (const guildId of managedGuilds) {
      const guild = clientInstance.guilds?.cache?.get(guildId);
      if (!guild) continue;
      const result = await fetchMember(guild, decoded.userId);
      if (!result.definitive) {



        console.warn('[Auth Check] Failed to verify Discord administrator status.', result.error?.message);
        return 'unverifiable';
      }
      if (result.member && result.member.permissions.has('Administrator')) {
        rememberVerification(`${decoded.userId}_${guildId}`);
        return 'ok';
      }
    }

    return 'denied';
  }

  async function verifyGuildAdminLive(decoded, guildId) {
    if (!decoded) return 'denied';
    if (decoded.role === 'owner') return 'ok';
    if (decoded.role !== 'server_admin') return 'denied';

    const gid = String(guildId || '');
    const managedGuilds = Array.isArray(decoded.managedGuilds) ? decoded.managedGuilds.map(String) : [];
    if (!gid || !managedGuilds.includes(gid)) return 'denied';

    if (process.env.DEV_MODE === 'true') return 'ok';

    const cacheKey = `${decoded.userId}_${gid}`;
    if (isFreshVerification(discordAuthCache.get(cacheKey))) return 'ok';

    const clientInstance = getClientInstance();
    if (!clientInstance || clientInstance.isDummy) {
      return allowUnverified(`access to guild ${gid}`) ? 'ok' : 'unverifiable';
    }

    const guild = clientInstance.guilds?.cache?.get(gid);
    if (!guild) return 'denied';

    const result = await fetchMember(guild, decoded.userId);
    if (!result.definitive) {
      console.warn('[Auth Check] Failed to verify Discord administrator status.', result.error?.message);
      return 'unverifiable';
    }
    if (!result.member || !result.member.permissions.has('Administrator')) return 'denied';
    rememberVerification(cacheKey);
    return 'ok';
  }



  function getToken(req) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return req.cookies ? req.cookies.jwt_token : null;
  }











  function verifyToken(token) {
    const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID || undefined });
    if (isSessionRevoked(decoded)) {
      const err = new Error('Your session has been revoked. Sign in again.');
      err.code = 'SESSION_REVOKED';
      throw err;
    }
    return decoded;
  }


  function requireAuth(req, res, next) {
    const token = getToken(req);
    if (!token) return res.status(401).json({ error: 'Sign in required.' });
    try {
      req.user = verifyToken(token);
      next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    }
  }


  function optionalAuth(req, res, next) {
    const token = getToken(req);
    if (token) {
      try {
        req.user = verifyToken(token);
      } catch {}
    }
    next();
  }


  async function requireServerAdmin(req, res, next) {
    const token = getToken(req);
    if (!token) return res.status(401).json({ error: 'Sign in required.' });
    try {
      const decoded = verifyToken(token);
      if (decoded.role !== 'server_admin' && decoded.role !== 'owner') {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }
      req.user = decoded;






      if (decoded.role === 'owner') return next();


      if (process.env.DEV_MODE === 'true') return next();

      const verdict = await verifyServerAdminLive(decoded, 'server_admin access');
      if (verdict === 'unverifiable') return replyUnverifiable(res);
      if (verdict === 'denied') {
        return res.status(403).json({ error: 'You do not have permission to do that. Sign in again if your permissions changed.' });
      }

      return next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    }
  }


  function requireOwner(req, res, next) {
    const token = getToken(req);
    if (!token) return res.status(401).json({ error: 'Sign in required.' });
    try {
      const decoded = verifyToken(token);
      if (decoded.role !== 'owner') {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }
      req.user = decoded;
      next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    }
  }


  async function requireGuildAccess(req, res, next) {
    const token = getToken(req);
    if (!token) return res.status(401).json({ error: 'Sign in required.' });
    try {
      const decoded = verifyToken(token);
      req.user = decoded;



      if (decoded.role === 'owner') return next();

      const { guildId } = req.params;
      if (decoded.role !== 'server_admin') {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }

      const managedGuilds = decoded.managedGuilds || [];
      if (!managedGuilds.includes(guildId)) {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }


      if (process.env.DEV_MODE === 'true') return next();

      const cacheKey = `${decoded.userId}_${guildId}`;
      if (isFreshVerification(discordAuthCache.get(cacheKey))) return next();




      const clientInstance = getClientInstance();
      if (!clientInstance || clientInstance.isDummy) {
        if (allowUnverified(`access to guild ${guildId}`)) return next();
        return replyUnverifiable(res);
      }

      const guild = clientInstance.guilds?.cache?.get(guildId);
      if (!guild) {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }

      const result = await fetchMember(guild, decoded.userId);
      if (!result.definitive) {





        console.warn('[Auth Check] Failed to verify Discord administrator status.', result.error?.message);
        return replyUnverifiable(res);
      }
      if (!result.member || !result.member.permissions.has('Administrator')) {
        return res.status(403).json({ error: 'You do not have permission to do that. Sign in again if your permissions changed.' });
      }

      rememberVerification(cacheKey);
      return next();
    } catch (e) {
      res.clearCookie('jwt_token');
      return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    }
  }

  const WIKI_ROLES = ['viewer', 'contributor', 'trusted_editor', 'moderator', 'admin'];

  function requireWikiRole(minRole) {
    return async (req, res, next) => {
      const token = getToken(req);
      if (!token) return res.status(401).json({ error: 'Sign in required.' });
      let decoded;
      try {
        decoded = verifyToken(token);
      } catch {
        res.clearCookie('jwt_token');
        return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
      }
      req.user = decoded;
      try {










        if (decoded.role === 'owner') return next();

        if (decoded.role === 'server_admin') {
          if (process.env.DEV_MODE === 'true') return next();
          const verdict = await verifyServerAdminLive(decoded, 'wiki admin access');
          if (verdict === 'unverifiable') return replyUnverifiable(res);
          if (verdict === 'denied') {
            return res.status(403).json({ error: 'You do not have permission to do that. Sign in again if your permissions changed.' });
          }
          return next();
        }




        const customRole = memoryGet
          ? await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ? ORDER BY granted_at DESC LIMIT 1', [decoded.userId])
          : memoryDb.prepare(
            'SELECT wiki_role FROM wiki_user_roles WHERE user_id = ? ORDER BY granted_at DESC LIMIT 1'
          ).get(decoded.userId);

        const ROLE_HIERARCHY = { viewer: 0, contributor: 1, trusted_editor: 2, moderator: 3, admin: 4 };
        const userWikiRole = customRole?.wiki_role || 'contributor';
        const userLevel = ROLE_HIERARCHY[userWikiRole] ?? 0;
        const requiredLevel = ROLE_HIERARCHY[minRole] ?? 0;

        if (userLevel >= requiredLevel) return next();
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      } catch (e) {
        // A database problem is not a bad session, so nobody is signed out here.
        console.error('[Auth] Wiki role check failed:', e.message);
        return res.status(503).json({ error: 'Could not check your permissions. Please try again.' });
      }
    };
  }

  return { requireAuth, optionalAuth, requireServerAdmin, requireOwner, requireGuildAccess, verifyGuildAdminLive, requireWikiRole, WIKI_ROLES };
}
