import crypto from 'crypto';
import express from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { db as memoryDb } from '../../database/memoryDb.js';
import { markTableDirty } from '../../database/githubDbSync.js';
import { getClientIp } from '../../utils/clientIp.js';
import { isCodesEnabled, syncCodes, CODES_SYNC_INTERVAL_MS, getSyncTimes } from '../../services/codeSyncService.js';

const ALLOWED_SOURCES = new Set(['web', 'app', 'discord']);
const ALLOWED_STATUS_FILTERS = new Set(['active', 'expired', 'all']);
const ALLOWED_REPORT_REASONS = new Set(['used', 'notwork', 'wrong', 'expired', 'spam']);
const DEFAULT_REPORT_COOLDOWN_MS = 60 * 1000;

function normalizeSource(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return ALLOWED_SOURCES.has(s) ? s : 'web';
}

// Old clients send { source } only; unknown reasons degrade to 'expired'.
function normalizeReportReason(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return ALLOWED_REPORT_REASONS.has(s) ? s : 'expired';
}

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function safeMarkDirty(markDirtyFn, table) {
  try {
    markDirtyFn?.(table);
  } catch {}
}

function findCodeRow(db, rawCode) {
  const code = String(rawCode || '').trim();
  if (!code || code.length > 64) return null;
  const exact = db.prepare('SELECT code, status FROM redeem_codes WHERE code = ?').get(code);
  if (exact) return exact;
  return db.prepare('SELECT code, status FROM redeem_codes WHERE code = ? COLLATE NOCASE LIMIT 1').get(code) || null;
}

export function registerCodeRoutes(app, ctx = {}) {
  const {
    requireAppAccount,
    optionalAppAccount,
    requireOwner,
    db = memoryDb,
    syncCodesFn = syncCodes,
    isEnabled = isCodesEnabled,
    markDirty = markTableDirty,
    nowFn = Date.now,
    reportCooldownMs = DEFAULT_REPORT_COOLDOWN_MS,
    rateLimiter = null,
    // Web-only processes (no bot scheduler) still refresh codes on demand.
    lazySync = !process.env.VITEST
  } = ctx;

  if (typeof requireAppAccount !== 'function' || typeof optionalAppAccount !== 'function' || typeof requireOwner !== 'function') {
    throw new Error('registerCodeRoutes requires requireAppAccount, optionalAppAccount, and requireOwner');
  }

  const writeLimiter = rateLimiter || rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req, res) => (req.appUser?.discord_user_id ? `u:${req.appUser.discord_user_id}` : `ip:${ipKeyGenerator(getClientIp(req), res)}`),
    message: { error: 'Too many code updates. Please try again in a minute.', code: 'RATE_LIMITED' }
  });

  const reportLastAt = new Map();
  const REPORT_MAP_MAX = 10000;

  function pruneReportMap(now) {
    for (const [k, ts] of reportLastAt) {
      if ((now - ts) >= reportCooldownMs) reportLastAt.delete(k);
    }
    while (reportLastAt.size >= REPORT_MAP_MAX) {
      const oldest = reportLastAt.keys().next().value;
      if (oldest === undefined) break;
      reportLastAt.delete(oldest);
    }
  }

  function requireCodesEnabled(_req, res, next) {
    if (!isEnabled()) {
      return res.status(503).json({
        error: 'Redeem codes feature is currently unavailable.',
        code: 'CODES_DISABLED'
      });
    }
    return next();
  }

  app.get('/api/codes', requireCodesEnabled, optionalAppAccount, (req, res) => {
    try {
      const statusParam = String(req.query?.status || 'all').trim().toLowerCase();
      if (!ALLOWED_STATUS_FILTERS.has(statusParam)) {
        return res.status(400).json({ error: 'Invalid status filter.', code: 'VALIDATION_FAILED' });
      }
      const queryStr = String(req.query?.q || '').trim().slice(0, 64);

      const syncState = db.prepare(
        'SELECT last_ok_at, last_attempt_at, stale, last_error, payload_hash FROM code_sync_state WHERE id = 1'
      ).get() || null;
      const syncTimes = getSyncTimes(db);
      const lastAttemptAt = syncTimes.lastAttemptAt ?? (syncState?.last_attempt_at != null ? Number(syncState.last_attempt_at) : null);
      const lastSuccessAt = syncTimes.lastSuccessAt ?? (syncState?.last_ok_at != null ? Number(syncState.last_ok_at) : null);

      if (lazySync && (!lastAttemptAt || nowFn() - lastAttemptAt > CODES_SYNC_INTERVAL_MS)) {
        Promise.resolve(syncCodesFn()).catch(() => {});
      }

      const conditions = [];
      const params = [];
      if (statusParam === 'active') {
        conditions.push("status = 'active'");
      } else if (statusParam === 'expired') {
        conditions.push("status = 'expired'");
      } else {
        conditions.push("status IN ('active', 'expired')");
      }
      if (queryStr) {
        conditions.push("LOWER(code) LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLike(queryStr.toLowerCase())}%`);
      }

      // Optional pagination: ?limit=&offset= (defaults keep old clients'
      // single-response shape, capped so the table cannot grow unboundedly
      // in one response).
      const rawLimit = Number.parseInt(String(req.query?.limit ?? ''), 10);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(5000, rawLimit)
        : 1000;
      const rawOffset = Number.parseInt(String(req.query?.offset ?? ''), 10);
      const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;

      const countRow = db.prepare(
        `SELECT COUNT(*) AS c FROM redeem_codes WHERE ${conditions.join(' AND ')}`
      ).get(...params);
      const total = Number(countRow?.c || 0);

      const sql = `
        SELECT code, status, added_at, verified_at, expires_at, expired_at, source, first_seen_at, last_synced_at
        FROM redeem_codes
        WHERE ${conditions.join(' AND ')}
        ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, first_seen_at DESC, code ASC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(sql).all(...params, limit, offset);

      const accountId = req.appUser ? String(req.appUser.discord_user_id) : null;
      const usageMap = new Map();
      const reportMap = new Map();
      if (accountId && rows.length) {
        // Only this page's codes: the caller's usage/report rows for codes
        // not on the page are irrelevant to the response.
        const pageCodes = rows.map((r) => r.code);
        const placeholders = pageCodes.map(() => '?').join(',');
        const usageRows = db.prepare(
          `SELECT code, state, marked_at, source FROM code_usage WHERE account_id = ? AND code IN (${placeholders})`
        ).all(accountId, ...pageCodes);
        for (const u of usageRows) {
          usageMap.set(u.code, u);
        }
        const reportRows = db.prepare(
          `SELECT code, reason, reported_at FROM code_reports WHERE account_id = ? AND code IN (${placeholders})`
        ).all(accountId, ...pageCodes);
        for (const r of reportRows) {
          reportMap.set(r.code, r);
        }
      }

      const codes = rows.map((r) => {
        const u = usageMap.get(r.code);
        const rep = reportMap.get(r.code);
        return {
          code: r.code,
          status: r.status,
          addedAt: r.added_at || null,
          verifiedAt: r.verified_at || null,
          expiresAt: r.expires_at || null,
          expiredAt: r.expired_at || null,
          source: r.source,
          firstSeenAt: Number(r.first_seen_at),
          lastSyncedAt: Number(r.last_synced_at),
          usageState: u ? u.state : null,
          usageMarkedAt: u ? Number(u.marked_at) : null,
          usageSource: u ? u.source : null,
          reportReason: rep ? rep.reason : null,
          reportedAt: rep ? Number(rep.reported_at) : null
        };
      });

      const body = {
        authenticated: Boolean(accountId),
        codes,
        total,
        limit,
        offset,
        hasMore: offset + rows.length < total,
        stale: Boolean(syncState?.stale),
        updatedAt: lastSuccessAt != null ? new Date(lastSuccessAt).toISOString() : null,
        lastAttemptAt: lastAttemptAt != null ? new Date(lastAttemptAt).toISOString() : null,
        attribution: { name: 'yar.gg', url: 'https://codes.yar.gg' }
      };

      // ETag from sync state + the caller's usage/report version, not from
      // hashing the whole response body on every poll.
      let usageVersion = 'anon';
      if (accountId) {
        const uv = db.prepare(
          `SELECT
             (SELECT COUNT(*) FROM code_usage WHERE account_id = ?) AS uc,
             (SELECT COALESCE(MAX(marked_at), 0) FROM code_usage WHERE account_id = ?) AS um,
             (SELECT COUNT(*) FROM code_reports WHERE account_id = ?) AS rc,
             (SELECT COALESCE(MAX(reported_at), 0) FROM code_reports WHERE account_id = ?) AS rm`
        ).get(accountId, accountId, accountId, accountId);
        usageVersion = `${uv?.uc || 0}:${uv?.um || 0}:${uv?.rc || 0}:${uv?.rm || 0}`;
      }
      const etagHash = crypto.createHash('sha256')
        .update(`${syncState?.payload_hash || ''}|${body.stale}|${body.updatedAt || ''}|${total}|${statusParam}|${queryStr}|${limit}|${offset}|${usageVersion}`)
        .digest('hex').slice(0, 24);
      const etag = `W/"${etagHash}"`;

      res.setHeader('ETag', etag);
      res.setHeader('Vary', 'Authorization, Cookie');
      res.setHeader('Cache-Control', 'private, no-cache');
      res.removeHeader('Pragma');
      res.removeHeader('Expires');

      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }
      return res.json(body);
    } catch (err) {
      console.error('[CodesRoute] GET /api/codes failed:', err?.message || err);
      return res.status(500).json({ error: 'Failed to load redeem codes.', code: 'INTERNAL_ERROR' });
    }
  });

  app.get('/api/codes/stats', requireCodesEnabled, optionalAppAccount, (req, res) => {
    try {
      const totalRow = db.prepare("SELECT COUNT(*) AS cnt FROM redeem_codes WHERE status = 'active'").get();
      const expiredRow = db.prepare("SELECT COUNT(*) AS cnt FROM redeem_codes WHERE status = 'expired'").get();
      const aggRow = db.prepare("SELECT COUNT(DISTINCT account_id) AS cnt FROM code_usage WHERE state = 'used'").get();

      const total = Number(totalRow?.cnt || 0);
      const expiredTotal = Number(expiredRow?.cnt || 0);
      const aggregateUsersUsed = Number(aggRow?.cnt || 0);

      let used = 0;
      const accountId = req.appUser ? String(req.appUser.discord_user_id) : null;
      if (accountId) {
        const usedRow = db.prepare(`
          SELECT COUNT(*) AS cnt
          FROM code_usage u
          INNER JOIN redeem_codes c ON c.code = u.code
          WHERE u.account_id = ? AND u.state = 'used' AND c.status = 'active'
        `).get(accountId);
        used = Number(usedRow?.cnt || 0);
      }

      const left = Math.max(0, total - used);

      res.setHeader('Vary', 'Authorization, Cookie');
      res.setHeader('Cache-Control', 'private, no-cache');
      return res.json({
        authenticated: Boolean(accountId),
        used,
        left,
        total,
        expiredTotal,
        aggregateUsersUsed
      });
    } catch (err) {
      console.error('[CodesRoute] GET /api/codes/stats failed:', err?.message || err);
      return res.status(500).json({ error: 'Failed to load code stats.', code: 'INTERNAL_ERROR' });
    }
  });

  app.post('/api/codes/:code/used', requireCodesEnabled, requireAppAccount, writeLimiter, express.json({ limit: '16kb' }), (req, res) => {
    try {
      const found = findCodeRow(db, req.params.code);
      if (!found || found.status === 'removed') {
        return res.status(404).json({ error: 'Redeem code not found.', code: 'CODE_NOT_FOUND' });
      }
      const accountId = String(req.appUser.discord_user_id);
      const source = normalizeSource(req.body?.source);
      const markedAt = nowFn();

      db.prepare(`
        INSERT INTO code_usage (account_id, code, state, marked_at, source)
        VALUES (?, ?, 'used', ?, ?)
        ON CONFLICT(account_id, code) DO UPDATE SET
          state = 'used',
          marked_at = excluded.marked_at,
          source = excluded.source
      `).run(accountId, found.code, markedAt, source);

      safeMarkDirty(markDirty, 'code_usage');

      return res.json({
        ok: true,
        code: found.code,
        state: 'used',
        markedAt,
        source
      });
    } catch (err) {
      console.error('[CodesRoute] POST /api/codes/:code/used failed:', err?.message || err);
      return res.status(500).json({ error: 'Failed to mark code as used.', code: 'INTERNAL_ERROR' });
    }
  });

  app.delete('/api/codes/:code/used', requireCodesEnabled, requireAppAccount, writeLimiter, (req, res) => {
    try {
      const accountId = String(req.appUser.discord_user_id);
      const rawCode = String(req.params.code || '').trim();
      if (!rawCode || rawCode.length > 64) {
        return res.status(400).json({ error: 'Invalid code.', code: 'VALIDATION_FAILED' });
      }
      const found = findCodeRow(db, rawCode);
      const canonical = found ? found.code : rawCode;

      const info = db.prepare('DELETE FROM code_usage WHERE account_id = ? AND code = ?').run(accountId, canonical);
      if ((info?.changes || 0) > 0) {
        safeMarkDirty(markDirty, 'code_usage');
      }

      return res.json({
        ok: true,
        code: canonical,
        removed: (info?.changes || 0) > 0
      });
    } catch (err) {
      console.error('[CodesRoute] DELETE /api/codes/:code/used failed:', err?.message || err);
      return res.status(500).json({ error: 'Failed to unmark code.', code: 'INTERNAL_ERROR' });
    }
  });

  app.post('/api/codes/:code/report', requireCodesEnabled, requireAppAccount, writeLimiter, express.json({ limit: '16kb' }), (req, res) => {
    try {
      const found = findCodeRow(db, req.params.code);
      if (!found || found.status === 'removed') {
        return res.status(404).json({ error: 'Redeem code not found.', code: 'CODE_NOT_FOUND' });
      }

      const accountId = String(req.appUser.discord_user_id);
      const now = nowFn();
      const prevAt = reportLastAt.get(accountId);
      if (typeof prevAt === 'number' && (now - prevAt) < reportCooldownMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((reportCooldownMs - (now - prevAt)) / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        return res.status(429).json({
          error: 'You can only report one expired code per minute.',
          code: 'RATE_LIMITED',
          retryAfterSeconds
        });
      }

      const source = normalizeSource(req.body?.source);
      const reason = normalizeReportReason(req.body?.reason);

      // A report is recorded in code_reports (one row per account+code, latest
      // reason wins). code_usage is only flipped to reported_expired when the
      // player has not already marked the code used - a 'used' row stays.
      // Both writes go in one transaction so a crash cannot leave a report
      // without its usage flag.
      const writeReport = () => {
        db.prepare(`
          INSERT INTO code_reports (account_id, code, reason, source, reported_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(account_id, code) DO UPDATE SET
            reason = excluded.reason,
            source = excluded.source,
            reported_at = excluded.reported_at
        `).run(accountId, found.code, reason, source, now);

        const usageRow = db.prepare(
          'SELECT state, marked_at FROM code_usage WHERE account_id = ? AND code = ?'
        ).get(accountId, found.code);

        let state = 'used';
        let markedAt = usageRow ? Number(usageRow.marked_at) : now;
        if (usageRow?.state !== 'used') {
          db.prepare(`
            INSERT INTO code_usage (account_id, code, state, marked_at, source)
            VALUES (?, ?, 'reported_expired', ?, ?)
            ON CONFLICT(account_id, code) DO UPDATE SET
              state = 'reported_expired',
              marked_at = excluded.marked_at,
              source = excluded.source
          `).run(accountId, found.code, now, source);
          state = 'reported_expired';
          markedAt = now;
        }
        return { state, markedAt };
      };
      const { state, markedAt } = typeof db.transaction === 'function'
        ? db.transaction(writeReport)()
        : writeReport();
      safeMarkDirty(markDirty, 'code_reports');
      safeMarkDirty(markDirty, 'code_usage');

      pruneReportMap(now);
      reportLastAt.set(accountId, now);

      return res.json({
        ok: true,
        code: found.code,
        state,
        reason,
        markedAt,
        reportedAt: now,
        source
      });
    } catch (err) {
      console.error('[CodesRoute] POST /api/codes/:code/report failed:', err?.message || err);
      return res.status(500).json({ error: 'Failed to report expired code.', code: 'INTERNAL_ERROR' });
    }
  });

  app.post('/api/owner/codes/sync', requireCodesEnabled, requireOwner, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const result = await syncCodesFn({
        skipEtag: Boolean(req.body?.force)
      });
      if (!result.ok) {
        return res.status(502).json({
          error: result.error || 'Codes sync failed.',
          code: 'SYNC_FAILED',
          ...result
        });
      }
      return res.json(result);
    } catch (err) {
      console.error('[CodesRoute] POST /api/owner/codes/sync failed:', err?.message || err);
      return res.status(500).json({ error: 'Manual code sync failed.', code: 'INTERNAL_ERROR' });
    }
  });
}
