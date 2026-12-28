import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { deny } from './routeHelpers.js';
import { flushAllBeforeExit } from '../../utils/shutdown.js';
import { getSyncStatus } from '../../database/turso.js';















// Additive audit table for destructive owner actions (who/what/when).
export async function ensureOwnerAuditTable(memoryRun) {
  await memoryRun(
    `CREATE TABLE IF NOT EXISTS owner_audit_log (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       actor TEXT, action TEXT, target TEXT, detail TEXT, created_at INTEGER NOT NULL
     )`
  );
}

export async function writeOwnerAuditLog(memoryRun, { actor = 'owner', action, target = null, detail = null } = {}) {
  if (typeof memoryRun !== 'function') return;
  try {
    await ensureOwnerAuditTable(memoryRun);
    await memoryRun(
      'INSERT INTO owner_audit_log (actor, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      [String(actor || 'owner').slice(0, 128), String(action || '').slice(0, 64),
       target == null ? null : String(target).slice(0, 256),
       detail == null ? null : String(detail).slice(0, 500), Date.now()]
    );
  } catch {}
}

function auditActor(req) {
  return req?.user?.userId || req?.user?.id || req?.user?.username || 'owner';
}

export function registerOwnerRoutes(app, ctx) {
  const {
    requireAuth,
    requireOwner,
    botBridge,
    eventBus,
    Events,
    memoryRun,
    memoryAll,
    saveAllGithubTables,
    restoreFromGithubStructured,
    syncDatabases,
    markTableDirty,
    onAdsToggled,
    onDbRestored
  } = ctx;




  const pendingOps = new Set();
  const withOpLock = (name) => {
    if (pendingOps.has(name)) return false;
    pendingOps.add(name);
    return true;
  };
  const releaseOpLock = (name) => pendingOps.delete(name);



  app.post('/api/bot/control/:action', requireOwner, async (req, res) => {
    const { action } = req.params;
    const auditAction = (name, target = null, detail = null) =>
      writeOwnerAuditLog(memoryRun, { actor: auditActor(req), action: name, target, detail });
    const requireConfirm = () => {
      if (req.body?.confirm !== true) {
        res.status(400).json({ error: 'Confirmation required: send { "confirm": true } for this action.' });
        return false;
      }
      return true;
    };
    try {
      if (action === 'restart') {
        if (!withOpLock('restart')) return res.status(409).json({ error: 'A restart is already in progress.' });
        res.json({ success: true, message: 'Restarting the service...' });
        console.log('[Dashboard] Administrator requested service restart.');
        setTimeout(async () => {
          globalThis.__setExitReason?.('owner-restart-request');
          await flushAllBeforeExit('owner-restart').catch(() => null);
          process.exit(0);
        }, 500);
        setTimeout(() => releaseOpLock('restart'), 30000).unref?.();
        return;
      }
      if (action === 'update-bot') {
        if (!requireConfirm()) return;
        await auditAction('update-bot');
        if (!withOpLock('update-bot')) return res.status(409).json({ error: 'An update is already in progress.' });
        console.log('[Dashboard] Administrator requested bot update. Pulling from Git...');
        const cwd = process.cwd();
        const gitOpts = { cwd, windowsHide: true, timeout: 120000 };
        const finish = () => releaseOpLock('update-bot');
        execFile('git', ['reset', '--hard'], gitOpts, (err1) => {
          if (err1) { console.error(`[Dashboard] git reset failed: ${err1.message}`); finish(); return; }
          execFile('git', ['pull', '--rebase', 'origin', 'main'], gitOpts, (err2) => {
            if (err2) { console.error(`[Dashboard] git pull failed: ${err2.message}`); finish(); return; }
            execFile('npm', ['install'], { cwd, windowsHide: true, timeout: 300000 }, async (err3) => {
              finish();
              if (err3) { console.error(`[Dashboard] npm install failed: ${err3.message}`); return; }
              console.log('[Dashboard] Update complete. Flushing DB snapshot before exit so the orchestrator starts the updated service...');
              await flushAllBeforeExit('owner-update-bot').catch(() => null);
              globalThis.__setExitReason?.('owner-update-bot');
              process.exit(0);
            });
          });
        });
        return res.json({ success: true, message: 'Update started. The bot restarts when it is done. If it does not restart within a few minutes, look in the console log.' });
      }
      if (action === 'npm-audit-fix') {



        console.log('[Dashboard] Administrator requested npm audit report. Running read-only audit...');
        execFile('npm', ['audit', '--omit=dev', '--json'], { cwd: process.cwd(), windowsHide: true, timeout: 60000 }, (error, stdout) => {
          if (error && !stdout) {
            console.error(`[Dashboard] npm audit failed: ${error.message}`);
            return;
          }
          try {
            const report = JSON.parse(stdout || '{}');
            const vulns = report?.metadata?.vulnerabilities || {};
            const total = Object.values(vulns).reduce((a, n) => a + (Number(n) || 0), 0);
            console.log(`[Dashboard] npm audit complete: ${total} known vulnerabilities (no changes made).`);
          } catch {
            console.log('[Dashboard] npm audit complete (report unparseable, no changes made).');
          }
        });
        return res.json({ success: true, message: 'Audit report running (read-only — no dependencies changed). Check server logs for the summary.' });
      }
      if (action === 'reload-commands') {
        const ok = await botBridge.reloadCommands();
        if (!ok) return res.status(503).json({ error: 'Discord Client is not active in this process. Use the combined bot process or restart the bot.' });
        return res.json({ success: true, message: 'All commands reloaded!' });
      }
      if (action === 'reload-config') {
        const reloaded = await botBridge.reloadConfig();
        if (reloaded?.success === false) return res.status(500).json({ error: 'The .env file could not be read.' });
        return res.json({ success: true, message: 'Config reloaded from .env!' });
      }
      if (action === 'clear-cache') {
        botBridge.clearCaches();
        return res.json({ success: true, message: 'Bot memory cache cleared!' });
      }
      if (action === 'maintenance') {
        const { enable } = req.body;
        await memoryRun(`
          INSERT INTO system_stats (stat_key, stat_value) VALUES ('maintenance_mode', ?)
          ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
        `, [enable ? 'true' : 'false']);
        eventBus.emit(Events.MAINTENANCE_TOGGLED, { enabled: enable });
        return res.json({ success: true, message: `Maintenance mode ${enable ? 'ENABLED' : 'DISABLED'}!` });
      }
      if (action === 'silent') {
        const { enable } = req.body;
        await memoryRun(`
          INSERT INTO system_stats (stat_key, stat_value) VALUES ('silent_mode', ?)
          ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
        `, [enable ? 'true' : 'false']);
        const { writeBotControlFile } = await import('../../utils/botSilence.js');
        writeBotControlFile(Boolean(enable));
        saveAllGithubTables().catch((e) => console.error('[Dashboard] Silent-mode GitHub sync failed:', e && e.message));
        console.log(`[Dashboard] Silent mode ${enable ? 'ENABLED' : 'DISABLED'} - bot outbound messages ${enable ? 'suppressed' : 'restored'}.`);
        return res.json({ success: true, message: `Bot messages ${enable ? 'SILENCED (no messages will be sent until resumed)' : 'RESUMED'}!` });
      }
      if (action === 'ads') {
        const enable = req.body?.enable;
        if (typeof enable !== 'boolean') {
          return res.status(400).json({ error: 'Boolean "enable" field is required' });
        }
        await memoryRun(`
          INSERT INTO system_stats (stat_key, stat_value) VALUES ('ads_enabled', ?)
          ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
        `, [enable ? 'true' : 'false']);
        onAdsToggled?.(enable);
        markTableDirty?.('system_stats');
        saveAllGithubTables?.().catch((e) => console.error('[Dashboard] Ads-toggle GitHub sync failed:', e && e.message));
        console.log(`[Dashboard] Website ads ${enable ? 'ENABLED' : 'DISABLED'}.`);
        return res.json({
          success: true,
          adsEnabled: enable,
          message: `Website ads ${enable ? 'ENABLED' : 'DISABLED'} across public & content pages.`
        });
      }
      if (action === 'status') {
        const { statusType, activityText } = req.body;
        const ok = botBridge.updatePresence(statusType, activityText);
        if (!ok) return res.status(503).json({ error: 'Discord Client is not active in this process. Use the combined bot process or restart the bot.' });
        return res.json({ success: true, message: 'Bot presence updated!' });
      }
      if (action === 'announcement') {
        const { messageText } = req.body;
        if (!messageText) return res.status(400).json({ error: 'Message content is empty' });
        if (messageText.length > 2000) return res.status(400).json({ error: 'Message exceeds the 2000-character Discord limit' });
        const approvedGuilds = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
        const guildIds = approvedGuilds.map(g => g.guild_id);
        const result = await botBridge.sendAnnouncement(messageText, guildIds);
        if (!result.success) return res.status(503).json({ error: result.error || 'Discord Client is not active in this process.' });
        return res.json({ success: true, message: `Announcement dispatched to ${result.count} servers!` });
      }
      if (action === 'backup' || action === 'github-sync') {


        const syncResult = await saveAllGithubTables();
        if (syncResult && syncResult.success) {
          return res.json({ success: true, message: `Database synced to GitHub (${syncResult.tablesCount} tables, ${syncResult.rowsCount} rows, SHA: ${syncResult.commitSha?.substring(0, 7)})!` });
        }
        if (syncResult?.reason === 'unconfigured') {
          return res.status(503).json({ error: 'GitHub backup is not set up on this server.' });
        }
        if (syncResult?.reason === 'already_syncing') {
          return res.status(409).json({ error: 'A backup is already running. Try again in a minute.' });
        }
        // A push can fail because GitHub has newer data: pull first, then push.
        await syncDatabases();
        const state = getSyncStatus().memory;
        if (state.status !== 'success') {
          return res.status(502).json({ error: `Backup failed: ${state.error || syncResult?.error || syncResult?.reason || 'unknown reason'}` });
        }
        return res.json({ success: true, message: 'Database synced to GitHub.' });
      }
      if (action === 'github-restore') {
        // Released app versions ask the owner on screen but send no confirm field.
        await auditAction('github-restore', null, req.body?.confirm === true ? null : 'without confirm field');
        const restoreResult = await restoreFromGithubStructured();
        if (restoreResult && restoreResult.success) {
          await onDbRestored?.();



          if (restoreResult.partial) {
            return res.json({
              success: false,
              partial: true,
              message: `Restore PARTIAL: ${restoreResult.tablesRestored} tables / ${restoreResult.totalRows} rows restored, ${(restoreResult.failedTables || []).length} FAILED (${(restoreResult.failedTables || []).slice(0, 5).join('; ')})`,
              failedTables: restoreResult.failedTables,
            });
          }
          return res.json({ success: true, message: `Database restored from GitHub (${restoreResult.tablesRestored} tables, ${restoreResult.totalRows} rows)!` });
        }
        return res.status(500).json({ error: restoreResult.error || restoreResult.reason || 'GitHub restore failed' });
      }
      if (action === 'download-backup') {
        if (!requireConfirm()) return;
        await auditAction('download-backup');
        const { createDatabaseZipFile } = await import('../../utils/syncManager.js');
        const zipPath = await createDatabaseZipFile();
        res.setHeader('Content-disposition', `attachment; filename=moonstomper_db_backup_${Date.now()}.zip`);
        res.setHeader('Content-type', 'application/zip');
        const stream = fs.createReadStream(zipPath);
        stream.on('close', () => { try { fs.unlinkSync(zipPath); } catch {} });
        stream.on('error', () => { try { fs.unlinkSync(zipPath); } catch {} try { res.end(); } catch {} });
        return stream.pipe(res);
      }
      res.status(400).json({ error: 'Unknown action requested' });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });













  // Read-only subcommands only: tag/stash mutations are not offered, and
  // branch/remote get read-only argument checks below.
  const ALLOWED_GIT_SUBCOMMANDS = new Set([
    'log', 'status', 'diff', 'show', 'branch', 'remote', 'rev-parse',
    'describe', 'ls-files', 'shortlog', 'blame',
  ]);

  const FORBIDDEN_GIT_FLAG_NAMES = new Set([
    'c', 'config', 'upload-pack', 'receive-pack', 'exec-path', 'exec',
    'pager', 'template', 'git-dir', 'namespace', 'output', 'open-files-in-pager',
    'ext-diff', 'textconv', 'attr-source',
  ]);

  function gitArgs(args) {
    const sub = args.find(a => !a.startsWith('-'));
    if (!sub || !ALLOWED_GIT_SUBCOMMANDS.has(sub)) {
      throw new Error('git subcommand not allowed');
    }
    for (const a of args) {
      // Block dangerous flags in every spelling: -c, --config, --output=/tmp/x
      const m = a.match(/^-{1,2}([A-Za-z][A-Za-z-]*)(?:=.*)?$/);
      if (m && FORBIDDEN_GIT_FLAG_NAMES.has(m[1].toLowerCase())) {
        throw new Error('git option not allowed');
      }
      // Combined short flags carrying -c (e.g. -vc<cfg>) are config injection.
      if (/^-[A-Za-z]+$/.test(a) && /c/.test(a.slice(1))) {
        throw new Error('git option not allowed');
      }
      if (/^-{1,2}(output|exec-path|upload-pack|receive-pack|pager|template|git-dir|namespace|config)/.test(a)) {
        throw new Error('git option not allowed');
      }
    }
    const rest = args.slice(args.indexOf(sub) + 1);
    if (sub === 'branch') {
      for (const a of rest) {
        const reads = /^(-[alrvq]+|--(all|list|remotes|verbose|show-current|no-color|column|merged|no-merged|contains|no-contains|points-at|sort|format)(=.*)?)$/;
        if (a.startsWith('-') && !reads.test(a)) throw new Error('git branch mutation not allowed');
      }
      // A bare name creates a branch, so names are only allowed next to a filter.
      if (rest.some(a => !a.startsWith('-')) && !rest.some(a => /^(-[a-z]*l[a-z]*|--(list|merged|no-merged|contains|no-contains|points-at))/.test(a))) {
        throw new Error('git branch mutation not allowed');
      }
    }
    if (sub === 'remote') {
      const verb = rest.find(a => !a.startsWith('-'));
      if (verb && !['show', 'get-url'].includes(verb)) {
        throw new Error('git remote mutation not allowed');
      }
    }
    return args;
  }


  function catArgs(args) {
    if (!args.length) throw new Error('cat requires a file path');
    const root = path.resolve(process.cwd());
    for (const a of args) {
      const p = path.resolve(root, a);
      if (p !== root && !p.startsWith(root + path.sep)) {
        throw new Error('path outside the project directory');
      }
    }
    return args;
  }

  const ALLOWED_COMMANDS = {
    git:   { cmd: 'git',   args: gitArgs },
    ls:    { cmd: 'ls',    args: _ => [] },
    ps:    { cmd: 'ps',    args: _ => [] },
    cat:   { cmd: 'cat',   args: catArgs },
    echo:  { cmd: 'echo',  args: args => args },
    whoami:{ cmd: 'whoami',args: _ => [] }
  };




  const isOwnerConsoleEnabled = () =>
    process.env.ENABLE_OWNER_CONSOLE === 'true' && process.env.NODE_ENV !== 'production';

  app.post('/api/owner/console/exec', requireAuth, requireOwner, async (req, res) => {
    if (!isOwnerConsoleEnabled()) {
      return deny(res, 403, 'Command execution is disabled. Set ENABLE_OWNER_CONSOLE=true on a non-production host to enable it.');
    }
    const { command } = req.body;
    if (!command || typeof command !== 'string') return res.status(400).json({ error: 'Command required' });
    const parts = command.trim().split(/\s+/);
    const cmdPrefix = parts[0];
    const allowed = ALLOWED_COMMANDS[cmdPrefix];
    if (!allowed) {
      return deny(res, 403, `Command '${cmdPrefix}' is not in the allowed list.`);
    }


    let finalArgs;
    try {
      finalArgs = allowed.args(parts.slice(1));
    } catch (argErr) {
      return res.status(403).json({ error: argErr.message });
    }
    await writeOwnerAuditLog(memoryRun, {
      actor: auditActor(req), action: 'console_exec', target: cmdPrefix,
      detail: `${cmdPrefix} ${finalArgs.join(' ')}`.slice(0, 500),
    });
    execFile(allowed.cmd, finalArgs, { timeout: 30000, cwd: process.cwd(), windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const status = error.killed ? 504 : 500;
        return res.status(status).json({
          success: false,
          stdout: stdout ? stdout.trim() : '',
          stderr: stderr ? stderr.trim() : error.message
        });
      }
      res.json({
        success: true,
        stdout: stdout ? stdout.trim() : '',
        stderr: stderr ? stderr.trim() : ''
      });
    });
  });







  let _versionCache = null;
  let _versionCacheAt = 0;
  const getRunningVersion = () => new Promise((resolve) => {
    if (_versionCache && Date.now() - _versionCacheAt < 5 * 60 * 1000) return resolve(_versionCache);
    execFile('git', ['log', '-1', '--format=%H|%h|%ad|%D|%s', '--date=iso-strict'], { cwd: process.cwd(), windowsHide: true, timeout: 10000 }, (error, stdout) => {
      if (!error && stdout) {
        const [hash = '', short = '', date = '', refs = '', subject = ''] = stdout.trim().split('|');
        const branch = (refs.split(',').map(s => s.trim()).find(s => s.startsWith('HEAD -> ')) || '').replace('HEAD -> ', '') || null;
        _versionCache = { hash, short, date, timestamp: date ? Date.parse(date) : null, branch, subject, source: 'git' };
      } else {
        _versionCache = { hash: null, short: null, date: null, timestamp: null, branch: null, subject: null, source: 'unavailable' };
      }
      _versionCacheAt = Date.now();
      resolve(_versionCache);
    });
  });

  // On-demand CPU capture: top JS functions by self time plus CPU per process
  // in the container. Owner only; returns function names and process names,
  // no command lines or data.
  app.get('/api/owner/diag/cpu', requireAuth, requireOwner, async (req, res) => {
    try {
      const seconds = Math.min(60, Math.max(5, parseInt(req.query.seconds, 10) || 20));
      const { captureCpuDiagnostics } = await import('../../utils/cpuProfiler.js');
      const result = await captureCpuDiagnostics({ durationMs: seconds * 1000 });
      if (result?.busy) return res.status(409).json({ error: 'A CPU capture is already running.' });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err?.message || 'CPU capture failed' });
    }
  });

  app.get('/api/system/stats', requireOwner, async (req, res) => {
    try {
      const systemStats = await memoryAll('SELECT stat_key, stat_value FROM system_stats');
      const statsMap = {};
      for (const s of systemStats) statsMap[s.stat_key] = s.stat_value;
      const modelPerf = await memoryAll('SELECT * FROM model_performance ORDER BY score DESC LIMIT 20');
      const contributedKeys = await memoryAll('SELECT key_id, owner_username, provider, status, requests_helped, tokens_contributed, added_at FROM contributed_keys');
      const { getDbMode } = await import('../../database/turso.js');
      const mem = process.memoryUsage();
      res.json({
        systemStats: statsMap,
        modelPerf,
        keys: { total: contributedKeys.length, active: contributedKeys.filter(k => k.status === 'ACTIVE').length, list: contributedKeys },
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        hostname: os.hostname(),
        version: await getRunningVersion(),
        runtime: {
          uptimeSec: Math.round(process.uptime()),
          heapUsedMB: Math.round(mem.heapUsed / 1048576),
          heapTotalMB: Math.round(mem.heapTotal / 1048576),
          rssMB: Math.round(mem.rss / 1048576),
          env: process.env.NODE_ENV || 'production',
          dbMode: typeof getDbMode === 'function' ? getDbMode() : 'sqlite',
          startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString()
        }
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load system stats' });
    }
  });
}
