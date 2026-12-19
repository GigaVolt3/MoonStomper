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

// Loose roleInfo validation: an object carrying roleId or wearEquips. Also
// tolerates a bare roleInfo object or the raw { code, data } envelope.
function extractRoleInfo(body) {
  if (!isObject(body)) return null;
  let roleInfo = body.roleInfo;
  if (roleInfo === undefined && (body.roleId !== undefined || body.wearEquips !== undefined)) {
    roleInfo = body;
  }
  if (roleInfo === undefined && isObject(body.data) && (body.data.roleId !== undefined || body.data.wearEquips !== undefined)) {
    roleInfo = body.data;
  }
  if (!isObject(roleInfo)) return null;
  if (roleInfo.roleId === undefined && roleInfo.wearEquips === undefined) return null;
  return roleInfo;
}

export function registerWwmRoutes(app, deps = {}) {
  const { requireAuth } = deps;
  if (typeof requireAuth !== 'function') {
    throw new Error('registerWwmRoutes requires requireAuth');
  }

  const jsonBody = express.json({ limit: WWM_JSON_LIMIT });

  function userIdOf(req, res) {
    const userId = req.user?.userId;
    if (userId === undefined || userId === null || userId === '') {
      fail(res, 401, 'Unauthorized');
      return null;
    }
    return userId;
  }

  // POST /api/wwm/snapshot  body { roleInfo }
  app.post('/api/wwm/snapshot', jsonBody, requireAuth, async (req, res) => {
    try {
      const userId = userIdOf(req, res);
      if (userId === null) return;
      const roleInfo = extractRoleInfo(req.body);
      if (!roleInfo) {
        return fail(res, 400, 'roleInfo must be an object containing roleId or wearEquips');
      }
      const service = await resolveService(deps);
      const result = await service.processSnapshot(userId, roleInfo);
      return res.json({
        ok: true,
        build: result.build,
        isNewBuild: Boolean(result.isNewBuild),
        rank: result.rank,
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
      const result = await service.listBuilds(userId, sort);
      return res.json({
        ok: true,
        link: result?.link ?? null,
        meta: result?.meta ?? null,
        builds: Array.isArray(result?.builds) ? result.builds : [],
      });
    } catch (err) {
      return fail(res, errorStatus(err), err?.message || 'Failed to list builds');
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
