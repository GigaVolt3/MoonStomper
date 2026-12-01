// Guide-contributor primary-key migration. Extracted from memoryDb.js so the
// versioned migration runner owns every schema rewrite.

export function ensureGuideContributorsPk(handle, { log = console } = {}) {
  const tableExists = (name) => Boolean(
    handle.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)
  );

  let recovered = false;
  if (!tableExists('guide_contributors') && tableExists('guide_contributors_old')) {
    handle.exec('ALTER TABLE guide_contributors_old RENAME TO guide_contributors');
    recovered = true;
    log.warn('[Migration] Recovered stranded guide_contributors_old -> guide_contributors');
  }
  if (!tableExists('guide_contributors')) {
    return { changed: false, recovered, reason: 'missing' };
  }

  const info = handle.prepare('PRAGMA table_info(guide_contributors)').all() || [];
  const pkCols = info.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
  const isComposite = pkCols.length === 2 && pkCols.includes('user_id') && pkCols.includes('page_id');
  if (isComposite) {
    if (tableExists('guide_contributors_old')) {
      log.warn('[Migration] guide_contributors_old residue after a completed migration - left in place (drop after verification)');
    }
    return { changed: false, recovered, reason: 'already_composite' };
  }

  if (!(pkCols.length === 1 && pkCols[0] === 'user_id') || !info.some(c => c.name === 'page_id')) {
    return { changed: false, recovered, reason: 'unexpected_schema' };
  }

  handle.transaction(() => {
    handle.exec('DROP TABLE IF EXISTS guide_contributors_new');
    handle.exec('CREATE TABLE guide_contributors_new (user_id TEXT NOT NULL, page_id TEXT NOT NULL, approved_changes INTEGER DEFAULT 0, rejected_changes INTEGER DEFAULT 0, total_edits INTEGER DEFAULT 0, last_edit_time INTEGER, PRIMARY KEY (user_id, page_id))');
    handle.exec("INSERT OR IGNORE INTO guide_contributors_new SELECT user_id, COALESCE(NULLIF(page_id, ''), 'legacy'), approved_changes, COALESCE(rejected_changes, 0), COALESCE(total_edits, 0), last_edit_time FROM guide_contributors");
    handle.exec('DROP TABLE guide_contributors');
    handle.exec('ALTER TABLE guide_contributors_new RENAME TO guide_contributors');
  })();
  log.log('  guide_contributors migrated to composite primary key');
  return { changed: true, recovered, reason: 'migrated' };
}
