import { deny, denyInternal } from './routeHelpers.js';
import {
  getStorageOverview,
  reconcileStorage,
  deleteMediaAsset,
  ensureMediaSchema,
  getMediaConfig
} from '../../services/githubMediaStore.js';
import { storageQuota } from '../../services/storageQuota.js';
import { writeOwnerAuditLog } from './owner.js';

// The worker hands private files to nobody. The server shows them to the owner.
function fileUrl(config, file) {
  if (file.visibility === 'private') return `/api/media/${encodeURIComponent(file.id)}`;
  return `${config.workerBaseUrl || ''}/v1/media/${file.id}`;
}

export function registerOwnerStorageRoutes(app, deps) {
  const requireOwner = (req, res, next) => {
    const checkOwner = () => {
      if (!req.user) return deny(res, 401, 'Authentication required');
      const isOwner = req.user.role === 'owner' || String(req.user.userId) === String(process.env.BOT_OWNER_ID);
      if (!isOwner) {
        return deny(res, 403, 'Access restricted: Bot owner authorization required');
      }
      next();
    };
    if (typeof deps.requireAuth === 'function') {
      return deps.requireAuth(req, res, checkOwner);
    }
    return checkOwner();
  };





  app.get('/api/owner/storage/overview', requireOwner, async (req, res) => {
    try {
      const overview = await getStorageOverview(deps);
      res.json(overview);
    } catch (err) {
      console.error('[OwnerStorage] Overview error:', err.message);
      res.status(500).json({ error: 'Failed to load storage overview' });
    }
  });





  app.get('/api/owner/storage/files', requireOwner, async (req, res) => {
    try {
      await ensureMediaSchema(deps);
      const page = Math.max(0, parseInt(req.query.page, 10) || 0);
      const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 100);
      const search = (req.query.search || '').trim();
      const folder = (req.query.folder || '').trim();
      const type = (req.query.type || '').trim().toLowerCase();
      const sortBy = ['file_size', 'original_filename', 'created_at'].includes(req.query.sortBy)
        ? req.query.sortBy
        : 'created_at';
      const sortOrder = req.query.sortOrder === 'asc' ? 'ASC' : 'DESC';

      const config = getMediaConfig();
      let sql = "SELECT * FROM media_assets WHERE status = 'active'";
      const params = [];

      if (search) {
        sql += ' AND (original_filename LIKE ? OR id LIKE ? OR uploaded_by LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }

      if (folder) {
        sql += ' AND logical_folder = ?';
        params.push(folder);
      }

      if (type) {
        if (type === 'image') {
          sql += " AND mime_type LIKE 'image/%'";
        } else if (type === 'video') {
          sql += " AND mime_type LIKE 'video/%'";
        } else if (type === 'audio') {
          sql += " AND mime_type LIKE 'audio/%'";
        } else if (type === 'document') {
          sql += " AND (mime_type LIKE '%pdf%' OR mime_type LIKE '%document%' OR mime_type LIKE '%text%')";
        }
      }


      const countSql = sql.replace('SELECT *', 'SELECT COUNT(*) as total');
      const totalRow = await deps.memoryGet(countSql, params);
      const total = totalRow?.total || 0;


      sql += ` ORDER BY ${sortBy} ${sortOrder} LIMIT ? OFFSET ?`;
      params.push(limit, page * limit);

      const rows = await deps.memoryAll(sql, params);
      const items = (rows || []).map((row) => ({
        ...row,
        url: fileUrl(config, row)
      }));

      res.json({
        items,
        total,
        page,
        limit,
        quota: storageQuota.getQuotaStatus()
      });
    } catch (err) {
      console.error('[OwnerStorage] List files error:', err.message);
      res.status(500).json({ error: 'Failed to list media files' });
    }
  });





  app.get('/api/owner/storage/files/:id', requireOwner, async (req, res) => {
    try {
      await ensureMediaSchema(deps);
      const media = await deps.memoryGet('SELECT * FROM media_assets WHERE id = ?', [req.params.id]);
      if (!media) return res.status(404).json({ error: 'Media file not found' });

      const config = getMediaConfig();
      res.json({
        ...media,
        url: fileUrl(config, media)
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to retrieve media file details' });
    }
  });





  app.delete('/api/owner/storage/files/:id', requireOwner, async (req, res) => {
    try {
      await writeOwnerAuditLog(deps.memoryRun, {
        actor: req.user?.userId || req.user?.id || 'owner',
        action: 'storage_delete', target: req.params.id,
      });
      const result = await deleteMediaAsset(req.params.id, { user: req.user }, deps);
      if (result.notFound) return res.status(404).json({ error: 'Media file not found' });
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[OwnerStorage] Delete error:', err.message);
      denyInternal(res, err.status || 500, 'Failed to delete media asset', err);
    }
  });





  const MAX_BULK_DELETE_IDS = 100;

  app.post('/api/owner/storage/bulk-delete', requireOwner, async (req, res) => {
    try {
      const rawIds = Array.isArray(req.body.ids) ? req.body.ids
        : (Array.isArray(req.body.assetIds) ? req.body.assetIds : []);
      const ids = rawIds.map((v) => String(v)).filter(Boolean);
      if (!ids.length) return res.status(400).json({ error: 'No media IDs provided for bulk deletion' });
      if (ids.length > MAX_BULK_DELETE_IDS) {
        return res.status(400).json({ error: `Too many ids: bulk delete is capped at ${MAX_BULK_DELETE_IDS}.` });
      }
      await writeOwnerAuditLog(deps.memoryRun, {
        actor: req.user?.userId || req.user?.id || 'owner',
        action: 'storage_bulk_delete', target: `${ids.length} files`,
        detail: ids.slice(0, 20).join(','),
      });

      const deleted = [];
      const skippedReferenced = [];
      let totalReclaimed = 0;

      for (const id of ids) {
        try {
          const res = await deleteMediaAsset(id, { user: req.user }, deps);
          if (res.referenced) {
            skippedReferenced.push({ id, remainingRefs: res.remainingRefs });
          } else if (res.success) {
            deleted.push(id);
            totalReclaimed += res.reclaimedBytes || 0;
          }
        } catch (e) {
          console.warn(`[OwnerStorage] Bulk delete skipped ${id}:`, e.message);
        }
      }

      res.json({
        success: true,
        deletedCount: deleted.length,
        skippedCount: skippedReferenced.length,
        totalReclaimedBytes: totalReclaimed,
        deletedIds: deleted,
        skippedReferenced
      });
    } catch (err) {
      res.status(500).json({ error: 'Bulk deletion operation failed' });
    }
  });





  app.post('/api/owner/storage/reconcile', requireOwner, async (req, res) => {
    try {
      const result = await reconcileStorage(deps);
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[OwnerStorage] Reconciliation error:', err.message);
      denyInternal(res, 500, 'Storage reconciliation failed', err);
    }
  });
}
