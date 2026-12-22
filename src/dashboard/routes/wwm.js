import express from 'express';

// Where Winds Meet build DPS API. Auth mirrors /api/user/profile:
// requireAuth middleware, then userId from req.user. All responses are JSON;
// errors are { ok: false, error }.

const WWM_JSON_LIMIT = '1mb';

let defaultServicePromise = null;

function resolveService(deps) {
  if (deps.service) return Promise.resolve(deps.service);
  if (deps.wwmService) return Promise.resolve(deps.wwmService);
  if (!defaultServicePromise) {
    defaultServicePromise = import('../../wwm/wwmService.js')
      .then((m) => m.default || m)
      .catch((err) => {
        defaultServicePromise = null;
        throw err;
      });
  }
  return defaultServicePromise;
}

function fail(res, status, error) {
  return res.status(status).json({ ok: false, error: String(error || 'Request failed') });
}

function errorStatus(err) {
  if (err?.status === 400 || err?.name === 'WwmValidationError') return 400;
  const message = String(err?.message || err || '');
  if (/unavailable/i.test(message)) return 503;
  return 500;
}

function parseBuildId(raw) {
  const s = String(raw ?? '');
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

// Official roleInfo unwrap: accepts { roleInfo }, bare roleInfo, or the raw
// { code, data } envelope. Service does full validation (wearEquipsDetailed).
function extractRoleInfo(body) {
  if (!isObject(body)) return null;
  let roleInfo = body.roleInfo;
  if (roleInfo === undefined && (body.wearEquipsDetailed !== undefined || body.wearEquips !== undefined || body.data !== undefined)) {
    roleInfo = body;
  }
  if (!isObject(roleInfo)) return null;
  return roleInfo;
}

async function resolveRecipe(deps) {
  if (typeof deps.getSiteRecipe === 'function') return deps.getSiteRecipe();
  const service = await resolveService(deps).catch(() => null);
  if (service && typeof service.getSiteRecipe === 'function') return service.getSiteRecipe();
  const m = await import('../../wwm/wwmService.js');
  return m.getSiteRecipe();
}

export function registerWwmRoutes(app, deps = {}) {
  const { requireAuth } = deps;
  if (typeof requireAuth !== 'function') {
    throw new Error('registerWwmRoutes requires requireAuth');
  }

  const jsonBody = express.json({ limit: WWM_JSON_LIMIT });

  // Per-user snapshot rate limit: each snapshot loads the user's builds, so
  // unbounded posts are unbounded work.
  const snapshotWindows = new Map();
  const SNAPSHOT_WINDOW_MS = 60000;
  const SNAPSHOT_MAX_PER_MIN = 30;
  function snapshotAllowed(userId) {
    const now = Date.now();
    if (snapshotWindows.size > 10000) snapshotWindows.clear();
    const key = String(userId);
    let win = snapshotWindows.get(key);
    if (!win || now - win.start >= SNAPSHOT_WINDOW_MS) {
      win = { start: now, count: 0 };
      snapshotWindows.set(key, win);
    }
    win.count += 1;
    return win.count <= SNAPSHOT_MAX_PER_MIN;
  }

  function userIdOf(req, res) {
    const userId = req.user?.userId;
    if (userId === undefined || userId === null || userId === '') {
      fail(res, 401, 'Unauthorized');
      return null;
    }
    return userId;
  }

  // GET /api/wwm/site-recipe (public; no secrets — app drives the site itself)
  app.get('/api/wwm/site-recipe', async (req, res) => {
    try {
      const recipe = await resolveRecipe(deps);
      return res.json(recipe);
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to load site recipe');
    }
  });

  // POST /api/wwm/snapshot  body { roleInfo, result }
  app.post('/api/wwm/snapshot', jsonBody, requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      if (!snapshotAllowed(userId)) {
        res.setHeader('Retry-After', '60');
        return fail(res, 429, 'Too many snapshot uploads. Please wait a moment.');
      }
      const roleInfo = extractRoleInfo(req.body);
      if (!roleInfo) {
        return fail(res, 400, 'roleInfo must be an object containing wearEquipsDetailed');
      }
      const siteResult = isObject(req.body) ? req.body.result : undefined;
      const service = await resolveService(deps);
      const result = await service.processSnapshot(userId, roleInfo, siteResult);
      const isNew = Boolean(result.isNew ?? result.isNewBuild);
      return res.json({
        ok: true,
        build: result.build,
        isNew,
        isNewBuild: isNew,
        rank: result.rank,
        builds: Array.isArray(result.builds) ? result.builds : (result.build ? [result.build] : []),
      });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to process snapshot');
    }
  });

  // GET /api/wwm/builds?sort=dps|recent|used
  app.get('/api/wwm/builds', requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const rawSort = String(req.query?.sort || 'dps').toLowerCase();
      const sort = ['dps', 'recent', 'used'].includes(rawSort) ? rawSort : 'dps';
      const service = await resolveService(deps);
      const limit = Number.parseInt(String(req.query?.limit ?? ''), 10);
      const offset = Number.parseInt(String(req.query?.offset ?? ''), 10);
      const pageOpts = {
        limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
        offset: Number.isFinite(offset) && offset > 0 ? offset : 0,
      };
      const result = await service.listBuilds(userId, sort, pageOpts);
      return res.json({
        ok: true,
        link: result?.link ?? null,
        meta: result?.meta ?? null,
        builds: Array.isArray(result?.builds) ? result.builds : [],
        total: result?.total ?? (Array.isArray(result?.builds) ? result.builds.length : 0),
        hasMore: result?.hasMore ?? false,
      });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to list builds');
    }
  });

  // GET /api/wwm/builds/:id/role-info  (saved gear snapshot for calculator tests)
  app.get('/api/wwm/builds/:id/role-info', requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const id = parseBuildId(req.params?.id);
      if (id === null) return fail(res, 404, 'Build not found');
      const service = await resolveService(deps);
      const roleInfo = await service.getBuildRoleInfo(userId, id);
      if (!roleInfo) return fail(res, 404, 'Saved gear snapshot not found');
      return res.json({ ok: true, roleInfo });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to load saved gear');
    }
  });

  // GET /api/wwm/builds/:id
  app.get('/api/wwm/builds/:id', requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const id = parseBuildId(req.params?.id);
      if (id === null) return fail(res, 404, 'Build not found');
      const service = await resolveService(deps);
      const build = await service.getBuild(userId, id);
      if (!build) return fail(res, 404, 'Build not found');
      return res.json({ ok: true, build });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to load build');
    }
  });

  // PATCH /api/wwm/builds/:id  body { label?, pinned?, matchedBuildId? }
  app.patch('/api/wwm/builds/:id', jsonBody, requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const id = parseBuildId(req.params?.id);
      if (id === null) return fail(res, 404, 'Build not found');
      const body = isObject(req.body) ? req.body : {};
      const patch = {};
      if (Object.prototype.hasOwnProperty.call(body, 'label')) {
        if (body.label !== null && typeof body.label !== 'string') {
          return fail(res, 400, 'label must be a string or null');
        }
        patch.label = body.label;
      }
      if (Object.prototype.hasOwnProperty.call(body, 'pinned')) {
        patch.pinned = Boolean(body.pinned);
      }
      if (Object.prototype.hasOwnProperty.call(body, 'matchedBuildId')) {
        const raw = body.matchedBuildId;
        if (raw !== null && typeof raw !== 'string' && typeof raw !== 'number') {
          return fail(res, 400, 'matchedBuildId must be a string, number or null');
        }
        patch.matchedBuildId = raw;
      }
      const service = await resolveService(deps);
      const build = await service.updateBuild(userId, id, patch);
      if (!build) return fail(res, 404, 'Build not found');
      return res.json({ ok: true, build });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to update build');
    }
  });

  // DELETE /api/wwm/builds/:id
  app.delete('/api/wwm/builds/:id', requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const id = parseBuildId(req.params?.id);
      if (id === null) return fail(res, 404, 'Build not found');
      const service = await resolveService(deps);
      const removed = await service.deleteBuild(userId, id);
      if (!removed) return fail(res, 404, 'Build not found');
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to delete build');
    }
  });

  // DELETE /api/wwm/link  (wipes link, snapshots and builds for the user)
  app.delete('/api/wwm/link', requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const service = await resolveService(deps);
      await service.deleteLink(userId);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to unlink');
    }
  });

  // GET /api/wwm/catalogue[?type=sect|martial_art|inner_way|mystic_skill]
  // Official names (plus names learned from scans) with ids, icons, aliases.
  app.get('/api/wwm/catalogue', requireAuth, async (req, res) => {
    try {
      const catalogue = deps.catalogue || (await import('../../wwm/catalogue.js')).wwmCatalogue;
      const { WWM_CATALOGUE_TYPES } = await import('../../utils/wwmNames.js');
      const wanted = typeof req.query?.type === 'string' && req.query.type ? [req.query.type] : WWM_CATALOGUE_TYPES;
      if (wanted.some((t) => !WWM_CATALOGUE_TYPES.includes(t))) return fail(res, 400, 'Unknown catalogue type');
      const out = {};
      for (const t of wanted) out[t] = await catalogue.list(t);
      return res.json({ ok: true, catalogue: out });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to load catalogue');
    }
  });

  // GET /api/wwm/meta
  app.get('/api/wwm/meta', requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const service = await resolveService(deps);
      const meta = await service.getMeta();
      return res.json({ ok: true, meta });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to load meta');
    }
  });
}

export default registerWwmRoutes;
